import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { mountUi } from "./helpers/ui.jsx";
import { HUMAN_ID, PLAYERS } from "../src/game/rules/constants.js";
import { createCareer, parseCareer, settleCareer, hasPendingLeagueResult, hasPendingFinalsResult } from "../src/game/career/career.js";
import { FINALS_QUALIFICATION_POINTS, finalsStandings } from "../src/game/career/finals.js";
import { careerSlotSummary } from "../src/game/career/slot-summary.js";
import { createCareerStore } from "../src/storage/career-store.js";
import { createMahjongSoloSave } from "../src/game/replay/solo-save.js";
import { createMahjongCareerResult } from "../src/ui/result/career-result-controller.js";

const ids = PLAYERS.map(({ id }) => id);
const seed = "0123456789abcdef0123456789abcdef";
function finish(career, id, scores, players = ids) {
  const save = createMahjongSoloSave({ randomSeed: seed, matchId: id, matchType: "hanchan", rules: {},
    playerName: "玩家", opponentNames: { right: "青岚", opposite: "织羽", left: "墨池" } });
  return parseCareer(JSON.stringify(settleCareer({ ...career, currentMatch: save }, { matchEnded: true, players, scores })));
}
function a1() {
  let career = createCareer();
  for (let index = 0; index < 3; index++) career = finish(career, `placement-${index}`, [40000, 30000, 20000, 10000]);
  return { ...career, tier: "A1", highestTier: "A1", placementResultSeen: true, currentMatch: null };
}
function qualify(points = FINALS_QUALIFICATION_POINTS, tier = "A1") {
  let career = { ...a1(), tier, highestTier: tier };
  for (let index = 0; index < 8; index++) {
    const ownPoints = index === 7 ? points : 0;
    const score = 15000 + ownPoints * 1000;
    career = finish(career, `league-${index}`, [score, 60000, (40000 - score) / 2, (40000 - score) / 2]);
  }
  return career;
}
function enterFinals() {
  const career = qualify();
  return { ...career, pendingLeagueResult: null, currentMatch: null };
}

test("only A1 qualifies at the inclusive fourth-place mean line after all eight matches", () => {
  const below = qualify(24.4);
  assert.equal(below.phase, "ranked");
  assert.equal(below.lastSettlement.outcome, "retained");
  const qualified = qualify();
  assert.equal(qualified.phase, "finals");
  assert.equal(qualified.tier, "A1");
  assert.equal(qualified.lastSettlement.outcome, "qualified");
  assert.equal(hasPendingLeagueResult(qualified), true);
  assert.equal(qualified.finals.results.length, 0);
  assert.equal(qualified.finals.number, 1);
  assert.deepEqual(qualified.period, { number: 2, results: [] });
  assert.equal(careerSlotSummary(qualified).outcomeText, "决赛进出");
  const lower = qualify(24.5, "A2");
  assert.equal(lower.phase, "ranked");
  assert.equal(lower.finals, null);
});

for (const humanWins of [true, false]) {
  test(`four finals retain individual identities across seats, award the actual winner, and resume A1 (human wins: ${humanWins})`, () => {
    let career = enterFinals();
    assert.equal(careerSlotSummary(career).total, 4);
    assert.equal(careerSlotSummary(career).points, 0, "qualification points do not carry into finals");
    const winner = humanWins ? HUMAN_ID : ids[2];
    for (let index = 0; index < 4; index++) {
      const players = [...ids.slice(index), ...ids.slice(0, index)];
      const scores = players.map((id) => id === winner ? 40000 : 20000);
      career = finish(career, `final-${index}`, scores, players);
      assert.equal(career.phase, index === 3 ? "ranked" : "finals");
      assert.equal(hasPendingFinalsResult(career), index === 3);
      const checkpoint = career.currentMatch;
      assert.deepEqual(settleCareer(career, { matchEnded: true, players, scores }), career, "settlement is idempotent");
      career = { ...career, currentMatch: null };
      if (index < 3) assert.equal(careerSlotSummary(career).number, index + 1);
      else assert.equal(checkpoint.matchId, career.lastFinals.matchId);
    }
    const standings = finalsStandings(career.lastFinals);
    assert.equal(standings[0].id, winner);
    assert.equal(standings[0].points, 180);
    assert.equal(standings.reduce((sum, player) => sum + player.points, 0), 0);
    assert.ok(standings.every((player) => player.results.length === 4));
    assert.equal(career.lastSettlement.outcome, humanWins ? "champion" : "finalist");
    assert.equal(career.tier, "A1");
    assert.deepEqual(career.period, { number: 2, results: [] });
    assert.equal(careerSlotSummary(career).total, 4);
    const acknowledged = { ...career, finalsResultSeen: true };
    assert.equal(careerSlotSummary(acknowledged).total, 8);
    assert.equal(careerSlotSummary(acknowledged).title, humanWins ? "雀王 · A1 联赛" : "A1 联赛");
    assert.equal(finish(acknowledged, "next-season", [30000, 40000, 20000, 10000]).period.results.length, 1);
  });
}

test("finals reject missing, duplicated, swapped, and incorrectly scored contestants after reload", () => {
  const active = finish(enterFinals(), "final-1", [40000, 30000, 20000, 10000]);
  for (const corrupt of [
    (career) => { career.finals.players[1].id = HUMAN_ID; },
    (career) => { career.finals.results[0].players.pop(); },
    (career) => { career.finals.results[0].players[1].playerId = "intruder"; },
    (career) => { career.finals.results[0].players[0].points += 10; },
    (career) => { career.finals.results[0].players[0].rank = 4; },
    (career) => { career.phase = "ranked"; },
  ]) {
    const career = structuredClone(active); corrupt(career);
    assert.throws(() => parseCareer(JSON.stringify(career)), /存档格式无效/);
  }
});

test("tied finals totals and finish counts use final-match rank, without privileging the human", () => {
  let career = enterFinals();
  for (let index = 0; index < 4; index++) {
    const players = [...ids.slice(index), ...ids.slice(0, index)];
    career = finish(career, `tie-${index}`, [25000, 25000, 25000, 25000], players);
  }
  const standings = finalsStandings(career.lastFinals);
  assert.ok(standings.every((row) => row.points === 0));
  assert.equal(standings[0].id, ids[3]);
  assert.equal(career.lastSettlement.outcome, "finalist");
});

test("most first places breaks a tied total before the last match's rank", () => {
  let career = enterFinals();
  for (let index = 0; index < 4; index++) career = finish(career, `first-count-${index}`,
    index < 2 ? [75000, 15000, 5000, 5000] : [-5000, 35000, 40000, 30000]);
  const standings = finalsStandings(career.lastFinals);
  assert.equal(standings[0].points, 40);
  assert.equal(standings[1].points, 40);
  assert.equal(standings[0].id, HUMAN_ID);
  assert.equal(standings[0].results.at(-1).rank, 4);
  assert.equal(standings[0].rankCounts[0], 2);
  assert.equal(standings[1].rankCounts[0], 0);
});

test("existing careers without finals fields load without recalculating settled A1 seasons", () => {
  const career = qualify();
  career.phase = "ranked";
  career.lastSettlement.outcome = "retained";
  career.pendingLeagueResult.outcome = "retained";
  delete career.finals; delete career.lastFinals; delete career.finalsResultSeen;
  const loaded = parseCareer(JSON.stringify(career));
  assert.equal(loaded.phase, "ranked");
  assert.equal(loaded.lastSettlement.outcome, "retained");
  assert.equal(hasPendingLeagueResult(loaded), true);
});

test("finals result shows all four score sheets, persists on back, and acknowledges once before next season", async () => {
  const window = new Window(); const unmount = mountUi(window.document);
  const entries = new Map();
  const store = createCareerStore({ getItem: (key) => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value) });
  store.activate(1); store.write(1, enterFinals());
  let career = store.read(1);
  for (let index = 0; index < 4; index++) career = finish(career, `ui-final-${index}`, [40000, 30000, 20000, 10000]);
  store.write(1, career);
  const starts = [];
  const page = createMahjongCareerResult({ document: window.document, careerStore: store, flush: async () => {},
    onStartLeague: async (slot) => starts.push(slot), onReturnToLobby: async () => {}, showError: assert.fail });
  try {
    assert.equal(page.show(store.read(1)), true);
    const panel = window.document.querySelector("#career-result");
    assert.equal(panel.querySelector("#career-result-title").textContent, "決勝結果");
    assert.equal(panel.querySelector("#career-result-grade").textContent, "雀王");
    assert.equal(panel.querySelector(".career-result-caption").textContent, "玩家");
    assert.equal(panel.querySelectorAll("tbody tr").length, 4);
    assert.equal(panel.querySelectorAll(`tr[data-finalist="${HUMAN_ID}"] td`).length, 6);
    assert.match(panel.querySelector("tbody tr").textContent, /\+180.0/);
    panel.querySelector("#career-result-start").click(); panel.querySelector("#career-result-start").click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(starts, [1]);
    assert.equal(hasPendingFinalsResult(store.read(1)), false);
    assert.equal(store.read(1).lastFinals.results.length, 4, "score sheets remain stored after acknowledgement");
    assert.equal(page.show(store.read(1)), false);
  } finally { page.destroy(); unmount(); await window.happyDOM.close(); }
});
