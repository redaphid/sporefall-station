// The grenade you find and the grenade you were issued are the same grenade. The
// issued one always knocked: it opens hatches and the whole wing comes to look. The
// one off the floor went off beside a sleeping crew in perfect silence, and a
// locked door did not notice. A rivet was louder.

import { describe, expect, it } from 'vitest'
import { THROWABLES } from '../data/items'
import { makeEntity, type Entity } from '../entity'
import { spawnPlayer } from '../player'
import { spawnNpc } from '../populate'
import { deserializeWorld, serializeWorld } from '../serialize'
import { arm, expectWorldEqual, runTicks, worldFromRows } from '../testkit'
import type { InputCmd, SimEvent } from '../types'
import { addEntity, type World } from '../world'
import { applyAreaEffect } from './itemEffects'

// Two rooms and a one-tile gap between them, where the hatch hangs.
const ROWS = [
  '#####################',
  '#.........#.........#',
  '#.........#.........#',
  '#.........#.........#',
  '#...@...............#',
  '#.........#.........#',
  '#.........#.........#',
  '#.........#.........#',
  '#####################',
]
const HATCH = { x: 10.5, y: 4.5 }

type Door = NonNullable<Entity['door']>
const LOCKS: Record<string, Partial<Door>> = {
  'a plain lock': { lockLevel: 3 },
  'a pick lock': { lockLevel: 1, sealKind: 'pick' },
  'a keycard seal': { sealKind: 'keycard', keyId: 'keycard.wing3.essence_lab' },
  'a power seal': { sealKind: 'power' },
  'the bog grown over it': { overgrown: true, growthHp: 12 },
}

const hang = (w: World, x: number, y: number, door: Partial<Door>): Entity => {
  const d = makeEntity('door', 'door', x, y, 0.5)
  d.door = { open: false, locked: true, lockLevel: 1, ...door }
  return addEntity(w, d)
}

/** You at (`x`, 4.5) facing the hatch with two grenades and the special ready. */
const scene = (x = 6.5, door: Partial<Door> = LOCKS['a plain lock']): { w: World; me: Entity; hatch: Entity } => {
  const w = worldFromRows(ROWS, { seed: 26, hostile: true })
  const me = spawnPlayer(w, 0, x, 4.5)
  me.facing = 0
  arm(me, 'rivetDriver')
  me.loadout!.inventory.push({ itemId: 'grenade', qty: 2 })
  return { w, me, hatch: hang(w, HATCH.x, HATCH.y, door) }
}

const THROW: Partial<InputCmd> = { aimX: 1, throwItem: true }
const SPECIAL: Partial<InputCmd> = { aimX: 1, special: true }

/** One press, then hands off for `n` ticks. Every event on the way. */
const press = (w: World, cmd: Partial<InputCmd>, n = 60): SimEvent[] => {
  const seen: SimEvent[] = []
  for (let i = 0; i < n; i++) {
    runTicks(w, new Map([[0, i === 0 ? cmd : { aimX: 1 }]]), 1)
    seen.push(...w.events)
  }
  return seen
}
const of = <T extends SimEvent['type']>(seen: SimEvent[], type: T) => seen.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type)

describe('a thrown grenade opens a hatch', () => {
  it.each(Object.entries(LOCKS))('%s: blown open, for good, and one grenade spent', (_, door) => {
    const { w, me, hatch } = scene(6.5, door)
    const seen = press(w, THROW)
    expect(hatch.door).toMatchObject({ open: true, locked: false })
    expect(hatch.door!.overgrown).toBeFalsy()
    expect(of(seen, 'doorBreach')).toEqual([{ type: 'doorBreach', entityId: hatch.id, x: HATCH.x, y: HATCH.y }])
    expect(me.loadout!.inventory.find((s) => s.itemId === 'grenade')).toEqual({ itemId: 'grenade', qty: 1 })
    runTicks(w, new Map(), 300)
    expect(hatch.door!.open).toBe(true)
  })

  it.each(Object.entries(LOCKS))('%s: opens just as it does for the special, alarm, cloud and all', (_, door) => {
    const after = [THROW, SPECIAL].map((cmd) => {
      const { w, hatch } = scene(7.2, door)
      const seen = press(w, cmd, 90)
      return {
        door: hatch.door,
        alarm: w.alarm,
        opened: of(seen, 'sealOpen').map((e) => e.via),
        cloud: w.entities.some((e) => e.archetype === 'spore'),
      }
    })
    expect(after[0]).toEqual(after[1])
    expect(after[0].door!.open).toBe(true)
  })

  it('you can then walk through', () => {
    const { w, me } = scene()
    press(w, THROW)
    runTicks(w, new Map([[0, { moveX: 1 }]]), 60)
    expect(me.pos.x).toBeGreaterThan(HATCH.x + 1)
  })

  it('caught on a body slumped against the hatch, it opens it all the same', () => {
    const { w, hatch } = scene(5.5)
    const body = spawnNpc(w, 'brute', 9.7, 4.5)
    delete body.ai // it is not going anywhere
    const before = body.health!.hp
    const seen = press(w, THROW)
    expect(of(seen, 'explosion')[0].x).toBeLessThan(9.7)
    expect(body.health!.hp).toBeLessThan(before)
    expect(hatch.door!.open).toBe(true)
  })

  it('thrown short, it does not: a charge goes AT the door', () => {
    for (const [x, open] of [[1.5, false], [2.4, false], [4.6, true]] as const) {
      const { w, hatch } = scene(x)
      const [bang] = of(press(w, THROW), 'explosion')
      const off = Math.hypot(bang.x - HATCH.x, bang.y - HATCH.y)
      expect(off < 1.8, `from ${x}, ${off} off`).toBe(open)
      expect(hatch.door!.open, `from ${x}, ${off} off`).toBe(open)
    }
  })

  it('one hatch a grenade: its blast hurts at 2.2 tiles, but the second door of an airlock, 2 further in, holds', () => {
    const { w, hatch } = scene(7.5)
    const inner = hang(w, HATCH.x + 2, HATCH.y, { lockLevel: 2 })
    applyAreaEffect(w, HATCH.x, HATCH.y, THROWABLES.grenade.onLand, 1)
    expect([hatch.door!.open, inner.door!.open]).toEqual([true, false])
    expect(inner.door!.locked).toBe(true)
    // And a body as far off as that second door is not spared.
    const e = spawnNpc(w, 'brute', HATCH.x + 2, HATCH.y)
    const before = e.health!.hp
    applyAreaEffect(w, HATCH.x, HATCH.y, THROWABLES.grenade.onLand, 1)
    expect(e.health!.hp).toBeLessThan(before)
  })
})

describe('a thrown grenade is heard', () => {
  /** How far a husk idling in the next room gets toward the wall you stand behind. */
  const comes = (cmd: Partial<InputCmd> | undefined): number => {
    const { w, hatch } = scene(3.5)
    hatch.door!.open = true
    hatch.door!.locked = false
    w.hostile = false
    const e = spawnNpc(w, 'brute', 18.5, 1.6)
    e.ai!.home = { ...e.pos }
    const from = Math.hypot(e.pos.x - HATCH.x, e.pos.y - HATCH.y)
    press(w, cmd ?? {}, 90)
    return from - Math.hypot(e.pos.x - HATCH.x, e.pos.y - HATCH.y)
  }

  it('it makes the noise the special makes, where it lands', () => {
    for (const cmd of [THROW, SPECIAL]) {
      const { w } = scene()
      const seen = press(w, cmd, 40)
      const [bang] = of(seen, 'explosion')
      expect(w.noises.filter((n) => n.x === bang.x && n.y === bang.y)).toHaveLength(1)
    }
  })

  it('and whoever is within earshot comes to look, as for the special', () => {
    const [quiet, thrown, special] = [comes(undefined), comes(THROW), comes(SPECIAL)]
    expect(special).toBeGreaterThan(2)
    expect(thrown).toBeGreaterThan(2)
    expect(quiet).toBeLessThan(1)
  })
})

describe('what stays as it was', () => {
  it("it hurts exactly whom it hurt, as much as it did", () => {
    const { w } = scene()
    const at = [0, 1, 2, 2.4, 3].map((d) => spawnNpc(w, 'brute', 14.5 + d, 4.5))
    const before = at.map((e) => e.health!.hp)
    applyAreaEffect(w, 14.5, 4.5, THROWABLES.grenade.onLand, 1)
    const loud = at.map((e, i) => before[i] - e.health!.hp)
    const { w: v } = scene()
    const bodies = [0, 1, 2, 2.4, 3].map((d) => spawnNpc(v, 'brute', 14.5 + d, 4.5))
    applyAreaEffect(v, 14.5, 4.5, { kind: 'explode', radius: 2.2, damage: 40 }, 1)
    expect(loud).toEqual(bodies.map((e, i) => before[i] - e.health!.hp))
    expect(loud[0]).toBeGreaterThan(0)
    expect(loud.at(-1)).toBe(0)
  })

  it("a lobber's shell neither opens a hatch nor calls its friends: nobody is let in by being shot at", () => {
    const { w, hatch } = scene()
    applyAreaEffect(w, HATCH.x, HATCH.y, { kind: 'explode', radius: 1.7, damage: 20 }, 1)
    expect(hatch.door).toMatchObject({ open: false, locked: true })
    expect(w.noises).toEqual([])
    expect(w.events.map((e) => e.type)).toContain('explosion')
  })

  it('the same throw twice is the same world, also from a save made while it is in the air', () => {
    const run = (saveAt?: number): World => {
      let { w } = scene(6.5, LOCKS['the bog grown over it'])
      for (const x of [13.5, 15.5]) spawnNpc(w, 'sporeling', x, 3.5)
      for (let i = 0; i < 120; i++) {
        if (i === saveAt) w = deserializeWorld(serializeWorld(w))
        runTicks(w, new Map([[0, i === 0 ? THROW : { aimX: 1 }]]), 1)
      }
      return w
    }
    const once = run()
    expect(once.entities.some((e) => e.archetype === 'spore')).toBe(true)
    expectWorldEqual(run(), once)
    expectWorldEqual(run(8), once)
  })
})
