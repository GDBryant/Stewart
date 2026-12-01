import { describe, expect, it } from "vitest";
import { ManagedChannel, type ChannelAdapter } from "@stewart/channels";
import { runFunction, type Engine, type EngineEvent, type EngineTurn } from "@stewart/engines";
import { STEWART_GUIDANCE_MARKER, type RunEvent } from "@stewart/protocol";
import { screenSystemText } from "../src/policyScreen.js";
import { harness, makeConfig } from "./harness.js";

const adapter: ChannelAdapter = { type: "fake", listModels: async () => ["m"], probeCaps: async () => ({}), chat: async function* () {} };
const channel = (rules: boolean): ManagedChannel => {
  const ch = new ManagedChannel(adapter, { id: "c", type: "fake", enabled: true, maxParallel: 8 });
  if (rules) ch.setRules(["passwords"]);
  return ch;
};
const notices = (events: RunEvent[]) => events.filter((e) => e.kind === "policy.notice");
const HUGE = "x".repeat(2_000_001);

describe("screenSystemText", () => {
  it("blocks an uninspectable (over 2,000,000 chars) system prompt with an error and a blocked notice", () => {
    const out = screenSystemText(HUGE, channel(true));
    expect(out.error).toMatch(/^business_policy:/);
    expect(out.system).toBe("[message withheld by business policy: passwords]");
    expect(out.events).toEqual([{ kind: "policy.notice", channel: "c", rule: "passwords", action: "blocked", where: "system", msgIndex: 0 }]);
  });

  it("redacts a secret without an error", () => {
    const out = screenSystemText("intro\npassword=hunter2", channel(true));
    expect(out.error).toBeUndefined();
    expect(out.system).not.toContain("hunter2");
    expect(out.events).toMatchObject([{ action: "redacted", where: "system" }]);
  });

  it("passes everything through when the rule is off", () => {
    const out = screenSystemText(HUGE, channel(false));
    expect(out).toEqual({ system: HUGE, events: [] });
  });
});

describe("attempt with an uninspectable system prompt", () => {
  const huge = () => {
    const base = makeConfig();
    return makeConfig({ roles: [{ ...base.roles[0], prompt: HUGE }] });
  };
  const counting = () => {
    const box = { runs: 0 };
    const engine: Engine = {
      id: "native-loop",
      caps: { ownTools: false, ownContext: false },
      complete: runFunction,
      async *run(turn: EngineTurn) {
        box.runs++;
        turn.transcript.push({ role: "assistant", content: "done" });
        yield { kind: "finished", reason: "stop" } as EngineEvent;
      },
    };
    return { engine, box };
  };
  const stopAsks = (h: ReturnType<typeof harness>) => {
    const timer = setInterval(() => {
      for (const ev of h.events) {
        const q = ev as { kind: string; questionId?: string };
        if (q.kind === "ask_user" && q.questionId) h.interaction.resolveAnswer(q.questionId, "Stop");
      }
    }, 5);
    return () => clearInterval(timer);
  };

  it("fails with a business_policy error without running the engine", async () => {
    const { engine, box } = counting();
    const h = harness({ config: huge(), engine, channel: channel(true) });
    const stop = stopAsks(h);
    try {
      await h.svc.send({ text: "go" });
      const fin = (await h.waitFor("run.finished", 5000)) as { status: string; error?: string };
      expect(box.runs).toBe(0);
      expect(fin.status).toBe("failed");
      expect(fin.error).toContain("business_policy:");
      expect(notices(h.events)).toMatchObject([{ action: "blocked", where: "system", rule: "passwords" }]);
    } finally {
      stop();
    }
  });

  it("runs the engine when the rule is off", async () => {
    const { engine, box } = counting();
    const h = harness({ config: huge(), engine, channel: channel(false) });
    await h.svc.send({ text: "go" });
    expect(await h.waitFor("run.finished", 5000)).toMatchObject({ status: "done" });
    expect(box.runs).toBe(1);
    expect(notices(h.events)).toEqual([]);
  });
});

describe("steer under the passwords rule", () => {
  const gated = () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const seen: string[] = [];
    const engine: Engine = {
      id: "native-loop",
      caps: { ownTools: false, ownContext: false },
      complete: runFunction,
      async *run(turn: EngineTurn) {
        await gate;
        await turn.beforeModelTurn?.();
        seen.push(...turn.transcript.map((m) => m.content));
        turn.transcript.push({ role: "assistant", content: "done" });
        yield { kind: "finished", reason: "stop" } as EngineEvent;
      },
    };
    return { engine, release: () => release(), seen };
  };

  it("redacts a secret steer in the saved history and emits a redacted notice", async () => {
    const { engine, release, seen } = gated();
    const h = harness({ engine, channel: channel(true) });
    const { runId, sessionId } = await h.svc.send({ text: "go" });
    await h.waitFor("run.started");
    expect(h.svc.steer(runId, "password=hunter2")).toEqual({ ok: true });
    release();
    expect(await h.waitFor("run.finished")).toMatchObject({ status: "done" });
    expect(seen.join("\n")).not.toContain("hunter2");
    const saved = h.files[`/tmp/st/history/${sessionId}.json`];
    expect(saved).not.toContain("hunter2");
    expect(saved).toContain("[Stewart: secret redacted]");
    expect(notices(h.events)).toMatchObject([{ runId, roleId: "lead", action: "redacted", where: "user", rule: "passwords" }]);
  });

  it("keeps a clean steer and emits no notice", async () => {
    const { engine, release } = gated();
    const h = harness({ engine, channel: channel(true) });
    const { runId, sessionId } = await h.svc.send({ text: "go" });
    await h.waitFor("run.started");
    h.svc.steer(runId, "use file b");
    release();
    await h.waitFor("run.finished");
    expect(h.files[`/tmp/st/history/${sessionId}.json`]).toContain(`${STEWART_GUIDANCE_MARKER}use file b`);
    expect(notices(h.events)).toEqual([]);
  });

  it("keeps a secret steer raw when the rule is off", async () => {
    const { engine, release } = gated();
    const h = harness({ engine, channel: channel(false) });
    const { runId, sessionId } = await h.svc.send({ text: "go" });
    await h.waitFor("run.started");
    h.svc.steer(runId, "password=hunter2");
    release();
    await h.waitFor("run.finished");
    expect(h.files[`/tmp/st/history/${sessionId}.json`]).toContain("hunter2");
    expect(notices(h.events)).toEqual([]);
  });
});
