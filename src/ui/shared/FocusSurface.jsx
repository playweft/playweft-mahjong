import { forwardRef, memo } from "preact/compat";
import { useFocusRing } from "react-aria/useFocusRing";
import { useHover } from "react-aria/useHover";
import { mergeProps } from "react-aria/mergeProps";

const isDisabled = (props) =>
  props.disabled || props["aria-disabled"] === true || props["aria-disabled"] === "true";

// Focus/hover updates belong to the surface. Do not rerender caller-owned
// controls (including replay inputs updated by their existing controllers).
const SurfaceContent = memo(function SurfaceContent({ children }) {
  return children;
});

function nativeSurface(
  {
    as: Tag = "button",
    within = false,
    class: className = "",
    className: reactClassName = "",
    children,
    ...props
  },
  ref,
  { focusProps = {}, hoverProps = {}, isFocusVisible = false, isHovered = false } = {},
) {
  const disabled = isDisabled(props);
  return (
    <Tag
      {...mergeProps(focusProps, hoverProps, props)}
      ref={ref}
      class={[className, reactClassName].filter(Boolean).join(" ") || undefined}
      data-focus-target=""
      data-focus-visible={(!disabled && isFocusVisible) || undefined}
      data-hovered={(!disabled && isHovered) || undefined}
    >
      <SurfaceContent>{children}</SurfaceContent>
    </Tag>
  );
}

const InteractiveSurface = forwardRef(function InteractiveSurface(props, ref) {
  const focus = useFocusRing({ within: props.within });
  const hover = useHover({ isDisabled: isDisabled(props) });
  return nativeSurface(props, ref, { ...focus, ...hover });
});

/** Native DOM controls, enhanced by React Aria in a browser. Static markup and
 * font tooling render the same elements without installing DOM listeners. */
export const FocusSurface = forwardRef(function FocusSurface(props, ref) {
  if (typeof window === "undefined" || typeof document === "undefined")
    return nativeSurface(props, ref);
  return <InteractiveSurface {...props} ref={ref} />;
});

export const Button = FocusSurface;
