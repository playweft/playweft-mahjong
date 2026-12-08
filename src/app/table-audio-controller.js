import { MAHJONG_YAKU_VOICE_KEYS } from "../storage/asset-packs.js";
import { hasMahjongRiichi, mahjongMatchMusicTarget } from "../render/audio/match-music.js";
import { riverTileSoundCue } from "../render/audio-cues.js";
import { asArray } from "../game/rules/game-format.js";
import { mahjongPresentationSeat } from "../game/rules/seat-order.js";

export function createMahjongTableAudio({
  document, window: browserWindow, getState, getGame, getGameInitializing, getMode,
  getThemeMatchMusicUrl, getThemeRiichiMusicUrl, getThemeAssetUrl,
  getRoomCharacterVoiceSource, presentationViewerSeat, settingsDialog,
  matchMusicController, riverTileSound, visualRenderer, effectRunner,
  createAudio = (source) => new Audio(source),
}) {
  let voicedEventKey = "";
  let playedRiverTileSoundKey = "";
  let cancelRiverTileSound = null;
  let voiceGeneration = 0;
  const voiceTimers = new Set();
  const voices = new Map();
  function stopVoices() {
    voiceGeneration += 1;
    for (const timer of voiceTimers) browserWindow.clearTimeout(timer);
    voiceTimers.clear();
    for (const [voice, finish] of voices) { voice.pause(); finish(); }
  }
  function syncMatchMusic({
    enabled,
    transition,
    userGesture = false,
    fadeIn = false,
    fadeOut = false,
    fadeOutBeforeSource = false,
  } = {}) {
    const target = mahjongMatchMusicTarget({
      gameInitializing: getGameInitializing?.(),
      game: getGame?.(),
      playMode: getMode?.(),
      state: getState(),
      matchSource: getThemeMatchMusicUrl?.(),
      riichiSource: getThemeRiichiMusicUrl?.(),
      transition,
    });
    if (enabled === false) target.mode = "stopped";
    if (userGesture && target.mode !== "playing") return;
    if (target.source)
      target.source = new URL(target.source, document.baseURI).href;
    matchMusicController.sync(target, {
      fadeIn:
        fadeIn ||
        (target.mode === "playing" && matchMusicController.gain === 0),
      fadeOut,
      ...(fadeOutBeforeSource ? { fadeOutBeforeSource: true } : {}),
    });
  }

  function applyMatchMusicVolume() {
    matchMusicController.applyVolume();
  }

  function applyAudioVolumes() {
    matchMusicController.applyVolume();
  }

  function syncMatchMusicForHandState(previousState, currentState) {
    const handWasEnded = previousState?.phase === "hand_ended";
    const handIsEnded = currentState?.phase === "hand_ended";
    if (!previousState) syncMatchMusic();
    else if (!handWasEnded && handIsEnded) syncMatchMusic({ fadeOut: true });
    else if (handWasEnded && !handIsEnded) syncMatchMusic({ fadeIn: true });
    else if (
      !handIsEnded &&
      !hasMahjongRiichi(previousState) &&
      hasMahjongRiichi(currentState)
    ) {
      syncMatchMusic({ fadeIn: true, fadeOutBeforeSource: true });
    }
  }

  function playRiverTileSound(events) {
    const cue = riverTileSoundCue(getState(), events);
    if (!cue || cue.key === playedRiverTileSoundKey) return;
    playedRiverTileSoundKey = cue.key;
    cancelPendingRiverTileSound();
    const play = () => effectRunner.run("river tile contact sound", () => {
      cancelRiverTileSound = null;
      const volume =
        cue.volume * settingsDialog.masterVolumeScale * settingsDialog.discardVolumeScale;
      if (volume <= 0) return;
      riverTileSound.pause();
      riverTileSound.currentTime = 0;
      riverTileSound.volume = volume;
      riverTileSound.playbackRate = cue.playbackRate;
      void riverTileSound.play().catch(() => {});
    });
    cancelRiverTileSound = visualRenderer.afterRiverTileContact?.(cue.riverKey, play) ?? null;
    if (!cancelRiverTileSound) play();
  }

  function cancelPendingRiverTileSound() {
    cancelRiverTileSound?.();
    cancelRiverTileSound = null;
  }

  function playRoleVoices(events) {
    const voiceEvents = events.filter((event) => voiceCueForEvent(event));
    if (!voiceEvents.length) return;
    const key = [
      Number(getState()?.moveCount) || 0,
      ...voiceEvents.map(
        (event) =>
          `${event.type}:${event.kind ?? event.method ?? ""}:${event.playerIndex}`,
      ),
    ].join("|");
    if (key === voicedEventKey) return;
    voicedEventKey = key;
    for (const event of voiceEvents) {
      const cue = voiceCueForEvent(event);
      if (event.type === "won")
        playRoleVoiceSequence(event.playerIndex, [
          cue,
          ...winningYakuVoiceCues(event.playerIndex),
        ]);
      else playRoleVoice(event.playerIndex, cue);
    }
  }

  function winningYakuVoiceCues(playerIndex) {
    const score = asArray(getState()?.results).find(
      (result) => Number(result?.winnerIndex) === Number(playerIndex),
    );
    return asArray(score?.yaku)
      .map((yaku) => MAHJONG_YAKU_VOICE_KEYS[yaku?.name])
      .map((cue) => cue && `yaku:${cue}`)
      .filter(Boolean);
  }

  function voiceCueForEvent(event) {
    if (event?.type === "claimed")
      return ["chi", "pon", "kan"].includes(event.kind) ||
        ["ankan", "kakan"].includes(event.kind)
        ? event.kind === "ankan" || event.kind === "kakan"
          ? "kan"
          : event.kind
        : "";
    if (event?.type === "riichi") return "riichi";
    if (event?.type === "won")
      return event.method === "tsumo" ? "tsumo" : "ron";
    return "";
  }

  function playerPosition(playerIndex) {
    return ["", "self", "right", "opposite", "left"][
      mahjongPresentationSeat(playerIndex, presentationViewerSeat())
    ] ?? "";
  }

  function playRoleVoice(playerIndex, cue, delay = 0) {
    const generation = voiceGeneration;
    effectRunner.run("role voice", () => getRoleVoiceSource(playerIndex, cue).then((source) => {
      if (!source || generation !== voiceGeneration) return;
      const timer = browserWindow.setTimeout(() => {
        voiceTimers.delete(timer);
        if (generation === voiceGeneration) void playVoiceSource(source);
      }, delay);
      voiceTimers.add(timer);
    }));
  }

  function playRoleVoiceSequence(playerIndex, cues) {
    const generation = voiceGeneration;
    effectRunner.run("role voice sequence", () => Promise.all(cues.map((cue) => getRoleVoiceSource(playerIndex, cue)))
      .then((sources) => sources.filter(Boolean).reduce(
        (sequence, source) => sequence.then(() => generation === voiceGeneration ? playVoiceSource(source) : undefined),
        Promise.resolve(),
      )));
  }

  function getRoleVoiceSource(playerIndex, cue) {
    if (getMode?.() === "room") {
      return Promise.resolve(getRoomCharacterVoiceSource?.(playerIndex, cue) || "");
    }
    const position = playerPosition(playerIndex);
    const isYaku = cue.startsWith("yaku:");
    const slot = `voice-${position}:${isYaku ? "yaku:" : ""}${isYaku ? cue.slice(5) : cue}`;
    return Promise.resolve(position ? getThemeAssetUrl?.(slot) : "");
  }

  function playVoiceSource(source) {
    return new Promise((resolve) => {
      const audio = createAudio(source);
      const finish = () => {
        voices.delete(audio);
        audio.remove();
        resolve();
      };
      voices.set(audio, finish);
      audio.preload = "auto";
      audio.volume = settingsDialog.masterVolumeScale * settingsDialog.voiceVolumeScale;
      audio.addEventListener("ended", finish, { once: true });
      audio.addEventListener("error", finish, { once: true });
      void audio.play().catch(finish);
    });
  }

  return {
    syncMatchMusic, syncMatchMusicForHandState, applyMatchMusicVolume,
    applyAudioVolumes, playRiverTileSound, playRoleVoices, cancelPendingRiverTileSound,
    reset() { cancelPendingRiverTileSound(); stopVoices(); playedRiverTileSoundKey = ""; voicedEventKey = ""; },
    destroy() { cancelPendingRiverTileSound(); stopVoices(); syncMatchMusic({ enabled: false }); riverTileSound.pause(); },
  };
}
