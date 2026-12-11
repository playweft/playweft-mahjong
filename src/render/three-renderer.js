import { ThreeTableInput } from "./three-table-input.js";
import {
  ACESFilmicToneMapping,
  AmbientLight,
  DirectionalLight,
  Group,
  HemisphereLight,
  OrthographicCamera,
  PCFShadowMap,
  PerspectiveCamera,
  Raycaster,
  Scene,
  SpotLight,
  SRGBColorSpace,
  TextureLoader,
  Vector2,
  WebGLRenderer,
} from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { SMAAPass } from "three/addons/postprocessing/SMAAPass.js";
import tileFacesUrl from "../assets/tiles/riichi-faces.webp?url";
import tileFacesPlaceholderUrl from "../assets/tiles/riichi-faces-placeholder.webp?url";
import feltSkinUrl from "../assets/felt-skin-moonwave-v1.jpg?url";
import { afterWindowLoad } from "../ui/lobby/deferred-visual-assets.js";
import { POSITIONS } from "../game/rules/constants.js";
import { MAHJONG_VIEWPORT } from "../ui/shared/fixed-viewport.js";
import {
  asArray,
  canDiscardHandTile,
  doraTypeCounts,
  isRedFive,
  opponentHandLayout,
  riverDisplayEntries,
  pendingClaimDiscard,
  splitRevealedHand,
  tileType,
} from "../game/rules/game-format.js";
import {
  handTransform,
  CONCEALED_RACK_CAPACITY,
  MELD_GROUP_GAP,
  MELD_SCALE,
  meldDisplayLayout,
  meldRightExtension,
  meldTransform,
  ownHandOverlayTransform,
  presentedHandTransform,
  presentedTileHingeTransform,
  RIVER_TILE_GAP,
  riverGridPosition,
  riverTransform,
  TILE_SIZE,
} from "./three-layout.js";
import { mahjongPresentationSeat } from "../game/rules/seat-order.js";
import { planarTileJitter } from "./three-tile-jitter.js";
import {
  ACTION_CALLOUT_DURATION_MS,
  ThreeActionCallout,
} from "./three-callout.js";
import {
  doraBreathIntensity,
  DORA_BREATH_DURATION_MS,
  ThreeTileFactory,
} from "./three-tile-factory.js";
import { ThreeTileFeedbackCompositor } from "./three-tile-feedback-compositor.js";
import { MATCH_HIGHLIGHT_FADE_DURATION_MS } from "./three-tile-feedback.js";
import { ThreeTableConsole } from "./three-console.js";
import { ThreeMahjongTable } from "./three-table.js";
import { ThreeAnimationController } from "./three-animation-controller.js";
import { TableRenderResolution } from "./table-resolution.js";
import { ThreeKeyedSceneLayer } from "./three-keyed-scene-layer.js";
import { ThreeDiscardScores } from "./three-discard-scores.js";
import { ThreeReplayActions } from "./three-replay-actions.js";
import {
  newRiverEntryKeys,
  sameRiverContext,
  ThreeRiverEntryMotion,
} from "./three-river-entry.js";
import {
  createPendingClaimOutlinePass,
  shouldShowPendingClaimOutline,
  setPendingClaimOutlineBreath,
} from "./pending-claim-outline.js";
import {
  HAND_REVEAL_FALL_DURATION_MS,
  NEW_HAND_DEAL_DURATION_MS,
  OWN_HAND_CROSSFADE_DURATION_MS,
  OWN_DRAW_ENTRY_DURATION_MS,
  OWN_TILE_HOVER_DURATION_MS,
  OWN_TILE_HOVER_LIFT,
  OWN_TILE_SELECTION_DURATION_MS,
  handRevealStartDelay,
  handRevealFallProgress,
  newHandDealProgress,
  ownHandCrossfadeProgress,
  ownDrawEntryKey,
  ownDrawEntryProgress,
  ownTileSelectionProgress,
  shouldCrossfadeOwnHand,
} from "./three-motion.js";

const CAMERA_TARGET = Object.freeze({ x: 0, y: 0.05, z: 0.4 });
const CAMERA_POSITION = Object.freeze({ x: 0, y: 15.558, z: 15.908 });
const VIEWPORT_RESIZE_SETTLE_MS = 240;

export class MahjongThreeRenderer {
  constructor(host, callbacks) {
    this.host = host;
    this.callbacks = callbacks;
    this.ready = false;
    this.pendingRender = null;
    this.pointer = new Vector2();
    this.raycaster = new Raycaster();
    this.pickableTiles = [];
    this.highlightedType = 0;
    this.hoveredTile = null;
    this.revealTiles = [];
    this.activeHandRevealKey = "";
    this.pendingOwnHandCrossfade = null;
    this.ownHandCrossfade = null;
    this.ownDrawAnimation = null;
    this.ownTileMotions = [];
    this.dealInTiles = [];
    this.dealInAnimation = null;
    this.ownTileRecords = new Map();
    this.discardScores = new ThreeDiscardScores();
    this.replayActions = new ThreeReplayActions();
    this.replayAnalysisScores = null;
    this.activeOwnTileIds = new Set();
    this.highlightableTiles = new Set();
    this.input = new ThreeTableInput(this);
    this.contextLost = false;
    this.destroyed = false;
    this.viewportScale = 1;
    this.viewportDevicePixelRatio = window.devicePixelRatio || 1;
    this.viewportResizeTimer = null;
    this.viewportResizePending = false;
    this.appearanceVersion = 0;
    this.animations = new ThreeAnimationController((updatesShadow, interval) =>
      this.drawAnimationFrame(updatesShadow, interval));
    this.riverEntryMotion = new ThreeRiverEntryMotion(this.animations);
  }

  async init() {
    this.renderer = new WebGLRenderer({
      alpha: true,
      antialias: true,
      powerPreference: "high-performance",
    });
    this.resolution = new TableRenderResolution(this.renderer.getContext());
    const quality = this.resolution.configure(this.viewportScale, this.viewportDevicePixelRatio);
    this.renderer.setPixelRatio(quality.pixelRatio);
    this.renderer.outputColorSpace = SRGBColorSpace;
    // The table and local hand share one HDR buffer. Tile feedback is excluded
    // here and composed over the final ACES image in display space.
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.97;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.autoClear = false;
    this.renderer.domElement.className = "mahjong-three-canvas";
    this.renderer.domElement.setAttribute("aria-hidden", "true");
    this.host.append(this.renderer.domElement);
    this.onContextLost = () => {
      this.contextLost = true;
      this.resolution.resetMeasurements();
    };
    this.onContextRestored = () => {
      this.contextLost = false;
      this.resolution = new TableRenderResolution(this.renderer.getContext());
      this.resume();
    };
    this.renderer.domElement.addEventListener(
      "webglcontextlost",
      this.onContextLost,
    );
    this.renderer.domElement.addEventListener(
      "webglcontextrestored",
      this.onContextRestored,
    );

    this.scene = new Scene();
    this.camera = new PerspectiveCamera(33, MAHJONG_VIEWPORT.aspect, 0.1, 80);
    this.camera.position.set(
      CAMERA_POSITION.x,
      CAMERA_POSITION.y,
      CAMERA_POSITION.z,
    );
    this.camera.lookAt(CAMERA_TARGET.x, CAMERA_TARGET.y, CAMERA_TARGET.z);

    this.composer = new EffectComposer(this.renderer);
    this.scenePass = new RenderPass(this.scene, this.camera);
    this.outlinePass = createPendingClaimOutlinePass(
      this.scene,
      this.camera,
      MAHJONG_VIEWPORT,
    );
    this.composer.addPass(this.scenePass);
    this.composer.addPass(this.outlinePass);

    this.overlayScene = new Scene();
    this.overlayCamera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 2000);
    this.overlayCamera.position.set(0, 0, 1000);
    this.overlayCamera.lookAt(0, 0, 0);
    this.ownHandLayer = new Group();
    this.overlayScene.add(this.ownHandLayer);
    this.actionCallout = new ThreeActionCallout(this.animations);
    this.overlayScene.add(this.actionCallout.group);
    this.overlayPass = new RenderPass(this.overlayScene, this.overlayCamera);
    this.overlayPass.clear = false;
    this.overlayPass.clearDepth = true;
    this.overlayPass.needsSwap = false;
    this.composer.addPass(this.overlayPass);
    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);
    this.tileFeedbackCompositor = new ThreeTileFeedbackCompositor({
      scene: this.scene,
      camera: this.camera,
      overlayScene: this.overlayScene,
      overlayCamera: this.overlayCamera,
    });

    this.tableConsole = new ThreeTableConsole({
      anisotropy: Math.min(8, this.renderer.capabilities.getMaxAnisotropy()),
    });
    this.scene.add(this.tableConsole.group);

    const textureLoader = new TextureLoader();
    await document.fonts?.load?.(
      `400 300px "Mahjong Brush"`,
      "吃碰杠立直和自摸",
    );
    const faceAtlas = await textureLoader.loadAsync(tileFacesPlaceholderUrl);

    this.addLighting();
    this.addOverlayLighting();
    this.table = new ThreeMahjongTable({
      anisotropy: Math.min(8, this.renderer.capabilities.getMaxAnisotropy()),
    });
    this.scene.add(this.table.group);
    this.dynamic = new Group();
    this.scene.add(this.dynamic);
    this.layers = Object.fromEntries(
      ["hands", "rivers", "melds"].map((name) => {
        const layer = new Group();
        layer.name = name;
        this.dynamic.add(layer);
        return [name, layer];
      }),
    );
    this.riverLayer = new ThreeKeyedSceneLayer(this.layers.rivers);

    faceAtlas.anisotropy = Math.min(
      8,
      this.renderer.capabilities.getMaxAnisotropy(),
    );
    this.tileFactory = new ThreeTileFactory(faceAtlas);
    this.deferDefaultTextures();

    this.onPointerDown = (event) => this.input.handlePointerDown(event);
    this.onPointerMove = (event) => this.input.handlePointerMove(event);
    this.onPointerLeave = () => this.input.handlePointerLeave();
    this.onPointerUp = (event) => this.input.handlePointerUp(event);
    this.onPointerCancel = () => {
      this.cancelDrag(false);
      this.setHoveredTile(null, true);
    };
    this.onDoubleClick = (event) => this.input.handleDoubleClick(event);
    this.renderer.domElement.addEventListener(
      "pointerdown",
      this.onPointerDown,
    );
    this.renderer.domElement.addEventListener(
      "pointermove",
      this.onPointerMove,
    );
    this.renderer.domElement.addEventListener(
      "pointerleave",
      this.onPointerLeave,
    );
    this.renderer.domElement.addEventListener("pointerup", this.onPointerUp);
    this.renderer.domElement.addEventListener(
      "pointercancel",
      this.onPointerCancel,
    );
    this.renderer.domElement.addEventListener("dblclick", this.onDoubleClick);

    this.applyViewportResolution();
    this.resize();
    this.ready = true;
    if (this.pendingRender) this.render(...this.pendingRender);
    else this.drawFrame();
  }

  deferDefaultTextures() {
    afterWindowLoad({
      document,
      window,
      callback: () => {
        void this.loadDefaultTextures().catch((error) => {
          console.warn("Mahjong table textures failed to load", error);
        });
      },
    });
  }

  async loadDefaultTextures() {
    const loader = new TextureLoader();
    const [faceAtlas, feltSkin] = await Promise.all([
      loader.loadAsync(tileFacesUrl),
      loader.loadAsync(feltSkinUrl),
    ]);
    if (this.destroyed) {
      faceAtlas.dispose();
      feltSkin.dispose();
      return;
    }
    faceAtlas.anisotropy = Math.min(
      8,
      this.renderer.capabilities.getMaxAnisotropy(),
    );
    this.tileFactory.setFaceAtlas(faceAtlas);
    this.table.setDefaultFeltTexture(feltSkin);
    this.renderer.shadowMap.needsUpdate = true;
    this.drawFrame();
  }

  async setAppearance({
    tablecloth = "",
    tableclothFallbackColor = "",
    tileBack = "",
  } = {}) {
    if (!this.ready) return;
    const version = ++this.appearanceVersion;
    const loader = new TextureLoader();
    if (tablecloth) this.table.setFeltFallbackColor(tableclothFallbackColor);
    else this.table.setFeltTexture(null);
    this.renderer.shadowMap.needsUpdate = true;
    this.drawFrame();
    const [felt, back] = await Promise.all([
      tablecloth ? loader.loadAsync(tablecloth).catch(() => null) : null,
      tileBack ? loader.loadAsync(tileBack) : null,
    ]);
    if (version !== this.appearanceVersion || this.destroyed) {
      felt?.dispose();
      back?.dispose();
      return;
    }
    // A failed custom tablecloth deliberately leaves its pre-load fallback in
    // place. Without a custom request, restore the built-in felt texture.
    if (felt || !tablecloth) this.table.setFeltTexture(felt);
    this.tileFactory.setBackTexture(back);
    this.renderer.shadowMap.needsUpdate = true;
    this.drawFrame();
  }

  addLighting() {
    this.scene.add(
      new HemisphereLight(0xfff2d8, 0x416d62, 1.62),
      new AmbientLight(0xe2e7e3, 1.3),
    );
    const overheadFill = new SpotLight(0xffedcf, 62, 46, 0.96, 0.86, 1.35);
    overheadFill.name = "table-overhead-fill";
    overheadFill.position.set(0, 16, -1.5);
    overheadFill.target.position.set(0, 0, -1.5);

    const overhead = new SpotLight(0xffedcf, 28, 46, 0.96, 0.86, 1.35);
    overhead.name = "table-overhead-light";
    overhead.position.set(0, 16, -1.5);
    overhead.target.position.set(0, 0, -1.5);
    overhead.castShadow = true;
    overhead.shadow.mapSize.set(2048, 2048);
    overhead.shadow.camera.near = 4;
    overhead.shadow.camera.far = 42;
    overhead.shadow.bias = -0.00012;
    overhead.shadow.normalBias = 0.018;
    overhead.shadow.focus = 0.9;
    overhead.shadow.radius = 7;
    this.scene.add(
      overheadFill,
      overheadFill.target,
      overhead,
      overhead.target,
    );
  }

  addOverlayLighting() {
    this.overlayScene.add(
      // Keep enough neutral fill to preserve the porcelain colour without
      // washing out the directional difference between its face and top.
      new HemisphereLight(0xfff2d8, 0x416d62, 1.4),
      new AmbientLight(0xe2e7e3, 0.6),
    );
    const key = new DirectionalLight(0xfff5ff, 4.5);
    key.position.set(-260, 420, 700);
    key.target.position.set(0, 0, 0);
    const topFill = new DirectionalLight(0xfff7e9, 3.2);
    topFill.position.set(0, 800, 40);
    topFill.target.position.set(0, 0, 0);
    this.overlayScene.add(key, key.target, topFill, topFill.target);
  }

  resize() {
    if (!this.renderer || !this.camera) return;
    const { width, height, aspect } = MAHJONG_VIEWPORT;
    const viewportChanged =
      width !== this.viewport?.width || height !== this.viewport?.height;
    this.renderer.setSize(width, height, false);
    this.composer?.setSize(width, height);
    this.viewport = { width, height };
    this.camera.aspect = aspect;
    this.camera.fov = 33;
    this.camera.updateProjectionMatrix();
    this.overlayCamera.left = -width / 2;
    this.overlayCamera.right = width / 2;
    this.overlayCamera.top = height / 2;
    this.overlayCamera.bottom = -height / 2;
    this.overlayCamera.updateProjectionMatrix();
    if (
      viewportChanged &&
      this.ready &&
      this.state &&
      this.ui &&
      !this.animations.has("hand-reveal")
    ) {
      this.render(this.state, [], this.ui);
      return;
    }
    this.drawFrame();
  }

  setViewportScale(scale = 1) {
    const dpr = window.devicePixelRatio || 1;
    if (this.viewportScale === scale && this.viewportDevicePixelRatio === dpr) return;
    this.viewportScale = scale;
    this.viewportDevicePixelRatio = dpr;
    if (!this.ready || this.destroyed) return;
    this.resolution.resetMeasurements();
    this.animations.resetFrameTiming();
    window.clearTimeout(this.viewportResizeTimer);
    this.viewportResizeTimer = window.setTimeout(() => {
      this.viewportResizeTimer = null;
      this.viewportResizePending = true;
      if (!this.contextLost && !this.animations.hasTransientTracks() && this.applyViewportResolution()) {
        this.drawFrame();
      }
    }, VIEWPORT_RESIZE_SETTLE_MS);
  }

  applyViewportResolution() {
    this.viewportResizePending = false;
    const quality = this.resolution.configure(this.viewportScale, this.viewportDevicePixelRatio);
    return this.setRenderQuality(quality);
  }

  setRenderQuality(quality) {
    if (!quality) return false;
    const { pixelRatio, antialias } = quality;
    const resized = this.renderer.getPixelRatio() !== pixelRatio;
    if (resized) {
      this.renderer.setPixelRatio(pixelRatio);
      this.composer.setPixelRatio(pixelRatio);
    }
    if (Boolean(this.tableAntialiasPass) === antialias) return resized;
    if (antialias) {
      const pass = new SMAAPass();
      // Edge detection discards flat pixels. Clear the buffers to avoid stale edges.
      pass.clear = true;
      this.composer.insertPass(pass, this.composer.passes.indexOf(this.overlayPass));
      this.tableAntialiasPass = pass;
    } else {
      this.composer.removePass(this.tableAntialiasPass);
      this.tableAntialiasPass.dispose();
      this.tableAntialiasPass = null;
    }
    return true;
  }

  render(state, events, ui) {
    if (!this.ready) {
      this.pendingRender = [state, events, ui];
      return;
    }
    this.pendingRender = null;
    this.cancelDrag(false);
    const drawEntryKey = ownDrawEntryKey(state);
    const newDrawEntry = this.animations.claim("own-draw-entry", drawEntryKey);
    this.animateOwnDrawEntry = Boolean(this.state && newDrawEntry);
    if (!drawEntryKey) this.animations.resetKey("own-draw-entry");
    const handRevealKey = String(ui.handRevealKey || "");
    if (
      handRevealKey &&
      handRevealKey === this.activeHandRevealKey &&
      this.animations.has("hand-reveal")
    ) {
      this.state = state;
      this.ui = { ...this.ui, ...ui };
      return;
    }
    this.animateHandReveal = this.animations.claim(
      "hand-reveal",
      handRevealKey,
      ui.animateHandReveal,
    );
    if (!handRevealKey) this.animations.resetKey("hand-reveal");
    const dealInKey = String(ui.dealInKey || "");
    this.animateDealIn = this.animations.claim(
      "new-hand-deal",
      dealInKey,
      ui.animateDealIn,
    );
    if (!dealInKey) this.animations.resetKey("new-hand-deal");
    const riverContextUnchanged = sameRiverContext(this.state, state) &&
      (Number(this.ui?.viewerSeat) || 1) === (Number(ui.viewerSeat) || 1);
    this.newRiverEntryKeys = riverContextUnchanged
      ? newRiverEntryKeys(this.state, state)
      : new Set();
    if (!riverContextUnchanged) {
      this.riverLayer.clear((record) => this.riverEntryMotion.remove(record));
    } else {
      const moves = (Number(state.moveCount) || 0) - (Number(this.state.moveCount) || 0);
      if (moves < 0 || moves > 1) this.riverEntryMotion.finishAll();
    }
    this.state = state;
    this.ui = ui;
    this.showGameHints = ui.showGameHints !== false;
    const hoveredTileId = this.hoveredTile?.userData.tileId;
    if (hoveredTileId && (!riverContextUnchanged || ui.readOnly || state.phase === "hand_ended" ||
        (Number(state.drawnTile) !== hoveredTileId &&
          !asArray(state.ownHand).some((tileId) => Number(tileId) === hoveredTileId)))) {
      this.hoveredTile = null;
      this.callbacks.onHoveredTileChange?.();
    }
    this.updateTypeHighlights(false, riverContextUnchanged && state.phase !== "hand_ended");
    this.doraCounts = doraTypeCounts(state);
    this.pickableTiles.length = 0;
    this.cancelHandReveal();
    this.cancelOwnHandCrossfade();
    this.cancelOwnDrawEntry();
    this.cancelOwnTileMotion();
    this.cancelDealIn();
    this.pendingOwnDrawEntryTile = null;
    this.revealTiles.length = 0;
    this.dealInTiles.length = 0;
    // Keep the mesh's current height when a selection transition is
    // interrupted; reconciliation below uses it as the next animation origin.
    this.tileFactory.beginFrame();
    clearGroup(this.layers.hands);
    clearGroup(this.layers.melds);
    this.activeOwnTileIds.clear();
    this.highlightableTiles.clear();
    this.tableConsole.update(state, ui);
    this.drawHands(state);
    if (!this.pendingOwnHandCrossfade) this.pruneOwnTiles();
    this.syncAnalysisScores();
    this.drawRivers(state);
    this.drawMelds(state);
    this.syncDoraBreathing();
    this.syncPendingClaimBreathing();
    this.actionCallout.showLatest(
      asArray(events).map((event) => ({
        ...event,
        playerIndex: mahjongPresentationSeat(
          event?.playerIndex,
          Number(ui.viewerSeat) || 1,
        ),
        fromIndex: mahjongPresentationSeat(
          event?.fromIndex,
          Number(ui.viewerSeat) || 1,
        ),
      })),
      `${state.roundWind}:${state.handNumber}:${state.honba}:${state.moveCount}`,
    );
    this.renderer.shadowMap.needsUpdate = true;
    this.drawFrame();
    const revealDelay = ui.delayHandRevealForCallout
      ? ACTION_CALLOUT_DURATION_MS
      : 0;
    const handRevealDelay = Math.max(0, Number(ui.handRevealDelay) || 0);
    const crossfadesOwnHand = Boolean(this.pendingOwnHandCrossfade);
    if (this.pendingOwnDrawEntryTile) this.startOwnDrawEntry();
    if (this.ownTileMotions.length) this.startOwnTileMotion();
    if (this.pendingOwnHandCrossfade) {
      this.startOwnHandCrossfade(revealDelay);
    }
    if (this.animateHandReveal && this.revealTiles.length) {
      this.startHandReveal(
        handRevealStartDelay(
          Math.max(revealDelay, handRevealDelay),
          crossfadesOwnHand,
        ),
        handRevealKey,
      );
    }
    if (this.animateDealIn && this.dealInTiles.length) this.startDealIn();
  }

  updateSelection(ui, { animateMatchingTiles = false } = {}) {
    if (!this.ready || !this.state) {
      if (this.pendingRender) {
        this.pendingRender[2] = { ...this.pendingRender[2], ...ui };
      }
      return;
    }
    this.ui = { ...this.ui, ...ui };
    this.showGameHints = this.ui.showGameHints !== false;
    if (this.ui.readOnly) this.hoveredTile = null;
    this.cancelOwnTileMotion();
    this.queueOwnTileMotions();
    this.updateTypeHighlights(animateMatchingTiles);
    this.drawFrame();
    if (this.ownTileMotions.length) this.startOwnTileMotion();
  }

  setAnalysisScores(scores) {
    this.replayAnalysisScores = scores;
    this.syncAnalysisScores();
    this.drawFrame();
  }

  syncAnalysisScores() {
    const scores = ["playing", "claiming"].includes(this.state?.phase) ? this.replayAnalysisScores : null;
    this.discardScores.update(this.ownTileRecords, this.activeOwnTileIds,
      scores?.tiles);
    if (scores?.actions?.length) {
      // Retain the full rack's reserved draw area after calls shorten the hand,
      // so taller response lists do not move left over the replay toolbar.
      const drawSlot = ownHandOverlayTransform(CONCEALED_RACK_CAPACITY,
        this.viewport.width, this.viewport.height, { drawn: true });
      this.replayActions.update(this.ownHandLayer, drawSlot, scores.actions);
    } else this.replayActions.clear();
  }

  prepareDealIn() {
    if (!this.ready) return;
    this.cancelOwnHandCrossfade();
    this.cancelOwnDrawEntry();
    this.cancelOwnTileMotion();
    this.cancelDrag(false);
    if (this.hoveredTile) {
      this.hoveredTile = null;
      this.callbacks.onHoveredTileChange?.();
    }
    for (const { tile } of this.ownTileRecords.values()) {
      this.ownHandLayer.remove(tile);
    }
    this.ownTileRecords.clear();
    this.activeOwnTileIds.clear();
    this.pickableTiles.length = 0;
    this.drawFrame();
  }

  syncHighlightedType() {
    const tileId = this.hoveredTile?.userData.tileId || Number(this.ui?.selectedTileId);
    const type = this.showGameHints && tileId > 0 ? tileType(tileId) : 0;
    if (type === this.highlightedType) return false;
    this.highlightedType = type;
    this.animations.cancel("match-highlight-fade");
    return true;
  }

  matchesHighlightedType(type) {
    return this.highlightedType > 0 && Number(type) === this.highlightedType;
  }

  updateTypeHighlights(animateMatchingTiles, fadeOut = true) {
    const changedType = this.syncHighlightedType();
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    const outgoingAnimations = fadeOut && this.showGameHints && !reducedMotion ? this.animations : undefined;
    let hasMatch = false;
    for (const tile of this.highlightableTiles) {
      const matches = this.matchesHighlightedType(tile.userData.type);
      this.tileFactory.setMatchHighlight(tile, matches, outgoingAnimations);
      const feedback = tile.userData.feedback;
      hasMatch ||= matches && Boolean(feedback) && !feedback.disabled;
    }
    if (!changedType) return;
    if (animateMatchingTiles && hasMatch && !reducedMotion) {
      this.tileFactory.setMatchHighlightProgress(0);
      this.animations.play({
        id: "match-highlight-fade",
        duration: MATCH_HIGHLIGHT_FADE_DURATION_MS,
        update: (progress) => this.tileFactory.setMatchHighlightProgress(progress),
      });
    } else {
      this.tileFactory.setMatchHighlightProgress(1);
    }
  }

  syncDoraBreathing() {
    if (!this.tileFactory.hasDoraTiles()) {
      this.tileFactory.setDoraGlowIntensity(0);
      this.animations.cancel("dora-breath");
      return;
    }
    // Redrawing after any discard must not replace this repeating track: doing
    // so resets its phase and makes every visible dora flash back to the start.
    if (this.animations.has("dora-breath")) return;
    this.animations.play({
      id: "dora-breath",
      duration: DORA_BREATH_DURATION_MS,
      repeat: true,
      update: (progress) => {
        this.tileFactory.setDoraGlowIntensity(doraBreathIntensity(progress));
      },
    });
  }

  syncPendingClaimBreathing() {
    if (!this.outlinePass?.selectedObjects?.length) {
      if (this.outlinePass) {
        this.outlinePass.edgeStrength = 0;
        this.outlinePass.edgeGlow = 0;
      }
      this.animations.cancel("pending-claim-breath");
      return;
    }
    if (this.animations.has("pending-claim-breath")) return;
    this.outlinePass.edgeStrength = 2;
    this.outlinePass.edgeGlow = 0.08;
    this.animations.play({
      id: "pending-claim-breath",
      duration: 1800,
      repeat: true,
      update: (progress) => {
        const pulse = Math.sin(Math.PI * 2 * progress) ** 2;
        setPendingClaimOutlineBreath(this.outlinePass, pulse);
      },
    });
  }

  createTile(options, { highlightable = true } = {}) {
    const tile = this.tileFactory.create(options);
    if (highlightable && tile.userData.feedback) this.highlightableTiles.add(tile);
    return tile;
  }

  drawHands(state) {
    const viewerSeat = Number(this.ui?.viewerSeat) || 1;
    const spectator = this.ui?.isSpectator === true;
    const rack = spectator ? [] : asArray(state.ownHand);
    const drawn = spectator ? null : Number(state.drawnTile) || null;
    const revealSeats = new Set(
      asArray(this.ui?.revealPlayerIndices).map(Number),
    );
    const coveredSeats = new Set(
      asArray(this.ui?.coveredPlayerIndices).map(Number),
    );
    const animateReveal = this.animateHandReveal === true;
    const crossfadeOwnHand = shouldCrossfadeOwnHand({
      revealed: !spectator && revealSeats.has(viewerSeat),
      covered: !spectator && coveredSeats.has(viewerSeat),
      animated: animateReveal,
      hasOverlay: this.ownTileRecords.size > 0,
    });
    if (crossfadeOwnHand) this.prepareOwnHandCrossfade();
    const forbiddenTypes = new Set(
      asArray(state.legalActions?.forbiddenDiscardTypes),
    );
    const riichiMode = this.ui?.riichiMode === true;
    const readOnly = this.ui?.readOnly === true;
    const riichiTiles = new Set(
      asArray(this.ui?.riichiCandidateTiles).map(Number),
    );
    const riichiDeclared =
      state.riichi?.[state.players?.[viewerSeat - 1]] === true;
    const ownInsertionDeferred =
      Number(this.ui?.deferredHandInsertionSeat) === viewerSeat;
    const deferredOwnRackIndex = Math.max(
      0,
      Math.min(rack.length, Number(this.ui?.deferredHandInsertionIndex) || 0),
    );
    if (!spectator && (revealSeats.has(viewerSeat) || coveredSeats.has(viewerSeat))) {
      this.addPresentedHand(
        state,
        "bottom",
        state.players[viewerSeat - 1],
        viewerSeat,
        {
          covered: coveredSeats.has(viewerSeat),
          animate: animateReveal,
          crossfade: crossfadeOwnHand,
        },
      );
    } else {
      rack.forEach((tileId, index) => {
        const slotIndex =
          ownInsertionDeferred && index >= deferredOwnRackIndex
            ? index + 1
            : index;
        this.addOwnTile(
          tileId,
          slotIndex,
          false,
          canDiscardHandTile({
            canDiscard: state.legalActions?.canDiscard,
            riichiDeclared,
            drawnTile: drawn,
            tileId,
          }) &&
            !forbiddenTypes.has(tileType(tileId)) &&
            (!riichiMode || riichiTiles.has(tileId)) &&
            !readOnly,
          riichiMode && !riichiTiles.has(tileId),
        );
      });
      if (drawn != null) {
        this.addOwnTile(
          drawn,
          rack.length + (ownInsertionDeferred ? 1 : 0),
          true,
          canDiscardHandTile({
            canDiscard: state.legalActions?.canDiscard,
            riichiDeclared,
            drawnTile: drawn,
            tileId: drawn,
          }) &&
            !forbiddenTypes.has(tileType(drawn)) &&
            (!riichiMode || riichiTiles.has(drawn)) &&
            !readOnly,
          riichiMode && !riichiTiles.has(drawn),
          this.animateOwnDrawEntry,
        );
      }
    }

    for (let seat = 1; seat <= 4; seat += 1) {
      if (!spectator && seat === viewerSeat) continue;
      const position = POSITIONS[mahjongPresentationSeat(seat, viewerSeat) - 1];
      const playerId = state.players[seat - 1];
      const revealWinner =
        state.phase === "hand_ended" &&
        state.winType !== "nagashi" &&
        asArray(state.winners).includes(playerId);
      if (revealWinner || revealSeats.has(seat) || coveredSeats.has(seat)) {
        this.addPresentedHand(state, position, playerId, seat, {
          covered: coveredSeats.has(seat),
          animate:
            (revealSeats.has(seat) || coveredSeats.has(seat)) && animateReveal,
        });
        continue;
      }
      const count = Number(state.handCounts?.[playerId] || 0);
      const meldCount = asArray(state.melds?.[playerId]).length;
      const insertionDeferred =
        Number(this.ui?.deferredHandInsertionSeat) === seat;
      const layout = opponentHandLayout(
        Math.max(0, count - (insertionDeferred ? 1 : 0)),
        meldCount,
        Number(state.drawnPlayerIndex) === seat || insertionDeferred,
      );
      const deferredIndex = Math.max(
        0,
        Math.min(
          layout.rackCount,
          Number(this.ui?.deferredHandInsertionIndex) || 0,
        ),
      );
      const rackSlots = insertionDeferred
        ? Array.from(
            { length: layout.rackCount + 1 },
            (_, index) => index,
          ).filter((index) => index !== deferredIndex)
        : Array.from({ length: layout.rackCount }, (_, index) => index);
      for (const index of rackSlots) {
        const transform = handTransform(position, index, layout.rackCapacity);
        this.addConcealedHandTile(transform);
      }
      if (layout.hasDrawn) {
        const transform = handTransform(
          position,
          layout.rackCapacity,
          layout.rackCapacity,
          { drawn: true },
        );
        this.addConcealedHandTile(transform);
      }
    }
  }

  addConcealedHandTile(transform) {
    if (!this.animateDealIn) {
      const tile = this.createTile({ concealed: true });
      applyStandingTransform(tile, transform);
      this.layers.hands.add(tile);
      return;
    }
    const slot = new Group();
    slot.position.set(transform.x, 0, transform.z);
    slot.rotation.y = transform.yaw;
    const tile = this.createTile({ concealed: true });
    // A newly dealt closed tile rises by undoing the same edge-hinged motion
    // used when a tile is covered. Keeping the lower edge on the felt avoids
    // the weightless centre-axis spin of the first implementation.
    const hingeTransform = presentedTileHingeTransform(true);
    const hinge = new Group();
    hinge.position.z = hingeTransform.pivotZ;
    hinge.rotation.x = hingeTransform.restingRotationX;
    tile.position.set(0, hingeTransform.tileY, hingeTransform.tileZ);
    hinge.add(tile);
    slot.add(hinge);
    this.layers.hands.add(slot);
    this.dealInTiles.push({
      kind: "stand",
      hinge,
      restingRotationX: hingeTransform.restingRotationX,
    });
  }

  startDealIn() {
    const animation = this.dealInTiles;
    this.dealInAnimation = animation;
    this.animations.play({
      id: "new-hand-deal",
      duration: NEW_HAND_DEAL_DURATION_MS,
      updatesShadow: true,
      update: (progress) => {
        if (this.dealInAnimation !== animation) return;
        const eased = newHandDealProgress(progress);
        for (const entry of animation) {
          if (entry.kind === "fade") {
            setFadedTileOpacity(entry.materials, eased);
            continue;
          }
          entry.hinge.rotation.x = entry.restingRotationX * (1 - eased);
        }
      },
      complete: () => this.finishDealIn(animation),
    });
  }

  cancelDealIn() {
    this.animations.cancel("new-hand-deal");
    if (this.dealInAnimation) this.finishDealIn(this.dealInAnimation);
  }

  finishDealIn(animation) {
    for (const entry of animation) {
      if (entry.kind === "fade") {
        setFadedTileOpacity(entry.materials, 1);
        restoreTileMaterials(entry.materials);
        continue;
      }
      entry.hinge.rotation.x = 0;
    }
    if (this.dealInAnimation === animation) this.dealInAnimation = null;
  }

  addPresentedHand(
    state,
    position,
    playerId,
    seat,
    { covered, animate, crossfade = false },
  ) {
    const { rack, drawn } = splitRevealedHand(state, playerId, seat);
    rack.forEach((tile, index) => {
      this.addPresentedTableTile(position, tile, index, false, {
        seat,
        covered,
        animate,
        crossfade,
      });
    });
    if (drawn) {
      this.addPresentedTableTile(position, drawn, rack.length, true, {
        seat,
        covered,
        animate,
        crossfade,
      });
    }
  }

  addPresentedTableTile(
    position,
    tileInfo,
    index,
    drawn,
    { seat, covered, animate, crossfade = false },
  ) {
    const transform = presentedHandTransform(position, index, index, {
      drawn,
      covered,
    });
    // A covered local hand falls face-down onto the table. Keep its face mesh
    // for that motion so the player sees their own tiles turn over; its final
    // orientation still leaves the face against the table. Other seats never
    // receive their concealed faces.
    const ownHand = !this.ui?.isSpectator && seat === (Number(this.ui?.viewerSeat) || 1);
    const concealFace = covered && seat !== (Number(this.ui?.viewerSeat) || 1);
    const slot = new Group();
    slot.position.set(transform.x, 0, transform.z);
    slot.rotation.y = transform.yaw;
    const tile = this.createTile({
      type: tileInfo.type,
      red: tileInfo.red,
      concealed: concealFace,
      dora:
        this.showGameHints &&
        !covered &&
        this.doraCounts.has(Number(tileInfo.type)),
    }, { highlightable: !ownHand });
    const hingeTransform = presentedTileHingeTransform(covered);
    const hinge = new Group();
    hinge.position.z = hingeTransform.pivotZ;
    tile.position.set(0, hingeTransform.tileY, hingeTransform.tileZ);
    if (crossfade && this.pendingOwnHandCrossfade) {
      this.pendingOwnHandCrossfade.tableMaterials.push(
        ...cloneTileMaterialsForFade(tile),
      );
    }
    hinge.add(tile);
    slot.add(hinge);
    this.layers.hands.add(slot);
    if (animate) {
      this.revealTiles.push({ hinge, delay: 0, covered });
      return;
    }
    settlePresentedTile(hinge, covered);
  }

  startHandReveal(delay = 0, key = "") {
    const revealTiles = this.revealTiles;
    this.activeHandRevealKey = key;
    this.animations.play({
      id: "hand-reveal",
      delay,
      duration: HAND_REVEAL_FALL_DURATION_MS,
      updatesShadow: true,
      update: (progress) => {
        for (const { hinge, covered } of revealTiles) {
          const eased = handRevealFallProgress(progress);
          const { restingRotationX } = presentedTileHingeTransform(covered);
          hinge.rotation.x = restingRotationX * eased;
        }
      },
      complete: () => {
        if (this.activeHandRevealKey !== key) return;
        this.callbacks?.onHandRevealComplete?.(key);
      },
    });
  }

  cancelHandReveal() {
    this.animations.cancel("hand-reveal");
    this.activeHandRevealKey = "";
  }

  prepareOwnHandCrossfade() {
    const overlayTiles = [];
    for (const [tileId, record] of this.ownTileRecords) {
      overlayTiles.push({
        tileId,
        tile: record.tile,
        materials: cloneTileMaterialsForFade(record.tile, 1),
      });
    }
    this.pendingOwnHandCrossfade = {
      overlayTiles,
      tableMaterials: [],
    };
  }

  startOwnHandCrossfade(delay = 0) {
    const animation = this.pendingOwnHandCrossfade;
    this.pendingOwnHandCrossfade = null;
    if (!animation) return;
    this.ownHandCrossfade = animation;
    this.animations.play({
      id: "own-hand-crossfade",
      delay,
      duration: OWN_HAND_CROSSFADE_DURATION_MS,
      updatesShadow: true,
      update: (progress) => {
        if (this.ownHandCrossfade !== animation) return;
        const eased = ownHandCrossfadeProgress(progress);
        for (const entry of animation.overlayTiles) {
          setFadedTileOpacity(entry.materials, 1 - eased);
        }
        setFadedTileOpacity(animation.tableMaterials, eased);
      },
      complete: () => this.finishOwnHandCrossfade(animation),
    });
  }

  cancelOwnHandCrossfade() {
    this.animations.cancel("own-hand-crossfade");
    const animation = this.ownHandCrossfade || this.pendingOwnHandCrossfade;
    if (animation) this.finishOwnHandCrossfade(animation);
    this.pendingOwnHandCrossfade = null;
  }

  finishOwnHandCrossfade(animation) {
    setFadedTileOpacity(animation.tableMaterials, 1);
    restoreTileMaterials(animation.tableMaterials);
    for (const entry of animation.overlayTiles) {
      restoreTileMaterials(entry.materials);
      this.ownHandLayer.remove(entry.tile);
      if (this.ownTileRecords.get(entry.tileId)?.tile === entry.tile) {
        this.ownTileRecords.delete(entry.tileId);
      }
    }
    if (this.ownHandCrossfade === animation) this.ownHandCrossfade = null;
    if (this.pendingOwnHandCrossfade === animation) {
      this.pendingOwnHandCrossfade = null;
    }
  }

  addOwnTile(
    tileId,
    index,
    drawn,
    discardable = true,
    dimmed = false,
    animateEntry = false,
  ) {
    const transform = ownHandOverlayTransform(
      index,
      this.viewport.width,
      this.viewport.height,
      { drawn },
    );
    const visualState = {
      type: tileType(tileId),
      red: isRedFive(tileId),
      tileId,
      dora: this.showGameHints && this.doraCounts.has(tileType(tileId)),
      dimmed,
    };
    const visualKey = JSON.stringify(visualState);
    const previousRecord = this.ownTileRecords.get(Number(tileId));
    const previousY = previousRecord?.tile.position.y;
    let record = previousRecord;
    const reusesExistingTile = record?.visualKey === visualKey;
    if (!record || record.visualKey !== visualKey) {
      const tile = this.createTile(visualState, { highlightable: false });
      if (previousRecord && previousRecord.tile === this.hoveredTile) this.hoveredTile = tile;
      if (record) this.ownHandLayer.remove(record.tile);
      this.ownHandLayer.add(tile);
      record = { tile, visualKey };
      this.ownTileRecords.set(Number(tileId), record);
      if (this.animateDealIn) {
        // The local hand is rendered by the orthographic overlay, so a fade
        // does not interfere with the tabletop's physical light or shadows.
        const materials = cloneTileMaterialsForFade(tile);
        setFadedTileOpacity(materials, 0);
        this.dealInTiles.push({ kind: "fade", materials });
      }
    }
    if (reusesExistingTile && visualState.dora)
      this.tileFactory.trackDoraTile();
    const { tile } = record;
    tile.userData.baseX = transform.x;
    tile.userData.baseY = transform.y;
    tile.userData.lift = transform.lift;
    const targetY = this.ownTileTargetY(tileId, tile);
    tile.position.set(transform.x, previousY ?? targetY, transform.z);
    tile.rotation.x = transform.tilt;
    tile.scale.set(transform.scaleX, transform.scaleY, transform.scaleZ);
    tile.userData.discardable = discardable;
    this.activeOwnTileIds.add(Number(tileId));
    this.pickableTiles.push(tile);
    if (animateEntry && !previousRecord) {
      tile.position.y = targetY;
      this.prepareOwnDrawEntry(tile);
    } else if (previousY != null && Math.abs(previousY - targetY) > 0.01) {
      this.ownTileMotions.push({ tile, fromY: previousY, targetY });
    } else {
      tile.position.y = targetY;
    }
  }

  pruneOwnTiles() {
    for (const [tileId, record] of this.ownTileRecords) {
      if (this.activeOwnTileIds.has(tileId)) continue;
      this.ownHandLayer.remove(record.tile);
      this.ownTileRecords.delete(tileId);
    }
  }

  ownTileTargetY(tileId, tile) {
    const selected = Number(tileId) === Number(this.ui?.selectedTileId);
    const hovered = tile === this.hoveredTile;
    return (
      tile.userData.baseY +
      (selected ? tile.userData.lift : hovered ? OWN_TILE_HOVER_LIFT : 0)
    );
  }

  queueOwnTileMotions() {
    for (const [tileId, { tile }] of this.ownTileRecords) {
      const targetY = this.ownTileTargetY(tileId, tile);
      if (Math.abs(tile.position.y - targetY) <= 0.01) continue;
      this.ownTileMotions.push({
        tile,
        fromY: tile.position.y,
        targetY,
      });
    }
  }

  startOwnTileMotion(duration = OWN_TILE_SELECTION_DURATION_MS) {
    const motions = this.ownTileMotions;
    if (!motions.length) return;
    this.animations.play({
      id: "own-tile-motion",
      duration,
      update: (progress) => {
        if (this.ownTileMotions !== motions) return;
        const eased = ownTileSelectionProgress(progress);
        for (const motion of motions) {
          motion.tile.position.y =
            motion.fromY + (motion.targetY - motion.fromY) * eased;
        }
      },
      complete: () => {
        if (this.ownTileMotions === motions) this.ownTileMotions = [];
      },
    });
  }

  cancelOwnTileMotion() {
    this.animations.cancel("own-tile-motion");
    this.ownTileMotions = [];
  }

  prepareOwnDrawEntry(tile) {
    const targetY = tile.position.y;
    tile.position.y += tile.userData.lift;
    const materials = cloneTileMaterialsForFade(tile);
    setFadedTileOpacity(materials, 0);
    this.pendingOwnDrawEntryTile = { tile, targetY, materials };
  }

  startOwnDrawEntry() {
    const animation = this.pendingOwnDrawEntryTile;
    this.pendingOwnDrawEntryTile = null;
    if (!animation) return;
    this.ownDrawAnimation = animation;
    this.animations.play({
      id: "own-draw-entry",
      duration: OWN_DRAW_ENTRY_DURATION_MS,
      updatesShadow: true,
      update: (progress) => {
        if (this.ownDrawAnimation !== animation) return;
        const eased = ownDrawEntryProgress(progress);
        animation.tile.position.y =
          animation.targetY + animation.tile.userData.lift * (1 - eased);
        setFadedTileOpacity(animation.materials, eased);
      },
      complete: () => this.finishOwnDrawEntry(animation),
    });
  }

  cancelOwnDrawEntry() {
    this.animations.cancel("own-draw-entry");
    if (this.ownDrawAnimation) this.finishOwnDrawEntry(this.ownDrawAnimation);
  }

  finishOwnDrawEntry(animation) {
    animation.tile.position.y = animation.targetY;
    restoreTileMaterials(animation.materials);
    if (this.ownDrawAnimation === animation) this.ownDrawAnimation = null;
  }

  drawRivers(state) {
    const viewerSeat = Number(this.ui?.viewerSeat) || 1;
    const pending = shouldShowPendingClaimOutline(state, this.ui)
      ? pendingClaimDiscard(state)
      : null;
    const pendingKey = pending
      ? `${pending.playerIndex}:${pending.discardIndex - 1}`
      : "";
    const riverEntries = [];
    for (let seat = 1; seat <= 4; seat += 1) {
      const position = POSITIONS[mahjongPresentationSeat(seat, viewerSeat) - 1];
      const river = asArray(state.discards?.[state.players[seat - 1]]);
      const entries = riverDisplayEntries(river);
      const riichiColumns = new Map();
      entries.forEach(({ discard, displayIndex }) => {
        if (discard.riichi === true) {
          const { column, row } = riverGridPosition(displayIndex);
          riichiColumns.set(row, column);
        }
      });
      entries.forEach(({ discard, sourceIndex, displayIndex }) => {
        const { row } = riverGridPosition(displayIndex);
        const transform = riverTransform(
          position,
          displayIndex,
          discard.riichi === true,
          {
            riichiColumn: riichiColumns.get(row) ?? -1,
          },
        );
        const dora =
          this.showGameHints && this.doraCounts.has(Number(discard.type));
        const highlight = this.matchesHighlightedType(discard.type) ? "match" : "";
        riverEntries.push({
          key: `${seat}:${sourceIndex}`,
          seat,
          position,
          transform,
          jitter: planarTileJitter(
            `${seat}:river:${sourceIndex}:${discard.type}`,
            RIVER_TILE_GAP,
            { width: TILE_SIZE.width, height: TILE_SIZE.height },
          ),
          options: {
            type: discard.type,
            red: discard.red === true,
            highlight,
            dora,
            tsumogiri: this.showGameHints && discard.tsumogiri === true,
          },
          visualKey: `${discard.type}:${discard.red === true}:${dora}:${this.showGameHints && discard.tsumogiri === true}`,
        });
      });
    }
    this.riverLayer.reconcile(riverEntries, {
      keyOf: (entry) => entry.key,
      create: (entry) => this.createRiverRecord(entry),
      update: (record, entry, lifecycle) =>
        this.updateRiverRecord(record, entry, lifecycle),
      remove: (record) => this.riverEntryMotion.remove(record),
    });
    const pendingRecord = pendingKey
      ? this.riverLayer.records.get(pendingKey)
      : null;
    this.outlinePass.selectedObjects = pendingRecord?.tile
      ? [pendingRecord.tile]
      : [];
  }

  createRiverRecord(entry) {
    const slot = new Group();
    const tile = this.createTile(entry.options);
    tile.rotation.x = -Math.PI / 2;
    slot.add(tile);
    return { node: slot, tile, visualKey: entry.visualKey };
  }

  afterRiverTileContact(key, callback) {
    const record = this.riverLayer?.records.get(key);
    return record ? this.riverEntryMotion.onContact(record, callback) : null;
  }

  updateRiverRecord(record, entry, { created }) {
    if (!created && record.visualKey !== entry.visualKey) {
      record.node.remove(record.tile);
      record.tile = this.createTile(entry.options);
      record.tile.rotation.x = -Math.PI / 2;
      record.node.add(record.tile);
      record.visualKey = entry.visualKey;
    } else if (!created && entry.options.dora) {
      // The factory counts dora on creation; retained tiles must be counted on
      // later snapshots so the shared breathing track stays alive.
      this.tileFactory.trackDoraTile();
    }
    this.highlightableTiles.add(record.tile);
    this.tileFactory.setMatchHighlight(
      record.tile,
      entry.options.highlight === "match",
    );
    record.node.position.set(
      entry.transform.x,
      entry.transform.y,
      entry.transform.z,
    );
    record.node.rotation.y = entry.transform.yaw;
    record.node.scale.setScalar(1);
    applyPlanarJitter(record.node, entry.transform.yaw, entry.jitter);
    this.riverEntryMotion.sync(record, {
      key: entry.key,
      position: entry.position,
      animate: created && this.newRiverEntryKeys.has(entry.key),
    });
  }

  drawMelds(state) {
    const viewerSeat = Number(this.ui?.viewerSeat) || 1;
    for (let seat = 1; seat <= 4; seat += 1) {
      const position = POSITIONS[mahjongPresentationSeat(seat, viewerSeat) - 1];
      const melds = asArray(state.melds?.[state.players[seat - 1]]);
      const displaySeat = mahjongPresentationSeat(seat, viewerSeat);
      const displayMelds = melds.map((meld) => ({
        ...meld,
        fromIndex: mahjongPresentationSeat(meld?.fromIndex, viewerSeat),
      }));
      const rightExtension = meldRightExtension(displayMelds, displaySeat);
      let alongOffset = 0;
      for (const meld of displayMelds) {
        const display = meldDisplayLayout(meld, displaySeat);
        display.entries.forEach((entry) => {
          const transform = meldTransform(
            position,
            alongOffset + entry.along - rightExtension,
            { absolute: true, inwardOffset: entry.inward },
          );
          const slot = new Group();
          slot.position.set(transform.x, transform.y, transform.z);
          slot.rotation.y = transform.yaw + (entry.sideways ? Math.PI / 2 : 0);
          slot.scale.setScalar(MELD_SCALE);
          const tile = this.createTile({
            type: entry.type,
            red: entry.red,
            concealed: entry.faceDown,
            highlight:
              !entry.faceDown && this.matchesHighlightedType(entry.type)
                ? "match"
                : "",
            dora:
              this.showGameHints &&
              !entry.faceDown &&
              this.doraCounts.has(Number(entry.type)),
          });
          tile.rotation.x = entry.faceDown ? Math.PI / 2 : -Math.PI / 2;
          slot.add(tile);
          this.layers.melds.add(slot);
        });
        alongOffset += display.span + MELD_GROUP_GAP;
      }
    }
  }

  cancelDrag(...args) { return this.input.cancelDrag(...args); }

  pickTile(event) {
    if (!this.pickableTiles.length) return null;
    const bounds = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(
      ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
      -((event.clientY - bounds.top) / bounds.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointer, this.overlayCamera);
    const hit = this.raycaster.intersectObjects(this.pickableTiles, true)[0];
    return hit?.object?.userData.tileRoot ?? null;
  }

  pickTableTile(event) {
    if (!this.layers || !this.camera) return null;
    const bounds = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(
      ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
      -((event.clientY - bounds.top) / bounds.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hit = this.raycaster.intersectObjects(
      [this.layers.hands, this.layers.rivers, this.layers.melds],
      true,
    )[0];
    return hit?.object?.userData.tileRoot ?? null;
  }

  pickTableConsole(event) {
    if (!this.tableConsole?.group || !this.camera) return null;
    const bounds = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(
      ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
      -((event.clientY - bounds.top) / bounds.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointer, this.camera);
    return (
      this.raycaster.intersectObject(this.tableConsole.group, true)[0] ?? null
    );
  }

  getHoveredTileId() {
    return this.hoveredTile?.userData.tileId || 0;
  }

  setHoveredTile(tile, force = false) {
    const hoveredTile = tile?.parent ? tile : null;
    const changed = this.hoveredTile !== hoveredTile;
    if (!force && !changed) return;
    this.hoveredTile = hoveredTile;
    this.cancelOwnTileMotion();
    this.queueOwnTileMotions();
    this.updateTypeHighlights(Boolean(hoveredTile));
    if (changed) this.callbacks.onHoveredTileChange?.();
    this.drawFrame();
    if (this.ownTileMotions.length) {
      this.startOwnTileMotion(OWN_TILE_HOVER_DURATION_MS);
    }
  }

  drawFrame() {
    if (
      this.contextLost ||
      this.destroyed ||
      !this.renderer ||
      !this.scene ||
      !this.camera
    )
      return;
    if (this.viewportResizeTimer === null && (this.viewportResizePending || this.resolution.pendingChange) &&
        !this.animations.hasTransientTracks()) {
      if (this.viewportResizePending) this.applyViewportResolution();
      else if (this.setRenderQuality(this.resolution.applyPending())) {
        console.debug("[mahjong] Table render quality changed", this.resolution.lastChange);
      }
    }
    this.composer.render();
    this.tileFeedbackCompositor.render(this.renderer);
  }

  drawAnimationFrame(updatesShadow, interval) {
    if (!this.renderer || this.destroyed || this.contextLost) return;
    if (updatesShadow) this.renderer.shadowMap.needsUpdate = true;
    const sizing = this.viewportResizeTimer !== null || this.viewportResizePending;
    const query = !sizing && !document.hidden && Number.isFinite(interval)
      ? this.resolution.beginFrame(interval) : null;
    try {
      this.drawFrame();
    } finally {
      this.resolution.endFrame(query);
    }
  }

  resume() {
    if (!this.ready || this.contextLost || this.destroyed) return;
    this.animations.resetFrameTiming();
    this.resolution.resetMeasurements();
    this.viewportDevicePixelRatio = window.devicePixelRatio || 1;
    if (this.viewportResizeTimer === null) this.applyViewportResolution();
    this.renderer.shadowMap.needsUpdate = true;
    this.tableConsole.restore(this.state, this.ui);
    this.resize();
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    window.clearTimeout(this.viewportResizeTimer);
    this.resolution?.resetMeasurements();
    this.cancelHandReveal();
    this.cancelOwnHandCrossfade();
    this.cancelOwnDrawEntry();
    this.cancelOwnTileMotion();
    this.cancelDrag(false);
    this.riverLayer?.clear((record) => this.riverEntryMotion.remove(record));
    this.renderer?.domElement.removeEventListener(
      "pointerdown",
      this.onPointerDown,
    );
    this.renderer?.domElement.removeEventListener(
      "pointermove",
      this.onPointerMove,
    );
    this.renderer?.domElement.removeEventListener(
      "pointerleave",
      this.onPointerLeave,
    );
    this.renderer?.domElement.removeEventListener(
      "pointerup",
      this.onPointerUp,
    );
    this.renderer?.domElement.removeEventListener(
      "pointercancel",
      this.onPointerCancel,
    );
    this.renderer?.domElement.removeEventListener(
      "dblclick",
      this.onDoubleClick,
    );
    this.renderer?.domElement.removeEventListener(
      "webglcontextlost",
      this.onContextLost,
    );
    this.renderer?.domElement.removeEventListener(
      "webglcontextrestored",
      this.onContextRestored,
    );
    this.tileFactory?.destroy();
    this.discardScores.clear();
    this.replayActions.clear();
    this.actionCallout?.destroy();
    this.animations.destroy();
    this.tableConsole?.destroy();
    this.table?.destroy();
    this.outlinePass?.dispose();
    this.tableAntialiasPass?.dispose();
    this.outputPass?.dispose();
    this.tileFeedbackCompositor?.dispose();
    this.composer?.dispose();
    this.renderer?.dispose();
    this.renderer?.domElement.remove();
  }
}

function applyPlanarJitter(slot, yaw, jitter) {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  slot.position.x += jitter.along * cos + jitter.across * sin;
  slot.position.z += -jitter.along * sin + jitter.across * cos;
  slot.rotation.y += jitter.yaw;
}

function settlePresentedTile(hinge, covered = false) {
  hinge.rotation.x = presentedTileHingeTransform(covered).restingRotationX;
}

function applyStandingTransform(tile, transform) {
  tile.position.set(transform.x, transform.y, transform.z);
  tile.rotation.y = transform.yaw;
}

function cloneTileMaterialsForFade(tile, initialOpacity = 0) {
  const records = [];
  tile.traverse((object) => {
    if (!object.isMesh || !object.material) return;
    const sourceMaterial = object.material;
    const sources = Array.isArray(sourceMaterial)
      ? sourceMaterial
      : [sourceMaterial];
    const clones = sources.map((source) => {
      const clone = source.clone();
      clone.transparent = true;
      clone.depthWrite = false;
      clone.opacity = source.opacity * initialOpacity;
      if (clone.uniforms?.feedbackFade) {
        clone.uniforms.matchOpacity = source.uniforms.matchOpacity;
        clone.uniforms.feedbackFade.value = initialOpacity;
      }
      clone.needsUpdate = true;
      return clone;
    });
    object.material = Array.isArray(sourceMaterial) ? clones : clones[0];
    records.push({
      object,
      sourceMaterial,
      cloneMaterial: object.material,
      targetOpacities: sources.map((source) => source.opacity),
      castShadow: object.castShadow,
    });
  });
  return records;
}

function setFadedTileOpacity(records, value) {
  const opacity = Math.max(0, Math.min(1, Number(value) || 0));
  for (const record of records) {
    const materials = Array.isArray(record.cloneMaterial)
      ? record.cloneMaterial
      : [record.cloneMaterial];
    materials.forEach((material, index) => {
      const targetOpacity = record.targetOpacities[index] * opacity;
      material.opacity = targetOpacity;
      if (material.uniforms?.feedbackFade) {
        material.uniforms.feedbackFade.value = opacity;
      }
    });
    // WebGL shadow maps are binary: a threshold half way through a fade makes
    // a full-strength shadow visibly pop in. Enable it on the first rendered
    // fade frame instead, while the tile is still effectively invisible.
    record.object.castShadow = record.castShadow && opacity > 0;
  }
}

function restoreTileMaterials(records) {
  for (const record of records) {
    if (record.object.material === record.cloneMaterial) {
      record.object.material = record.sourceMaterial;
    }
    record.object.castShadow = record.castShadow;
    const materials = Array.isArray(record.cloneMaterial)
      ? record.cloneMaterial
      : [record.cloneMaterial];
    for (const material of materials) material.dispose();
  }
}

function clearGroup(group) {
  while (group.children.length) group.remove(group.children[0]);
}
