import { t } from "../i18n/index.js";
import { uiStateFor } from "../ui/shared/state.jsx";
import { createLocalLuaGame } from "../runtime/workers/local-game-worker-client.js";
import { HUMAN_ID, PLAYERS } from "../game/rules/constants.js";
import {
  mahjongOpeningDealerSeat,
  mahjongPlayersByOpeningWind,
} from "../game/rules/seat-order.js";
import { createMahjongSoloSave } from "../game/replay/solo-save.js";
import { writeMahjongSoloSave } from "../storage/solo-save.js";
import { replayMahjongSoloSave } from "../game/replay/solo-replay.js";
import { careerPrismPlayers } from "../game/career/opponents.js";

export function createMahjongSoloMatchController({
  elements,
  ui = uiStateFor(elements.setup.ownerDocument),
  getGame,
  setGame,
  getGameInitializing,
  setGameInitializing,
  getPlayerName,
  setPlayerName,
  getAutoActions,
  setAutoActions,
  getSoloSave,
  setSoloSave,
  tableController,
  themeController,
  settingsDialog,
  visualRendererReady,
  beginSetupExit,
  selectedMatchRules,
  resetAutoActions,
  syncAutoActionControls,
  scheduleAi,
  showLoadingError,
  showSetup,
  showSetupRecoveryError,
  createGame = createLocalLuaGame,
  persistSave = writeMahjongSoloSave,
  getMatchRules,
  isTraining = () => false,
  getCareerTier,
  getCareerFinals,
  onMatchReady,
}) {
  function canonicalSoloPlayers(randomSeed, playerNames) {
    const viewerOrder = PLAYERS.map((player, index) => ({
      ...player,
      name: playerNames[index] ?? player.name,
    }));
    return mahjongPlayersByOpeningWind(
      viewerOrder,
      mahjongOpeningDealerSeat(randomSeed),
    );
  }

  function opponents(players, seed, finals, save) {
    const playerIds = players.map(({ id }) => id);
    if (isTraining() || finals) {
      return { prismPlayerIds: playerIds.filter((id) => id !== HUMAN_ID), requirePrism: true };
    }
    return {
      prismPlayerIds: save?.prismPlayerIds ?? careerPrismPlayers({ tier: getCareerTier?.(), seed, playerIds }),
    };
  }

  function soloGameOptions({
    randomSeed,
    matchId,
    matchType,
    rules,
    playerNames,
    players = canonicalSoloPlayers(randomSeed, playerNames),
    prismPlayerIds,
    requirePrism = false,
  }) {
    return {
      sourceUrl: "./game.lua",
      players,
      playerId: HUMAN_ID,
      randomSeed,
      matchId,
      ...(prismPlayerIds !== undefined ? { prismPlayerIds } : {}),
      ...(requirePrism ? { requirePrism: true } : {}),
      viewerRelativeProjection: true,
      settings: {
        matchType,
        rules,
        // players[] is already opening East/South/West/North.
        initialDealerSeat: 1,
        canonicalMatchSeats: true,
      },
    };
  }

  async function initialize(matchType = "east") {
    if (getGame() || getGameInitializing()) return;
    const save = getSoloSave();
    if (save) {
      if (save.matchType === matchType) return resumeSavedMatch();
      return;
    }
    setGameInitializing(true);
    tableController.syncMatchMusic();
    const rules = getMatchRules?.() ?? selectedMatchRules();
    ui.loading.commit({ active: false, error: false });
    ui.loading.commit({ messageVisible: false });
    ui.loading.commit({ visible: true });
    void elements.loadingSpinner.offsetWidth;
    const setupExit = beginSetupExit();
    const finals = getCareerFinals?.();
    // Four matches give every finalist each opening wind once. The chosen
    // seed still owns the seat order, so existing replay/save formats suffice.
    let randomSeed;
    do { randomSeed = crypto.randomUUID().replaceAll("-", ""); }
    while (finals && mahjongOpeningDealerSeat(randomSeed) !== finals.results.length + 1);
    const matchId = `solo-${crypto.randomUUID()}`;
    try {
      await themeController.ready;
      if (finals) await themeController.applyMatchPortraits(finals.opponentPortraits, finals.seed);
      else await themeController.rerollPortraits(randomSeed);
      const defaultNames = themeController.getDefaultNames?.() || {};
      const opponentNames = {
        right: finals?.players.find(({ id }) => id === PLAYERS[1].id)?.name || defaultNames.right || PLAYERS[1].name,
        opposite: finals?.players.find(({ id }) => id === PLAYERS[2].id)?.name || defaultNames.opposite || PLAYERS[2].name,
        left: finals?.players.find(({ id }) => id === PLAYERS[3].id)?.name || defaultNames.left || PLAYERS[3].name,
      };
      const playerNames = [
        finals?.players.find(({ id }) => id === HUMAN_ID)?.name || getPlayerName(),
        opponentNames.right,
        opponentNames.opposite,
        opponentNames.left,
      ];
      const canonicalPlayers = canonicalSoloPlayers(randomSeed, playerNames);
      const roster = opponents(canonicalPlayers, randomSeed, finals);
      const playerPresentations =
        themeController.getPaipuPlayerPresentations?.(
          canonicalPlayers,
          HUMAN_ID,
        ) || {};
      const gamePreparation = createGame(
        soloGameOptions({
          randomSeed,
          matchId,
          matchType,
          rules,
          playerNames,
          players: canonicalPlayers,
          ...roster,
        }),
      );
      const [createdGame] = await Promise.all([
        gamePreparation,
        setupExit,
        visualRendererReady,
      ]);
      setGame(createdGame);
      resetAutoActions({ persist: false });
      const save = createMahjongSoloSave({
        randomSeed,
        matchId,
        matchType,
        rules,
        playerName: playerNames[0],
        autoActions: getAutoActions(),
        opponentPortraits: themeController.getPortraits(),
        opponentNames,
        playerPresentations,
        prismPlayerIds: roster.prismPlayerIds,
      });
      setSoloSave(save);
      await persistSave(save);
      await tableController.refresh(createdGame.initialProjection, {
        animateDealIn: true,
      });
      elements.app.setAttribute("aria-busy", "false");
      ui.lobby.commit({ visible: false });
      ui.loading.commit({ visible: false });
      settingsDialog.setSoloMatchActive(true);
      settingsDialog.setEndMatchLabel("settings.endMatch");
      await onMatchReady?.();
      scheduleAi({ afterDealIn: true });
    } catch (error) {
      console.error(error);
      await setupExit;
      if (error.name === "PrismUnavailableError") {
        showSetup();
        ui.loading.commit({ visible: false });
        showSetupRecoveryError(t("aiResources.required"));
      } else showLoadingError("牌桌准备失败，请刷新页面重试");
    } finally {
      setGameInitializing(false);
    }
  }

  async function resumeSavedMatch() {
    if (getGame() || getGameInitializing()) return;
    const save = getSoloSave();
    if (!save) return;
    setGameInitializing(true);
    ui.loading.commit({ active: false, error: false });
    ui.loading.commit({ messageVisible: false });
    ui.loading.commit({ visible: true });
    void elements.loadingSpinner.offsetWidth;
    const setupExit = beginSetupExit();
    let restored;
    try {
      const playerNames = PLAYERS.map((player, index) =>
        index === 0
          ? save.playerName || getPlayerName()
          : save.opponentNames[["right", "opposite", "left"][index - 1]] ||
            player.name,
      );
      const canonicalPlayers = canonicalSoloPlayers(save.randomSeed, playerNames);
      const finals = getCareerFinals?.();
      const roster = opponents(canonicalPlayers, save.randomSeed, finals, save);
      const { prismPlayerIds } = roster;
      restored = await createGame(
        soloGameOptions({
          randomSeed: save.randomSeed,
          matchId: save.matchId,
          matchType: save.matchType,
          rules: save.rules,
          playerNames,
          players: canonicalPlayers,
          ...roster,
        }),
      );
      const projection = await replayMahjongSoloSave({
        game: restored,
        save,
        requirePrism: roster.requirePrism,
        playerId: HUMAN_ID,
      });
      await Promise.all([visualRendererReady, setupExit]);
      setGame(restored);
      await themeController.applyMatchPortraits(
        save.opponentPortraits,
        finals?.seed ?? save.randomSeed,
      );
      // Rebuild the stable player-ID presentation map from the restored
      // canonical seats. This also repairs saves created before the seat
      // mapping was made explicit.
      const playerPresentations =
        themeController.getPaipuPlayerPresentations?.(
          canonicalPlayers,
          HUMAN_ID,
        ) || {};
      if (JSON.stringify(save.playerPresentations || {}) !== JSON.stringify(playerPresentations) ||
        JSON.stringify(save.prismPlayerIds) !== JSON.stringify(prismPlayerIds)) {
        const updatedSave = { ...save, playerPresentations, ...(prismPlayerIds !== undefined ? { prismPlayerIds } : {}) };
        setSoloSave?.(updatedSave);
        await persistSave(updatedSave);
      }
      if (save.playerName) setPlayerName(save.playerName);
      setAutoActions({ ...save.autoActions });
      syncAutoActionControls();
      await tableController.refresh(projection);
      tableController.syncMatchMusic();
      elements.app.setAttribute("aria-busy", "false");
      ui.lobby.commit({ visible: false });
      ui.loading.commit({ visible: false });
      settingsDialog.setSoloMatchActive(true);
      settingsDialog.setEndMatchLabel("settings.endMatch");
      await onMatchReady?.();
      scheduleAi();
    } catch (error) {
      console.error(error);
      await setupExit;
      restored?.close();
      if (getGame() === restored) setGame(undefined);
      tableController.reset();
      settingsDialog.setSoloMatchActive(false);
      showSetup();
      ui.loading.commit({ visible: false });
      showSetupRecoveryError(error.name === "PrismUnavailableError" ? t("aiResources.required") :
        error instanceof Error && error.message
          ? error.message
          : "Failed to restore saved game.",
      );
    } finally {
      setGameInitializing(false);
    }
  }

  return { initialize };
}
