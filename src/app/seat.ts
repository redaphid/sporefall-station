// The best seat in the house. Whoever dies for good used to get a dark card and the
// sound of other people having fun. Now they look over the shoulder of a friend who
// is still up, and with a bit of luck they shout the right thing.
//
// This says whom they watch and when. It has no rule in it: the sim has never heard
// of it, and a player who is alive again, however that came about, has their own
// eyes back at once.

import type { Entity } from '../game/entity'
import type { RenderView, Watched } from './session'

/** Seconds with your own body first, so that you know what happened. */
export const OWN_BODY_S = 3
/** Seconds by a friend who has just fallen, before the next one. */
export const FALLEN_FRIEND_S = 2
/** The screen goes dark while the eyes move: seconds down, and up again. A guest's
 * phone has that long to hear from the host what the new place looks like. */
export const LIDS_DOWN_S = 0.2
export const LIDS_UP_S = 0.3

export type SeatView = Pick<RenderView, 'entities' | 'self' | 'gameOver' | 'gone' | 'floor' | 'runEpoch'>

const NOBODY: ReadonlySet<number> = new Set()

/** The friends there are to watch, by slot. Not one who said goodbye, whose body only
 * stands about. Somebody alive on this very screen needs it more than you do: with
 * one or more of those there is nobody else to choose. */
export const watchable = ({ entities, self, gone }: SeatView, onThisScreen: ReadonlySet<number> = NOBODY): Entity[] => {
  const friends = entities.filter((e) => e.playerCtl && e.id !== self?.id && !e.dead && !gone?.includes(e.playerCtl.playerId))
  const beside = friends.filter((e) => onThisScreen.has(e.playerCtl!.playerId))
  return (beside.length ? beside : friends).sort((a, b) => slotOf(a) - slotOf(b))
}

const slotOf = (e: Entity): number => e.playerCtl!.playerId

/** Someone on their feet before someone on the floor, and the nearest of them. */
const nearest = (friends: readonly Entity[], { x, y }: { x: number; y: number }): Entity | undefined => {
  const far = (e: Entity): number => (e.playerCtl!.downed ? 1e6 : 0) + Math.hypot(e.pos.x - x, e.pos.y - y)
  return [...friends].sort((a, b) => far(a) - far(b))[0]
}

export interface Seat {
  /** Every frame, `dt` in seconds. `held`: they are in the middle of something on the
   * card over their body, and it is not to be pulled away. */
  look(view: SeatView, dt: number, onThisScreen?: ReadonlySet<number>, held?: boolean): Watched | undefined
  /** The button: the friend after this one. */
  next(): void
  /** Whom the host is to send the world round, which is a blink before we look. */
  readonly asks: number | undefined
  /** How dark it is, 0 to 1, while the eyes move. */
  readonly dark: number
  /** They have just moved to another body, or back into our own: no gliding there. */
  readonly cut: boolean
}

export const createSeat = (): Seat => {
  let run = -1
  /** Whom the eyes are on, or on their way to. */
  let slot: number | undefined
  /** What they see. Nobody yet, while the lids go down for the first time. */
  let shown: Watched | undefined
  /** Seconds left by a body, our own or a friend's. */
  let wait = OWN_BODY_S
  let floor = 0
  /** A floor came up and we have not been seen on it. */
  let missing = false
  let lids: 'open' | 'closing' | 'opening' = 'open'
  let dark = 0
  let cut = false
  let friends: Entity[] = []

  const leave = (): undefined => {
    slot = shown = undefined
    wait = OWN_BODY_S
    lids = 'open'
    dark = 0
    friends = []
    return undefined
  }

  const turnTo = (to: number): void => {
    if (to === slot) return
    slot = to
    lids = 'closing'
  }

  const after = (): number | undefined => {
    if (slot === undefined || friends.length < 2) return undefined
    return slotOf(friends.find((e) => slotOf(e) > slot!) ?? friends[0])
  }

  /** The name on the button, and whom it goes to. Once pressed it keeps the name until
   * we are there, so it never offers the friend we are still looking at. */
  const offered = (): number | undefined => {
    const to = after()
    return to !== undefined && lids === 'closing' && shown?.slot !== slot ? slot : to
  }

  /** Their body as it is, or with none, the last we saw of whoever it was. */
  const see = (e: Entity | undefined): void => {
    if (e) shown = { slot: slotOf(e), pos: e.pos, prevPos: e.prevPos }
    else if (shown) shown = { slot: shown.slot, pos: { ...shown.pos }, prevPos: { ...shown.pos } }
  }

  const blink = (dt: number): void => {
    if (lids === 'closing') dark = Math.min(1, dark + dt / LIDS_DOWN_S)
    if (lids === 'opening') dark = Math.max(0, dark - dt / LIDS_UP_S)
    if (lids === 'opening' && dark === 0) lids = 'open'
  }

  const look: Seat['look'] = (view, dt, onThisScreen, held = false) => {
    const { self } = view
    if (view.gameOver && self?.dead && shown && view.runEpoch === run) {
      // That was the last of them. The card comes up over the place where it happened.
      lids = 'open'
      dark = 0
      see(undefined)
      return shown
    }
    if (view.runEpoch !== run || !self?.dead || view.gameOver) {
      missing = !self && view.runEpoch === run && (missing || view.floor !== floor)
      run = view.runEpoch
      floor = view.floor
      leave()
      if (missing) wait = 0 // should the next word be that we are dead, it was not here
      return undefined
    }
    // The others have taken the stairs: there is no body here to stay by.
    if (view.floor !== floor && slot === undefined) wait = 0
    floor = view.floor
    friends = watchable(view, onThisScreen)
    const on = (s: number | undefined): Entity | undefined => friends.find((e) => slotOf(e) === s)

    if (on(slot)) wait = FALLEN_FRIEND_S
    else if (shown || !held) wait -= dt
    if (!on(slot) && wait <= 0 && (shown || !held)) {
      const to = nearest(friends, shown?.pos ?? self.pos)
      if (!to) return leave()
      turnTo(slotOf(to))
    }
    blink(dt)
    if (lids === 'closing' && dark === 1) {
      lids = 'opening'
      see(on(slot))
    } else if (shown) see(on(shown.slot))
    return shown && { ...shown, other: offered(), beside: !!onThisScreen?.has(shown.slot) }
  }

  return {
    look(...seen) {
      const was = shown?.slot
      const now = look(...seen)
      cut = now?.slot !== was
      return now
    },
    next() {
      const to = offered()
      if (to !== undefined && shown) turnTo(to)
    },
    get asks() {
      return slot
    },
    get dark() {
      return dark
    },
    get cut() {
      return cut
    },
  }
}
