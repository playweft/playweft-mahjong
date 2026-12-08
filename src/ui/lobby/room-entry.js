import { uiStateFor } from "../shared/state.jsx";
export const ROOM_ENTRY_LABELS = Object.freeze({
  idle: "友人戦",
  busy: "创建中",
});

/** The platform owns lobby navigation; the running solo match stays unchanged. */
export function createMahjongRoomEntry({
  button,
  getClient,
  beforeCreate = () => {},
  showError,
}) {
  const view = uiStateFor(button.ownerDocument).lobby;
  let available = false;
  let busy = false;
  let destroyed = false;

  function render() {
    view.commit({ roomAvailable: available, roomBusy: busy });
  }

  async function createRoom() {
    if (!available || busy || destroyed) return;
    busy = true;
    render();
    try {
      await beforeCreate();
      if (destroyed || !available) return;
      await getClient().createRoom();
    } catch (error) {
      if (!destroyed)
        showError(`创建房间失败：${error.message || "请稍后重试"}`);
    } finally {
      busy = false;
      if (!destroyed) render();
    }
  }

  view.commit({ onCreateRoom: createRoom });
  render();
  return {
    setContext(context) {
      available =
        context?.mode === "solo" &&
        context.capabilities?.includes("rooms.create") === true;
      render();
    },
    destroy() {
      destroyed = true;
      view.commit({ onCreateRoom: undefined });
    },
  };
}
