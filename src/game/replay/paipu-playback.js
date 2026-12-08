/**
 * Turns a saved Mahjong paipu into a linear, seekable sequence. A position is
 * the number of steps already applied: position 0 is the first hand's deal-in.
 */
export function buildMahjongPaipuTimeline(record) {
  const hands = Array.isArray(record?.hands) ? record.hands : [];
  const steps = [];
  const handStarts = [];
  const drawPositionsBySeat = Array.from({ length: 4 }, () => []);

  for (let handIndex = 0; handIndex < hands.length; handIndex += 1) {
    const hand = hands[handIndex];
    if (!hand || !Array.isArray(hand.commands)) {
      throw new Error("Paipu hand has an invalid command log");
    }
    if (handIndex > 0) {
      steps.push({ kind: "next-hand", handIndex });
    }
    handStarts.push(steps.length);
    const handStart = steps.length;
    const dealer = Number(hand.round?.dealerSeat);
    if (Number.isInteger(dealer) && dealer >= 1 && dealer <= 4) drawPositionsBySeat[dealer - 1].push(handStart);
    // A recorded discard is preceded by either a draw or a successful chi/pon.
    // Use actual resolution events, not claim attempts: a losing chi may still
    // appear among the accepted responses before another player's pon resolves.
    let drawnSeat = dealer;
    const discards = [];
    const events = Array.isArray(hand.events) ? hand.events : Object.values(hand.events ?? {});
    for (const event of events) {
      if (event.type === "drew") drawnSeat = Number(event.playerIndex);
      else if (event.type === "claimed") drawnSeat = 0;
      else if (event.type === "discarded" || event.type === "riichi") {
        const seat = Number(event.playerIndex);
        discards.push({ seat, tile: event.tile, drew: drawnSeat === seat });
        drawnSeat = 0;
      }
    }
    let discardIndex = 0;
    for (let commandIndex = 0; commandIndex < hand.commands.length; commandIndex += 1) {
      const command = hand.commands[commandIndex];
      if (!command?.action || !Number.isInteger(command.seat)) {
        throw new Error("Paipu command is invalid");
      }
      const type = command.action.type;
      let drew = ["ankan", "kakan", "tsumo", "abort_nine"].includes(type);
      if (type === "discard" || type === "riichi") {
        const discard = discards[discardIndex++];
        drew = discard?.drew && discard.seat === command.seat && discard.tile === command.action.tile;
      }
      if (drew) drawPositionsBySeat[command.seat - 1]?.push(steps.length);
      steps.push({
        kind: "action",
        handIndex,
        commandIndex,
        command,
      });
    }
    const lastEvent = events.at(-1);
    if (lastEvent?.type === "drew") drawPositionsBySeat[Number(lastEvent.playerIndex) - 1]?.push(steps.length);
  }

  if (!hands.length) throw new Error("Paipu has no hands");
  return { hands, steps, handStarts,
    drawPositionsBySeat: drawPositionsBySeat.map((positions) => [...new Set(positions)].sort((a, b) => a - b)) };
}

function drawNeighbor(timeline, position, seat, next) {
  const current = clampPaipuPosition(timeline, position);
  const positions = timeline.drawPositionsBySeat?.[seat - 1] ?? [];
  let low = 0, high = positions.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (positions[middle] < current || (next && positions[middle] === current)) low = middle + 1;
    else high = middle;
  }
  return positions[next ? low : low - 1] ?? current;
}

export function paipuPreviousDrawPosition(timeline, position, seat) {
  return drawNeighbor(timeline, position, seat, false);
}

export function paipuNextDrawPosition(timeline, position, seat) {
  return drawNeighbor(timeline, position, seat, true);
}

export function paipuHandIndexAtPosition(timeline, position) {
  const safePosition = clampPaipuPosition(timeline, position);
  let handIndex = 0;
  for (let index = 1; index < timeline.handStarts.length; index += 1) {
    if (timeline.handStarts[index] > safePosition) break;
    handIndex = index;
  }
  return handIndex;
}

export function clampPaipuPosition(timeline, position) {
  return Math.max(0, Math.min(timeline.steps.length, Math.trunc(Number(position) || 0)));
}

export function paipuNextHandPosition(timeline, position) {
  const handIndex = paipuHandIndexAtPosition(timeline, position);
  return timeline.handStarts[handIndex + 1] ?? timeline.steps.length;
}

export function paipuPreviousHandPosition(timeline, position) {
  const handIndex = paipuHandIndexAtPosition(timeline, position);
  if (handIndex === 0) return 0;
  return timeline.handStarts[handIndex - 1];
}

/**
 * Counts only recorded actions already applied in the current hand. Synthetic
 * navigation steps (such as next-hand) are deliberately excluded.
 */
export function paipuActionCountAtPosition(timeline, position) {
  const safePosition = clampPaipuPosition(timeline, position);
  const handIndex = paipuHandIndexAtPosition(timeline, safePosition);
  const handStart = timeline.handStarts[handIndex] ?? 0;
  return timeline.steps
    .slice(handStart, safePosition)
    .filter((step) => step.kind === "action" && step.handIndex === handIndex)
    .length;
}
