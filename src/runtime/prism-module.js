const modules = new Map();

/** Inference modules are self-contained ESM; cached code needs no fetch interception. */
export async function importPrismModule(url, fetchResource) {
  const response = await fetchResource(url);
  if (!response.ok) throw new Error(`Unable to load Prism module (${response.status})`);
  const key = url + ":" + (response.headers.get("X-Playweft-AI-Revision") || "network");
  if (!modules.has(key)) {
    const task = (async () => {
      const objectUrl = URL.createObjectURL(new Blob([await response.arrayBuffer()], { type: "text/javascript" }));
      try {
        return await import(/* @vite-ignore */ objectUrl);
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    })().catch((error) => { modules.delete(key); throw error; });
    modules.set(key, task);
  }
  return modules.get(key);
}
