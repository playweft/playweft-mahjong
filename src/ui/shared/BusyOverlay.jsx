import { useTranslation } from "../../i18n/preact.jsx";
import { ProgressRing } from "./ProgressRing.jsx";
import { useUiModel } from "./state.jsx";
import { useModalDialog } from "./use-modal-dialog.js";

export function BusyOverlay() {
  const [{ active, onCancel }] = useUiModel("busyOverlay");
  const { t } = useTranslation();
  const dialog = useModalDialog(active);
  return (
    <dialog
      ref={dialog}
      class="busy-overlay"
      aria-label={t("common.waiting")}
      aria-busy="true"
      onCancel={(event) => {
        event.preventDefault();
        onCancel?.();
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <ProgressRing />
    </dialog>
  );
}
