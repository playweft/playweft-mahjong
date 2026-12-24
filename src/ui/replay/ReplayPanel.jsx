import { useUiModel } from "../shared/state.jsx";
import { Button } from "../shared/FocusSurface.jsx";
import { LobbyDialog } from "../lobby/LobbyDialog.jsx";
import { Icon } from "../shared/Icon.jsx";
import { useTranslation } from "../../i18n/preact.jsx";

function summaryPlayers(summary) {
  return Array.isArray(summary?.players) && [3, 4].includes(summary.players.length)
    ? summary.players
        .map((player, index) => ({
          seat: Number(player?.seat) || index + 1,
          id: String(player?.id || ""),
          name: String(player?.name || ""),
          score: Number(player?.score) || 0,
          isLocal:
            String(player?.id || "") === String(summary.viewerPlayerId || ""),
        }))
        .sort(
          (left, right) => right.score - left.score || left.seat - right.seat,
        )
    : [];
}

function contentScoreColor(score) {
  if (score >= 90) return "gold";
  if (score >= 85) return "purple";
  if (score >= 80) return "blue";
  if (score >= 75) return "green";
  return "white";
}

export function ReplayPanel() {
  const [state, panel] = useUiModel("replayPanel");
  const { t, i18n } = useTranslation();
  const {
    loading,
    summaries,
    error,
    busyId,
    onReplay,
    onPin,
  } = state;
  return (
    <LobbyDialog
      id="paipu-panel"
      title={t("lobby.replays")}
      onAfterClose={() => panel.patch({ summaries: [], loading: false, error: "" })}
    >
      <div
        id="paipu-empty"
        class="paipu-empty"
        hidden={loading || (!error && summaries.length > 0)}
      >
        {t(error || "replay.empty")}
      </div>
      <ul id="paipu-list" class="paipu-list" aria-label={t("lobby.replays")} hidden={!summaries.length || Boolean(error)}>
        {summaries.map((summary) => {
          const date = new Date(Number(summary.endedAtMs));
          const validDate = Number.isFinite(date.getTime());
          const players = summaryPlayers(summary);
          const mode = ["career", "training", "friends"].includes(summary.lobbyMode)
            ? t(`lobby.${summary.lobbyMode}`) : null;
          const matchType = summary.matchType === "hanchan" ? "hanchan" : "east";
          return (
            <li key={summary.id} class="paipu-entry">
              <div class="paipu-entry-info">
                <div class="paipu-entry-players">
                  {players.map((player) => {
                    const Tag = player.isLocal ? "strong" : "span";
                    const name =
                      player.name ||
                      (player.isLocal ? t("common.you") : t("common.player", { seat: player.seat }));
                    return (
                      <div
                        key={player.seat}
                        class={`paipu-entry-player${player.isLocal ? " is-local" : ""}`}
                      >
                        <Tag class="paipu-entry-player-name" title={name}>
                          {name}
                        </Tag>
                        <Tag class="paipu-entry-player-score">
                          {player.score}
                        </Tag>
                        {player.isLocal && Number.isFinite(summary.contentScore) && (
                          <span
                            class="paipu-entry-content-score"
                            data-color={contentScoreColor(summary.contentScore)}
                            title={t("career.contentScore")}
                          >
                            {summary.contentScore.toFixed(1)}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
                <div class="paipu-entry-meta">
                  {mode && <span>{mode}</span>}
                  <span class="paipu-entry-match-type">
                    {t(`replay.matchType.${players.length || 4}.${matchType}`)}
                  </span>
                  <time
                    dateTime={validDate ? date.toISOString() : undefined}
                  >
                    {validDate
                      ? date.toLocaleString(i18n.resolvedLanguage, {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })
                      : t("replay.unknownTime")}
                  </time>
                </div>
              </div>
              <div class="paipu-entry-actions">
                <Button
                  type="button"
                  class="paipu-entry-action"
                  aria-label={t("replay.play")}
                  title={t("replay.play")}
                  onClick={() => onReplay?.(summary.id)}
                >
                  <Icon name="play" />
                </Button>
                <Button
                  type="button"
                  class="paipu-entry-action"
                  aria-label={t(summary.pinned ? "replay.unpin" : "replay.pin")}
                  title={t(summary.pinned ? "replay.unpin" : "replay.pin")}
                  aria-pressed={String(summary.pinned)}
                  disabled={busyId === summary.id}
                  onClick={() => onPin?.(summary)}
                >
                  <Icon
                    name={summary.pinned ? "bookmark-check" : "bookmark"}
                  />
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </LobbyDialog>
  );
}
