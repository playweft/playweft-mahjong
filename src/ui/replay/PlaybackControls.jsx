import { Button, FocusSurface } from "../shared/FocusSurface.jsx";
import { ViewComponent } from "../shared/component.js";
import { Icon } from "../shared/Icon.jsx";

export class PlaybackControls extends ViewComponent {
  state = {};
  render() {
    return (
      <section
        ref={this.bind}
        id="paipu-playback-controls"
        class="paipu-playback-controls"
        aria-label="牌谱回放控制"
        hidden
      >
        <FocusSurface as="div" within class="paipu-playback-card">
          <div class="paipu-playback-toolbar">
            <Button
              id="paipu-replay-previous-hand"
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
            ></span>
            <Button
              id="paipu-replay-next-hand"
              type="button"
              aria-label="下一局"
              title="下一局"
            >
              <Icon name="skip-forward" />
            </Button>
            <Button
              id="paipu-replay-toggle"
              class="paipu-playback-toggle"
              type="button"
              aria-label="播放"
              title="播放"
            >
              <Icon name="play" />
              <Icon name="pause" hidden />
            </Button>
            <Button
              id="paipu-replay-previous-draw"
              type="button"
              aria-label="上次摸牌"
              title="上次摸牌"
            >
              <Icon name="chevrons-left" />
            </Button>
            <Button
              id="paipu-replay-step-back"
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
            ></span>
            <Button
              id="paipu-replay-step-forward"
              type="button"
              aria-label="下一手"
              title="下一手"
            >
              <Icon name="chevron-right" />
            </Button>
            <Button
              id="paipu-replay-next-draw"
              type="button"
              aria-label="下次摸牌"
              title="下次摸牌"
            >
              <Icon name="chevrons-right" />
            </Button>
            <Button
              id="paipu-replay-speed"
              class="paipu-playback-speed"
              type="button"
              aria-label="回放速度"
            >
              1×
            </Button>
          </div>
          <input
            id="paipu-replay-progress"
            class="paipu-playback-progress"
            type="range"
            min="0"
            max="0"
            defaultValue="0"
            step="1"
            aria-label="回放进度"
          />
        </FocusSurface>
      </section>
    );
  }
}
