import { useLayoutEffect, useRef } from "preact/hooks";

export function useModalDialog(active = true) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    if (!active) return;
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, [active]);
  return ref;
}
