import { OWN_HAND_DRAG, ownHandDoubleClickSafeBounds } from "./three-layout.js";

export class ThreeTableInput {
  constructor(host) {
    this.host = host;
    this.dragState = null;
    this.lastTap = { tileId: 0, time: 0 };
  }
  handlePointerDown(event) {
    if (this.host.ui?.readOnly === true) return;
    const tile = this.host.pickTile(event);
    const tileId = Number(tile?.userData.tileId || 0);
    if (
      !tileId ||
      !this.host.state?.legalActions?.canDiscard ||
      !tile.userData.discardable
    )
      return;
    event.preventDefault();
    this.cancelDrag(false);
    // Freeze the currently rendered hover height. A click or drag continues
    // from this exact position, even when the hover transition is mid-frame.
    this.host.cancelOwnTileMotion();
    const bounds = this.host.renderer.domElement.getBoundingClientRect();
    const pointer = this.pointerToOverlay(event, bounds);
    this.dragState = {
      tile,
      tileId,
      pointerId: event.pointerId,
      bounds,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startX: pointer.x,
      startY: pointer.y,
      homeX: tile.position.x,
      homeY: tile.position.y,
      moved: false,
      crossed: false,
    };
    this.host.renderer.domElement.setPointerCapture?.(event.pointerId);
  }

  handlePointerMove(event) {
    if (this.host.ui?.readOnly === true) {
      this.host.setHoveredTile(null);
      this.host.renderer.domElement.style.cursor = "default";
      return;
    }
    if (this.dragState && event.pointerId === this.dragState.pointerId) {
      const drag = this.dragState;
      const clientDistance = Math.hypot(
        event.clientX - drag.startClientX,
        event.clientY - drag.startClientY,
      );
      if (!drag.moved && clientDistance < OWN_HAND_DRAG.activationDistance)
        return;
      if (!drag.moved) {
        drag.moved = true;
        this.host.callbacks.onPreviewDragTile?.(drag.tileId);
      }
      const pointer = this.pointerToOverlay(event, drag.bounds);
      drag.tile.position.x = drag.homeX + pointer.x - drag.startX;
      drag.tile.position.y = drag.homeY + Math.max(0, pointer.y - drag.startY);
      drag.crossed =
        this.host.viewport.height / 2 - pointer.y <= OWN_HAND_DRAG.discardLineY;
      this.host.renderer.domElement.style.cursor = "grabbing";
      this.host.drawFrame();
      return;
    }
    if (event.pointerType === "touch") return;
    const tile = this.host.pickTile(event);
    // Selection is available while waiting too. Only pointer-down starts a
    // drag, so hover and the cursor should advertise selection independently
    // from whether this turn may discard.
    this.host.setHoveredTile(tile);
    this.host.renderer.domElement.style.cursor = tile ? "pointer" : "default";
  }

  handlePointerUp(event) {
    if (this.host.ui?.readOnly === true) {
      this.cancelDrag(false);
      this.host.setHoveredTile(null);
      this.host.renderer.domElement.style.cursor = "default";
      if (!this.host.pickTile(event) && this.host.pickTableConsole(event))
        this.host.callbacks.onToggleScoreDisplay?.();
      return;
    }
    const drag = this.dragState;
    if (drag && event.pointerId === drag.pointerId) {
      const { crossed, moved, tileId } = drag;
      const canDiscard = this.host.state?.legalActions?.canDiscard === true;
      const committedDiscard = moved && crossed && canDiscard;
      this.cancelDrag(false, {
        restorePreview: !committedDiscard,
        restoreTile: !committedDiscard,
      });
      const hovered = canDiscard && event.pointerType !== "touch" ? this.host.pickTile(event) : null;
      this.host.setHoveredTile(hovered, moved);
      this.host.renderer.domElement.style.cursor = hovered ? "pointer" : "default";
      if (!canDiscard) return;
      if (moved) {
        if (crossed) this.host.callbacks.onDiscardTile(tileId);
        return;
      }
      this.handleTileTap(tileId, true);
      return;
    }
    const tile = this.host.pickTile(event);
    const tileId = Number(tile?.userData.tileId || 0);
    if (!tileId) {
      this.lastTap = { tileId: 0, time: 0 };
      if (this.host.pickTableConsole(event)) {
        this.host.callbacks.onToggleScoreDisplay?.();
        return;
      }
      if (!this.host.pickTableTile(event)) this.host.callbacks.onClearSelection?.();
      return;
    }
    this.handleTileTap(tileId, tile.userData.discardable === true);
  }

  handleTileTap(tileId, discardable) {
    const now = performance.now();
    if (
      discardable &&
      this.host.state?.legalActions?.canDiscard &&
      this.lastTap.tileId === tileId &&
      now - this.lastTap.time < 340
    ) {
      this.host.callbacks.onDiscardTile(tileId);
      this.lastTap = { tileId: 0, time: 0 };
      return;
    }
    this.lastTap = { tileId, time: now };
    this.host.callbacks.onSelectTile(tileId);
  }

  handleDoubleClick(event) {
    if (this.host.ui?.readOnly === true) return;
    if (
      this.host.pickTile(event) ||
      this.host.pickTableTile(event) ||
      this.host.pickTableConsole(event)
    )
      return;
    const pointer = this.pointerToOverlay(event);
    const safeBounds = ownHandDoubleClickSafeBounds(
      this.host.viewport.width,
      this.host.viewport.height,
    );
    if (
      pointer.x >= safeBounds.left &&
      pointer.x <= safeBounds.right &&
      pointer.y >= safeBounds.bottom &&
      pointer.y <= safeBounds.top
    )
      return;
    this.host.callbacks.onDoubleClickBlank?.();
  }

  handlePointerLeave() {
    if (!this.dragState) this.host.setHoveredTile(null);
  }

  pointerToOverlay(
    event,
    bounds = this.host.renderer.domElement.getBoundingClientRect(),
  ) {
    return {
      x:
        ((event.clientX - bounds.left) / bounds.width - 0.5) *
        this.host.viewport.width,
      y:
        (0.5 - (event.clientY - bounds.top) / bounds.height) *
        this.host.viewport.height,
    };
  }

  cancelDrag(
    redraw = true,
    { restorePreview = true, restoreTile = true } = {},
  ) {
    const drag = this.dragState;
    if (restoreTile && drag?.tile?.parent) {
      drag.tile.position.x = drag.homeX;
      drag.tile.position.y = drag.homeY;
    }
    if (drag && this.host.renderer?.domElement.hasPointerCapture?.(drag.pointerId)) {
      this.host.renderer.domElement.releasePointerCapture(drag.pointerId);
    }
    this.dragState = null;
    if (drag?.moved && restorePreview) this.host.callbacks.onEndDragPreview?.();
    if (drag && this.host.renderer?.domElement)
      this.host.renderer.domElement.style.cursor = "default";
    if (redraw) this.host.drawFrame();
  }

}
