// The rout and the rage: a raid that loses its bell (or half its divers) runs,
// and a hound that yelps brings the pack down on whoever hurt it.

import { describe, expect, it } from 'vitest'
import { createEventLog } from '../app/eventLog'
import type { Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { spawnNpc } from '../game/populate'
import { applyScenario } from '../game/scenarios'
import { TIDE_GROUND } from '../game/stages/tideGround'
import { applyDamage } from '../game/systems/combat'
import { HOWL_RADIUS, membersOf, spawnPack, spawnRaid } from '../game/systems/groups'
import { stageWorld, walledRoom, worldFromRows } from '../game/testkit'
import type { SimEvent } from '../game/types'
import type { World } from '../game/world'
import { createGroupBeatsTracker, GLARE_TICKS, HOWL_TICKS, ROUT_TICKS, routToast, type GroupBeatsUi } from './groupBeatsModel'
import { SEATS, watch } from './tellsTestkit'

const bog = (): { w: World; player: Entity } => {
  const w = worldFromRows(walledRoom(48, 30), { seed: 4 })
  const player = spawnPlayer(w, 0, 8.5, 15.5)
  player.health = { hp: 100000, max: 100000, iframes: 0 }
  return { w, player }
}
const shoot = (w: World, target: Entity, by: Entity, amount: number): void => {
  target.health!.iframes = 0
  applyDamage(w, target, amount, by.pos.x, by.pos.y, 0, by.id)
}
const role = (w: World, group: number, r: string): Entity[] => membersOf(w, group).filter((m) => m.ai!.group!.role === r)
const quiet: GroupBeatsUi = { routs: [], flags: [], howls: [], glares: [] }

describe.each(SEATS)('the rout, on the %s', (seat) => {
  it('drop the leader: the bell cracks where it fell, and every survivor carries a white flag', () => {
    const { w, player } = bog()
    const g = spawnRaid(w, 'assault', { x: 24.5, y: 15.5 }, player, ['leader', 'medic', 'grunt', 'grunt', 'grunt'])
    const tracker = createGroupBeatsTracker()
    const screen = watch(w, seat)
    let ui = tracker.update(screen.view())
    screen.run(10, (v) => (ui = tracker.update(v)))
    expect(ui).toEqual(quiet)
    const leader = role(w, g.id, 'leader')[0]
    const fell = { x: 0, y: 0 }
    screen.strike(() => {
      Object.assign(fell, leader.pos)
      shoot(w, leader, player, 9999)
    })
    screen.run(2, (v) => (ui = tracker.update(v)))
    expect(ui.routs).toHaveLength(1)
    expect(ui.routs[0].reason).toBe('leader')
    expect(Math.hypot(ui.routs[0].x - fell.x, ui.routs[0].y - fell.y)).toBeLessThan(0.01)
    expect([...ui.flags].sort()).toEqual(membersOf(w, g.id).map((m) => m.id).sort())
    expect(ui.flags).toHaveLength(4)
  })

  it('wear them down: the thinned ranks are shown where the survivors stood, not a bell', () => {
    const { w, player } = bog()
    const g = spawnRaid(w, 'assault', { x: 24.5, y: 15.5 }, player, ['grunt', 'grunt', 'grunt', 'grunt'])
    const tracker = createGroupBeatsTracker()
    const screen = watch(w, seat)
    let ui = tracker.update(screen.view())
    screen.run(10, (v) => (ui = tracker.update(v)))
    const [a, b] = membersOf(w, g.id)
    screen.strike(() => shoot(w, a, player, 9999))
    screen.run(5, (v) => (ui = tracker.update(v)))
    expect(ui).toEqual(quiet) // one down is not a rout
    screen.strike(() => shoot(w, b, player, 9999))
    let routed: { x: number; y: number } | undefined
    screen.run(2, (v) => {
      ui = tracker.update(v)
      for (const ev of w.events) if (ev.type === 'raidRouted') routed = ev
    })
    expect(ui.routs).toEqual([expect.objectContaining({ reason: 'casualties', x: routed!.x, y: routed!.y })])
    expect(ui.flags).toHaveLength(2)
  })

  it('a flag comes down with its bearer; the beat passes and the runners keep theirs', () => {
    const { w, player } = bog()
    const g = spawnRaid(w, 'assault', { x: 24.5, y: 15.5 }, player, ['leader', 'grunt', 'grunt'])
    const tracker = createGroupBeatsTracker()
    const screen = watch(w, seat)
    let ui = tracker.update(screen.view())
    screen.run(5, (v) => (ui = tracker.update(v)))
    screen.strike(() => shoot(w, role(w, g.id, 'leader')[0], player, 9999))
    screen.run(3, (v) => (ui = tracker.update(v)))
    const [first, second] = role(w, g.id, 'grunt')
    screen.strike(() => shoot(w, first, player, 9999))
    screen.run(ROUT_TICKS, (v) => (ui = tracker.update(v)))
    expect(ui.routs).toEqual([])
    expect(ui.flags).toEqual([second.id])
    screen.strike(() => (second.dead = true))
    screen.run(2, (v) => (ui = tracker.update(v)))
    expect(ui).toEqual(quiet)
  })

  it('a wounded raider that runs is not a rout, and the raid next door keeps its nerve', () => {
    const { w, player } = bog()
    const broken = spawnRaid(w, 'assault', { x: 24.5, y: 8.5 }, player, ['leader', 'grunt', 'grunt'])
    const steady = spawnRaid(w, 'assault', { x: 24.5, y: 22.5 }, player, ['leader', 'grunt', 'grunt', 'grunt'])
    const hurt = role(w, steady.id, 'grunt')[0]
    hurt.health!.hp = 1
    const tracker = createGroupBeatsTracker()
    const screen = watch(w, seat)
    let ui = tracker.update(screen.view())
    screen.run(40, (v) => {
      ui = tracker.update(v)
      expect(ui.flags).toEqual([])
    })
    screen.strike(() => shoot(w, role(w, broken.id, 'leader')[0], player, 9999))
    screen.run(30, (v) => (ui = tracker.update(v)))
    const steadyIds = membersOf(w, steady.id).map((m) => m.id)
    expect(ui.flags.length).toBeGreaterThan(0)
    expect(ui.flags.filter((id) => steadyIds.includes(id))).toEqual([])
  })

  it('one slow frame over the whole rout still shows it', () => {
    const { w, player } = bog()
    const g = spawnRaid(w, 'assault', { x: 24.5, y: 15.5 }, player, ['leader', 'grunt', 'grunt'])
    const tracker = createGroupBeatsTracker()
    const screen = watch(w, seat)
    tracker.update(screen.view())
    screen.run(5, (v) => tracker.update(v), 5)
    screen.strike(() => shoot(w, role(w, g.id, 'leader')[0], player, 9999))
    let ui = quiet
    screen.run(8, (v) => (ui = tracker.update(v)), 8)
    expect(ui.routs).toHaveLength(1)
    expect(ui.flags).toHaveLength(2)
  })
})

describe('the rout toast', () => {
  const routed = (reason: 'leader' | 'casualties') => routToast({ type: 'raidRouted', groupId: 1, reason, x: 0, y: 0, count: 3 })
  it('says why the raid broke, in one short line each', () => {
    expect(routed('leader')).toMatch(/bell/i)
    expect(routed('casualties')).not.toMatch(/bell/i)
    for (const r of ['leader', 'casualties'] as const) expect(routed(r)!.length).toBeLessThanOrEqual(36)
  })
  it('stays silent for every other group beat', () => {
    expect(routToast({ type: 'packRage', groupId: 1, targetId: 2, x: 0, y: 0, count: 3 })).toBeUndefined()
  })
})

describe('the packet that lands late', () => {
  it('between two frames of one tick, still breaks the raid once', () => {
    const { w } = bog()
    const { entities } = watch(w, 'guest').view()
    const tracker = createGroupBeatsTracker()
    const log = createEventLog()
    const rout: SimEvent = { type: 'raidRouted', groupId: 1, reason: 'casualties', x: 20, y: 15, count: 2 }
    const starts: number[] = []
    for (const [tick, events] of [[99, []], [100, []], [100, [rout]], [101, []], [102, []]] as [number, SimEvent[]][]) {
      log.frame(tick, events)
      const ui = tracker.update({ tick, runEpoch: 1, entities, events: [], eventLog: log.entries })
      starts.push(ui.routs.length)
      expect(ui.routs.filter((r) => r.age !== tick - 100)).toEqual([])
    }
    expect(starts).toEqual([0, 0, 1, 1, 1])
  })
})

describe.each(SEATS)('the rage, on the %s', (seat) => {
  const pack = (n = 4): { w: World; player: Entity; hounds: Entity[] } => {
    const { w, player } = bog()
    const g = spawnPack(w, { x: 20.5, y: 15.5 }, n)!
    return { w, player, hounds: membersOf(w, g.id) }
  }

  it('the hurt hound howls, and the teeth come out nearest first until the whole pack shows them', () => {
    const { w, player, hounds } = pack()
    const tracker = createGroupBeatsTracker()
    const screen = watch(w, seat)
    let ui = tracker.update(screen.view())
    screen.run(5, (v) => (ui = tracker.update(v)))
    expect(ui).toEqual(quiet)
    const hurt = hounds[2]
    screen.strike(() => shoot(w, hurt, player, 1))
    const bared = new Map<number, number>()
    let howled = 0
    screen.run(HOWL_TICKS + GLARE_TICKS, (v) => {
      ui = tracker.update(v)
      for (const h of ui.howls) {
        howled++
        expect(h.id).toBe(hurt.id)
      }
      for (const f of ui.glares) if (!bared.has(f.id)) bared.set(f.id, w.tick)
    })
    expect(howled).toBe(HOWL_TICKS)
    expect([...bared.keys()].sort()).toEqual(hounds.map((h) => h.id).sort())
    expect(Math.min(...bared.values())).toBe(bared.get(hurt.id))
    screen.run(GLARE_TICKS, (v) => (ui = tracker.update(v)))
    expect(ui).toEqual(quiet) // a beat, not a badge
  })

  it('a second pack in earshot answers the same throat, later than the first', () => {
    const { w, player, hounds } = pack(3)
    const far = spawnPack(w, { x: 20.5 + HOWL_RADIUS - 2, y: 15.5 }, 3)!
    const others = membersOf(w, far.id).map((h) => h.id)
    const tracker = createGroupBeatsTracker()
    const screen = watch(w, seat)
    tracker.update(screen.view())
    screen.run(3, (v) => tracker.update(v))
    screen.strike(() => shoot(w, hounds[0], player, 1))
    const bared = new Map<number, number>()
    screen.run(HOWL_TICKS + GLARE_TICKS, (v) => {
      const ui = tracker.update(v)
      expect(new Set(ui.howls.map((h) => h.id)).size).toBeLessThanOrEqual(1)
      for (const f of ui.glares) if (!bared.has(f.id)) bared.set(f.id, w.tick)
    })
    expect(bared.size).toBe(6)
    const at = (ids: number[]): number => Math.min(...ids.map((id) => bared.get(id)!))
    expect(at(others)).toBeGreaterThan(at(hounds.map((h) => h.id)))
  })

  it('a pack out of earshot keeps its eyes dark', () => {
    const { w, player, hounds } = pack(3)
    const far = spawnPack(w, { x: 20.5 + HOWL_RADIUS + 6, y: 26.5 }, 3)!
    const tracker = createGroupBeatsTracker()
    const screen = watch(w, seat)
    tracker.update(screen.view())
    screen.run(3, (v) => tracker.update(v))
    screen.strike(() => shoot(w, hounds[0], player, 1))
    const lit = new Set<number>()
    screen.run(HOWL_TICKS + GLARE_TICKS, (v) => tracker.update(v).glares.forEach((f) => lit.add(f.id)))
    expect(lit.size).toBe(3)
    expect(membersOf(w, far.id).filter((h) => lit.has(h.id))).toEqual([])
  })

  it('play again: a new run whose tick runs on inherits no flag, bell or howl', () => {
    const { w, player, hounds } = pack()
    const g = spawnRaid(w, 'assault', { x: 38.5, y: 5.5 }, player, ['leader', 'grunt', 'grunt'])
    const tracker = createGroupBeatsTracker()
    const screen = watch(w, seat)
    let v = screen.view()
    tracker.update(v)
    screen.run(3, (view) => tracker.update(view))
    screen.strike(() => {
      shoot(w, hounds[0], player, 1)
      shoot(w, role(w, g.id, 'leader')[0], player, 9999)
    })
    let ui = quiet
    screen.run(6, (view) => (ui = tracker.update((v = view))))
    expect([ui.routs.length, ui.flags.length, ui.howls.length]).toEqual([1, 2, 1])
    expect(tracker.update({ ...v, tick: v.tick + 1, runEpoch: 2, eventLog: [] })).toEqual(quiet)
  })

  it('no howl from a hound a stalker bit, none from one shot dead outright, and no second howl mid-rage', () => {
    const { w, player, hounds } = pack()
    const stalker = spawnNpc(w, 'stalker', 30.5, 25.5)
    const tracker = createGroupBeatsTracker()
    const screen = watch(w, seat)
    tracker.update(screen.view())
    let howls = 0
    const count = (n: number): number => {
      howls = 0
      screen.run(n, (v) => (howls += tracker.update(v).howls.length))
      return howls
    }
    screen.strike(() => shoot(w, hounds[0], stalker, 1))
    expect(count(20)).toBe(0)
    screen.strike(() => shoot(w, hounds[0], player, 9999))
    expect(count(20)).toBe(0)
    screen.strike(() => shoot(w, hounds[1], player, 1))
    expect(count(HOWL_TICKS + 2)).toBe(HOWL_TICKS)
    screen.strike(() => shoot(w, hounds[2], player, 1))
    expect(count(20)).toBe(0)
  })
})

describe('the set-pieces the owner can open', () => {
  it('hound-ring and tide-staging both play their beat on the tide ground', () => {
    const ring = stageWorld(3, 'normal', TIDE_GROUND)
    applyScenario(ring, 'hound-ring')
    const me = ring.entities.find((e) => e.playerCtl)!
    const tracker = createGroupBeatsTracker()
    const screen = watch(ring, 'host')
    tracker.update(screen.view())
    screen.strike(() => shoot(ring, ring.entities.find((e) => e.ai?.group?.role === 'hound')!, me, 1))
    let ui = quiet
    screen.run(2, (v) => (ui = tracker.update(v)))
    expect(ui.howls).toHaveLength(1)
  })
})
