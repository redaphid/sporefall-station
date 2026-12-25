// What a press of Use would do right now, in a word or two, and the one tag in
// the world that says so.
//
// Which object answers is `nearestInteractable`'s decision and what then happens
// is `handleInteract`'s, both in game/systems/interaction.ts: `useIntent` asks
// the first and mirrors the second, branch for branch. The touch USE button
// (input/touchLabels.ts), the lock prompt (render/pickModel.ts) and the tag
// (render/useTagLayer.ts) all read it, so they cannot tell the player different
// things.
//
// A guest's entities come off the wire, which carries no seal kind, no `used`
// and no generator wing. Where the answer hangs on one of those, the guest is
// told "Try ...", until an event of this floor has taught it better (`Learned`).
//
// Presentation only: the sim never reads any of this.

import { createEventReader } from '../app/eventLog'
import type { RenderView } from '../app/session'
import { OBJECTS } from '../game/data/objects'
import type { Entity } from '../game/entity'
import { doorwayOccupant, hasKeycard, INTERACT_RANGE, nearestInteractable } from '../game/systems/interaction'
import { isMovementLocked } from '../game/systems/statusFx'
import type { SimEvent } from '../game/types'
import type { SealKind } from './sealHintModel'
import { payoutText } from './worldHintModel'

export interface UseIntent {
  /** What a press acts on. */
  target: Entity
  /** What it will do there, or why it will do nothing. */
  label: string
  /** `maybe`: only the host knows. `inert`: nothing worth a sign. */
  kind: 'does' | 'refuses' | 'maybe' | 'inert'
  /** The press starts the slow pick, which has its own fuller prompt. */
  picks?: true
}
type Answer = Omit<UseIntent, 'target'>

const does = (label: string): Answer => ({ label, kind: 'does' })
const refuses = (label: string): Answer => ({ label, kind: 'refuses' })
const maybe = (label: string): Answer => ({ label, kind: 'maybe' })

/** What this floor's events have told a guest that its entities cannot, by id. */
export interface Learned {
  readonly seals: ReadonlyMap<number, SealKind>
  /** Locks somebody has been seen picking. */
  readonly picked: ReadonlySet<number>
  /** Machines that have given what they had. */
  readonly spent: ReadonlySet<number>
}
const NOTHING_YET: Learned = { seals: new Map(), picked: new Set(), spent: new Set() }

type IntentView = Pick<RenderView, 'entities' | 'self' | 'snapshot'>

/** How far a guest's picture of a body may be off the host's, in tiles: it eases
 * toward old snapshots, and does not know the body's girth. */
const DOORWAY_DOUBT = 0.5

/** Closing an open door: refused while a body stands in the doorway. */
const closing = (view: IntentView, door: Entity): Answer => {
  // No npc's health crosses the wire, and the sim's rule looks for it.
  const bodies = (girth: number): Entity[] =>
    view.entities.map((e) => (e.kind === 'npc' || e.playerCtl ? { ...e, radius: e.radius + (e === view.self ? 0 : girth), health: e.health ?? { hp: 1, max: 1, iframes: 0 } } : e))
  const guest = view.snapshot !== undefined
  if (doorwayOccupant({ entities: guest ? bodies(0) : [...view.entities] }, door)) return refuses('Blocked')
  return guest && doorwayOccupant({ entities: bodies(DOORWAY_DOUBT) }, door) ? maybe('Try door') : does('Close')
}

const doorAnswer = (view: IntentView, self: Entity, d: Entity, learned: Learned): Answer => {
  const door = d.door!
  const guest = view.snapshot !== undefined
  // A seal only ever comes with `locked`, which the wire does carry.
  const seal: SealKind | 'pick' | undefined = guest && door.locked ? learned.seals.get(d.id) : door.overgrown ? 'overgrown' : door.sealKind
  if (seal === 'overgrown') return refuses('Overgrown')
  if (!door.locked) return door.open ? closing(view, d) : does('Open')
  if (seal === 'keycard') {
    if (!hasKeycard(self, door.keyId)) return refuses('Needs keycard')
    return guest ? maybe('Try keycard') : does('Unlock')
  }
  if (seal === 'power') return refuses('Needs power cut')
  return guest && !learned.picked.has(d.id) ? maybe('Try lock') : { ...does('Unlock'), picks: true }
}

const objectAnswer = (view: IntentView, e: Entity, learned: Learned): Answer | undefined => {
  const def = OBJECTS[e.archetype]
  if (!def?.use && !def?.hackable) return undefined
  const guest = view.snapshot !== undefined
  const spent = guest ? learned.spent.has(e.id) : e.used === true
  if (def.hackable && !spent && (guest || e.wing !== undefined)) return guest ? maybe('Try power') : does('Cut power')
  if (!def.use) return refuses(spent ? 'Already cut' : 'Not wired')
  if (spent) return refuses('Empty')
  return guest ? maybe(def.use.gives === 'cash' ? 'Try for scrip' : `Try for ${payoutText(def.use.gives)}`) : does(`Take ${payoutText(def.use.gives, def.use.amount)}`)
}

/** Half a step of the wire's 1/32-tile grid, which every position is rounded to. */
const ROUNDING = 1 / 64

/** A guest walks on a prediction, which may sit half a tile from where the host
 * has it standing. The host chooses from there, so ask from there as well, and
 * from every corner that point could have been rounded from: only an object they
 * all name is a promise. */
const hostWouldAgree = (view: IntentView, self: Entity, target: Entity): boolean => {
  const at = view.snapshot?.at(self.id)
  if (!at) return true
  return [-ROUNDING, ROUNDING].every((dx) =>
    [-ROUNDING, ROUNDING].every((dy) => nearestInteractable(view.entities, { ...self, pos: { x: at.x + dx, y: at.y + dy } }) === target),
  )
}

/** A verb with nothing behind it: `handleInteract` knows only doors and objects. */
const VERBS: Record<string, string> = { talk: 'Talk', pickup: 'Grab', open: 'Open' }

/** What a press would do now, or undefined when the sim would not even look:
 * nothing in reach, or a player who is down, dead or holding cards. */
export const useIntent = (view: IntentView, learned: Learned = NOTHING_YET): UseIntent | undefined => {
  const self = view.self
  if (!self || self.dead || self.playerCtl?.downed || self.playerCtl?.draft) return undefined
  const target = nearestInteractable(view.entities, self)
  if (!target) return undefined
  if (!hostWouldAgree(view, self, target)) return { target, label: 'Use', kind: 'inert' }
  const answer = objectAnswer(view, target, learned) ?? (target.door ? doorAnswer(view, self, target, learned) : undefined)
  return { target, ...(answer ?? { label: VERBS[target.interact!.verb] ?? 'Use', kind: 'inert' }) }
}

/** The tag, in world tiles. */
export interface UseTag {
  id: number
  x: number
  y: number
  text: string
  /** Use does something here, so the tag shows its button. */
  acts: boolean
  /** 0..1, for the fade in. It never fades out: a stale promise is a wrong one. */
  alpha: number
  /** The player stands beside or north of the thing, so the tag hangs under it. */
  below: boolean
  /** Where the player stands, so the tag can keep off them. */
  self: { x: number; y: number }
  /** Friends down nearby, whose marks matter more than this one. */
  fallen: readonly { x: number; y: number }[]
}

export interface UseHint {
  /** `menu`: a menu is up, so the world keeps quiet. */
  update(view: RenderView, menu?: boolean): { intent?: UseIntent; tag?: UseTag }
}

/** Ticks of standing by a thing before its tag shows. */
const SETTLE_TICKS = 6
/** The same for a sign that offers nothing worth hurrying for: a refusal, or
 * shutting a door the player has only just come through. */
const LINGER_TICKS = 20
const FADE_TICKS = 5
/** Slower than this, in tiles a tick, counts as standing (a walk is 0.15). */
const STANDING = 0.075
/** A blow landing this near, in tiles, is this player's fight, for this long. */
const FIGHT_RANGE = 6
const FIGHT_TICKS = 45
/** Near enough, in tiles, for a fallen friend's marks to meet the tag. */
const FALLEN_RANGE = 5
/** How far whoever stands in a doorway sticks up out of it, in tiles. */
const A_HEAD = 0.35
/** A guest's own pick ends on an event; if that is lost, this long after it was due. */
const PICK_GRACE_TICKS = 15

export const createUseHint = (): UseHint => {
  const readEvents = createEventReader()
  const learned = { seals: new Map<number, SealKind>(), picked: new Set<number>(), spent: new Set<number>() }
  let level: RenderView['level'] | undefined
  let tick = -1
  let sign = ''
  let settled = 0
  let below = false
  let fightUntil = -Infinity
  let picking: { doorId: number; until: number } | undefined

  /** Ids are dealt afresh on every floor and in every run. */
  const forget = (): void => {
    learned.seals.clear()
    learned.picked.clear()
    learned.spent.clear()
    sign = ''
    fightUntil = -Infinity
    picking = undefined
  }

  const hear = (ev: SimEvent, view: RenderView, self: Entity | undefined): void => {
    switch (ev.type) {
      case 'floorChange':
        return forget()
      case 'use':
        return void learned.spent.add(ev.entityId)
      case 'sealDenied':
        return void learned.seals.set(ev.entityId, ev.sealKind)
      case 'pickStart':
        learned.picked.add(ev.entityId)
        if (ev.byId === self?.id) picking = { doorId: ev.entityId, until: view.tick + ev.ticks + PICK_GRACE_TICKS }
        return
      case 'pickCancel':
      case 'doorToggle':
      case 'doorBreach':
        if (picking?.doorId === ev.entityId) picking = undefined
        return
      case 'hit': {
        if (!self || Math.hypot(ev.x - self.pos.x, ev.y - self.pos.y) > FIGHT_RANGE) return
        if (view.entities.find((e) => e.id === ev.targetId)?.kind !== 'interactable') fightUntil = view.tick + FIGHT_TICKS
      }
    }
  }

  return {
    update(view, menu = false) {
      const events = readEvents(view)
      if (view.level !== level) forget()
      level = view.level
      const passed = view.tick - tick
      tick = view.tick
      const self = view.self
      for (const ev of events) hear(ev, view, self)
      if (picking && view.tick > picking.until) picking = undefined

      const intent = useIntent(view, learned)
      const fallen = self ? view.entities.filter((e) => e !== self && e.playerCtl?.downed && !e.dead).map((e) => e.pos) : []
      const near = (range: number) => (at: { x: number; y: number }): boolean => !!self && Math.hypot(at.x - self.pos.x, at.y - self.pos.y) < range
      // Hands on a friend are reviving them: that has its own mark, and all the attention.
      const busy =
        fallen.some(near(INTERACT_RANGE)) ||
        menu || view.gameOver || !self || view.tick < fightUntil || isMovementLocked(self) || picking !== undefined || self.playerCtl?.channel !== undefined
      // On a host the lock prompt speaks for a lock, with its level and its time.
      const prompted = intent?.picks && !view.snapshot
      if (!intent || !self || busy || prompted || intent.kind === 'inert') {
        sign = ''
        return { intent, tag: undefined }
      }

      const { target, label, kind } = intent
      const wants = kind === 'refuses' || label === 'Close' ? LINGER_TICKS : SETTLE_TICKS
      const now = `${target.id} ${label}`
      if (now !== sign) {
        sign = now
        settled = 0
        below = false
      } else if (settled >= wants || Math.hypot(self.pos.x - self.prevPos.x, self.pos.y - self.prevPos.y) < STANDING) {
        settled += Math.max(0, passed)
      }
      if (settled < wants) return { intent, tag: undefined }
      // Level with the thing, or north of it, the player's own head is where the
      // tag would hang.
      below = self.pos.y < target.pos.y + (below ? 0.35 : 0.15)
      return {
        intent,
        tag: {
          id: target.id,
          x: target.pos.x,
          y: target.pos.y - (label === 'Blocked' && !below ? A_HEAD : 0),
          text: label,
          acts: kind !== 'refuses',
          alpha: Math.min(1, (settled - wants + 1) / FADE_TICKS),
          below,
          self: self.pos,
          fallen: fallen.filter(near(FALLEN_RANGE)),
        },
      }
    },
  }
}
