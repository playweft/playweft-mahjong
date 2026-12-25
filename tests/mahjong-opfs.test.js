import { estimatePrismSkill } from "../src/game/career/course-score.js";
import { createPaipuContentScores } from "../src/app/paipu-content-scores.js";
import { PRISM_SKILL_VERSION, PRISM_SKILL_DEFAULTS } from "../src/game/career/prism-skill.js";
import assert from "node:assert/strict";
import test from "node:test";
import { IDBFactory } from "fake-indexeddb";
import { usesMahjongOpfs } from "../src/storage/environment.js";
import { openMahjongPaipuOpfs } from "../src/storage/paipu-opfs.js";
import { saveMahjongPaipu, listMahjongPaipuSummaries, loadMahjongPaipu, setMahjongPaipuPinned, setMahjongPaipuContentScore } from "../src/storage/paipu-store.js";

function filesystem() {
  let failWrite = false;
  const notFound = () => new DOMException("Missing", "NotFoundError");
  function directory() {
    const children = new Map();
    return {
      kind: "directory", children,
      async getDirectoryHandle(name, { create = false } = {}) {
        if (!children.has(name)) { if (!create) throw notFound(); children.set(name, directory()); }
        return children.get(name);
      },
      async getFileHandle(name, { create = false } = {}) {
        if (!children.has(name)) {
          if (!create) throw notFound();
          let committed = "";
          children.set(name, {
            kind: "file",
            async getFile() { return { text: async () => committed }; },
            async createWritable() {
              let pending;
              return {
                async write(value) { if (failWrite) throw new DOMException("Full", "QuotaExceededError"); pending = value; },
                async close() { committed = pending; }, async abort() {},
              };
            },
          });
        }
        return children.get(name);
      },
      async removeEntry(name) { if (!children.delete(name)) throw notFound(); },
      async *entries() { yield* children; },
    };
  }
  const root = directory();
  return { root, open: () => openMahjongPaipuOpfs({ getDirectory: async () => root }), fail: () => { failWrite = true; } };
}
function record(id, time = 1) {
  return {
    id, format: "longern.riichi.paipu", formatVersion: 3, viewerPlayerId: "p1",
    status: "completed", completedAtMs: time, game: { matchType: "east" },
    players: [1,2,3,4].map(seat => ({ id: `p${seat}`, seat })),
    hands: [{ wall: "1m".repeat(136), commands: [], events: [], end: { kind: "exhaustive_draw", winnerSeats: [], results: [] } }],
    final: { scores: [25000,25000,25000,25000], ranks: [1,2,3,4] },
  };
}

test("only embedded Safari selects OPFS, including iPad desktop mode", () => {
  const ua = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15";
  const window = { parent: {} };
  assert.equal(usesMahjongOpfs({ window, navigator: { userAgent: ua } }), true);
  window.parent = window;
  assert.equal(usesMahjongOpfs({ window, navigator: { userAgent: ua } }), false);
  for (const userAgent of [ua.replace("Version/18.0", "CriOS/130"), "Chrome/130 Safari/537.36", ""]) {
    assert.equal(usesMahjongOpfs({ window: { parent: {} }, navigator: { userAgent } }), false);
  }
});

for (const backend of ["OPFS", "IndexedDB"]) {
  test(`${backend} upgrades a scored replay once, preserving its pin and marking even an unchanged result`, async () => {
    const options = backend === "OPFS" ? { opfs: await filesystem().open() } : { indexedDB: new IDBFactory() };
    const old = { ...record("old:1"), contentScore: 100, pinned: true };
    await saveMahjongPaipu(old, options);
    const load = (id) => loadMahjongPaipu(id, options);
    let reviews = 0, writes = 0;
    const scores = createPaipuContentScores({
      load, setScore: (id, score) => setMahjongPaipuContentScore(id, score, options),
      reviewReplay: async (r) => {
        reviews++;
        assert.equal(r.id, old.id);
        return estimatePrismSkill([{ losses: [0, .005], selected: 0 }]);
      },
      onSaved: () => { writes++; },
    });
    await scores.rescore(record("unscored"));
    await Promise.all([scores.rescore(old), scores.rescore(old)]);
    await scores.rescore(old);
    await scores.rescore(await load(old.id));
    assert.equal(reviews, 1);
    assert.equal(writes, 1);
    await saveMahjongPaipu({ ...old, contentScore: 75 }, options);
    assert.deepEqual(await load(old.id), { ...old, contentScoreVersion: PRISM_SKILL_VERSION });
    const [summary] = await listMahjongPaipuSummaries(options);
    assert.equal(summary.contentScoreVersion, PRISM_SKILL_VERSION);
    assert.equal(summary.contentScore, 100);
    assert.equal(summary.pinned, true);
  });

  test(`${backend} keeps the old score after incomplete review and reuses retained evidence on retry`, async () => {
    const options = backend === "OPFS" ? { opfs: await filesystem().open() } : { indexedDB: new IDBFactory() };
    const old = { ...record("old:1"), contentScore: 0, contentScoreVersion: "old" };
    await saveMahjongPaipu(old, options);
    const load = (id) => loadMahjongPaipu(id, options);
    let skill;
    const scores = createPaipuContentScores({
      load, setScore: (id, score) => setMahjongPaipuContentScore(id, score, options),
      reviewReplay: async () => null, findSkill: () => skill, estimate: estimatePrismSkill,
    });
    await scores.rescore(old);
    assert.deepEqual(await load(old.id), old);
    skill = { version: "prism-precision-mixture-v1", observations: [{ losses: [0, .005], selected: 0 }] };
    await scores.rescore(old);
    const updated = await load(old.id);
    assert.equal(updated.contentScore, 100);
    assert.equal(updated.contentScoreVersion, PRISM_SKILL_VERSION);
    assert.equal(await setMahjongPaipuContentScore(old.id, 17, { ...options, scoreVersion: "legacy" }), false);
    assert.equal((await load(old.id)).contentScore, 100);
  });

  test(`${backend} can finish a pending training score after reload and releases the evidence`, async () => {
    const options = backend === "OPFS" ? { opfs: await filesystem().open() } : { indexedDB: new IDBFactory() };
    const practice = { ...record("practice:2"), lobbyMode: "training" };
    const observations = [{ losses: [0, .005], selected: 0 }];
    await saveMahjongPaipu({ ...practice, pendingSkill: { version: PRISM_SKILL_VERSION, observations } }, options);
    await setMahjongPaipuPinned(practice.id, true, options);
    const [before] = await listMahjongPaipuSummaries(options);
    assert.equal(before.lobbyMode, "training");
    assert.equal(before.contentScorePending, true);
    assert.equal(before.pendingSkill, undefined);
    let attempts = 0;
    const scores = createPaipuContentScores({
      load: (id) => loadMahjongPaipu(id, options),
      setScore: (id, score) => setMahjongPaipuContentScore(id, score, options),
      estimate: async (rows) => {
        attempts++;
        assert.deepEqual(rows, observations);
        return { version: PRISM_SKILL_VERSION, config: PRISM_SKILL_DEFAULTS,
          diagnostics: { converged: attempts > 1 }, observations: rows.length, score: { mean: 78.25 } };
      },
    });
    await Promise.all([scores.prepare(before.id), scores.prepare(before.id)]);
    assert.equal(attempts, 1);
    assert.equal((await listMahjongPaipuSummaries(options))[0].contentScorePending, true);
    await scores.prepare(before.id);
    const [after] = await listMahjongPaipuSummaries(options);
    assert.equal(after.lobbyMode, "training");
    assert.equal(after.contentScore, 78.25);
    assert.equal(after.contentScorePending, undefined);
    assert.equal(after.pinned, true);
    assert.deepEqual(await loadMahjongPaipu(practice.id, options), { ...practice, contentScore: 78.25, contentScoreVersion: PRISM_SKILL_VERSION });
  });

  test(`${backend} attaches a late content score to the replay and its list entry`, async () => {
    const options = backend === "OPFS" ? { opfs: await filesystem().open() } : { indexedDB: new IDBFactory() };
    const placement = { ...record("placement:1", 2), lobbyMode: "career" };
    assert.equal(await setMahjongPaipuContentScore(placement.id, 82.46, options), false);
    await saveMahjongPaipu(placement, options);
    await saveMahjongPaipu(record("practice:1"), options);
    await Promise.all([
      setMahjongPaipuPinned(placement.id, true, options),
      setMahjongPaipuContentScore(placement.id, 82.46, options),
    ]);
    await saveMahjongPaipu(record("placement:1", 2), options);
    assert.deepEqual(await loadMahjongPaipu(placement.id, options), { ...placement, contentScore: 82.46, contentScoreVersion: PRISM_SKILL_VERSION });
    const [placementSummary, practiceSummary] = await listMahjongPaipuSummaries(options);
    assert.equal(placementSummary.lobbyMode, "career");
    assert.equal(placementSummary.contentScore, 82.46);
    assert.equal(placementSummary.pinned, true);
    assert.equal(practiceSummary.contentScore, undefined);
    assert.equal(await setMahjongPaipuContentScore(placement.id, 82.46, options), false);
    await assert.rejects(setMahjongPaipuContentScore(placement.id, 101, options), /invalid/i);
  });
}

test("OPFS paipu survives reopening, supports pinning, safe IDs and retention", async () => {
  const fs = filesystem();
  const options = { opfs: await fs.open(), maxRecords: 2 };
  await saveMahjongPaipu(record("one:/一",1), options);
  await setMahjongPaipuPinned("one:/一",true,options);
  await saveMahjongPaipu(record("two",2),options);
  assert.deepEqual((await saveMahjongPaipu(record("three",3),options)).evictedIds,["two"]);
  const reopened = { opfs: await fs.open() };
  assert.equal((await loadMahjongPaipu("one:/一",reopened)).id,"one:/一");
  const summaries = await listMahjongPaipuSummaries(reopened);
  assert.deepEqual(summaries.map(s=>s.id),["three","one:/一"]);
  assert.equal(summaries[1].pinned,true);
  assert.equal(await loadMahjongPaipu("two",reopened),null);
  assert.ok(fs.root.children.get("mahjong").children.has("paipu"));
});

test("failed writes retain prior records and do not evict history or leave empty files", async () => {
  const fs = filesystem(); const options = { opfs: await fs.open(), maxRecords: 1 };
  await saveMahjongPaipu(record("old"),options); fs.fail();
  await assert.rejects(saveMahjongPaipu(record("new"),options),{ name: "QuotaExceededError" });
  await assert.rejects(saveMahjongPaipu(record("old",2),options),{ name: "QuotaExceededError" });
  assert.equal((await loadMahjongPaipu("old",options)).completedAtMs,1);
  assert.deepEqual((await listMahjongPaipuSummaries(options)).map(s=>s.id),["old"]);
});

test("legacy migration copies missing records once, preserving existing OPFS values and pins", async () => {
  const fs=filesystem(); const opfs=await fs.open();
  await opfs.writeRecords(record("existing",10),{id:"existing",pinned:true},[]);
  let reads=0;
  const legacy=async()=>{reads++;return { records:[record("existing",1),record("legacy",2)], matches:[{id:"legacy",pinned:true}] };};
  await opfs.migrate(legacy); await (await fs.open()).migrate(legacy);
  assert.equal(reads,1);
  assert.equal((await opfs.readOne("records","existing")).completedAtMs,10);
  assert.equal((await opfs.readOne("matches","legacy")).pinned,true);
});

test("concurrent saves serialize retention decisions", async () => {
  const fs=filesystem(); const options={opfs:await fs.open(),maxRecords:1};
  await Promise.all([saveMahjongPaipu(record("a",1),options),saveMahjongPaipu(record("b",2),options)]);
  assert.deepEqual((await listMahjongPaipuSummaries(options)).map(s=>s.id),["b"]);
});
