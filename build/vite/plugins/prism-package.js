import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { posix, resolve } from "node:path";

const DIRECTORY = "ai/prism-v760/";
const DATA = ["weights.json", "weights.bin", "hand-shape-v4.bin.gz"];
const DEVELOPMENT_MODULES = ["src/runtime/prism/encoder.generated.js", "src/runtime/prism/gpu-network.js",
  "src/runtime/prism/gpu-kernels.js", "src/runtime/prism-inputs.js"];
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const entry = (url, bytes) => ({ url, bytes: Buffer.byteLength(bytes), sha256: digest(bytes) });

/** Only inference dependencies enter the download; the source archive is excluded. */
export function prismPackage() {
  let root, base;
  return {
    name: "prism-package",
    configResolved(config) { root = config.root; base = config.base; },
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        if (request.url?.split("?")[0] !== `/${DIRECTORY}package.json`) return next();
        try {
          const resources = await Promise.all(DATA.map(async (name) => entry(`/${DIRECTORY}${name}`, await readFile(resolve(root, "public", DIRECTORY, name)))));
          for (const name of DEVELOPMENT_MODULES) {
            const source = await readFile(resolve(root, name));
            // Vite transforms source modules on demand. Their source revision
            // invalidates development caches; production verifies final bytes.
            resources.push({ url: `/${name}`, bytes: source.length, revision: digest(source) });
          }
          response.setHeader("Content-Type", "application/json");
          response.setHeader("Cache-Control", "no-store");
          response.end(JSON.stringify({ version: 1, model: "epsilon-prism-v760", development: true, resources }));
        } catch (error) { next(error); }
      });
    },
    async generateBundle(_options, bundle) {
      const resources = await Promise.all(DATA.map(async (name) => entry(`${base}${DIRECTORY}${name}`, await readFile(resolve(root, "public", DIRECTORY, name)))));
      const visited = new Set();
      const visit = (name) => {
        if (visited.has(name)) return;
        const output = bundle[name];
        if (!output) throw new Error(`Missing Prism inference dependency: ${name}`);
        visited.add(name);
        const source = output.type === "chunk" ? output.code : output.source;
        resources.push(entry(`${base}${name}`, source));
        const imports = [...String(source).matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)["'](\.[^"']+\.js)["']/g)];
        for (const [, relative] of imports) visit(posix.normalize(posix.join(posix.dirname(name), relative)));
      };
      const modules = Object.keys(bundle).filter((name) => /\/(?:encoder\.generated|gpu-network)-[^/]+\.js$/.test(name));
      if (!modules.some((name) => name.includes("/encoder.generated-")) || !modules.some((name) => name.includes("/gpu-network-")))
        throw new Error("Prism inference modules are missing from the build");
      modules.forEach(visit);
      this.emitFile({ type: "asset", fileName: `${DIRECTORY}package.json`,
        source: JSON.stringify({ version: 1, model: "epsilon-prism-v760", resources }) + "\n" });
    },
  };
}
