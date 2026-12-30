// The pause overlay: PAUSED, the gun+mods loadout, the reorderable wand strip,
// and the Resume / New map / Run it back / Refresh / Share state actions.
// DOM only. The session owns pause itself; this paints and dispatches.

import type { CardLine } from '../app/controllerOff'
import type { RenderView } from '../app/session'
import type { ShareResult } from '../app/stateShare'
import { weaponStack } from '../game/systems/inventory'
import { previewSwaps, type ModSwapQueue, type SwapQueues } from '../input/modSwapQueue'
import { MAX_PLAYERS } from '../net/types'
import type { SoundSwitch } from '../render/settingsPanel'
import type { HeldWith } from '../input/useKey'
import { markUiChrome } from './chrome'
import { createCrewGuns, CREW_CSS } from './crewGuns'
import { playerColor, playerLabel } from '../render/playerIdentity'
import { createLoadoutPanel, onWidePage, WIDE_CARD_PX, type WeaponThumb } from './loadoutPanel'
import { buildLoadout, inOrder } from './loadoutModel'
import { buildSequence } from './sequenceModel'
import { installGamepadMenuNav, PAD_A } from './gamepadMenu'
import { createKeyRow, KEY_ROW_CSS } from './keyRow'
import { FINGER_SCROLL } from './orientation'
import { createReadOn } from './readOn'
import { sendsIt } from './passOn'
import { createStartOverAsk } from './startOver'
import { createTwoPressGroup, MAIN_MENU_ARMED_LABEL, MAIN_MENU_LABEL } from './twoPress'
import { createSequenceStrip, stripChips } from './sequenceStrip'
import {
  initialShare,
  shareAction,
  shareButtonLabel,
  shareCopyRetried,
  shareFailed,
  shareStarted,
  shareStatusText,
  shareSucceeded,
  shareUrl,
  type ShareState,
} from './shareModel'

/** The death screen and the end of the run own the moment: no menu over either, unless
 * they watch a friend from there or somebody beside them plays on. */
export const menuMayOpen = (view: Pick<RenderView, 'gameOver' | 'self' | 'watching' | 'standIn'>): boolean =>
  !view.gameOver && (!view.self?.dead || !!view.watching || !!view.standIn)

/** Does an open menu show? `sessionOver`: the host is gone, and only this menu has a way out. */
export const menuShows = (open: boolean, view: Parameters<typeof menuMayOpen>[0], sessionOver: boolean): boolean =>
  open && (sessionOver || menuMayOpen(view))

/** Standard-mapping face buttons: A is the bottom one (gamepadMenu.ts), B the right one. */
const PAD_B = 1

/**
 * Best-effort clipboard write. Reports whether it actually landed instead of
 * swallowing the rejection, because the caller shows a different (and honest)
 * screen when it did not — see ui/shareModel.ts. Fails legitimately in an
 * insecure context, in a WebView that withholds the permission, and possibly
 * after a slow await has outlived the tap's transient user activation.
 */
const copyToClipboard = async (text: string): Promise<boolean> => {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false // `navigator.clipboard` may not even exist; the catch covers both
  }
}

/**
 * Layout, as a stylesheet with container queries for the same reason as the
 * start menu's (menu.ts): on a phone held upright the stage is turned, and only
 * the box itself knows how short it is.
 *
 * Tall box: one column, title, gun, wand strip, actions. A landscape phone has
 * no height for that. The actions used to take what they needed and leave the
 * gun a sliver nobody could read. So a short, wide box puts the gun and its
 * strip on the left, the title and the actions on the right, and the gun's card
 * scrolls in whatever height there is. The columns lie over the HUD there, so
 * what is behind them is blurred, as behind the draft hand.
 *
 * It opens below the one-line mission chip (72), which stays readable and
 * tappable, and covers what only matters while you move: the arrows (64, 65),
 * the boss bar (66), an inspect card (69), a floor banner (70).
 * Covered by e2e/pause-room.mjs across phone screens and desktop.
 */
const PAUSE_CSS = `
.sf-pause{position:absolute;inset:0;z-index:71;container-type:size;${FINGER_SCROLL};
  overscroll-behavior:contain;pointer-events:auto;text-align:center}
.sf-pause__inner{box-sizing:border-box;width:100%;height:100%;display:flex;flex-direction:column;align-items:center;gap:16px;
  justify-content:center;justify-content:safe center;
  padding:calc(var(--sf-safe-top,0px) + var(--sf-boss-drop,0px) + 62px) max(16px,var(--sf-safe-right,0px))
    max(12px,var(--sf-safe-bottom,0px)) max(16px,var(--sf-safe-left,0px))}
.sf-pause__gun,.sf-pause__side{display:contents}
.sf-pause__head,.sf-pause__pads,.sf-pause__room,.sf-pause__strip,.sf-pause__row,.sf-pause__note,.sf-pause__link{flex:none}
.sf-pause__head{order:-1;display:flex;align-items:center;justify-content:center;gap:12px;max-width:100%}
.sf-pause__title{font:800 40px system-ui;color:#fff;letter-spacing:6px;text-shadow:0 2px 8px #000}
.sf-pause__pads{order:-1;font:700 20px system-ui;color:#fff;margin-top:-6px;text-shadow:0 1px 4px #000;text-wrap:balance}
.sf-pause__pads small{display:block;font:500 15px system-ui;color:#cfd3e0;margin-top:3px}
.sf-pause__room{order:-1;font:600 14px system-ui;color:#cfd3e0;margin-top:-8px;min-height:30px;align-content:center;text-wrap:balance}
.sf-pause__room b{font:800 24px system-ui;color:#ffd76a;letter-spacing:4px;margin-left:6px;vertical-align:-3px}
.sf-pause__room i{font:600 14px system-ui;color:#ff7a7a;margin-left:6px}
.sf-pause .sf-pause__btn--send{position:relative;min-height:32px;padding:2px 14px;margin-left:8px;font-size:15px;vertical-align:1px;border-color:#4a4f60}
.sf-pause__btn--send::after{content:'';position:absolute;inset:-4px -7px -7px}
.sf-pause__card{flex:0 1 auto;min-height:120px;width:min(340px,100%);max-height:52cqh;overscroll-behavior:contain}
.sf-pause__strip{width:min(340px,100%);box-sizing:border-box;padding:8px 10px;border-radius:10px;background:#141822f2;
  text-align:left;color:#e7e7ee;font:12px system-ui}
.sf-pause__row{display:flex;gap:10px;flex-wrap:wrap;justify-content:center}
.sf-pause__btn{font:600 16px system-ui;padding:10px 24px;border-radius:8px;border:1px solid #ffd76a;background:#1b1e28;
  color:#ffd76a;cursor:pointer;touch-action:manipulation}
.sf-pause__btn--sound{flex:none;box-sizing:border-box;width:44px;height:44px;min-height:0;padding:0;font-size:20px;border-color:#4a4f60}
.sf-pause__btn--go{border-color:#7fd17f;background:#7fd17f;color:#0b0b12}
.sf-pause__note{font:500 13px system-ui;color:#cfd3e0;max-width:min(100%,540px)}
.sf-pause__link{font:500 13px ui-monospace,SFMono-Regular,Menlo,monospace;padding:9px 10px;border-radius:8px;
  border:1px solid #4a4f60;background:#11131b;color:#ffd76a;width:min(100%,540px);text-align:center;box-sizing:border-box}
@container (max-height:560px) and (min-width:480px){
  .sf-pause__inner{flex-direction:row;gap:14px;background:#06080e90;backdrop-filter:blur(2px)}
  .sf-pause__gun,.sf-pause__side{display:flex;flex-direction:column;align-items:center;gap:8px;min-width:0;max-height:100%}
  .sf-pause__gun{flex:0 1 340px}
  .sf-pause__side{flex:0 1 380px;box-sizing:border-box;padding:6px;${FINGER_SCROLL};overscroll-behavior:contain}
  .sf-pause__title{font-size:clamp(20px,8cqh,28px);line-height:1.1}
  .sf-pause__pads{font-size:18px;margin-top:-4px}
  .sf-pause__room{margin-top:-4px}
  .sf-pause__card{width:100%;min-height:0;max-height:none}
  .sf-pause__strip{width:100%}
  .sf-pause__row{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;width:100%}
  .sf-pause__btn{min-height:44px;padding:4px 6px;font-size:15px}
}
${onWidePage(`.sf-pause__gun{flex-basis:${WIDE_CARD_PX}px}`)}
${KEY_ROW_CSS}
@container (max-height:350px){.sf-pause .sf-keys{display:none!important}}
${CREW_CSS}`

const PAUSE_STYLE_ID = 'sf-pause-style'

const installPauseStyle = (): void => {
  if (document.getElementById(PAUSE_STYLE_ID)) return
  const style = document.createElement('style')
  style.id = PAUSE_STYLE_ID
  style.textContent = PAUSE_CSS
  document.head.appendChild(style)
}

/** The pause overlay: the big PAUSED title plus the shared gun+mods loadout
 * panel and the Resume / New map / Run-it-back / Refresh / Share-state actions.
 * `onResume` unpauses, `onNewSeed`/`onRestart`/`onRefresh`/`onShare` are wired only on
 * host/solo (undefined hides the button). Reachable via Escape, the pad's
 * Start button, or the ⏸ chrome button (main.ts — the only one of the three a
 * phone has). */
export interface PauseOverlay {
  update(paused: boolean, view: RenderView): void
}
export const createPauseOverlay = (
  mount: HTMLElement,
  actions: {
    onResume: () => void
    onNewSeed?: () => void
    onRestart?: () => void
    /** Abandon the run and go to the start menu. */
    onMainMenu?: () => void
    /** False when there is no run to go back to (a client whose host left):
     * Resume is hidden, so the cursor opens on Main menu. Read each frame. */
    canResume?: () => boolean
    /** The heading, read each frame. A net session's menu does not stop the
     * shared sim, so it is not "PAUSED", and a client's says why it opened. */
    title?: () => string
    /** True once the session itself is over (a client whose host left or whose
     * link died). The menu then shows even over the death or game-over screen,
     * which would otherwise wait for a host that is gone. Read each frame. */
    sessionOver?: () => boolean
    /** Which time they have come back to this menu from out of sight, 0 for never
     * (app/outOfSight.ts). Read each frame. */
    back?: () => number
    /** Why they are here, when the title does not say: whose controller has gone dark,
     * or is back (app/controllerOff.ts), or what the host gave as its reason
     * (app/whyOver.ts). Read each frame. */
    line?: () => CardLine | null
    /** The code of the online room this run is played in: a friend can come aboard
     * at any time, if somebody can still tell them where. */
    room?: string
    /** That code lets nobody in at the moment. */
    roomShut?: () => boolean
    /** Send it to a friend (passOn.ts). */
    onSendRoom?: () => Promise<string | undefined>
    /** The room is this phone's, so leaving ends the run for whoever is in it: with
     * friends aboard, Main menu asks first (startOver.ts). */
    ownsRoom?: boolean
    /** Save, fetch the newest build, go to the picker. `show` paints its status. */
    onRefresh?: (show: (text: string) => void) => void
    /** Whether a Refresh comes back to this run. If not, it asks first. */
    runKept?: () => boolean
    onShare?: (note?: string) => Promise<ShareResult>
    weaponThumb?: WeaponThumb
    /** What the game is played with at this screen, for the row that says which button
     * does what. Read each frame. */
    heldWith?: (view: RenderView) => readonly HeldWith[]
    /** The one switch for sound (render/settingsPanel.ts), within reach of a phone that
     * has just started talking in a quiet room. */
    sound?: SoundSwitch
    modSwaps?: ModSwapQueue
    /** Whoever plays on this very screen (crewGuns.ts): their queues, who sits beside the
     * first player, whose controller opened the menu, and whose a controller is. */
    crew?: {
      queues: SwapQueues
      beside: () => readonly number[]
      openedBy: () => number | undefined
      playerOf: (pad: number) => number | null | undefined
    }
  },
): PauseOverlay => {
  installPauseStyle()
  const box = (cls: string, ...kids: HTMLElement[]): HTMLElement => {
    const d = document.createElement('div')
    d.className = cls
    d.append(...kids)
    return d
  }
  const el = box('sf-pause')
  markUiChrome(el)
  el.dataset.role = 'pause-menu'
  el.style.cssText = 'display:none;background:#0009'
  const heading = box('sf-pause__title')
  heading.dataset.role = 'pause-title'
  const title = actions.title ?? (() => 'PAUSED')
  heading.textContent = title()
  const panel = createLoadoutPanel(actions.weaponThumb)
  // The card brings a size of its own, for the run-over screen; here the layout has the say.
  panel.el.classList.add('sf-pause__card')
  panel.el.style.width = panel.el.style.maxHeight = ''
  const readOn = createReadOn(panel.el)
  // Sequenced mods: the wand order, reorderable while paused. The sim is
  // stopped, so swaps queue and apply on the first tick after Resume; the strip
  // previews the queued order meanwhile. Touch and mouse tap two chips; a pad
  // taps them with A (see the controller nav below). In a net session nothing is
  // stopped: a swap is on its way at once, and shows when the host has made it.
  const swaps = actions.modSwaps
  let lastView: RenderView | undefined
  const order = <T>(mods: readonly T[]): T[] => previewSwaps(mods, swaps?.pending() ?? [])
  let gunSaid = ''
  /** The card above the strip, for the order the strip shows: what fires next, and how hard,
   * is what somebody moves them about for. */
  const paintGun = (): void => {
    const gun = lastView?.self && inOrder(lastView.self, order)
    const said = JSON.stringify([gun?.combat?.weapon, gun && weaponStack(gun)?.mods])
    if (said === gunSaid) return
    gunSaid = said
    panel.update(buildLoadout(gun))
  }
  const paintSeq = (): void => {
    const v = lastView
    seq.update(v && swaps && !actions.sessionOver?.() ? buildSequence(v.self, v.simTick ?? v.tick, order) : null)
    paintGun()
  }
  const seq = createSequenceStrip((a, b) => {
    swaps?.push(a, b)
    paintSeq()
  })
  seq.el.classList.add('sf-pause__strip')
  seq.el.style.marginTop = ''
  const crew = actions.crew
  const guns = crew && createCrewGuns(crew.queues, actions.weaponThumb)
  /** With somebody beside them everybody has a card, and the one long card goes. */
  const paintCrew = (view: RenderView): boolean => {
    const shared = !!guns && guns.update(view, crew.beside(), crew.openedBy()) > 1
    if (guns) guns.el.style.display = shared ? '' : 'none'
    panel.el.style.display = shared ? 'none' : ''
    if (shared) seq.update(null)
    return shared
  }
  const row = box('sf-pause__row')
  const room = box('sf-pause__room')
  room.dataset.role = 'pause-room'
  const code = document.createElement('b')
  code.textContent = actions.room ?? ''
  const shutNote = document.createElement('i')
  shutNote.textContent = 'no connection'
  const send = actions.onSendRoom && sendsIt(document.createElement('button'), actions.onSendRoom)
  if (send) send.className = 'sf-pause__btn sf-pause__btn--send'
  const roomLine = actions.room ? ['Room', code, ...(send ? [send] : [])] : []
  room.append(...roomLine)
  const pads = box('sf-pause__pads')
  pads.dataset.role = 'pause-pads'
  pads.setAttribute('role', 'status')
  pads.style.display = 'none'
  let padsSaid = ''
  const paintPads = (): void => {
    const line = actions.line?.() ?? null
    const said = JSON.stringify(line)
    if (said === padsSaid) return
    padsSaid = said
    pads.style.display = line ? '' : 'none'
    if (!line) return
    const who = line.who.map((slot) => {
      const b = document.createElement('b')
      b.textContent = playerLabel(slot)
      b.style.color = playerColor(slot)
      return b
    })
    const hint = document.createElement('small')
    hint.textContent = line.hint
    pads.replaceChildren(...who.flatMap((b, i) => (i > 0 ? [' and ', b] : [b])), who.length > 0 ? `: ${line.text}` : line.text, ...(line.hint ? [hint] : []))
  }
  const showShut = (shut: boolean): void => {
    if (shut === shutNote.isConnected) return
    code.style.opacity = shut ? '.35' : ''
    if (shut) code.after(shutNote)
    else shutNote.remove()
  }
  const speaker = actions.sound
  const soundBtn = document.createElement('button')
  soundBtn.className = 'sf-pause__btn sf-pause__btn--sound'
  soundBtn.dataset.role = 'pause-sound'
  /** The gear has the same switch: read each frame. */
  const paintSound = (): void => {
    const on = speaker?.on() ?? true
    if (soundBtn.getAttribute('aria-pressed') === `${on}`) return
    soundBtn.setAttribute('aria-pressed', `${on}`)
    soundBtn.setAttribute('aria-label', on ? 'Sound is on' : 'Sound is off')
    soundBtn.textContent = on ? '🔊' : '🔇'
  }
  paintSound()
  soundBtn.addEventListener('click', () => {
    speaker?.flip()
    paintSound()
  })
  const side = box('sf-pause__side', box('sf-pause__head', heading, ...(speaker ? [soundBtn] : [])), pads, room, row)
  el.appendChild(box('sf-pause__inner', box('sf-pause__gun', panel.el, seq.el, ...(guns ? [guns.el] : [])), side))
  const btn = (label: string, primary: boolean): HTMLButtonElement => {
    const b = document.createElement('button')
    b.textContent = label
    b.className = primary ? 'sf-pause__btn sf-pause__btn--go' : 'sf-pause__btn'
    return b
  }
  const resumeBtn = btn('Resume', true)
  resumeBtn.addEventListener('click', actions.onResume)
  row.appendChild(resumeBtn)
  // New map, Run it back and Main menu each end the run, so each takes two
  // presses (twoPress.ts). Closing the menu disarms them all.
  const runEnders = createTwoPressGroup()
  const twoPress = (role: string, label: string, armedLabel: string, act: () => void, instead?: () => boolean): HTMLButtonElement => {
    const b = btn(label, false)
    b.dataset.role = role
    runEnders.wire(b, armedLabel, act, instead)
    return b
  }
  // The question takes the room's line for its words, right over the buttons.
  const leaving = actions.ownsRoom ? createStartOverAsk(row, room, () => runEnders.disarmAll()) : undefined
  for (const b of leaving?.answers ?? []) {
    b.className = 'sf-pause__btn'
    b.style.font = b.style.padding = ''
  }
  let asked: string | undefined
  if (actions.onNewSeed) row.appendChild(twoPress('pause-new-seed', '🎲 New map', '🎲 Wipe this run? Press again', actions.onNewSeed))
  if (actions.onRestart) row.appendChild(twoPress('pause-run-it-back', 'Run it back', 'Restart this run? Press again', actions.onRestart))
  const quit = actions.onMainMenu
  const mainMenuBtn: HTMLButtonElement | null = quit
    ? twoPress('pause-main-menu', MAIN_MENU_LABEL, MAIN_MENU_ARMED_LABEL, quit, () => {
        if (!actions.sessionOver?.()) return leaving?.leave(mainMenuBtn!, quit) ?? false
        quit() // the run has already ended for them: nothing to ask twice about
        return true
      })
    : null
  if (mainMenuBtn) row.appendChild(mainMenuBtn)
  const onRefresh = actions.onRefresh
  if (onRefresh) {
    const refresh = (): void => {
      // One way out: nothing else on this panel may act on a run that is leaving.
      for (const b of row.querySelectorAll('button')) {
        b.disabled = true
        b.style.opacity = '0.6'
      }
      onRefresh((text) => {
        status.textContent = text
        status.style.display = 'block'
      })
    }
    const refreshBtn = twoPress('pause-refresh', '⟳ Refresh', 'Lose this run? Press again', refresh, () => {
      if (actions.runKept?.() === false) return false
      refresh()
      return true
    })
    const status = box('sf-pause__note')
    status.dataset.role = 'refresh-status'
    status.style.display = 'none'
    row.appendChild(refreshBtn)
    side.appendChild(status)
  }
  // ── Share state ───────────────────────────────────────────────────────────
  // One tap: snapshot the live world (with the ring's run-up), verify it replays
  // to itself, upload it, put the URL on the clipboard. The state machine and
  // every word on screen are in ui/shareModel.ts, unit-tested, so this block is
  // only DOM. Nothing here can paint a success that did not happen.
  //
  // KNOWN, AND DELIBERATE: the last link SURVIVES a New map / Run it back, so
  // reopening the menu after a restart still shows it. It is not stale — an
  // uploaded snapshot stays valid whatever the live world does next — and
  // clearing it would throw away a link he may not have finished sending. The
  // cost is that after a restart the link describes the PREVIOUS run.
  const onShare = actions.onShare
  if (onShare) {
    const shareBtn = btn('🔗 Share state', false)
    row.appendChild(shareBtn)
    let share = initialShare()
    const status = box('sf-pause__note')
    status.dataset.role = 'share-status'
    status.style.display = 'none'
    // A READ-ONLY INPUT, not a <div>: on Android a long-press on plain text in a
    // full-screen overlay does not reliably raise the selection handles, and the
    // fallback path is worthless if it cannot actually be copied. An input gives
    // the native select-all/copy affordance, and tapping it selects the lot so
    // the long-press only has to hit "Copy".
    const link = document.createElement('input')
    link.readOnly = true
    link.dataset.role = 'share-url'
    link.setAttribute('aria-label', 'Shared state link')
    link.className = 'sf-pause__link'
    link.style.display = 'none'
    const selectAll = (): void => link.select()
    link.addEventListener('focus', selectAll)
    link.addEventListener('click', selectAll)

    const paint = (): void => {
      shareBtn.textContent = shareButtonLabel(share)
      const busy = shareAction(share) === 'none'
      shareBtn.disabled = busy
      shareBtn.style.opacity = busy ? '0.6' : '1'
      const text = shareStatusText(share)
      status.textContent = text ?? ''
      status.style.display = text === null ? 'none' : 'block'
      status.style.color = share.phase === 'failed' ? '#ff9a9a' : '#cfd3e0'
      const url = shareUrl(share)
      link.value = url ?? ''
      link.style.display = url === null ? 'none' : 'block'
    }

    const set = (next: ShareState): void => {
      share = next
      paint()
    }

    shareBtn.addEventListener('click', () => {
      const action = shareAction(share)
      if (action === 'none') return
      if (action === 'copy') {
        // Retry inside a FRESH gesture — the whole reason this is a second tap
        // rather than an automatic retry. No re-upload: same URL, same world.
        const url = shareUrl(share)
        const before = share
        if (url !== null) void copyToClipboard(url).then((copied) => set(shareCopyRetried(before, copied)))
        return
      }
      set(shareStarted())
      // Fire-and-forget on purpose: the handler must return at once so the tap
      // feels answered, and the pending state is what says "still working".
      // Capture + a full replay self-check + gzip + upload is seconds, not
      // milliseconds, which is also why the clipboard write below may find the
      // tap's user activation expired — handled, not assumed away.
      void (async () => {
        try {
          const r = await onShare('shared from the pause menu')
          set(shareSucceeded(r.url, r.rewindTicks, await copyToClipboard(r.url)))
        } catch (err) {
          set(shareFailed(err))
        }
      })()
    })
    side.append(status, link)
    paint()
  }
  // Last in the column: on a screen too low for it all, the buttons stay where they are.
  const keys = createKeyRow()
  side.appendChild(keys.el)
  mount.appendChild(el)
  // Controller: the wand strip is the top row and the actions the bottom one.
  // Up/Down change row, Left/Right walk it, A presses, B resumes. Start is not
  // a confirm here: it already toggles pause. Every open lands on Resume, or on
  // Main menu when there is nothing to resume, and a button still held from
  // the press that opened the menu cannot act. With more than one player here the
  // strips are not a row of this: each controller has its own (crewGuns.ts).
  const resumable = (): boolean => resumeBtn.style.display !== 'none'
  installGamepadMenuNav(() => [speaker ? [soundBtn] : [], send?.isConnected ? [send] : [], stripChips(seq), [...row.querySelectorAll('button')]], {
    suppress: () => el.style.display === 'none',
    confirmButtons: [PAD_A],
    own: (pad, pressed) => !!guns?.press(crew?.playerOf(pad), pressed),
    back: {
      buttons: [PAD_B],
      run: () => {
        if (leaving?.line) leaving.keep()
        else if (!resumeBtn.disabled && resumable()) resumeBtn.click()
      },
    },
    home: () => (resumable() ? resumeBtn : mainMenuBtn),
    uninvited: () => actions.sessionOver?.() || (actions.back?.() ?? 0),
  })
  let wasPaused = false
  return {
    update(paused, view) {
      const over = actions.sessionOver?.() ?? false
      const show = menuShows(paused, view, over)
      // Opaque when it covers a death screen, so its "Waiting for the host…"
      // does not show through.
      el.style.background = over ? '#0b0b12' : '#0009'
      if (!show || over) runEnders.disarmAll()
      leaving?.update(view, show)
      if (show) {
        lastView = view
        if (!wasPaused) {
          gunSaid = '' // its numbers may be news though its mods are not
          guns?.reset()
          seq.drop() // a chip in the hand since the last pause
        }
        if (!paintCrew(view)) paintSeq()
        const text = title()
        if (heading.textContent !== text) heading.textContent = text
        paintPads()
        paintSound()
        keys.update(actions.heldWith?.(view) ?? [])
        // Hidden, not disabled: Refresh's lockout owns `disabled`.
        room.style.display = (actions.room || leaving) && !over ? '' : 'none' // nobody can join a room that has closed
        if (leaving?.line !== asked) {
          asked = leaving?.line
          room.replaceChildren(...(asked ? [asked] : roomLine))
        }
        if (!asked) {
          const shut = actions.roomShut?.() ?? false
          showShut(shut)
          // The words that say why take its place. Nor is anybody sent to a full house.
          if (send) send.style.display = shut || view.entities.filter((e) => e.playerCtl).length >= MAX_PLAYERS ? 'none' : ''
          resumeBtn.style.display = (actions.canResume?.() ?? true) ? '' : 'none'
          if (mainMenuBtn) mainMenuBtn.style.gridColumn = resumable() ? '' : '1 / -1' // by itself, it has the row
        }
      }
      el.style.display = show ? 'flex' : 'none'
      if (show) readOn.look(performance.now())
      else readOn.away() // back at the gun's name, however far this look went
      wasPaused = show
    },
  }
}
