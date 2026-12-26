// What a frightened creature does when the wall is behind it. It backs in, it keeps
// its eyes on you, and it does not stir until you do.
//
// From the lamplighter's round, deck nine: "I put the lamp down and stood still. After
// a while so did they."

import { describe, expect, it } from 'vitest'
import { makeEntity, type Entity } from '../entity'
import { spawnPlayer } from '../player'
import { spawnNpc } from '../populate'
import { deserializeWorld, serializeWorld } from '../serialize'
import { expectWorldEqual, runTicks, worldFromScene } from '../testkit'
import { addEntity, type World } from '../world'

const NOBODY = new Map([[0, {}]])
const TEN_SECONDS = 300

/** Everybody marked `f` is badly hurt and has just seen you, at `Y`. */
const fright = (rows: string[], kind = 'sporeling'): { w: World; crowd: Entity[]; p: Entity } => {
  const crowd: Entity[] = []
  let p!: Entity
  const w = worldFromScene(
    rows,
    {
      Y: (w, x, y) => (p = spawnPlayer(w, 0, x + 0.5, y + 0.5)),
      f: (w, x, y) => crowd.push(spawnNpc(w, kind, x + 0.5, y + 0.5)),
      D: (w, x, y) => {
        const d = addEntity(w, makeEntity('door', 'door', x + 0.5, y + 0.5, 0.5))
        d.door = { open: false, locked: true, lockLevel: 3 }
      },
    },
    { mode: 'casual' },
  )
  p.health!.hp = p.health!.max = 1e9
  for (const e of crowd) {
    e.health = { hp: 1, max: 1e6, iframes: 1e9 } // hurt enough to run, and it lives through the watch
    e.ai!.mode = 'flee'
    e.ai!.targetId = p.id
  }
  return { w, crowd, p }
}

interface Watch { reversals: number; pinned: number; nearer: number; walked: number; fled: number; stood: number; facedAway: number }

/** Watch one body: the most times it doubles back within twelve ticks, its longest
 * spell of pushing without moving, the most ground it gives back while it flees, how
 * far it walks, ticks spent fleeing and standing still in flight, and how many of
 * those it had its back to you. */
const watch = (w: World, e: Entity, p: Entity, ticks: number, each?: (t: number) => void): Watch => {
  const o: Watch = { reversals: 0, pinned: 0, nearer: 0, walked: 0, fled: 0, stood: 0, facedAway: 0 }
  let run = 0
  let v = { x: 0, y: 0 }
  let turns: number[] = []
  let far = 0
  for (let t = 0; t < ticks; t++) {
    each?.(t)
    const from = { ...e.pos }
    runTicks(w, NOBODY, 1)
    const d = { x: e.pos.x - from.x, y: e.pos.y - from.y }
    const moved = Math.hypot(d.x, d.y)
    const meant = (Math.hypot(e.intent.x, e.intent.y) * e.speed) / 30
    run = meant > 0.001 && moved < meant * 0.2 ? run + 1 : 0
    o.pinned = Math.max(o.pinned, run)
    if (d.x * v.x + d.y * v.y < -1e-5) turns.push(t)
    turns = turns.filter((k) => k > t - 12)
    o.reversals = Math.max(o.reversals, turns.length)
    v = d
    o.walked += moved
    const gap = Math.hypot(e.pos.x - p.pos.x, e.pos.y - p.pos.y)
    if (e.ai!.mode === 'flee' && e.ai!.targetId !== undefined) {
      o.fled++
      far = Math.max(far, gap)
      o.nearer = Math.max(o.nearer, far - gap)
      if (meant === 0) {
        o.stood++
        const look = Math.cos(e.facing) * (p.pos.x - e.pos.x) + Math.sin(e.facing) * (p.pos.y - e.pos.y)
        if (look < 0) o.facedAway++
      }
    } else {
      // Calmed down: it may stroll wherever it likes, peeping out at you included.
      far = 0
      turns = []
      v = { x: 0, y: 0 }
    }
    expect(Number.isFinite(e.pos.x + e.pos.y)).toBe(true)
  }
  return o
}

/** Hold the player on a spot: a creature brushing past must not shove them about. */
const pin = (p: Entity, x = p.pos.x, y = p.pos.y) => (): void => {
  p.pos = { x, y }
  p.vel = { x: 0, y: 0 }
}

const CORNER = ['###########', '#........f#', '#.........#', '#.........#', '#.........#', '#...Y.....#', '#.........#', '###########']
const NOOK = ['###########', '#......####', '#......f..#', '#......####', '#.........#', '#...Y.....#', '#.........#', '###########']
const DEAD_END = ['############', '#Y......f..#', '############']
const KINDS = ['sporeling', 'gloamhound', 'civilian', 'scientist', 'warden'] as const

describe('with its back to a corner', () => {
  for (const kind of KINDS) {
    for (const [name, rows] of [['a corner', CORNER], ['a dead end', DEAD_END]] as const) {
      it(`a ${kind} in ${name} stops and watches you`, () => {
        const { w, crowd: [e], p } = fright([...rows], kind)
        const o = watch(w, e, p, TEN_SECONDS, pin(p))
        expect(o.fled).toBeGreaterThan(30)
        expect(o.reversals).toBeLessThan(2)
        expect(o.pinned).toBeLessThan(16)
        expect(o.nearer).toBeLessThan(0.1)
        expect(o.stood).toBeGreaterThan(20)
        expect(o.facedAway).toBe(0)
      })
    }

    it(`a ${kind} hides in a nook you cannot see into`, () => {
      const { w, crowd: [e], p } = fright(NOOK, kind)
      const o = watch(w, e, p, TEN_SECONDS, pin(p))
      expect(o.fled).toBeGreaterThan(5)
      expect(o.reversals).toBeLessThan(2)
      expect(o.pinned).toBeLessThan(16)
      expect(o.nearer).toBeLessThan(0.1)
    })
  }

  it('backs right in: it does not stop a stride short', () => {
    const { w, crowd: [e], p } = fright(['###########', '#.........#', '#.........#', '#......f..#', '#.........#', '#...Y.....#', '#.........#', '###########'])
    watch(w, e, p, 60, pin(p))
    expect(e.ai!.step?.gait).toBe('cower')
    expect(Math.min(10 - e.pos.x, e.pos.y - 1)).toBeLessThan(e.radius + 0.35)
  })

  it('a locked door is as good as a wall', () => {
    const { w, crowd: [e], p } = fright(['############', '#Y......fD.#', '############'])
    const o = watch(w, e, p, TEN_SECONDS, pin(p))
    expect(o.pinned).toBeLessThan(16)
    expect(o.reversals).toBeLessThan(2)
    expect(e.pos.x).toBeLessThan(9)
  })

  it('stands on the very spot its fright does without going anywhere daft', () => {
    const { w, crowd: [e], p } = fright(CORNER)
    p.pos = { ...e.pos }
    p.prevPos = { ...e.pos }
    const o = watch(w, e, p, 90)
    expect(o.reversals).toBeLessThan(3)
    expect(w.level.solid[Math.floor(e.pos.y) * w.level.w + Math.floor(e.pos.x)]).toBe(0)
  })
})

describe('when you move', () => {
  it('sits tight while you shift your feet, and bolts when you come round', () => {
    const { w, crowd: [e], p } = fright(CORNER)
    watch(w, e, p, 40, pin(p))
    expect(e.ai!.step?.gait).toBe('cower')
    const nook = { ...e.pos }
    // A sway of a third of a tile is not coming to get it.
    let n = 0
    watch(w, e, p, 40, () => pin(p, 4.5 + (n++ % 2) * 0.33, 5.5)())
    expect(Math.hypot(e.pos.x - nook.x, e.pos.y - nook.y)).toBeLessThan(0.05)
    // Up the wall on its right: the way out along the top is open now.
    const o = watch(w, e, p, 60, pin(p, 9.5, 3.5))
    expect(e.pos.x).toBeLessThan(nook.x - 3)
    expect(o.reversals).toBeLessThan(2)
  })

  it('you can herd it: from a corner, along the wall and out at the door', () => {
    const { w, crowd: [e], p } = fright(['#####.######', '#####.######', '#####.######', '#.........f#', '#..........#', '#..........#', '#..........#', '#...Y......#', '############'])
    watch(w, e, p, 40, pin(p))
    let x = 10.5
    watch(w, e, p, 90, () => pin(p, (x = Math.max(6.5, x - 0.04)), 5.5)())
    expect(e.pos.y < 3 || e.pos.x < 6).toBe(true)
  })
})

describe('in a crowd', () => {
  it('six in one corner settle, and none of them shakes', () => {
    const { w, crowd, p } = fright(['##########', '#.....fff#', '#.....fff#', '#........#', '#........#', '#Y.......#', '##########'])
    runTicks(w, NOBODY, 90)
    const at = crowd.map((e) => ({ ...e.pos }))
    let turns = 0
    const v = crowd.map(() => ({ x: 0, y: 0 }))
    for (let t = 0; t < 120; t++) {
      pin(p, 1.5, 5.5)()
      const from = crowd.map((e) => ({ ...e.pos }))
      runTicks(w, NOBODY, 1)
      crowd.forEach((e, i) => {
        const d = { x: e.pos.x - from[i].x, y: e.pos.y - from[i].y }
        if (d.x * v[i].x + d.y * v[i].y < -1e-5) turns++
        v[i] = d
      })
    }
    expect(turns).toBeLessThan(120 * 6 * 0.1)
    expect(at.length).toBe(6)
  })
})

describe('on open floor nothing changes', () => {
  it('runs straight from you and never stops to think', () => {
    const { w, crowd: [e], p } = fright(['####################', '#..................#', '#..................#', '#Y..f..............#', '#..................#', '#..................#', '####################'])
    const o = watch(w, e, p, 60, pin(p))
    expect(o.stood).toBe(0)
    expect(o.reversals).toBe(0)
    expect(e.pos.x).toBeGreaterThan(8)
  })

  it('a pillar in the way is gone round, not hugged', () => {
    const { w, crowd: [e], p } = fright(['################', '#..............#', '#..............#', '#Y..f.#........#', '#..............#', '#..............#', '################'])
    const o = watch(w, e, p, 120, pin(p))
    expect(e.pos.x).toBeGreaterThan(8)
    expect(o.pinned).toBeLessThan(3)
  })
})

describe('kept in the save', () => {
  it('replays to the same world from any tick of a cower', () => {
    for (const from of [10, 25, 40, 95, 130]) {
      const { w, p } = fright(CORNER)
      p.health!.hp = 1e9
      runTicks(w, NOBODY, from)
      const twin = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))))
      runTicks(w, NOBODY, 120)
      runTicks(twin, NOBODY, 120)
      expectWorldEqual(twin, w)
    }
  })
})
