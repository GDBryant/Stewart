import type { Outbound } from "./bridge.js";
import { closeSegment } from "./segments.js";
import { MAX_IMAGE_BYTES, MAX_PENDING_IMAGES, type State } from "./stateTypes.js";

interface ComposerHost {
  getState(): State;
  patch(p: Partial<State>): void;
  post(m: Outbound): void;
  nextItemSeq(): number;
  appendUser(text: string, images?: string[]): void;
  enqueue(text: string, images: string[]): void;
}

export class ComposerController {
  constructor(private readonly host: ComposerHost) {}
  private get state(): State {
    return this.host.getState();
  }
  private patch(p: Partial<State>): void {
    this.host.patch(p);
  }
  reset(): void {
    this.steerInFlight = undefined;
    clearTimeout(this.steerTimer);
  }
  private steerInFlight?: { runId: string; text: string; images: string[] };
  private steerTimer?: ReturnType<typeof setTimeout>;

  send(text: string): void {
    this.submit(text);
  }

  /** Composer submit: `queue` = Ctrl/Cmd+Enter. Busy Enter steers the run; a started run or a non-empty
   * outbox captures both Enter keys so a later message cannot slip ahead of the outbox head. */
  submit(text: string, queue = false): void {
    const images = this.state.pendingImages;
    if (!text.trim() && !images.length) return;
    if (this.state.busyRunId) {
      if (!queue && !this.knownSlash(text)) return this.steer(text, images);
      this.host.enqueue(text, images);
      return;
    }
    if (this.state.outboxSending || this.state.outbox.length) return this.host.enqueue(text, images);
    this.sendNow(text, images);
  }

  private sendNow(text: string, images: string[]): void {
    const sessionId = this.state.sessionId ?? `s${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    this.host.appendUser(text, images.length ? images : undefined);
    this.patch({ pendingImages: [], draft: "", attachError: undefined, sessionId });
    this.host.post({
      type: "chat.send",
      text,
      images: images.length ? images : undefined,
      sessionId,
    });
  }

  private knownSlash(text: string): boolean {
    const m = /^\/([a-z0-9-]+)/i.exec(text.trim());
    if (!m) return false;
    const name = m[1].toLowerCase();
    return this.state.slashCommands.some((c) => c.name.toLowerCase() === name || (c.aliases ?? []).some((a) => a.toLowerCase() === name));
  }

  private steer(text: string, images: string[]): void {
    const runId = this.state.busyRunId;
    if (!runId) return;
    this.steerInFlight = { runId, text, images };
    this.patch({ pendingImages: [], draft: "", attachError: undefined, steerPending: true, steerWarning: undefined });
    this.steerTimer = setTimeout(() => this.steerTimeout(), 3000);
    this.host.post({ type: "chat.steer", runId, text, images: images.length ? images : undefined });
  }

  onSteerResult(m: { ok: boolean; reason?: string }): void {
    const f = this.steerInFlight;
    if (!f) return;
    this.steerInFlight = undefined;
    clearTimeout(this.steerTimer);
    if (m.ok) {
      this.patch({
        steerPending: false,
        items: [...closeSegment(this.state.items, f.runId), { id: `u${this.host.nextItemSeq()}`, role: "user", text: f.text, images: f.images.length ? f.images : undefined, activity: [], guidance: true }],
      });
      return;
    }
    this.patch({ steerPending: false, steerWarning: `Couldn't guide this run — ${steerReason(m.reason)}. Queued as a follow-up.` });
    this.host.enqueue(f.text.startsWith("/") ? `/${f.text}` : f.text, f.images);
  }

  private steerTimeout(): void {
    const f = this.steerInFlight;
    if (!f) return;
    this.steerInFlight = undefined;
    const room = Math.max(0, MAX_PENDING_IMAGES - this.state.pendingImages.length);
    this.patch({
      steerPending: false,
      steerWarning: "No confirmation from Stewart; your text was restored.",
      draft: this.state.draft ? `${f.text}\n${this.state.draft}` : f.text,
      pendingImages: [...f.images.slice(0, room), ...this.state.pendingImages],
    });
  }

  setDraft(text: string): void {
    this.patch({ draft: text });
  }
  rejectAttachment(reason: string): void {
    this.patch({ attachError: reason });
  }
  addImage(dataUri: string): void {
    if (this.state.pendingImages.length >= MAX_PENDING_IMAGES) {
      return this.patch({ attachError: `at most ${MAX_PENDING_IMAGES} images per message` });
    }
    const comma = dataUri.indexOf(",");
    const approx = Math.max(0, (dataUri.length - comma - 1) * 0.75);
    if (approx > MAX_IMAGE_BYTES) {
      return this.patch({ attachError: "image exceeds the 5 MB limit" });
    }
    this.patch({ pendingImages: [...this.state.pendingImages, dataUri], attachError: undefined });
  }
  removeImage(index: number): void {
    this.patch({ pendingImages: this.state.pendingImages.filter((_, i) => i !== index) });
  }
}

const STEER_REASONS: Record<string, string> = {
  "engine unsupported": "this agent can't take guidance mid-run",
  "run not active": "the run already finished",
  "steer limit": "too much pending guidance",
};

function steerReason(reason: string | undefined): string {
  return (reason && STEER_REASONS[reason]) ?? reason ?? "steer failed";
}
