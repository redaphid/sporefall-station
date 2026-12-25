// Where a gunner puts its feet while it shoots. It paces, it turns at a wall, it
// gives ground when crowded, and it stands when there is nowhere to go.
//
// From the range overseer's notes, last page: "They do not tremble because they are
// afraid of you. They tremble because each step hides you, and they have to look."

import { describe, expect, it } from 'vitest'
import { makeEntity, type Entity } from '../entity'
import { spawnPlayer } from '../player'
import { populateWorld, spawnNpc } from '../populate'
import { deserializeWorld, serializeWorld } from '../serialize'
import { arm, expectWorldEqual, runTicks, walledRoom, worldFromScene } from '../testkit'
import { addEntity, createWorld, type World } from '../world'
import { perceives } from './goals'
import { setupFloor } from './missions'

const NOBODY = new Map([[0, {}]])

const gunner = (w: World, x: number, y: number, side: 'even' | 'odd' = 'even'): Entity => {
  // Ids decide which way a gunner sets off: spend one if this would be the wrong kind.
  while ((w.nextId % 2 === 0) !== (side === 'even')) w.nextId++
  const e = spawnNpc(w, 'mutant', x, y)
  arm(e, 'rivetDriver')
  e.health!.hp = e.health!.max = 1e6
  return e
}

/** You and a gunner in a drawn room, already at each other. `Y` is you, `G` the gunner. */
const duel = (rows: string[], side: 'even' | 'odd' = 'even'): { w: World; g: Entity; p: Entity } => {
  let g!: Entity, p!: Entity
  const w = worldFromScene(
    rows,
    {
      Y: (w, x, y) => (p = spawnPlayer(w, 0, x + 0.5, y + 0.5)),
      G: (w, x, y) => (g = gunner(w, x + 0.5, y + 0.5, side)),
      D: (w, x, y) => {
        const d = addEntity(w, makeEntity('door', 'door', x + 0.5, y + 0.5, 0.5))
        d.door = { open: false, locked: true, lockLevel: 3 }
      },
    },
    { mode: 'casual' },
  )
  p.health!.hp = p.health!.max = 1e9
  g.ai!.mode = 'aggro'
  g.ai!.targetId = p.id
  g.ai!.lastKnownTargetPos = { ...p.pos }
  return { w, g, p }
}

interface Watch { pinned: number; reversals: number; walked: number; stood: number; shots: number; lostSight: number }

/** Watch one gunner for a while: its longest spell of pushing without moving, the
 * most times it doubles back within twelve ticks, how far it walks, ticks spent
 * standing, volleys, and ticks it could not see its mark. */
const watch = (w: World, g: Entity, p: Entity, ticks: number, each?: (t: number) => void): Watch => {
  const o: Watch = { pinned: 0, reversals: 0, walked: 0, stood: 0, shots: 0, lostSight: 0 }
  let run = 0
  let v = { x: 0, y: 0 }
  let turns: number[] = []
  const spot = { ...p.pos }
  for (let t = 0; t < ticks; t++) {
    // Its rounds shove you about. Stand fast, so every step seen here is its own.
    p.pos = { ...spot }
    p.vel = { x: 0, y: 0 }
    each?.(t)
    const cooldown = g.combat!.cooldown
    const from = { ...g.pos }
    runTicks(w, NOBODY, 1)
    const d = { x: g.pos.x - from.x, y: g.pos.y - from.y }
    const moved = Math.hypot(d.x, d.y)
    const meant = Math.hypot(g.intent.x, g.intent.y) * g.speed / 30
    run = meant > 0.001 && moved < meant * 0.2 ? run + 1 : 0
    o.pinned = Math.max(o.pinned, run)
    if (d.x * v.x + d.y * v.y < -1e-5) turns.push(t)
    turns = turns.filter((k) => k > t - 12)
    o.reversals = Math.max(o.reversals, turns.length)
    v = d
    o.walked += moved
    if (meant === 0) o.stood++
    if (g.combat!.cooldown > cooldown) o.shots++
    if (!perceives(w, g, p)) o.lostSight++
    expect(Number.isFinite(g.pos.x + g.pos.y)).toBe(true)
  }
  return o
}

const TEN_SECONDS = 300
const SIDES = ['even', 'odd'] as const

describe('pacing', () => {
  for (const side of SIDES) {
    it(`turns at a wall and paces back (${side} id)`, () => {
      const { w, g, p } = duel(['#########', '#.......#', '#...G...#', '#.......#', '#.......#', '#.......#', '#.......#', '#...Y...#', '#########'], side)
      const o = watch(w, g, p, TEN_SECONDS * 2)
      expect(o.pinned).toBeLessThan(3)
      expect(o.reversals).toBeLessThan(2)
      expect(o.walked).toBeGreaterThan(8)
      expect(o.lostSight).toBe(0)
      expect(o.shots).toBeGreaterThan(10)
    })

    it(`a shut door is as good as a wall (${side} id)`, () => {
      const { w, g, p } = duel(['#########', '####.####', '###DGD###', '####.####', '####.####', '####.####', '####.####', '####Y####', '#########'], side)
      const o = watch(w, g, p, TEN_SECONDS)
      expect(o.pinned).toBe(0)
      expect(o.walked).toBeLessThan(0.5)
      expect(o.shots).toBeGreaterThan(5)
    })

    it(`in a corridor one tile wide it stands and shoots (${side} id)`, () => {
      const { w, g, p } = duel(['############', '#..G.....Y.#', '############'], side)
      const o = watch(w, g, p, TEN_SECONDS)
      expect(o.pinned).toBe(0)
      expect(o.reversals).toBeLessThan(2)
      expect(o.shots).toBeGreaterThan(5)
    })

    it(`comes out of a corner to pace, not stand there like a turret (${side} id)`, () => {
      const { w, g, p } = duel(['##########', '#G.......#', '#........#', '#........#', '#........#', '#.....Y..#', '#........#', '##########'], side)
      g.pos = { x: 1 + g.radius, y: 1 + g.radius }
      g.prevPos = { ...g.pos }
      const o = watch(w, g, p, TEN_SECONDS)
      expect(o.walked).toBeGreaterThan(5)
      expect(o.stood).toBeLessThan(TEN_SECONDS / 4)
      expect(o.pinned).toBeLessThan(3)
      expect(o.reversals).toBeLessThan(2)
      expect(o.shots).toBeGreaterThan(5)
    })

    it(`never paces out of its own sight round a corner (${side} id)`, () => {
      const { w, g, p } = duel(['###########', '#....G....#', '#####.#####', '#####.#####', '#####.#####', '#####.#####', '#####.#####', '#####Y#####', '###########'], side)
      const o = watch(w, g, p, TEN_SECONDS)
      expect(o.lostSight).toBe(0)
      expect(o.reversals).toBeLessThan(2)
      expect(o.pinned).toBeLessThan(3)
      expect(o.shots).toBeGreaterThan(5)
    })
  }
})

describe('keeping its distance', () => {
  // Half a minute round somebody who does not move: every step that swings wide
  // of the circle adds up, and a gunner that drifts far enough is out of the fight.
  for (const [start, side] of [[4.5, 'even'], [4.5, 'odd'], [6, 'even'], [6, 'odd'], [5, 'even'], [5, 'odd']] as const)
    it(`circles you ${start} tiles off and is still ${start} tiles off half a minute later (${side} id)`, () => {
      const { w, g, p } = duel(walledRoom(40, 40).map((r, y) => (y === 20 ? r.slice(0, 20) + 'Y' + r.slice(21) : y === 21 ? r.slice(0, 20) + 'G' + r.slice(21) : r)), side)
      g.pos = { x: p.pos.x + start, y: p.pos.y }
      g.prevPos = { ...g.pos }
      const gap = (): number => Math.hypot(p.pos.x - g.pos.x, p.pos.y - g.pos.y)
      const o = watch(w, g, p, TEN_SECONDS * 3, () => expect(Math.abs(gap() - start)).toBeLessThan(0.35))
      expect(o.walked).toBeGreaterThan(20)
      expect(o.stood).toBe(0)
    })
})

describe('giving ground', () => {
  it('with open floor behind it, backs straight off', () => {
    const { w, g, p } = duel(['##############', '#............#', '#.........GY.#', '#............#', '##############'])
    const before = p.pos.x - g.pos.x
    watch(w, g, p, 40)
    expect(Math.hypot(p.pos.x - g.pos.x, p.pos.y - g.pos.y)).toBeGreaterThan(before + 1.5)
  })

  for (const side of SIDES)
    it(`with its back to a wall it goes along it, and ends up further off (${side} id)`, () => {
      const { w, g, p } = duel(['#################', '#.......G.......#', '#.......Y.......#', '#...............#', '#...............#', '#################'], side)
      const o = watch(w, g, p, 90)
      expect(Math.hypot(p.pos.x - g.pos.x, p.pos.y - g.pos.y)).toBeGreaterThan(2.5)
      expect(o.pinned).toBeLessThan(3)
      expect(o.reversals).toBeLessThan(2)
    })

  it('in a corner it stands and shoots, and never backs into you', () => {
    const { w, g, p } = duel(['########', '#G.....#', '#.Y....#', '#......#', '#......#', '########'])
    let nearest = Infinity
    const gap = (): number => Math.hypot(p.pos.x - g.pos.x, p.pos.y - g.pos.y)
    const start = gap()
    const o = watch(w, g, p, TEN_SECONDS, () => (nearest = Math.min(nearest, gap())))
    expect(o.pinned).toBeLessThan(3)
    expect(nearest).toBeGreaterThan(start - 0.3)
    expect(o.shots).toBeGreaterThan(5)
  })

  it('from right on top of it, still comes away', () => {
    const { w, g, p } = duel(['##############', '#............#', '#.....GY.....#', '#............#', '##############'])
    g.pos = { ...p.pos }
    g.prevPos = { ...p.pos }
    watch(w, g, p, 60)
    expect(Math.hypot(p.pos.x - g.pos.x, p.pos.y - g.pos.y)).toBeGreaterThan(1)
  })
})

describe('a gunner that cannot see as far as it likes to stand', () => {
  // A rivet driver is held at four tiles. In the dark, eyes give out before that.
  for (const sight of [1.5, 2, 3, 3.5, 4, 4.5])
    it(`eyes good for ${sight} tiles: keeps you in sight and does not shake`, () => {
      const { w, g, p } = duel(['################', '#..............#', '#.......G......#', '#.......Y......#', '#..............#', '#..............#', '#..............#', '################'])
      g.ai!.sightRange = sight
      const o = watch(w, g, p, TEN_SECONDS)
      expect(o.lostSight).toBe(0)
      expect(o.reversals).toBeLessThan(2)
      expect(o.shots).toBeGreaterThan(5)
    })
})

describe('chasing you about', () => {
  it('you walk to and fro past a doorway: it follows, and does not shake', () => {
    const { w, g, p } = duel(['###############', '#......G......#', '#.............#', '#######.#######', '#.............#', '#......Y......#', '#.............#', '###############'])
    const o = watch(w, g, p, TEN_SECONDS * 2, (t) => {
      p.pos.x = 7.5 + 4 * Math.sin(t / 25)
    })
    expect(o.reversals).toBeLessThan(3)
  })

  it('on real floors, hardly a gunner is ever shaking or pinned', () => {
    let ticks = 0
    let shaking = 0
    let pinned = 0
    for (const seed of [7003, 7016, 7022, 7031]) {
      const w = createWorld(seed, 1 + (seed % 8), 'casual')
      populateWorld(w)
      setupFloor(w)
      const g = w.entities.find((e) => e.ai && !e.ai.dormant && !e.dead)!
      arm(g, 'rivetDriver')
      const p = spawnPlayer(w, 0, g.pos.x, g.pos.y)
      p.health!.hp = p.health!.max = 1e9
      const last = new Map<number, { x: number; y: number; turns: number[] }>()
      for (let t = 0; t < 600; t++) {
        runTicks(w, new Map([[0, { moveX: Math.sin(t / 40 + seed), moveY: Math.cos(t / 31) }]]), 1)
        for (const e of w.entities) {
          if (e.dead || !e.ai?.step || e.ai.mode !== 'aggro') continue
          const v = { x: e.pos.x - e.prevPos.x, y: e.pos.y - e.prevPos.y }
          const was = last.get(e.id) ?? { x: 0, y: 0, turns: [] }
          const turns = was.turns.filter((k) => k > t - 12)
          if (v.x * was.x + v.y * was.y < -2e-4) turns.push(t)
          last.set(e.id, { ...v, turns })
          ticks++
          if (turns.length >= 3) shaking++
          const meant = Math.hypot(e.intent.x, e.intent.y) * e.speed / 30
          if (meant > 0.001 && Math.hypot(v.x, v.y) < meant * 0.2) pinned++
        }
      }
    }
    expect(ticks).toBeGreaterThan(500)
    expect(shaking / ticks).toBeLessThan(0.05)
    expect(pinned / ticks).toBeLessThan(0.1)
  })
})

describe('what it leaves behind', () => {
  it('a fight saved in mid-step goes on step for step', () => {
    const { w } = duel(['#########', '#.......#', '#.G.....#', '#.......#', '#.......#', '#.......#', '#...Y...#', '#########'], 'odd')
    runTicks(w, NOBODY, 47)
    const later = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))))
    runTicks(w, NOBODY, 200)
    runTicks(later, NOBODY, 200)
    expectWorldEqual(later, w)
  })

  it('somebody with only fists has no footwork to remember', () => {
    const { w, g } = duel(['#########', '#.......#', '#...G...#', '#.......#', '#...Y...#', '#########'])
    arm(g, 'fists')
    runTicks(w, NOBODY, 120)
    expect(g.ai!.step).toBeUndefined()
  })
})
