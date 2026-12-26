// Pure view-model for two group-layer moments (systems/groups.ts) that used to
// pass without a sign. The pixi layer (tellsLayer.ts) only draws the output.
//
//   routs — a raid's nerve breaks (`raidRouted`): the leader's bell cracks where
//           it fell, or the thinned ranks show where the survivors stood
//   flags — every survivor of a rout carries a white flag until it is gone, so
//           a runner reads as beaten and not as repositioning
//   howls — the hurt hound calls the pack (`packRage`)
//   glares — each hound it reaches turns, eyes lit, nearest first; a second pack
//           in earshot answers the same howl
//
// Events only, so a guest sees the same. The two things an event leaves out are
// read off what a guest has too: a guest's bodies carry no `ai.group`, so its
// routed raiders are the ones whose `aiGoal` says they fled as the raid broke,
// and its pack is the one the news names, or from an older host the `count`
// hounds nearest the centre.

import { createEventReader } from '../app/eventLog'
import type { RenderView } from '../app/session'
import type { PackNews } from '../net/protocol/messages'
import { NPCS } from '../game/data/npcs'
import type { Entity } from '../game/entity'
import { FLEE } from '../game/systems/goalCodes'
import { SIM_RATE, type EntityId, type SimEvent } from '../game/types'

export interface GroupBeatsUi {
  routs: { reason: 'leader' | 'casualties'; x: number; y: number; age: number }[]
  flags: EntityId[]
  howls: { id: EntityId; age: number }[]
  glares: { id: EntityId; age: number }[]
}

export const ROUT_TICKS = 66
export const HOWL_TICKS = 30
export const GLARE_TICKS = 42

/** Tiles a howl travels per tick, and the longest it keeps a hound waiting. */
const HOWL_PACE = 0.45
const HOWL_LAG_MAX = 24
/** A blow lands after the group system has run, so the rage or rout it causes is
 * the next tick's event. A friend's line can choke between the two and pass the
 * second on a good while later: a second of slack. */
const CAUSE_TICKS = SIM_RATE
/** A roused pack answers the howl in the very same breath. */
const ANSWER_TICKS = 4

const RAID_BRAINS: ReadonlySet<string> = new Set(['raider', 'mender', 'mortar'])
const brain = (e: Entity): string | undefined => NPCS[e.archetype]?.behavior
const isLeader = (e: Entity): boolean => e.archetype === 'bellwether'
const isHound = (e: Entity): boolean => brain(e) === 'hound'

type View = Pick<RenderView, 'tick' | 'runEpoch' | 'entities' | 'events' | 'eventLog'>
type Of<T extends SimEvent['type']> = Extract<SimEvent, { type: T }>

export interface GroupBeatsTracker {
  update(view: View): GroupBeatsUi
}

/** The one line of text these moments get: why the raid broke. */
export const routToast = (ev: SimEvent): string | undefined => {
  if (ev.type !== 'raidRouted') return undefined
  return ev.reason === 'leader' ? 'Their bell is down. The raid runs!' : 'Too few left. The raid runs!'
}

export const createGroupBeatsTracker = (): GroupBeatsTracker => {
  const read = createEventReader()
  /** Bell-bearers seen alive: a `death` names an id, and by then it is swept. */
  const leaders = new Set<EntityId>()
  const flags = new Set<EntityId>()
  /** Last tick each hound was hit. */
  const bitten = new Map<EntityId, number>()
  let fallen: { x: number; y: number; at: number } | undefined
  let routs: { reason: 'leader' | 'casualties'; x: number; y: number; at: number }[] = []
  let howls: { id: EntityId; x: number; y: number; at: number }[] = []
  let glares: { id: EntityId; at: number }[] = []
  let lastTick = -1
  let epoch: number | undefined

  const forget = (): void => {
    leaders.clear()
    flags.clear()
    bitten.clear()
    fallen = undefined
    routs = []
    howls = []
    glares = []
  }

  const rout = (ev: Of<'raidRouted'>, at: number, news: readonly SimEvent[], byId: ReadonlyMap<EntityId, Entity>): void => {
    const where = ev.reason === 'leader' && fallen && at - fallen.at <= CAUSE_TICKS ? fallen : ev
    routs.push({ reason: ev.reason, x: where.x, y: where.y, at })
    for (const e of byId.values()) if (e.ai?.group?.id === ev.groupId) flags.add(e.id)
    for (const g of news) {
      if (g.type !== 'aiGoal' || g.goal !== FLEE) continue
      const e = byId.get(g.entityId)
      if (e && !e.ai && RAID_BRAINS.has(brain(e) ?? '')) flags.add(e.id)
    }
  }

  const rage = (ev: Of<'packRage'>, at: number, hounds: readonly Entity[]): void => {
    const far = (e: Entity, p: { x: number; y: number }): number => Math.hypot(e.pos.x - p.x, e.pos.y - p.y)
    const named = (ev as PackNews).pack
    const pack = hounds.some((e) => e.ai)
      ? hounds.filter((e) => e.ai?.group?.id === ev.groupId)
      : named
      ? hounds.filter((e) => named.includes(e.id))
      : [...hounds].sort((a, b) => far(a, ev) - far(b, ev) || a.id - b.id).slice(0, ev.count)
    // The throat: the packmate just hit. A pack roused by another's howl has none
    // of its own and answers that one.
    const hurt = pack
      .filter((e) => at - (bitten.get(e.id) ?? -Infinity) <= CAUSE_TICKS)
      .sort((a, b) => bitten.get(b.id)! - bitten.get(a.id)! || a.id - b.id)[0]
    if (hurt) howls.push({ id: hurt.id, x: hurt.pos.x, y: hurt.pos.y, at })
    const last = howls.at(-1)
    const from = last && at - last.at <= ANSWER_TICKS ? last : ev
    for (const e of pack) glares.push({ id: e.id, at: at + Math.min(HOWL_LAG_MAX, Math.round(far(e, from) / HOWL_PACE)) })
  }

  return {
    update(view) {
      const { tick } = view
      if (tick < lastTick || view.runEpoch !== epoch) forget()
      lastTick = tick
      epoch = view.runEpoch

      const byId = new Map(view.entities.filter((e) => !e.dead).map((e) => [e.id, e]))
      const hounds = [...byId.values()].filter(isHound)
      const news = read(view)
      for (const ev of news) {
        if (ev.type === 'hit') bitten.set(ev.targetId, tick)
        else if (ev.type === 'death' && leaders.has(ev.entityId)) fallen = { x: ev.x, y: ev.y, at: tick }
        else if (ev.type === 'raidRouted') rout(ev, tick, news, byId)
        else if (ev.type === 'packRage') rage(ev, tick, hounds)
      }
      for (const e of byId.values()) if (isLeader(e)) leaders.add(e.id)
      for (const [id, at] of bitten) if (tick - at > CAUSE_TICKS) bitten.delete(id)

      routs = routs.filter((r) => tick - r.at < ROUT_TICKS)
      howls = howls.filter((h) => tick - h.at < HOWL_TICKS)
      glares = glares.filter((f) => tick - f.at < GLARE_TICKS)
      return {
        routs: routs.map(({ at, ...r }) => ({ ...r, age: tick - at })),
        flags: [...flags].filter((id) => byId.has(id)),
        howls: howls.filter((h) => byId.has(h.id)).map((h) => ({ id: h.id, age: tick - h.at })),
        glares: glares.filter((f) => f.at <= tick && byId.has(f.id)).map((f) => ({ id: f.id, age: tick - f.at })),
      }
    },
  }
}
