import { useMemo } from "preact/hooks";
import { createUiState, UiStateProvider } from "../ui/shared/state.jsx";
import { TableControls } from "../ui/table/TableControls.jsx";
import { AutoActions } from "../ui/table/AutoActions.jsx";
import { CustomizeDialog } from "../ui/settings/CustomizeDialog.jsx";
import { SettingsDialog } from "../ui/settings/SettingsDialog.jsx";
import { TableStatus } from "../ui/table/TableStatus.jsx";
import { TableScene } from "../ui/table/TableScene.jsx";
import { PlayerDock } from "../ui/table/PlayerDock.jsx";
import { HandResult } from "../ui/result/HandResult.jsx";
import { CareerResult } from "../ui/result/CareerResult.jsx";
import { Lobby } from "../ui/lobby/Lobby.jsx";
import { ReplayPanel } from "../ui/replay/ReplayPanel.jsx";
import { PlaybackControls } from "../ui/replay/PlaybackControls.jsx";
import { LoadingPanel } from "../ui/shared/LoadingPanel.jsx";
import { BusyOverlay } from "../ui/shared/BusyOverlay.jsx";
import { TransientNotice } from "../ui/shared/TransientNotice.jsx";
import { I18nProvider } from "../i18n/preact.jsx";

export function App({ ui }) {
  const state = useMemo(() => ui ?? createUiState(), [ui]);
  return (
    <UiStateProvider state={state}>
      <I18nProvider>
        <div id="mahjong-boot-splash" role="status" aria-live="polite">
          <span class="mahjong-boot-spinner" aria-hidden="true" />
          <span class="mahjong-boot-label">正在载入麻将</span>
        </div>
        <main id="mahjong-app" class="mahjong-app" aria-busy="true">
          <div id="mahjong-viewport" class="mahjong-viewport">
            <TableControls />
            <AutoActions />
            <SettingsDialog />
            <TableStatus />
            <TableScene />
            <PlayerDock />
            <HandResult />
            <CareerResult />
            <Lobby />
            <ReplayPanel />
            <CustomizeDialog />
            <PlaybackControls />
            <div id="ai-resource-download-host" />
            <LoadingPanel />
            <BusyOverlay />
          </div>
          <TransientNotice />
        </main>
      </I18nProvider>
    </UiStateProvider>
  );
}
