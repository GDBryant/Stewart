import * as vscode from "vscode";
import * as path from "node:path";
import * as fs from "node:fs/promises";
import { ensureUserConfigDir, sharedUserConfigDir, type HostPort, type VersionedEdit } from "@stewart/core";
import { procRun } from "./procRun.js";
import type { DiffContent } from "./diffContent.js";

/** HostPort implemented on the vscode API: native undo, unsaved buffers, SecretStorage. */
export class VsCodeHost implements HostPort {
  constructor(private context: vscode.ExtensionContext, private diffDocs: DiffContent) {}

  private wsRoot(): string {
    const ws = vscode.workspace.workspaceFolders?.[0];
    if (!ws) throw new Error("no workspace folder");
    return ws.uri.fsPath;
  }

  /** FilesPort contract (mirrors WorkspaceFiles.kt): absolute paths used as-is; relative paths resolve under the workspace root. */
  private fileUri(p: string): vscode.Uri {
    return path.isAbsolute(p) ? vscode.Uri.file(p) : vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0].uri, p);
  }

  private absPath(p: string): string {
    return path.isAbsolute(p) ? p : path.join(this.wsRoot(), p);
  }

  private docFor(path: string): Thenable<vscode.TextDocument> {
    return vscode.workspace.openTextDocument(this.fileUri(path));
  }

  private writeSeq = 0;

  private async diskText(p: string): Promise<string> {
    try {
      return await fs.readFile(this.absPath(p), "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") throw new Error(`file not found: ${p}`);
      throw e;
    }
  }

  readonly secrets: HostPort["secrets"] = {
    get: async (ref) => this.context.secrets.get(ref),
    set: async (ref, v) => this.context.secrets.store(ref, v),
    delete: async (ref) => this.context.secrets.delete(ref),
  };

  readonly files: HostPort["files"] = {
    /** Disk text; an open dirty editor buffer wins (its content is newer than disk). */
    read: async (p) => {
      const abs = this.absPath(p);
      const dirty = vscode.workspace.textDocuments.find((d) => d.uri.fsPath === abs && d.isDirty);
      if (dirty) return { content: dirty.getText(), version: dirty.version };
      return { content: await this.diskText(p) };
    },
    edit: async (e: VersionedEdit) => {
      const doc = await this.docFor(e.path);
      if (e.baseVersion !== undefined && doc.version !== e.baseVersion) {
        throw new Error(`stale preview for ${e.path}: expected v${e.baseVersion}, doc is v${doc.version}`);
      }
      const edit = new vscode.WorkspaceEdit();
      if (e.content !== undefined) {
        const full = new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length));
        edit.replace(doc.uri, full, e.content);
      } else {
        for (const ed of e.edits ?? []) {
          const idx = doc.getText().indexOf(ed.oldText);
          if (idx < 0) throw new Error(`anchor not found in ${e.path}`);
          edit.replace(doc.uri, new vscode.Range(doc.positionAt(idx), doc.positionAt(idx + ed.oldText.length)), ed.newText);
        }
      }
      const ok = await vscode.workspace.applyEdit(edit); // one native undo step
      if (!ok) throw new Error(`edit rejected for ${e.path}`);
      if (!(await doc.save())) throw new Error(`could not save ${e.path}`);
      return { applied: true as const, version: doc.version };
    },
    readBack: async (p) => this.diskText(p),
    exists: async (p) => {
      try {
        await vscode.workspace.fs.stat(this.fileUri(p));
        return true;
      } catch {
        return false;
      }
    },
    list: async (dir) => {
      const root = this.fileUri(dir || ".");
      const out: string[] = [];
      const walk = async (uri: vscode.Uri, rel: string) => {
        for (const [name, ftype] of await vscode.workspace.fs.readDirectory(uri)) {
          if (name.startsWith(".") || name === "node_modules") continue;
          const r = rel ? `${rel}/${name}` : name;
          if (ftype === vscode.FileType.Directory) await walk(vscode.Uri.joinPath(uri, name), r);
          else if (ftype === vscode.FileType.File) out.push(r);
          if (out.length >= 20_000) return;
        }
      };
      await walk(root, dir === "." ? "" : dir);
      return out;
    },
    stat: async (p) => {
      const s = await vscode.workspace.fs.stat(this.fileUri(p));
      return { size: s.size };
    },
    readBinary: async (p) => {
      const data = await vscode.workspace.fs.readFile(this.fileUri(p));
      return { base64: Buffer.from(data).toString("base64"), size: data.byteLength };
    },
    writeBinary: async (p, b64) => {
      const abs = this.absPath(p);
      await fs.mkdir(path.dirname(abs), { recursive: true });
      const tmp = `${abs}.tmp-${process.pid}-${this.writeSeq++}`;
      try {
        await fs.writeFile(tmp, Buffer.from(b64, "base64"));
        await fs.rename(tmp, abs);
      } catch (e) {
        await fs.rm(tmp, { force: true }).catch(() => {});
        throw e;
      }
    },
    writeAtomic: async (p, content) => {
      const abs = this.absPath(p);
      await fs.mkdir(path.dirname(abs), { recursive: true });
      const tmp = `${abs}.tmp-${process.pid}-${this.writeSeq++}`;
      try {
        await fs.writeFile(tmp, content, "utf8");
        await fs.rename(tmp, abs);
      } catch (e) {
        await fs.rm(tmp, { force: true }).catch(() => {});
        throw e;
      }
    },
    appendLine: async (p, line) => {
      const abs = this.absPath(p);
      await fs.mkdir(path.dirname(abs), { recursive: true });
      const fh = await fs.open(abs, "a");
      try {
        await fh.write(`${line}\n`);
        await fh.sync();
      } finally {
        await fh.close();
      }
    },
    readLines: async (p) => {
      try {
        return (await fs.readFile(this.absPath(p), "utf8")).split("\n").filter((l) => l.length > 0);
      } catch {
        return [];
      }
    },
    delete: async (p) => {
      try {
        await fs.rm(this.absPath(p), { force: true });
      } catch {
        /* absent file is not an error */
      }
    },
  };

  readonly proc: HostPort["proc"] = { run: procRun };

  readonly diff: HostPort["diff"] = {
    preview: async (p, next) => {
      const uri = vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0].uri, p);
      await vscode.commands.executeCommand("vscode.diff", uri.with({ scheme: "untitled" }), uri, `Stewart: ${path.basename(p)}`);
    },
    show: async (p, before, after) => {
      const left = vscode.Uri.parse(this.diffDocs.put("before", p, before ?? ""));
      let right: vscode.Uri;
      try {
        right = (await this.docFor(p)).uri;
      } catch {
        right = vscode.Uri.parse(this.diffDocs.put("after", p, after ?? ""));
      }
      await vscode.commands.executeCommand("vscode.diff", left, right, `Stewart: ${path.basename(p)}`);
    },
  };

  readonly diag: HostPort["diag"] = {
    problems: async (p) => {
      const all = vscode.languages.getDiagnostics();
      const out: { path: string; line: number; message: string; severity: string }[] = [];
      const root = this.wsRoot();
      for (const [uri, diags] of all) {
        const rel = path.relative(root, uri.fsPath);
        if (p && rel !== p) continue;
        for (const d of diags) out.push({ path: rel, line: d.range.start.line + 1, message: d.message, severity: vscode.DiagnosticSeverity[d.severity] });
      }
      return out;
    },
  };

  readonly editor: HostPort["editor"] = {
    selection: async () => {
      const ed = vscode.window.activeTextEditor;
      if (!ed || ed.selection.isEmpty) return null;
      return {
        path: path.relative(this.wsRoot(), ed.document.uri.fsPath),
        text: ed.document.getText(ed.selection),
        startLine: ed.selection.start.line + 1,
        endLine: ed.selection.end.line + 1,
      };
    },
  };

  readonly workspace: HostPort["workspace"] = {
    roots: async () => (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath),
    /** Per-workspace storage: setup drafts, qualify/smoke scratch never mix between projects. */
    stateDir: async () => {
      if (!this.context.storageUri) {
        throw new Error("No workspace storage available (no workspace folder open?)");
      }
      return this.context.storageUri.fsPath;
    },
    trusted: async () => vscode.workspace.isTrusted,
  };

  private channel?: vscode.OutputChannel;
  log(line: string): void {
    (this.channel ??= vscode.window.createOutputChannel("Stewart")).appendLine(line);
  }

  /** Shared `~/.config/stewart` (same for every IDE/project); legacy globalStorage copy is migrated once. */
  async userConfigDir(): Promise<string> {
    return ensureUserConfigDir(sharedUserConfigDir(), [path.join(this.context.globalStorageUri.fsPath, "user-config")]);
  }

  async projectConfigDir(): Promise<string> {
    return path.join(this.wsRoot(), ".stewart");
  }
}
