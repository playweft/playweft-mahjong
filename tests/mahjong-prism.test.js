import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import test from "node:test";
import * as encoder from "../src/runtime/prism/encoder.generated.js";
import { preparePrismInputs } from "../src/runtime/prism-inputs.js";
import { createPrismPolicy } from "../src/runtime/prism-webgpu.js";
import { createNeuralGameAi } from "../src/runtime/neural-game-ai.js";
import { createLocalLuaGame } from "../src/runtime/local-lua-game.js";

const fixtures = JSON.parse(gunzipSync(await readFile(new URL("./fixtures/prism-v760/reference.json.gz", import.meta.url))));

test("Prism public encoding matches original Java inputs including all six gate kinds", async () => {
  encoder.initialize(new Int8Array(gunzipSync(await readFile(new URL("../public/ai/prism-v760/hand-shape-v4.bin.gz", import.meta.url)))));
  for (const { name, wire, raw: expected } of fixtures) {
    const raw = JSON.parse(encoder.encode(JSON.stringify(wire)));
    for (const [key, tensor] of Object.entries(raw)) {
      assert.deepEqual(tensor.shape, expected[key].shape, `${name} ${key} shape`);
      assert.equal(tensor.data.length, expected[key].data.length);
      for (let i = 0; i < tensor.data.length; i += 1) {
        assert.ok(Math.abs(tensor.data[i] - expected[key].data[i]) < 1e-6, `${name} ${key}[${i}]`);
      }
    }
    const prepared = preparePrismInputs(raw);
    const count = raw.RELATION.shape[0] ** 2;
    for (let segment = 0; segment < 7; segment += 1) {
      for (let index = 0; index < count; index += 1) {
        const word = expected.CODES.data[index * 2 + Number(segment >= 4)];
        const value = (word >>> ((segment % 4) * 4)) & 15;
        assert.equal(prepared.RELATION_CODES.data[segment * count + index], value, `${name} relation`);
      }
    }
    encoder.encode(JSON.stringify({ key: wire.key, close: true }));
  }
});

test("Prism observations hide all opponent draws and starting hands and retain legal physical actions", async (t) => {
  const source = await readFile(new URL("../src/game/rules/game.lua", import.meta.url), "utf8");
  t.mock.method(globalThis, "fetch", async () => new Response(source));
  const game = await createLocalLuaGame({ sourceUrl: "https://test/game.lua", players: [0, 1, 2, 3].map((i) => ({ id: `p${i}` })),
    randomSeed: "0000000000000000000000003fd62b01", settings: { initialDealerSeat: 1, canonicalMatchSeats: true } });
  t.after(() => game.close());
  let checked = 0;
  for (let step = 0; step < 50; step += 1) {
    const checkpoint = structuredClone(game.checkpoint());
    if (checkpoint.state.phase === "hand_ended") break;
    const plan = game.prismRequests("nobody");
    for (const request of Object.values(plan.requests)) {
      for (const event of Object.values(request.events)) {
        if (event.type === "start_kyoku") {
          Object.values(event.tehais).forEach((hand, seat) => {
            assert.ok(Object.values(hand).every((tile) => seat === request.seat || tile === "?"));
          });
        } else if (event.type === "tsumo" && event.actor !== request.seat) assert.equal(event.pai, "?");
      }
      for (const option of Object.values(request.options)) {
        game.restoreCheckpoint(structuredClone(checkpoint));
        assert.equal(game.action(option.action, request.actorId).accepted, true, JSON.stringify(option));
        checked += 1;
      }
    }
    game.restoreCheckpoint(structuredClone(checkpoint));
    if (plan.status === "claiming") {
      const baseline = game.aiClaimDecisions("nobody");
      let version = baseline.version;
      const choices = Object.values(baseline.decisions).sort((a, b) => b.priority - a.priority || a.distance - b.distance);
      for (const choice of choices) version = game.claimResponse(choice.action, choice.actorId, version).version;
    } else game.aiTurn("nobody");
  }
  assert.ok(checked > 100);
  const old = structuredClone(game.checkpoint());
  delete old.state.prismHistory;
  game.restoreCheckpoint(old);
  assert.equal(game.prismRequests("nobody"), null);
});

test("unsupported WebGPU leaves the Lua policy available without loading neural assets", async () => {
  const policy = createPrismPolicy({ gpu: null, fetchResource: () => assert.fail("unexpected neural download") });
  const game = { aiDecision: () => ({ status: "acted", action: { type: "discard", tileId: 1 } }), prismRequests: () => assert.fail("unexpected encoding") };
  assert.equal((await createNeuralGameAi(game, policy).aiDecision("human")).action.tileId, 1);
  policy.close();
});

test("finals never substitute Lua when Prism is unavailable or cannot choose an action", async () => {
  const game = {
    aiDecision: () => assert.fail("finals must not use Lua"),
    aiClaimDecisions: () => assert.fail("finals claims must not use Lua"),
    prismRequests: () => ({ status: "claiming", actorId: "p1", version: 1, luaDecisions: [], requests: [{ actorId: "p1" }] }),
  };
  for (const available of [false, true]) {
    const ai = createNeuralGameAi(game, { available, choose: async () => null }, { requirePrism: true, prismPlayerIds: ["p1", "p2", "p3"] });
    await assert.rejects(ai.aiDecision("human"), { name: "PrismUnavailableError" });
    await assert.rejects(ai.aiClaimDecisions("human"), { name: "PrismUnavailableError" });
  }
});

test("a forced legal move skips the encoder, model download and GPU", async () => {
  const policy = createPrismPolicy({ gpu: {}, loadRuntime: () => assert.fail("unexpected GPU startup"),
    loadEncoder: () => assert.fail("unexpected encoding"), fetchResource: () => assert.fail("unexpected model download") });
  const action = { type: "discard", tileId: 42 };
  assert.deepEqual((await policy.choose({ actorId: "p1", options: [{ action }] }, 5)).action, action);
  policy.close();
});

test("a model initialization failure falls back once and never applies a partial claim plan", async () => {
  let warnings = 0;
  const policy = createPrismPolicy({ gpu: {}, loadRuntime: async () => { throw new Error("device lost"); },
    loadEncoder: async () => ({}), fetchResource: async () => new Response(new Uint8Array()), onUnavailable: () => warnings += 1 });
  const baseline = { status: "claiming", version: 7, decisions: [{ actorId: "p1", action: { type: "pass" } }] };
  const ai = createNeuralGameAi({ prismRequests: () => ({ status: "claiming", version: 7, requests: [{ actorId: "p1" }] }), aiClaimDecisions: () => baseline }, policy);
  assert.equal(await ai.aiClaimDecisions("human"), baseline);
  assert.equal(await ai.aiClaimDecisions("human"), baseline);
  assert.equal(warnings, 1);
  policy.close();
});

test("an asynchronous turn cannot apply a decision after the position changes", async () => {
  let apply = 0;
  const game = {
    prismRequests: () => ({ status: "acted", version: 1, requests: [{ actorId: "p1" }] }),
    checkpoint: () => ({ version: 2 }), view: () => ({ state: {} }), action: () => apply += 1,
  };
  const policy = { available: true, choose: async () => ({ actorId: "p1", action: { type: "discard", tileId: 2 } }) };
  assert.equal((await createNeuralGameAi(game, policy).aiTurn("human")).status, "idle");
  assert.equal(apply, 0);
});

test("the single-actor claim API also respects a player's fixed Prism strategy", async () => {
  const action = { type: "claim", option: 2 };
  const game = { prismRequests: () => ({ status: "claiming", version: 4, actorId: "p1", requests: [{ actorId: "p1" }] }),
    aiDecision: () => assert.fail("Prism claimant must not switch to Lua") };
  const policy = { available: true, choose: async (request) => ({ actorId: request.actorId, action }) };
  const ai = createNeuralGameAi(game, policy, { prismPlayerIds: ["p1"] });
  assert.deepEqual(await ai.aiDecision("human"), { status: "acted", actorId: "p1", action, version: 4 });
  assert.equal((await ai.aiDecision("p1")).status, "waiting_for_human");
});

test("a failed GPU inference releases its model and falls back to the current Lua decision", async () => {
  let releases = 0;
  const fixture = fixtures[0];
  const request = { actorId: "p1", seat: fixture.wire.seat, events: fixture.wire.events,
    options: fixture.wire.actions.map((wire, index) => ({ wire, action: { type: "discard", tileId: index + 1 } })) };
  const policy = createPrismPolicy({ gpu: {}, onUnavailable: () => {},
    loadRuntime: async () => ({ createPrismGpuNetwork: async () => ({ run: async () => { throw new Error("device lost"); }, close: () => releases += 1 }) }),
    loadEncoder: async () => ({ initialize() {}, encode: () => JSON.stringify(fixture.raw) }),
    fetchResource: async (url) => url.endsWith("weights.json") ? new Response("{}") : new Response(new Uint8Array(16)),
  });
  const baseline = { status: "acted", actorId: "p1", action: { type: "discard", tileId: 99 }, version: 3 };
  const game = { prismRequests: () => ({ status: "acted", version: 3, requests: [request] }), aiDecision: () => baseline };
  assert.equal(await createNeuralGameAi(game, policy).aiDecision("human"), baseline);
  assert.equal(policy.available, false);
  assert.equal(releases, 1);
});

for (const prismActor of ["p1", "p2"]) {
  test(`mixed claims keep the same snapshot and ron priority with ${prismActor} on Prism`, async (t) => {
    const source = await readFile(new URL("../src/game/rules/game.lua", import.meta.url), "utf8");
    t.mock.method(globalThis, "fetch", async () => new Response(`${source}
      local initial = setup
      function setup(context)
        local s = initial(context)
        local function ids(types)
          local copies, tiles = {}, {}
          for _,kind in ipairs(types) do copies[kind]=(copies[kind] or 0)+1; tiles[#tiles+1]=(kind-1)*4+copies[kind] end
          return tiles
        end
        s.hands.p0=ids({1,2,4,6,8,10,13,16,19,22,25,28,31})
        s.hands.p1=ids({3,3,1,4,7,10,13,16,19,22,25,28,31})
        s.hands.p2=ids({1,2,4,5,6,10,11,12,19,20,21,28,28})
        s.riichi.p2=true
        s.drawnTile,s.turnIndex=9,4
        return on_action(s,{type="discard",tileId=9},{actor={id="p3"}}).state
      end
      local choose = choose_ai_claim
      choose_ai_claim=function(state,claimant,ron_only)
        if not ron_only then
          for index,option in ipairs(claimant.options) do
            if option.kind=="pon" then return {type="claim",option=index} end
          end
        end
        return choose(state,claimant,ron_only)
      end
    `));
    const game = await createLocalLuaGame({ sourceUrl: "https://test/game.lua", players: [0, 1, 2, 3].map((i) => ({ id: `p${i}` })),
      playerId: "p0", randomSeed: "0000000000000000000000003fd62b01", settings: { initialDealerSeat: 1, canonicalMatchSeats: true } });
    t.after(() => game.close());
    const before = structuredClone(game.checkpoint());
    const queried = [];
    const policy = { available: true, async choose(request) {
      queried.push(request.actorId);
      const option = Object.values(request.options).find((option) => option.wire.type === (request.actorId === "p2" ? "ron" : "pon"));
      assert.ok(option);
      return { actorId: request.actorId, ...option };
    } };
    const plan = await createNeuralGameAi(game, policy, { prismPlayerIds: [prismActor] }).aiClaimDecisions("p0");
    assert.deepEqual(queried, [prismActor]);
    assert.deepEqual(game.checkpoint(), before);
    assert.deepEqual(plan.decisions.map((choice) => choice.actorId).sort(), ["p1", "p2"]);
    const choices = plan.decisions.sort((a, b) => b.priority - a.priority || a.distance - b.distance);
    assert.equal(choices[0].actorId, "p2");
    const result = game.claimResponse(choices[0].action, "p2", plan.version);
    assert.equal(result.accepted, true);
    assert.equal(game.view().state.winType, "ron");
    assert.equal(game.claimResponse(choices[1].action, "p1", result.version).skipped, true);
  });
}
