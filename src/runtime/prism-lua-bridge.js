// Public observation and legal-action boundary. The rules stay authoritative.
export const PRISM_LUA_BRIDGE = String.raw`
do
  local original_setup, original_action = setup, on_action

  local function pai(tile)
    local code = tile_code(tile)
    if code:sub(2) == "z" then return ({"E","S","W","N","P","F","C"})[tonumber(code:sub(1,1))] end
    return code:sub(1,1) == "0" and ("5" .. code:sub(2) .. "r") or code
  end
  local function tiles(values)
    local out = {}
    for _, tile in ipairs(values) do out[#out+1] = pai(tile) end
    return out
  end
  local function emit(s, event)
    s.prismHistory[#s.prismHistory+1] = event
  end
  local function start(s)
    s.prismHistory, s.prismDoraCount = {}, 0
    local hands = {}
    for seat, id in ipairs(s.players) do hands[seat] = tiles(s.hands[id]) end
    emit(s, {type="start_kyoku", bakaze=({"E","S","W","N"})[s.roundWind],
      kyoku=s.handNumber, oya=s.dealerIndex-1, honba=s.honba, kyotaku=s.riichiSticks,
      scores=copy_array(s.scores), dora_marker=pai(s.deadWall[1]), tehais=hands})
    if s.drawnTile > 0 then emit(s, {type="tsumo", actor=s.turnIndex-1, pai=pai(s.drawnTile)}) end
  end

  function setup(context)
    local state = original_setup(context)
    start(state)
    return state
  end

  function on_action(s, action, context)
    local kan
    if s.prismHistory and action.type == "kan" then
      local seat = player_index(s, context.actor.id)
      local consumed = {}
      for _, tile in ipairs(hand_with_drawn(s, context.actor.id)) do
        if tile_type(tile) == action.tileType then consumed[#consumed+1] = tile end
      end
      if seat and action.kind == "ankan" then
        kan = {type="ankan", actor=seat-1, consumed=tiles(consumed)}
      elseif seat and consumed[1] then
        for _, meld in ipairs(s.melds[context.actor.id]) do
          if meld.kind == "pon" and tile_type(meld.tiles[1]) == action.tileType then
            kan = {type="kakan", actor=seat-1, pai=pai(consumed[1]), consumed=tiles(meld.tiles)}
          end
        end
      end
    end
    local result = original_action(s, action, context)
    if not result.accepted then return result end
    s = result.state
    if action.type == "next_hand" or action.type == "new_match" then start(s); return result end
    -- Older checkpoints can keep playing with Lua until the next hand starts.
    if not s.prismHistory then return result end
    if kan then emit(s, kan) end
    for _, event in ipairs(result.events or {}) do
      local seat = event.playerIndex and event.playerIndex-1
      if event.type == "drew" then
        if s.kanCount > s.prismDoraCount then
          s.prismDoraCount = s.kanCount
          emit(s, {type="dora", dora_marker=pai(s.deadWall[2*s.kanCount+1])})
        end
        emit(s, {type="tsumo", actor=seat, pai=pai(event.tile)})
      elseif event.type == "discarded" or event.type == "riichi" then
        if event.type == "riichi" then emit(s, {type="reach", actor=seat}) end
        emit(s, {type="dahai", actor=seat, pai=pai(event.tile), tsumogiri=event.fromDrawn == true})
        if event.type == "riichi" then emit(s, {type="reach_accepted", actor=seat, scores=copy_array(s.scores)}) end
      elseif event.type == "claimed" and event.kind ~= "ankan" and event.kind ~= "kakan" then
        local meld = s.melds[event.player][#s.melds[event.player]]
        local consumed = {}
        for _, tile in ipairs(meld.tiles) do
          if tile ~= meld.calledTile then consumed[#consumed+1] = pai(tile) end
        end
        emit(s, {type=event.kind == "kan" and "daiminkan" or event.kind, actor=seat,
          target=event.fromIndex-1, pai=pai(event.tile), consumed=consumed})
      elseif event.type == "won" then
        emit(s, {type="hora", actor=seat, target=event.method == "ron" and event.fromIndex-1 or seat, pai=pai(event.tile)})
      elseif event.type == "draw_game" or event.type == "abortive_draw" then
        emit(s, {type="ryukyoku"})
      end
    end
    if s.phase == "hand_ended" then emit(s, {type="end_kyoku", scores=copy_array(s.scores)}) end
    return result
  end

  local function can_finish(s, id, option)
    if option.kind ~= "chi" and option.kind ~= "pon" then return true end
    local forbidden, consumed = kuikae_forbidden_types(option), {}
    for _, tile in ipairs(option.tileIds) do consumed[tile] = true end
    for _, tile in ipairs(s.hands[id]) do
      if not consumed[tile] and not forbidden[tile_type(tile)] then return true end
    end
    return false
  end
  local function identity(tile)
    return tile_type(tile) .. (RED_FIVES[tile] and "r" or "")
  end

  function __playweft_prism_public_history(s, seat)
    if not s.prismHistory then return nil end
    local public = {}
    for _, event in ipairs(s.prismHistory) do
      local visible = {}
      for key, value in pairs(event) do
        if key ~= "tehais" and key ~= "pai" then visible[key] = copy_record_value(value) end
      end
      if event.type == "start_kyoku" then
        visible.tehais = {}
        for other=1,4 do visible.tehais[other] = other == seat and copy_array(event.tehais[other]) or {"?","?","?","?","?","?","?","?","?","?","?","?","?"} end
      end
      if event.pai then visible.pai = event.type == "tsumo" and event.actor ~= seat-1 and "?" or event.pai end
      public[#public+1] = visible
    end
    return public
  end

  function __playweft_prism_request(s, actor_id)
    local seat = player_index(s, actor_id)
    if not seat or not s.prismHistory or s.phase == "hand_ended" then return nil end
    local options, seen = {}, {}
    local function add(action, wire, priority, distance)
      options[#options+1] = {action=action, wire=wire, priority=priority or 0, distance=distance or 0}
    end
    if s.phase == "claiming" then
      local _, claimant = pending_claimant_for_player(s, actor_id)
      if not claimant then return nil end
      add({type="pass"}, {type="pass"}, 0, claimant.distance)
      for index, option in ipairs(claimant.options) do
        if can_finish(s, actor_id, option) then
          local low, red = tile_type(s.lastDiscard.tile), false
          for _, tile in ipairs(option.tileIds or {}) do
            low = math.min(low, tile_type(tile)); red = red or RED_FIVES[tile] == true
          end
          local kind = option.kind == "kan" and "daiminkan" or option.kind
          local key = kind .. ":" .. low .. ":" .. tostring(red)
          if not seen[key] then
            seen[key] = true
            add({type="claim", option=index}, {type=kind, tile=s.lastDiscard.tile-1, low=low-1, consumeRed=red},
              option_priority(option.kind), claimant.distance)
          end
        end
      end
    elseif s.phase == "playing" and s.turnIndex == seat then
      local forbidden, discards = s.kuikaeForbidden[actor_id] or {}, {}
      local function discard(tile)
        local key = identity(tile)
        if forbidden[tile_type(tile)] or seen[key] then return end
        seen[key], discards[key] = true, tile
        add({type="discard", tileId=tile}, {type="discard", tile=tile-1, tsumogiri=tile == s.drawnTile})
      end
      if s.drawnTile > 0 then discard(s.drawnTile) end
      for _, tile in ipairs(s.riichi[actor_id] and {s.drawnTile} or hand_with_drawn(s,actor_id)) do discard(tile) end
      local riichi = {}
      for _, tile in ipairs(riichi_discards(s, actor_id)) do
        local key = identity(tile)
        if not forbidden[tile_type(tile)] and not riichi[key] then
          riichi[key] = true
          tile = discards[key]
          add({type="riichi", tileId=tile}, {type="riichi", tile=tile-1, tsumogiri=tile == s.drawnTile})
        end
      end
      if s.drawnTile > 0 and not s.riichi[actor_id] then
        for _, tile in ipairs(s.hands[actor_id]) do
          if identity(tile) == identity(s.drawnTile) and not forbidden[tile_type(tile)] then
            add({type="discard", tileId=tile}, {type="discard", tile=tile-1, tsumogiri=false})
            if riichi[identity(tile)] then add({type="riichi", tileId=tile}, {type="riichi", tile=tile-1, tsumogiri=false}) end
            break
          end
        end
      end
      for _, option in ipairs(self_kan_options(s, actor_id)) do
        add({type="kan", kind=option.kind, tileType=option.tileType}, {type=option.kind, tile=(option.tileType-1)*4})
      end
      if s.drawnTile > 0 and score_hand(s, seat, s.drawnTile, "tsumo") then add({type="tsumo"}, {type="tsumo"}) end
      if can_abort_nine(s, actor_id) then add({type="abort_nine"}, {type="abort_nine"}) end
    else return nil end
    return {actorId=actor_id, seat=seat-1, events=__playweft_prism_public_history(s, seat), options=options,
      furiten=(s.tempFuriten and s.tempFuriten[actor_id] == true) or (s.riichiFuriten and s.riichiFuriten[actor_id] == true)}
  end
end
`;
