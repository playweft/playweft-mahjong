export function initialUiState() {
  return {
    settings: {
      visible: false,
      open: false,
      tab: "operation",
      soloActive: false,
      roomActive: false,
      roomIsOwner: false,
      endLabel: "settings.endMatch",
      values: {
        gameHints: true,
        autoWin: false,
        tsumogiri: false,
        pass: false,
        master: 100,
        music: 32,
        voice: 100,
        discard: 100,
        avatar: "auto",
        offline: "network-first"
      }
    },
    customize: {
      choosing: false,
      packs: [],
      remote: [],
      cards: [],
      music: [],
      copyright: ""
    },
    aiResources: {
      complete: false,
      partial: false,
      checking: true,
      busy: false,
      downloading: false,
      available: true
    },
    resources: {
      status: "idle",
      checking: true,
      animate: false,
      feedback: ""
    },
    careerResult: {
      visible: false,
      busy: false,
      settling: false,
      backRevealed: false,
      startRevealed: false,
      career: null,
      leagueResult: false,
      finalsResult: false
    },
    result: {
      game: null,
      showResult: false,
      suppressed: false,
      page: 0,
      pageReady: false,
      summaryVisible: false
    },
    matchSummary: {
      visible: false,
      career: false,
      actionsRevealed: false,
      room: false,
      rows: [],
      portraitSource: "",
      portraitPosition: "0% 0%",
      portraitLoaded: false,
      replay: false,
      busy: false
    },
    lobby: {
      visible: true,
      inert: false,
      leaving: false,
      preparedForResultExit: false,
      matchTypeBusy: false,
      savedMatchType: null,
      page: "home",
      dialog: null,
      fading: false,
      transitioning: false,
      pending: false,
      careerOpening: null,
      intermissionSlot: null,
      careers: [],
      room: false,
      roomAvailable: false,
      roomBusy: false
    },
    notice: {
      message: "",
      visible: false,
      shown: false
    },
    busyOverlay: {
      active: false
    },
    loading: {
      visible: false,
      active: false,
      error: false,
      waiting: false,
      message: "",
      messageVisible: false
    },
    navigation: {
      settingsOpen: false
    },
    drawReveal: {
      game: null,
      visible: false,
      viewerSeat: 1
    },
    scene: {
      game: null,
      events: [],
      viewerSeat: 1,
      isSpectator: false,
      names: {},
      portraits: {},
      round: "东一局",
      heading: "正在载入规则",
      message: "正在准备牌桌…"
    },
    status: {
      game: null,
      selectedTileId: 0,
      showHints: true
    },
    autoActions: {
      replayMode: false,
      analysisEnabled: false,
      analysisBusy: false,
      analysisAvailable: true,
      showOpponentHands: false,
      actions: {
        autoWin: false,
        passClaims: false,
        autoTsumogiri: false
      }
    },
    countdown: {
      seconds: 0,
      visible: false
    },
    dock: {
      game: null,
      selectedTileId: 0,
      viewerSeat: 1,
      isSpectator: false,
      riichiMode: false,
      showHints: true,
      readOnly: false,
      confirmedTenpai: null,
      tenpaiPreview: null,
      actionInFlight: false
    },
    replayPanel: {
      loading: false,
      summaries: [],
      error: "",
      busyId: null
    },
    playback: {
      visible: false,
      busy: false,
      resultVisible: false,
      playing: false,
      speed: 1,
      position: 0,
      length: 0,
      round: "",
      step: "",
      unavailable: {}
    }
  };
}
