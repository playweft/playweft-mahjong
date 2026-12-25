export function ProgressRing({ fraction }) {
  return (
    <svg class="progress-ring" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
      <circle class="progress-ring-track" cx="50" cy="50" r="44" />
      <circle
        class="progress-ring-value"
        cx="50" cy="50" r="44" pathLength="100"
        stroke-dasharray="100"
        stroke-dashoffset={fraction == null ? 70 : 100 - fraction * 100}
      />
    </svg>
  );
}
