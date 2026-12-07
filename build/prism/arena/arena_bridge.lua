-- Append after the pinned game source and the existing experiment's engine.lua.
do
  local base_on_action = on_action
  local base_reset = ach_reset
  local active

  local function pai(tile)
    local code = tile_code(tile)
    if code:sub(2) == "z" then return ({"E","S","W","N","P","F","C"})[tonumber(code:sub(1,1))] end
    return code:sub(1, 1) == "0" and ("5" .. code:sub(2) .. "r") or code
  end

  local function emit(event)
    active.events[#active.events + 1] = event
  end

  local function tiles(values)
    local out = {}
    for _, tile in ipairs(values) do out[#out + 1] = pai(tile) end
    return out
  end

  local function start(s)
    local hands = {}
    for seat, id in ipairs(s.players) do hands[seat] = tiles(s.hands[id]) end
    emit({
      type = "start_kyoku", bakaze = ({"E", "S", "W", "N"})[s.roundWind],
      kyoku = s.handNumber, oya = s.dealerIndex - 1, honba = s.honba,
      kyotaku = s.riichiSticks, scores = copy_array(s.scores),
      dora_marker = pai(s.deadWall[1]), tehais = hands,
    })
    if s.drawnTile > 0 then
      emit({type = "tsumo", actor = s.turnIndex - 1, pai = pai(s.drawnTile)})
    end
  end

  function prism_reset(seed)
    active = base_reset(seed)
    active.events = {}
    start(active.state)
    return active
  end

  function on_action(s, action, context)
    local kan
    if action.type == "kan" then
      local seat = player_index(s, context.actor.id)
      local hand = hand_with_drawn(s, context.actor.id)
      local consumed = {}
      for _, tile in ipairs(hand) do
        if tile_type(tile) == action.tileType then consumed[#consumed + 1] = tile end
      end
      if action.kind == "ankan" then
        kan = {type="ankan", actor=seat-1, consumed=tiles(consumed)}
      else
        local previous
        for _, meld in ipairs(s.melds[context.actor.id]) do
          if meld.kind == "pon" and tile_type(meld.tiles[1]) == action.tileType then previous = meld end
        end
        kan = {type="kakan", actor=seat-1, pai=pai(consumed[1]), consumed=tiles(previous.tiles)}
      end
    end
    local result = base_on_action(s, action, context)
    if not active or not result.accepted then return result end
    s = result.state
    if action.type == "next_hand" then
      start(s)
      return result
    end
    if kan then emit(kan) end
    for _, event in ipairs(result.events or {}) do
      local seat = event.playerIndex and event.playerIndex - 1
      if event.type == "drew" then
        if s.kanCount > (active.dora_count or 0) then
          active.dora_count = s.kanCount
          emit({type="dora", dora_marker=pai(s.deadWall[2*s.kanCount+1])})
        end
        emit({type="tsumo", actor=seat, pai=pai(event.tile)})
      elseif event.type == "discarded" or event.type == "riichi" then
        if event.type == "riichi" then emit({type="reach", actor=seat}) end
        emit({type="dahai", actor=seat, pai=pai(event.tile), tsumogiri=event.fromDrawn == true})
        if event.type == "riichi" then emit({type="reach_accepted", actor=seat, scores=copy_array(s.scores)}) end
      elseif event.type == "claimed" and event.kind ~= "ankan" and event.kind ~= "kakan" then
        local meld = s.melds[event.player][#s.melds[event.player]]
        local consumed = {}
        for _, tile in ipairs(meld.tiles) do
          if tile ~= meld.calledTile then consumed[#consumed+1] = pai(tile) end
        end
        emit({type=event.kind == "kan" and "daiminkan" or event.kind, actor=seat,
              target=event.fromIndex-1, pai=pai(event.tile), consumed=consumed})
      elseif event.type == "won" then
        emit({type="hora", actor=seat, target=event.method=="ron" and event.fromIndex-1 or seat,
              pai=pai(event.tile)})
      elseif event.type == "draw_game" or event.type == "abortive_draw" then
        emit({type="ryukyoku"})
      end
    end
    if s.phase == "hand_ended" then
      emit({type="end_kyoku", scores=copy_array(s.scores)})
      active.dora_count = 0
    end
    return result
  end

  function prism_menu(e, slot, code)
    active = e
    local plan = assert(e.slots[slot][code])
    local a = plan.action
    local s = e.state
    local wire = {type=a.type, tile=(a.tileId or 1)-1,
                  tsumogiri=a.tileId ~= nil and a.tileId == s.drawnTile}
    if a.type == "claim" then
      local _, claimant = pending_claimant_for_player(s, s.players[plan.seat])
      local option = claimant.options[a.option]
      wire.type = option.kind == "kan" and "daiminkan" or option.kind
      wire.tile = s.lastDiscard.tile-1
      local low, red = tile_type(s.lastDiscard.tile), false
      for _, tile in ipairs(option.tileIds or {}) do
        low = math.min(low, tile_type(tile))
        red = red or RED_FIVES[tile] == true
      end
      wire.low = low-1
      wire.consumeRed = red
    elseif a.type == "kan" then
      wire.type, wire.tile = a.kind, (a.tileType-1)*4
    end
    return wire
  end

  function prism_apply(e, choices)
    active = e
    return ach_apply(e, choices)
  end

  function prism_snapshot(e, seat)
    local s = e.state
    local hand = copy_array(s.hands[s.players[seat]])
    if s.phase=="playing" and s.turnIndex==seat and s.drawnTile>0 then hand[#hand+1]=s.drawnTile end
    local counts={}
    for i=1,34 do counts[i]=0 end
    for _,tile in ipairs(hand) do counts[tile_type(tile)]=counts[tile_type(tile)]+1 end
    return {hand=counts, scores=copy_array(s.scores), wall=#s.wall,
            melds=#s.melds[s.players[seat]], round=s.roundWind*4+s.handNumber-5}
  end
end
