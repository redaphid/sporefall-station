// Reading minds, on both phones. A host looks inside; a guest has only what the
// wire brings it, and must reach the same answer or keep quiet.

import { describe, expect, it } from 'vitest'
import { coopRig } from '../app/earshotTestkit'
import { createEventReader } from '../app/eventLog'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import { spawnNpc } from '../game/populate'
import { spawnRaid } from '../game/systems/groups'
import { applyStatus, PANIC_TICKS } from '../game/systems/statusFx'
import { arm, walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type SimEvent } from '../game/types'
import type { World } from '../game/world'
import { applyWireEntity, type WireEntity } from '../net/protocol/messages'
import { createMinds } from './minds'
import { verbMarks } from './verbMarkers'

/** A body as a guest has it: what the snapshot said, and nothing about its mind. */
const seen = (id: number, archetype: string, statuses: string[] = [], tick = 0): Entity => {
  const we: WireEntity = { id, archetype, x: 5, y: 5, facing: 0, hpPct: 1, flags: 0, statuses }
  return applyWireEntity(undefined, we, tick)
}
const goal = (entityId: number, goal: string, targetId?: number): SimEvent => ({ type: 'aiGoal', entityId, goal, prev: 'battle', ...(targetId === undefined ? {} : { targetId }) })
const hit = (targetId: number): SimEvent => ({ type: 'hit', x: 5, y: 5, targetId, amount: 3 })
const bolts = (id: number): SimEvent => goal(id, 'flee')

/** A guest's evening, a frame at a time: `[tick, events, bodies]`. */
const guest = () => {
  const minds = createMinds()
  const at = { floor: 1, runEpoch: 0 }
  return { minds, at, frame: (tick: number, events: SimEvent[], ...entities: Entity[]) => minds.update({ tick, ...at, events, entities }) }
}

const OTTO = 4
const lit = (tick = 0): Entity => seen(OTTO, 'mutant', ['burning'], tick)
const unlit = (): Entity => seen(OTTO, 'mutant')

describe('what a guest makes of a body on fire', () => {
  it.each([
    ['the flames first, the bolt a snapshot later', [], [bolts(OTTO)], true, true],
    ['the bolt first, the flames a snapshot later', [bolts(OTTO)], [], false, true],
    ['both at once', [bolts(OTTO)], [], true, true],
  ])('scared: %s', (_name, first, second, litFirst, litThen) => {
    const { minds, frame } = guest()
    frame(100, [], unlit())
    frame(103, first, litFirst ? lit() : unlit())
    frame(106, second, litThen ? lit() : unlit())
    expect(minds.scared(lit())).toBe(true)
  })

  it('runs for as long as the sim lets a first fright last, and no longer', () => {
    const { minds, frame } = guest()
    frame(100, [bolts(OTTO)], lit())
    frame(100 + PANIC_TICKS - 1, [], lit())
    expect(minds.scared(lit())).toBe(true)
    frame(100 + PANIC_TICKS, [], lit())
    expect(minds.scared(lit())).toBe(false)
  })

  it('stops when it is heard to turn and fight', () => {
    const { minds, frame } = guest()
    frame(100, [bolts(OTTO)], lit())
    frame(110, [goal(OTTO, 'battle', 1)], lit())
    expect(minds.scared(lit())).toBe(false)
  })

  it('burning a while already: a fresh hit sends it off, the crowd running past does not', () => {
    for (const [news, scared] of [[[hit(OTTO), bolts(OTTO)], true], [[bolts(OTTO)], false], [[hit(9), bolts(OTTO)], false]] as const) {
      const { minds, frame } = guest()
      frame(100, [], lit())
      frame(130, [hit(OTTO)], lit()) // an old bruise explains nothing
      frame(160, [...news], lit())
      expect(minds.scared(lit())).toBe(scared)
    }
  })

  it('put out and lit again is a new fright', () => {
    const { minds, frame } = guest()
    frame(100, [], lit())
    frame(200, [], unlit())
    frame(300, [bolts(OTTO)], lit())
    expect(minds.scared(lit())).toBe(true)
  })

  it('running from a person is not running from the flames', () => {
    const { minds, frame } = guest()
    frame(100, [], lit())
    frame(103, [goal(OTTO, 'flee', 1)], lit())
    expect(minds.scared(lit())).toBe(false)
  })

  it('set alight while already on the run, it is scared too: the host sends no word of that', () => {
    const { minds, frame } = guest()
    frame(100, [goal(OTTO, 'flee', 1)], unlit())
    frame(160, [], lit())
    expect(minds.scared(lit())).toBe(true)
  })

  it('no flames, no mark, however fast it runs', () => {
    const { minds, frame } = guest()
    frame(100, [hit(OTTO), bolts(OTTO)], unlit())
    expect(minds.scared(unlit())).toBe(false)
  })
})

describe('what a guest makes of the rest', () => {
  it('spore blinds what breathes it, not what grew from it', () => {
    const { minds } = guest()
    expect(minds.blind(seen(1, 'civilian', ['spore']))).toBe(true)
    expect(minds.blind(seen(2, 'mender', ['spore']))).toBe(false)
    expect(minds.blind(seen(3, 'civilian', ['wet']))).toBe(false)
    expect(minds.blind(seen(4, 'nobody-we-know', ['spore']))).toBe(true)
  })

  it('a Bog Mender is a medic, and nobody else is', () => {
    const { minds } = guest()
    expect(minds.medic(seen(1, 'mender'))).toBe(true)
    expect(minds.medic(seen(2, 'drowner'))).toBe(false)
  })

  it('a raider is hurt from the word "fallback" until it does anything else', () => {
    const { minds, frame } = guest()
    const grunt = seen(8, 'drowner')
    frame(100, [goal(8, 'fallback')], grunt)
    frame(500, [], grunt)
    expect(minds.hurt(grunt)).toBe(true)
    frame(503, [goal(8, 'pursue', 1)], grunt)
    expect(minds.hurt(grunt)).toBe(false)
  })
})

describe('ids get handed on', () => {
  const both = (g: ReturnType<typeof guest>): boolean[] => [g.minds.scared(lit()), g.minds.hurt(seen(8, 'drowner'))]
  const wound = () => {
    const g = guest()
    g.frame(100, [bolts(OTTO), goal(8, 'fallback')], lit(), seen(8, 'drowner'))
    expect(both(g)).toEqual([true, true])
    return g
  }
  it.each([
    ['a new floor', (g: ReturnType<typeof guest>) => ((g.at.floor = 2), g.frame(101, []))],
    ['a new run', (g: ReturnType<typeof guest>) => ((g.at.runEpoch = 1), g.frame(101, []))],
    ['a rewind', (g: ReturnType<typeof guest>) => g.frame(50, [])],
    ['their own deaths', (g: ReturnType<typeof guest>) => g.frame(101, [4, 8].map((entityId): SimEvent => ({ type: 'death', entityId, x: 5, y: 5 }) as SimEvent))],
  ])('%s ends what was known of the old owners', (_name, end) => {
    const g = wound()
    end(g)
    expect(both(g)).toEqual([false, false])
  })
})

it('a host looks inside and never listens to gossip', () => {
  const minds = createMinds()
  const calm = Object.assign(makeEntity('npc', 'mutant', 5, 5, 0.35), { id: OTTO, ai: {}, fx: { burning: { until: 999 } } }) as Entity
  minds.update({ tick: 100, floor: 1, events: [hit(OTTO), bolts(OTTO), goal(OTTO, 'fallback')], entities: [calm] })
  expect([minds.scared(calm), minds.hurt(calm), minds.medic(calm)]).toEqual([false, false, false])
  calm.lockout = { panic: { tier: 1, activeUntil: 101, guardUntil: 120, chainUntil: 200 } }
  expect(minds.scared(calm)).toBe(true)
})

// The two phones side by side: a raid with a medic, six bystanders, a phosphor
// hose going round and round, and spore on the air.
const deck = (seed: number): World => {
  const w = worldFromRows(walledRoom(34, 24), { seed })
  for (let i = 0; i < 6; i++) spawnNpc(w, i % 2 ? 'mutant' : 'civilian', 4.5 + i * 5, 4.5)
  return w
}
/** Frames a guest may trail the host by: its snapshots come every six. */
const TRAIL = 20

const watch = () => {
  const read = createEventReader()
  const minds = createMinds()
  const frames: { marks: Set<string>; here: Set<string> }[] = []
  const see = (drawn: RenderView): void => {
    const view = { ...drawn, events: read(drawn) }
    minds.update(view)
    const bodies = view.entities.filter((e) => !e.dead && e.kind === 'npc')
    const marks = new Set(verbMarks(bodies, minds).map((m) => `${m.verb} ${m.id}`))
    for (const e of bodies) {
      if (minds.hurt(e)) marks.add(`hurt ${e.id}`)
      if (minds.medic(e)) marks.add(`medic ${e.id}`)
    }
    frames.push({ marks, here: new Set(bodies.map((e) => String(e.id))) })
  }
  return { frames, see }
}

/** Every mark that came up on the host for a body the guest had in view, and
 * whether the guest got it; and the guest's marks the host never bore out. */
const compare = async (seed: number, lag: (i: number) => number) => {
  let turn = seed * 7
  const sweep = { sample: () => ({ ...emptyInput(), attack: true, aimX: Math.cos((turn / 45) * Math.PI), aimY: Math.sin((turn++ / 45) * Math.PI) }) }
  const rig = await coopRig({ makeWorld: deck, hostInput: sweep })
  const { world: w, self } = rig.hostSession
  arm(self, 'phosphorHose')
  for (const p of w.entities.filter((e) => e.playerCtl)) {
    p.health!.hp = p.health!.max = 1e6
    p.pos = p === self ? { x: 12.5, y: 12.5 } : { x: 13.5, y: 11.5 }
  }
  spawnRaid(w, 'assault', { x: 24.5, y: 12.5 }, self, ['medic', 'grunt', 'grunt', 'grunt'])
  for (const e of w.entities) if (e.health && e.ai) e.health.hp = e.health.max *= 3
  const [host, friend] = [watch(), watch()]
  rig.host.readers.push(host.see)
  rig.guest.readers.push(friend.see)
  await rig.play({
    frames: 900,
    lag,
    before: (i) => {
      const alive = w.entities.filter((e) => e.ai && !e.dead)
      if (i % 400 === 150) for (const e of alive) if (e.ai!.group?.role === 'grunt') e.health!.hp = e.health!.max * 0.25
      if (i % 200 === 100 && alive.length > 0) applyStatus(w, alive[(i / 100 + seed) % alive.length], 'spore', 60)
    },
  })
  const came = { panic: 0, blind: 0, hurt: 0, medic: 0 }
  const lost = { panic: 0, blind: 0, hurt: 0, medic: 0 }
  const untrue = { panic: 0, blind: 0, hurt: 0, medic: 0 }
  const kind = (mark: string) => mark.split(' ')[0] as keyof typeof came
  const n = Math.min(host.frames.length, friend.frames.length)
  const newAt = (f: typeof host.frames, i: number, mark: string): boolean => !f[i - 1]?.marks.has(mark)
  for (let i = 0; i < n - TRAIL; i++) {
    for (const m of host.frames[i].marks) {
      const id = m.split(' ')[1]
      if (!friend.frames[i].here.has(id)) continue
      // New on the host, or its wearer has just come into the guest's view.
      if (!newAt(host.frames, i, m) && friend.frames[i - 1]?.here.has(id)) continue
      came[kind(m)]++
      if (!friend.frames.slice(i, i + TRAIL).some((f) => f.marks.has(m))) lost[kind(m)]++
    }
    for (const m of friend.frames[i].marks) {
      if (!newAt(friend.frames, i, m)) continue
      if (!host.frames.slice(Math.max(0, i - TRAIL), i + 1).some((f) => f.marks.has(m))) untrue[kind(m)]++
    }
  }
  return { came, lost, untrue }
}

describe("a friend's phone shows the marks the host's does", () => {
  it.each([
    ['a clean link', () => 0],
    ['packets that bunch up', (i: number) => (i * 7919) % 9],
  ])('over %s', async (_name, lag) => {
    const sum = { came: { panic: 0, blind: 0, hurt: 0, medic: 0 }, lost: { panic: 0, blind: 0, hurt: 0, medic: 0 }, untrue: { panic: 0, blind: 0, hurt: 0, medic: 0 } }
    for (let seed = 1; seed <= 8; seed++) {
      const one = await compare(seed, lag)
      for (const k of ['came', 'lost', 'untrue'] as const) for (const v of ['panic', 'blind', 'hurt', 'medic'] as const) sum[k][v] += one[k][v]
    }
    for (const v of ['panic', 'blind', 'hurt', 'medic'] as const) expect(sum.came[v], v).toBeGreaterThanOrEqual(8)
    // Looked up in the data or told outright: never missing, never wrong.
    expect(sum.lost).toMatchObject({ blind: 0, hurt: 0, medic: 0 })
    expect(sum.untrue).toMatchObject({ blind: 0, hurt: 0, medic: 0 })
    // Worked out: a body already on the run when a hit feeds its flames says nothing.
    expect(sum.lost.panic / sum.came.panic).toBeLessThan(0.2)
    expect(sum.untrue.panic / sum.came.panic).toBeLessThan(0.1)
  })
})
