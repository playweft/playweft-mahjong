-- Loaded after game.lua, in the same chunk, to share its rule helpers.
do
  local PLAYERS = {{id="p1"}, {id="p2"}, {id="p3"}, {id="p4"}}
  local KIND = {chi=0, pon=1, kan=2, ankan=3, kakan=4}
  local BONUS = {30, 10, -10, -30}
  local function relative(seat, other)
    return (other - seat) % 4
  end

  local function observation(s, seat)
    local parts = {}
    local function set(plane, index)
      parts[#parts + 1] = string.pack("<I2", plane * 34 + index)
    end
    local function tile(plane, id)
      if id and id > 0 then set(plane, tile_type(id)) end
    end
    local function bit(plane, flag)
      if flag then set(plane, 1) end
    end
    for offset = 0, 3 do
      local other = (seat - 1 + offset) % 4 + 1
      local id = s.players[other]
      local river = s.discards[id]
      local start = math.max(1, #river - 31)
      for j = start, #river do
        local d = river[j]
        local p = (offset * 32 + j - start) * 5
        tile(p, d.tile)
        if RED_FIVES[d.tile] then tile(p+1,d.tile) end
        if d.claimed then tile(p+2,d.tile) end
        if d.riichi then tile(p+3,d.tile) end
        if d.tsumogiri then tile(p+4,d.tile) end
      end
      for j, meld in ipairs(s.melds[id]) do
        local p = 640 + (offset * 4 + j - 1) * 13
        for k, id in ipairs(meld.tiles) do
          tile(p+k-1,id)
          if RED_FIVES[id] then tile(p+4+k-1,id) end
        end
        tile(p+8+assert(KIND[meld.kind], meld.kind),meld.tiles[1])
        if meld.fromIndex and meld.fromIndex > 0 then
          set(897 + offset * 4 + j - 1, relative(other,meld.fromIndex) + 1)
        end
      end
      -- Score bucket, relative lead, and 100-point suffix are separate.
      set(872+offset, math.max(1,math.min(34,math.floor(s.scores[other]/2500)+3)))
      set(876+offset, math.max(1,math.min(34,math.floor((s.scores[other]-s.scores[seat])/2500)+18)))
      local hundreds = math.floor(s.scores[other]/100) % 25
      set(913+offset, hundreds+1)
      bit(880+offset, s.riichi[id])
      bit(884+offset, s.ippatsu[id])
      bit(917+offset, s.doubleRiichi[id])
      bit(921+offset, s.firstTurn[id])
      set(925+offset, math.min(34,#river+1))
      set(929+offset, #s.melds[id]+1)
      if offset == 0 then
        local counts = {}
        for _, id in ipairs(s.hands[id]) do
          local k = tile_type(id)
          counts[k] = (counts[k] or 0) + 1
          set(847+counts[k],k)
          if RED_FIVES[id] then set(852,k) end
        end
      end
    end
    local player_id = s.players[seat]
    if s.phase == "playing" then
      tile(853,s.drawnTile)
      if RED_FIVES[s.drawnTile] then tile(854,s.drawnTile) end
    end
    for j=1,s.kanCount+1 do
      local id=s.deadWall[2*j-1]
      tile(854+j,id)
      if RED_FIVES[id] then tile(859+j,id) end
    end
    if s.phase == "claiming" and s.lastDiscard then
      tile(865,s.lastDiscard.tile)
      if RED_FIVES[s.lastDiscard.tile] then tile(866,s.lastDiscard.tile) end
      set(867,relative(seat,s.lastDiscard.playerIndex)+1)
      bit(868,s.lastDiscard.chankan)
      bit(869,s.lastDiscard.riichiDeclaration)
    end
    set(870,math.min(34,math.floor(#s.wall/3)+1))
    set(871,#s.wall%3+1)
    set(888,relative(seat,s.dealerIndex)+1)
    set(889,math.min(34,s.roundWind))
    set(890,s.handNumber)
    set(891,math.min(34,s.honba+1))
    set(892,math.min(34,s.riichiSticks+1))
    set(893,s.phase=="playing" and 1 or 2)
    bit(894,s.tempFuriten[player_id])
    bit(895,s.riichiFuriten[player_id])
    bit(896,s.rinshanWin and s.phase=="playing")
    for kind, forbidden in pairs(s.kuikaeForbidden[player_id] or {}) do
      if forbidden then set(933,kind) end
    end
    set(934,s.kanCount+1)
    bit(935,s.callOccurred)
    set(936,relative(seat,s.initialDealerIndex)+1)
    return table.concat(parts)
  end

  local function tile_action(id)
    if RED_FIVES[id] then
      return 35 + math.floor((tile_type(id)-1)/9)
    end
    return tile_type(id)
  end

  local function can_finish_call(s, id, option)
    if option.kind ~= "chi" and option.kind ~= "pon" then return true end
    local forbidden = kuikae_forbidden_types(option)
    local consumed = {}
    for _, tile in ipairs(option.tileIds) do consumed[tile] = true end
    for _, tile in ipairs(s.hands[id]) do
      if not consumed[tile] and not forbidden[tile_type(tile)] then return true end
    end
    return false
  end

  local function menu(s, seat, claimant)
    local actions, ids = {}, {}
    local function add(code, action, priority)
      if actions[code] then return end
      ids[#ids+1] = code
      actions[code] = {seat=seat, action=action, priority=priority or 0,
        distance=claimant and claimant.distance or 0}
    end
    local id = s.players[seat]
    if claimant then
      add(143,{type="pass"})
      local target = tile_type(s.lastDiscard.tile)
      for i,option in ipairs(claimant.options) do
        if not can_finish_call(s,id,option) then goto skip_option end
        local code
        local red, low = false,target
        for _,t in ipairs(option.tileIds) do
          low = math.min(low,tile_type(t))
          red = red or RED_FIVES[t] == true
        end
        if option.kind == "ron" then code = 145
        elseif option.kind == "kan" then code = 147
        elseif option.kind == "pon" then code = red and 149 or 148
        else code = 150 + (target-low)*2 + (red and 1 or 0) end
        add(code,{type="claim",option=i},option_priority(option.kind))
        ::skip_option::
      end
    else
      local forbidden = s.kuikaeForbidden[id] or {}
      local tiles = s.riichi[id] and {s.drawnTile} or hand_with_drawn(s,id)
      -- The drawn copy wins equivalence ties to preserve public tsumogiri.
      if s.drawnTile > 0 and not forbidden[tile_type(s.drawnTile)] then
        add(tile_action(s.drawnTile),{type="discard",tileId=s.drawnTile})
      end
      for _,t in ipairs(tiles) do
        if not forbidden[tile_type(t)] then add(tile_action(t),{type="discard",tileId=t}) end
      end
      for _,t in ipairs(riichi_discards(s,id)) do
        if not forbidden[tile_type(t)] then
          local dama = assert(actions[tile_action(t)])
          add(37+tile_action(t),{type="riichi",tileId=dama.action.tileId})
        end
      end
      -- Preserve the public choice between hand cut and drawn cut. Equivalent
      -- physical hand copies remain merged, but tsumogiri is a distinct action.
      if s.drawnTile > 0 and not s.riichi[id] then
        for _, t in ipairs(s.hands[id]) do
          if tile_action(t) == tile_action(s.drawnTile) and not forbidden[tile_type(t)] then
            add(156,{type="discard",tileId=t})
            if actions[37+tile_action(t)] then add(157,{type="riichi",tileId=t}) end
            break
          end
        end
      end
      for _,o in ipairs(self_kan_options(s,id)) do
        add((o.kind=="ankan" and 74 or 108)+o.tileType,{type="kan",kind=o.kind,tileType=o.tileType})
      end
      if s.drawnTile > 0 and score_hand(s,seat,s.drawnTile,"tsumo") then add(144,{type="tsumo"}) end
      if can_abort_nine(s,id) then add(146,{type="abort_nine"}) end
    end
    if #ids == 0 then
      error(("empty action set: seat=%d riichi=%s draw=%d hand=%s move=%d wind=%d handNumber=%d honba=%d"):
        format(seat, tostring(s.riichi[id]),s.drawnTile,table.concat(s.hands[id],","),s.moveCount,s.roundWind,s.handNumber,s.honba))
    end
    return actions,ids
  end

  local function apply(e, plan)
    local s = e.state
    local id = s.players[plan.seat]
    local r = on_action(s,plan.action,e.contexts[plan.seat])
    assert(r.accepted,r.error and r.error.code or "rejected action")
    e.state = r.state
    if plan.action.type == "discard" or plan.action.type == "riichi" then
      e.discards[plan.seat] = e.discards[plan.seat]+1
    end
    local from
    for _,event in ipairs(r.events) do
      if event.type == "won" and event.method == "ron" then from = event.fromIndex end
    end
    if from then e.deal_ins[from] = e.deal_ins[from]+1 end
  end

  function ach_reset(seed)
    local s = setup({players=PLAYERS,match={randomSeed=string.format("%x",seed),
      settings={matchType="hanchan",initialDealerSeat=1,canonicalMatchSeats=true}}})
    s.paipu = nil
    local e = {state=s, contexts={}, deal_ins={0,0,0,0}, discards={0,0,0,0}, hands=0}
    for seat,id in ipairs(s.players) do e.contexts[seat]={actor={id=id}} end
    return e
  end

  function ach_prepare(e)
    local s = e.state
    if s.matchEnded then
      local report = {}
      for i, points in ipairs(s.scores) do
        local rank = 1
        for j,opponent in ipairs(s.scores) do
          if opponent>points or (opponent==points and j<i) then rank=rank+1 end
        end
        report[i] = string.pack("<fI1I2I2", (points-25000)/1000+BONUS[rank],rank,e.deal_ins[i],e.discards[i])
      end
      return nil,table.concat(report),e.hands+1,e.baseline_call_fallbacks or 0
    end
    local slots, packed = {}, {}
    if s.phase == "hand_ended" then
      e.hands = e.hands+1
      e.settled_scores = copy_array(s.scores)
      apply(e,{seat=1,action={type="next_hand"}})
      return ach_prepare(e)
    end
    local function append(seat, claimant)
      local actions, ids = menu(s,seat,claimant)
      slots[#slots+1] = actions
      packed[#packed+1] = string.pack("<I1i4I1",seat,e.settled_scores and e.settled_scores[seat] or 25000,#ids)
      packed[#packed+1] = string.char(table.unpack(ids))
      local obs = #ids>1 and observation(s,seat) or ""
      packed[#packed+1] = string.pack("<s2",obs)
    end
    if s.phase == "claiming" then
      for _,c in ipairs(s.claimants) do
        if pending_claimant_for_player(s,c.playerId) then append(c.playerIndex,c) end
      end
    else
      append(s.turnIndex)
    end
    e.slots = slots
    return table.concat(packed)
  end

  function ach_apply(e, chosen)
    assert(#chosen==#e.slots,"wrong response count")
    local plans = {}
    for j,choices in ipairs(e.slots) do
      local code = string.byte(chosen,j)
      local plan
      if code == 0 then
        local _,any = next(choices)
        local seat = any.seat
        local a = ai_action(e.state,e.state.players[seat])
        local _, equivalent
        for _,candidate in pairs(choices) do
          local b = candidate.action
          if a and a.type==b.type and a.option==b.option and a.kind==b.kind and a.tileType==b.tileType then
            if a.tileId==b.tileId then plan=candidate; break end
            if a.tileId and b.tileId and tile_action(a.tileId)==tile_action(b.tileId) then equivalent=candidate end
          end
        end
        -- Baseline actions are sent to the engine verbatim, including the
        -- physical tile selected by the existing AI.
        if not plan and not equivalent and a and a.type=="claim" then
          local _,claimant=pending_claimant_for_player(e.state,e.state.players[seat])
          local option=claimant.options[a.option]
          if can_finish_call(e.state,e.state.players[seat],option) then
            plan={seat=seat,action=a,priority=option_priority(option.kind),distance=claimant.distance}
          else
            plan=choices[143]
            e.baseline_call_fallbacks = (e.baseline_call_fallbacks or 0) + 1
          end
        else
          plan=plan or equivalent
          assert(plan,"baseline did not return a legal action")
          plan={seat=plan.seat,action=a,priority=plan.priority,distance=plan.distance}
        end
      else
        plan = assert(choices[code],"action is outside legal mask")
      end
      plans[j] = plan
    end
    e.slots = nil
    table.sort(plans,function(a,b)
      return a.priority>b.priority or (a.priority==b.priority and a.distance<b.distance)
    end)
    local claiming = e.state.phase=="claiming"
    for _,p in ipairs(plans) do
      if not claiming or (e.state.phase=="claiming" and pending_claimant_for_player(e.state,e.state.players[p.seat])) then
        apply(e,p)
      end
    end
    return ach_prepare(e)
  end
end
