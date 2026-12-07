import { useLayoutEffect, useRef } from "preact/hooks";

export function CareerResourceDownload({ progress, onCancel }) {
  const dialog = useRef(null);
  const fraction = progress.total > 0 ? Math.min(1, Math.max(0, progress.loaded / progress.total)) : 0;
  const percent = Math.floor(fraction * 100);
  useLayoutEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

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
      <h2 id="career-download-title">模块下载中</h2>
      <div
        class="career-download-ring"
        role="progressbar"
        aria-label="模块下载进度"
        aria-valuemin="0"
        aria-valuemax="100"
        aria-valuenow={percent}
      >
        <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">
          <circle class="career-download-ring-track" cx="50" cy="50" r="44" />
          <circle
            class="career-download-ring-value"
            cx="50" cy="50" r="44" pathLength="100"
            stroke-dasharray="100"
            stroke-dashoffset={100 - fraction * 100}
          />
        </svg>
        <span aria-hidden="true">{percent}%</span>
      </div>
      <button type="button" onClick={onCancel}>取消</button>
    </dialog>
  );
}
