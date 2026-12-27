// Gamepad navigation for the DOM menus (start picker, join/lobby, game-over
// overlay, pause). Menus are plain <button>s driven by clicks; gamepads fire no DOM
// events, so without this a controller-only player is stuck the moment they hit
// a menu — no way to pick a mode, restart a run, or roll a new seed.
//
// This is a thin poll-loop over navigator.getGamepads(): each animation frame it
// reads one directional + confirm intent off the pad, edge-detects it (one press
// = one action; holding does not spam), moves a focus cursor across the live
// buttons, and `.click()`s the focused one on confirm. UI layer only — the
// determinism ban lives under src/game/, not here.
//
// Robustness notes: nav is read off the LEFT STICK (axes 0/1) and the standard
// d-pad buttons (12-15), never off the high "hat" axis that some pads (8BitDo
// Lite 2) park at -1 while idle — so a resting pad can't walk the cursor. Confirm
// defaults to ANY face button (0-3) or Start (9): a player mashing to proceed
// should always get through. The pause menu narrows that to A, gives B to back,
// and puts its one destructive button (New Seed) behind a second press.

import { createDoorman } from './restedHands'

/** One frame's worth of intent decoded from a pad: the four directions,
 * confirm, and back. */
export interface PadReading {
  up: boolean
  down: boolean
  left: boolean
  right: boolean
  confirm: boolean
  back: boolean
}

/** Edge-detection memory: what was held last frame, so a held control acts once. */
export type NavMemory = PadReading

export const emptyNavMemory = (): NavMemory => ({ up: false, down: false, left: false, right: false, confirm: false, back: false })

/** Stick magnitude past which an axis counts as a directional press. Well above
 * any spec-conformant resting drift, below a deliberate flick. */
export const MENU_STICK_DEADZONE = 0.5

/** A minimal shape covering the parts of the Gamepad API we read — keeps the
 * pure decoder testable without a real Gamepad. */
export interface PadLike {
  buttons: readonly { pressed: boolean }[]
  axes: readonly number[]
}

/** The bottom face button of a standard pad. */
export const PAD_A = 0

/** The buttons that confirm by default: any face button, or Start. */
export const MENU_CONFIRM_BUTTONS: readonly number[] = [0, 1, 2, 3, 9]

/** Decode a pad snapshot into directional, confirm and back intent. Tolerant of
 * short button/axis arrays (non-standard pads): every lookup is bounds-guarded. */
export const readMenuPad = (
  gp: PadLike | null | undefined,
  confirmButtons: readonly number[] = MENU_CONFIRM_BUTTONS,
  backButtons: readonly number[] = [],
): PadReading => {
  if (!gp) return emptyNavMemory()
  const pressed = (i: number): boolean => gp.buttons[i]?.pressed === true
  const axis = (i: number): number => gp.axes[i] ?? 0
  const dz = MENU_STICK_DEADZONE
  return {
    up: pressed(12) || axis(1) <= -dz,
    down: pressed(13) || axis(1) >= dz,
    left: pressed(14) || axis(0) <= -dz,
    right: pressed(15) || axis(0) >= dz,
    confirm: confirmButtons.some(pressed),
    back: backButtons.some(pressed),
  }
}

/** Where the cursor sits: a row of the menu, and a control within it. */
export interface NavFocus {
  row: number
  col: number
}

export interface NavStep {
  focus: NavFocus
  activate: boolean
  back: boolean
  mem: NavMemory
}

/** Snap a focus onto a live control: the same row if it has any, else the first
 * row that does. Column clamps to the row's end. */
const settle = (focus: NavFocus, rows: readonly number[]): NavFocus => {
  const row = (rows[focus.row] ?? 0) > 0 ? focus.row : rows.findIndex((n) => n > 0)
  if (row < 0) return { row: 0, col: 0 }
  return { row, col: Math.max(0, Math.min(rows[row] - 1, focus.col)) }
}

/** The next non-empty row after `row` going `dir`, cyclic. */
const nextRow = (rows: readonly number[], row: number, dir: 1 | -1): number => {
  for (let k = 1; k <= rows.length; k++) {
    const r = (row + dir * k + rows.length * k) % rows.length
    if (rows[r] > 0) return r
  }
  return row
}

/**
 * Pure reducer over a menu laid out as rows of controls (`rows[i]` is row i's
 * control count). A press acts only on its false→true edge, and every move wraps.
 *
 * One live row (every menu except pause): Up/Left step back and Down/Right step
 * forward, so a vertical stack and a horizontal row share one scheme. Several
 * rows: Up/Down change row, keeping the column where the new row allows, and
 * Left/Right walk within the row.
 */
export const stepMenuNav = (reading: PadReading, mem: NavMemory, focus: NavFocus, rows: readonly number[]): NavStep => {
  const rose = (k: keyof PadReading): boolean => reading[k] && !mem[k]
  let { row, col } = settle(focus, rows)
  const live = rows.filter((n) => n > 0).length
  if (live > 0) {
    const n = rows[row]
    const vertical = live > 1
    const back = rose('left') || (!vertical && rose('up'))
    const fwd = rose('right') || (!vertical && rose('down'))
    if (back) col = (col - 1 + n) % n
    if (fwd) col = (col + 1) % n
    if (vertical && (rose('up') || rose('down'))) {
      row = nextRow(rows, row, rose('up') ? -1 : 1)
      col = Math.min(col, rows[row] - 1)
    }
  }
  return { focus: { row, col }, activate: live > 0 && rose('confirm'), back: rose('back'), mem: reading }
}

/** Focus-cursor styling applied to the active button (a glow ring). Stashed on a
 * data attribute so we can cleanly strip it when focus moves or nav tears down. */
export const FOCUS_SHADOW = '0 0 0 3px #ffd76a, 0 0 14px #ffd76aaa'

/** What the nav cursor can land on. Buttons everywhere; the settings panel also
 * walks its selects and checkboxes (all three carry `.disabled`, `.focus()`,
 * and `.click()`, which is all the driver touches). */
export type MenuNavControl = HTMLButtonElement | HTMLSelectElement | HTMLInputElement

export interface GamepadMenuNavOptions {
  /** Poll scheduler + canceller — injectable so tests can drive frames by hand.
   * Defaults to requestAnimationFrame/cancelAnimationFrame. */
  schedule?: (cb: () => void) => number
  cancel?: (handle: number) => void
  now?: () => number
  /**
   * While true, this navigator is INERT: no focus paint, no movement, no
   * activation. On the first frame after suppression lifts, the edge memory is
   * re-baselined against the pad's CURRENT held state before anything can act,
   * so a press consumed elsewhere (another overlay's navigator, the remap bind
   * capture) can never edge-fire here on resume — only a genuinely fresh press
   * does. This is what keeps exactly one navigator live when overlays stack
   * (settings over the start menu).
   */
  suppress?: () => boolean
  /** Confirm action for the focused control; defaults to `.click()`. The
   * settings panel uses it to cycle a <select> instead (a synthetic click
   * cannot open the native dropdown). */
  activate?: (el: MenuNavControl) => void
  /** Left or right on the focused control. True: it has a left and a right of its own
   * (a slider), and the cursor stays where it is. */
  steer?: (el: MenuNavControl, dir: -1 | 1) => boolean
  /** What one controller has just pressed, before it goes to the cursor they all share.
   * True: it was for a place of that player's own (crewGuns.ts), and goes no further. */
  own?: (pad: number, pressed: PadReading) => boolean
  /** Pad buttons that confirm; defaults to MENU_CONFIRM_BUTTONS. The pause menu
   * leaves out Start, which already resumes the run. */
  confirmButtons?: readonly number[]
  /** A back press: these buttons run `run` on their edge (the pause menu's B), also
   * while there is nothing to confirm. */
  back?: { buttons: readonly number[]; run: () => void }
  /** The control the cursor lands on each time suppression lifts (the menu
   * reopens), asked on every open. A hidden, disabled or missing one falls
   * back to the first live control. Without it the cursor stays wherever it
   * was left. */
  home?: () => MenuNavControl | null
  /** True while this menu is up without anybody having asked for it: a run is over,
   * a host has left. Presses left over from the game do nothing in it, neither from
   * the pad nor from the keys and the mouse (restedHands.ts). A number that changes
   * means they have been out of sight and come back to it. */
  uninvited?: () => boolean | number
  /** Controls the cursor never lands on by itself, such as the way out. With nothing
   * else live there is no cursor, and nothing to confirm, until a direction is
   * pressed or a tap puts it there. */
  shy?: (el: MenuNavControl) => boolean
}

/** A flat list is one row; the pause menu passes rows (the wand strip above the
 * action buttons). */
export type MenuNavLayout = MenuNavControl[] | MenuNavControl[][]

/** Everything on the pad that can be pressed, and whether it is: the sticks, both
 * ways of both axes, and then the buttons. */
const allHeld = (gp: PadLike): boolean[] => [
  ...[0, 1, 2, 3].flatMap((i) => [(gp.axes[i] ?? 0) <= -MENU_STICK_DEADZONE, (gp.axes[i] ?? 0) >= MENU_STICK_DEADZONE]),
  ...gp.buttons.map((b) => b.pressed),
]
/** Of those, what readMenuPad trusts: the left stick, the face buttons, Start, the d-pad. */
const isFinger = (i: number): boolean => i < 4 || [...MENU_CONFIRM_BUTTONS, 12, 13, 14, 15].includes(i - 8)

const asRows = (layout: MenuNavLayout): MenuNavControl[][] =>
  layout.length > 0 && Array.isArray(layout[0]) ? (layout as MenuNavControl[][]) : [layout as MenuNavControl[]]

/**
 * Install controller navigation over a set of buttons and return a teardown fn.
 * `getButtons` is re-queried every frame, so dynamically-added buttons (BLE host
 * list) and show/hide (the game-over overlay) are handled: hidden/disabled
 * buttons are skipped, and when none are live the loop idles cheaply. Safe to
 * leave running for the lifetime of a persistent overlay.
 *
 * The cursor follows real focus: when a tap or click focuses one of these
 * controls, the cursor moves there instead of pulling focus back.
 */
export const installGamepadMenuNav = (
  getButtons: () => MenuNavLayout,
  options: GamepadMenuNavOptions = {},
): (() => void) => {
  const schedule = options.schedule ?? ((cb) => requestAnimationFrame(cb))
  const cancel = options.cancel ?? ((h) => cancelAnimationFrame(h))
  const activate = options.activate ?? ((el: MenuNavControl) => el.click())
  /** Every controller there is, by its place in the browser's list. Whoever is on the
   * sofa can press what is on the screen: player one may be the one who is out. */
  const readPads = (): [number, PadLike][] =>
    typeof navigator === 'undefined' || !navigator.getGamepads
      ? []
      : [...navigator.getGamepads()].flatMap((p, i): [number, PadLike][] => (p ? [[i, p]] : []))
  let handle = 0
  let focus: NavFocus = { row: 0, col: 0 }
  /** What each controller held at its last look. One with a stick that never quite comes
   * home must not hold that direction down for the others. One that is gone has let go
   * of nothing: a button held all the while is no press when it comes back. */
  const mem = new Map<number, NavMemory>()
  let painted: MenuNavControl | null = null
  /** Nothing live but what the cursor does not land on by itself. */
  let nowhere = false
  let paintedWas = '' // the control's own shadow (the strip glows its next chip), restored on unpaint

  const liveRows = (): MenuNavControl[][] =>
    asRows(getButtons()).map((row) => row.filter((b) => !b.disabled && b.offsetParent !== null))

  /** What is up here without having been asked for. */
  const uninvited = (): MenuNavControl[] => (!options.suppress?.() && options.uninvited?.() ? liveRows().flat() : [])
  const doorman = options.uninvited && createDoorman(options.now ?? (() => performance.now()), uninvited)

  const unpaint = (): void => {
    if (painted) painted.style.boxShadow = paintedWas
    painted = null
  }

  /** Ring the focused control. Pull real focus onto it when the pad moved the
   * cursor, or when nothing else holds focus (a just-shown overlay). */
  const paint = (rows: MenuNavControl[][], moved: boolean): void => {
    const cur = nowhere ? null : (rows[focus.row]?.[focus.col] ?? null)
    if (cur !== painted) {
      unpaint()
      if (cur) {
        paintedWas = cur.style.boxShadow
        cur.style.boxShadow = FOCUS_SHADOW
      }
      painted = cur
    }
    const active = document.activeElement
    if (cur && active !== cur && (moved || !active || active === document.body)) cur.focus?.()
  }

  /** Where the player had left the cursor, while that control is away. */
  let away: MenuNavControl | null = null

  /** A control can go for a moment (nobody to switch to while a floor loads). The
   * cursor has to stand somewhere meanwhile, but that was not the player's choice:
   * it goes back when the control does, unless they moved it since. */
  const comeBack = (rows: MenuNavControl[][]): boolean => {
    const live = rows.flat()
    if (painted && !live.includes(painted)) away ??= painted
    else if (away && live.includes(document.activeElement as MenuNavControl) && document.activeElement !== painted) away = null
    const row = away ? rows.findIndex((r) => r.includes(away!)) : -1
    if (row < 0) return false
    focus = { row, col: rows[row].indexOf(away!) }
    away = null
    return true
  }

  const adoptRealFocus = (rows: MenuNavControl[][]): void => {
    const active = document.activeElement
    rows.forEach((row, r) => {
      const c = row.indexOf(active as MenuNavControl)
      if (c >= 0) focus = { row: r, col: c }
    })
  }

  /** Where the cursor stands this frame. True: it went back to a control that did. */
  const stand = (rows: MenuNavControl[][]): boolean => {
    const back = comeBack(rows)
    if (!back) adoptRealFocus(rows)
    shyAway(rows)
    return back
  }

  /** The cursor fell on a control it does not go to by itself: on to the first one
   * where it may stand. */
  const shyAway = (rows: MenuNavControl[][]): void => {
    const cur = rows[focus.row]?.[focus.col]
    nowhere = !!cur && cur !== painted && cur !== document.activeElement && !!options.shy?.(cur)
    if (!nowhere) return
    const bold = (b: MenuNavControl): boolean => !options.shy!(b)
    const row = rows.findIndex((r) => r.some(bold))
    if (row < 0) return
    focus = { row, col: rows[row].findIndex(bold) }
    nowhere = false
  }

  // The first live frame re-baselines the edge memory instead of acting: a press
  // already down belongs to whatever was here before. `reopened`: suppression lifted
  // (see GamepadMenuNavOptions.suppress). `new`: this menu was just put up, or had
  // nothing to press until now; the A that chose "Play online" is still down when
  // the next page appears, and must not choose there as well.
  let resync: 'new' | 'reopened' | null = 'new'

  const frame = (): void => {
    const rows = liveRows()
    const counts = rows.map((r) => r.length)
    const hidden = options.suppress?.()
    doorman?.watch(uninvited(), Number(options.uninvited?.() ?? 0))
    if (hidden) {
      resync = 'reopened'
      away = null
      unpaint()
    } else if (counts.some((n) => n > 0) || options.back) {
      const pads = readPads()
      const read = (gp: PadLike): PadReading => readMenuPad(gp, options.confirmButtons, options.back?.buttons)
      if (resync) {
        const reopened = resync === 'reopened'
        resync = null
        if (!reopened) adoptRealFocus(rows)
        if (options.home) {
          const home = options.home()
          const row = rows.findIndex((r) => home !== null && r.includes(home))
          focus = row >= 0 ? { row, col: rows[row].indexOf(home!) } : { row: rows.findIndex((r) => r.length > 0), col: 0 }
        }
        focus = stepMenuNav(emptyNavMemory(), emptyNavMemory(), focus, counts).focus
        shyAway(rows)
        for (const [who, gp] of pads) {
          mem.set(who, read(gp))
          doorman?.pad(allHeld(gp), isFinger, who)
        }
        paint(rows, reopened) // show the cursor at once; presses act from the next frame
      } else if (pads.length === 0) {
        // Nobody walks the ring here, so when its control goes the focus is not pulled
        // on to the next one: it is the keyboard's, or a finger's.
        const back = stand(rows)
        paint(rows, back)
      } else {
        const back = stand(rows)
        const before = focus
        // Pressed since the last look, by anybody.
        const fresh = emptyNavMemory()
        for (const [who, gp] of pads) {
          const reading = read(gp)
          const held = doorman && !doorman.pad(allHeld(gp), isFinger, who) ? reading : (mem.get(who) ?? emptyNavMemory())
          mem.set(who, reading)
          const keys = Object.keys(fresh) as (keyof PadReading)[]
          const pressed = emptyNavMemory()
          for (const k of keys) pressed[k] = reading[k] && !held[k]
          if (!keys.some((k) => pressed[k]) || options.own?.(who, pressed)) continue
          for (const k of keys) fresh[k] ||= pressed[k]
        }
        const at = nowhere ? undefined : rows[focus.row]?.[focus.col]
        const turned = !!at && fresh.left !== fresh.right && !!options.steer?.(at, fresh.right ? 1 : -1)
        if (turned) fresh.left = fresh.right = false
        const step = stepMenuNav(fresh, emptyNavMemory(), focus, counts)
        const steered = fresh.up || fresh.down || fresh.left || fresh.right
        const shown = !nowhere
        // The first push brings the cursor out; it does not walk it as well.
        if (shown) focus = step.focus
        else if (steered) nowhere = false
        const moved = shown ? focus.row !== before.row || focus.col !== before.col : steered
        if (moved || turned || step.activate) away = null
        paint(rows, back || moved)
        if (step.activate && shown) {
          const focused = rows[focus.row]?.[focus.col]
          if (focused) activate(focused)
        }
        if (step.back) options.back?.run()
      }
    } else {
      resync ??= 'new'
      away = null
      unpaint()
    }
    handle = schedule(frame)
  }

  handle = schedule(frame)
  return () => {
    cancel(handle)
    doorman?.stop()
    unpaint()
  }
}
