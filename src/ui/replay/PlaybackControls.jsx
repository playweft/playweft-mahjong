import { useUiModel } from "../shared/state.jsx";
import { Button, FocusSurface } from "../shared/FocusSurface.jsx";
import { Icon } from "../shared/Icon.jsx";

export function PlaybackControls() {
  const [state] = useUiModel("playback");
  return (
    <section
      id="paipu-playback-controls"
      class={`paipu-playback-controls${state.resultVisible ? " is-result-visible" : ""}`}
      aria-label="牌谱回放控制"
      hidden={!state.visible}
      aria-busy={String(Boolean(state.busy))}
    >
      <FocusSurface as="div" within class="paipu-playback-card">
        <div class="paipu-playback-toolbar">
          <Button
            id="paipu-replay-previous-hand"
            disabled={Boolean(state.unavailable?.previousHand)}
            aria-disabled={String(Boolean(state.unavailable?.previousHand))}
            type="button"
            aria-label="上一局"
            title="上一局"
          >
            <Icon name="skip-back" />
          </Button>
          <span
            id="paipu-replay-status"
            class="paipu-playback-round"
            role="status"
            aria-live="polite"
          >{state.round ?? ""}</span>
          <Button
            id="paipu-replay-next-hand"
            disabled={Boolean(state.unavailable?.nextHand)}
            aria-disabled={String(Boolean(state.unavailable?.nextHand))}
            type="button"
            aria-label="下一局"
            title="下一局"
          >
            <Icon name="skip-forward" />
          </Button>
          <Button
            id="paipu-replay-toggle"
            disabled={Boolean(state.unavailable?.toggle)}
            aria-disabled={String(Boolean(state.unavailable?.toggle))}
            class="paipu-playback-toggle"
            type="button"
            aria-label={state.playing ? "暂停" : "播放"}
            aria-pressed={String(Boolean(state.playing))}
            title={state.playing ? "暂停" : "播放"}
          >
            <Icon name="play" hidden={Boolean(state.playing)} />
            <Icon name="pause" hidden={!state.playing} />
          </Button>
          <Button
            id="paipu-replay-previous-draw"
            disabled={Boolean(state.unavailable?.previousDraw)}
            aria-disabled={String(Boolean(state.unavailable?.previousDraw))}
            type="button"
            aria-label="上次摸牌"
            title="上次摸牌"
          >
            <Icon name="chevrons-left" />
          </Button>
          <Button
            id="paipu-replay-step-back"
            disabled={Boolean(state.unavailable?.stepBack)}
            aria-disabled={String(Boolean(state.unavailable?.stepBack))}
            type="button"
            aria-label="上一手"
            title="上一手"
          >
            <Icon name="chevron-left" />
          </Button>
          <span
            id="paipu-replay-step-status"
            class="paipu-playback-step"
            role="status"
            aria-live="polite"
          >{state.step ?? ""}</span>
          <Button
            id="paipu-replay-step-forward"
            disabled={Boolean(state.unavailable?.stepForward)}
            aria-disabled={String(Boolean(state.unavailable?.stepForward))}
            type="button"
            aria-label="下一手"
            title="下一手"
          >
            <Icon name="chevron-right" />
          </Button>
          <Button
            id="paipu-replay-next-draw"
            disabled={Boolean(state.unavailable?.nextDraw)}
            aria-disabled={String(Boolean(state.unavailable?.nextDraw))}
            type="button"
            aria-label="下次摸牌"
            title="下次摸牌"
          >
            <Icon name="chevrons-right" />
          </Button>
          <Button
            id="paipu-replay-speed"
            disabled={Boolean(state.unavailable?.speed)}
            aria-disabled={String(Boolean(state.unavailable?.speed))}
            class="paipu-playback-speed"
            type="button"
            aria-label="回放速度"
          >
            {state.speed ?? 1}×
          </Button>
        </div>
        <input
          id="paipu-replay-progress"
          class="paipu-playback-progress"
          type="range"
          min="0"
          max={state.length ?? 0}
          value={state.position ?? 0}
          aria-valuetext={`${state.position ?? 0} / ${state.length ?? 0}`}
          aria-disabled="false"
          step="1"
          aria-label="回放进度"
        />
      </FocusSurface>
    </section>
  );
}
