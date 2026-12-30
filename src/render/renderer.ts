import { Application, ColorMatrixFilter, Container, Graphics, Sprite, Texture } from 'pixi.js'
import { Capacitor } from '@capacitor/core'
import type { Level } from '../game/levelgen/level'
import { storeyBounds, storeyOf } from '../game/stairs'
import { createEventReader } from '../app/eventLog'
import { eyesOf, type RenderView } from '../app/session'
import { flagOn } from '../app/featureFlags'
import { loadSettings, type ShaderFxMode } from '../app/settings'
import { createSteady } from '../app/steady'
import { beltY } from './anim'
import { createArt, TILE_PX, type ArtRegistry } from './art'
import { portraitCrop, portraitTexture, weaponPicture } from './portrait'
import { WORLD_LAYER_ORDER, type WorldLayerName } from './worldLayers'
import { BackbufferPipeline } from './backbuffer'
import { BulletLayer } from './bullets'
import { BLAST_LOOK } from './blast'
import { blastTint } from './bulletVisuals'
import { DistortionPool, packPrims, specsForEvents, sustainedSpecs, type UvProjector } from './distortion'
import { resolveAnimTpfs, resolvePalette, resolveThemeId, type ThemeChain } from './theme'
import { oneEasel } from './easel'
import { bringLateImages, lateImage, lettersAgain, watchPicture, type Drawer } from './lostPicture'
import { loadSpriteTextures, loadThemeChain, listThemes, type ArtProgress } from './themeLoader'
import { setActiveThemeChain } from './themeState'
import { homeZoom, worldScale } from './bigScreen'
import { Camera } from './camera'
import { DARK_ALPHA, floorTintFor, updateDarkWing, type DarkWing } from './complexLook'
import { EffectsLayer } from './effects'
import { PilotLight } from './pilotLight'
import { darknessRuns, easeTide, lowTileRuns, TIDE_COLOR } from './modifierLook'
import { GroupFxLayer } from './groupFx'
import { ActivityFxLayer } from './activityFx'
import { TellsLayer } from './tellsLayer'
import { VerbMarkerLayer } from './verbMarkerLayer'
import { createMinds } from './minds'
import { createHaptics } from './haptics'
import { nativeHapticDriver } from './hapticsDriver'
import { createPadHaptics } from './padHaptics'
import type { PadInHand } from '../input/padsInHand'
import { healthLost, HurtEdge, shareOf } from './hurtEdge'
import {
  addHitstop,
  alertWash,
  burst,
  decayTint,
  hitstopForEvent,
  shakeForEvent,
  tickHitstop,
  tintForEvent,
} from './juice'
import { createLocks } from './locks'
import { hearingIn } from './hearing'
import { createWhoWas } from './whoWas'
import { drawPickRings } from './pickRing'
import { feltBy, oursIn } from './nearness'
import { PlayerMarkerLayer } from './playerMarkerLayer'
import { ReviveRingLayer } from './reviveRingLayer'
import { createSettingsPanel, type SoundSwitch } from './settingsPanel'
import { createShots } from './shots'
import { Sound } from './sound'
import { EntityViews } from './sprites'
import { DEATH_TUMBLE, WALL_SLAM } from './displayBody'
import { WALL_HITS } from './wallHit'
import { StatusFxLayer } from './statusShaders'
import { Plates, skidBlocks } from './plates'
import { SteamLayer } from './steamPuff'
import { TetherLayer } from './tetherLines'
import { ZapLayer } from './zapArcs'
import { TilemapView } from './tilemap'
import { hudBoxes, looseBoxes } from '../ui/hudRoom'
import type { Box } from '../ui/locatorModel'
import { currentScale } from '../ui/orientation'
import type { UseSign } from '../ui/useSigns'
import { UseSignsLayer } from './useTagLayer'
import { indoorArtKey, isIndoorLevel } from './indoorSkin'

/** Cold blue used to recolour frost (shatter/shock) sparks. */
const FROST_TINT = 0x8fd0ff

export interface GameRenderer {
  app: Application
  camera: Camera
  setLevel(level: Level): void
  draw(view: RenderView, alpha: number, dt: number): void
  /** The phone has taken the picture away, or it is not all drawn again yet. */
  readonly pictureGone: boolean
  /** Hot-swap the active visual theme (presentation only — never touches the
   * sim). Resolves when the new assets are baked and applied. */
  setTheme(id: string): Promise<void>
  /** Sprite thumbnail for an art key ('warden', 'medkit', 'door', …) as a PNG data
   * URL — the inspect card's picture of the thing tapped. Extracted from the
   * live art registry (so it matches the active theme exactly), cached per key,
   * cache dropped on theme swap. Undefined when extraction isn't possible. */
  entityThumb(artKey: string): string | undefined
  /** Weapon-art thumbnail (loadout panel picture, SHOOT ring) for a weapon id, as
   * a PNG data URL from the live theme's art. Cached; undefined when extraction
   * isn't possible (headless). Without the empty room round the art. */
  weaponThumb(weaponId: string): string | undefined
  /** How many of the local player's own shots have been seen to skid off a hide, and
   * whose it was last. */
  turnedMine(): { times: number; archetype?: string }
  /** The top of a body's head as drawn (tiles), and whether a "!" or the like hangs there
   * already. Undefined for a thing that has no head. */
  overHead(id: number): { x: number; y: number; taken: boolean } | undefined
  /** Where a world tile coord is ACTUALLY drawn, in screen px — read straight
   * off the world container's live transform (post edge-clamp, post shake).
   * The e2e ground truth that DOM overlays (mission marker, locator) must
   * agree with; never derived from duplicated camera math. */
  worldToScreen(wx: number, wy: number): { x: number; y: number }
  /** Twin-stick aim reticles to draw this frame, in world TILE coordinates
   * (computed by input/aim.padAimReticles). Pass [] to clear. Presentation
   * only — the sim never sees them. */
  setReticles(reticles: readonly { x: number; y: number }[]): void
  /** The controllers that are in somebody's hands now, and hum for them (input/padsInHand.ts).
   * Pass [] when there is nothing to feel: whatever still hums stops. `over`: the run is,
   * and its last blow rings out (padHaptics.ts). */
  setPads(pads: readonly PadInHand[], over?: boolean): void
  /** The Use tags to draw this frame (ui/useSigns.ts), and the button that does Use in
   * each player's hands, for the signs at a lock. Pass [] to clear. */
  setUseSigns(signs: readonly UseSign[], keyOf?: (slot: number) => string | undefined): void
  /** The signs as they were last painted, each with the glass it covers: what an e2e
   * cannot read off a canvas. */
  signsNow(): readonly { sign: UseSign; box: Box }[]
  /** The stage changed its size, its turn or its scale. */
  resize(): void
  /** The settings panel, for the start menu's Settings entry: `open` shows the
   * panel with CONTROLLER NAVIGATION armed (a pad-only player's way in);
   * `close`/`isOpen` let the menu keep exactly one gamepad navigator live at a
   * time. The in-game gear keeps its touch-only behavior. */
  settingsUi: { open(): void; close(): void; isOpen(): boolean; sound: SoundSwitch }
  /** The thumbs have changed places, as the settings have it this moment. */
  leftHanded(): boolean
}

/** A late image of a weapon, and not of the thing by that name on the floor. */
const GUN = 'gun:'

/** Canvas clear color when no theme palette provides one. */
const DEFAULT_BACKGROUND = 0x0b0b12

/**
 * @param mount The canvas host (#app) — pixi renders here.
 * @param chromeMount Where interactive UI chrome (the settings gear/panel)
 *   mounts. On the real app this must be the UI layer (#ui): #app sits UNDER
 *   #ui in the browser's hit test, so chrome mounted on #app is unreachable by
 *   touch on phones — the touch layer's full-screen stick zones (also on #ui)
 *   swallow every tap first. Defaults to `mount` for canvas-only harnesses.
 * @param onArtProgress Files loaded of the total, for the boot line. Only the
 *   first load reports: a theme change keeps the old art up until it is ready.
 */
export const createRenderer = async (
  mount: HTMLElement,
  chromeMount: HTMLElement = mount,
  onArtProgress?: ArtProgress,
): Promise<GameRenderer> => {
  const app = new Application()
  // Fill-rate is the mid-range phone bottleneck — cap DPR at 2. A stage drawn
  // larger (ui/orientation.ts) wants that many more pixels for each of its own.
  const density = (): number => Math.min(window.devicePixelRatio || 1, 2) * currentScale()
  await app.init({
    resizeTo: mount,
    background: DEFAULT_BACKGROUND,
    resolution: density(),
    autoDensity: true,
    antialias: false,
    // Snap every renderable's FINAL screen position to a whole pixel. The world
    // container now carries the true sub-pixel camera transform (camera.apply);
    // this global snap keeps tiles/sprites crisp WITHOUT the container-origin
    // rounding that made the followed player sawtooth ±0.5px (camera jitter).
    roundPixels: true,
  })
  mount.appendChild(app.canvas)
  oneEasel(app.renderer)
  // One at a time: a change of theme, and all the art again when the phone took it away.
  let allDrawn = (): void => {}
  let atWork = new Promise<void>((done) => (allDrawn = done))
  const inTurn = (work: () => Promise<void>): Promise<void> => (atWork = atWork.then(work, work))
  const picture = watchPicture(
    app.canvas,
    app.renderer as unknown as Drawer,
    () => inTurn(() => redraw()),
    () => bringLateImages(document, (key) => (key.startsWith(GUN) ? weaponThumb(key.slice(GUN.length)) : entityThumb(key))),
  )

  // --- Theme: `?theme=` (dev, session-only) beats the persisted setting.
  // Default is the hi-res pack; its chain is [swampspace-hires, swampspace] and
  // every miss falls through to procedural art.
  const themeParam = new URLSearchParams(location.search).get('theme')
  let chain: ThemeChain = await loadThemeChain(resolveThemeId(themeParam, loadSettings().theme))
  setActiveThemeChain(chain)
  const buildArt = async (c: ThemeChain, onProgress?: ArtProgress): Promise<ArtRegistry> => {
    const p = resolvePalette(c)
    return createArt(
      app.renderer,
      await loadSpriteTextures(app.renderer, c, onProgress),
      { tiles: p.tiles, entities: p.entities },
      resolveAnimTpfs(c),
      flagOn(loadSettings().flags, 'newEnemyArt'),
    )
  }
  // Facade over the swappable registry so the tilemap/entity/effect layers keep
  // a stable reference across runtime theme changes.
  let inner: ArtRegistry = await buildArt(chain, onArtProgress)
  // The first white copy is the slow one, while the driver readies its blend: spend
  // that behind the loading screen and not on the first hit.
  inner.whites.of(Texture.WHITE)
  const art: ArtRegistry = {
    tile: (id, v, tx, ty, skin) => inner.tile(id, v, tx, ty, skin),
    tileOverlayPool: (id, skin) => inner.tileOverlayPool(id, skin),
    landingOverlay: (h) => inner.landingOverlay(h),
    tileMacro: (id) => inner.tileMacro(id),
    wallShadow: (s) => inner.wallShadow(s),
    wallCap: (id, skin) => inner.wallCap(id, skin),
    groundSeam: (s) => inner.groundSeam(s),
    entity: (a) => inner.entity(a),
    get whites() {
      return inner.whites
    },
    isCharacterSprite: (a) => inner.isCharacterSprite(a),
    characterSet: (a) => inner.characterSet(a),
    artKind: (a) => inner.artKind(a),
    walkStep: (a) => inner.walkStep(a),
    flameFrames: () => inner.flameFrames(),
    effectFrames: (k) => inner.effectFrames(k),
    bulletCore: () => inner.bulletCore(),
    bulletGlow: () => inner.bulletGlow(),
    themedBullet: () => inner.themedBullet(),
    animTpf: (s) => inner.animTpf(s),
    heldWeapon: (id) => inner.heldWeapon(id),
    itemIcon: (id) => inner.itemIcon(id),
    fistOf: (f) => inner.fistOf(f),
    bodyHull: (f) => inner.bodyHull(f),
    bodyPixels: (f) => inner.bodyPixels(f),
    fistCap: (f, b) => inner.fistCap(f, b),
  }
  // What the camera moves. A group of its own, so that it moves one thing and not every
  // tile and body on the floor, each frame, in sight or not.
  const world = new Container({ isRenderGroup: true })
  const tilemap = new TilemapView()
  const { flags } = loadSettings()
  const entities = new EntityViews(art, {
    tumble: DEATH_TUMBLE,
    slam: WALL_SLAM,
    wallHits: WALL_HITS,
    skid: flagOn(flags, 'skidStop'),
    roomClear: flagOn(flags, 'skidStop'),
    alert: flagOn(flags, 'alertSnap'),
  })
  const bullets = new BulletLayer(art)
  // Per-character status-effect shaders (lightning/fire/frost/poison/wet),
  // modulated by uniforms derived from the applying weapon + its mods. A batched
  // GPU mesh in world space — no per-entity filter — so it rides the camera
  // transform and the backbuffer composite like the bullets do.
  const statusFx = new StatusFxLayer()
  // Co-op identity: a ring at each player's feet + their name, so a crew is
  // readable mid-fight and you can find YOURSELF instantly (playerMarkers.ts).
  const playerMarkers = new PlayerMarkerLayer()
  const effects = new EffectsLayer(art)
  // Who is scared, blind, hurt or a healer, on a host and on a guest alike.
  const minds = createMinds()
  // Raid tells (sapper charge + countdown, breach shockwave, medic heal beam,
  // retreat cross): drawn over the effects sprites, inside the same layer.
  const groupFx = new GroupFxLayer()
  effects.root.addChild(groupFx.root)
  const activityFx = new ActivityFxLayer()
  effects.root.addChild(activityFx.root)
  // Fire meeting water on a body: the puff that says the fire was spent (#147).
  const steam = new SteamLayer()
  effects.root.addChild(steam.root)
  const tethers = new TetherLayer()
  effects.root.addChild(tethers.root)
  const zaps = new ZapLayer()
  effects.root.addChild(zaps.root)
  // Where a hide turns a shot away, the shot is seen to go (plates.ts).
  const plates = new Plates()
  entities.shrugs = (e) => plates.shrugs(e)
  const skids = new Graphics()
  effects.root.addChild(skids)
  let skidsDrawn = -1
  // #87 element verbs with no body look of their own: panic "!!" and a slashed
  // eye for spore blindness, over the head, above every sprite.
  const verbMarkers = new VerbMarkerLayer()
  effects.root.addChild(verbMarkers.root)
  // A settler off to report you, a raid breaking, a hound calling its pack.
  const tells = new TellsLayer()
  effects.root.addChild(tells.root)
  // Twin-stick aim reticles: a small pooled overlay INSIDE the world container
  // so the camera transform (and shake) applies for free. Fed per frame via
  // setReticles; pool grows to the largest simultaneous count and hides spares.
  const reticleLayer = new Container()
  // Lockpick affordance: a progress ring on the door being picked. What is said about
  // it hangs with the other signs. Models in pickModel.ts and locks.ts (pure, tested).
  const pickLayer = new Container()
  pickLayer.eventMode = 'none'
  const pickRingG = new Graphics()
  pickLayer.addChild(pickRingG)
  const reviveRings = new ReviveRingLayer()
  pickLayer.addChild(reviveRings.root)
  const locks = createLocks()
  // The pick layer lives INSIDE `world`: it is world-space affordance art, so
  // it rides the camera transform and (deliberately) the distortion field too.
  // Player markers sit directly ABOVE the entity layer — so no prop can hide the
  // ring that says which body is yours — and BELOW status-fx/bullets/effects, so
  // every threat and every impact still paints over the top of them.
  //
  // SINKING THIS LAYER BELOW `entities` LOOKS RIGHT AND IS NOT. The entity layer
  // is y-sorted, so anything standing one tile south of a player — a desk, a
  // crate, an enemy — spans `foot-16 … foot+32` in world px and swallows a
  // player's ring whole. A downed teammate behind furniture would show no red
  // ring and no X at all: the revive cue, gone. Markers are kept from covering
  // the character by being TINY, which is tuning, not by being buried, which
  // is a regression.
  // Mounted BY the pinned order (worldLayers.ts) rather than alongside it, so
  // the test that guards the order guards what actually paints.
  //
  // Indoor complex lights-out: `dark` is a dimming rect over the blacked-out
  // wing, above the actors (they vanish into the dark) but under the
  // affordance layers.
  const darkLayer = new Graphics()
  darkLayer.eventMode = 'none'
  let darkWing: DarkWing | null = null
  // Floor modifiers: brownout darkness (a lamp round each player) shares the
  // `dark` slot with the wing blackout; the bog tide's water sits just over the
  // floor, under every actor, so bodies stand IN it.
  const brownoutLayer = new Graphics()
  brownoutLayer.eventMode = 'none'
  const darkRoot = new Container()
  darkRoot.addChild(darkLayer, brownoutLayer)
  const tideLayer = new Graphics()
  tideLayer.eventMode = 'none'
  tideLayer.alpha = 0
  const worldLayers: Record<WorldLayerName, Container> = {
    tilemap: tilemap.root,
    tide: tideLayer,
    entities: entities.root,
    playerMarkers: playerMarkers.root,
    statusFx: statusFx.root,
    bullets: bullets.root,
    effects: effects.root,
    dark: darkRoot,
    reticle: reticleLayer,
    pick: pickLayer,
  }
  world.addChild(...WORLD_LAYER_ORDER.map((name) => worldLayers[name]))
  const pilot = new PilotLight(world)

  // --- Backbuffer weapon-FX pipeline (backbuffer.ts). The world lives inside
  // `sceneRoot`; the pipeline either composites it through the distortion
  // shader (scene -> RT -> one full-screen pass, prev frame retained for
  // feedback) or, in 'off'/failure modes, mounts it straight on the stage.
  // `sceneBg` matters only when piped: the RT clears transparent, so the
  // theme's canvas colour must ride along inside the scene pass.
  // `?fx=` (dev, session-only) overrides the persisted Shader FX setting;
  // `?fxscale=` tunes the composite's render scale (phone GPU headroom).
  const sceneRoot = new Container()
  const sceneBg = new Sprite(Texture.WHITE)
  sceneBg.tint = DEFAULT_BACKGROUND
  sceneBg.eventMode = 'none'
  sceneRoot.addChild(sceneBg, world)
  const urlFx = ((): ShaderFxMode | undefined => {
    const raw = new URLSearchParams(location.search).get('fx')
    return raw === 'full' || raw === 'reduced' || raw === 'off' ? raw : undefined
  })()
  const fxScale = ((): number | undefined => {
    const raw = Number(new URLSearchParams(location.search).get('fxscale'))
    return Number.isFinite(raw) && raw > 0 ? raw : undefined
  })()
  const pipeline = new BackbufferPipeline(app.renderer, sceneRoot, {
    mode: urlFx ?? loadSettings().shaderFx,
    scale: fxScale,
  })
  const distortion = new DistortionPool()
  const useTags = new UseSignsLayer()
  let useSigns: readonly UseSign[] = []
  let keyOf: (slot: number) => string | undefined = () => undefined
  const hudNow = (): Box[] => [...hudBoxes(chromeMount), ...looseBoxes(chromeMount)]
  app.stage.addChild(pipeline.view, useTags.root)
  // Read-only pipeline introspection for e2e/perf harnesses: proves the
  // composite path is genuinely live (vs silently fallen back) in a real
  // browser. Tiny, side-effect-free, and present in every build like __world.
  ;(window as unknown as { __fx?: unknown }).__fx = {
    get mode() {
      return pipeline.getMode()
    },
    get active() {
      return pipeline.active
    },
    get failed() {
      return pipeline.failed
    },
  }

  let reticleList: readonly { x: number; y: number }[] = []
  const makeReticle = (): Graphics => {
    const g = new Graphics()
      .circle(0, 0, TILE_PX * 0.24)
      .stroke({ color: 0xffffff, width: 2, alpha: 0.85 })
      .circle(0, 0, TILE_PX * 0.05)
      .fill({ color: 0xffffff, alpha: 0.9 })
    g.eventMode = 'none'
    reticleLayer.addChild(g)
    return g
  }
  const drawReticles = (): void => {
    while (reticleLayer.children.length < reticleList.length) makeReticle()
    reticleLayer.children.forEach((g, i) => {
      const r = reticleList[i]
      g.visible = r !== undefined
      if (r) g.position.set(r.x * TILE_PX, beltY(r.y) * TILE_PX)
    })
  }

  let currentLevel: Level | undefined
  let themeFloorTint = 0xffffff
  const applyThemePalette = (c: ThemeChain): void => {
    const p = resolvePalette(c)
    app.renderer.background.color = p.background ?? DEFAULT_BACKGROUND
    sceneBg.tint = p.background ?? DEFAULT_BACKGROUND
    // The fractal pass stays palette-coherent: its tint ramp derives from the
    // active theme's background + accent, not hardcoded hues.
    pipeline.setPalette(p.background ?? DEFAULT_BACKGROUND, p.uiAccent ?? 0xffe066)
    themeFloorTint = p.floorTint ?? 0xffffff
    tilemap.root.tint = floorTintFor(currentLevel, themeFloorTint)
    if (p.uiAccent !== undefined)
      document.documentElement.style.setProperty('--theme-accent', `#${p.uiAccent.toString(16).padStart(6, '0')}`)
    else document.documentElement.style.removeProperty('--theme-accent')
  }
  applyThemePalette(chain)

  const camera = new Camera()
  const sound = new Sound()
  const shots = createShots()

  // --- Screen-space post overlays (drawn on the stage, above the shaken world).
  // Cheap full-screen tints: the station's red alarm + warm/cold element wash,
  // and your own blood at the edges (hurtEdge.ts). A single ColorMatrixFilter adds
  // a bloom-ish grade only on 'high'.
  const overlay = (blend: 'normal' | 'add', tint: number): Sprite => {
    const s = new Sprite(Texture.WHITE)
    s.tint = tint
    s.alpha = 0
    s.blendMode = blend
    s.eventMode = 'none'
    app.stage.addChild(s)
    return s
  }
  const alertOverlay = overlay('normal', 0xd11a1a)
  const hurtEdge = new HurtEdge(app.stage)
  const warmOverlay = overlay('add', 0xff7a1a)
  const coldOverlay = overlay('add', 0x3aa0ff)
  // Storey change: a short fade up from black as the view flips storeys.
  const storeyFadeOverlay = overlay('normal', 0x000000)
  const STOREY_FADE_S = 0.15
  let storeyFade = 0
  /** The storey slot the view shows (-1 = not yet known). */
  let viewSlot = -1
  const grade = new ColorMatrixFilter()

  // Inspect-card thumbnails: art key → data URL, extracted lazily from the live
  // registry. Theme-keyed implicitly — the cache empties on every theme swap.
  const thumbs = new Map<string, string | undefined>()
  const cropped = (canvas: HTMLCanvasElement, bust: boolean): HTMLCanvasElement => {
    const pixels = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height)
    const crop = pixels && portraitCrop(pixels.data, canvas.width, canvas.height, bust)
    if (!crop) return canvas
    const out = document.createElement('canvas')
    out.width = crop.w
    out.height = crop.h
    out.getContext('2d')!.drawImage(canvas, -crop.x, -crop.y)
    return out
  }
  /** A card shows a thing as this floor draws it: a hatch on the station decks,
   * a wooden door outside. */
  let indoor = false
  const entityThumb = (plainKey: string): string | undefined => {
    const artKey = indoorArtKey(plainKey, indoor)
    if (thumbs.has(artKey)) return thumbs.get(artKey)
    if (picture.gone) return lateImage(artKey)
    let url: string | undefined
    try {
      const canvas = app.renderer.extract.canvas(portraitTexture(inner, artKey)) as HTMLCanvasElement
      url = typeof canvas.toDataURL === 'function' ? cropped(canvas, inner.isCharacterSprite(artKey)).toDataURL() : undefined
    } catch {
      url = undefined // headless/degraded contexts: the card falls back to a glyph
    }
    thumbs.set(artKey, url)
    return url
  }
  // Loadout-panel weapon pictures: weapon id → data URL, extracted from the
  // pack's art (weaponPicture). Same cache discipline as thumbs; a weapon no pack
  // draws gets the panel's glyph.
  const weaponThumbs = new Map<string, string | undefined>()
  const weaponThumb = (weaponId: string): string | undefined => {
    if (weaponThumbs.has(weaponId)) return weaponThumbs.get(weaponId)
    let url: string | undefined
    const tex = weaponPicture(inner, weaponId)
    if (tex && picture.gone) return lateImage(GUN + weaponId)
    try {
      if (!tex) throw new Error('no art')
      const canvas = app.renderer.extract.canvas(tex) as HTMLCanvasElement
      url = typeof canvas.toDataURL === 'function' ? cropped(canvas, false).toDataURL() : undefined
    } catch {
      url = undefined // headless/degraded contexts: the panel falls back to a glyph
    }
    weaponThumbs.set(weaponId, url)
    return url
  }
  const setTheme = (id: string): Promise<void> =>
    inTurn(async () => {
      chain = await loadThemeChain(id)
      setActiveThemeChain(chain)
      await redraw()
      applyThemePalette(chain)
      thumbs.clear() // thumbnails must re-extract from the swapped registry
      weaponThumbs.clear() // weapon pictures too
    })
  const redraw = async (): Promise<void> => {
    const { whites } = inner
    inner = await buildArt(chain)
    // Rebake the static tile layer and drop pooled entity sprites so every
    // layer re-pulls textures from the swapped registry on the next frame.
    if (currentLevel) tilemap.build(currentLevel, art)
    entities.refresh()
    whites.clear()
    bullets.refresh()
    playerMarkers.refresh()
    verbMarkers.refresh()
    for (const root of [app.stage, sceneRoot]) lettersAgain(root)
  }

  const native = Capacitor.isNativePlatform()
  // The panel reports live changes through the callback; hold the latest here so
  // haptics + the effects-quality gate pick them up without a reload. A theme
  // change from the panel hot-swaps the renderer's assets.
  const themeList = await listThemes()
  const settingsPanel = createSettingsPanel(
    chromeMount,
    native,
    (s) => {
      const prevTheme = settings.theme
      const prevArt = flagOn(settings.flags, 'newEnemyArt')
      settings = s
      sound.mute(s.muted === true)
      entities.setSkid(flagOn(s.flags, 'skidStop'))
      entities.setAlert(flagOn(s.flags, 'alertSnap'))
      entities.setRoomClear(flagOn(s.flags, 'skidStop'))
      if (s.theme !== prevTheme) void setTheme(s.theme)
      // Creature-art switch: same full asset re-bake as a theme swap, because
      // which archetypes count as character sprites changes with it. Reuses
      // setTheme rather than a parallel path so there is one rebuild to keep
      // correct. Live, no reload.
      else if (flagOn(s.flags, 'newEnemyArt') !== prevArt) void setTheme(chain[0].id)
      // A `?fx=` URL override pins the mode for the session; otherwise the
      // panel's Shader FX choice applies live (and persists via settings.ts).
      pipeline.setMode(shaderFx())
    },
    themeList,
    undefined,
    undefined,
    () => {
      if (!padHaptics.tryOut(navigator.getGamepads?.() ?? [])) haptics.tryOut()
    },
  )
  let settings = settingsPanel.settings()
  sound.mute(settings.muted === true)
  const steadily = createSteady()
  /** The ripples are the picture moving: a steady one is drawn as it is. */
  const shaderFx = (): ShaderFxMode => urlFx ?? (camera.steady ? 'off' : settings.shaderFx)
  const haptics = createHaptics(nativeHapticDriver(), () => settings)
  const padHaptics = createPadHaptics(() => settings)
  const whoWas = createWhoWas()

  const viewRect = { x: 0, y: 0, w: 0, h: 0 }
  let levelW = 0
  let levelH = 0
  let lastEventTick = -1
  const readEvents = createEventReader()
  // Juice state carried across frames.
  let hitstop = 0
  let warm = 0
  let cold = 0
  let elapsed = 0
  let graded = false

  const resize = (): void => {
    const larger = currentScale()
    app.renderer.resolution = density()
    camera.setUnit(worldScale(larger), homeZoom(larger))
    pipeline.setDensity(larger)
    app.resize()
  }
  // One pixel of the canvas on one of the glass, whatever the scale rounds to, or
  // the far edge of the picture goes soft.
  app.renderer.on('resize', () => {
    if (currentScale() === 1) return
    app.canvas.style.width = `${app.canvas.width / app.renderer.resolution}px`
    app.canvas.style.height = `${app.canvas.height / app.renderer.resolution}px`
  })
  resize()
  allDrawn()

  return {
    app,
    get pictureGone() {
      return picture.gone
    },
    camera,
    resize,
    setTheme,
    entityThumb,
    weaponThumb,
    turnedMine: () => plates.mine,
    overHead(id) {
      const head = entities.headOf(id)
      return head && { ...head, taken: verbMarkers.marked.has(id) }
    },
    settingsUi: {
      open: () => settingsPanel.openForPad(),
      close: () => settingsPanel.close(),
      isOpen: () => settingsPanel.isOpen(),
      sound: settingsPanel.sound,
    },
    leftHanded: () => settings.leftHanded === true,
    worldToScreen(wx: number, wy: number): { x: number; y: number } {
      // The live container transform — the rendered truth, no re-derived math.
      const p = world.toGlobal({ x: wx * TILE_PX, y: wy * TILE_PX })
      return { x: p.x, y: p.y }
    },
    setReticles(reticles): void {
      reticleList = reticles
    },
    setPads: padHaptics.hold,
    setUseSigns(signs, keys = () => undefined): void {
      useSigns = signs
      keyOf = keys
    },
    signsNow: () => useTags.shown,
    setLevel(level: Level): void {
      currentLevel = level
      entities.setLevel(level)
      distortion.clear() // its waves are in the old level's places, by the old run's clock
      tilemap.build(level, art)
      indoor = isIndoorLevel(level)
      entities.setIndoor(indoor)
      tilemap.root.tint = floorTintFor(level, themeFloorTint)
      darkWing = null
      tideLayer.clear()
      for (const r of lowTileRuns(level)) tideLayer.rect(r.x * TILE_PX, r.y * TILE_PX, r.w * TILE_PX, TILE_PX)
      tideLayer.fill({ color: TIDE_COLOR })
      tideLayer.alpha = 0
      levelW = level.w
      levelH = level.h
      camera.snapTo(level.spawn.x, level.spawn.y)
      viewSlot = -1
    },
    draw(drawn: RenderView, alpha: number, dt: number): void {
      // Every event since the last frame, for all the readers below: a slow
      // frame runs several ticks, and `drawn.events` holds only the last one's.
      const view: RenderView = { ...drawn, events: readEvents(drawn) }
      elapsed += dt
      pilot.update()
      // ---- Storeys: show only the viewer's storey (stairs spec §3.5). The
      // viewer is the local player; the storey is a function of x alone.
      const multi = !!currentLevel?.storeys
      const eyes = eyesOf(view)
      const slot = multi ? storeyOf(eyes?.pos.x ?? camera.x) : 0
      if (slot !== viewSlot) {
        // A climb is an 80-tile teleport: cut the camera, don't pan it.
        if (viewSlot !== -1 && eyes) {
          camera.snapTo(eyes.pos.x, eyes.pos.y)
          storeyFade = 1
        }
        viewSlot = slot
      }
      const onStorey = (x: number): boolean => !multi || storeyOf(x) === slot
      const shown = multi ? view.entities.filter((e) => onStorey(e.pos.x)) : view.entities
      const bounds = currentLevel ? storeyBounds(currentLevel, eyes?.pos.x ?? camera.x) : undefined
      if (camera.steady !== steadily(settings)) {
        camera.steady = !camera.steady
        entities.setSteady(camera.steady)
        pipeline.setMode(shaderFx())
      }
      const fx = settings.effectsQuality
      const juicing = fx !== 'off'
      /** This frame shows a hit heavy enough to stop on. */
      let contact = false
      /** Health that blows have cost the local player since the last frame. */
      let lost = 0
      // Event-driven juice: sparks/gibs, camera shake, hitstop, element tint, and
      // haptics. Draw runs every frame; new events come only with a new tick.
      const spokenOf = whoWas(view)
      if (view.tick !== lastEventTick) {
        const ticks = view.tick - lastEventTick
        lastEventTick = view.tick
        const shakes: number[] = []
        const stops: number[] = []
        const told = { ...view, entities: spokenOf }
        const felt = feltBy(told, viewRect, onStorey)
        for (const ev of view.events) {
          // Another storey's sparks and shakes are not ours to see.
          if (multi && 'x' in ev && typeof ev.x === 'number' && !onStorey(ev.x)) continue
          const isSelf =
            view.self != null &&
            (('targetId' in ev && ev.targetId === view.self.id) ||
              ('entityId' in ev && ev.entityId === view.self.id))
          // Spark/gib layer + element-flavoured recolour.
          if (ev.type === 'hit') {
            const body = view.entities.find((e) => e.id === ev.targetId)
            if (!plates.struck(body, ev, view.tick, view.self)) effects.spawn('hit', ev.x, ev.y, view.tick)
          } else if (ev.type === 'death') {
            // Ice does not bleed.
            if (!view.events.some((e) => e.type === 'shatter' && e.entityId === ev.entityId)) effects.spawn('blood', ev.x, ev.y, view.tick)
          } else if (ev.type === 'explosion') {
            if (BLAST_LOOK === 'burst') entities.blasts.spawn(ev.x, ev.y, ev.radius, view.tick, blastTint(ev.element))
            else effects.spawn('explosion', ev.x, ev.y, view.tick, blastTint(ev.element))
          } else if (ev.type === 'shatter') {
            effects.spawn('hit', ev.x, ev.y, view.tick, FROST_TINT)
          } else if (ev.type === 'shock') {
            effects.spawn('hit', ev.x, ev.y, view.tick, FROST_TINT)
          } else if (ev.type === 'ventSwarm') {
            // The grate bursts: a spore-green spray where the swarm crawls out.
            effects.spawn('explosion', ev.x, ev.y, view.tick, 0x7fd65a)
          } else if (ev.type === 'ambush') {
            effects.spawn('hit', ev.x, ev.y, view.tick, 0xd17f7f)
          } else if (ev.type === 'heal') {
            // The Bog Mender's patch lands: a green sparkle on the healed body.
            const to = view.entities.find((e) => e.id === ev.entityId)
            if (to) effects.spawn('pickup', to.pos.x, to.pos.y, view.tick, 0x6dff8a)
          } else if (ev.type === 'sapperCharge') {
            effects.spawn('hit', ev.x, ev.y, view.tick, 0xffb02e)
          } else if (ev.type === 'pickup' || ev.type === 'modPickup') {
            const by = view.entities.find((e) => e.id === ev.byId)
            if (by) effects.spawn('pickup', by.pos.x, by.pos.y, view.tick)
          }
          if (juicing) {
            const near = felt(ev)
            shakes.push(near * shakeForEvent(ev, isSelf))
            stops.push(near * hitstopForEvent(ev, isSelf))
            const t = tintForEvent(ev)
            // Only blasts are warm, and the light of ten is not ten times the light.
            warm = Math.max(warm, near * t.warm)
            cold = Math.min(1, cold + near * t.cold)
            if (isSelf) lost += healthLost(ev)
          }
        }
        camera.shake(burst(shakes, ticks))
        const stop = burst(stops, ticks)
        contact = Math.floor(stop) > 0
        hitstop = camera.steady ? 0 : addHitstop(hitstop, stop)
        // Whoever has the world knows which wing is dark. A guest has only heard it said;
        // and `until` is the host's tick, for a guest's own count runs on across runs.
        darkWing = 'blackout' in view ? updateDarkWing(null, view.blackout ? [view.blackout] : [], view.tick) : updateDarkWing(darkWing, view.events, view.simTick ?? view.tick)
        darkLayer.clear()
        if (darkWing) {
          const r = darkWing.rect
          darkLayer.rect(r.x * TILE_PX, r.y * TILE_PX, r.w * TILE_PX, r.h * TILE_PX).fill({ color: 0x02040a, alpha: DARK_ALPHA })
        }
        const hear = hearingIn(told, viewRect, onStorey)
        sound.handle(view.events, hear)
        sound.shots(shots(view), hear, oursIn(told))
        padHaptics.handle(told, (a, b) => multi && storeyOf(a) !== storeyOf(b))
        // One hit, one hum: whoever has it in their hands needs no second from the phone.
        if (!padHaptics.holds(view.self?.playerCtl?.playerId)) haptics.handle(view.events, view.self, felt)
        // Distortion primitives (backbuffer pipeline): expire, then spawn from
        // this tick's events and refresh the sustained (fire-cell / deep-stack
        // round) prims. Pool-capped; pure functions of the tick + world state.
        // The clock went back: these ripples are of a time that has not come yet.
        if (ticks < 0) distortion.clear()
        distortion.update(view.tick)
        for (const spec of specsForEvents(view.events, view.tick)) distortion.spawn(spec, view.tick)
        for (const spec of sustainedSpecs(view.entities)) distortion.spawn(spec, view.tick)
      }

      // Hitstop: hold the actors still for a few frames on a weighty impact for a
      // sense of weight; the shake keeps jittering (dt=0 freezes its decay). The
      // frame that shows the impact is drawn first, and it is the one held: a
      // flash lasts three ticks, and a blast's hold can outlast it.
      const frozen = hitstop > 0 && !contact
      minds.update(view) // before the freeze can skip a frame's events
      if (frozen) {
        hitstop = tickHitstop(hitstop)
        entities.blasts.hold(view.tick)
      }
      camera.update(frozen ? 0 : dt)
      // Before the bodies: only those are drawn that this picture shows.
      if (bounds) camera.apply(world, app.screen.width, app.screen.height, bounds.w, bounds.h, bounds.x0, bounds.y0)
      else camera.apply(world, app.screen.width, app.screen.height, levelW, levelH)
      camera.viewRect(app.screen.width, app.screen.height, viewRect)
      if (!frozen) {
        entities.setSight({ view: viewRect, brownout: view.modifier?.kind === 'brownout' })
        entities.update(shown, alpha, view.tick, view.floor, view.eventLog ?? [{ tick: view.tick, events: view.events }])
        playerMarkers.update(shown, view.self?.id, alpha, view.tick, view.sofa)
        verbMarkers.update(shown, alpha, view.tick, minds, entities.startled(), eyes?.pos)
        statusFx.update(shown, alpha, view.tick)
        bullets.update(shown, alpha, view.tick, view.entities)
        effects.update(view.tick, alpha)
        const out = plates.frame(view.entities, view.tick)
        if (skidsDrawn !== view.tick) {
          skidsDrawn = view.tick
          skids.clear()
          for (const k of out) for (const b of skidBlocks(k, view.tick - k.tick, camera.steady)) skids.rect(b.x, b.y, b.w, b.h).fill({ color: b.color, alpha: b.alpha })
        }
        const log = view.eventLog ?? [{ tick: view.tick, events: view.events }]
        steam.update(log, view.entities, view.tick, onStorey)
        zaps.update(log, view.entities, view.tick, onStorey, camera.steady)
        tethers.update(view, shown, alpha, camera.steady)
      }
      // Outside the hitstop freeze: the tracker must see every tick's events.
      groupFx.update(view, elapsed, minds, camera.steady)
      tells.update(view, alpha)
      activityFx.update(shown, view.tick)
      drawReticles()
      const lock = locks.update(view, keyOf)
      drawPickRings(pickRingG, lock.rings)
      if (reviveRings.update(view, alpha, onStorey)) sound.revived()
      // After the camera, whose edges they keep to.
      useTags.update([...lock.signs, ...useSigns], world, app.screen, hudNow)
      tilemap.cull(viewRect.x, viewRect.y, viewRect.w, viewRect.h, slot)
      tideLayer.alpha = easeTide(tideLayer.alpha, !!view.modifier?.flooded, dt)
      tideLayer.visible = tideLayer.alpha > 0 && slot === 0
      brownoutLayer.clear()
      if (view.modifier?.kind === 'brownout') {
        const lamps = shown.filter((e) => e.playerCtl && !e.dead).map((e) => e.pos)
        const tiles = { x: viewRect.x / TILE_PX, y: viewRect.y / TILE_PX, w: viewRect.w / TILE_PX, h: viewRect.h / TILE_PX }
        for (const r of darknessRuns(tiles, lamps)) {
          brownoutLayer.rect(r.x * TILE_PX, r.y * TILE_PX, r.w * TILE_PX, TILE_PX).fill({ color: 0x02040a, alpha: r.alpha })
        }
      }

      // --- Backbuffer composite: pack the live distortion prims into the
      // shader's uniform arrays (screen-uv space via the REAL world transform —
      // no duplicated camera math) and run the scene->composite passes. When
      // the pipeline is off/failed this whole block reduces to a cheap no-op.
      if (pipeline.active) {
        const sw2 = app.screen.width
        const sh2 = app.screen.height
        sceneBg.setSize(sw2, sh2)
        // Screen px per world tile, read off the live transform (shake included).
        const o0 = world.toGlobal({ x: 0, y: 0 })
        const o1 = world.toGlobal({ x: TILE_PX, y: 0 })
        const pxPerTile = Math.hypot(o1.x - o0.x, o1.y - o0.y)
        const proj: UvProjector = {
          toUv: (x, y) => {
            const p = world.toGlobal({ x: x * TILE_PX, y: y * TILE_PX })
            return { x: p.x / sw2, y: p.y / sh2 }
          },
          radiusToUv: (r) => (r * pxPerTile) / sh2,
        }
        // Exit-portal idle flourish: anchored on the level's exit tile.
        const out = currentLevel?.exit
        if (out && onStorey(out.x)) {
          const e = proj.toUv(out.x + 0.5, out.y + 0.5)
          pipeline.setPortal(e.x, e.y, proj.radiusToUv(1.4))
        } else {
          pipeline.clearPortal()
        }
        const count = packPrims(distortion, view.tick + alpha, proj, pipeline.primA, pipeline.primB)
        pipeline.render(view.tick + alpha, count)
      } else {
        pipeline.render(view.tick + alpha, 0) // keeps the direct path mounted
        sceneBg.setSize(app.screen.width, app.screen.height)
      }

      // --- Screen post: your own blood, the alarm, element wash + grade.
      warm = juicing ? decayTint(warm, dt) : 0
      cold = juicing ? decayTint(cold, dt) : 0
      // Sustained low-health pulse — gated OFF while the local player is downed/
      // dead or the run is over, so a 0-hp body never sticks the screen red under
      // the (missing) restart overlay. The red of the killing blow still lands,
      // then lets go. See juice.lowHealthVignette.
      const self = view.self
      const vitals =
        self?.health && self.health.max > 0
          ? {
              hpFrac: Math.max(0, self.health.hp) / self.health.max,
              downed: self.playerCtl?.downed != null,
              dead: !!self.dead,
            }
          : null
      // STATION ALERT is the whole room's, faint and slow, under your own red.
      // Suppressed at game-over with the rest of the juice, so a lost run isn't
      // left pulsing under the restart overlay.
      const alarm = juicing && !view.gameOver ? alertWash(!!view.alert, elapsed) : 0
      const sw = app.screen.width
      const sh = app.screen.height
      if (juicing) hurtEdge.update(shareOf(lost, self?.health?.hp ?? 0), vitals, view.gameOver, dt, sw, sh)
      else hurtEdge.clear()
      storeyFade = Math.max(0, storeyFade - dt / STOREY_FADE_S)
      for (const [ov, a] of [
        [storeyFadeOverlay, storeyFade],
        [alertOverlay, alarm],
        [warmOverlay, warm * 0.35],
        [coldOverlay, cold * 0.3],
      ] as const) {
        ov.alpha = a
        if (a > 0) ov.setSize(sw, sh)
      }
      // Warm bloom / cold desaturation grade only on 'high' (a real GPU filter).
      const wantGrade = fx === 'high' && (warm > 0 || cold > 0 || pilot.lit)
      if (wantGrade) {
        grade.reset()
        if (warm > 0) {
          grade.brightness(1 + warm * 0.2, true)
          grade.saturate(warm * 0.4, true)
        }
        if (cold > 0) grade.saturate(-cold * 0.5, true)
      }
      if (wantGrade !== graded) {
        graded = wantGrade
        world.filters = wantGrade ? [grade] : []
      }
    },
  }
}
