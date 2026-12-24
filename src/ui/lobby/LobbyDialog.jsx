import { useModalDialog } from "../shared/use-modal-dialog.js";
import { useTranslation } from "../../i18n/preact.jsx";
import { Button } from "../shared/FocusSurface.jsx";
import { Icon } from "../shared/Icon.jsx";
import { useUiModel } from "../shared/state.jsx";

export function LobbyDialog({ id, title, onBack, onAfterClose, children }) {
  const [{ dialog }, lobby] = useUiModel("lobby");
  const { t } = useTranslation();
  const ref = useModalDialog(dialog === id);

  async function afterClose(event) {
    if (!onAfterClose) return;
    const element = event.currentTarget;
    const animations = element.getAnimations?.() ?? [];
    await Promise.allSettled(animations.map((animation) => animation.finished));
    if (!element.open) onAfterClose();
  }

  function dismiss() {
    if (onBack) onBack();
    else lobby.commit({ dialog: null });
  }
  return (
    <dialog
      ref={ref}
      id={id}
      class="lobby-dialog"
      aria-labelledby={`${id}-title`}
      onClose={afterClose}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <header class="lobby-dialog-header">
        <Button
          class="settings-dialog-close"
          type="button"
          aria-label={t(onBack ? "common.back" : "common.close")}
          onClick={dismiss}
        >
          <Icon name={onBack ? "chevron-left" : "x"} />
        </Button>
        <h2 id={`${id}-title`}>{title}</h2>
      </header>
      {children}
    </dialog>
  );
}
