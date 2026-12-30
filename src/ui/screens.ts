import { createEventReader } from '../app/eventLog'
import { eyesOf, type RenderView, type Watched } from '../app/session'
import { forWhom, seatOf, seatsHere } from '../app/sofa'
import { STEADY } from '../app/steady'
import { cameraRect, onViewerStorey } from '../game/stairs'
import { routToast } from '../render/groupBeatsModel'
import { themeDisplayName } from '../render/themeState'
import { alarmNews } from './alarmNews'
import { downedText, getsUp, untilWhen } from './downedModel'
import { BOSS_CARD_MS, bossBar, bossRevealName, latchBossId, playerOutOfFight } from './bossModel'
import { arrowAnchor, bossBody, boxAround, locatorMarkers, meets, ownBody, playerLabel, stepAside, type Box, type CameraState, type LocatorMarker, type Teammate } from './locatorModel'
import { CORNER_REACH, markUiChrome, widenTap } from './chrome'
import { createSeatBar } from './seatBar'
import { cardsAtTheFoot, hudBoxes, markGlassEdges, markHudBox, markLooseBox, NEWS, RUN_OVER_TEXT, RUN_OVER_TITLE, shortStage, stand, standsAt, TOP_COLUMN_WIDTH, underNews } from './hudRoom'
import { CARD_WIDTH, createLoadoutPanel, RUN_OVER_BOX, type WeaponThumb } from './loadoutPanel'
import { createGunMemory } from './gunMemory'
import { createEssences, ESSENCE_LOOK, ESSENCE_MS } from './essence'
import { FOUND_TICKS } from './plateModel'
import { SIM_RATE, type EntityId } from '../game/types'
import { buildLoadout, foundWords } from './loadoutModel'
import { installGamepadMenuNav, MENU_CONFIRM_BUTTONS, PAD_A } from './gamepadMenu'
import { onStage } from './orientation'
import { menuMayOpen } from './pauseOverlay'
import { clearOf, gapIn, middleIn } from './toastSpot'
import { NEWS_BOTTOM, NEWS_LINE, NEWS_SIZE, NEWS_WIDTH, pastThem } from './bigNews'
import { SEE_AGAIN } from './reelScreen'
import { createReviveDial } from './reviveDial'
import { createHourglass } from './hourglass'
import { createStartOverAsk } from './startOver'
import { createTwoPressGroup, MAIN_MENU_ARMED_LABEL, MAIN_MENU_LABEL } from './twoPress'
import { ANNOUNCE_MS, isPack, modifierKey, modifierStripText, modifierToast } from './modifierModel'
import { createKeycardNews } from './keycardNews'
import { createSealHint } from './sealHintModel'
import { createWorldHint } from './worldHintModel'
import type { DepthLog } from './deepest'
import { createFallReader } from './whatGotYou'
import { createCrewLast, createStands } from './crewLast'
import { createWhatGotYouPanel } from './whatGotYouPanel'
import { createWentBeforePanel } from './wentBefore'
import { unsealedText } from './missionModel'
import { namedIn, wearColours } from './theirColours'
import { say } from './say'

/** Five seconds after the cards are down, everybody has seen where they are. */
const STALE_FLOOR_TICKS = 150

export interface Screens {
  /** `covered`: a menu is open over it all. `cards`: a hand lies over it all, and
   * nobody at this screen is back in the fight yet. */
  update(view: RenderView, covered?: boolean, cards?: boolean): void
  /** Something on the run-over card has been asked and not answered. */
  readonly asking: boolean
  /** The end of this run can be seen again (app/lastSeconds.ts), or no longer. */
  offerReel(watch: (() => void) | undefined): void
}

/** Why the restart overlay is up (drives its heading), or null when it's down. */
export type RestartReason = 'gameOver' | 'downed' | 'dead'

export interface RestartAffordance {
  visible: boolean
  reason: RestartReason | null
}

/** When the restart overlay should be reachable. Beyond full game-over, it also
 * comes up the instant the LOCAL player is downed or dead — so a host/solo player
 * can restart the level immediately instead of waiting out the 30s bleed-out (#5).
 * Pure + exported so the visibility rule is unit-tested apart from the DOM. */
export const restartAffordance = (view: RenderView): RestartAffordance => {
  if (view.gameOver) return { visible: true, reason: 'gameOver' }
  const self = view.self
  if (view.watching) return { visible: false, reason: null } // the seat's own bar has what is needed (seatBar.ts)
  if (view.standIn) return { visible: false, reason: null } // somebody beside them is fighting in this picture (app/sofa.ts)
  if (self?.dead) return { visible: true, reason: 'dead' }
  if (self?.playerCtl?.downed) return { visible: true, reason: 'downed' }
  return { visible: false, reason: null }
}

/** Where a toast sits: in play, below the player and above the touch hotbar on a
 * phone; on the run-over screen, below its buttons; in the seat, above them and the
 * question they may ask. */
const TOAST_BOTTOM = 'min(150px, calc(max(50% - 130px, 44px) + var(--sf-safe-bottom, 0px)))'
/** From the middle of the screen, where the camera keeps you, to clear of your feet. */
const UNDERFOOT = 28
const TOAST_BOTTOM_RUN_OVER = 'calc(var(--sf-safe-bottom, 0px) + 8px)'
const TOAST_BOTTOM_SEATED = `max(${TOAST_BOTTOM}, calc(var(--sf-safe-bottom, 0px) + 84px))`

/** Where the run-over screen starts: just below the one-line mission chip. */
const RUN_OVER_TOP = 'calc(var(--sf-safe-top, 0px) + 62px)'

/** The green of "go": whatever it is on, on this screen, is what to wait for or press. */
const WAY_UP = '#7fd17f'

/** Overlay heading per reason: game-over is terminal ("YOU GOT ROLLED"); a downed/
 * dead player gets a lighter prompt that a restart is available right now. */
const RESTART_HEADLINE: Record<RestartReason, string> = {
  gameOver: 'YOU GOT ROLLED',
  downed: "YOU'RE DOWN",
  dead: 'YOU DIED',
}

/**
 * Read-only camera/screen state for the teammate locator's world→screen
 * projection. main.ts supplies it from the renderer without the locator ever
 * touching pixi. Omitted (undefined) in solo/tests → the on-screen markers just
 * don't render and only the (projection-free) edge arrows would show.
 */
export type CameraSource = () => Omit<CameraState, 'levelW' | 'levelH'>

const PASS_LABEL = 'Dare a friend'

/** Floor-change flash, the run-over overlay, and the co-op locator. All DOM.
 * (The mission readout moved into missionPanel.ts — the tappable chip/panel.) */
export const createScreens = (
  mount: HTMLElement,
  onRestart?: () => void,
  cameraSource?: CameraSource,
  /** "New map" — restart into a FRESH seed. Wired on host/solo; omitted on a
   * client (which can't drive the seed) so the button simply isn't shown. */
  onNewSeed?: () => void,
  /** Procedural weapon-art thumbnail provider for the loadout panel. */
  weaponThumb?: WeaponThumb,
  /** Abandon the run and go to the start menu. Host and client alike: for a
   * client it is the only way off this screen. */
  onMainMenu?: () => void,
  /** An entity's picture by art key (renderer.entityThumb), for what got you. */
  entityThumb?: (artKey: string) => string | undefined,
  /** Dead for good and watching: on to the next friend. */
  onNextFriend: () => void = () => {},
  /** How deep this phone has been. Absent in a run that a link made up. */
  depth?: DepthLog,
  /** Send a friend this station and the floor it ended on (yourTurn.ts). Resolves to what
   * there is to say about it. Absent where the run is not one's own to give. */
  onPass?: (floor: number) => Promise<string | undefined>,
): Screens => {
  markGlassEdges(mount)
  const banner = document.createElement('div')
  banner.dataset.role = 'banner'
  banner.style.cssText =
    `position:absolute;bottom:calc(${NEWS_BOTTOM} - var(--sf-news-down, 0px));left:50%;transform:translateX(-50%);width:max-content;max-width:${NEWS_WIDTH};` +
    `color:#ffd76a;font:800 ${NEWS_SIZE}/${NEWS_LINE} system-ui;` +
    'text-shadow:0 2px 6px #000;pointer-events:none;opacity:0;text-align:center;text-wrap:balance'
  mount.appendChild(banner)

  const overlay = document.createElement('div')
  markUiChrome(overlay) // press-exempt UI chrome (chrome.ts)
  // KNOWN HAZARD — this overlay carries NO z-index, so it stacks at 0 while the
  // in-game HUD layers sit at 55..72 (pad hint 55, locator 65, boss bar 66,
  // inspect card 69, boss card 70, pause 71, mission chip 72). Every one of them
  // therefore paints ON TOP of the YOU DIED scrim. The boss bar and entrance
  // card are gated off in code below (bossModel.playerOutOfFight), which is what
  // fixes the reported bug; the REST of that list is still unguarded, and the
  // next HUD element added will inherit the same fault by default.
  // The mission chip, the modifier strip and toasts get their own room instead:
  // the padding keeps this screen's content between them, and the loadout panel
  // gives up height (it scrolls) where a phone has too little.
  // Raising this to ~80 is the general fix and is deliberately NOT done here:
  // it would also put the death screen above the PAUSE overlay (71), which is a
  // separate interaction to think through and test. Do it in its own change.
  overlay.style.cssText =
    // A box the gun card can ask how much room there is (loadoutPanel.ts).
    `container:${RUN_OVER_BOX} / size;` +
    'position:absolute;inset:0;background:#000a;display:none;flex-direction:column;align-items:center;' +
    'justify-content:center;color:#eee;font:16px system-ui;pointer-events:auto;text-align:center;gap:clamp(6px, 2%, 12px);' +
    `--sf-run-over-top:${RUN_OVER_TOP};padding:var(--sf-run-over-top) 8px calc(var(--sf-safe-bottom, 0px) + 36px)`
  overlay.innerHTML = `
    <div id="headline" style="flex:none;font:800 ${RUN_OVER_TITLE} system-ui;color:#e0483f">YOU GOT ROLLED</div>
    <div id="stats" style="flex:none;text-wrap:balance;font-size:${RUN_OVER_TEXT}"></div>
    <div id="loadoutHost" style="display:grid;grid-template:minmax(0,1fr) / minmax(130px,1fr) minmax(0,${CARD_WIDTH}) minmax(130px,1fr);
      column-gap:16px;width:100%;min-height:0"></div>
    <div id="btnRow" style="flex:none;display:flex;gap:10px;flex-wrap:wrap;justify-content:center">
      <button id="restart" style="font:600 16px system-ui;padding:10px 26px;border-radius:8px;border:0;
        background:#7fd17f;color:#0b0b12;cursor:pointer">Run it back</button>
      <button id="newseed" style="font:600 16px system-ui;padding:10px 26px;border-radius:8px;border:1px solid #ffd76a;
        background:#1b1e28;color:#ffd76a;cursor:pointer">🎲 New map</button>
    </div>
  `
  mount.appendChild(overlay)
  const headline = overlay.querySelector<HTMLElement>('#headline')!

  // The gun + mods readout, shared with the pause overlay's copy in main.ts.
  const loadout = createLoadoutPanel(weaponThumb, true)
  loadout.el.style.gridColumn = '2'
  loadout.el.style.gridRow = '1'
  loadout.el.style.maxWidth = '100%'
  const middleRow = overlay.querySelector<HTMLElement>('#loadoutHost')!

  const reviveDial = createReviveDial()
  const readFall = createFallReader()
  const readStands = createStands()
  const crewLast = createCrewLast(weaponThumb, entityThumb)
  const whatGotYou = createWhatGotYouPanel(entityThumb)
  const wentBefore = createWentBeforePanel(entityThumb)
  middleRow.append(reviveDial.el, wentBefore.el, loadout.el, whatGotYou.el, crewLast.el)

  const stats = overlay.querySelector<HTMLElement>('#stats')!
  const btnRow = overlay.querySelector<HTMLElement>('#btnRow')!
  const quitGroup = createTwoPressGroup()
  const startOver = createStartOverAsk(btnRow, stats, () => quitGroup.disarmAll())
  const newseedBtn = overlay.querySelector<HTMLButtonElement>('#newseed')!
  if (onNewSeed) {
    startOver.wire(newseedBtn, onNewSeed)
  } else {
    // Client (or no seed authority): New map isn't ours to drive.
    newseedBtn.style.display = 'none'
  }

  // NOTE: the old fixed-position "exit compass" that lived here is gone — it
  // did no world→screen projection (window-pinned bottom-centre, even with the
  // exit visibly on screen). The exit objective now runs through the SAME
  // pointMarker machinery as the mission target (missionPanel.ts): on-screen
  // caret over the exit tile, canvas-bounds edge arrow with true bearing when
  // it is off-screen.

  // Co-op teammate locator (issue #34): a DOM overlay of per-teammate markers.
  // Off-screen teammates get an edge-pinned rotating ➤ with a distance readout;
  // on-screen ones get a coloured name caret so players stay distinguishable.
  // Elements are pooled by playerId so we position, not rebuild, each frame.
  const locator = document.createElement('div')
  locator.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:65'
  mount.appendChild(locator)
  const locatorEls = new Map<number, LocatorEl>()

  const restartBtn = overlay.querySelector<HTMLButtonElement>('#restart')!
  /** You are down and will be up again. Then that is what is lit, the words and the dial,
   * and no button: the green one looks like the way up, and it is the way out. */
  let rising = false
  const light = (up: boolean): void => {
    if (up === rising) return
    rising = up
    stats.style.color = up ? WAY_UP : ''
    stats.style.fontWeight = up ? '700' : ''
    reviveDial.el.style.filter = up ? `drop-shadow(0 0 7px ${WAY_UP})` : ''
    if (onRestart) Object.assign(restartBtn.style, up ? unlit : lit)
  }
  const look = ({ style: { background, color, border } }: HTMLElement) => ({ background, color, border })
  const [lit, unlit] = [look(restartBtn), look(newseedBtn)]
  if (onRestart) {
    // Host/solo own "play again": rebuild the run in place — NO page reload, so a
    // co-op BLE connection survives and clients resume over the same link.
    startOver.wire(restartBtn, onRestart)
  } else {
    // Client: the host drives the restart; a fresh GameStart arrives over the link. It
    // stands there once the run is over (update). Until then they wait for a friend, or
    // for the clock, and not for the host.
    restartBtn.textContent = 'Waiting for the host…'
    restartBtn.disabled = true
    restartBtn.style.cursor = 'default'
    restartBtn.style.background = '#3a3a44'
    restartBtn.style.color = '#d5d7e0' // a browser writes a disabled button in the colour of its own dark
  }
  // Controller support on the run-over overlay: a gamepad-only player can move
  // between "Run it back" / "New map" and confirm. The nav loop lives for the
  // overlay's lifetime; it idles cheaply while the overlay is hidden (its buttons
  // report no offsetParent) and skips the disabled/hidden client variants.
  // Main menu ends the run for everyone at this table, so it takes two presses
  // (twoPress.ts) like the pause menu's copy. A host with a friend still up is asked
  // instead (startOver.ts): it ends the room for them, not only the run.
  const mainMenuBtn = document.createElement('button')
  if (onMainMenu) {
    mainMenuBtn.textContent = MAIN_MENU_LABEL
    mainMenuBtn.dataset.role = 'gameover-main-menu'
    mainMenuBtn.style.cssText = newseedBtn.style.cssText
    mainMenuBtn.style.display = ''
    quitGroup.wire(mainMenuBtn, MAIN_MENU_ARMED_LABEL, onMainMenu, onRestart && (() => startOver.leave(mainMenuBtn, onMainMenu)))
    btnRow.appendChild(mainMenuBtn)
  }
  /** Under the gear: beside it is where a host reads how the friends are connected. */
  const seeAgain = document.createElement('button')
  seeAgain.dataset.role = 'see-again'
  seeAgain.textContent = SEE_AGAIN
  seeAgain.style.cssText =
    'position:absolute;right:calc(var(--sf-safe-right, 0px) + 10px);top:calc(var(--sf-safe-top, 0px) + 52px);height:34px;padding:0 13px;' +
    'border-radius:8px;border:1px solid #ffd76a;background:#1b1e28;color:#ffd76a;font:600 14px system-ui;white-space:nowrap;cursor:pointer;display:none'
  widenTap(seeAgain, CORNER_REACH.under)
  markHudBox(seeAgain, 'corner')
  overlay.appendChild(seeAgain)
  let watchReel: (() => void) | undefined
  seeAgain.addEventListener('click', () => watchReel?.())
  const passBtn = document.createElement('button')
  passBtn.dataset.role = 'gameover-pass'
  passBtn.style.cssText = newseedBtn.style.cssText
  passBtn.style.display = 'none'
  let endedOn = 0
  if (onPass) {
    newseedBtn.after(passBtn)
    let passing = false
    passBtn.addEventListener('click', () => {
      if (passing) return // the sheet is up
      passing = true
      void onPass(endedOn).then((words) => {
        passing = false
        if (words) say(passBtn, words)
      })
    })
  }
  const seat = createSeatBar(mount, btnRow, onNextFriend)
  /** The seat, while its bar is up. A friend on this very screen is playing with the
   * controller. */
  let seated: Watched | undefined
  /** A menu lies over this screen, and has the controller to itself. */
  let beneath = false
  installGamepadMenuNav(() => seated?.beside ? [] : [[seeAgain], [seat.next, restartBtn, newseedBtn, ...(onPass ? [passBtn] : []), mainMenuBtn, ...startOver.answers]], {
    suppress: () => beneath,
    get confirmButtons() {
      return seen && menuMayOpen(seen) ? [PAD_A] : MENU_CONFIRM_BUTTONS
    },
    uninvited: () => true,
    // Nor on any of them for somebody who is about to get up: their thumb is still going.
    shy: (b) => b === mainMenuBtn || b === seeAgain || (rising && (b === restartBtn || b === newseedBtn)),
  })
  // Each on its own, not as one group: on a small phone the room that is left for
  // a teammate's arrow is beside the buttons, under the ends of the long line.
  for (const el of [headline, stats, loadout.el, btnRow]) markHudBox(el)

  /** Where an announcement stands, as laid out: measured when it is made, and when
   * the screen has changed under it (restandNews), not on every frame. A
   * browser puts an offset at the box's corner before the transform that centres it. */
  const standNews = (el: HTMLElement, who: (typeof NEWS)[number], up = 0.5): void => {
    const [w, h] = [el.offsetWidth, el.offsetHeight]
    stand(mount, who, w && h ? boxAround({ x: el.offsetLeft, y: el.offsetTop + h * (0.5 - up) }, { w: w / 2, h: h / 2 }) : undefined)
  }

  const printed = (who: (typeof NEWS)[number]): Box[] => {
    const words = standsAt(mount, who)
    return words ? [words] : []
  }
  /** Everybody who plays on this screen, where they are in the picture. The words have
   * their places round the middle of it; two of you are never both there, and one alone
   * is not when the deck ends and the camera stops. */
  let seen: RenderView | undefined
  const theGlass = (): CameraState | undefined => {
    const cam = cameraSource?.()
    const eyes = seen && eyesOf(seen)
    return cam && seen && eyes && { ...cam, ...cameraRect(seen.level, eyes.pos.x) }
  }
  const peopleHere = (): Box[] => {
    const cam = theGlass()
    return cam && seen ? seatsHere(seen).filter((e) => !e.dead).map((e) => ownBody(e.pos, cam)) : []
  }
  /** A friend with a phone of their own is in nobody's way, unless the words are about
   * them: whoever has read "P3 joined the run" looks for P3. */
  const whoIsMeant = (words: string): Box[] => {
    const [cam, slots] = [theGlass(), namedIn(words)]
    if (!cam || !seen || slots.length === 0) return []
    const here = seatsHere(seen)
    return seen.entities.filter((e) => slots.includes(seatOf(e)) && !e.dead && !here.includes(e)).map((e) => ownBody(e.pos, cam))
  }
  /** Big words stand where their style puts them, or `up` or down from there, past every
   * one of `people`. How far they went. */
  const stepPast = (el: HTMLElement, who: (typeof NEWS)[number], up: number, people: readonly Box[], since = 0): number => {
    const go = (down: number): void => {
      el.style.setProperty('--sf-news-down', `${down}px`)
      standNews(el, who, up)
    }
    go(0)
    const words = standsAt(mount, who)
    if (!words || people.length === 0) return 0
    const down = pastThem(words, people, [...hudBoxes(mount), ...printed('toast')], mount.offsetHeight, since)
    if (down !== 0) go(down)
    return down
  }
  /** Over the middle, or past whoever of you stands there. Looked up once for each
   * message: words that run from people are harder to read than words in their way. */
  let newsDown = 0
  const placeBanner = (since = 0): void => {
    newsDown = stepPast(banner, 'banner', 0, [...peopleHere(), ...whoIsMeant(banner.textContent ?? '')], since)
  }

  const hourglass = createHourglass()
  let bannerDone: (() => void) | undefined
  const hideBanner = (): void => {
    bannerDone?.()
    banner.style.opacity = '0'
    stand(mount, 'banner')
  }
  const showBanner = (text: string, ms = 2200): void => {
    const since = banner.style.opacity === '1' ? newsDown : 0
    banner.textContent = text
    banner.style.transition = 'opacity .4s'
    banner.style.opacity = '1'
    placeBanner(since)
    bannerDone?.()
    bannerDone = hourglass.after(ms, hideBanner)
  }
  /** YOU'RE DOWN is up, or what comes after it. */
  let runOver = false
  /** News of the floor. It has the middle of the screen, unless somebody else's title
   * is there, the boss's or your own: then it is told below, where the toasts are. */
  const tellFloor = (text: string): void => {
    if (runOver || bossCard.style.opacity === '1') showToast(text, 2200)
    else showBanner(text)
  }
  /** A title is about to stand where something is still being said. */
  const makeWay = (): void => {
    if (banner.style.opacity !== '1') return
    hideBanner()
    showToast(banner.textContent ?? '', 2200)
  }

  // Transient pickup toast (bottom-centre, see TOAST_BOTTOM) — e.g. "❄️ Cryo Rounds!" when you grab
  // a weapon-mod gem. Separate from the big centre banner so both can show at once.
  const toast = document.createElement('div')
  markLooseBox(toast)
  toast.dataset.role = 'toast'
  toast.style.cssText =
    `position:absolute;--sf-toast-bottom:${TOAST_BOTTOM};bottom:calc(var(--sf-toast-bottom) + var(--sf-toast-up, 0px));` +
    'left:50%;transform:translateX(-50%);color:#ffe08a;font:800 18px system-ui;' +
    'text-shadow:0 2px 6px #000;pointer-events:none;opacity:0;transition:opacity .3s;text-align:center;' +
    // A long line folds in two on a phone; nowrap ran it off both edges.
    'width:max-content;max-width:calc(100% - 24px);text-wrap:balance'
  mount.appendChild(toast)
  /** Low and in the middle; where something is there already, a step aside, or over it,
   * or, with no room under the player's feet, beside it. With cards there, over their
   * head. Across somebody, who walks on, sooner than across a friend's health or the
   * cards. The hint about a button can wait: it goes when its place is needed. Looked up
   * once for each. */
  const placeToast = (): void => {
    const put = (up: number, left = '50%', widest = 'calc(100% - 24px)'): void => {
      toast.style.setProperty('--sf-toast-up', `${up}px`)
      toast.style.left = left
      toast.style.maxWidth = widest
    }
    put(0)
    standNews(toast, 'toast', 0)
    const words = standsAt(mount, 'toast')
    if (!words || toastBottom === TOAST_BOTTOM_RUN_OVER) return
    const news = [...printed('banner'), ...printed('boss-card')]
    const hud = [...hudBoxes(mount), ...news]
    const taken = [...hud, ...peopleHere()]
    const [w, h] = [mount.offsetWidth, mount.offsetHeight]
    const feet = h / 2 + UNDERFOOT
    const low = clearOf(words, w, taken, feet)
    const gap = low ? undefined : gapIn(w, feet, words.bottom, taken)
    if (gap) {
      put(0, '50%', `${gap.right - gap.left}px`)
      toast.style.left = `${middleIn(gap, toast.offsetWidth, w)}px`
    } else {
      // Over their heads is where the news is said. Only cards at the foot send it up there,
      // or the news itself, come down to their feet.
      const over = cardsAtTheFoot(mount) || news.some((b) => b.top > h / 2)
      const { up, aside } =
        low ??
        (over ? clearOf(words, w, taken, 0) : undefined) ??
        clearOf(words, w, hud, over ? 0 : feet) ??
        clearOf(words, w, [...hudBoxes(mount, mount.querySelector<HTMLElement>('[data-role=trick]') ?? undefined), ...news], feet) ?? { up: 0, aside: 0 }
      put(up, aside ? `${w / 2 + aside}px` : '50%')
    }
    standNews(toast, 'toast', 0)
  }
  let toastDone: (() => void) | undefined
  const hideToast = (): void => {
    toastDone?.()
    toast.style.opacity = '0'
    stand(mount, 'toast')
  }
  /** `under`: one quiet line more, for whoever has the time. */
  const showToast = (text: string, ms = 1800, under?: string): void => {
    toast.textContent = text
    if (under) {
      const line = document.createElement('div')
      line.dataset.role = 'essence'
      line.textContent = under
      line.style.cssText = ESSENCE_LOOK
      toast.append(line)
    }
    toast.style.opacity = '1'
    placeToast()
    toastDone?.()
    toastDone = hourglass.after(ms, hideToast)
  }

  // Why the world stands still, said for as long as it does: in the middle of the
  // screen, or under the buttons of the run-over screen. It waits for news that is
  // up already, and goes the moment the world moves, unless news has replaced it.
  let waitSign: { el: HTMLElement; words: string } | undefined
  const updateWaiting = (words: string | undefined, runOver: boolean): void => {
    const el = words ? (runOver ? toast : banner) : undefined
    if (waitSign && waitSign.el !== el) {
      if (waitSign.el.textContent === waitSign.words) (waitSign.el === toast ? hideToast : hideBanner)()
      waitSign = undefined
    }
    if (!words || !el || el.style.opacity === '1' || bossCard.style.opacity === '1') return
    ;(runOver ? showToast : showBanner)(words, Infinity)
    waitSign = { el, words }
  }
  // News of a friend's phone, each line said once. It waits its turn behind whatever
  // is up, and after five seconds of that it is no longer news. A newer line takes
  // the place of the last one, on the screen too.
  let crewHeard: number | undefined
  let crewToSay: string | undefined
  let crewStale: (() => void) | undefined
  let crewSign: { el: HTMLElement; words: string } | undefined
  const sayCrew = (words: string): void => {
    crewToSay = words
    crewStale?.()
    crewStale = hourglass.after(5000, () => (crewToSay = undefined))
  }
  const keycardNews = createKeycardNews()
  /** `under`: their cards or the menu lie over it. What is said there nobody reads, so it is
   * said, or said again, once they are put down, and does not grow old meanwhile. */
  const updateCrew = (view: RenderView, runOver: boolean, under: boolean): void => {
    const news = view.crewNews
    if (news && news.n !== crewHeard) sayCrew(news.text)
    crewHeard = news?.n ?? crewHeard
    const el = runOver ? toast : banner
    if (crewSign && (crewSign.el.style.opacity !== '1' || crewSign.el.textContent !== crewSign.words)) crewSign = undefined
    if (crewSign && crewSign.el !== el) {
      // Down in the middle of the line, or up again: it goes along.
      if (crewToSay === undefined) sayCrew(crewSign.words)
      ;(crewSign.el === toast ? hideToast : hideBanner)()
      crewSign = undefined
    }
    if (under && (crewToSay ?? crewSign)) sayCrew(crewToSay ?? crewSign!.words)
    if (under && crewSign) {
      ;(crewSign.el === toast ? hideToast : hideBanner)()
      crewSign = undefined
    }
    // Who has the card is news for as long as it takes, so it comes when all is quiet.
    const quiet = !under && crewToSay === undefined && el.style.opacity !== '1' && bossCard.style.opacity !== '1'
    crewToSay = keycardNews.update(view, quiet) ?? crewToSay
    if (crewToSay === undefined || under || bossCard.style.opacity === '1' || (el.style.opacity === '1' && !crewSign)) return
    ;(runOver ? showToast : showBanner)(crewToSay, 2600)
    wearColours(el)
    crewSign = { el, words: crewToSay }
    crewToSay = undefined
  }
  // The name of the floor. A crew that takes the stairs is dealt its cards in the
  // same breath, and "FLOOR 4" was said and gone underneath them. It is said to
  // whoever has put their cards down, and waits for news that is up already.
  // On a friend's phone the news comes first, then the picture that says whether they are
  // in the lift, and up to half a second later the number of the floor. Nobody is told how
  // deep they got by hearsay (deepest.ts), so it waits for all three.
  // `fresh`: it came with no cards, and goes over whatever is up.
  let floorToSay: { floor: number; words?: string; until?: number; fresh?: boolean } | undefined
  let floorSign: { floor: number; words: string } | undefined
  let floorRun: number | undefined
  /** The last floor of this run that was named to them, or is about to be. */
  let floorTold = 0
  const arriveOn = (floor: number): void => {
    if (floor <= floorTold) return
    floorTold = floor
    floorToSay = { floor, fresh: true }
  }
  /** What each of this run's crew is called, also when they are not there any more: who
   * shot whom is settled when everybody is dead. */
  const crewOf = new Map<EntityId, string>()
  const updateFloor = ({ tick, floor, self }: RenderView, cards: boolean, covered: boolean): void => {
    if (floorSign && (banner.style.opacity !== '1' || banner.textContent !== floorSign.words)) floorSign = undefined
    if (cards && floorSign) {
      hideBanner()
      floorToSay ??= floorSign
      floorSign = undefined
    }
    if (cards && floorToSay) floorToSay.fresh = false
    if (!floorToSay || cards || covered || !self || floor < floorToSay.floor) return
    if (floorToSay.fresh) return sayFloor(floorToSay)
    floorToSay.until ??= tick + STALE_FLOOR_TICKS
    if (tick > floorToSay.until) floorToSay = undefined
    else if (bossCard.style.opacity !== '1' && (banner.style.opacity !== '1' || waitSign?.words === banner.textContent)) sayFloor(floorToSay)
  }
  const sayFloor = ({ floor, words = depth?.nameOf(floor) ?? `FLOOR ${floor}` }: { floor: number; words?: string }): void => {
    tellFloor(words)
    floorSign = { floor, words }
    floorToSay = undefined
  }
  /** A turned phone or a resized window lays the words out anew. So does a hand of cards
   * that has lain over them and is down now, or has shrunk to a strip at the foot, or has
   * come up there out of nothing, for somebody has just sat down: one frame after that,
   * when the friends' plates have found their own places round it. A strip that goes makes
   * room, and nobody has to move for that. */
  let screenKey = ''
  let cardsWere = false
  let strip = { was: false, minded: false }
  const restandNews = (cards: boolean): void => {
    const key = `${window.innerWidth}x${window.innerHeight} ${cardsWere}`
    cardsWere = cards
    const cameUp = strip.was && !strip.minded
    strip = { was: cardsAtTheFoot(mount), minded: strip.was }
    if (key === screenKey && !cameUp) return
    screenKey = key
    if (banner.style.opacity === '1') placeBanner()
    if (toast.style.opacity === '1') placeToast()
    if (bossCard.style.opacity === '1') placeBossCard()
  }
  const sealHint = createSealHint(themeDisplayName)
  const worldHint = createWorldHint(themeDisplayName)

  // Floor modifier strip: a small line just under the mission chip. It reads out
  // the modifier in full when it takes hold, then shrinks to a live readout
  // (tide in, next pack). Top edge and pointer-transparent: never over the player.
  const modStrip = document.createElement('div')
  modStrip.dataset.role = 'floor-modifier'
  modStrip.style.cssText =
    'position:absolute;top:calc(var(--sf-safe-top, 0px) + var(--sf-boss-drop, 0px) + 62px);left:50%;transform:translateX(-50%);' +
    'color:#bfe6d6;font:700 12px system-ui;letter-spacing:.04em;text-shadow:0 1px 3px #000;text-align:center;' +
    `width:max-content;max-width:${TOP_COLUMN_WIDTH};box-sizing:border-box;` +
    'background:rgba(12,14,22,.45);border-radius:999px;padding:2px 10px;pointer-events:none;z-index:70;display:none;transition:opacity .3s'
  markHudBox(modStrip)
  mount.appendChild(modStrip)
  const packCss = document.createElement('style')
  packCss.textContent =
    '[data-pack]{animation:sporefall-pack 1.1s ease-out 1}' +
    `[${STEADY}] [data-pack]{animation-name:sporefall-pack-still}` +
    '@keyframes sporefall-pack{0%{transform:translateX(-50%) scale(1.4);color:#ffd76a}55%{transform:translateX(-50%) scale(1);color:#ffd76a}}' +
    '@keyframes sporefall-pack-still{0%,55%{color:#ffd76a}}' +
    '[data-boss-enters] [data-mission-chip]{opacity:0}'
  mount.appendChild(packCss)
  /** The floor on which a pack has been told of in words, and one that has just come. */
  let packToldOn = ''
  let packComes: string | undefined
  let packDone: (() => void) | undefined
  /** The first pack of a floor is told in words, and so is any that comes while the strip
   * is out of sight. The rest swell the strip. */
  const tellPack = (view: RenderView): void => {
    const words = packComes
    packComes = undefined
    if (!words) return
    const floor = `${view.runEpoch}:${view.floor}`
    const unseen = modStrip.style.display === 'none' || modStrip.style.opacity === '0'
    if (floor !== packToldOn || unseen) showToast(words)
    packToldOn = floor
    modStrip.dataset.pack = ''
    packDone?.()
    packDone = hourglass.after(1200, () => delete modStrip.dataset.pack)
  }
  let modKey = ''
  let modAnnounced: (() => void) | undefined
  let modAnnounce = false
  /** Is the strip under the big news? Measured once for each thing said, and again
   * when the strip has moved or says something else: not on every frame. */
  let stripKey = ''
  let stripUnder = false
  let stripNews: ReturnType<typeof standsAt>
  const underBanner = (): boolean => {
    const news = standsAt(mount, 'banner')
    if (!news || modStrip.style.display === 'none') return false
    const key = `${modStrip.textContent}|${mount.style.getPropertyValue('--sf-boss-drop')}`
    if (news === stripNews && key === stripKey) return stripUnder
    ;[stripNews, stripKey] = [news, key]
    const [w, h] = [modStrip.offsetWidth / 2, modStrip.offsetHeight / 2]
    return (stripUnder = meets(news, boxAround({ x: modStrip.offsetLeft, y: modStrip.offsetTop + h }, { w, h })))
  }
  const updateModifier = (view: RenderView): void => {
    const key = modifierKey(view.floor, view.modifier)
    if (key !== modKey) {
      modKey = key
      modAnnounce = true
      modAnnounced?.()
      modAnnounced = hourglass.after(ANNOUNCE_MS, () => (modAnnounce = false))
    }
    const text = modifierStripText(view.modifier, modAnnounce)
    if (modStrip.textContent !== text) modStrip.textContent = text
    // The boss's name is written across it: it waits out his introduction. And with the run
    // over it troubles nobody any more, and the cards of the last screen need the room.
    modStrip.style.display = text && !view.gameOver && bossCard.style.opacity !== '1' ? 'block' : 'none'
    // The big news only reaches it on a small phone, with a boss's bar above.
    modStrip.style.opacity = underBanner() ? '0' : '1'
    tellPack(view)
  }

  // ---- The BOSS: entrance card + pinned health bar ------------------------
  // Neither existed. The Alpha wore the mutant's sprite and died in under two
  // seconds, so a player could clear a dozen boss floors and truthfully say
  // they had never met a boss. The card is the "this is a boss" moment; the bar
  // is the "and it is still alive" moment that lasts the whole fight.
  const bossCard = document.createElement('div')
  bossCard.dataset.role = 'boss-card'
  bossCard.style.cssText =
    // Below the mission chip, which a boss's bar has pushed down: a small phone has
    // no third of the screen to spare above him.
    'position:absolute;top:calc(max(30%, calc(var(--sf-safe-top, 0px) + 112px)) + var(--sf-news-down, 0px));left:50%;transform:translate(-50%,-50%) scale(.85);color:#c98ae8;' +
    'letter-spacing:.04em;text-shadow:0 0 18px #a05ae0,0 3px 8px #000;pointer-events:none;' +
    'opacity:0;transition:opacity .35s,transform .35s;text-align:center;white-space:nowrap;z-index:70'
  mount.appendChild(bossCard)
  let bossCardDone: (() => void) | undefined
  /** Not across him it announces, nor across any of you. */
  const placeBossCard = (): void => {
    const cam = theGlass()
    const boss = seen?.entities.find((e) => e.id === bossId)
    stepPast(bossCard, 'boss-card', 0.5, [...peopleHere(), ...(cam && boss ? [bossBody(boss.pos, cam)] : [])])
  }
  /** While the big card stands, it alone says his name: his bar waits for its own, and a
   * goal that is about him steps aside. */
  const introduce = (name?: string): void => {
    for (const el of [bossNameEl, bossPhaseEl]) el.style.visibility = name ? 'hidden' : ''
    mount.toggleAttribute('data-boss-enters', !!name && !!seen && !seen.missionComplete && seen.missionText.toLowerCase().includes(name.toLowerCase()))
  }
  const showBossCard = (name: string): void => {
    introduce(name)
    // Between what hangs from the top of the smallest phone and the hair of whoever plays
    // there is one line, and that one is his name.
    const least = shortStage()
    bossCard.style.font = least ? '900 22px/1.1 system-ui' : `900 min(34px,${onStage('8vmin')}) system-ui`
    bossCard.innerHTML = name + (least ? '' : `<div style="font:700 14px system-ui;letter-spacing:.28em;color:#e8d5f5;opacity:.85;margin-top:4px">APEX PREDATOR</div>`)
    makeWay() // its door has just opened, and that is still being said
    bossCard.style.opacity = '1'
    bossCard.style.transform = 'translate(-50%,-50%) scale(1)'
    placeBossCard()
    bossCardDone?.()
    bossCardDone = hourglass.after(BOSS_CARD_MS, hideBossCard)
  }
  /** Drop the card NOW, cancelling its dwell timer.
   *
   * Not merely the timeout's body: the card lives 2.6s, so dying just after the
   * entrance leaves it hanging over the death screen (z-index:70 vs the
   * overlay's none) where it collides with YOU DIED into unreadable mush.
   * Suppressing the *reveal* is not enough — a card that is ALREADY up has to be
   * taken down. */
  const hideBossCard = (): void => {
    bossCardDone?.()
    introduce()
    bossCard.style.opacity = '0'
    bossCard.style.transform = 'translate(-50%,-50%) scale(.85)'
    stand(mount, 'boss-card')
  }

  // Top-centre health bar, clear of the notch and of the top-left player HUD.
  const bossHud = document.createElement('div')
  bossHud.dataset.role = 'boss-bar'
  bossHud.style.cssText =
    // --sf-safe-top: stage-space safe area (ui/orientation.ts) — follows the
    // rotation when the landscape-always fallback turns the stage.
    'position:absolute;top:calc(var(--sf-safe-top, 0px) + 10px);left:50%;transform:translateX(-50%);' +
    `width:min(${onStage('60vw')},340px);` +
    'display:none;flex-direction:column;align-items:center;gap:2px;pointer-events:none;z-index:66'
  bossHud.innerHTML = `
    <div id="bossName" style="font:800 13px system-ui;letter-spacing:.14em;color:#e8d5f5;text-shadow:0 1px 3px #000"></div>
    <div style="width:100%;height:9px;background:#1a0f22cc;border:1px solid #000;border-radius:4px;overflow:hidden">
      <div id="bossHp" style="width:100%;height:100%;background:linear-gradient(#c98ae8,#7a34b0);transition:width .18s"></div>
    </div>
    <div id="bossPhase" style="font:700 10px system-ui;letter-spacing:.1em;color:#d6b0ee;text-shadow:0 1px 3px #000"></div>
  `
  markHudBox(bossHud)
  mount.appendChild(bossHud)
  const bossNameEl = bossHud.querySelector<HTMLElement>('#bossName')!
  const bossHpEl = bossHud.querySelector<HTMLElement>('#bossHp')!
  const bossPhaseEl = bossHud.querySelector<HTMLElement>('#bossPhase')!
  let bossId: number | undefined
  let lastBossKey = ''
  let bossRunEpoch: number | undefined

  const updateBoss = (view: RenderView): void => {
    // A new run recycles entity ids, so the latch must not outlive its run.
    if (view.runEpoch !== bossRunEpoch) bossId = undefined
    bossRunEpoch = view.runEpoch
    // Take down an entrance card that was already up when the player went down.
    if (playerOutOfFight(view) && bossCard.style.opacity !== '0') hideBossCard()
    bossId = latchBossId(bossId ?? view.bossMet, view.events)
    const bar = bossBar(view, bossId, themeDisplayName('boss'))
    const key = bar ? `${bar.name}|${bar.hpFrac.toFixed(3)}|${bar.phaseLabel}` : ''
    if (key === lastBossKey) return
    lastBossKey = key
    // The mission chip and the modifier strip hang below the bar while it is up;
    // at their own height the chip covers the phase line.
    mount.style.setProperty('--sf-boss-drop', bar ? '24px' : '0px')
    if (!bar) {
      bossHud.style.display = 'none'
      return
    }
    bossHud.style.display = 'flex'
    bossNameEl.textContent = bar.name.toUpperCase()
    bossHpEl.style.width = `${bar.hpFrac * 100}%`
    // Phase 3 recolours the bar to red — the enrage is visible on the HUD, not
    // just in the boss's speed.
    bossHpEl.style.background =
      bar.phase === 3 ? 'linear-gradient(#e8746a,#a01f14)' : 'linear-gradient(#c98ae8,#7a34b0)'
    bossPhaseEl.textContent = bar.phaseLabel
  }

  let lastLocator = ''
  const updateLocator = (view: RenderView): void => {
    const cam = cameraSource?.()
    // Gather every OTHER player (whoever the camera is on is never located).
    const teammates: Teammate[] = []
    const eyes = eyesOf(view)
    if (eyes) {
      for (const e of view.entities) {
        if (!e.playerCtl || e === (view.standIn ?? view.self) || e.dead || e.playerCtl.playerId === view.watching?.slot) continue
        // A teammate on another storey is pointed at where they stand in plan
        // (their local position on OUR storey) with a ▲/▼ badge — never at the
        // gutter between atlas slots (stairs.ts onViewerStorey).
        const at = onViewerStorey(view.level, eyes.pos.x, e.pos)
        teammates.push({ playerId: e.playerCtl.playerId, x: at.x, y: at.y, downed: !!e.playerCtl.downed, choosing: !!e.playerCtl.draft, dz: at.dz })
      }
    }
    // Solo (no teammates) or no camera to project with → clear and bail cheaply.
    if (!eyes || !cam || teammates.length === 0) {
      if (lastLocator !== '') {
        lastLocator = ''
        for (const el of locatorEls.values()) el.root.remove()
        locatorEls.clear()
      }
      return
    }
    // OFF-SCREEN ONLY. A visible teammate is now marked in world space by the
    // ring at their feet (render/playerMarkerLayer.ts), which — unlike this DOM
    // caret, which was centred on the body — does not cover the character art it
    // is labelling. Keeping both would double-mark every visible player. The
    // edge arrow is still the right tool for someone you cannot see.
    const markers = locatorMarkers(eyes.pos, teammates, {
      ...cam,
      ...cameraRect(view.level, eyes.pos.x),
    }).filter((m) => !m.onScreen || m.dz !== 0) // off-storey: no feet ring to stand in for it
    
    // Cheap change-detection (like the HUD): skip DOM writes when nothing moved.
    const boxes = markers.length ? hudBoxes(mount) : []
    // On the smallest phone the run-over screen leaves no other room than what it greys out.
    const lit = markers.length && shownReason ? hudBoxes(mount, undefined, true) : boxes
    const print = markers.length
      ? [ownBody(eyes.pos, { ...cam, ...cameraRect(view.level, eyes.pos.x) }), ...['goal', 'mark', 'choosing'].flatMap((who) => standsAt(mount, who) ?? [])]
      : []
    const news = markers.length ? NEWS.flatMap((who) => standsAt(mount, who) ?? []) : []
    const key = markers
      .map((m) => `${m.playerId}:${m.label}:${m.choosing}:${m.onScreen ? 'o' : 'e'}${Math.round(m.sx)},${Math.round(m.sy)}:${m.angle.toFixed(2)}:${m.dist}:${m.color}`)
      .concat([...boxes, ...news, ...print].map((b) => `${b.left},${b.top},${b.right},${b.bottom}`))
      .concat(shownReason ?? '')
      .join('|')
    if (key === lastLocator) return
    lastLocator = key
    positionMarkers(locator, locatorEls, markers, cam, { hud: boxes, lit, print, hidden: (b) => underNews(mount, b) })
  }

  let shownReason: RestartReason | null = null
  let toastBottom = TOAST_BOTTOM
  let lastEventTick = -1
  const readEvents = createEventReader()
  const guns = createGunMemory()
  const essences = createEssences()
  let sawAt = ''
  return {
    get asking() {
      return startOver.line !== undefined || mainMenuBtn.dataset.armed !== undefined
    },
    offerReel(watch) {
      watchReel = watch
      seeAgain.style.display = watch ? '' : 'none'
    },
    update(drawn: RenderView, covered = false, cards = false): void {
      const view: RenderView = { ...drawn, events: readEvents(drawn) }
      guns.look(view)
      seen = view
      // What was said below the menu on another floor, or in a run that is no more, is old.
      const here = `${view.runEpoch} ${view.floor}`
      if (here !== sawAt && (covered || beneath)) for (const hide of [hideBanner, hideToast, hideBossCard]) hide()
      sawAt = here
      // Words wait for whoever is reading the menu, and do not shine through it.
      if (covered !== beneath) for (const el of [banner, toast, bossCard]) el.style.visibility = covered ? 'hidden' : ''
      beneath = covered
      hourglass.frame(covered)
      depth?.see(view)
      if (view.runEpoch !== floorRun) {
        floorToSay = undefined
        floorTold = 0
        crewOf.clear()
      }
      floorRun = view.runEpoch
      for (const { id, playerCtl } of view.entities) if (playerCtl) crewOf.set(id, playerLabel(playerCtl.playerId))
      // Restart affordance: up at game-over AND the moment the local player is
      // downed/dead, so they can bail the level without waiting out the bleed-out.
      const affordance = restartAffordance(view)
      runOver = affordance.visible
      restandNews(cards)
      if (!view.waiting) updateWaiting(undefined, false) // before the news, which may want its place
      updateBoss(view) // first: his name keeps clear of his bar, and of him
      if (view.tick !== lastEventTick) {
        lastEventTick = view.tick
        // Suppressed while the local player is out of the fight: in co-op a
        // teammate can trigger the entrance AFTER you go down, and the card
        // (z-index:70) would flash across your YOU DIED overlay.
        const revealed = bossRevealName(view.events, themeDisplayName('boss'))
        if (revealed !== undefined && !playerOutOfFight(view)) showBossCard(revealed)
        const alarms = view.events.flatMap((ev) => alarmNews(ev, view) ?? [])
        if (alarms.length) tellFloor(alarms.at(-1)!)
        for (const ev of view.events) {
          // `stationAlert` lands on the same tick as `missionComplete` and is
          // ordered after it, so the alert banner deliberately overwrites the
          // completion banner: "you won" is much less useful right now than
          // "every door just opened and the floor is coming for you".
          // These three are also the end of a boss's introduction.
          if (ev.type === 'missionComplete' || ev.type === 'stationAlert' || ev.type === 'floorChange') hideBossCard()
          if (ev.type === 'missionComplete') tellFloor('MISSION COMPLETE')
          else if (ev.type === 'stationAlert') tellFloor('STATION ALERT — GET TO THE LAUNCH BAY')
          else if (ev.type === 'floorChange') arriveOn(ev.floor)
          else if (ev.type === 'doorsReleased') tellFloor(unsealedText(ev.count))
          else if (ev.type === 'lockdown') {
            // The third lamp and the lock are one moment. The lock has the middle of
            // the screen, and what brought it down stands below, if that is free.
            if (alarms.length) showToast(alarms.at(-1)!, 2200)
            tellFloor('LOCKDOWN — THE LAUNCH BAY IS SEALED')
          }
          else if (ev.type === 'lockdownLifted') tellFloor('LOCKDOWN LIFTED — LAUNCH BAY OPEN')
          else if ((ev.type === 'modPickup' || ev.type === 'draftPick') && ev.byId === view.self?.id) {
            const gun = ev.maxed ? undefined : guns.before(view.self, ev.modId)
            // The others here read it on their own plates (plateModel.ts).
            if (ev.type === 'modPickup') {
              const { what, but, does } = foundWords(view.self, ev.modId, ev.maxed, gun)
              // What is in the way matters more than where it came from.
              const essence = but ? undefined : essences.of(view, ev.modId)
              const stands = does || but || essence ? (FOUND_TICKS * 1000) / SIM_RATE + (essence ? ESSENCE_MS : 0) : undefined
              showToast(forWhom(view, view.self, but ? `${what} — ${but}` : does ? `${what}: ${does}` : `${what}!`), stands, essence)
            }
          }
          const modToast = modifierToast(ev)
          if (modToast && isPack(ev)) packComes = modToast
          else if (modToast) showToast(modToast)
          const raidToast = routToast(ev)
          if (raidToast) showToast(raidToast, 2400)
        }
      }
      // Whoever joins a friend's run some floors down, or slept through the stairs, was told
      // of none: they read the name of the floor they wake on.
      if (view.snapshot && view.floor > 1) arriveOn(view.floor)
      updateFloor(view, cards, covered)
      const worldToast = worldHint.update(view)
      if (worldToast) showToast(worldToast, 3000)
      const sealToast = sealHint.update(view)
      if (sealToast) showToast(sealToast, 3000)
      updateLocator(view)
      updateModifier(view)

      reviveDial.update(view)
      const fall = readFall(view) // every frame: it counts the blows while you stand
      const stands = readStands(view, fall)
      wentBefore.update(view.gameOver && affordance.visible ? view.went : undefined, themeDisplayName)
      // With more than one of you here, a card for each stands where these two would.
      const together = crewLast.update(view.gameOver && affordance.visible ? stands : undefined, themeDisplayName, wentBefore.el.style.display === 'none')
      loadout.el.style.display = together ? 'none' : ''
      whatGotYou.update(affordance.visible && !together ? fall : undefined, {
        nameOf: themeDisplayName,
        selfId: view.self?.id,
        teammate: (id) => crewOf.get(id),
      })
      const bottom = affordance.reason ? TOAST_BOTTOM_RUN_OVER : view.watching ? TOAST_BOTTOM_SEATED : TOAST_BOTTOM
      if (bottom !== toastBottom) {
        toast.style.setProperty('--sf-toast-bottom', (toastBottom = bottom))
        if (toast.style.opacity === '1') placeToast()
      }
      if (affordance.reason !== shownReason) {
        shownReason = affordance.reason
        // For what else moves out of this screen's way (app/stateReplay.ts).
        mount.style.setProperty('--sf-run-over', affordance.reason ? '1' : '0')
        mount.toggleAttribute('data-run-over', !!affordance.reason)
        if (affordance.reason) {
          headline.textContent = RESTART_HEADLINE[affordance.reason]
          // Freeze the fallen player's gun + mods into the panel as it opens.
          loadout.update(buildLoadout(view.self))
          endedOn = view.floor
          say(passBtn, PASS_LABEL)
          const four = onPass && view.gameOver && view.mode !== 'casual'
          passBtn.style.display = four ? '' : 'none'
          // Four in a row on a small phone, too.
          for (const b of [restartBtn, newseedBtn, passBtn, mainMenuBtn]) b.style.paddingInline = four ? `min(26px, ${onStage('2.6vw')})` : '26px'
          overlay.style.display = 'flex'
          // At once: fading, it would shine through the title for half a second. The
          // world standing still, and a friend's news, move along by themselves.
          banner.style.transition = 'none'
          if (![waitSign?.words, crewSign?.words].includes(banner.textContent ?? '')) makeWay()
        } else {
          // Revived / fresh run began — drop back into play.
          overlay.style.display = 'none'
          quitGroup.disarmAll()
        }
      }
      if (view.waiting) updateWaiting(view.waiting, affordance.visible)
      const satThere = !!seated
      seated = view.gameOver || covered ? undefined : view.watching
      if (satThere && !seated) quitGroup.disarmAll() // one press on Main menu, and then the run began again
      seat.update(seated, seated && view.entities.find((e) => e.playerCtl?.playerId === seated!.slot), startOver.line, untilWhen(view))
      startOver.update(view, affordance.visible || !!seated)
      if (!onRestart) restartBtn.style.display = view.gameOver ? '' : 'none'
      updateCrew(view, affordance.visible, cards || covered)
      if (affordance.visible) {
        // Every frame: the clock runs, and teammates come, go down and get up.
        // A host, or a solo player, has the seconds at first hand. They can restart.
        light(getsUp(view))
        const next = view.gameOver ? undefined : downedText(view, onRestart ? view.self?.playerCtl?.downed?.bleedTicks : view.fallLeft)
        const scrip = stands.reduce((sum, { body }) => sum + (body.playerCtl?.cash ?? 0), 0)
        // The purse is what they did not spend on new deals, and a fall empties it.
        const line = startOver.line ?? next ?? [`Made it to floor ${view.floor}`, scrip > 0 ? `${scrip} scrip unspent` : [], depth?.epitaph(view.floor) ?? []].flat().join(' · ')
        if (stats.textContent !== line) stats.textContent = line
        // The strip may wrap, so it is measured.
        const strip = modStrip.offsetHeight
        const top = strip ? `${modStrip.offsetTop + strip + 6}px` : RUN_OVER_TOP
        if (overlay.style.getPropertyValue('--sf-run-over-top') !== top) overlay.style.setProperty('--sf-run-over-top', top)
        loadout.fit()
        whatGotYou.fit(middleRow.clientHeight)
        wentBefore.fit(overlay.clientHeight)
        crewLast.fit(overlay.clientWidth, overlay.clientHeight)
      }
    },
  }
}

/** Pooled DOM for one teammate marker: a rotating arrow glyph + a name/distance tag. */
interface LocatorEl {
  root: HTMLElement
  arrow: HTMLElement
  tag: HTMLElement
  /** The step aside it is taking, for another arrow's sake. */
  step?: { x: number; y: number }
}

/** What the teammates' arrows have to find room around. */
interface Around {
  hud: readonly Box[]
  /** Those of `hud` that must be kept clear whatever happens. */
  lit: readonly Box[]
  /** The goal's arrow, the words over a friend who is choosing, and the player's own body. */
  print: readonly Box[]
  hidden: (box: Box) => boolean
}

/** Build a fresh (detached) marker element; screens.ts pools these by playerId. */
const makeLocatorEl = (): LocatorEl => {
  const root = document.createElement('div')
  root.style.cssText =
    'position:absolute;left:0;top:0;display:flex;flex-direction:column;align-items:center;gap:0;' +
    'transform-origin:center;will-change:transform;font:800 12px system-ui;text-shadow:0 1px 3px #000;transition:opacity .2s'
  const arrow = document.createElement('div')
  arrow.textContent = '➤'
  arrow.style.cssText = 'font-size:26px;line-height:1;transition:transform .1s'
  const tag = document.createElement('div')
  tag.style.cssText = 'line-height:1;margin-top:1px;white-space:nowrap'
  root.append(arrow, tag)
  return { root, arrow, tag }
}

/**
 * Reconcile the pooled marker elements against the computed markers: create for
 * new teammates, drop for departed ones, and (re)position/paint the rest.
 *
 * These are OFF-SCREEN teammates only (the caller filters): a rotating ➤ with a
 * live distance readout, edge-pinned by screens.ts's projection. Teammates you
 * can actually see wear a world-space ring at their feet instead.
 */
const positionMarkers = (
  container: HTMLElement,
  pool: Map<number, LocatorEl>,
  markers: readonly LocatorMarker[],
  screen: { screenW: number; screenH: number },
  { hud, lit, print, hidden }: Around,
): void => {
  const live = new Set<number>()
  const taken: Box[] = [...print]
  // A friend who is down is found first, then the rest in their usual order, so
  // nobody's arrow changes places because somebody else's did.
  for (const m of [...markers].sort((a, b) => Number(b.downed) - Number(a.downed) || a.playerId - b.playerId)) {
    live.add(m.playerId)
    let el = pool.get(m.playerId)
    if (!el) {
      el = makeLocatorEl()
      container.appendChild(el.root)
      pool.set(m.playerId, el)
    }
    el.root.style.color = m.color
    el.root.style.zIndex = m.downed ? '2' : '1'
    // Rotate the ➤ toward them with a live world-distance readout.
    el.arrow.style.transform = `rotate(${m.angle}rad)`
    say(el.tag, `${m.label}${m.downed ? ' DOWN' : m.choosing ? ' CHOOSING' : ''} · ${m.dist}m`)
    // Placed last: the tag sets the size, and the size decides where it fits.
    const half = { w: el.root.offsetWidth / 2, h: el.root.offsetHeight / 2 }
    const edge = (clear: readonly Box[]): { x: number; y: number } => arrowAnchor(m.angle, screen.screenW, screen.screenH, half, clear)
    let clear = hud
    let own = m.onScreen ? { x: m.sx, y: m.sy } : edge(hud)
    if (!m.onScreen && lit !== hud && hud.some((b) => meets(b, boxAround(own, half)))) own = edge((clear = lit))
    const at = m.onScreen ? own : stepAside(own, m.angle, screen.screenW, screen.screenH, half, taken, clear, el.step)
    el.step = !at || at === own ? undefined : { x: at.x - own.x, y: at.y - own.y }
    if (!at) {
      el.root.style.opacity = '0'
      continue
    }
    const box = boxAround(at, half)
    taken.push(box)
    el.root.style.opacity = hidden(box) ? '0' : '1'
    // Centre the marker on its anchor point (translate off its own half-size).
    el.root.style.transform = `translate(${at.x}px, ${at.y}px) translate(-50%, -50%)`
  }
  for (const [id, el] of pool) {
    if (!live.has(id)) {
      el.root.remove()
      pool.delete(id)
    }
  }
}
