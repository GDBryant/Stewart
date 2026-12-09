import { createHash } from "node:crypto";
import type { HostPort } from "@stewart/kernel";
import type { ChatMessage } from "@stewart/kernel";
import { mediaTypeFor } from "@stewart/kernel";
import { sniffImage } from "@stewart/context";

export interface StoredImage {
  file: string;
  mediaType: string;
  name: string;
}

export interface StoredMessage {
  role: "user" | "assistant" | "tool";
  content: string;
  toolCalls?: { id: string; name: string; arguments: Record<string, unknown> }[];
  toolCallId?: string;
  images?: StoredImage[];
}

export interface StoredChat {
  version: number;
  sessionId: string;
  title: string;
  savedAt: number;
  messages: StoredMessage[];
}

export interface SessionSummary {
  sessionId: string;
  title: string;
  savedAt: number;
  messageCount: number;
}

const VERSION = 1;
const SAFE_IMAGE = /^[a-f0-9]{64}\.[a-z]+$/;

function extFor(mediaType: string): string {
  return mediaType.split("/")[1] ?? "bin";
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function b64ToBytes(b64: string): Uint8Array {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

function err(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Per-project chat sessions under `<stateDir>/history/`. Writes are atomic;
 * an unreadable session is quarantined as `.corrupt`. Images live in a
 * hash-deduped sibling folder; unreferenced files are swept on save.
 */
export class ChatHistoryStore {
  constructor(
    private host: Pick<HostPort, "files" | "log">,
    private dir: string,
    private retentionDays = 30,
    /** Extra per-session cleanup (tracker, engine/plan/turn files); runs on delete() and prune(). */
    private onDelete?: (sessionId: string) => Promise<void>,
  ) {}

  private file(sessionId: string): string {
    return `${this.dir}/${sessionId}.json`;
  }

  private imagesDir(sessionId: string): string {
    return `${this.dir}/${sessionId}-images`;
  }

  async save(sessionId: string, messages: ChatMessage[], savedAt = Date.now()): Promise<void> {
    const stored: StoredMessage[] = [];
    const keep = new Set<string>();
    for (const m of messages) {
      if (m.role === "system") continue;
      const msg: StoredMessage = { role: m.role, content: m.content };
      if (m.role === "assistant" && m.toolCalls?.length) msg.toolCalls = m.toolCalls;
      if (m.role === "tool") msg.toolCallId = m.toolCallId;
      if (m.role === "user" && m.images?.length) {
        msg.images = await this.storeImages(sessionId, m.images, keep);
      }
      stored.push(msg);
    }
    const firstUser = stored.find((m) => m.role === "user");
    const title = (firstUser?.content ?? "chat").slice(0, 60);
    const chat: StoredChat = { version: VERSION, sessionId, title, savedAt, messages: stored };
    await this.host.files.writeAtomic(this.file(sessionId), JSON.stringify(chat));
    await this.sweepImages(sessionId, keep);
  }

  private async storeImages(sessionId: string, images: string[], keep: Set<string>): Promise<NonNullable<StoredMessage["images"]>> {
    const out: NonNullable<StoredMessage["images"]> = [];
    for (let i = 0; i < images.length; i++) {
      const parsed = /^data:([^;]+);base64,(.*)$/s.exec(images[i]);
      const b64 = parsed?.[2] ?? images[i];
      const bytes = b64ToBytes(b64);
      const mediaType = sniffImage(bytes) ?? parsed?.[1] ?? "image/png";
      const hash = await sha256Hex(bytes);
      const file = `${hash}.${extFor(mediaType)}`;
      keep.add(file);
      if (!(await this.host.files.exists(`${this.imagesDir(sessionId)}/${file}`))) {
        await this.host.files.writeBinary(`${this.imagesDir(sessionId)}/${file}`, b64);
      }
      out.push({ file, mediaType, name: `image-${i + 1}` });
    }
    return out;
  }

  private async sweepImages(sessionId: string, keep: Set<string>): Promise<void> {
    const dir = this.imagesDir(sessionId);
    if (!(await this.host.files.exists(dir))) return;
    for (const name of await this.host.files.list(dir)) {
      const base = name.split("/").pop() ?? name;
      if (!keep.has(base)) await this.host.files.delete(`${dir}/${base}`);
    }
  }

  async load(sessionId: string): Promise<ChatMessage[] | null> {
    const path = this.file(sessionId);
    if (!(await this.host.files.exists(path))) return null;
    let chat: StoredChat;
    try {
      chat = JSON.parse((await this.host.files.read(path)).content) as StoredChat;
      if (chat.version !== VERSION || !Array.isArray(chat.messages)) throw new Error("bad version");
    } catch {
      await this.quarantine(path);
      return null;
    }
    const out: ChatMessage[] = [];
    for (const m of chat.messages) {
      if (m.role === "tool") {
        out.push({ role: "tool", toolCallId: m.toolCallId ?? "", content: m.content });
        continue;
      }
      const images = await this.restoreImages(sessionId, m.images);
      if (m.role === "assistant") {
        out.push({ role: "assistant", content: m.content, toolCalls: m.toolCalls });
      } else {
        out.push({ role: m.role, content: m.content, images: images.length ? images : undefined });
      }
    }
    return out;
  }

  private async restoreImages(sessionId: string, images: StoredMessage["images"]): Promise<string[]> {
    const out: string[] = [];
    for (const img of images ?? []) {
      if (!SAFE_IMAGE.test(img.file)) continue;
      try {
        const path = `${this.imagesDir(sessionId)}/${img.file}`;
        const { base64 } = await this.host.files.readBinary(path);
        if (!(await this.imageIntact(img.file, base64))) {
          this.host.log(`history: image ${img.file} fails its sha256 check, dropped`);
          await this.host.files.delete(path).catch(() => {});
          continue;
        }
        out.push(`data:${img.mediaType};base64,${base64}`);
      } catch {
        /* missing image file: keep the placeholder name */
      }
    }
    return out;
  }

  /** An image file is named by the sha256 of its bytes; a torn write no longer matches. */
  private async imageIntact(file: string, base64: string): Promise<boolean> {
    return (await sha256Hex(b64ToBytes(base64))) === file.slice(0, 64);
  }

  /** Move a corrupt session to `.corrupt`. The original is deleted only after the backup write succeeds;
   * a failed read or write keeps the file (data-loss guard) and logs the reason. */
  private async quarantine(path: string): Promise<void> {
    let content: string | undefined;
    try {
      content = (await this.host.files.read(path)).content;
    } catch (e) {
      this.host.log(`quarantine: cannot back up ${path}, keeping file: ${err(e)}`);
      return;
    }
    try {
      await this.host.files.writeAtomic(`${path}.corrupt`, content);
    } catch (e) {
      this.host.log(`quarantine: backup write to ${path}.corrupt failed, keeping file: ${err(e)}`);
      return;
    }
    await this.host.files.delete(path).catch((e) => this.host.log(`quarantine: cannot delete ${path}: ${err(e)}`));
  }

  async list(): Promise<SessionSummary[]> {
    if (!(await this.host.files.exists(this.dir))) return [];
    const names = await this.host.files.list(this.dir);
    const out: SessionSummary[] = [];
    for (const name of names) {
      const base = name.split("/").pop() ?? name;
      if (!base.endsWith(".json")) continue;
      const full = `${this.dir}/${base}`;
      try {
        const chat = JSON.parse((await this.host.files.read(full)).content) as StoredChat;
        if (chat.version !== VERSION) continue;
        out.push({ sessionId: chat.sessionId, title: chat.title, savedAt: chat.savedAt, messageCount: chat.messages.length });
      } catch {
        await this.quarantine(full);
      }
    }
    return out.sort((a, b) => b.savedAt - a.savedAt);
  }

  async delete(sessionId: string): Promise<void> {
    await this.host.files.delete(this.file(sessionId));
    const dir = this.imagesDir(sessionId);
    if (await this.host.files.exists(dir)) {
      for (const name of await this.host.files.list(dir)) {
        await this.host.files.delete(`${dir}/${name.split("/").pop() ?? name}`);
      }
    }
    await this.onDelete?.(sessionId);
  }

  /** Drop sessions older than retentionDays (0 = keep forever). Returns removed ids. */
  async prune(now = Date.now()): Promise<string[]> {
    if (this.retentionDays <= 0) return [];
    const cutoff = now - this.retentionDays * 86_400_000;
    const removed: string[] = [];
    for (const s of await this.list()) {
      if (s.savedAt < cutoff) {
        await this.delete(s.sessionId);
        removed.push(s.sessionId);
      }
    }
    return removed;
  }
}

/** Media type a stored image advertises; extension fallback for older files. */
export function storedMediaType(img: StoredImage): string {
  return img.mediaType || mediaTypeFor(img.file) || "image/png";
}
