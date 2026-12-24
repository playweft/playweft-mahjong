import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "vite";

const DIRECTORY = "ai/prism-v760/";
const DATA = ["weights.json", "weights.bin", "hand-shape-v4.bin.gz"];
const MODULES = { "network.js": "src/runtime/prism/gpu-network.js", "encoder.js": "src/runtime/prism/encoder.generated.js" };
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const entry = (url, bytes) => ({ url, bytes: Buffer.byteLength(bytes), sha256: digest(bytes) });

/** Only inference dependencies enter the download; the source archive is excluded. */
export function prismPackage() {
  let root, base;
  let modules;
  // Vite serves .gz with Content-Encoding, but the manifest hashes the gzip
  // file itself. Send those exact bytes for both local servers.
  function serveCompressedTable(server, directory) {
    const file = DIRECTORY + "hand-shape-v4.bin.gz";
    server.middlewares.use(async (request, response, next) => {
      if (request.url?.split("?")[0] !== base + file) return next();
      try {
        const bytes = await readFile(resolve(root, directory, file));
        response.setHeader("Content-Type", "application/octet-stream");
        response.setHeader("Cache-Control", "no-cache");
        response.end(bytes);
      } catch (error) { next(error); }
    });
  }
  // Self-contained ESM can be imported from a cached Blob without a service
  // worker, a runtime import rewriter, or fetching relative dependencies.
  function buildModules() {
    return modules ??= Promise.all(Object.entries(MODULES).map(async ([name, source]) => {
      const result = await build({ root, configFile: false, envFile: false, publicDir: false, logLevel: "silent",
        build: { write: false, minify: true, rolldownOptions: { input: resolve(root, source),
          preserveEntrySignatures: "strict", output: { entryFileNames: name } } } });
      const output = (Array.isArray(result) ? result[0] : result).output;
      if (output.length !== 1 || output[0].type !== "chunk" || output[0].imports.length || output[0].dynamicImports.length)
        throw new Error(`Prism ${name} must be a self-contained module`);
      return { name, code: output[0].code };
    }));
  }
  return {
    name: "prism-package",
    configResolved(config) { root = config.root; base = config.base; },
    configurePreviewServer(server) { serveCompressedTable(server, server.config.build.outDir); },
    configureServer(server) {
      serveCompressedTable(server, server.config.publicDir);
      server.watcher.on("change", (file) => {
        if (file.startsWith(resolve(root, "src/runtime/prism"))) modules = undefined;
      });
      server.middlewares.use(async (request, response, next) => {
        const path = request.url?.split("?")[0];
        if (path !== `/${DIRECTORY}package.json` && !Object.keys(MODULES).some((name) => path === `/${DIRECTORY}${name}`)) return next();
        try {
          const built = await buildModules();
          const module = built.find(({ name }) => path === `/${DIRECTORY}${name}`);
          if (module) {
            response.setHeader("Content-Type", "text/javascript");
            response.setHeader("Cache-Control", "no-cache");
            response.end(module.code);
            return;
          }
          const resources = await Promise.all(DATA.map(async (name) => entry(`/${DIRECTORY}${name}`, await readFile(resolve(root, "public", DIRECTORY, name)))));
          resources.push(...built.map(({ name, code }) => entry(`/${DIRECTORY}${name}`, code)));
          response.setHeader("Content-Type", "application/json");
          response.setHeader("Cache-Control", "no-store");
          response.end(JSON.stringify({ version: 1, model: "epsilon-prism-v760", development: true, resources }));
        } catch (error) { next(error); }
      });
    },
    async generateBundle() {
      const resources = await Promise.all(DATA.map(async (name) => entry(`${base}${DIRECTORY}${name}`, await readFile(resolve(root, "public", DIRECTORY, name)))));
      for (const { name, code } of await buildModules()) {
        this.emitFile({ type: "asset", fileName: DIRECTORY + name, source: code });
        resources.push(entry(`${base}${DIRECTORY}${name}`, code));
      }
      this.emitFile({ type: "asset", fileName: `${DIRECTORY}package.json`,
        source: JSON.stringify({ version: 1, model: "epsilon-prism-v760", resources }) + "\n" });
    },
  };
}
