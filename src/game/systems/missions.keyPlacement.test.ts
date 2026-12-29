// A sealed gate's soft key (keycard, generator, feeder Spore Node) must be
// reachable from the spawn WITHOUT passing through any sealed gate. Station
// modules often have a single door, so a key dropped "somewhere in the
// building" landed behind the very gate it opens, and the floor could only be
// won by breaching.
//
// Others have two doors, and there the key lay in the goal's own room on nearly
// half of all floors: "Find the stilt shack keycard", and it was on the floor of
// the stilt shack, at the Alpha's feet. Whoever had picked the other lock to get
// it stood where the gate leads. It never lies in that room now, nor beyond it,
// nor inside a cabinet.
//
// And a generator is furniture like any other, only louder: one in fifteen stood right
// before a door and took every press meant for it, and one in fifty in the only way through.

import { describe, expect, it } from 'vitest'
import type { Entity } from '../entity'
import { isSolidTile, type Building } from '../levelgen/level'
import { levelFromJson } from '../levelgen/levelText'
import { deserializeWorld, serializeWorld } from '../serialize'
import { populateWorld } from '../populate'
import { runTicks } from '../testkit'
import { createWorld, worldFromState, type World } from '../world'
import { setupFloor } from './missions'
import { spawnObject } from './objects'

const isSealed = (d: Entity): boolean =>
  !!d.door &&
  !d.door.open &&
  (d.door.overgrown === true || (d.door.locked && (d.door.sealKind === 'keycard' || d.door.sealKind === 'power')))

/** Tiles walkable from the spawn with every sealed gate shut. Plain locks are
 * pickable, so they pass; stairs are followed. Written independently of the
 * placement code on purpose: it is the oracle. */
const reachFromSpawn = (w: World): Set<number> => {
  const W = w.level.w
  const shut = new Set(w.entities.filter(isSealed).map((d) => Math.floor(d.pos.y) * W + Math.floor(d.pos.x)))
  const stair = new Map((w.level.stairs ?? []).map((l) => [l.from.y * W + l.from.x, l.landing.y * W + l.landing.x]))
  const start = Math.floor(w.level.spawn.y) * W + Math.floor(w.level.spawn.x)
  const seen = new Set([start])
  const queue = [start]
  while (queue.length > 0) {
    const k = queue.pop()!
    const x = k % W
    const y = (k - x) / W
    const steps: [number, number][] = [
      [x + 1, y],
      [x - 1, y],
      [x, y + 1],
      [x, y - 1],
    ]
    const hop = stair.get(k)
    if (hop !== undefined) steps.push([hop % W, Math.floor(hop / W)])
    for (const [nx, ny] of steps) {
      const n = ny * W + nx
      if (seen.has(n) || isSolidTile(w.level, nx, ny) || shut.has(n)) continue
      seen.add(n)
      queue.push(n)
    }
  }
  return seen
}

const gateOf = (w: World): Entity | undefined => w.entities.find(isSealed)

const keyOf = (w: World, gate: Entity): Entity | undefined => {
  const d = gate.door!
  if (d.overgrown) return d.nodeId === undefined ? undefined : w.byId.get(d.nodeId)
  if (d.sealKind === 'keycard') return w.entities.find((e) => e.pickup?.itemId === d.keyId)
  return w.entities.find((e) => e.archetype === 'generator' && e.wing === d.wing)
}

const tileOf = (w: World, e: Entity): number => Math.floor(e.pos.y) * w.level.w + Math.floor(e.pos.x)

const schemeOf = (gate: Entity): string => (gate.door!.overgrown ? 'overgrown' : gate.door!.sealKind!)

// A lobby the player starts in, and below it the objective module, whose ONLY
// door is the gate at (4,4). Every tile of the module is behind the gate.
const SINGLE_DOOR_ROWS = [
  '##########',
  '#........#',
  '#.@......#',
  '#........#',
  '####.#####',
  '#........#',
  '#........#',
  '##########',
]
const SINGLE_DOOR_BUILDINGS: Building[] = [
  { rect: { x: 0, y: 0, w: 10, h: 5 }, rooms: [{ x: 1, y: 1, w: 8, h: 3 }], doors: [{ x: 4, y: 4 }], role: 'quarters' },
  {
    rect: { x: 0, y: 4, w: 10, h: 4 },
    rooms: [{ x: 1, y: 5, w: 8, h: 2 }],
    doors: [{ x: 4, y: 4 }],
    role: 'lab',
    objectiveRoom: { x: 1, y: 5, w: 8, h: 2 },
  },
]

const authored = (rows: string[], buildings: Building[], seed: number, floor: number): World => {
  const w = worldFromState({ level: levelFromJson({ rows, buildings }), seed, floor })
  setupFloor(w)
  return w
}

describe('a sealed gate never hides its own key', () => {
  it('puts the key outside a single-door objective module, for every scheme', () => {
    const schemes = new Set<string>()
    for (let seed = 1; seed <= 40; seed++) {
      for (const floor of [3, 5]) {
        const w = authored(SINGLE_DOOR_ROWS, SINGLE_DOOR_BUILDINGS, seed, floor)
        const ctx = `seed ${seed} floor ${floor} ${w.mission.template}`
        expect(w.mission.targetBuilding, ctx).toBe(1)
        const gate = gateOf(w)!
        expect(gate, `${ctx}: the gate is sealed`).toBeDefined()
        expect([Math.floor(gate.pos.x), Math.floor(gate.pos.y)], ctx).toEqual([4, 4])
        schemes.add(schemeOf(gate))
        const key = keyOf(w, gate)
        expect(key, `${ctx}: ${schemeOf(gate)} key placed`).toBeDefined()
        expect(Math.floor(key!.pos.y), `${ctx}: ${schemeOf(gate)} key is in the lobby, above the gate`).toBeLessThan(4)
        expect(reachFromSpawn(w).has(tileOf(w, key!)), ctx).toBe(true)
        const target = w.byId.get(w.mission.targetEntityId!)!
        expect(reachFromSpawn(w).has(tileOf(w, target)), `${ctx}: the objective really is behind the gate`).toBe(false)
      }
    }
    expect([...schemes].sort()).toEqual(['keycard', 'overgrown', 'power'])
  })

  it('never puts the key on the spawn tile or on a doorway', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const w = authored(SINGLE_DOOR_ROWS, SINGLE_DOOR_BUILDINGS, seed, 3)
      const key = keyOf(w, gateOf(w)!)!
      expect([Math.floor(key.pos.x), Math.floor(key.pos.y)], `seed ${seed}`).not.toEqual([2, 2])
      expect(
        w.entities.some((d) => d.door && tileOf(w, d) === tileOf(w, key)),
        `seed ${seed}: key on a door tile`,
      ).toBe(false)
    }
  })

  it('places no key at all when nothing outside the gate is free, rather than one behind it', () => {
    // The spawn tile is the only floor tile on the near side of the gate.
    const rows = ['#######', '##@####', '##.####', '#.....#', '#.....#', '#######']
    const buildings: Building[] = [
      { rect: { x: 1, y: 0, w: 3, h: 3 }, rooms: [{ x: 2, y: 1, w: 1, h: 1 }], doors: [{ x: 2, y: 2 }], role: 'quarters' },
      {
        rect: { x: 0, y: 2, w: 7, h: 4 },
        rooms: [{ x: 1, y: 3, w: 5, h: 2 }],
        doors: [{ x: 2, y: 2 }],
        role: 'lab',
        objectiveRoom: { x: 1, y: 3, w: 5, h: 2 },
      },
    ]
    for (let seed = 1; seed <= 20; seed++) {
      const w = authored(rows, buildings, seed, 3)
      const gate = gateOf(w)!
      expect(gate, `seed ${seed}`).toBeDefined()
      expect(keyOf(w, gate), `seed ${seed}: no room for a ${schemeOf(gate)} key`).toBeUndefined()
    }
  })

  it('is deterministic: the same seed places the same key on the same tile', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const a = authored(SINGLE_DOOR_ROWS, SINGLE_DOOR_BUILDINGS, seed, 3)
      const b = authored(SINGLE_DOOR_ROWS, SINGLE_DOOR_BUILDINGS, seed, 3)
      expect(tileOf(a, keyOf(a, gateOf(a)!)!)).toBe(tileOf(b, keyOf(b, gateOf(b)!)!))
    }
  })
})

/** The tiles of the goal's room, every door of the floor shut. Again on its own. */
const goalsRoom = (w: World): Set<number> => {
  const W = w.level.w
  const doors = new Set(w.entities.filter((e) => e.door).map((d) => tileOf(w, d)))
  const seen = new Set([tileOf(w, w.byId.get(w.mission.targetEntityId!)!)])
  for (const k of seen) {
    for (const n of [k + 1, k - 1, k + W, k - W]) {
      if (!doors.has(n) && !isSolidTile(w.level, n % W, Math.floor(n / W))) seen.add(n)
    }
  }
  return seen
}

/** Each scheme comes up over these: what a map asks of the key, it asks of all three. */
const everyWay = (rows: string[], buildings: Building[], ask: (w: World, key: Entity, ctx: string) => void): void => {
  const schemes = new Set<string>()
  for (let seed = 1; seed <= 40; seed++) {
    for (const floor of [2, 3, 5]) {
      const w = authored(rows, buildings, seed, floor)
      const gate = gateOf(w)!
      const key = keyOf(w, gate)
      const ctx = `seed ${seed} floor ${floor}: ${schemeOf(gate)}`
      expect(key, `${ctx} has its key`).toBeDefined()
      schemes.add(schemeOf(gate))
      ask(w, key!, ctx)
    }
  }
  expect([...schemes].sort()).toEqual(['keycard', 'overgrown', 'power'])
}
const xy = (e: Entity): [number, number] => [Math.floor(e.pos.x), Math.floor(e.pos.y)]
const lobby = (h: number, doors: { x: number; y: number }[]): Building => ({
  rect: { x: 0, y: 0, w: 10, h },
  rooms: [{ x: 1, y: 1, w: 8, h: h - 2 }],
  doors,
  role: 'quarters',
})

describe('the key is not in the room it opens', () => {
  // The gate is at (4,4). At (8,4) is the back way in, on a plain lock.
  const TWO_DOORS = [
    '##########',
    '#........#',
    '#.@......#',
    '#........#',
    '####.###.#',
    '#........#',
    '#........#',
  ]
  const doors = [
    { x: 4, y: 4 },
    { x: 8, y: 4 },
  ]
  const lab = (h: number, more: Partial<Building> = {}): Building => ({
    rect: { x: 0, y: 4, w: 10, h },
    rooms: [{ x: 1, y: 5, w: 8, h: 2 }],
    doors,
    role: 'lab',
    objectiveRoom: { x: 1, y: 5, w: 8, h: 2 },
    ...more,
  })

  it('though a plain lock at the back would let one in there to fetch it', () => {
    everyWay([...TWO_DOORS, '##########'], [lobby(5, doors), lab(4)], (w, key, ctx) => {
      expect(xy(gateOf(w)!), ctx).toEqual([4, 4])
      const goal = w.byId.get(w.mission.targetEntityId!)!
      expect(reachFromSpawn(w).has(tileOf(w, goal)), `${ctx}: the back way is there`).toBe(true)
      expect(xy(key)[1], `${ctx}: the key is in the lobby`).toBeLessThan(4)
    })
  })

  it('nor in the closet behind it, which one comes to only through that room', () => {
    const rows = [...TWO_DOORS, '#######.##', '#........#', '##########']
    const closet = lab(6, {
      rooms: [
        { x: 1, y: 5, w: 8, h: 2 },
        { x: 1, y: 8, w: 8, h: 1 },
      ],
      doors: [...doors, { x: 7, y: 7 }],
    })
    everyWay(rows, [lobby(5, doors), closet], (w, key, ctx) => {
      expect(xy(gateOf(w)!), ctx).toEqual([4, 4])
      expect(xy(key)[1], `${ctx}: the key is in the lobby`).toBeLessThan(4)
    })
  })

  it('but it stays in the same building when that has another room', () => {
    // The gate, at (5,6), is between the anteroom on the left and the goal on the right.
    const rows = [
      '##########',
      '#........#',
      '#.@......#',
      '#........#',
      '##.#####.#',
      '#....#...#',
      '#........#',
      '#....#...#',
      '##########',
    ]
    const outer = [
      { x: 2, y: 4 },
      { x: 8, y: 4 },
    ]
    const suite: Building = {
      rect: { x: 0, y: 4, w: 10, h: 5 },
      rooms: [
        { x: 1, y: 5, w: 4, h: 3 },
        { x: 6, y: 5, w: 3, h: 3 },
      ],
      doors: [...outer, { x: 5, y: 6 }],
      role: 'lab',
      objectiveRoom: { x: 6, y: 5, w: 3, h: 3 },
    }
    everyWay(rows, [lobby(5, outer), suite], (w, key, ctx) => {
      expect(xy(gateOf(w)!), ctx).toEqual([5, 6])
      const [x, y] = xy(key)
      expect(y, `${ctx}: in the anteroom`).toBeGreaterThan(4)
      expect(x, `${ctx}: in the anteroom`).toBeLessThan(5)
    })
  })

  it('unless that room is all there is: a key at the goal\'s feet is better than none', () => {
    // One steps from the spawn straight in at the back; the gate leads out below.
    const rows = ['#######', '##@####', '##.####', '#.....#', '#.....#', '###.###', '#.....#', '#######']
    const only: Building = {
      rect: { x: 0, y: 2, w: 7, h: 4 },
      rooms: [{ x: 1, y: 3, w: 5, h: 2 }],
      doors: [
        { x: 2, y: 2 },
        { x: 3, y: 5 },
      ],
      role: 'lab',
      objectiveRoom: { x: 1, y: 3, w: 5, h: 2 },
    }
    everyWay(rows, [only], (w, key, ctx) => {
      expect(xy(gateOf(w)!), ctx).toEqual([3, 5])
      expect([3, 4], ctx).toContain(xy(key)[1])
    })
  })

  it('and it stays where it lay in a run that was begun before this', () => {
    const w = authored([...TWO_DOORS, '##########'], [lobby(5, doors), lab(4)], 1, 3)
    const key = keyOf(w, gateOf(w)!)!
    for (const at of [key.pos, key.prevPos]) Object.assign(at, { x: 2.5, y: 6.5 })
    const kept = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))))
    runTicks(kept, new Map(), 60)
    expect(xy(keyOf(kept, gateOf(kept)!)!)).toEqual([2, 6])
  })
})

describe('the key stands on a clear tile', () => {
  /** The lobby is furnished before the gate is dressed, as the real floors are. */
  const furnished = (seed: number, leave: [number, number][]): World => {
    const w = worldFromState({ level: levelFromJson({ rows: SINGLE_DOOR_ROWS, buildings: SINGLE_DOOR_BUILDINGS }), seed, floor: 3 })
    for (let y = 1; y <= 3; y++) {
      for (let x = 1; x <= 8; x++) {
        if (!leave.some(([a, b]) => a === x && b === y)) spawnObject(w, 'cabinet', x, y)
      }
    }
    setupFloor(w)
    return w
  }

  it('the one that is left, wherever the draw fell', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const w = furnished(seed, [[2, 2], [6, 1]])
      expect(xy(keyOf(w, gateOf(w)!)!), `seed ${seed}`).toEqual([6, 1])
    }
  })

  it('and in a room with none, among the cabinets rather than nowhere', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const w = furnished(seed, [[2, 2]])
      expect(xy(keyOf(w, gateOf(w)!)!)[1], `seed ${seed}`).toBeLessThan(4)
    }
  })
})

/** What this thing, standing where it does, takes from whoever comes along. Again asked
 * on its own: walks from the spawn, with every door open and every thing in the way. */
const inTheWay = (w: World, key: Entity): string[] => {
  const W = w.level.w
  const at = tileOf(w, key)
  const beside = (k: number) => [k + 1, k - 1, k + W, k - W]
  const things = new Set(w.entities.filter((e) => e.kind === 'interactable' && e !== key && !e.dead).map((e) => tileOf(w, e)))
  const stair = new Map((w.level.stairs ?? []).map((l) => [l.from.y * W + l.from.x, l.landing.y * W + l.landing.x]))
  const from = (shut: (k: number) => boolean): Set<number> => {
    const seen = new Set([Math.floor(w.level.spawn.y) * W + Math.floor(w.level.spawn.x)])
    for (const k of seen) for (const n of [...beside(k), stair.get(k) ?? k]) if (!shut(n) && !isSolidTile(w.level, n % W, Math.floor(n / W))) seen.add(n)
    return seen
  }
  const without = from((k) => things.has(k))
  const now = from((k) => things.has(k) || k === at)
  const lost = [...without].filter((k) => k !== at && !now.has(k)).length
  return [
    ...(w.entities.some((d) => d.door && beside(at).includes(tileOf(w, d))) ? ['right before a door'] : []),
    ...(lost > 0 ? [`in the only way to ${lost} tiles`] : []),
    ...(beside(at).some((n) => things.has(n) && !beside(n).some((m) => now.has(m)) && beside(n).some((m) => without.has(m))) ? ['on the last clear side of something'] : []),
  ]
}

describe('a generator, or a node, takes no way from anybody', () => {
  // The only way from the lift to the hatch is six steps long and one wide.
  const HALL = ['############', '#..######..#', '#.@........#', '#..######..#', '#########.##', '#..........#', '#..........#', '############']
  const hatch = [{ x: 9, y: 4 }]
  const halls = (): Building[] => [
    { rect: { x: 0, y: 0, w: 12, h: 5 }, rooms: [{ x: 1, y: 1, w: 10, h: 3 }], doors: hatch, role: 'quarters' },
    { rect: { x: 0, y: 4, w: 12, h: 4 }, rooms: [{ x: 1, y: 5, w: 10, h: 2 }], doors: hatch, role: 'lab', objectiveRoom: { x: 1, y: 5, w: 10, h: 2 } },
  ]

  it('not in a passage, and not right before the hatch; a card may lie in either', () => {
    const cards = new Set<string>()
    everyWay(HALL, halls(), (w, key, ctx) => {
      if (key.pickup) cards.add(String(xy(key)))
      else expect(inTheWay(w, key), `${ctx} at ${xy(key)}`).toEqual([])
    })
    expect([...cards].filter((at) => /^[3-8],2$/.test(at)).length, 'cards do lie in the passage').toBeGreaterThan(2)
    expect([...cards], 'and before the hatch').toContain('9,3')
  })

  it('not on the last clear side of a locker', () => {
    let near = 0
    for (let seed = 1; seed <= 160; seed++) {
      const w = worldFromState({ level: levelFromJson({ rows: SINGLE_DOOR_ROWS, buildings: SINGLE_DOOR_BUILDINGS }), seed, floor: 3 })
      // Two lockers one above the other in the corner: the upper one opens to the right only.
      for (const y of [1, 2]) spawnObject(w, 'locker', 8, y)
      setupFloor(w)
      const key = keyOf(w, gateOf(w)!)!
      if (key.pickup) continue
      expect(xy(key), `seed ${seed}`).not.toEqual([7, 1])
      expect(inTheWay(w, key), `seed ${seed}`).toEqual([])
      if (String(xy(key)) === '6,1' || String(xy(key)) === '7,3') near++
    }
    expect(near, 'though right beside that they do stand').toBeGreaterThan(2)
  })

  it('unless every tile there is would be in somebody\'s way: then on one of those', () => {
    const rows = ['########', '#@.....#', '######.#', '#......#', '########']
    const door = [{ x: 6, y: 2 }]
    const buildings: Building[] = [
      { rect: { x: 0, y: 0, w: 8, h: 3 }, rooms: [{ x: 1, y: 1, w: 6, h: 1 }], doors: door, role: 'quarters' },
      { rect: { x: 0, y: 2, w: 8, h: 3 }, rooms: [{ x: 1, y: 3, w: 6, h: 1 }], doors: door, role: 'lab', objectiveRoom: { x: 1, y: 3, w: 6, h: 1 } },
    ]
    everyWay(rows, buildings, (_, key, ctx) => expect(xy(key)[1], ctx).toBe(1))
  })
})

describe('generated floors 3-8 over 200 seeds', () => {
  it('every sealed gate has its key, reachable with every sealed gate shut', { timeout: 300_000 }, () => {
    let gated = 0
    let objectivesBehindGate = 0
    const schemes = new Set<string>()
    const failures: string[] = []
    for (let seed = 1; seed <= 200; seed++) {
      for (let floor = 3; floor <= 8; floor++) {
        const w = createWorld(seed, floor)
        populateWorld(w)
        setupFloor(w)
        const gate = gateOf(w)
        if (!gate) continue
        gated++
        schemes.add(schemeOf(gate))
        const reach = reachFromSpawn(w)
        const key = keyOf(w, gate)
        if (!key) failures.push(`seed ${seed} floor ${floor}: no ${schemeOf(gate)} key`)
        else if (!reach.has(tileOf(w, key))) failures.push(`seed ${seed} floor ${floor}: ${schemeOf(gate)} key behind a seal`)
        else if (goalsRoom(w).has(tileOf(w, key))) failures.push(`seed ${seed} floor ${floor}: ${schemeOf(gate)} key in the goal's room`)
        else if (w.entities.some((e) => e !== key && (e.kind === 'interactable' || e.pickup) && tileOf(w, e) === tileOf(w, key)))
          failures.push(`seed ${seed} floor ${floor}: ${schemeOf(gate)} key inside something`)
        else if (!key.pickup && inTheWay(w, key).length > 0) failures.push(`seed ${seed} floor ${floor}: ${schemeOf(gate)} ${inTheWay(w, key).join(', ')}`)
        const target = w.mission.targetEntityId === undefined ? undefined : w.byId.get(w.mission.targetEntityId)
        if (target && !reach.has(tileOf(w, target))) objectivesBehindGate++
      }
    }
    expect(failures.slice(0, 10), `${failures.length} of ${gated} gated floors`).toEqual([])
    expect(gated).toBe(1200)
    expect([...schemes].sort()).toEqual(['keycard', 'overgrown', 'power'])
    // Non-vacuous: on most floors the objective really does sit behind the gate.
    expect(objectivesBehindGate).toBeGreaterThan(600)
  })
})
