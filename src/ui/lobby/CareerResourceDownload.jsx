import { Button } from "../shared/FocusSurface.jsx";
import { ProgressRing } from "../shared/ProgressRing.jsx";
import { useModalDialog } from "../shared/use-modal-dialog.js";
import { useTranslation } from "../../i18n/preact.jsx";

export function CareerResourceDownload({ progress, onCancel }) {
  const { t } = useTranslation();
  const dialog = useModalDialog();
  const fraction = progress.total > 0 ? Math.min(1, Math.max(0, progress.loaded / progress.total)) : 0;
  const percent = Math.floor(fraction * 100);

  return (
    <dialog
      ref={dialog}
      class="game-message-card career-resource-download"
      aria-labelledby="career-download-title"
      onCancel={(event) => {
        event.preventDefault();
        onCancel?.();
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <h2 id="career-download-title">{t("download.title")}</h2>
      <div
        class="career-download-ring"
        role="progressbar"
        aria-label={t("download.progress")}
        aria-valuemin="0"
        aria-valuemax="100"
        aria-valuenow={percent}
      >
        <ProgressRing fraction={fraction} />
        <span aria-hidden="true">{percent}%</span>
      </div>
      <Button type="button" onClick={onCancel}>{t("common.cancel")}</Button>
    </dialog>
  );
}
