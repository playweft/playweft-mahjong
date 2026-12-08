const tileKey = (id) => `${Math.floor((id - 1) / 4) + 1}:${[17, 53, 89].includes(id) ? "red" : "plain"}`;

export function decisionKey(state, actorId, action) {
  if (action.type === "pass") return "pass";
  if (action.type === "tsumo" || action.type === "abort_nine") return action.type;
  if (action.type === "kan") return `kan:${action.kind}:${action.tileType}`;
  if (action.type === "claim") {
    const claimants = Array.isArray(state.claimants) ? state.claimants : Object.values(state.claimants ?? {});
    const option = claimants.find((claimant) => claimant.playerId === actorId)?.options?.[action.option - 1];
    if (!option) return null;
    const tiles = Array.isArray(option.tileIds) ? option.tileIds : Object.values(option.tileIds ?? {});
    return `${option.kind}:${tiles.map(tileKey).sort().join(",")}`;
  }
  return `${action.type}:${tileKey(action.tileId)}`;
}
