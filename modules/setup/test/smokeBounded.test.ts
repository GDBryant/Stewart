import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bounded } from "../src/smoke.js";

const flush = () => vi.advanceTimersByTimeAsync(0); // microtasks run during the async advance

describe("bounded", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("an external abort is self-cleaning: advancing past the deadline settles nothing and aborts nothing again", async () => {
    const outer = new AbortController();
    const b = bounded(outer.signal, 10_000);
    const settled: string[] = [];
    void b.stop.then((why) => settled.push(why));
    expect(b.signal.aborted).toBe(false);

    outer.abort(new Error("user cancel"));
    await flush();
    expect(b.signal.aborted).toBe(true);
    expect(settled).toEqual(["aborted"]);

    // the cleared deadline must not fire: no second settle, no second abort with a new reason
    await vi.advanceTimersByTimeAsync(20_000);
    expect(settled).toEqual(["aborted"]);
    expect((b.signal.reason as Error).message).toBe("user cancel");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("an already-aborted signal creates no timer at all", async () => {
    const outer = new AbortController();
    outer.abort(new Error("early"));
    const b = bounded(outer.signal, 10_000);
    await flush();
    expect(b.signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("the deadline still settles a probe that is still hung when it fires", async () => {
    const b = bounded(new AbortController().signal, 10_000);
    expect(b.signal.aborted).toBe(false);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(b.signal.aborted).toBe(true);
    expect((b.signal.reason as Error).name).toBe("AbortError");
    expect(await b.stop).toBe("timeout");
    expect(vi.getTimerCount()).toBe(0);
  });
});
