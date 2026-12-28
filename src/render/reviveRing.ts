// What the ring round a downed player says: pure view-model, no pixi. It has
// three meanings, and which one holds is the sim's own rule (interaction.ts,
// `bleedAndRevive`):
//   helped : an ally stands in reach. Fills over REVIVE_TICKS, bleed paused.
//   waking : alone, but every other player is upright. Fills until they stand.
//   dying  : alone, and someone else is down too. Drains until they are gone.
//
// The host reads both counters off the entity. A guest is told only THAT a
// player is down (net/protocol/messages.ts fills the counters in with
// constants), so it keeps its own count from the snapshots: when the flag
// appeared, and whether an upright player stood in reach. Where it cannot know
// (it joined late, or the link went quiet) the ring keeps its meaning and drops
// its amount. Presentation only: nothing here reaches the sim or the wire.

import type { RenderView } from '../app/session'
import type { Entity } from '../game/entity'
import { INTERACT_RANGE, REVIVE_TICKS } from '../game/systems/interaction'

/** The clock a fresh fall starts with (combat.ts `kill`); a test holds it there. */
export const BLEED_TICKS = 900

/** How long each beat plays, in ticks. */
export const BEAT_TICKS = { up: 24, lost: 18, gone: 20 } as const

/** Progress worth mourning when it breaks: half a second of it. */
const LOST_MIN_TICKS = 15

/** The longest silence each of a guest's counts survives. Past it a helper may
 * have come and gone unseen. Two seconds is a sliver of a thirty-second bleed,
 * but most of a three-second revive. */
const BLEED_TRUST_TICKS = 60
const HELP_TRUST_TICKS = 45

/** How far past the end a guest's count may run before the host has, in effect,
 * said it was wrong. */
const OVERDUE_TICKS = 15

/** This close to the edge of reach, in tiles, a guest cannot tell which side the
 * host has somebody on: positions arrive rounded to 1/32 and a few ticks apart. */
const EDGE = 0.06

/** Too short a doubt to blank the ring for: two snapshots. */
const BLINK_TICKS = 6

/** A guest's count stops just short of done: only the host says it is done. */
const ALMOST = 0.98

export type Fate = 'helped' | 'waking' | 'dying'

export interface ReviveRing {
  body: Entity
  fate: Fate
  /** `helped` and `waking`: how far along, 0..1. `dying`: time left, 1..0.
   * Absent when this device cannot know. */
  amount?: number
}

export interface ReviveBeat {
  id: number
  /** They stood up; the helper stepped away; they bled out. */
  kind: keyof typeof BEAT_TICKS
  /** Where it happened, in tiles. */
  x: number
  y: number
  /** The view tick it started on. */
  since: number
  /** `lost`: how far along the revive was. */
  amount?: number
}

export interface ReviveUi {
  rings: readonly ReviveRing[]
  beats: readonly ReviveBeat[]
}

/** One fall, as this device knows it. Ticks; absent means unknown. */
interface Count {
  helped: boolean
  bleed?: number
  progress?: number
}

type Fallen = NonNullable<NonNullable<Entity['playerCtl']>['downed']>

interface Watched {
  /** The fall this watches. Getting up and falling again makes a new one. */
  fall: Fallen
  /** Help on the ring so far, which stepping away would lose. */
  had?: number
  x: number
  y: number
}

type ReviveView = Pick<RenderView, 'entities' | 'tick' | 'runEpoch' | 'level' | 'gameOver' | 'simTick' | 'snapshot' | 'waiting'>

const finite = (n: number | undefined): number | undefined => (Number.isFinite(n) ? n : undefined)
const unit = (n: number): number => Math.min(1, Math.max(0, n))

const playersOf = (view: ReviveView): Entity[] =>
  view.entities.filter((e) => e.playerCtl && !e.dead && Number.isFinite(e.pos.x) && Number.isFinite(e.pos.y))

const exactCount = (fall: Fallen): Count => {
  const progress = finite(fall.reviveProgress) ?? 0
  return { bleed: finite(fall.bleedTicks), progress, helped: progress > 0 }
}

/** A guest's count of one fall. */
interface Reckoning {
  fall: Fallen
  helped: boolean
  bleed?: number
  /** Ticks of help, if it never broke. */
  progress?: number
  /** Ticks of help, if it broke the last time it might have. */
  broken?: number
  /** Ticks since it first might have broken. */
  doubt: number
  /** Ticks when help may or may not have been stopping the bleed. */
  slack: number
}

interface Spot {
  x: number
  y: number
}

/** The guest's own count, advanced once per snapshot. Three ticks pass between
 * two of those, so it walks everyone along the line from one to the next. That
 * catches the moment one helper has left and the other has not arrived, which
 * restarts the host's count and which neither snapshot shows. */
const createGuestCount = () => {
  let falls = new Map<number, Reckoning>()
  /** Everyone in the last snapshot: where they were, and whether on their feet. */
  let before = new Map<number, Spot & { upright: boolean }>()
  let last = -1

  /** One host tick, with the nearest upright player this far away. */
  const step = (r: Reckoning, reach: number): void => {
    const unsure = Math.abs(reach - INTERACT_RANGE) < EDGE
    r.helped = reach < INTERACT_RANGE
    if (unsure) r.slack++
    if (r.bleed !== undefined && !r.helped) r.bleed--
    if (r.broken !== undefined) r.doubt++
    if (unsure && (r.progress ?? Infinity) > BLINK_TICKS) {
      r.broken = 0
      if (r.progress !== undefined) r.progress++
    } else if (r.helped) {
      if (r.progress !== undefined) r.progress++
      if (r.broken !== undefined) r.broken++
    } else {
      r.progress = 0
      r.broken = undefined
      r.doubt = 0
    }
    // Still down when they should be up: so it did break.
    if ((r.progress ?? Infinity) > REVIVE_TICKS + OVERDUE_TICKS && r.broken !== undefined) {
      r.progress = r.broken
      r.broken = undefined
      r.doubt = 0
    }
  }

  return {
    advance(view: ReviveView, players: readonly Entity[]): void {
      const snap = view.snapshot!
      if (snap.tick < 0 || snap.tick === last) return
      const gap = last >= 0 && snap.tick > last ? snap.tick - last : Infinity
      last = snap.tick
      const now = new Map(players.map((e) => {
        const { x, y } = snap.at(e.id) ?? e.pos
        return [e.id, { x, y, upright: !e.playerCtl!.downed }]
      }))
      const along = (id: number, u: number): Spot => {
        const to = now.get(id)!
        const from = before.get(id) ?? to
        return { x: from.x + (to.x - from.x) * u, y: from.y + (to.y - from.y) * u }
      }
      const reachAt = (id: number, u: number): number => {
        const here = along(id, u)
        let reach = Infinity
        for (const [other, { upright }] of now) {
          if (!upright || other === id) continue
          const there = along(other, u)
          reach = Math.min(reach, Math.hypot(there.x - here.x, there.y - here.y))
        }
        return reach
      }

      const next: typeof falls = new Map()
      for (const e of players) {
        const fall = e.playerCtl!.downed
        if (!fall) continue
        const known = falls.get(e.id)
        const seen = known?.fall === fall
        const r: Reckoning = seen ? known : { fall, helped: false, doubt: 0, slack: 0 }
        if (!seen && before.get(e.id)?.upright) {
          r.bleed = BLEED_TICKS
          r.progress = 0
        }
        if (gap > BLEED_TRUST_TICKS) r.bleed = undefined
        if (gap > HELP_TRUST_TICKS) r.progress = r.broken = undefined
        const steps = gap > BLEED_TRUST_TICKS ? 1 : gap
        for (let k = 1; k <= steps; k++) step(r, reachAt(e.id, k / steps))
        next.set(e.id, r)
      }
      falls = next
      before = now
    },
    read(view: ReviveView, id: number): Count {
      const r = falls.get(id)
      if (!r) return { helped: false }
      const { helped } = r
      // While the host is not heard from, the clock stands still and says nothing of how long.
      const ahead = view.waiting ? Infinity : Math.max(0, (view.simTick ?? last) - last)
      if (view.snapshot!.tick < 0) return { helped }
      const bleed = r.bleed === undefined || ahead > BLEED_TRUST_TICKS || r.slack > OVERDUE_TICKS || r.bleed < -OVERDUE_TICKS ? undefined : r.bleed
      const progress = r.progress === undefined || ahead > HELP_TRUST_TICKS || r.progress > REVIVE_TICKS + OVERDUE_TICKS || r.doubt > BLINK_TICKS || (!helped && r.progress > 0) ? undefined : r.progress
      return {
        helped,
        bleed: bleed === undefined || helped ? bleed : bleed - ahead,
        progress: progress === undefined || !helped ? progress : Math.min(REVIVE_TICKS * ALMOST, progress + ahead),
      }
    },
    forget(): void {
      falls = new Map()
      before = new Map()
      last = -1
    },
  }
}

export interface ReviveTracker {
  /** Call once per drawn frame. */
  update(view: ReviveView): ReviveUi
}

export const createReviveTracker = (): ReviveTracker => {
  const guest = createGuestCount()
  let watched = new Map<number, Watched>()
  let beats: ReviveBeat[] = []
  let epoch: number | undefined
  let level: RenderView['level'] | undefined

  return {
    update(view) {
      // A new run or a new floor stands everyone up at once. Nobody revived them.
      if (view.runEpoch !== epoch || view.level !== level) {
        epoch = view.runEpoch
        level = view.level
        watched = new Map()
        beats = []
        guest.forget()
      }
      const players = playersOf(view)
      if (view.snapshot) guest.advance(view, players)
      if (view.gameOver) {
        watched = new Map()
        beats = []
        return { rings: [], beats }
      }

      const down = players.filter((e) => e.playerCtl!.downed)
      beats = beats.filter((b) => view.tick >= b.since && view.tick - b.since < BEAT_TICKS[b.kind] && !down.some((e) => b.kind === 'up' && b.id === e.id))
      const beat = (kind: ReviveBeat['kind'], id: number, { x, y }: Watched, amount?: number): void => {
        beats.push({ id, kind, x, y, since: view.tick, ...(amount === undefined ? {} : { amount }) })
      }

      const next = new Map<number, Watched>()
      const rings = down.map((body): ReviveRing => {
        const fall = body.playerCtl!.downed!
        const count = view.snapshot ? guest.read(view, body.id) : exactCount(fall)
        const was = watched.get(body.id)
        const had = was?.fall === fall ? was.had : undefined
        const now: Watched = { fall, had: count.progress ?? (count.helped ? undefined : had), x: body.pos.x, y: body.pos.y }
        if (had !== undefined && count.progress !== undefined && count.progress < had) {
          if (had - count.progress >= LOST_MIN_TICKS) beat('lost', body.id, now, unit(had / REVIVE_TICKS))
          // A snapshot trimmed a guest's running count by a tick or two.
          else if (count.helped) now.had = count.progress = had
        }
        next.set(body.id, now)
        return { body, ...meaning(count, down.length > 1, !view.snapshot) }
      })
      for (const [id, was] of watched) {
        if (next.has(id)) continue
        const up = players.find((e) => e.id === id)
        beat(up ? 'up' : 'gone', id, up ? { ...was, x: up.pos.x, y: up.pos.y } : was)
      }
      watched = next
      return { rings, beats }
    },
  }
}

const meaning = (count: Count, others: boolean, exact: boolean): Pick<ReviveRing, 'fate' | 'amount'> => {
  const amount = (n: number | undefined): { amount?: number } => (n === undefined ? {} : { amount: unit(n) })
  if (count.helped) return { fate: 'helped', ...amount(count.progress && count.progress / REVIVE_TICKS) }
  const left = count.bleed === undefined ? undefined : unit(count.bleed / BLEED_TICKS)
  if (others) return { fate: 'dying', ...amount(left) }
  return { fate: 'waking', ...amount(left === undefined ? undefined : Math.min(exact ? 1 : ALMOST, 1 - left)) }
}
