import { createLocalLuaGame } from "../local-lua-game.js";

import { evaluatePrismCareerDecision } from "../../game/career/prism-review.js";
import { createPrismPolicy } from "../prism-webgpu.js";
import { createNeuralGameAi, prismUnavailableError } from "../neural-game-ai.js";
import { replayAnalysisRequest } from "../../game/replay/ai-analysis.js";

let game;
let policy;
let neuralAi;

self.addEventListener("message", ({ data }) => {
  void handleRequest(data);
});

async function handleRequest({ id, type, payload = {} }) {
  try {
    const result = await handle(type, payload);
    self.postMessage({ id, ok: true, result });
  } catch (error) {
    self.postMessage({
      id,
      ok: false,
      error: {
        name: error?.name || "Error",
        message: error?.message || "Mahjong worker request failed",
      },
    });
  }
}

async function handle(type, payload) {
  if (type === "init") {
    policy?.close();
    game?.close();
    game = await createLocalLuaGame(payload.options);
    const prismPlayerIds = payload.options?.prismPlayerIds;
    policy = createPrismPolicy({ enabled: payload.options?.aiPolicy !== "lua" && prismPlayerIds?.length !== 0,
      resourceMode: payload.options?.resourceMode, resourcePolicy: payload.options?.resourcePolicy, buildVersion: payload.options?.buildVersion });
    const requirePrism = payload.options?.requirePrism === true;
    if (requirePrism) {
      // Fail before the deal if a worker cannot create the required GPU session.
      const ready = await policy.prepare().catch((error) => { throw prismUnavailableError(error); });
      if (!ready) throw prismUnavailableError();
    }
    neuralAi = createNeuralGameAi(game, policy, { prismPlayerIds, requirePrism });
    return {
      matchId: game.matchId,
      projection: game.view(payload.viewerId),
    };
  }
  if (!game) throw new Error("Mahjong worker is not initialized");
  if (type === "view") return game.view(payload.viewerId, payload.viewOptions);
  if (type === "checkpoint") return game.checkpoint();
  if (type === "exportPaipu") return game.exportPaipu();
  if (type === "replayAnalysisRequest") return replayAnalysisRequest(game, payload.actorId, payload.recordedAction);
  if (type === "restoreCheckpoint") {
    policy.reset();
    return {
      projection: game.restoreCheckpoint(payload.checkpoint, payload.viewerId),
    };
  }
  if (type === "loadReplayHand") {
    policy.reset();
    return {
      projection: game.loadReplayHand(payload.hand, payload.viewerId),
    };
  }
  if (type === "replayActions") {
    policy.reset();
    return replayActions(payload);
  }
  if (type === "reviewCareerDecision") {
    return evaluatePrismCareerDecision(game, policy, payload.action, payload.actorId, payload.state);
  }
  if (type === "action" || type === "claimResponse") {
    let careerReviewState;
    let careerAnalysis = null;
    if (payload.actionOptions?.evaluateCareer && ["discard", "riichi", "kan", "claim", "pass", "tsumo", "abort_nine"].includes(payload.action?.type)) {
      try {
        careerReviewState = game.careerReviewSnapshot(payload.actorId);
      } catch {
        careerAnalysis = { unavailable: true };
      }
    }
    const result = type === "claimResponse"
      ? game.claimResponse(payload.action, payload.actorId, payload.expectedVersion)
      : game.action(payload.action, payload.actorId);
    return {
      result,
      careerAnalysis: result?.accepted ? careerAnalysis : null,
      careerReviewState: result?.accepted ? careerReviewState : undefined,
      projection: result?.accepted || type === "claimResponse" ? game.view(payload.viewerId) : null,
    };
  }
  if (type === "aiTurn") {
    return neuralAi.aiTurn(payload.viewerId);
  }
  if (type === "aiDecision") {
    return neuralAi.aiDecision(payload.viewerId);
  }
  if (type === "aiClaimDecisions") return neuralAi.aiClaimDecisions(payload.viewerId);
  if (type === "aiAction") {
    return game.aiAction(payload.state, payload.actorId);
  }
  if (type === "legalActions") {
    return game.legalActions(payload.state, payload.viewerId);
  }
  if (type === "tenpaiReports") {
    return game.tenpaiReports(payload.state, payload.viewerId);
  }
  if (type === "tenpaiReport") {
    return game.tenpaiReport(payload.state, payload.tileId, payload.viewerId);
  }
  if (type === "currentTenpaiReport") {
    return game.currentTenpaiReport(payload.state, payload.viewerId);
  }
  if (type === "riichiWaitReport") {
    return game.riichiWaitReport(payload.state, payload.viewerId);
  }
  if (type === "currentGameTenpaiReport") {
    return game.currentGameTenpaiReport(payload.viewerId);
  }
  throw new TypeError(`Unknown Mahjong worker request: ${type}`);
}

function replayActions({
  actions,
  checkpoint,
  checkpointActionIndex = 0,
  replayHand,
  restart = false,
  viewerId,
} = {}) {
  if (!Array.isArray(actions)) {
    throw new TypeError("Mahjong replay actions must be an array");
  }

  let firstAction = 0;
  let checkpointError;
  if (replayHand) {
    game.loadReplayHand(replayHand, viewerId);
  } else if (checkpoint) {
    const actionIndex = Number(checkpointActionIndex);
    if (
      !Number.isInteger(actionIndex) ||
      actionIndex < 0 ||
      actionIndex > actions.length
    ) {
      throw new TypeError("Mahjong checkpoint action index is invalid");
    }
    try {
      game.restoreCheckpoint(checkpoint, viewerId);
      firstAction = actionIndex;
    } catch (error) {
      checkpointError = {
        name: error?.name || "Error",
        message: error?.message || "Mahjong checkpoint could not be restored",
      };
      game.restart(viewerId);
    }
  } else if (restart) {
    game.restart(viewerId);
  } else {
    throw new TypeError(
      "Mahjong replay needs a checkpoint, replay hand, or restart",
    );
  }

  for (let index = firstAction; index < actions.length; index += 1) {
    const entry = actions[index];
    if (!entry || typeof entry !== "object") {
      throw new TypeError(`Mahjong replay action ${index} is invalid`);
    }
    const result = game.action(entry.action, entry.actorId);
    if (result?.accepted) continue;
    const code = result?.error?.code || "unknown";
    throw new Error(`Mahjong replay action ${index} was rejected: ${code}`);
  }

  return {
    projection: game.view(viewerId),
    checkpointError,
  };
}
