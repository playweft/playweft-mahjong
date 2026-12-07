/** Separate from the rules queue so GPU initialization never delays playback. */
export function createReplayAnalyzer() {
  const worker = new Worker(new URL("./replay-analysis-worker.js", import.meta.url), { type: "module" });
  let sequence = 0;
  let closed = false;
  const pending = new Map();
  function rejectAll(error) {
    for (const { reject, timer } of pending.values()) { clearTimeout(timer); reject(error); }
    pending.clear();
  }
  worker.addEventListener("message", ({ data }) => {
    const task = pending.get(data.id);
    if (!task) return;
    pending.delete(data.id);
    clearTimeout(task.timer);
    if (data.error) task.reject(new Error(data.error));
    else task.resolve(data.scores);
  });
  worker.addEventListener("error", (event) => rejectAll(new Error(event.message || "AI analysis failed")));
  return {
    evaluate(observation) {
      if (closed) return Promise.reject(new Error("Replay analyzer is closed"));
      const id = ++sequence;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error("AI analysis timed out"));
        }, 15000);
        pending.set(id, { resolve, reject, timer });
        try { worker.postMessage({ id, observation }); }
        catch (error) { clearTimeout(timer); pending.delete(id); reject(error); }
      });
    },
    close() {
      if (closed) return;
      closed = true;
      rejectAll(new Error("Replay analyzer is closed"));
      worker.terminate();
    },
  };
}
