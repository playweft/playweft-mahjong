import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, readdir } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { chromium } from "playwright-core";

// Run after npm run build. Optional --base=/mahjong-test/ checks a subpath build.
const base =
  process.argv.find((arg) => arg.startsWith("--base="))?.slice(7) || "/";
const root = resolve("dist");
const site = resolve(root, base.slice(1));
const manifest = JSON.parse(
  await readFile(resolve(site, "ai/prism-v760/package.json"), "utf8"),
);
const resourcePaths = new Set(manifest.resources.map(({ url }) => url));
const network = [];
let blockResources = false;
let downloadGate;
let metadataGate;
const mime = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".woff2": "font/woff2",
};
const server = createServer(async (request, response) => {
  const path = new URL(request.url, "http://localhost").pathname;
  network.push(path);
  if (path === base + "ai/prism-v760/package.json" && metadataGate)
    await metadataGate;
  if (blockResources && resourcePaths.has(path)) {
    response.writeHead(503);
    response.end("Neural network intentionally offline");
    return;
  }
  if (resourcePaths.has(path) && downloadGate) await downloadGate;
  const file = resolve(
    root,
    `.${decodeURIComponent(path)}`,
    path.endsWith("/") ? "index.html" : "",
  );
  if (!file.startsWith(root + sep)) {
    response.writeHead(403);
    response.end();
    return;
  }
  try {
    const bytes = await readFile(file);
    response.writeHead(200, {
      "Content-Type": mime[extname(file)] || "application/octet-stream",
      "Cache-Control": "no-cache",
    });
    response.end(bytes);
  } catch {
    response.writeHead(404);
    response.end();
  }
});
let browser;
try {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  browser = await chromium.launch({
    ...(process.env.PRISM_BROWSER_PATH
      ? { executablePath: process.env.PRISM_BROWSER_PATH }
      : { channel: "chrome" }),
    headless: true,
    args: [
      "--enable-unsafe-webgpu",
      ...(process.platform === "darwin" ? ["--use-angle=metal"] : []),
    ],
  });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    locale: "zh-CN",
  });
  const resizeViewport = async (viewport) => {
    await page.setViewportSize(viewport);
    await page.waitForFunction(
      (expected) =>
        Math.abs(
          parseFloat(
            getComputedStyle(
              document.querySelector("#mahjong-viewport"),
            ).getPropertyValue("--mahjong-viewport-scale"),
          ) - expected,
        ) < 0.0001,
      Math.min(viewport.width / 1280, viewport.height / 720),
    );
  };
  const warnings = [],
    errors = [];
  page.on("console", (message) => {
    if (message.text().includes("Prism WebGPU unavailable")) warnings.push(message.text());
    if (message.text().includes("Prism career review failed"))
      console.error(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${port}${base}`);
  await page.locator("#setup-panel").waitFor({ state: "visible" });
  let releaseMetadata;
  metadataGate = new Promise((resolve) => {
    releaseMetadata = resolve;
  });
  const question = page.waitForEvent("dialog");
  await page.locator('[data-lobby-target="career"]').click();
  await page
    .locator('[data-lobby-page="career"]')
    .waitFor({ state: "visible" });
  assert.equal(
    await page.locator('[data-lobby-target="career"]').isDisabled(),
    false,
  );
  assert.deepEqual(
    await page.evaluate(async () =>
      (await navigator.serviceWorker.getRegistrations()).map(
        ({ scope }) => scope,
      ),
    ),
    [],
  );
  releaseMetadata();
  metadataGate = undefined;
  const first = await question;
  assert.match(first.message(), /^模块将占用约 7\.9 MB/);
  await first.dismiss();
  await page.waitForFunction(
    () => document.querySelector("#setup-panel").dataset.lobbyView === "career",
  );
  assert.deepEqual(
    network.filter((path) => resourcePaths.has(path)),
    [],
  );
  const menuBeforeDownload = await page
    .locator(".setup-menu-paper")
    .boundingBox();
  let releaseDownload;
  downloadGate = new Promise((resolve) => {
    releaseDownload = resolve;
  });
  const approved = page.waitForEvent("dialog");
  await page.locator('[data-career-slot="1"]').click({ noWaitAfter: true });
  const secondClick = page.locator("#career-opening button").click({ noWaitAfter: true });
  await (await approved).accept();
  await secondClick;
  const progress = page.locator("dialog.career-resource-download");
  await progress.waitFor({ state: "visible" });
  assert.equal(
    await progress.evaluate((element) => element.matches(":modal")),
    true,
    "download blocks interaction with the lobby",
  );
  assert.equal(
    await progress.getByRole("progressbar").getAttribute("aria-valuenow"),
    "0",
  );
  assert.match(await progress.innerText(), /0%/);
  assert.doesNotMatch(await progress.innerText(), /\b(?:MB|KB|bytes)\b/);
  assert.deepEqual(
    await page.locator(".setup-menu-paper").boundingBox(),
    menuBeforeDownload,
    "progress never shifts the menu",
  );
  const card = await progress.boundingBox();
  assert.ok(Math.abs(card.x + card.width / 2 - 720) < 2);
  assert.ok(Math.abs(card.y + card.height / 2 - 450) < 2);
  assert.ok(
    Math.abs(card.width - 380 * Math.min(1440 / 1280, 900 / 720)) < 1,
    "top-layer dialog uses the game scale",
  );
  await page.screenshot({ path: "/tmp/playweft-prism-download-dialog.png" });
  await resizeViewport({ width: 844, height: 475 });
  const landscapeCard = await progress.boundingBox();
  assert.ok(
    Math.abs(landscapeCard.width - 380 * Math.min(844 / 1280, 475 / 720)) < 1,
  );
  assert.ok(Math.abs(landscapeCard.x + landscapeCard.width / 2 - 422) < 1);
  assert.ok(Math.abs(landscapeCard.y + landscapeCard.height / 2 - 237.5) < 1);
  assert.equal(
    await progress.evaluate((element) => element.matches(":modal")),
    true,
  );
  await page.screenshot({
    path: "/tmp/playweft-prism-download-dialog-landscape.png",
  });
  await resizeViewport({ width: 390, height: 844 });
  const mobileCard = await progress.boundingBox();
  assert.ok(mobileCard.x >= 0 && mobileCard.x + mobileCard.width <= 390);
  assert.ok(
    Math.abs(mobileCard.width - 380 * Math.min(390 / 1280, 844 / 720)) < 1,
    "small viewports must not clamp the dialog before applying its scale",
  );
  await page.screenshot({
    path: "/tmp/playweft-prism-download-dialog-mobile.png",
  });
  await page.keyboard.press("Escape");
  await progress.waitFor({ state: "detached" });
  releaseDownload();
  downloadGate = undefined;
  await resizeViewport({ width: 1440, height: 900 });
  assert.equal(
    await page.locator("#setup-panel").getAttribute("data-lobby-view"),
    "career",
  );
  await page
    .locator('[data-lobby-page="career"] [data-lobby-target="home"]')
    .click();
  await page.locator('[data-lobby-page="home"]').waitFor({ state: "visible" });
  network.length = 0;
  const retryQuestion = page.waitForEvent("dialog");
  const retryClick = page
    .locator('[data-lobby-target="career"]')
    .click({ noWaitAfter: true });
  await (await retryQuestion).accept();
  await retryClick;
  await page
    .locator('[data-lobby-page="career"]')
    .waitFor({ state: "visible", timeout: 30000 });
  await page
    .locator("dialog.career-resource-download")
    .waitFor({ state: "detached" });
  await page.screenshot({ path: "/tmp/playweft-prism-career-menu.png" });
  const downloads = network.filter((path) => resourcePaths.has(path));
  assert.equal(downloads.length, resourcePaths.size);
  const session = await page.context().newCDPSession(page);
  await session.send("Network.clearBrowserCache");
  blockResources = true;
  network.length = 0;
  await page.reload();
  let repeatedQuestion = false;
  page.on("dialog", async (dialog) => {
    repeatedQuestion = true;
    await dialog.dismiss();
  });
  await page.locator('[data-lobby-target="career"]').click();
  await page
    .locator('[data-lobby-page="career"]')
    .waitFor({ state: "visible" });
  assert.equal(repeatedQuestion, false);
  const workerFile = (await readdir(resolve(site, "assets"))).find((name) =>
    /^local-game-worker-.*\.js$/.test(name),
  );
  assert.ok(workerFile);
  const match = await page.evaluate(
    async ({ workerUrl, base }) => {
      function connection() {
        const worker = new Worker(workerUrl, { type: "module" });
        const pending = new Map();
        let serial = 0;
        worker.onmessage = ({ data }) => {
          const task = pending.get(data.id);
          pending.delete(data.id);
          data.ok
            ? task.resolve(data.result)
            : task.reject(new Error(data.error.message));
        };
        return {
          worker,
          request: (type, payload = {}) =>
            new Promise((resolve, reject) => {
              const id = ++serial;
              pending.set(id, { resolve, reject });
              worker.postMessage({ id, type, payload });
            }),
        };
      }
      const game = connection(),
        reviewer = connection();
      const options = {
        sourceUrl: location.origin + base + "game.lua",
        players: [0, 1, 2, 3].map((i) => ({ id: `p${i}` })),
        playerId: "p0",
        randomSeed: "0000000000000000000000003fd62b01",
        settings: {
          matchType: "hanchan",
          initialDealerSeat: 1,
          canonicalMatchSeats: true,
        },
      };
      await game.request("init", {
        options: { ...options, prismPlayerIds: ["p1", "p2", "p3"] },
        viewerId: "p0",
      });
      await reviewer.request("init", { options, viewerId: "p0" });
      const reviews = [];
      let skipped = 0,
        snapshots = 0,
        final,
        steps = 0;
      async function analyze(outcome, action) {
        if (!outcome.careerReviewState) return;
        snapshots++;
        const before = await game.request("checkpoint");
        const result = await reviewer.request("reviewCareerDecision", {
          state: outcome.careerReviewState,
          action,
          actorId: "p0",
        });
        if (
          JSON.stringify(await game.request("checkpoint")) !==
          JSON.stringify(before)
        )
          throw new Error("Review changed the authoritative game");
        if (result?.unavailable)
          throw new Error(
            "A real GPU review was unavailable: " +
              JSON.stringify({
                steps,
                action,
                phase: outcome.careerReviewState.phase,
                claimants: outcome.careerReviewState.claimants,
              }),
          );
        if (result?.eligible) reviews.push(result.review);
        else skipped++;
      }
      try {
        for (; steps < 2000; steps++) {
          const checkpoint = await game.request("checkpoint");
          final = checkpoint.state;
          if (final.matchEnded) break;
          if (final.phase === "hand_ended") {
            await game.request("action", {
              action: { type: "next_hand" },
              actorId: "p0",
            });
            continue;
          }
          if (steps === 32)
            await game.request("restoreCheckpoint", {
              checkpoint,
              viewerId: "p0",
            });
          if (final.phase === "claiming") {
            const plan = await game.request("aiClaimDecisions", {
              viewerId: "nobody",
            });
            let version = plan.version;
            for (const choice of Object.values(plan.decisions).sort(
              (a, b) => b.priority - a.priority || a.distance - b.distance,
            )) {
              const outcome = await game.request("claimResponse", {
                action: choice.action,
                actorId: choice.actorId,
                viewerId: "p0",
                expectedVersion: version,
                actionOptions: { evaluateCareer: choice.actorId === "p0" },
              });
              if (!outcome.result.accepted && !outcome.result.skipped)
                throw new Error("Claim rejected");
              version = outcome.result.version;
              if (outcome.result.accepted && choice.actorId === "p0")
                await analyze(outcome, choice.action);
            }
          } else {
            const choice = await game.request("aiDecision", {
              viewerId: "nobody",
            });
            const outcome = await game.request("action", {
              action: choice.action,
              actorId: choice.actorId,
              viewerId: "p0",
              actionOptions: { evaluateCareer: choice.actorId === "p0" },
            });
            if (!outcome.result.accepted) throw new Error("Turn rejected");
            if (choice.actorId === "p0") await analyze(outcome, choice.action);
          }
        }
        if (reviews.some((review) => review.policy !== "epsilon-prism-v760"))
          throw new Error("Neural review fell back to heuristic scoring");
        if (reviews.some((review) => "quality" in review || "major" in review))
          throw new Error("Retired quality statistics leaked into career review");
        return {
          steps,
          matchEnded: final.matchEnded,
          reviews: reviews.length,
          snapshots,
          skipped,
          meanValueLoss: reviews.reduce((sum, review) => sum + review.scoreLoss, 0) / reviews.length,
        };
      } finally {
        game.worker.terminate();
        reviewer.worker.terminate();
      }
    },
    { workerUrl: base + "assets/" + workerFile, base },
  );
  assert.equal(match.matchEnded, true);
  assert.ok(match.reviews > 30);
  assert.deepEqual(
    network.filter((path) => resourcePaths.has(path)),
    [],
    "new workers must use Cache Storage with HTTP cache cleared and inference endpoints disabled",
  );
  assert.deepEqual(warnings, []);
  assert.deepEqual(errors, []);
  assert.deepEqual(
    await page.evaluate(async () =>
      (await navigator.serviceWorker.getRegistrations()).map(
        ({ scope }) => scope,
      ),
    ),
    [],
  );
  assert.ok(!network.some((path) => path.endsWith("/sw.js")));
  console.log(
    JSON.stringify(
      {
        base,
        bytes: manifest.resources.reduce(
          (sum, resource) => sum + resource.bytes,
          0,
        ),
        resourceFiles: resourcePaths.size,
        cancelPreventedDownload: true,
        modalDownloadCancellation: true,
        cachedEntrySkippedPrompt: true,
        inferenceNetworkRequestsAfterReload: 0,
        serviceWorkerRegistrations: 0,
        match,
        warnings,
        errors,
      },
      null,
      2,
    ),
  );
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}
