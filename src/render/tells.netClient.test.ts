// The friend across the bog: a real client session, fed a real world's snapshots
// and events at the host's rate, drawing two frames a tick the way main.ts does.
// Whatever the host sees told, broken or roused, the friend must see too.

import { describe, expect, it } from 'vitest'
import { createEventLog } from '../app/eventLog'
import { netGuest, SELF } from '../app/netGuestTestkit'
import type { Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { spawnNpc } from '../game/populate'
import { applyDamage } from '../game/systems/combat'
import { ALERT } from '../game/systems/goalCodes'
import { membersOf, spawnPack, spawnRaid } from '../game/systems/groups'
import { runTicks, walledRoom, worldFromRows } from '../game/testkit'
import type { SimEvent } from '../game/types'
import type { World } from '../game/world'
import { toWireEntity, wireEvents } from '../net/protocol/messages'
import { createGroupBeatsTracker } from './groupBeatsModel'
import { createSnitchTracker } from './snitchModel'

/** Host ticks between two snapshots. */
const SNAP_EVERY = 3

/** Every id each tell was seen on, by the friend. Snapshots come on time; events
 * wait on a busy link and arrive `held` ticks' worth joined in one message. The
 * link chokes on whatever follows the blow, for `choked` ticks.
 * `untrue` counts frames whose bubble the host's own settler does not bear out. */
const friendSees = async (w: World, blow: () => void, ticks: number, held: number, choked = 0) => {
  expect(w.entities.every((e) => e.id < SELF)).toBe(true) // the friend's own body takes the next id
  const g = await netGuest()
  const log = createEventLog()
  const snitch = createSnitchTracker()
  const beats = createGroupBeatsTracker()
  const saw = { runs: new Set<number>(), tips: new Set<number>(), routs: new Set<string>(), bells: new Map<string, { x: number; y: number }>(), flags: new Set<number>(), howls: new Set<number>(), glares: new Set<number>() }
  let queue: SimEvent[] = []
  let untrue = 0
  for (let i = 0; i < ticks; i++) {
    if (i % SNAP_EVERY === 0) g.snap(...w.entities.map((e) => toWireEntity(e, w.tick)))
    g.session.tick()
    for (let frame = 0; frame < 2; frame++) {
      const drawn = g.session.renderView()
      log.frame(drawn.tick, drawn.events)
      const view = { ...drawn, eventLog: log.entries }
      expect(view.entities.some((e) => e.ai)).toBe(false) // nothing here was read off a brain
      const s = snitch.update(view)
      const b = beats.update(view)
      s.runs.forEach((r) => saw.runs.add(r.id))
      if (s.runs.some((r) => w.byId.get(r.id)?.ai?.goal !== ALERT)) untrue++
      s.tips.forEach((t) => saw.tips.add(t.fromId))
      b.routs.forEach((r) => {
        saw.routs.add(r.reason)
        saw.bells.set(`${r.x},${r.y}`, r)
      })
      b.flags.forEach((id) => saw.flags.add(id))
      b.howls.forEach((h) => saw.howls.add(h.id))
      b.glares.forEach((f) => saw.glares.add(f.id))
    }
    runTicks(w, new Map(), 1)
    if (i === 9) blow()
    for (const e of w.entities) if (e.dead) w.byId.delete(e.id)
    w.entities = w.entities.filter((e) => !e.dead)
    queue.push(...w.events)
    if (i % held === 0 && queue.length > 0 && (i <= 9 || i > 9 + choked)) {
      g.events(...wireEvents(queue))
      queue = []
    }
  }
  return { ...saw, untrue }
}

const deck = (): { w: World; host: Entity } => {
  const w = worldFromRows(walledRoom(48, 30), { seed: 12 })
  const host = spawnPlayer(w, 0, 10.5, 15.5)
  host.health = { hp: 100000, max: 100000, iframes: 0 }
  return { w, host }
}
const ids = (list: readonly Entity[]): number[] => list.map((e) => e.id).sort()

describe.each([1, 5])("on a friend's phone, events %i ticks to the message", (held) => {
  it('the settler that saw the host shoot runs, and tells', async () => {
    const { w, host } = deck()
    const victim = spawnNpc(w, 'civilian', 12.5, 15.5)
    const witness = spawnNpc(w, 'civilian', 15.5, 17.5)
    spawnNpc(w, 'warden', 25.5, 15.5).ai!.guard = true
    const saw = await friendSees(w, () => applyDamage(w, victim, 999, host.pos.x, host.pos.y, 0, host.id), 300, held)
    expect([...saw.runs]).toEqual([witness.id])
    expect([...saw.tips]).toEqual([witness.id])
    // Two frames a tick: a late "it told" leaves the bubble up that long, no more.
    expect(saw.untrue).toBeLessThanOrEqual(2 * held)
  })

  it('the raid breaks with its bell, and the runners carry flags', async () => {
    const { w, host } = deck()
    const raid = spawnRaid(w, 'assault', { x: 24.5, y: 15.5 }, host, ['leader', 'grunt', 'grunt'])
    const leader = membersOf(w, raid.id).find((m) => m.archetype === 'bellwether')!
    const grunts = ids(membersOf(w, raid.id).filter((m) => m !== leader))
    const saw = await friendSees(w, () => applyDamage(w, leader, 9999, host.pos.x, host.pos.y, 0, host.id), 40, held)
    expect([...saw.routs]).toEqual(['leader'])
    expect([...saw.flags].sort()).toEqual(grunts)
  })

  it('the hurt hound howls and the pack turns', async () => {
    const { w, host } = deck()
    const hounds = membersOf(w, spawnPack(w, { x: 20.5, y: 15.5 }, 4)!.id)
    const saw = await friendSees(w, () => applyDamage(w, hounds[0], 1, host.pos.x, host.pos.y, 0, host.id), 60, held)
    expect([...saw.howls]).toEqual([hounds[0].id])
    expect([...saw.glares].sort()).toEqual(ids(hounds))
  })
})

// The line drops its voice between the cry and the answer.
describe.each([3, 5, 12, 25])("on a friend's phone, when the line chokes for %i ticks after the blow", (choked) => {
  it('the bell still cracks where its bearer fell, not among the runners', async () => {
    const { w, host } = deck()
    const raid = spawnRaid(w, 'assault', { x: 24.5, y: 15.5 }, host, ['leader', 'grunt', 'grunt'])
    const leader = membersOf(w, raid.id).find((m) => m.archetype === 'bellwether')!
    const saw = await friendSees(w, () => applyDamage(w, leader, 9999, host.pos.x, host.pos.y, 0, host.id), 60, 1, choked)
    const bells = [...saw.bells.values()]
    expect(bells).toHaveLength(1)
    expect(Math.hypot(bells[0].x - leader.pos.x, bells[0].y - leader.pos.y)).toBeLessThan(0.05)
  })

  it('the hurt hound is still the one that howls', async () => {
    const { w, host } = deck()
    const hounds = membersOf(w, spawnPack(w, { x: 20.5, y: 15.5 }, 4)!.id)
    const saw = await friendSees(w, () => applyDamage(w, hounds[2], 1, host.pos.x, host.pos.y, 0, host.id), 80, 1, choked)
    expect([...saw.howls]).toEqual([hounds[2].id])
    expect([...saw.glares].sort()).toEqual(ids(hounds))
  })
})
