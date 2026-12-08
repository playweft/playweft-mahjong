import { forwardRef } from "preact/compat";
import "focus-visible";

// The polyfill keeps its marker until blur. Clear an app-owned control's
// keyboard marker when the same focused control is pressed with a pointer.
// Text-entry fields deliberately keep their editing focus indication.
const POINTER_CONTROLS = "button, select, summary, input:is([type=checkbox], [type=radio], [type=range], [type=file])";

function clearPointerFocus(event) {
  const surface = event.currentTarget;
  const active = surface.ownerDocument.activeElement;
  if (!surface.contains(active) || !active?.matches(POINTER_CONTROLS) ||
      !active.hasAttribute("data-focus-visible-added")) return;
  active.classList.remove("focus-visible");
  active.removeAttribute("data-focus-visible-added");
}

/** Native controls keep browser focus and event behavior. Composed surfaces
 * style descendants carrying the shared keyboard-focus marker with :has(). */
export const FocusSurface = forwardRef(function FocusSurface(
  {
    as: Tag = "button",
    within = false,
    class: className = "",
    className: reactClassName = "",
    children,
    onPointerDown,
    ...props
  },
  ref,
) {
  return (
    <Tag
      {...props}
      ref={ref}
      class={[className, reactClassName].filter(Boolean).join(" ") || undefined}
      data-focus-target=""
      data-focus-within={within || undefined}
      onPointerDown={(event) => {
        clearPointerFocus(event);
        onPointerDown?.(event);
      }}
    >
      {children}
    </Tag>
  );
});

export const Button = FocusSurface;
