/** Estimate one completed match in a CPU worker, independently of play/review. */
export function estimateCareerContentScore(observations) {
  const worker = new Worker(new URL("./career-skill-worker.js", import.meta.url), { type: "module" });
  return new Promise((resolve, reject) => {
    const finish = (error, result) => {
      clearTimeout(timer); worker.terminate();
      if (error) reject(error); else resolve(result);
    };
    const timer = setTimeout(() => finish(new Error("Career content score timed out")), 120000);
    worker.addEventListener("message", ({ data }) => finish(data.error ? new Error(data.error) : null, data.result), { once: true });
    worker.addEventListener("error", (event) => finish(new Error(event.message || "Career content score worker failed")), { once: true });
    try { worker.postMessage({ observations }); } catch (error) { finish(error); }
  });
}
