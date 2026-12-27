// Nobody lets go of the trigger because they fell. For a moment the hands are still
// in the fight, and what they press was meant for the thing that got you, not for
// the card that came up over it.
//
// So what comes up by itself listens to the keys and to the controller once they have
// been still for a breath. There is no longest wait: whoever is still hammering has not
// read it yet. A finger or a mouse has to find a button first, which is reading enough,
// unless the button came up where they already were: on a phone "Main menu" lies right
// under the thumb that shoots.

export const REST_MS = 600
/** The controller is only looked at once a frame. When a frame takes longer than this,
 * nobody saw what the thumbs did meanwhile, and it is no proof of rest. */
const SEEN_MS = 100
/** How far from where it was a thumb comes down when it only comes down again, in px. */
const SAME_PLACE = 80

/** One device: the controller or the keys. All times in ms, on one clock. */
export interface Hands {
  /** Something to press has just come up, and the device was last touched at `t`. */
  opened(t: number): void
  /** Still at it: a button let go, or one held down since before. */
  stir(t: number): void
  /** A fresh press, of anything at all. True: it is meant for what is up. */
  press(t: number): boolean
  readonly rested: boolean
}

export const createHands = (): Hands => {
  let last = 0
  let rested = true
  return {
    get rested() {
      return rested
    },
    opened(t) {
      last = t
      rested = false
    },
    stir(t) {
      last = t
    },
    press(t) {
      rested ||= t - last >= REST_MS
      last = t
      return rested
    },
  }
}

export interface Doorman {
  /** Every frame: the controls that are up by themselves, or none. `visit`: another one
   * means they have been away and see them anew, though they never went. */
  watch(up: readonly HTMLElement[], visit?: number): void
  /** Everything on the controller that is held, in a fixed order, and which of those
   * can be trusted to be a finger. A cheap pad rests with an axis or a trigger down.
   * False: what was pressed just now was not meant for what is up. `who`: which
   * controller. One friend may have read the card while the other still hammers. */
  pad(held: readonly boolean[], fingers: (i: number) => boolean, who?: number): boolean
  stop(): void
}

/** Stands at every menu that opens by itself, and turns away the presses that were
 * on their way to somebody else. `look`: what is up at this very moment. */
export const createDoorman = (now: () => number, look: () => readonly HTMLElement[] = () => []): Doorman => {
  const keys = createHands()
  const pads = new Map<number, { hands: Hands; was: readonly boolean[] }>()
  /** The time anybody was looking at the controller, and the last look. */
  let seen = 0
  let looked = now()
  let up: readonly HTMLElement[] = []
  /** When it came up, by the controllers' clock. */
  let since = 0
  const holder = (who: number): { hands: Hands; was: readonly boolean[] } => {
    const known = pads.get(who)
    if (known) return known
    const met = { hands: createHands(), was: [] }
    if (up.length > 0) met.hands.opened(since)
    pads.set(who, met)
    return met
  }
  /** Where fingers and the mouse were in the fight, and when. */
  let fought: { x: number; y: number; t: number }[] = []
  /** Those still down since then. */
  const down = new Set<number>()
  /** The button a press began on. It must end there. */
  let begun: HTMLElement | null = null
  let visited = 0
  const see = (controls: readonly HTMLElement[], t: number, visit: number): void => {
    if (controls.length > 0 && (up.length === 0 || visit !== visited)) {
      since = seen
      for (const { hands } of pads.values()) hands.opened(seen)
      keys.opened(t)
      begun = null
    }
    up = controls
    visited = visit
  }
  const on = (e: Event): HTMLElement | null => up.find((el) => el.contains(e.target as Node)) ?? null
  const onKey = (e: KeyboardEvent): void => {
    if (up.length === 0) return
    const wasRested = keys.rested
    // By its own time: a press can wait behind a slow frame before anybody hears it.
    const meant = e.type === 'keydown' && !e.repeat ? keys.press(e.timeStamp) : wasRested
    if (e.type === 'keyup' || e.repeat) keys.stir(e.timeStamp)
    // The game still reads the key; only the button under the ring does not.
    if (!meant && on(e) && ['Space', 'Enter', 'NumpadEnter'].includes(e.code)) e.preventDefault()
  }
  const onPointer = (e: PointerEvent): void => {
    const { clientX: x, clientY: y, timeStamp: t } = e
    fought = fought.filter((p) => t - p.t < REST_MS)
    const fighting = e.type === 'pointerdown' ? up.length === 0 || fought.some((p) => Math.hypot(p.x - x, p.y - y) < SAME_PLACE) : down.has(e.pointerId)
    if (fighting) fought.push({ x, y, t })
    if (e.type !== 'pointerdown') down.delete(e.pointerId)
    else if (fighting) down.add(e.pointerId)
    const button = e.type === 'pointerdown' && on(e)
    if (button) begun = fighting ? null : button
  }
  const onClick = (e: MouseEvent): void => {
    // The card is drawn after this frame's look around the room. A thumb that lifts
    // before the next one is quicker than we are.
    if (up.length === 0) see(look(), e.timeStamp, visited)
    const button = on(e)
    // The ring's own click, and a key's, have no pointer behind them.
    if (!button || button === begun || e.detail === 0) return
    e.preventDefault()
    e.stopImmediatePropagation()
  }
  const listeners: [string, (e: never) => void][] = [
    ['keydown', onKey],
    ['keyup', onKey],
    ['pointerdown', onPointer],
    ['pointerup', onPointer],
    ['pointercancel', onPointer],
    ['click', onClick],
  ]
  for (const [type, f] of listeners) window.addEventListener(type, f as EventListener, true)
  return {
    watch(controls, visit = 0) {
      const t = now()
      seen += Math.min(t - looked, SEEN_MS)
      looked = t
      see(controls, t, visit)
    },
    pad(held, fingers, who = 0) {
      const mine = holder(who)
      const { hands, was } = mine
      const fresh = held.some((down, i) => down && !was[i])
      const changed = held.some((down, i) => down !== !!was[i])
      const holding = held.some((down, i) => down && was[i] && fingers(i))
      mine.was = held
      if (up.length === 0) return true
      if (holding) hands.stir(seen)
      if (fresh) return hands.press(seen)
      if (changed) hands.stir(seen)
      return hands.rested
    },
    stop() {
      for (const [type, f] of listeners) window.removeEventListener(type, f as EventListener, true)
    },
  }
}
