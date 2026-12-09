/**
 * Single-flight step saver: at most one save in flight; steps that arrive while it runs coalesce into exactly
 * one more save afterwards. save() always reads live state at call time, so a later compaction is never
 * overwritten by an earlier snapshot. A failing save is logged through onFail and the saver keeps working.
 */
export function stepSaver(save: () => Promise<void>, onFail?: (e: unknown) => void): () => void {
  const fail = (e: unknown) => {
    try {
      onFail?.(e);
    } catch {
      // a failing logger must not stop saves
    }
  };
  let running = false;
  let more = false;
  return () => {
    if (running) {
      more = true;
      return;
    }
    running = true;
    void (async () => {
      do {
        more = false;
        let p: Promise<void>;
        try {
          p = save();
        } catch (e) {
          fail(e); // synchronous throw
          continue;
        }
        await Promise.resolve(p).catch((e) => fail(e)); // async rejection
      } while (more);
      running = false;
    })();
  };
}
