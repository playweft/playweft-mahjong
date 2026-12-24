const values = (table) => Array.isArray(table) ? table : Object.values(table ?? {});

export function prismUnavailableError(cause) {
  return Object.assign(new Error("Prism AI unavailable", { cause }), { name: "PrismUnavailableError" });
}

/** Keeps the existing turn/claim contract while the policy runs asynchronously. */
export function createNeuralGameAi(game, policy, { prismPlayerIds, requirePrism = false } = {}) {
  function fallback(method, viewerId) {
    if (requirePrism) throw prismUnavailableError();
    return game[method](viewerId);
  }
  return {
    async aiDecision(viewerId) {
      if (!policy.available) return fallback("aiDecision", viewerId);
      const plan = game.prismRequests(viewerId, prismPlayerIds);
      if (!plan || plan.status === "lua") return fallback("aiDecision", viewerId);
      if (plan.status === "claiming" && plan.actorId === viewerId) return { status: "waiting_for_human", actorId: plan.actorId, version: plan.version };
      if (plan.status !== "acted" && plan.status !== "claiming") {
        return { status: plan.status, actorId: plan.actorId, version: plan.version };
      }
      const request = plan.status === "claiming"
        ? values(plan.requests).find((request) => request.actorId === plan.actorId)
        : values(plan.requests)[0];
      if (!request) return fallback("aiDecision", viewerId);
      const choice = await policy.choose(request, plan.version);
      if (!choice) return fallback("aiDecision", viewerId);
      return { status: "acted", actorId: choice.actorId, action: choice.action, version: plan.version };
    },
    async aiTurn(viewerId) {
      const outcome = await this.aiDecision(viewerId);
      if (outcome.status === "acted") {
        if (game.checkpoint().version !== outcome.version) {
          return { status: "idle", version: game.checkpoint().version, projection: game.view(viewerId) };
        }
        outcome.result = game.action(outcome.action, outcome.actorId);
        if (!outcome.result.accepted) throw new Error("AI action was rejected");
      }
      return { ...outcome, projection: game.view(viewerId) };
    },
    async aiClaimDecisions(viewerId) {
      if (!policy.available) return fallback("aiClaimDecisions", viewerId);
      const plan = game.prismRequests(viewerId, prismPlayerIds);
      if (!plan || plan.status !== "claiming") return fallback("aiClaimDecisions", viewerId);
      const decisions = [...values(plan.luaDecisions)];
      for (const request of values(plan.requests)) {
        const choice = await policy.choose(request, plan.version);
        if (!choice) return fallback("aiClaimDecisions", viewerId);
        decisions.push({ actorId: choice.actorId, action: choice.action, priority: choice.priority, distance: choice.distance });
      }
      return { status: "claiming", version: plan.version, decisions, human: plan.human };
    },
  };
}
