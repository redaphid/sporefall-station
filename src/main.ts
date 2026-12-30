import { HostSession, type CoopSource } from './app/hostSession'
import { cameraRect } from './game/stairs'
import { createMailFirst } from './app/mailFirst'
import { createEventLog } from './app/eventLog'
import { failedStarts } from './app/failedStarts'
import { createInspect, installInspect, type Inspect } from './app/inspect'
import { lostRunMenu } from './app/lostRunMenu'
import { controllerLine, watchControllers, type CardLine } from './app/controllerOff'
import { playedByHand, watchSight } from './app/outOfSight'
import { openKeptPlace, type KeptPlace, placeTaken } from './app/keptPlace'
import { keepLog, openLog, readLog, wayBackLine, type CaptainsLog, type LogDeps, type LogEntry } from './app/captainsLog'
import { NetClientSession } from './app/netClient'
import { NetHostSession } from './app/netHost'
import type { RenderView, Session } from './app/session'
import { createSeat } from './app/seat'
import { standInFor } from './app/sofa'
import { pickNewSeed } from './app/newSeed'
import { CORNER_REACH, markUiChrome, widenTap } from './ui/chrome'
import { hostFailureMessage } from './app/hostError'
import { joinFailureMessage } from './app/joinError'
import { probeWebBluetooth } from './app/joinTransport'
import { joinWithCodeInstead, openJoinTransport } from './app/openJoinTransport'
import { invitationTo, invitationWords, isOwnDoor, keepDoor, readInvitation, withoutInvitation } from './app/invitation'
import { newRoomCode, onlineRoom, type RoomCode } from './app/roomCode'
import { hostIsAway, hostOnline, noHostAnyMore, watchForHost } from './app/onlineSession'
import { LINK_COPY } from './app/linkHealth'
import { installLinkChip } from './ui/linkChip'
import { answerInvitation, pickOnline } from './ui/onlineMenu'
import { passOn } from './ui/passOn'
import { CALM_FPS, createRest } from './app/atRest'
import { whyNot, whyOver } from './app/whyOver'
import { APP_VERSION, SITE_ORIGIN } from './app/version'
import { workerOrigin } from './app/workerOrigin'
import { createDebugApi } from './game/debug'
import type { DebugLink } from './debug/channel'
import type { WorldHistory } from './debug/verbs'
// Type-only: the implementations are dynamically imported, so neither the
// replay nor the upload code reaches the initial boot chunk.
import type { StateReplay } from './app/stateReplay'
import type { ShareResult } from './app/stateShare'
import { hasFixture, loadFixtureJson } from './game/fixtures'
import { applyScenario, isKnownScenario, SCENARIO_NAMES } from './game/scenarios'
import {
  DEEP_LINK_FRESHEN_MS,
  DEEP_LINK_RELOAD_GRACE_MS,
  opensOnDraft,
  ownRun,
  persistsRun,
  readDeepLink,
  resumesSave,
  unknownScenarioMessage,
  unknownPlayMessage,
  unknownWorldMessage,
  wantsFreshBuild,
} from './app/deepLink'
import { SCENES } from './scenes/registry'
import { makeBot } from './scenes/bot'
import { findPlayable, PLAYABLES } from './playable/registry'
import { buildPlayWorld } from './playable/start'
import { deserializeWorld, serializeWorld, type WorldJson } from './game/serialize'
import type { World } from './game/world'
import { stayer } from './app/askToStay'
import { backLine, keptRunWords, markMidRun, runToGoBackTo, takeMidRun } from './app/backToRun'
import { comeBackAnew, forgetRoom, markRoom, takeRoom } from './app/backToRoom'
import { keepName, ownName } from './app/ownName'
import type { Naming } from './ui/nameTag'
import type { Film } from './app/lastSeconds'
import { createReels } from './app/reels'
import { createTape } from './app/tape'
import { createPersister, type KeptRun, type Persister } from './app/persistence'
import { shelf } from './app/shelf'
import { loadSettings } from './app/settings'
import { createModSwapQueue, createSwapQueues, withCoopSwaps, withModSwaps, type SwapQueues } from './input/modSwapQueue'
import { answerPress, listenForPresses } from './ui/heard'
import { createPauseOverlay, menuShows } from './ui/pauseOverlay'
import { createPlates } from './ui/plates'
import { createQuitToMenu } from './app/quitToMenu'
import { fullAgain } from './app/fullAgain'
import { goesForGood, goesOwnWay, goOwnWay } from './app/ownWay'
import { holdBack, type BackKey } from './app/backKey'
import {
  canRequestFullscreen,
  enterFullscreen,
  fullscreenSupported,
  isFullscreen,
  borrowKeys,
} from './ui/fullscreenModel'
import { emptyInput, SIM_DT, type InputCmd } from './game/types'
import { padAimReticles, pointerAim, type Aim, type ReticleAnchor } from './input/aim'
import { anyPadActive, createGamepadCoop } from './input/gamepadCoop'
import { createInHand } from './input/padsInHand'
import { withSharedPads } from './input/sharedPads'
import { withMenu } from './input/spentPresses'
import {
  anyPadProducing,
  detectTouchCaps,
  initialVisibility,
  stepVisibility,
  sticksVisible,
} from './input/stickVisibility'
import { createControllersOverlay } from './input/controllersOverlay'
import { createKeyboard } from './input/keyboard'
import { createMouse, type Mouse } from './input/mouse'
import { createAimRing } from './ui/aimRing'
import { createScriptedInput, scriptTicks, SCRIPTS } from './input/scripted'
import { createTouch, mergeInputs, type TouchInput } from './input/touch'
import { buttonsOf, dealButton, heldWith, padUseKey, takeButton, useKey } from './input/useKey'
import type { InputSource } from './input/input'
import { Capacitor } from '@capacitor/core'
import { notifyOtaReady } from './app/ota'
import { FLOOR_TRANSITION_FRAMES, momentOf } from './app/updatePolicy'
import { runRefresh } from './app/refresh'
import { phoneIsFull } from './app/fullPhone'
import { startUpdates, type Updates } from './app/updates'
import { BleClientTransport, BleHostTransport } from './net/transport/bleTransport'
import { BroadcastChannelTransport } from './net/transport/broadcastChannelTransport'
import { WebBluetoothClientTransport } from './net/transport/webBluetoothTransport'
import { onlineTransport, RtcTransport } from './net/transport/rtcTransport'
import { newCaller } from './net/transport/wsWire'
import { betaSlugFromBase, namespaceRoom } from './app/betaSlug'
import type { Transport } from './net/types'
import { beltY } from './render/anim'
import { createCouchCamera, crowd, type Seen, type Spot } from './render/couchCamera'
import { createRenderer, type GameRenderer } from './render/renderer'
import { ZOOM_DEFAULT, type ZoomSink } from './render/zoomModel'
import { loadZoom, persistZoomSink } from './render/zoomPersist'
import { wireWheelZoom } from './input/wheelZoom'
import { createPadZoom, type PadZoom } from './input/padZoom'
import { bootProgress } from './ui/bootProgress'
import { createHud } from './ui/hud'
import { createUseSigns } from './ui/useSigns'
import { createFirstSteps } from './ui/firstSteps'
import { createTrickLine, trickKey } from './ui/tricks'
import { createPlatesWord, platesTold, savePlatesTold } from './ui/platesModel'
import { createTricks, loadTold, saveTold, trickMoment } from './ui/tricksModel'
import { createDepthLog, loadDeepest, saveDeepest } from './ui/deepest'
import { dayOfSeed, seedOfDay, stationWords, withToday } from './ui/today'
import { noTurnWords, passTurn, readTurn, turnCode, turnLine, withTurn } from './ui/yourTurn'
import { createHands, createLessons, loadDone, saveDone, type Step } from './ui/firstStepsModel'
import { markHudBox, NEWS, standsAt } from './ui/hudRoom'
import { createDebugLog } from './ui/debugLog'
import {
  frameErrorBannerText,
  frameErrorMessage,
  guardFrame,
  initialFrameErrors,
  noteFrameError,
  noteFrameOk,
} from './ui/frameErrorModel'
import { createLobbyUi, pickHost, pickHosting, pickMode, type GameMode } from './ui/menu'
import { TEST_SCENARIOS_HASH } from './ui/testScenarios'
import { createLids } from './ui/seatBar'
import { createNoPicture } from './ui/noPicture'
import { createReelScreen } from './ui/reelScreen'
import { createScreens, restartAffordance } from './ui/screens'
import { swapDone, swapsAre } from './ui/swapWords'
import { createOverlay } from './ui/overlay'
import { currentScale, installStage, lockLandscape } from './ui/orientation'
import { createMissionPanel } from './ui/missionPanel'
import { resolveLink } from './ui/missionModel'
import { focusCameraTarget, focusPanRate, startFocus, tickFocus, type FocusState } from './ui/focusModel'
import { projectToScreen } from './ui/locatorModel'
import { createChoosingTag } from './ui/choosingTag'
import { newDealPick } from './game/systems/draft'
import { cardHands, cardHint, createAnsweredHand, createDraftScreen, createHandTitle, handSecondsLeft, localDraft } from './ui/draftScreen'
import { withDraftPicks, type DraftPickSource } from './input/draftPick'

/** What the local player's own hands are asking for, as last sampled. */
interface OwnHands {
  walking: boolean
  firing: boolean
  /** A run is being played, and nothing is over it. As of the last frame. */
  inRun: boolean
  mouse?: Mouse
}

/** The rewind ring, plus the single action the pause menu needs from it. Both
 * live on one object because they are one feature: the ring is only worth
 * running because something can capture it, and a capture is only worth having
 * because the ring gave it run-up. */
interface StateSharing {
  /** Called from the frame loop after every live tick, or with what a link pressed in
   * a tick that it played itself. */
  afterTick(replayed?: Map<number, InputCmd>): void
  /** The end of this run, once it has one and there is enough of it to show. */
  readonly film: Film | undefined
  /** Capture → self-check → upload. Rejects with the real reason. */
  share(note?: string): Promise<ShareResult>
}

/** The loading line from index.html, up until the menu, an error or the first frame. */
const loading = bootProgress(document)
/** What index.html does about a start that fails. It is there before any script is. */
const starting = window as unknown as {
  __bootRetry(script: string): void
  __bootAnew(giveUp: () => void): void
  __bootAllIn(): void
}

const failures = failedStarts()
/** The start has failed, and a new build may have the page. */
let letRepairIn = (): void => {}

const boot = async (): Promise<void> => {
  // Confirm this bundle booted so the native OTA layer keeps it (and applies any
  // newer bundle it fetched). Non-blocking; no-op on web / dev live-reload.
  void notifyOtaReady()

  // Offline-first + stay-up-to-date. On the web this installs the service
  // worker (what makes the browser / home-screen install boot with the radio
  // off); inside the APK the bundled dist/ + Capgo already provide offline and
  // this drives the OTA swap instead. Either way: downloads happen in the
  // background, and the swap lands at a moment where a reload costs nothing —
  // the player never taps anything. See src/app/updatePolicy.ts.
  const updates = startUpdates()
  letRepairIn = () => updates.reportMoment('startFailed', 0)

  const mount = document.getElementById('app')!
  const uiMount = document.getElementById('ui')!
  listenForPresses()
  // ── Landscape always (src/ui/orientation.ts) ──────────────────────────────
  // Take ownership of the rotating stage BEFORE the renderer exists: pixi sizes
  // itself from #app (`resizeTo`), and #app fills the stage box, so the stage
  // must already carry the swapped dimensions when the renderer first measures.
  // On a phone stuck in portrait (rotation lock on, or iOS Safari where
  // `screen.orientation.lock` does not exist) this turns the WHOLE presentation
  // 90° — canvas, HUD, touch controls, menus, overlays — because they all live
  // inside #stage. Input is corrected at the DOM event boundary rather than per
  // control; see the orientation.ts header for why that is the safe shape.
  const stageEl = document.getElementById('stage') ?? mount.parentElement!
  const stage = installStage(stageEl, detectTouchCaps(navigator, (q) => window.matchMedia(q)))
  // UI chrome (settings gear/panel) mounts on #ui: it must hit-test ABOVE the
  // touch layer's stick zones (also on #ui) — chrome on #app is unreachable by
  // touch (see src/ui/chrome.ts).
  // Everything a run will ask for comes in here, while the loading line is up. A page
  // may sit at the menu for an hour, and a deploy in that hour takes the rest away.
  const [renderer, sharing, replaying] = await Promise.all([
    createRenderer(mount, uiMount, loading.files),
    import('./app/stateShare'),
    new URLSearchParams(location.search).has('state') ? import('./app/stateReplay') : undefined,
  ])
  starting.__bootAllIn()
  // A portrait↔landscape flip changes the stage box; pixi's own resize observer
  // would catch it a frame later, so nudge it in the same turn as the transform.
  stage.onChange = (): void => renderer.resize()

  const params = new URLSearchParams(location.search)
  const link = readDeepLink(params)
  let seed = link.seed ?? (Math.random() * 0xffffffff) >>> 0
  /** The day whose station they asked for (ui/today.ts): it begins at the beginning. */
  let today: string | undefined
  /** What a friend sent them (ui/yourTurn.ts). */
  const turn = params.has('turn') ? readTurn(params.get('turn')!, Date.now()) : undefined
  // A beta build (served from /betas/<slug>/) plays in its OWN rooms. The sim is
  // deterministic and the host is authoritative, so a beta peer and a production
  // peer sharing room 'car' do not see a version warning — they DESYNC, and it
  // reads as a flaky network rather than two different builds. Namespacing by
  // the slug the bundle was built with keeps beta testers together and away from
  // live players; production (slug null) is untouched. See src/app/betaSlug.ts.
  const room = namespaceRoom(params.get('room') ?? 'car', betaSlugFromBase(import.meta.env.BASE_URL))
  const name = params.get('name') ?? ownName() // or '', and the host finds a word for it (app/callName.ts)

  // Browser fullscreen on run-start: the Fullscreen API needs a live user
  // gesture, so we request it from INSIDE the Solo/Host/Join button click (the
  // `onPick` hook), gated by the player's setting + feature detection. The
  // native Capacitor shell is already fullscreen, so it's skipped there. Whole
  // page (documentElement) so the #ui HUD/overlay layer is included. `?mode=`
  // (dev/e2e) bypasses the picker and simply doesn't request — that's fine.
  const nativeApp = Capacitor.isNativePlatform()
  const requestFullscreenOnGesture = (): void => {
    if (
      canRequestFullscreen({
        enabled: loadSettings().fullscreen,
        supported: fullscreenSupported(),
        native: nativeApp,
        alreadyFullscreen: isFullscreen(),
      })
    )
      enterFullscreen()
    lockLandscape() // already-fullscreen case; the listener below covers the rest
  }
  // `screen.orientation.lock()` only SUCCEEDS in fullscreen, and the request
  // above resolves asynchronously — so the lock that actually lands is this one,
  // fired the moment fullscreen arrives. It is a silent no-op on iOS Safari,
  // which exposes `screen.orientation` but implements no `lock()`; those players
  // get landscape from the stage rotation instead. The native Android shell
  // needs none of this (AndroidManifest `screenOrientation="sensorLandscape"`).
  document.addEventListener('fullscreenchange', () => {
    if (isFullscreen()) lockLandscape()
  })
  const mayFill = fullAgain(requestFullscreenOnGesture)
  const { settingsUi } = renderer
  if (playedByHand(params)) backKey = holdBack(() => (settingsUi.isOpen() ? () => settingsUi.close() : undefined))
  // Sitting at the picker is the cheapest possible moment to swap in a new
  // build: no run exists yet. If one is already downloaded, it applies here.
  updates.reportMoment('modePicker', 0)
  // Not while they type a friend's room code, or set their buttons from the menu.
  let typing = false
  const atWork = (): boolean => typing || renderer.settingsUi.isOpen()
  const settings = {
    ...renderer.settingsUi,
    open: () => {
      updates.reportMoment('menuPage', 0)
      renderer.settingsUi.open()
    },
  }
  const menuMoment = setInterval(() => updates.reportMoment(atWork() ? 'menuPage' : 'modePicker', 0), 500)
  // ── Deep links always win (src/app/deepLink.ts) ───────────────────────────
  // A link naming a scenario / shared state / world is honoured on the CURRENT
  // build: the service worker may have served the previous one, and `?mode=`
  // skips the picker, which is otherwise the only moment an update applies. The
  // moment is still `modePicker` here (no run exists), so a staged update is
  // handed over as soon as it verifies and the page reloads with the same URL.
  if (wantsFreshBuild(link)) {
    loading.say('Loading the latest build…')
    const fresh = await updates.freshen(DEEP_LINK_FRESHEN_MS)
    if (fresh === 'staged') {
      loading.say('Updating to the latest build…')
      // The reload is on its way. If the swap never lands, carry on with this
      // build rather than hang: the checks below still refuse a bad link.
      await new Promise((resolve) => setTimeout(resolve, DEEP_LINK_RELOAD_GRACE_MS))
    }
  }
  // The menu and the lobbies draw their own screens. Only a link straight into a
  // run keeps the line up, until its first frame.
  // So does a page that went from under a run of their own: it takes them back there.
  const leftBuild = takeMidRun(shelf('tab'))
  // And one that went from under a run with friends in it, back in to them.
  const leftRoom = takeRoom(shelf('tab'))
  /** Where this page is going by itself. One that goes before it got there hands that on. */
  let wayIn = leftRoom
  // More than once: a page without a line may be put by and be given back as it was.
  window.addEventListener('pagehide', () => wayIn && !goesForGood() && markRoom(shelf('tab'), wayIn))
  /** Nowhere, by now. What was handed on when this page was put by is void as well. */
  const staysHere = (): void => {
    wayIn = undefined
    forgetRoom(shelf('tab'))
  }
  const asked = readInvitation(params)
  const straightBack = leftBuild !== undefined && !params.has('mode') && resumesSave(link) && !!runToGoBackTo(shelf())
  if (params.has('mode') ? params.get('mode') !== 'solo' : !params.has('state') && !params.has('world') && (!straightBack || asked)) loading.done()
  if (link.scenario !== null && !isKnownScenario(link.scenario)) {
    // Never fall back to an ordinary run (or to the save): that is what made a
    // stale build look like "it just took me to my existing game".
    const msg = unknownScenarioMessage(link.scenario, SCENARIO_NAMES, APP_VERSION)
    console.error(`sporefall: ${msg}`)
    showBootError(uiMount, msg)
    return
  }
  // `@inline` waits for a WorldJson handed over by `window.__loadWorld`.
  if (link.world !== null && link.world !== '@inline' && !hasFixture(link.world)) {
    const msg = unknownWorldMessage(link.world, SCENES.map((s) => s.name), APP_VERSION)
    console.error(`sporefall: ${msg}`)
    showBootError(uiMount, msg)
    return
  }
  // `?play=<id>`: a scenario from the start menu's Test scenarios list.
  const play = link.play !== null ? findPlayable(link.play) : undefined
  if (link.play !== null && !play) {
    const msg = unknownPlayMessage(link.play, PLAYABLES.map((p) => p.id), APP_VERSION)
    console.error(`sporefall: ${msg}`)
    showBootError(uiMount, msg)
    return
  }
  // A `?state=` link or a `?world=` save IS the intent: someone was sent an
  // exact world to play, so boot straight into it rather than making them pick
  // Solo from the menu first (which would also build a throwaway world before
  // replacing it). Both restore into SINGLE-PLAYER — see the blocks below.
  const sharedState = params.get('state')
  const exactWorld = sharedState ?? params.get('world') ?? link.play
  // The third argument adds the Settings entry (opens the panel over the menu
  // with controller navigation armed) — the pad-only player's route to button
  // remapping, e.g. binding the zoom buttons.
  /** The room this phone was hosting when its page went, if the player goes back to it,
   * and the log it stood in. From the press on, no other page can have either. */
  let back: LogEntry | undefined
  let log: CaptainsLog | undefined
  const keptWords = (own: KeptRun): [string, string] => {
    const [name, line] = keptRunWords(own)
    const day = dayOfSeed(own.world.seed, Date.now())
    return [day ? `Back to ${stationWords(day, Date.now())}` : name, line]
  }
  // A link that names a room or a line means that one, wherever it is opened.
  const browser = !Capacitor.isNativePlatform() && !params.has('room') && !params.has('transport')
  const startMenu = async (): Promise<GameMode> => {
    staysHere()
    const kept = await readLog(logDeps())
    const own = runToGoBackTo(shelf())
    const pick = await pickMode(uiMount, requestFullscreenOnGesture, settings, {
      // Main menu from a test scenario lands back on its list.
      openScenarios: location.hash === TEST_SCENARIOS_HASH,
      wayBack: kept && wayBackLine(kept),
      ownRun: own && keptWords(own),
      onToday: (day) => ([today, seed] = [day, typeof turn === 'object' ? turn.seed : seedOfDay(day)]),
      turn: typeof turn === 'object' ? turnLine(turn) : undefined,
      notice: typeof turn === 'string' ? noTurnWords(turn) : asked === 'broken' ? noTurnWords('broken') : undefined,
      browser,
    })
    if (pick === 'today') return 'solo'
    if (pick === 'host' && browser) {
      const how = await pickHosting(uiMount, { tabs: (await probeWebBluetooth(navigator)) === 'available' })
      if (!how) return startMenu()
      if (how === 'online') online = newRoomCode()
    }
    if (pick === 'join' && browser) {
      const code = await joinWithCodeInstead(uiMount, { online: false, native: false, search: location.search, nav: navigator })
      if (code !== undefined) return code ? 'online' : startMenu()
    }
    if (pick !== 'back') return pick
    return (await takeUpLog()) ? 'host' : startMenu()
  }
  /** `only`: this room, and not whichever this phone has hosted since. */
  const takeUpLog = async (only?: RoomCode): Promise<boolean> => {
    log = await openLog(logDeps())
    back = log?.read()
    if (back && (!only || back.room === only)) {
      online = back.room
      return true
    }
    back = undefined
    // Another page was quicker, or that run is over by now.
    log?.letGo()
    log = undefined
    return false
  }
  /** Back in the room that this page went from, unless a link says where to instead. */
  const straightIn = async (): Promise<GameMode | undefined> => {
    if (!leftRoom || params.has('mode') || exactWorld || turn !== undefined || !resumesSave(link)) return undefined
    if (leftRoom.role === 'host') return (await takeUpLog(leftRoom.code)) ? 'host' : undefined
    // A tab that is copied has its mark copied with it. One of them is enough.
    if (await placeTaken(navigator.locks)) return undefined
    online = leftRoom.code
    const { role, code } = leftRoom
    nobody = () => {
      if (role === 'asked') return hostIsAway(code)
      staysHere() // told once: the next page is the menu
      return noHostAnyMore(code)
    }
    return 'join'
  }
  /** By a friend's link (app/invitation.ts). They are asked, and the address forgets it:
   * who loads this page again next week does not knock at a stranger's door. */
  const byInvitation = async (): Promise<GameMode | undefined> => {
    if (!asked || params.has('mode') || exactWorld) return undefined
    // The steps that Back takes away may lie on the address as it was (app/backKey.ts).
    const forget = (): void => {
      if (location.href !== withoutInvitation(location.href)) history.replaceState(history.state, '', withoutInvitation(location.href))
    }
    const answered = (): void => {
      forget()
      window.addEventListener('popstate', forget)
    }
    if (asked === 'broken') return void answered()
    const own = await readLog(logDeps())
    const mine = own && own.room === asked ? { mine: wayBackLine(own) } : undefined
    const whose = (await isOwnDoor(navigator.locks, onlineRelayRoom(asked))) ? 'open' : (mine ?? 'friend')
    const yes = await answerInvitation(uiMount, asked, whose, requestFullscreenOnGesture)
    answered()
    // No is the menu, wherever this tab was before.
    if (!yes) return startMenu()
    if (mine) {
      if (!(await takeUpLog(asked))) return undefined
      wayIn = { role: 'host', code: asked, at: Date.now() }
      return 'host'
    }
    wayIn = { role: 'asked', code: asked, at: Date.now() }
    online = asked
    nobody = () => hostIsAway(asked)
    return 'join'
  }
  // "Play online" settles into hosting or joining a coded room on the relay;
  // backing out of it returns to the start menu.
  let online: RoomCode | undefined
  /** What to say should nobody be in it, to whoever typed no code. */
  let nobody: (() => string) | undefined
  let mode = (params.get('mode') as GameMode | null) ?? (await byInvitation()) ?? (exactWorld || straightBack ? 'solo' : ((await straightIn()) ?? (await startMenu())))
  while (mode === 'online') {
    typing = true
    updates.reportMoment('menuPage', 0)
    const pick = await pickOnline(uiMount)
    typing = false
    if (!pick) {
      mode = await startMenu()
      continue
    }
    mode = pick.role
    online = pick.code
  }
  if (mode === 'solo') staysHere()
  // Past the picker, nothing between here and the frame loop can honestly
  // promise a safe moment (lobby handshakes, BLE connects), so fall back to the
  // conservative one until the loop starts reporting real ones.
  clearInterval(menuMoment)
  updates.reportMoment('inRun', 0)

  // Player 0 = keyboard (+ touch). Gamepads are owned by the co-op manager,
  // which press-to-joins each pad as player 0 (first pad) then 1, 2, 3.
  // A `?script=` deterministic input timeline replaces live input for e2e videos.
  const script = params.get('script') ? SCRIPTS[params.get('script')!] : undefined
  // `?play=<id>&demo`: the scenario's own scripted player drives player 0 (the
  // card-screenshot capture uses it), reading the live host world each tick.
  const demoBot = play?.demo && params.has('demo') ? makeBot(play.demo) : undefined
  // View-only zoom control: pinch (touch) + scrollwheel (desktop) + held pad
  // buttons (padZoom, below), all routed through the camera's smooth, anchored
  // zoom target. Zero effect on the sim. The player's zoom is restored from the
  // last session before any input wiring (snapZoom: no animated glide at boot)
  // — the explicit `?zoom=` param, applied further down, still wins over the
  // restore — and every change through the sink saves it back, debounced.
  renderer.camera.snapZoom(loadZoom(renderer.camera.home))
  const zoomSink: ZoomSink = persistZoomSink({
    get: () => renderer.camera.zoomTarget,
    set: (z, ax, ay) => renderer.camera.setZoom(z, ax, ay),
    reset: () => renderer.camera.resetZoom(),
  })
  wireWheelZoom(renderer.app.canvas, zoomSink)
  // Controller zoom: hold the (settings-bound) zoomIn/zoomOut buttons to zoom,
  // anchored on the screen centre — no cursor exists on a pad. Polled from the
  // frame loop; inert while the settings panel is capturing a bind.
  const padZoom = createPadZoom(zoomSink, () => ({
    x: renderer.app.screen.width / 2,
    y: renderer.app.screen.height / 2,
  }))
  // Mouse aim (desktop/keyboard): track the cursor in canvas space and hand the
  // keyboard a provider that turns it into a CONTINUOUS aim vector from the local
  // player toward the cursor — so a keyboard player's bullet follows the mouse to
  // any angle instead of snapping to one of the 8 WASD headings. Mouse pointers
  // only, and only while the mouse is what moves (input/mouse.ts); touch keeps its
  // own on-screen aim stick. The provider reads the live
  // container transform via renderer.worldToScreen, so it agrees pixel-for-pixel
  // with what's drawn. Nothing here touches the sim — aimX/aimY already ride the
  // InputCmd (and the wire) as a continuous heading.
  // STAGE coordinates — the same space renderer.worldToScreen reports in (pixi
  // globals are canvas-local, and the canvas fills the stage). Using the canvas's
  // bounding rect would be the ROTATED element's axis-aligned box, which is not the
  // origin we want. See ui/orientation.ts.
  const mouse = script || demoBot ? undefined : createMouse()
  const own: OwnHands = { walking: false, firing: false, inRun: false, mouse }
  const readPointerAim = (): Aim | null => {
    const pointer = mouse?.at()
    const self = pointer && session?.peekView().self
    if (!self) return null
    const ps = renderer.worldToScreen(self.pos.x, beltY(self.pos.y))
    return pointerAim(ps.x, ps.y, pointer.x, pointer.y)
  }
  let touch: TouchInput | undefined
  let input: InputSource = script
    ? createScriptedInput(script)
    : demoBot
      ? { sample: () => (session instanceof HostSession ? demoBot(session.world) : emptyInput()) }
      : createKeyboard(readPointerAim, mouse?.trigger, () => own.inRun && !goesOwnWay())
  if (!script && !demoBot && navigator.maxTouchPoints > 0) {
    touch = createTouch(uiMount, zoomSink)
    input = mergeInputs(input, touch)
  }
  // Mod reorder requests from the HUD strip and the menus. `paused` is bound to the
  // session once it exists: a paused session samples and drops commands.
  const swaps = createSwapQueues(createModSwapQueue(swapDone), 0, swapDone)
  let paused = (): boolean => false
  const draftPicks = withDraftPicks(input, () => session?.peekView().self?.playerCtl?.draft)
  input = draftPicks
  // A net session's menu opens over a sim it cannot stop. While it is up, the
  // local player stands still rather than acting on presses meant for the menu.
  /** `seated`: they are dead for good and watch a friend (app/seat.ts), or one beside
   * them plays on (app/sofa.ts), and there is no card in the way of the menu. */
  const menuGate = { open: false, seated: false }
  // Solo and couch play hand the pads to the session, one player each. A shared
  // game has one player per phone, so there they join this phone's own input.
  const shared = mode !== 'solo'
  const coop = createGamepadCoop(undefined, shared)
  if (shared) {
    const last = (): boolean => {
      const view = session?.peekView()
      return !view || view.gameOver || (!!view.self?.dead && !menuGate.seated) // as Escape, in runLoop
    }
    input = withSharedPads(input, coop, () => (menuGate.open = !menuGate.open), last)
  }
  const ungated = input
  // What this player's own hands are doing. A script's or a demo's are nobody's.
  const played = !script && !demoBot
  const hands: InputSource = {
    sample: () => {
      const cmd = ungated.sample()
      own.walking = played && Math.hypot(cmd.moveX, cmd.moveY) > 0.3
      own.firing = played && cmd.attack
      return cmd
    },
  }
  // They ride out on this player's next command (see input/modSwapQueue.ts), also on the
  // empty one that is all a net session's menu lets through: the menu asks for them.
  input = withModSwaps(withMenu(hands, () => menuGate.open), swaps.own, () => !paused())

  /** What our page is called at the relay, as host of a coded room. */
  const caller = back?.caller ?? newCaller()
  /** The page is going: true if it has written down where to come back to. */
  let leavesWayBack = (): boolean => false
  const session = await createSession(mode, {
    seed,
    caller,
    back,
    leavesWayBack: () => !backKey?.leaving && leavesWayBack(),
    room: online ? onlineRelayRoom(online) : room,
    online,
    onRoomOpen: (code) => {
      online = code
      window.addEventListener('pagehide', keepDoor(navigator.locks, onlineRelayRoom(code)))
    },
    nobody,
    onRoomLeft: (role) => {
      wayIn = undefined // this page had got there: what it hands on now is the last word
      if (role && online) markRoom(shelf('tab'), { role, code: online, at: Date.now() })
      else forgetRoom(shelf('tab'))
    },
    // While the lobby is still up: the station stands behind it, or nothing does.
    beforeRun: async () => {
      if (online) log ??= await openLog(logDeps())
    },
    name,
    input,
    // Everybody else's come off their controllers, and so do their reorders.
    coop: withCoopSwaps(coop, swaps, () => !paused()),
    uiMount,
    renderer,
    opening: opensOnDraft(link),
  })
  if (!session) return
  // Online play gets a link chip: round trip, or a weak/reconnecting warning.
  if (online && session.linkStatus) installLinkChip(uiMount, () => session.linkStatus!())
  paused = () => session.isPaused ?? false

  // ── Save-game persistence (feat/localstorage-resume) ──────────────────────
  // Persist the AUTHORITATIVE world to localStorage so a full-page reload
  // seamlessly rejoins the in-progress run. SOLO/host only (HostSession owns the
  // authoritative world); a NetClient rejoins via the host, and we never persist
  // a client-predicted world as authoritative. A link that names the world
  // (`?scenario=`, `?state=`, `?world=`, `?seed=`, `?script=`) takes precedence over the
  // save AND never writes to it: no persister at all, so neither the autosave
  // nor a restart/death `clear()` can touch the player's real run.
  const store = shelf()
  let persister: Persister | undefined =
    store && session instanceof HostSession && persistsRun(link) ? createPersister(store) : undefined
  // Whoever hosts a coded room keeps a log instead (app/captainsLog.ts): the run is
  // everybody's, and it is taken up from the start menu, not by itself.
  const hosting = session instanceof NetHostSession ? session : undefined
  if (online && hosting) {
    log ??= await openLog(logDeps())
    if (log) {
      const kept = keepLog(log, { room: online, caller }, () => hosting.onPaper(), { news: () => `${hosting.world.floor}:${[...hosting.peersBySlot.keys()].join()}` })
      persister = kept
      leavesWayBack = kept.flush
    }
  }
  const scenario = link.scenario
  // Words for a run that did not begin just now. A new code has to be passed on.
  const resumed = back && `${online === back.room ? 'Back in room' : `Room ${back.room} was taken. Your code now is`} ${online}`
  if (today) persister?.clear() // they were asked, and nothing is left to go back to
  const kept = persister && session instanceof HostSession && resumesSave(link) ? runToGoBackTo(store) : undefined
  if (kept && session instanceof HostSession) {
    session.resume(kept.world)
    renderer.setLevel(kept.world.level)
    console.log(`sporefall: resumed in-progress run (floor ${kept.world.floor}, tick ${kept.world.tick})`)
  }

  if (scenario && session instanceof HostSession) {
    applyScenario(session.world, scenario, { floor: Number(params.get('floor')) || undefined })
    // Scenarios may carve/build tiles (stages, walls) — re-bake the tilemap so
    // the render matches the sim's level, not the pre-scenario one.
    renderer.setLevel(session.world.level)
  }
  // #50 exact-world-state injection: `?world=<fixture>` replaces the freshly
  // built world with a deserialized snapshot BEFORE the loop starts, so a feature
  // test can set world state EXACTLY and still run the real systems (composes with
  // `?script=` — the scripted input then plays from tick 0 of the injected world).
  // `?world=@inline` (needs `?e2e`) instead waits for the harness to push a
  // WorldJson via `window.__loadWorld(json)` — same effect, no rebuild for ad-hoc
  // snapshots. Placed before the `?e2e`/`?script=` exposure below so `window.__world`
  // points at the injected world. Absent `?world=`, behavior is unchanged.
  const worldParam = params.get('world')
  // Shared with `?state=` below: both replace the freshly-built world wholesale.
  const injectWorld =
    session instanceof HostSession
      ? (json: WorldJson): void => {
          const host = session
          const restored = deserializeWorld(json)
          host.world = restored
          host.self = restored.entities.find((e) => e.playerCtl) ?? host.self
          renderer.setLevel(restored.level)
        }
      : undefined
  if (worldParam && session instanceof HostSession) {
    const inject = injectWorld!
    if (worldParam === '@inline') {
      await new Promise<void>((resolve) => {
        ;(window as unknown as { __loadWorld: (j: WorldJson) => void }).__loadWorld = (j) => {
          inject(j)
          resolve()
        }
      })
    } else {
      inject(loadFixtureJson(worldParam))
    }
  }
  if (play && session instanceof HostSession) {
    session.playAuthored(() => deserializeWorld(serializeWorld(buildPlayWorld(play.start))))
    renderer.setLevel(session.world.level)
  }
  // `?state=<id>` — a SHAREABLE debug state: the same exact-world injection as
  // `?world=`, but fetched from the Worker instead of read out of the bundle, so
  // a link can be sent to someone who does not have the fixture (or the repo).
  //
  // Scoped to SINGLE-PLAYER (solo/host owns the authoritative world). Restoring a
  // multiplayer state onto one machine is a genuinely different problem — peers,
  // slot ownership and per-client prediction all have to be re-established — and
  // is deliberately not attempted here. A friend who opens the link plays the
  // captured world solo, which is what reproducing a bug needs.
  //
  // Any failure is reported loudly rather than silently dropping the player into
  // a fresh, wrong world.
  const stateParam = sharedState
  let stateReplay: StateReplay | undefined
  if (stateParam && replaying && injectWorld && session instanceof HostSession) {
    const host = session
    const payload = await sharing.fetchState(stateParam)
    // Load the world from ~1 s BEFORE the moment when there is run-up to play,
    // so the viewer watches the bug happen; the frame loop below drives the
    // recorded inputs forward and hands control over at the captured frame.
    // With no rewind (sender had no ring armed) we land on the captured frame.
    injectWorld(payload.rewind?.world ?? payload.world)
    stateReplay = replaying.startStateReplay(payload, () => host.world, uiMount)
    const { note, build } = payload.meta
    console.log(
      `sporefall: loaded shared state ${stateParam} ` +
        `(floor ${payload.world.floor}, tick ${payload.world.tick}, ${payload.world.entities.length} entities` +
        `${payload.rewind ? `, replaying ${payload.rewind.frames.length} ticks of run-up` : ''})` +
        `${note ? ` — "${note}"` : ''}${build && build !== APP_VERSION ? ` [captured on build ${build}, you are on ${APP_VERSION}]` : ''}`,
    )
  }
  const zoom = Number(params.get('zoom'))
  if (zoom > 0) renderer.camera.snapZoom(zoom) // clamped to [ZOOM_MIN, ZOOM_MAX]
  // The always-on AI inspection surface (docs/ai-inspection.md): `window.world`
  // + `window.sporefall` in EVERY build, including release. Reads are harmless
  // (the world is plain serializable objects — the AI-native design) and let an
  // agent driving the browser answer "what is happening right now?" against the
  // deployed site with no debug-hub infrastructure. Mutation (`sporefall.verb`)
  // stays dev-gated: only `?debug`/`?e2e` enable it; otherwise it refuses with
  // an explanation. All getters, so world replacement (?world=, load, restart)
  // is tracked automatically.
  //
  // `verbHistory` forwards to the share ring armed further down, so a link
  // staged with `step`/`teleport`/... replays: see `VerbCtx.history`.
  let shareHistory: WorldHistory | undefined
  const verbHistory: WorldHistory = {
    observe: (w, inputs) => shareHistory?.observe(w, inputs),
    reset: (w) => shareHistory?.reset(w),
  }
  const inspect = createInspect({
    getWorld: () => ('world' in session ? (session as HostSession).world : undefined),
    getView: () => session.peekView(),
    sessionInfo: () => ({
      mode,
      paused: session.isPaused ?? false,
      ...(session instanceof NetHostSession ? { peers: session.lobbyPlayers() } : {}),
      ...(session instanceof NetHostSession || session instanceof NetClientSession
        ? { link: session.linkStatus(), pairs: onlineLink?.pairs() ?? {} }
        : {}),
      ...(session instanceof NetClientSession ? { predictionCorrections: session.predictionCorrections } : {}),
    }),
    devWrites: params.has('debug') || params.has('e2e'),
    version: APP_VERSION,
    setTheme: (id) => void renderer.setTheme(id),
    history: verbHistory,
  })
  installInspect(inspect, window)
  console.log(`sporefall build ${APP_VERSION}: window.world + window.sporefall.help() for inspection`)
  // Legacy e2e hook names alias the canonical surface so existing tests keep
  // working; `__world` is a getter for the same live world `window.world` serves.
  const aliasWorldHook = (): void => {
    Object.defineProperty(window, '__world', { configurable: true, get: () => inspect.ns.world })
  }
  if (params.has('e2e')) {
    ;(window as unknown as { __sporefall: Session }).__sporefall = session
    ;(window as unknown as { __pictureGone: () => boolean }).__pictureGone = () => renderer.pictureGone
    // GROUND TRUTH projection: where the world container ACTUALLY drew a
    // world point this frame (post edge-clamp + shake). e2es assert the DOM
    // overlays (mission 🎯, locator) against THIS, so any drift between the
    // overlay math and the render transform fails loudly. On a friend's phone too.
    ;(window as unknown as { __renderedProject: (wx: number, wy: number) => { x: number; y: number } }).__renderedProject =
      (wx, wy) => renderer.worldToScreen(wx, wy)
    if (session instanceof HostSession) {
      const hostWorld = session.world
      ;(window as unknown as { __debug: unknown }).__debug = createDebugApi(hostWorld)
      aliasWorldHook()
      // Headless hooks for the screenshot e2es, now thin aliases over the
      // canonical `window.sporefall` surface: `sporefall.verb` drives the same
      // `runVerb` dispatcher (same guards as the live debug channel), and the
      // `?e2e` flag satisfies its dev-write gate.
      ;(window as unknown as { __annotate: (line: string) => string }).__annotate = (line) =>
        inspect.ns.verb('annotate', line)
      ;(window as unknown as { __verb: (line: string) => string }).__verb = (line) => inspect.ns.verb(line)
      // Awaitable theme swap for e2e screenshot tests (the `theme` verb is
      // fire-and-forget; this resolves when the new assets are actually baked).
      ;(window as unknown as { __setTheme: (id: string) => Promise<void> }).__setTheme = (id) =>
        renderer.setTheme(id)
      // Drive the view zoom headlessly: smooth (real interpolation path) or
      // snapped (deterministic stills at exact zoom levels).
      ;(window as unknown as { __zoom: (z: number, snap?: boolean) => number }).__zoom = (z, snap) => {
        if (snap) renderer.camera.snapZoom(z)
        else renderer.camera.setZoom(z)
        return renderer.camera.zoomTarget
      }
      // Project a world tile to a screen pixel via the LIVE camera, so an e2e can
      // click exactly on an entity (mirrors the overlay's own projection).
      ;(window as unknown as { __project: (wx: number, wy: number) => { x: number; y: number } }).__project = (wx, wy) => {
        const at = projectToScreen(wx, wy, {
          x: renderer.camera.x,
          y: renderer.camera.y,
          zoom: renderer.camera.zoom,
          screenW: renderer.app.screen.width,
          screenH: renderer.app.screen.height,
          ...cameraRect(hostWorld.level, hostWorld.entities.find((e) => e.playerCtl)?.pos.x ?? renderer.camera.x),
        })
        // Where a click lands: on the glass, not on the page that is drawn larger on it.
        return { x: at.x * currentScale(), y: at.y * currentScale() }
      }
      // The words painted on the canvas, which no selector can find, on the glass.
      ;(window as unknown as { __signs: () => unknown }).__signs = () =>
        renderer.signsNow().map(({ sign, box }) => {
          const [l, t, r, b] = [box.left, box.top, box.right, box.bottom].map((px) => Math.round(px * currentScale()))
          return { words: [...sign.keys, sign.text].join(' '), by: sign.readers, box: { l, t, r, b } }
        })
    }
  }
  if (script && session instanceof HostSession) {
    aliasWorldHook()
    ;(window as unknown as { __scriptTicks: number }).__scriptTicks = scriptTicks(script)
  }
  // Live ECS debug harness (issue #29): only under `?debug`, only for sessions
  // that own an authoritative world (solo/host). Dynamic import keeps it out of
  // normal builds. The hub URL derives from whoever served the app, so it "just
  // works" under Vite live-reload from the laptop.
  // A rebindable link (not a bare channel): New-Seed / play-again swaps the
  // session's World object in place, and the link's `rebind` re-dials the hub
  // against the fresh world (see runLoop) so the reset re-registers exactly like a
  // page reload — no frozen zombie, no blind observer. See DebugLink in channel.ts.
  let debug: DebugLink | undefined
  if (params.has('debug') && 'world' in session) {
    const { startDebugLink } = await import('./debug/channel')
    const { hubUrl, parseDebugPort } = await import('./debug/protocol')
    const port = parseDebugPort(params.get('debugPort'))
    // `?debug=<name>` labels this game in the hub's registry so multiple games on
    // one hub stay distinguishable/selectable; bare `?debug` falls back to order.
    const name = params.get('debug') || undefined
    debug = startDebugLink((session as HostSession).world, hubUrl(location.hostname || '127.0.0.1', port), console.log, {
      name,
      setTheme: (id) => void renderer.setTheme(id),
      history: verbHistory,
    })
  }
  // Shareable states (`?state=`). Arm a rolling ring of the last second or two
  // of inputs, and expose one-tap capture: the pause menu's Share button
  // (createPauseOverlay, below) and `sporefallShare(note)` in the console are
  // the same call. The ring is what turns "here is the corpse" into "here is the
  // bug happening": a capture carries 1-2 s of run-up, so `respawned inside a
  // wall` ships the spawn, not just the aftermath.
  //
  // NOT `?debug`-GATED, and that is the whole point of the button. The person
  // who needs to report a bug is on a phone: he cannot open a console and he
  // cannot add `?debug` to a URL mid-run. A capture path only reachable by
  // someone who already opted in reports nothing, which is exactly the wall
  // being removed here. This matches the existing split rather than breaking it
  // — the read-only `window.sporefall` surface already ships in every build,
  // while `sporefall.verb(...)` MUTATION stays `?debug`-only. Capturing and
  // uploading a snapshot is a read.
  //
  // Armed always rather than lazily on first tap, and the cost is why that is
  // affordable: one `serializeWorld` per 30 ticks (1 s) against the autosave's
  // existing one per 45 — the same order as a cost every device already pays —
  // plus some ten `WorldJson` held in memory (the last eight seconds, which the end of
  // a run is shown from) and, per tick, two ints and a clone of a small input map.
  // Arming on first tap would have been cheaper still, but it hands the FIRST share —
  // the one taken seconds after the bug, the only one that matters — zero run-up.
  //
  // Host/solo only: `NetClientSession` does not own the world it would upload.
  // An online or Bluetooth HOST does: its ring records every player's commands,
  // so a guest replays as one more scripted slot. When the run-up cannot
  // replay (the host also edits its world between ticks, e.g. a dropped
  // player's body expiring), the share goes up as a still and says why.
  let stateRing: StateSharing | undefined
  const sharingHost = session instanceof HostSession || session instanceof NetHostSession ? session : undefined
  if (sharingHost) {
    const host = sharingHost
    const netHost = session instanceof NetHostSession
    const { shareState } = sharing
    const tape = createTape(host)
    shareHistory = {
      observe: (w, inputs) => tape.ring.observe(w, inputs),
      reset: (w) => tape.ring.reset(w),
    }
    // The one capture path. The button and the console verb both land here, so
    // there is nothing to keep in sync and no second implementation to drift.
    const share = (note?: string): Promise<ShareResult> => shareState(host.world, { note }, tape.ring, undefined, netHost)
    ;(window as unknown as { sporefallShare: unknown }).sporefallShare = async (note?: string) => {
      const r = await share(note)
      console.log(
        `sporefall: shared ${r.url}\n  ${(r.bytes / 1024).toFixed(1)} KiB uploaded ` +
          `(${(r.rawBytes / 1024).toFixed(1)} KiB raw), ${r.rewindTicks} ticks of run-up` +
          (r.runUpDropped ? `\n  shared as a still: the run-up did not replay (${r.runUpDropped})` : ''),
      )
      return r
    }
    stateRing = {
      // Fed from the frame loop after each tick (app/tape.ts says why after).
      afterTick: (replayed) => tape.afterTick(replayed),
      get film() {
        return tape.film
      },
      share,
    }
    if (params.has('debug'))
      console.log('sporefall: state sharing armed — await sporefallShare("what broke"), or use the pause menu')
  }
  runLoop(
    session,
    renderer,
    uiMount,
    coop,
    inspect,
    updates,
    touch,
    debug,
    persister,
    resumed,
    // The press that brought them here was no wish for the full screen, or there was none.
    kept && { line: backLine(kept, APP_VERSION, leftBuild), resume: straightBack ? requestFullscreenOnGesture : undefined },
    stateReplay,
    stateRing,
    padZoom,
    swaps,
    draftPicks,
    menuGate,
    played ? own : undefined,
    online,
    playedByHand(params),
    mayFill,
  )
}

/** The place this phone may have left in the run on `transport`. Bluetooth hosts
 * have no room name, but the secret fits only the host that gave it out. Tabs on
 * one computer are each their own player. */
const placeIn = (transport: Transport, room: string): Promise<KeptPlace> | undefined => {
  const store = shelf()
  if (!store || transport.medium === 'local') return undefined
  return openKeptPlace(transport.medium === 'online' ? room : transport.medium, { store, locks: navigator.locks, page: document })
}

/** The relay room for an online code, inside this build's beta namespace. */
const onlineRelayRoom = (code: RoomCode): string =>
  namespaceRoom(onlineRoom(code), betaSlugFromBase(import.meta.env.BASE_URL))

/** Back, the phone's or the mouse's, on a page that somebody plays by hand. */
let backKey: BackKey | undefined

/** Go to another page of ours, and take the step that Back needed along. */
const goAway = (go: () => void): void => {
  const goes = (): void => goOwnWay(go)
  if (backKey) backKey.leave(goes)
  else goes()
}

/** A friend gets the room, and not the letters (app/invitation.ts). */
const sendRoom = (code: RoomCode): Promise<string | undefined> =>
  passOn(invitationWords(code), invitationTo(code, new URL(import.meta.env.BASE_URL, workerOrigin(location.origin, SITE_ORIGIN)).href))

/** The player's own row in a lobby: what it says, and what becomes of an answer. */
const naming = (name: string, session: () => NetHostSession | NetClientSession | undefined): Naming => ({
  now: () => name,
  say: (said) => {
    keepName((name = said))
    session()?.sayName(name)
  },
})

/** Leave for the start menu: the same page without `?mode`, so the picker shows. */
const backToStartMenu = (): void => {
  const menu = new URL(withoutInvitation(location.href))
  menu.searchParams.delete('mode')
  goAway(() => location.assign(menu))
}

/** Where a host's log is kept. Without storage or locks there is none. */
const logDeps = (): LogDeps => ({
  store: shelf(),
  locks: navigator.locks as LockManager | undefined,
  beta: betaSlugFromBase(import.meta.env.BASE_URL),
})

interface SessionDeps {
  seed: number
  caller: string
  back?: LogEntry
  leavesWayBack: () => boolean
  /** The host has pressed Start. */
  beforeRun: () => Promise<void>
  room: string
  /** Set when the player picked "Play online": the code of the relay room. */
  online?: RoomCode
  /** Told the code the room opened under. Somebody may have held the first one tried. */
  onRoomOpen: (code: RoomCode) => void
  /** What to say should nobody be there. Absent for a code that was typed. */
  nobody?: () => string
  /** The page goes, and may be back in a moment: as what? Without it there is no way back. */
  onRoomLeft: (role?: 'host' | 'join') => void
  name: string
  input: InputSource
  coop: CoopSource
  uiMount: HTMLElement
  renderer: GameRenderer
  /** Open the run on a card pick (`opensOnDraft`). */
  opening: boolean
}

/**
 * Hand the radio back when the page goes away.
 *
 * `Transport.stop()` existed but had NO call site anywhere in the app, so a
 * reload (or the OTA updater swapping the bundle) left the BLE advertiser and
 * the GATT service registered against a dead JS context. The stack keeps
 * advertising a host nobody is simulating: joiners see the phantom in their
 * Nearby Games list, connect, and wait forever for a lobby that no longer
 * exists — and the fresh context's addGattService can collide with the
 * already-registered service from the old one.
 *
 * `pagehide` rather than `unload`: it is the event that actually fires in
 * mobile WebViews (and it fires for bfcache/backgrounding too, which is the case
 * that matters on a phone).
 */
const stopTransportOnPagehide = (
  transport: Transport,
  { goodbye, comesBack, left, over = () => false }: {
    goodbye: () => void
    /** The host's: is the run written down? A friend's body is held for them anyway. */
    comesBack?: () => boolean
    /** Tell the page that comes after this one where to go in, or that it cannot. */
    left: (back: boolean) => unknown
    /** It had ended before the page went, and what the page says is still true. */
    over?: () => boolean
  },
): void => {
  const leave = (): void => {
    const ended = over() && !goesForGood()
    // The installed app is never put by, and its radio is another story.
    if (!ended && !Capacitor.isNativePlatform()) comeBackAnew()
    const back = comesBack?.() ?? !ended
    left(back && !goesForGood())
    if (comesBack && back && transport.stepOut) return transport.stepOut()
    goodbye()
    void transport.stop(true).catch(() => {})
  }
  window.addEventListener('pagehide', leave, { once: true })
}

/** The online transport of this page's session, for `sporefall.session().pairs`:
 * the ICE candidate pair under each direct link ("host" to "host" on one wifi). */
let onlineLink: RtcTransport | null = null
const watchLinkPairs = (transport: Transport): void => {
  if (transport instanceof RtcTransport) onlineLink = transport
}

const createSession = async (mode: Exclude<GameMode, 'online'>, deps: SessionDeps): Promise<Session | null> => {
  if (mode === 'solo') {
    const session = new HostSession(deps.seed, deps.input, deps.coop, 'normal', deps.opening)
    deps.renderer.setLevel(session.world.level)
    return session
  }

  const native = Capacitor.isNativePlatform()
  // On-screen co-op diagnostics (host/join). Invaluable on a real phone where the
  // BLE handshake can't be watched over a single adb cable.
  const dbg = createDebugLog(deps.uiMount)

  if (mode === 'host') {
    // The display name is passed for the lobby, NOT for the airwaves: nothing
    // this host broadcasts carries a name at all (#16 took it back off after #35
    // put it on and killed discovery). Joining phones tag the row 'Sporefall'
    // themselves — see toHostLabel — which needs no advertisement bytes and works
    // against hosts running older builds too.
    dbg.log(`host: mode start, native=${native}, name="${deps.name}"`)
    // Who is on the air. "Stop hosting" says goodbye before it hangs up, as the
    // main menu does in a run.
    let onAir: NetHostSession | undefined
    const stopHosting = createQuitToMenu({
      abandonRun: () => {},
      closeNet: () => onAir?.close() ?? Promise.resolve(),
      goToMenu: backToStartMenu,
      wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    })
    const lobby = createLobbyUi(deps.uiMount, true, () => void stopHosting(), (code) => sendRoom(code as RoomCode), naming(deps.name, () => onAir))
    // Bring a host session up on `transport`. Start is only offered once this
    // succeeds, so a host that is not on the air never looks like one.
    const goLive = async (transport: Transport): Promise<NetHostSession> => {
      const session = new NetHostSession(deps.seed, deps.name, deps.input, transport, 'normal', undefined, undefined, deps.opening)
      // Before anybody is at the door: the crew comes for its seats.
      if (deps.back) session.takeUp(deps.back.run)
      try {
        await session.start()
      } catch (err) {
        console.error('host: start failed', err)
        dbg.log(`host: START FAILED — ${err instanceof Error ? err.message : String(err)}`)
        await transport.stop().catch(() => {})
        throw err
      }
      stopTransportOnPagehide(transport, {
        goodbye: () => session.sayBye(),
        comesBack: deps.leavesWayBack,
        left: (back) => deps.onRoomLeft(back ? 'host' : undefined),
      })
      watchLinkPairs(transport)
      onAir = session
      return session
    }
    let session: NetHostSession
    if (deps.online) {
      const hosted = await hostOnline({
        firstCode: deps.online,
        goLive: (code) => goLive(onlineTransport('host', onlineRelayRoom(code), location.search, dbg.log, deps.caller)),
        lobby,
        backToMenu: backToStartMenu,
        again: deps.back !== undefined,
      })
      if (!hosted) return null
      deps.onRoomOpen(hosted.code)
      session = hosted.session
    } else {
      // `?transport=ws&room=` is the dev path onto the relay under a named room.
      const transport =
        new URLSearchParams(location.search).get('transport') === 'ws'
          ? onlineTransport('host', deps.room, location.search, dbg.log)
          : native
            ? new BleHostTransport(deps.name, dbg.log)
            : new BroadcastChannelTransport('host', deps.room)
      // Hosting could not report its own failure: a rejected start() left the
      // player on "Waiting for players…" while nothing was on the air. Show the
      // plugin's own words; "Bluetooth permission denied" is fixable, "it just
      // doesn't work" is not.
      try {
        session = await goLive(transport)
      } catch (err) {
        void lobby.offerBack(hostFailureMessage(err)).then(backToStartMenu)
        return null
      }
      lobby.setStatus('Waiting for players…')
    }
    lobby.setPlayers(session.lobbyPlayers(), 0)
    session.onLobbyChange = (players) => {
      dbg.log(`host: lobby now ${players.length} player(s)`)
      lobby.setPlayers(players, 0)
    }
    session.onRoomShut = lobby.setRoomShut
    if (!session.started) {
      await lobby.waitForStart()
      await deps.beforeRun()
      session.beginGame()
    }
    lobby.close()
    deps.renderer.setLevel(session.world.level)
    return session
  }

  // join
  dbg.log(`join: mode start, native=${native}`)
  const transport = await openJoinTransport({
    online: deps.online !== undefined,
    native,
    search: location.search,
    nav: navigator,
    room: deps.room,
    uiMount: deps.uiMount,
    log: dbg.log,
    backToMenu: backToStartMenu,
  })
  if (!transport) return null
  const session = new NetClientSession(deps.name, deps.input, transport, undefined, await placeIn(transport, deps.room))
  stopTransportOnPagehide(transport, {
    goodbye: () => session.sayBye(),
    // Whoever never got in has nowhere to go back to, unless this page was going there by
    // itself: then that has been handed on by now.
    left: (back) => (session.slot >= 0 || !back) && deps.onRoomLeft(back ? 'join' : undefined),
    over: () => session.over,
  })
  watchLinkPairs(transport)

  // The lobby is built BEFORE the connect attempt, not after it.
  //
  // It owns the only status line the joining player has, so creating it after
  // connect() meant a failed join had nowhere to put the bad news: the pick-a-host
  // overlay removed itself the instant you tapped a host, and the next screen was
  // never created, leaving the player on a dead black rectangle. With the plugin's
  // connect() also never settling on refusal (see withTimeout), that dead screen
  // was permanent and indistinguishable from a slow-but-working join.
  //
  // Ordering is safe: both are opaque `inset:0` overlays in the same mount, so the
  // later-appended pick-a-host screen paints ON TOP of this one and hands over to
  // it when it removes itself.
  const lobby = createLobbyUi(deps.uiMount, false, backToStartMenu, undefined, naming(deps.name, () => session))
  /** The end of the road: say why, and hand over the way back. */
  const giveUp = (why: string): void => void lobby.offerBack(why).then(backToStartMenu)

  if (transport instanceof BleClientTransport) {
    // BLE needs an explicit pick-a-host step before the lobby.
    const scanCtl: { stop: (() => Promise<void>) | null } = { stop: null }
    try {
      await transport.start() // throws early and legibly if Bluetooth is off
      const deviceId = await pickHost(deps.uiMount, (onFound, onError) => {
        // The one join failure the try/catch below CANNOT see. `scan()` is not
        // awaited — it is started from inside pickHost and its promise `void`ed —
        // so a rejection here rejected nothing anybody was waiting on: the outer
        // `await pickHost(...)` simply never settled and the guest watched
        // "Scanning over Bluetooth…" until the phone was force-quit. To the player
        // that is indistinguishable from a room with no host in it.
        //
        // The message comes from the same `joinFailureMessage` the catch below
        // uses, so a scan failure reads exactly like a start/connect failure; only
        // the surface differs, because the only screen up at this moment is the
        // pick-a-host overlay.
        void transport
          .scan(onFound)
          .then((stop) => (scanCtl.stop = stop))
          .catch((err: unknown) => {
            console.error('join: scan failed', err)
            dbg.log(`join: SCAN FAILED — ${err instanceof Error ? err.message : String(err)}`)
            onError(joinFailureMessage(err))
          })
      }, backToStartMenu)
      await scanCtl.stop?.()
      lobby.setStatus('Connecting over Bluetooth…')
      await transport.connect(deviceId)
    } catch (err) {
      console.error('join: start/connect failed', err)
      dbg.log(`join: JOIN FAILED — ${err instanceof Error ? err.message : String(err)}`)
      giveUp(joinFailureMessage(err))
      // Hand the radio back: a failed join must not leave us scanning forever.
      await scanCtl.stop?.().catch(() => {})
      await transport.stop().catch(() => {})
      return null
    }
  }

  if (transport instanceof WebBluetoothClientTransport) {
    // Device was already picked in the gesture handler; now do the GATT
    // connect with the session's handlers registered so peerConnected lands.
    lobby.setStatus('Connecting over Bluetooth…')
    try {
      await transport.connect()
    } catch (err) {
      console.error(err)
      giveUp('Bluetooth connection failed — move closer and join again')
      return null
    }
  }
  lobby.setStatus(deps.online ? `Waiting for the host of ${deps.online}…` : 'Looking for a host…')
  if (deps.online) watchForHost({ transport, lobby, backToMenu: backToStartMenu, none: deps.nobody })
  session.onLobbyChange = (msg) => lobby.setPlayers(msg.players, session.slot)
  session.onLevelChange = (level) => deps.renderer.setLevel(level)
  const sayLine = (): void => lobby.setStatus(session.lineWords())
  session.onLooking = sayLine
  const ready = new Promise<boolean>((resolve) => {
    session.onPhaseChange = (phase) => {
      dbg.log(`join: phase → ${phase}`)
      if (phase === 'lobby') lobby.setStatus('Connected — waiting for host to start')
      else if (phase === 'reconnecting') sayLine()
      else if (phase === 'starting') lobby.setStatus('Surfacing the colony…')
      else if (phase === 'playing') resolve(true)
      else if (phase === 'rejected') {
        giveUp(whyNot(session.rejectReason))
        resolve(false)
      } else if (phase === 'ended') {
        giveUp(session.hostLeft ? 'Host left' : LINK_COPY[transport.medium].lost)
        resolve(false)
      } else if (phase === 'unreachable') {
        // The join handshake is retried now (netClient.ts), but a retry that
        // never lands must still END somewhere the player can see. This is the
        // Bluetooth link being up while the host never answers — the case that
        // used to sit on "Looking for a host…" until the phone was force-quit.
        giveUp(LINK_COPY[transport.medium].unreachable)
        resolve(false)
      }
    }
  })
  try {
    await session.start()
  } catch (err) {
    console.error('join: start failed', err)
    dbg.log(`join: START FAILED — ${err instanceof Error ? err.message : String(err)}`)
    giveUp(joinFailureMessage(err))
    return null
  }
  const ok = await ready
  if (!ok) return null
  lobby.close()
  return session
}

/** "Controller detected" toast for a pad the browser exposes but that hasn't
 * joined yet. Any button or a firm stick push joins (padJoin.ts), so this only
 * shows in the window between exposure and the player's first real input —
 * exactly when a hint is worth having and invisible the rest of the time. */
const createPadHint = (mount: HTMLElement): ((show: boolean) => void) => {
  const el = document.createElement('div')
  el.textContent = 'Controller detected — press any button or move a stick to join'
  el.style.cssText =
    'position:absolute;top:14px;left:50%;transform:translateX(-50%);display:none;z-index:55;' +
    'font:600 13px system-ui;color:#fff;background:#000a;padding:6px 14px;border-radius:9px;' +
    'pointer-events:none;white-space:nowrap'
  mount.appendChild(el)
  return (show) => (el.style.display = show ? 'block' : 'none')
}

/**
 * The "something in the frame threw" banner. A crash-proof loop that reports
 * nothing is a client that is quietly broken — which is precisely what made this
 * class of bug survive a playtest. Tap to dismiss; it comes straight back if the
 * fault repeats. Console gets the full stack either way.
 */
const createFrameErrorBanner = (mount: HTMLElement): ((text: string | null) => void) => {
  const el = document.createElement('div')
  markUiChrome(el)
  el.style.cssText =
    'position:absolute;bottom:10px;left:50%;transform:translateX(-50%);display:none;z-index:80;max-width:92%;' +
    'font:600 12px system-ui;color:#ffdede;background:#7f1d1dee;padding:6px 12px;border-radius:8px;' +
    'pointer-events:auto;text-align:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap'
  el.title = 'Tap to dismiss'
  let dismissed = ''
  el.addEventListener('click', () => {
    dismissed = el.textContent ?? ''
    el.style.display = 'none'
  })
  mount.appendChild(el)
  let shown: string | null = null
  return (text) => {
    if (text === shown) return // no DOM churn on a fault that repeats every frame
    shown = text
    if (text === null) {
      el.style.display = 'none'
      return
    }
    el.textContent = text
    if (text !== dismissed) el.style.display = 'block'
  }
}

/** A blocking, visible boot error (e.g. an unknown `?scenario=`). No run is
 * started behind it, so there is nothing to fall back to by accident. */
const showBootError = (mount: HTMLElement, text: string, onRetry?: () => void): void => {
  loading.done()
  const el = document.createElement('div')
  el.dataset.role = 'boot-error'
  el.setAttribute('role', 'alert')
  el.style.cssText =
    'position:absolute;inset:0;z-index:70;display:flex;flex-direction:column;align-items:center;' +
    'pointer-events:auto;justify-content:center;gap:14px;padding:24px;box-sizing:border-box;background:#0b0b12;color:#fff;' +
    'font:500 15px/1.45 system-ui;text-align:center'
  const msg = document.createElement('div')
  msg.style.maxWidth = '640px'
  msg.textContent = text
  const home = document.createElement('a')
  home.href = import.meta.env.BASE_URL // a beta has a menu of its own
  home.textContent = 'Go to the main menu'
  home.style.cssText = 'color:#8fd;font-weight:700;font-size:16px;padding:10px 16px'
  el.append(msg)
  if (onRetry) {
    const retry = document.createElement('button')
    retry.dataset.role = 'boot-retry'
    retry.textContent = 'Try again'
    retry.style.cssText =
      'min-height:48px;padding:10px 18px;border-radius:10px;border:2px solid #ffffff2e;background:#ffffff10;' +
      'color:#eee;font:600 15px system-ui;cursor:pointer;touch-action:manipulation;pointer-events:auto'
    retry.onclick = onRetry
    el.append(retry)
  }
  el.append(home)
  mount.appendChild(el)
}

/** Subtle, self-dismissing confirmation shown once when an in-progress run is
 * restored from localStorage. Presentation only. */
const showResumedToast = (mount: HTMLElement, text: string): void => {
  const el = document.createElement('div')
  el.textContent = text
  el.style.cssText =
    'position:absolute;bottom:24px;left:50%;transform:translateX(-50%);z-index:56;' +
    'font:600 13px system-ui;color:#fff;background:#000a;padding:6px 14px;border-radius:9px;' +
    'pointer-events:none;white-space:nowrap;transition:opacity .5s;opacity:1'
  mount.appendChild(el)
  // The first picture of a run can take a slow phone longer than these words stay.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      setTimeout(() => (el.style.opacity = '0'), 3200)
      setTimeout(() => el.remove(), 3800)
    }),
  )
}

const runLoop = (
  session: Session,
  renderer: GameRenderer,
  uiMount: HTMLElement,
  coop: ReturnType<typeof createGamepadCoop>,
  inspect: Inspect,
  updates: Updates,
  touch?: TouchInput,
  debug?: DebugLink,
  persister?: Persister,
  resumed?: string,
  /** A run of their own that they were in before: what the pause card says of it, and
   * what else is due when they first press Resume. */
  cameBack?: { line: CardLine; resume?: () => void },
  /** Non-undefined only for a `?state=` link: drives the recorded run-up. */
  stateReplay?: StateReplay,
  /** Rewind ring + capture, fed after each live tick. Host/solo only. */
  stateRing?: StateSharing,
  /** Controller zoom poller (view-only) — stepped once per render frame. */
  padZoom?: PadZoom,
  /** Sequenced-mods reorder queue shared by the HUD strip and the pause menu. */
  swaps?: SwapQueues,
  /** Tapped floor-draft cards, queued onto the local player's next command. */
  draftPicks?: DraftPickSource,
  /** Open while a net session's menu is up; the local input reads it (boot). */
  menuGate: { open: boolean; seated: boolean } = { open: false, seated: false },
  /** What the local player's hands are doing. Absent when nobody holds the game. */
  own?: OwnHands,
  /** The code of the online room this run is played in. */
  room?: RoomCode,
  /** Somebody's own run, not one a link, a script or a debugger drives. */
  byHand = false,
  /** Every frame: nothing lies over the station, no menu and no card (fullAgain.ts). */
  bare: (yes: boolean) => void = () => {},
): void => {
  const lessons = createLessons(loadDone())
  const firstSteps = createFirstSteps(uiMount, lessons.done)
  const tricks = createTricks(loadTold(), saveTold)
  const trickLine = createTrickLine(uiMount)
  const platesWord = createPlatesWord(platesTold(), savePlatesTold)
  let ofTheHide: string | undefined
  let lineShown = false
  const hud = createHud(uiMount, swaps ? (a, b) => swaps.own.push(a, b) : undefined)
  const plates = createPlates(uiMount)
  // A net client hears its hand closed only on the next 2 Hz state message, so
  // after a tap the local seat is hidden until then (createAnsweredHand).
  const answered = createAnsweredHand()
  /** The same for a new deal, by how many the hand had: a friend's cards are on their way,
   * and a tap meant for the old ones must not take a new one unseen. */
  const asked = createAnsweredHand()
  const handTitle = createHandTitle()
  const choosingTag = createChoosingTag(uiMount)
  const draftScreen = createDraftScreen(uiMount, (index) => {
    const view = session.peekView()
    const hand = view.self?.playerCtl?.draft
    if (!hand || !draftPicks || asked.until(view.runEpoch, view.tick) === (hand.deals ?? 0)) return
    answered.mark(hand.until, view.runEpoch, view.tick)
    draftPicks.pick(index)
  }, (index) => draftPicks?.point(index), () => {
    const view = session.peekView()
    const hand = view.self?.playerCtl?.draft
    if (!hand || !draftPicks || asked.until(view.runEpoch, view.tick) === (hand.deals ?? 0)) return
    asked.mark(hand.deals ?? 0, view.runEpoch, view.tick)
    draftPicks.pick(newDealPick(hand))
  })
  // The OS cursor is hidden over the canvas while they can shoot, and a ring marks
  // the spot instead (ui/aimRing.ts). It is back whenever there is something to
  // click: a menu, a hand of cards, the end of the run. Overlays live on #ui (a
  // sibling of the canvas) and keep their own. CSS only: mouse aim reads the cursor's
  // ABSOLUTE position (input/mouse.ts), and Pointer Lock would give relative deltas.
  // Set on the canvas's parent, for pixi writes "inherit" on the canvas itself when
  // the mouse first moves, and the arrow lay over the fight again.
  let cursorHidden = false
  // Save-game plumbing (solo/host only — `persister` is undefined otherwise).
  // The authoritative world lives on the HostSession and is REPLACED wholesale
  // by restart(); read it fresh each call so we always persist the current run.
  const hostWorld = (): World | undefined =>
    session instanceof HostSession || session instanceof NetHostSession ? session.world : undefined
  // Set by Main menu: the run was thrown away, so nothing may write it back.
  let abandoned = false
  const stay = stayer()
  if (persister) {
    const flush = (): void => {
      const w = hostWorld()
      if (w && !abandoned) persister.flush(w)
    }
    window.addEventListener('pagehide', () => {
      if (byHand && session instanceof HostSession && !abandoned && !leaving && !session.world.gameOver) markMidRun(shelf('tab'), APP_VERSION)
    })
    // pagehide + visibilitychange:hidden are the reliable "app is going away"
    // signals in BOTH desktop Chrome and the Capacitor Android WebView (Android
    // often kills the tab without ever firing beforeunload; visibility-hidden is
    // the one that reliably lands when the user backgrounds the app). beforeunload
    // is a best-effort desktop belt-and-braces. All just force a final save.
    window.addEventListener('pagehide', flush)
    window.addEventListener('beforeunload', flush)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flush()
    })
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') session.letGo?.()
  })
  if (resumed) showResumedToast(uiMount, resumed)
  // Host/solo can restart in place (transport preserved); a client has no
  // restart() and instead waits for the host's fresh GameStart over the link.
  // Feed the teammate locator read-only camera/screen state so it can project
  // world→screen for on-screen markers — no renderer draw code is touched.
  const cameraSource = (): { x: number; y: number; zoom: number; screenW: number; screenH: number } => ({
    x: renderer.camera.x,
    y: renderer.camera.y,
    zoom: renderer.camera.zoom,
    screenW: renderer.app.screen.width,
    screenH: renderer.app.screen.height,
  })
  // `restart()` swaps `session.world` for a brand-new World object, so re-dial the
  // debug link against the fresh world (dev-only; `debug` is undefined without
  // `?debug`). Without this the in-place reset leaves the hub bound to the OLD,
  // now-frozen world — a zombie — while the live run goes un-bridged (the New-Seed
  // blind-observer bug); a full page reload re-ran boot() and never hit it.
  const rebindDebug = (): void => {
    if ('world' in session) debug?.rebind((session as { world: World }).world)
  }
  // Play-again wraps restart() so a NEW run overwrites any (possibly game-over)
  // save: clear immediately, then the rebuilt world re-saves on the normal cadence
  // — the player is never trapped resuming into a dead run with no way forward.
  const onRestart = session.restart
    ? () =>
        answerPress(() => {
          session.restart!()
          swaps?.clear() // meant for the gun of the run before
          persister?.clear()
          rebindDebug()
          floorFrames = FLOOR_TRANSITION_FRAMES // a new build may come in here: nothing has happened yet
        })
    : undefined
  // "New map": read the run's CURRENT seed off the authoritative session, pick a
  // DIFFERENT one (app-layer random — never the sim), restart into it, and clear
  // the save so a reload doesn't resume the old run. Only host/solo drive the
  // seed; a client has no restart() so it gets no New map button.
  const seedOf = (): number =>
    session instanceof HostSession ? session.currentSeed : session instanceof NetHostSession ? session.seed : 0
  const onNewSeed = session.restart
    ? () =>
        answerPress(() => {
          session.restart!(pickNewSeed(seedOf()))
          swaps?.clear()
          persister?.clear()
          rebindDebug()
          floorFrames = FLOOR_TRANSITION_FRAMES // a new build may come in here: nothing has happened yet
        })
    : undefined
  // Main menu (pause menu and run-over screen): throw the run away, close the
  // net session on purpose, and land on the start menu. See app/quitToMenu.ts.
  const quitToMenu = createQuitToMenu({
    abandonRun: () => {
      abandoned = true
      persister?.clear(true)
    },
    closeNet: () => session.close?.() ?? Promise.resolve(),
    // Out of a test scenario, back to the Test scenarios list.
    goToMenu: () =>
      goAway(() =>
        location.replace(import.meta.env.BASE_URL + (new URLSearchParams(location.search).has('play') ? TEST_SCENARIOS_HASH : '')),
      ),
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  })
  const onMainMenu = (): void => void quitToMenu()
  /** Whose shoulder a player who is dead for good looks over. */
  const seat = createSeat()
  const lids = createLids(uiMount)
  const here = new URLSearchParams(location.search)
  const mine = ownRun(here)
  const sent = readTurn(here.get('turn') ?? '', Date.now())
  const day = withToday(createDepthLog(loadDeepest(), saveDeepest), seedOf)
  const depth = typeof sent === 'object' ? withTurn(day, sent, seedOf) : day
  const onPass = (floor: number): Promise<string | undefined> => {
    const code = turnCode({ seed: seedOf(), floor }, Date.now())
    return passTurn(new URL(`${import.meta.env.BASE_URL}?turn=${code}`, workerOrigin(location.origin, SITE_ORIGIN)).href, floor)
  }
  const screens = createScreens(uiMount, onRestart, cameraSource, onNewSeed, renderer.weaponThumb, onMainMenu, renderer.entityThumb, seat.next, mine ? depth : undefined, mine && session instanceof HostSession ? onPass : undefined)
  // Mission panel + objective hyperlinks: tapping a linked objective row starts a
  // VIEW-ONLY camera focus (focusModel.ts) — an animated glide to the target and
  // back. Nothing here writes sim state; determinism is untouched.
  let focus: FocusState | undefined
  const couch = createCouchCamera()
  const beginFocus = (link: { targetId?: number; x?: number; y?: number }): void => {
    const self = session.peekView().self
    if (self) focus = startFocus(link, self.pos)
  }
  const missionPanel = createMissionPanel(uiMount, {
    cameraSource,
    onFocus: beginFocus,
    focusSource: () => focus?.target,
    overHead: renderer.overHead,
  })
  // Annotation + inspect overlay. Pointer listeners live on the canvas container
  // (#app — receives desktop clicks and, when a controller hides the touch
  // controls, raw touches); on phones the touch layer forwards NEUTRAL taps /
  // long-presses via setInspectHandler after its stick/pinch claiming rules run.
  // The popup itself mounts on #ui so its chip/✕/locate affordances paint (and
  // hit-test) ABOVE the stick zones. The card's mission-locate action reuses the
  // mission panel's beginFocus — one camera-focus machinery, no duplication.
  const appMount = (renderer.app.canvas.parentElement as HTMLElement | null) ?? uiMount
  const aimRing = createAimRing(appMount)
  const commOverlay = createOverlay(appMount, cameraSource, {
    cardMount: uiMount,
    onFocus: beginFocus,
    thumbnail: (artKey) => renderer.entityThumb(artKey),
    mouseShoots: !!own?.mouse,
  })
  touch?.setInspectHandler((mode, x, y) => (mode === 'walked' ? commOverlay.takeBack() : commOverlay.inspectAt(mode === 'tap' ? 'chip' : 'card', x, y)))
  const overlay = createControllersOverlay(uiMount)
  // Pause overlay carries the shared gun+mods panel and the Resume / New map /
  // Run-it-back / Main menu / Share-state actions. Solo can toggle pause with
  // Escape (app-layer flip of session.isPaused — never touches the sim); the
  // pad's Start also pauses (hostSession.ts, or sharedPads.ts in a net session),
  // and the ⏸ button below is the touch equivalent.
  //
  // A net session cannot stop a sim other players share, so its menu opens over
  // the live game (menuGate holds the local player still) and offers only
  // Resume and Main menu. A client who loses the run gets that menu by itself.
  const canPause = session instanceof HostSession
  swapsAre(() => (canPause ? 'pause' : sticksVisible(vis, caps) ? 'icons' : 'menu'))
  const menuOpen = (): boolean => (session instanceof HostSession ? (session.isPaused ?? false) : menuGate.open)
  const setPaused = (p: boolean): void => {
    if (session instanceof HostSession) session.isPaused = p
    else menuGate.open = p
    if (!p) backKey?.goesOn()
  }
  if (session instanceof NetClientSession) {
    const announce = session.onPhaseChange
    const lostRun = lostRunMenu(menuGate)
    session.onPhaseChange = (phase) => {
      announce?.(phase)
      lostRun(phase, session.over)
    }
  }
  /** The death screen and the end of the run own the moment. */
  const noMenuNow = (): boolean => {
    const view = session.peekView()
    return view.gameOver || (!!view.self?.dead && !menuGate.seated)
  }
  const pauseItself = (): void => {
    if (canPause && byHand && !noMenuNow()) setPaused(true)
  }
  backKey?.inRun(() => (menuOpen() || noMenuNow() ? undefined : () => setPaused(true)))
  // They look first, and play then. The hands do not know yet that they are in it again.
  if (cameBack) pauseItself()
  if (cameBack && !menuOpen()) showResumedToast(uiMount, 'Resumed your run')
  const sight = watchSight(document, pauseItself, !!cameBack)
  const batteries = watchControllers(() => [...(navigator.getGamepads?.() ?? [])].map((p) => p?.id ?? '').join('|'), pauseItself)
  let crew: ReadonlySet<number> = new Set()
  const netMenuTitle = (): string => (session instanceof NetClientSession ? session.menuTitle() : 'MENU')
  // `const` (not the parameter) so TypeScript keeps the narrowing inside the
  // closure below.
  const sharing = stateRing
  // Set by Refresh and never cleared: the page is on its way to the picker.
  let leaving = false
  const saveNow = (): void => {
    const w = hostWorld()
    if (w) persister?.flush(w)
  }
  /** Refresh comes back to this run. A link's own run is kept nowhere, nor is any on a
   * phone with no room left. */
  const runKept = (): boolean => !!persister?.down
  const onRefresh = (show: (text: string) => void): void => {
    void runRefresh({
      save: saveNow,
      leave: () => {
        // An updater's own reload keeps the current URL, so point it at the picker first.
        history.replaceState(history.state, '', import.meta.env.BASE_URL)
        leaving = true
      },
      freshen: (ms) => updates.freshen(ms),
      latest: () => updates.latest,
      full: () => phoneIsFull(),
      running: APP_VERSION,
      show,
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      goToMenu: () => goAway(() => location.replace(import.meta.env.BASE_URL)),
    })
  }
  const crewCards =
    session instanceof HostSession && swaps
      ? {
          queues: swaps,
          beside: () => session.beside,
          openedBy: () => session.pausedBy,
          playerOf: (pad: number) => coop.debug().find((p) => p.padIndex === pad)?.slot,
        }
      : undefined
  const sessionOver = (): boolean => session instanceof NetClientSession && session.over
  const pauseOverlay = createPauseOverlay(uiMount, {
    onResume: () => {
      cameBack?.resume?.()
      setPaused(false)
    },
    onMainMenu,
    modSwaps: swaps?.own,
    ...(canPause
      ? { onNewSeed, onRestart, onRefresh, runKept, onShare: sharing ? (note?: string) => sharing.share(note) : undefined, crew: crewCards }
      : {
          title: netMenuTitle,
          // Once a client's session has ended there is no run to go back to.
          canResume: () => !(session instanceof NetClientSession && session.over),
          sessionOver,
          room,
          roomShut: () => session instanceof NetHostSession && session.roomShut,
          onSendRoom: room ? () => sendRoom(room) : undefined,
          ownsRoom: session instanceof NetHostSession,
        }),
    weaponThumb: renderer.weaponThumb,
    sound: renderer.settingsUi.sound,
    heldWith: (view) => heldWith(vis, caps, coop.debug(), view.self?.playerCtl?.playerId),
    back: () => sight.back + batteries.visit(),
    line: () => (session instanceof NetClientSession && session.over ? whyOver(session.rejectReason) : (controllerLine(batteries.words, crew.size < 2) ?? cameBack?.line ?? null)),
  })
  window.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return
    if (!noMenuNow()) setPaused(!menuOpen())
  })
  // ⏸ — THE ONLY WAY INTO THE PAUSE MENU FROM A PHONE.
  //
  // Pause had exactly two triggers, Escape and the pad's Start, and a phone has
  // neither: on touch the pause menu was unreachable, so everything living on it
  // (loadout, New map, Run it back, and now Share state) was desktop/controller
  // only. Share state is specifically for the person holding a phone, so this
  // gap had to close for the button to mean anything.
  //
  // UI CHROME, so the same two rules as the settings gear apply and are the
  // reason it is tappable at all: it mounts on #ui (the touch layer's
  // full-screen stick zones live there too, and chrome on #app would be under
  // them in the hit test) and it is marked data-ui-chrome so the tap never
  // enters the stick/inspect press classification. It sits left of the gear.
  // Hidden while paused — the overlay's own Resume owns that moment — and on
  // the death/game-over screens, matching the overlay's visibility rule. A net
  // session's copy shows ☰, since its menu does not pause anything.
  const pauseBtn = document.createElement('button')
  pauseBtn.textContent = canPause ? '⏸' : '☰'
  pauseBtn.setAttribute('aria-label', canPause ? 'Pause' : 'Menu')
  pauseBtn.dataset.role = 'pause-button'
  markUiChrome(pauseBtn)
  markHudBox(pauseBtn, 'corner')
  pauseBtn.style.cssText =
    'position:absolute;right:calc(var(--sf-safe-right, 0px) + 52px);top:calc(var(--sf-safe-top, 0px) + 10px);z-index:74;width:34px;height:34px;border-radius:8px;' +
    'border:1px solid #0008;background:#222c;color:#eee;font-size:16px;cursor:pointer;pointer-events:auto;' +
    'touch-action:manipulation'
  widenTap(pauseBtn, CORNER_REACH.pause)
  pauseBtn.addEventListener('click', () => setPaused(true))
  uiMount.appendChild(pauseBtn)
  const showPadHint = createPadHint(uiMount)
  let currentLevel = session.peekView().level

  // Touch-controls visibility (stickVisibility.ts): last actor wins, pad wins
  // ties. The touch signal is a PASSIVE capture listener — it never claims,
  // preventDefaults, or stops a touch, so stick/pinch/inspect claiming rules
  // are untouched; it only notes "a finger touched the screen" so hidden
  // controls can come back on a shared couch device.
  const caps = detectTouchCaps(navigator, (q) => window.matchMedia(q))
  const useSigns = createUseSigns()
  let vis = initialVisibility()
  const whoseHands = createHands(caps)
  const inHand = createInHand()
  let touchSeen = false
  window.addEventListener(
    'pointerdown',
    (ev) => {
      if (ev.pointerType === 'touch') touchSeen = true
    },
    { capture: true, passive: true },
  )

  // Update-moment tracking (see the reportMoment call at the end of the frame).
  // A networked session is one where a reload would drop OTHER players, not
  // just us — couch co-op on one device shares a single local run, so it isn't.
  const networked = session instanceof NetHostSession || session instanceof NetClientSession
  let lastFloor: number | undefined
  let floorFrames = 0

  // Every sim tick's events, for the renderer (app/eventLog.ts): view.events
  // holds only the newest tick's, so a frame that runs several ticks, or a
  // hitstop, would hide the rest from the animation tracker. A host (solo or
  // net) feeds it per tick from its world; a client has no world and feeds the
  // events its session drains each frame.
  const eventLog = createEventLog()
  const simWorld = (): World | undefined => ('world' in session ? (session as HostSession).world : undefined)

  const reels = createReels({
    film: () => stateRing?.film,
    screen: createReelScreen(uiMount),
    offer: screens.offerReel,
    camera: renderer.camera,
    glass: () => ({ w: renderer.app.screen.width, ui: uiMount.clientWidth }),
    worldToScreen: renderer.worldToScreen,
    headOf: renderer.overHead,
    draw: (view, alpha, dt) => {
      renderer.setUseSigns([])
      renderer.setReticles([])
      // Felt as it was, by the same hands. Else the phone on the table would hum for them.
      renderer.setPads(document.hidden ? [] : inHand(coop.debug(), navigator.getGamepads?.() ?? [], { slot: view.self?.playerCtl?.playerId, busy: false }))
      renderer.draw(view, alpha, dt)
      hud.update(view)
    },
    // The updater takes the last screen for a good moment to load the page anew.
    begins: () => {
      updates.reportMoment('inRun', 0)
      aimRing.update(undefined)
    },
    // Those of the reel are the picture's last; what came in meanwhile is old news.
    ends: () => eventLog.forget(),
  })

  // A sleeping screen freezes this player — and if this player is the host, it
  // freezes the authoritative sim and therefore EVERYONE, which looks like a
  // crash rather than a phone. Held from here because this is the point of no
  // return into gameplay: `runLoop` never returns, game-over swaps the world in
  // place rather than going back to the menu, so the only way out of a game is a
  // page navigation (Main menu and Refresh both leave that way) — and the
  // browser releases the lock for us on unload.
  // Only a run of one's own that waits, paused or over, may lie about in the dark.
  let calm = false
  let owed = 0
  const rest = createRest((yes) => {
    calm = yes
    renderer.app.ticker.maxFPS = yes ? CALM_FPS : 0
  })
  let acc = 0
  /** How far into the tick the picture is: between where all were and where they are. */
  let alpha = 0
  let last = performance.now()
  // Alone, there is no post to wait for: the browser gives the turns, and Pixi draws in a
  // loop of its own. With friends there is one loop, for Pixi's would go on drawing in
  // the turns we give to the post.
  if (networked) renderer.app.ticker.stop()
  // Asked of the window anew each time: whoever films us may have its clock in hand.
  const nextFrame = networked ? createMailFirst() : (turn: FrameRequestCallback) => requestAnimationFrame(turn)
  const draw = networked ? () => renderer.app.render() : undefined
  let wasDark = false
  const noPicture = createNoPicture(
    uiMount,
    () =>
      session instanceof NetHostSession ? (room && runKept() ? 'Your friends wait for you.' : 'Your friends lose the room with this page.')
      : session instanceof NetClientSession ? 'Your friends play on, and you can join them again.'
      : runKept() && !hostWorld()?.gameOver ? 'Your run is kept.'
      : '',
    () => {
      saveNow()
      goOwnWay(() => location.reload(), true)
    },
  )
  const showFrameError = createFrameErrorBanner(uiMount)
  let frameErrors = initialFrameErrors()
  const frame = (now: number): void => {
    loading.done()
    // THE LOOP MUST NOT BE KILLABLE. This used to re-arm requestAnimationFrame as
    // its last statement with no try/catch, so a single throw anywhere below did
    // not drop a frame — it ended rendering for the whole session on that device,
    // while the host kept simulating and prediction kept the player walking. The
    // rest of the party looked frozen. The re-arm now lives in `finally`, so the
    // next frame always comes and the client recovers by itself the moment the
    // state that caused the throw clears.
    //
    // Nothing is swallowed: every failure is counted, reported to the console
    // (throttled, never muted — see ui/frameErrorModel.ts) and put on screen.
    const whole = guardFrame(
      () => {
        let dt = Math.min((now - last) / 1000, 0.25)
        last = now
        const dark = renderer.pictureGone
        if (dark && !wasDark) pauseItself()
        wasDark = dark
        noPicture.frame(dark && !document.hidden, dt)
        // Nobody can fight what they cannot see. Alone, it waits for them; friends do not.
        if (!dark || !canPause) acc += dt
        while (acc >= SIM_DT) {
          // A `?state=` link opens by REPLAYING the second before the capture,
          // on this same fixed timestep so it runs at true gameplay speed. Live
          // input is ignored until it reconverges on the captured frame; the
          // banner from stateReplay.ts is what stops the viewer concluding the
          // game has hung.
          if (stateReplay?.active) {
            const pressed = stateReplay.step()
            stateRing?.afterTick(pressed)
          }
          else {
            session.tick()
            stateRing?.afterTick() // record AFTER the tick — see the arming block
          }
          debug?.afterTick() // stream this tick's events + drain queued debug mutations
          inspect.afterTick() // buffer this tick's events for sporefall.events()
          const ticked = simWorld()
          if (ticked) eventLog.afterTick(ticked.tick, ticked.events)
          acc -= SIM_DT
        }
        // Throttled autosave: cheap no-op most ticks, JSON-serializes at most once per
        // ~1.5 s of advanced sim time (solo/host only; persister is undefined else).
        if (persister && !abandoned) {
          const w = hostWorld()
          if (w) {
            persister.maybeSave(w)
            stay(persister.down, w.floor)
          }
        }
        reels.develop(dt)
        rest(canPause && menuOpen(), canPause && !!hostWorld()?.gameOver, dt)
        if (reels.show(dark ? 0 : dt)) return
        // Nobody stirs, and nothing in the station does: all below can take longer strides.
        owed += dt
        if (calm && owed < 1 / CALM_FPS) return
        dt = owed
        owed = 0
        // Time goes by on the pause card too, but not in the station: whoever was on the
        // way somewhere would else be drawn walking the same step for ever.
        if (!session.isPaused) alpha = acc / SIM_DT
        const drawn = session.renderView()
        if (!simWorld()) eventLog.frame(drawn.tick, [...(drawn.missed ?? []), ...drawn.events])
        const pads = coop.debug()
        const padIds: ReadonlySet<number> = new Set(pads.flatMap((p) => (p.slot === null ? [] : [p.slot])))
        const watching = seat.look(drawn, dt, padIds, screens.asking)
        session.watch?.(seat.asks)
        // Knocked down, with somebody beside them who is not: the picture is that one's.
        const standIn = standInFor(drawn, padIds)
        const sofa = [...padIds].filter((slot) => slot !== drawn.self?.playerCtl?.playerId)
        const view: RenderView = {
          ...drawn,
          eventLog: eventLog.entries,
          ...(watching && { watching }),
          ...(standIn && { standIn }),
          ...(sofa.length > 0 && { sofa }),
        }
        menuGate.seated = !!watching || !!standIn
        // A menu that was open when the run ended is not open in the next one.
        if (view.gameOver && !sessionOver()) menuGate.open = false
        inspect.frame(view) // cache the view for sporefall reads (+ client event harvest)
        if (view.level !== currentLevel) {
          currentLevel = view.level
          renderer.setLevel(view.level)
          couch.arrive()
        }
        const localIds = new Set(padIds)
        if (view.self?.playerCtl) localIds.add(view.self.playerCtl.playerId)
        if (view.self) {
          const { lead, others, here } = crowd(view.entities, localIds, view.self, watching, standIn)
          const at = ({ id, pos, prevPos }: Seen): Spot => ({ id, x: prevPos.x + (pos.x - prevPos.x) * alpha, y: prevPos.y + (pos.y - prevPos.y) * alpha })
          const { unit, zoomTarget, home } = renderer.camera
          const glass = { w: renderer.app.screen.width / unit, h: renderer.app.screen.height / unit, zoom: zoomTarget, ...(zoomTarget === home && { usual: ZOOM_DEFAULT }) }
          const { x: px, y: py, zoom } = couch.look(at(lead), others.map(at), glass, dt, renderer.camera.steady)
          renderer.camera.stepBack(zoom)
          lids.show(here ? 0 : seat.dark)
          if (seat.cut && !here) renderer.camera.snapTo(px, py)
          // Objective focus: while live, the camera glides to the link target and
          // back (focusPanRate < normal → an animated pan, and a cut only for whoever
          // asked for a steady picture). The focus
          // dies on its own timer, when the player moves, or if the target despawns.
          const focusPos = focus ? resolveLink(focus.target, view.entities) : undefined
          focus = tickFocus(focus, dt, view.self.pos, focusPos)
          const rate = focusPanRate(focus)
          if (focus) {
            const t = focusCameraTarget(focus, { x: px, y: py }, focusPos)
            renderer.camera.follow(t.x, t.y, dt, rate)
          } else {
            renderer.camera.follow(px, py, dt, rate)
          }
        }
        // Controller zoom: held zoom buttons multiply the zoom target (view-only,
        // centre-anchored). Before draw so this frame's camera already eases
        // toward the new target.
        padZoom?.update(dt)
        plates.update(view, cameraSource()) // before anybody writes: it has to look at the page
        const followed = view.self?.playerCtl?.playerId
        const useBy = (slot: number): string | undefined => (slot === followed ? useKey(vis, caps, pads, slot) : padUseKey())
        const use = useSigns.update(view, useBy, menuOpen() || renderer.settingsUi.isOpen())
        renderer.setUseSigns(use.signs, useBy)
        renderer.draw(view, alpha, dt)
        hud.update(view)
        vis = stepVisibility(vis, {
          padJoined: anyPadActive(pads),
          padActivity: anyPadProducing(pads),
          touchActivity: touchSeen,
          mouseActivity: own?.mouse?.stirred(),
        })
        const touched = touchSeen
        touchSeen = false
        // Whose hands hold the game, for hints they can use.
        const me = view.self
        const leftHanded = renderer.leftHanded()
        touch?.setLeftHanded(leftHanded)
        const held = touch?.held() ?? { walk: false, shoot: false }
        const covered = menuOpen() || renderer.settingsUi.isOpen() || stateReplay?.active
        const inRun = !covered && !view.gameOver
        if (own && own.inRun !== inRun) borrowKeys((own.inRun = inRun))
        const upright = inRun && !!me && !me.dead && !me.playerCtl?.downed
        const handsFree = upright && !!own && ((own.walking && !held.walk) || (own.firing && !held.shoot))
        const hands = whoseHands({ tick: view.tick, vis, touched, handsFree })
        // Floor draft: one card row shared by every LOCAL player still holding a
        // hand (the keyboard/touch player plus joined pads); remote peers pick on
        // their own screens.
        const draft = localDraft(view.entities, localIds, view.self, answered.until(view.runEpoch, view.tick), view.restless, !view.noNewDeal)
        bare(inRun && (!draft.offer || !!draft.inPlay))
        // The menu and the run-over screen own the moment: cards over either would
        // bury the only buttons that work (a paused sim takes no pick).
        draftScreen.update(
          menuOpen() || view.gameOver ? null : draft.offer,
          draft.seats.map((seat) => {
            const on = seat.mine && hands ? hands : padIds.has(seat.playerId) ? 'pad' : 'thumbs'
            return on === 'thumbs' ? seat : { ...seat, dealKey: dealButton(on) }
          }),
          handSecondsLeft(draft.until, view),
          draft.inPlay ? 'strip' : 'full',
          handTitle(view, localIds, draft.opening),
          cardHint(cardHands(draft.seats, me?.playerCtl?.playerId, padIds, hands), takeButton()),
        )
        // Their hand is on a mouse only while nothing covers the fight and they have not
        // joined with a controller: then its button is a trigger, and a ring marks its aim.
        const playing = upright && !me.playerCtl?.draft
        const mySlot = me?.playerCtl?.playerId
        own?.mouse?.frame(playing, mySlot !== undefined && pads.some((p) => p.slot === mySlot))
        aimRing.update(playing ? own?.mouse?.sight() : undefined)
        choosingTag.update(view, localIds, menuOpen() || renderer.settingsUi.isOpen() ? undefined : cameraSource())
        // Twin-stick aim reticles: one per joined pad with a deflected right stick,
        // anchored to that pad's player entity. Presentation only.
        const anchors: ReticleAnchor[] = []
        for (const e of view.entities)
          if (e.playerCtl) anchors.push({ pos: e.pos, playerId: e.playerCtl.playerId, dead: e.dead })
        renderer.setReticles(padAimReticles(pads, anchors))
        const feels = !covered && !document.hidden
        renderer.setPads(feels ? inHand(pads, navigator.getGamepads?.() ?? [], { slot: mySlot, busy: !!own && (own.walking || own.firing) }) : [], view.gameOver)
        // Exposed-but-unjoined pad: nudge the player that any input joins.
        showPadHint(pads.some((p) => p.slot === null))
        touch?.setVisible(sticksVisible(vis, caps) && !watching)
        touch?.update(view, use.intent)
        // Nobody can walk until they have found out how: show it until they have.
        if (own && me) {
          const { x, y } = me.pos
          const mine = hands === 'thumbs' ? held : { walk: true, shoot: true }
          const cooldown = simWorld() ? me.combat?.cooldown : undefined // a guest's is always 0
          const news = lessons.see({
            tick: view.tick,
            hands,
            playing,
            walking: own.walking && mine.walk,
            firing: own.firing && mine.shoot,
            x,
            y,
            cooldown,
          })
          if (news) saveDone(lessons.done)
          const picture = (step: Step): string | undefined =>
            step === 'walk' ? renderer.entityThumb('player') : me.combat && renderer.weaponThumb(me.combat.weapon)
          const cam = { ...cameraSource(), ...cameraRect(view.level, x) }
          firstSteps.update({ hands, playing, held, leftHanded, picture, at: me.pos, cam })
          // Then what else they can do: not while they still learn to walk, and not to
          // thumbs, who have a button for each.
          const on = buttonsOf(vis, caps, pads, mySlot)
          const able = on === 'pad' || (on === 'keys' && lessons.done.keys.walk && lessons.done.keys.shoot) ? on : undefined
          const say = tricks.see({
            ...trickMoment(me, view.tick, view.entities, view.level),
            hands: able,
            playing,
            can: (trick) => !ofTheHide && !!able && trickKey(trick, able) !== undefined,
            shown: lineShown,
          })
          const down = view.entities.filter((e) => e !== me && e.playerCtl?.downed && !e.dead).map((e) => e.pos)
          ofTheHide = platesWord({ tick: view.tick, ...renderer.turnedMine(), free: playing && !say && down.length === 0 && !NEWS.some((who) => standsAt(uiMount, who)), shown: lineShown })
          lineShown = trickLine({ say, hands: able, words: ofTheHide, bodies: [me.pos, ...down], cam })
        }
        coop.update(view) // cache inventory so the pad can resolve weapon-cycle presses
        screens.update(view, menuShows(menuOpen(), view, sessionOver()), !view.gameOver && !!draft.offer && !draft.inPlay)
        missionPanel.update(view)
        commOverlay.update(view)
        overlay.update(pads)
        const paused = menuOpen()
        sight.frame(paused)
        if (!paused) cameBack = undefined // they are in it again
        crew = new Set(view.entities.flatMap((e) => (e.playerCtl && !e.dead ? [e.playerCtl.playerId] : [])))
        if (canPause && byHand) batteries.frame(coop.dark(), crew, paused)
        pauseOverlay.update(paused, view)
        // Same visibility rule as the overlay itself: gone while the pause menu
        // is up (Resume owns that), gone on death/game-over (that screen does).
        pauseBtn.style.display = paused || view.gameOver || (view.self?.dead && !menuGate.seated) ? 'none' : 'block'
        // Tell the updater where the player is, so a downloaded build can swap
        // itself in at a moment that costs nothing (src/app/updatePolicy.ts). The
        // floor-change window is held open for the length of the "FLOOR n" banner
        // rather than a single frame, so a download that lands mid-floor doesn't
        // have to wait for the next one. `anchors` is the player list this frame
        // already built for the aim reticles — peers only count on a networked
        // session, where reloading would take the others down with us.
        if (lastFloor === undefined) lastFloor = view.floor
        else if (view.floor !== lastFloor) {
          lastFloor = view.floor
          floorFrames = FLOOR_TRANSITION_FRAMES
        } else if (floorFrames > 0) floorFrames--
        updates.reportMoment(
          momentOf({
            leaving,
            runOver: restartAffordance(view).visible,
            floorChanging: floorFrames > 0,
            kept: !!persister?.down,
            paused,
          }),
          // Bodies do not say who is there: whoever is dead for good still looks on.
          networked ? Math.max(1, anchors.length - 1) : 0,
        )
        const hide = playing && !own?.mouse?.arrow()
        if (hide !== cursorHidden) {
          appMount.style.cursor = hide ? 'none' : ''
          cursorHidden = hide
        }
      },
      (err) => {
        const noted = noteFrameError(frameErrors, frameErrorMessage(err))
        frameErrors = noted.state
        if (noted.log) console.error('[frame] uncaught error — the loop keeps running:', err)
        showFrameError(frameErrorBannerText(frameErrors))
        // Drop the sim backlog this frame never worked off. `acc` is only spent
        // inside the fixed-step loop above, so a throw before it drains leaves the
        // time owed to pile up — and a fault that clears after a few seconds would
        // then be paid off as one enormous catch-up burst, freezing the device for
        // real. Losing the skipped time is the cheaper failure.
        acc = 0
      },
      () => nextFrame(frame),
      draw,
    )
    if (whole) frameErrors = noteFrameOk(frameErrors)
  }
  requestAnimationFrame(frame)
}

void boot().then(failures.forget, (err: unknown) => {
  // The run never started, so there is only a blank page behind this.
  const why = frameErrorMessage(err)
  // A part of the game that would not import: a deploy removed it, or the
  // browser kept the page the host answered in its place.
  const script = /imported module|module script/i.test(why) ? `${location.origin}${import.meta.env.BASE_URL}assets/` : ''
  const say = (): void => {
    showBootError(document.getElementById('ui')!, `The game could not start. ${why}`, () => {
      failures.forget()
      starting.__bootRetry(script)
    })
    if (failures.mayGoOn()) letRepairIn()
  }
  if (script) starting.__bootAnew(say)
  else say()
  throw err
})
