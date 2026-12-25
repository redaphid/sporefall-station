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
import { membersOf, spawnPack, spawnRaid } from '../game/systems/groups'
import { runTicks, walledRoom, worldFromRows } from '../game/testkit'
import type { World } from '../game/world'
import { toWireEntity } from '../net/protocol/messages'
import { createGroupBeatsTracker } from './groupBeatsModel'
import { createSnitchTracker } from './snitchModel'

/** Host ticks between two snapshots. */
const SNAP_EVERY = 3

/** Every id each tell was seen on, by the friend. */
const friendSees = async (w: World, blow: () => void, ticks: number) => {
  expect(w.entities.every((e) => e.id < SELF)).toBe(true) // the friend's own body takes the next id
  const g = await netGuest()
  const log = createEventLog()
  const snitch = createSnitchTracker()
  const beats = createGroupBeatsTracker()
  const saw = { runs: new Set<number>(), tips: new Set<number>(), routs: new Set<string>(), flags: new Set<number>(), howls: new Set<number>(), glares: new Set<number>() }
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
      s.tips.forEach((t) => saw.tips.add(t.fromId))
      b.routs.forEach((r) => saw.routs.add(r.reason))
      b.flags.forEach((id) => saw.flags.add(id))
      b.howls.forEach((h) => saw.howls.add(h.id))
      b.glares.forEach((f) => saw.glares.add(f.id))
    }
    runTicks(w, new Map(), 1)
    if (i === 9) blow()
    for (const e of w.entities) if (e.dead) w.byId.delete(e.id)
    w.entities = w.entities.filter((e) => !e.dead)
    if (w.events.length > 0) g.events(...w.events)
  }
  return saw
}

const deck = (): { w: World; host: Entity } => {
  const w = worldFromRows(walledRoom(48, 30), { seed: 12 })
  const host = spawnPlayer(w, 0, 10.5, 15.5)
  host.health = { hp: 100000, max: 100000, iframes: 0 }
  return { w, host }
}
const ids = (list: readonly Entity[]): number[] => list.map((e) => e.id).sort()

describe("on a friend's phone", () => {
  it('the settler that saw the host shoot runs, and tells', async () => {
    const { w, host } = deck()
    const victim = spawnNpc(w, 'civilian', 12.5, 15.5)
    const witness = spawnNpc(w, 'civilian', 15.5, 17.5)
    spawnNpc(w, 'warden', 25.5, 15.5).ai!.guard = true
    const saw = await friendSees(w, () => applyDamage(w, victim, 999, host.pos.x, host.pos.y, 0, host.id), 300)
    expect([...saw.runs]).toEqual([witness.id])
    expect([...saw.tips]).toEqual([witness.id])
  })

  it('the raid breaks with its bell, and the runners carry flags', async () => {
    const { w, host } = deck()
    const raid = spawnRaid(w, 'assault', { x: 24.5, y: 15.5 }, host, ['leader', 'grunt', 'grunt'])
    const leader = membersOf(w, raid.id).find((m) => m.archetype === 'bellwether')!
    const grunts = ids(membersOf(w, raid.id).filter((m) => m !== leader))
    const saw = await friendSees(w, () => applyDamage(w, leader, 9999, host.pos.x, host.pos.y, 0, host.id), 40)
    expect([...saw.routs]).toEqual(['leader'])
    expect([...saw.flags].sort()).toEqual(grunts)
  })

  it('the hurt hound howls and the pack turns', async () => {
    const { w, host } = deck()
    const hounds = membersOf(w, spawnPack(w, { x: 20.5, y: 15.5 }, 4)!.id)
    const saw = await friendSees(w, () => applyDamage(w, hounds[0], 1, host.pos.x, host.pos.y, 0, host.id), 60)
    expect([...saw.howls]).toEqual([hounds[0].id])
    expect([...saw.glares].sort()).toEqual(ids(hounds))
  })
})
