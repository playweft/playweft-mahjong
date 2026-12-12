import { useRef } from "preact/hooks";
import { useUiModel } from "../shared/state.jsx";
import { Button } from "../shared/FocusSurface.jsx";
import { Icon } from "../shared/Icon.jsx";
import { Tile, TileBack } from "./Tile.jsx";
import { ClaimGroup } from "./ClaimGroup.jsx";
import { CLAIM_LABELS } from "../../game/rules/constants.js";
import {
  asArray,
  canDiscardHandTile,
  claimPreviewTiles,
  confirmedTenpaiSummary,
  doraTypeCounts,
  isRedFive,
  orderedHand,
  partitionClaimActions,
  tenpaiWaitSummary,
  tileFace,
  tileType,
} from "../../game/rules/game-format.js";

function selfKanChoices(kans, hand, melds) {
  return kans.map(({ kind, tileType: type, meldIndex }) => {
    const handTiles = hand.filter((id) => tileType(id) === type)
      .map((id) => ({ type, red: isRedFive(id) }));
    const added = kind === "kakan";
    const pon = melds[meldIndex - 1];
    return {
      key: `${kind}-${type}`,
      action: { type: "kan", kind, tileType: type },
      tiles: added
        ? [...claimPreviewTiles({ tileTypes: pon?.tiles, red: pon?.red }), ...handTiles.slice(0, 1)]
        : handTiles,
    };
  });
}

export function ActionCountdown() {
  const [state] = useUiModel("countdown");
  return (
    <span
      id="action-countdown"
      class={`action-countdown${state.seconds <= 5 ? " is-urgent" : ""}`}
      aria-live="off"
      hidden={!state.visible}
    >
      {state.seconds}
    </span>
  );
}

export function PlayerDock() {
  const [state] = useUiModel("dock");
  const pointerId = useRef(0);
  const startPreview = (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    pointerId.current = event.pointerId;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    state.onPreviewStart?.(event.pointerId);
  };
  const endPreview = (event) => {
    if (
      !pointerId.current ||
      (event?.pointerId && event.pointerId !== pointerId.current)
    )
      return;
    pointerId.current = 0;
    state.onPreviewEnd?.(event?.pointerId || 0);
  };
  const {
    game,
    selectedTileId,
    viewerSeat,
    isSpectator,
    riichiMode,
    showHints,
    readOnly,
    confirmedTenpai,
    tenpaiPreview,
    actionInFlight,
    onAction,
    onSelectTile,
    onDiscardTile,
    onRiichi,
    onCancelRiichi,
  } = state;
  const legal = game?.legalActions || {};
  const context = game && {
    ...game,
    viewerSeat,
    viewerPlayerId: isSpectator
      ? ""
      : game.viewerPlayerId || game.players?.[viewerSeat - 1] || "",
  };
  const tenpai = game && confirmedTenpaiSummary(context, confirmedTenpai);
  const discardPreview = Boolean(tenpaiPreview?.discardTileId);
  const preview =
    showHints && tenpaiPreview?.waits && game
      ? discardPreview
        ? { ...tenpaiWaitSummary(context, tenpaiPreview.waits), furiten: tenpaiPreview.furiten }
        : confirmedTenpaiSummary(context, tenpaiPreview)
      : null;
  const showingDiscardPreview = discardPreview && Boolean(preview?.waits.length);
  const dora = game ? doraTypeCounts(game) : new Map();
  const available = !!game && !readOnly && !actionInFlight;
  const normal = available && !riichiMode;
  const claims = asArray(legal.claims);
  const grouped = partitionClaimActions(claims);
  const hand = orderedHand(game?.ownHand, game?.drawnTile);
  const ownMelds = asArray(game?.melds?.[context?.viewerPlayerId]);
  const kans = selfKanChoices(asArray(legal.selfKans), hand, ownMelds);
  const actionTurn = [
    context?.viewerPlayerId, game?.phase, game?.roundWind, game?.handNumber,
    game?.honba, game?.moveCount, game?.turnIndex, game?.drawnTile,
  ];
  const showTenpai = showHints && tenpai?.waits.length > 0;
  const furiten = showTenpai ? tenpai.furiten : game?.furiten;
  const hint = !game
    ? "等待其他玩家"
    : readOnly
      ? ""
      : actionInFlight
        ? "等待其他玩家"
        : riichiMode
          ? "选择一张牌宣言立直"
          : claims.length
            ? "有人打出了你需要的牌"
            : legal.canDiscard
              ? "向上拖动手牌，进入出牌区后松手打出"
              : game.phase === "hand_ended"
                ? "本局已结束"
                : "等待其他玩家";
  const riichiTiles = new Set(asArray(legal.riichiTiles).map(Number));
  const forbidden = new Set(asArray(legal.forbiddenDiscardTypes));
  const declared = game?.riichi?.[game.players?.[viewerSeat - 1]] === true;
  const pressedPreview = {
    onPointerDown: startPreview,
    onPointerUp: endPreview,
    onPointerCancel: endPreview,
    onLostPointerCapture: endPreview,
  };
  return (
    <section
      id="player-dock"
      class="player-dock"
      aria-label="你的手牌与操作"
    >
      <aside
        id="tenpai-preview"
        class="tenpai-preview"
        aria-label={discardPreview ? "打出后听牌" : "当前听牌"}
        aria-live="polite"
        hidden={!preview?.waits.length}
      >
        <div
          id="tenpai-waits"
          class="tenpai-wait-list"
          style={{
            "--tenpai-wait-columns": String(
              Math.min(7, preview?.waits.length || 0),
            ),
          }}
        >
          {preview?.waits.map((wait) => (
            <span
              key={wait.type}
              class="tenpai-wait"
              aria-label={`${tileFace(wait.type).label}，剩余 ${wait.remaining} 张${wait.noYaku ? "，荣和无役" : ""}`}
            >
              {wait.noYaku && (
                <small class="tenpai-no-yaku" aria-hidden="true">
                  无役
                </small>
              )}
              <Tile
                type={wait.type}
                size="tenpai-wait"
                dora={dora.has(wait.type)}
                aria-hidden="true"
              />
              <small
                class={`tenpai-wait-count${wait.remaining === 0 ? " is-empty" : ""}`}
              >
                {wait.remaining} 张
              </small>
            </span>
          ))}
        </div>
        <span
          id="tenpai-furiten-badge"
          class="tenpai-furiten-badge"
          aria-hidden="true"
          hidden={!preview?.waits.length || !preview.furiten}
        >
          振听
        </span>
      </aside>
      <div id="action-bar" class="action-bar" aria-live="polite">
        <span id="action-hint">{hint}</span>
        <Button
          id="abort-button"
          class="secondary-action"
          type="button"
          hidden={!normal || !legal.canAbortNine}
        >
          流局
        </Button>
        <div id="claim-actions" class="claim-actions" hidden={!available}>
          {normal && ["chi", "pon"].map((kind) => {
            const options = grouped[kind].map((claim) => ({
              key: claim.option,
              action: { type: "claim", option: claim.option },
              tiles: claimPreviewTiles(claim),
            }));
            return options.length > 0 && (
              <ClaimGroup
                key={JSON.stringify([actionTurn, kind, options])}
                kind={kind}
                options={options}
                onAction={onAction}
                showHints={showHints}
                dora={dora}
              />
            );
          })}
          {normal &&
            grouped.immediate.map((claim) => (
              <Button
                key={claim.option}
                type="button"
                class={`claim-action claim-${claim.kind}`}
                onClick={() =>
                  onAction?.({ type: "claim", option: claim.option })
                }
              >
                {CLAIM_LABELS[claim.kind] ?? claim.kind}
              </Button>
            ))}
          {normal && kans.length > 0 && (
            <ClaimGroup
              key={JSON.stringify([actionTurn, "kan", kans])}
              kind="kan"
              options={kans}
              onAction={onAction}
              showHints={showHints}
              dora={dora}
            />
          )}
        </div>
        <Button
          id="riichi-button"
          class="gold-action"
          type="button"
          hidden={!normal || !legal.canRiichi}
          onClick={onRiichi}
        >
          立直
        </Button>
        <Button
          id="tsumo-button"
          class="win-action"
          type="button"
          hidden={!normal || !legal.canTsumo}
        >
          自摸
        </Button>
        <Button
          id="pass-button"
          class="secondary-action"
          type="button"
          hidden={!normal || !claims.length}
        >
          跳过
        </Button>
        <Button
          id="cancel-riichi-button"
          class="riichi-cancel-action"
          type="button"
          aria-label="取消立直"
          title="取消立直"
          hidden={!available || !riichiMode}
          onClick={onCancelRiichi}
        >
          <Icon name="x" />
        </Button>
        <Button
          id="tenpai-count-badge"
          class="tenpai-status-badge tenpai-count-badge"
          type="button"
          hidden={!normal || showingDiscardPreview || !showTenpai || furiten}
          aria-label={`按住查看听牌：${tenpai?.total ?? 0} 张`}
          {...pressedPreview}
        >
          {tenpai?.total ?? 0} 张
        </Button>
        <Button
          id="furiten-badge"
          class="tenpai-status-badge furiten-badge"
          type="button"
          hidden={!normal || showingDiscardPreview || !showHints || !furiten}
          aria-label={
            showTenpai ? "按住查看振听听牌" : "振听：不能荣和，但仍可自摸"
          }
          {...pressedPreview}
        >
          振听
        </Button>
      </div>
      <ActionCountdown />
      <div
        id="hand-bottom"
        class="own-hand"
        role="listbox"
        aria-label="你的手牌"
      >
        {isSpectator
          ? Array.from(
              {
                length:
                  Number(
                    game?.handCounts?.[game.players?.[viewerSeat - 1]],
                  ) || 0,
              },
              (_, index) => <TileBack key={index} />,
            )
          : hand.map((tileId) => {
              const discardable =
                canDiscardHandTile({
                  canDiscard: legal.canDiscard,
                  riichiDeclared: declared,
                  drawnTile: game.drawnTile,
                  tileId,
                }) &&
                !forbidden.has(tileType(tileId)) &&
                (!riichiMode || riichiTiles.has(tileId));
              const classes = [
                tileId === selectedTileId && "is-selected",
                showHints &&
                  tileId !== selectedTileId &&
                  selectedTileId > 0 &&
                  tileType(tileId) === tileType(selectedTileId) &&
                  "is-type-match",
                tileId === Number(game.drawnTile) && "is-drawn",
                !readOnly &&
                  riichiMode &&
                  (riichiTiles.has(tileId)
                    ? "is-riichi-choice"
                    : "is-riichi-blocked"),
              ]
                .filter(Boolean)
                .join(" ");
              return (
                <Tile
                  key={tileId}
                  type={tileType(tileId)}
                  red={isRedFive(tileId)}
                  size="hand"
                  data-tile-id={tileId}
                  role="option"
                  class={classes}
                  aria-selected={String(tileId === selectedTileId)}
                  aria-disabled={String(!readOnly && !discardable)}
                  onClick={
                    readOnly ? undefined : () => onSelectTile?.(tileId)
                  }
                  onDblClick={
                    discardable && !readOnly
                      ? () => onDiscardTile?.(tileId)
                      : undefined
                  }
                />
              );
            })}
      </div>
    </section>
  );
}
