// Nineteen. He counted them, and then he looked down the barrel, which is how most
// stories about Halvard end. This one does not: there was nothing wrong with the gun.
//
// What turns a shot says so. Held here against the sim itself: whoever loses less than
// half of a blow, and only for a blow, on the phone that runs the fight and on the
// friend's alike.
import { describe, expect, it } from 'vitest'
import { coopRig } from '../app/earshotTestkit'
import { HostSession } from '../app/hostSession'
import type { RenderView } from '../app/session'
import { NPCS } from '../game/data/npcs'
import { makeEntity, type Entity } from '../game/entity'
import { spawnNpc } from '../game/populate'
import { applyDamage } from '../game/systems/combat'
import { applyStatus } from '../game/systems/statusFx'
import { arm, walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type InputCmd } from '../game/types'
import type { World } from '../game/world'
import { TILE_PX } from './art'
import { cameFrom, firesBite, Plates, roundThatStruck, SKID, skidBlocks, skidOn, turnsBlows, type Flight, type Skid } from './plates'

const TOUGH = Object.keys(NPCS).filter(turnsBlows)

/** One phone's picture of it: what is drawn for each hit it hears of. */
const onlooker = () => {
  const plates = new Plates()
  const seen = { skids: [] as { id: number; tick: number }[], sparks: [] as { id: number; tick: number }[], out: 0 }
  let last = -1
  const look = (view: RenderView): void => {
    if (view.tick !== last) {
      last = view.tick
      for (const ev of view.events) {
        if (ev.type !== 'hit') continue
        const body = view.entities.find((e) => e.id === ev.targetId)
        const turned = plates.struck(body, ev, view.tick, view.self)
        ;(turned ? seen.skids : seen.sparks).push({ id: ev.targetId, tick: view.tick })
      }
    }
    seen.out = Math.max(seen.out, plates.frame(view.entities, view.tick).length)
  }
  return { plates, look, seen }
}

/** Me with a Rivet Driver, and one of them four tiles off, rooted there. */
const duel = (archetype: string, mods: string[] = []) => {
  const session = new HostSession(5, { sample: () => cmd })
  const cmd: InputCmd = { ...emptyInput(), aimX: 1, aimY: 0 }
  session.world = worldFromRows(walledRoom(20, 10), { seed: 5 })
  const w = session.world
  const me = w.entities.find((e) => e.playerCtl) ?? session.self
  if (!w.entities.includes(me)) {
    w.entities.push(me)
    w.byId.set(me.id, me)
  }
  me.pos = { x: 5.5, y: 5.5 }
  me.prevPos = { ...me.pos }
  me.playerCtl!.draft = undefined
  me.health!.hp = me.health!.max = 1e6
  arm(me, 'rivetDriver').mods = mods.map((id) => ({ id, stacks: 1 }))
  const foe = spawnNpc(w, archetype, 9.5, 5.5)
  const { look, seen, plates } = onlooker()
  const run = (ticks: number, over: Partial<InputCmd> = {}): void => {
    for (let i = 0; i < ticks && !foe.dead; i++) {
      Object.assign(cmd, { attack: true, ...over })
      Object.assign(foe.pos, { x: 9.5, y: 5.5 })
      if (foe.combat) foe.combat.cooldown = 99
      session.tick()
      look(session.renderView())
    }
  }
  return { w, me, foe, run, look, seen, plates, session }
}

describe('whose hide it is', () => {
  it('is read off the resist figure: whoever takes less than half of a blow, today two of them', () => {
    expect(TOUGH.sort()).toEqual(['brute', 'robot'])
    for (const [who, def] of Object.entries(NPCS)) expect(turnsBlows(who), who).toBe((def.resist?.physical ?? 1) < 0.5)
    expect(turnsBlows('player')).toBe(false)
    expect(turnsBlows('a crate')).toBe(false)
  })

  it.each(TOUGH)('and the sim agrees: a %s loses less than half of what it is dealt', (who) => {
    const w = worldFromRows(walledRoom(9, 9), { seed: 1 })
    const e = spawnNpc(w, who, 4.5, 4.5)
    expect(applyDamage(w, e, 40, 0, 4.5, 0, -1)!).toBeLessThan(20)
  })

  it('fire is what gets through to both, and the words may say so', () => {
    for (const who of TOUGH) expect(firesBite(who), who).toBe(true)
    expect(firesBite('cinder')).toBe(false)
    expect(firesBite('nobody')).toBe(false)
  })
})

describe('a fight', () => {
  it.each(TOUGH)('every rivet on a %s skids, down to the one that kills it', (who) => {
    const { run, seen, foe, plates } = duel(who)
    run(500)
    expect(foe.dead).toBe(true)
    expect(seen.skids.length).toBeGreaterThan(8)
    expect(seen.skids.every((s) => s.id === foe.id)).toBe(true)
    expect(seen.sparks).toEqual([{ id: foe.id, tick: seen.sparks[0].tick }])
    expect(seen.sparks[0].tick).toBeGreaterThan(seen.skids.at(-1)!.tick)
    expect(plates.mine).toEqual({ times: seen.skids.length, archetype: who })
  })

  it('every rivet on a mutant is a spark, as ever', () => {
    const { run, seen, plates } = duel('mutant')
    run(120)
    expect(seen.sparks.length).toBeGreaterThan(1)
    expect(seen.skids).toEqual([])
    expect(plates.mine.times).toBe(0)
  })

  it('a burn gets through: a spark for each bite of it, between the skids', () => {
    const { run, seen } = duel('brute', ['incendiary'])
    run(110)
    expect(seen.skids.length).toBeGreaterThan(3)
    expect(seen.sparks.length).toBeGreaterThan(6)
  })

  it('a burn alone, with nobody shooting any more, never skids', () => {
    const { run, seen, w, foe } = duel('brute')
    applyStatus(w, foe, 'burning', 200)
    run(100, { attack: false })
    expect(seen.sparks.length).toBeGreaterThan(8)
    expect(seen.skids).toEqual([])
  })

  it('a burn on the very tick of a blow: one of each', () => {
    const { plates } = onlooker()
    const e = Object.assign(makeEntity('npc', 'brute', 4, 4), { id: 9, status: { stun: 0, sleep: 0, hitFlashUntil: 103, cloakUntil: 0 } })
    const twice = [1, 2].map(() => plates.struck(e, e.pos, 101, undefined))
    expect(twice).toEqual([true, false])
  })

  it('ice does not skid: it breaks, and that is a hard blow', () => {
    const { run, seen, w, foe } = duel('brute')
    run(6, { attack: false })
    applyStatus(w, foe, 'frozen', 90)
    run(40)
    expect(seen.sparks.length).toBeGreaterThan(0)
    const first = Math.min(...seen.skids.map((s) => s.tick), Infinity)
    expect(seen.sparks[0].tick).toBeLessThan(first)
  })

  it('a wrench skids off it too, and who swung it is not told that bullets do', () => {
    const { w, foe, look, session, seen, plates } = duel('brute')
    look(session.renderView())
    w.events.length = 0
    applyDamage(w, foe, 20, 8.5, 5.5, 0, session.self.id)
    look({ ...session.renderView(), tick: w.tick + 1, events: [...w.events] })
    expect(seen.skids).toHaveLength(1)
    expect(plates.mine.times).toBe(0)
  })
})

describe('few of them, and short', () => {
  const plated = (id: number, until: number): Entity => Object.assign(makeEntity('npc', 'brute', id, 4), { id, status: { stun: 0, sleep: 0, hitFlashUntil: until, cloakUntil: 0 } })

  it('four players at one brute, a blow on every tick: one skid in four, and no round spark for the others', () => {
    const plates = new Plates()
    let most = 0
    let drawn = 0
    const e = plated(3, 0)
    for (let t = 100; t < 160; t++) {
      e.status!.hitFlashUntil = t + 2
      const before = plates.frame([e], t).length
      expect(plates.struck(e, e.pos, t, undefined)).toBe(true)
      const now = plates.frame([e], t).length
      drawn += now > before ? 1 : 0
      most = Math.max(most, now)
    }
    expect(drawn).toBe(60 / SKID.apart)
    expect(most).toBeLessThanOrEqual(2)
  })

  it('a hall full of them, all struck at once: never more than so many are out, and the newest are', () => {
    const plates = new Plates()
    for (let id = 1; id <= 40; id++) plates.struck(plated(id, 103), { x: id, y: 4 }, 101, undefined)
    const out = plates.frame([], 101)
    expect(out).toHaveLength(SKID.most)
    expect(Math.min(...out.map((k) => k.x))).toBeGreaterThan(29 * TILE_PX)
  })

  it('gone after its time, and at once when the clock is turned back', () => {
    const plates = new Plates()
    plates.struck(plated(1, 103), { x: 1, y: 1 }, 101, undefined)
    expect(plates.frame([], 101 + SKID.ticks - 1)).toHaveLength(1)
    expect(plates.frame([], 101 + SKID.ticks)).toHaveLength(0)
    plates.struck(plated(1, 203), { x: 1, y: 1 }, 201, undefined)
    expect(plates.frame([], 150)).toHaveLength(0)
    expect(plates.struck(plated(1, 153), { x: 1, y: 1 }, 151, undefined)).toBe(true)
  })

  it('a phone that draws slowly hears of a blow late, and still sees it skid', () => {
    const plates = new Plates()
    expect(plates.struck(plated(1, 103), { x: 1, y: 1 }, 107, undefined)).toBe(true)
    expect(plates.struck(plated(2, 103), { x: 1, y: 1 }, 140, undefined)).toBe(false)
  })

  it('somebody without a hide, a player, nobody at all', () => {
    const plates = new Plates()
    const p = Object.assign(plated(1, 103), { archetype: 'player', playerCtl: { playerId: 0 } }) as Entity
    for (const e of [p, Object.assign(plated(2, 103), { archetype: 'mutant' }), undefined]) expect(plates.struck(e, { x: 1, y: 1 }, 101, undefined)).toBe(false)
  })
})

describe('the body does not turn white for it', () => {
  it('while the blow was one it turned, and does for the one that breaks the ice', () => {
    const plates = new Plates()
    const e = Object.assign(makeEntity('npc', 'brute', 4, 4), { id: 5, status: { stun: 0, sleep: 0, hitFlashUntil: 103, cloakUntil: 0 } }) as Entity
    expect(plates.shrugs(e)).toBe(false)
    plates.struck(e, e.pos, 101, undefined)
    expect(plates.shrugs(e)).toBe(true)
    e.fx = { frozen: { ticks: 30 } } as unknown as Entity['fx']
    plates.frame([e], 110)
    e.status!.hitFlashUntil = 113
    expect(plates.shrugs(e)).toBe(false)
    expect(plates.struck(e, e.pos, 111, undefined)).toBe(false)
    expect(plates.shrugs(e)).toBe(false)
  })
})

describe('where the streaks go', () => {
  const FROM: [string, number, number][] = [['the west', 1, 0], ['the east', -1, 0], ['the north', 0, 1], ['the south', 0, -1], ['a corner', 0.6, 0.8]]
  const ends = (k: Skid, s: number) => skidBlocks(k, s, true)

  it.each(FROM)('a shot out of %s strikes the near side, and nothing goes on through', (_from, vx, vy) => {
    const [x, y] = [10, 10]
    for (let tick = 0; tick < 40; tick++) {
      const k = skidOn(7, x, y, { x: x - vx, y: y - vy, vx: vx * 14, vy: vy * 14 }, undefined, tick)
      expect((k.x - x * TILE_PX) * vx + (k.y - (skidOn(7, x, y, undefined, undefined, 0).y)) * vy).toBeLessThan(0)
      for (let s = 0; s < SKID.ticks; s++)
        for (const b of ends(k, s)) expect((b.x + b.w / 2 - k.x) * vx + (b.y + b.h / 2 - k.y) * vy).toBeLessThan(16)
    }
  })

  it('it leaves on the side it came in on', () => {
    const lean = (off: number): number => {
      const k = skidOn(7, 10, 10, { x: 9, y: 10 + off, vx: 14, vy: 0 }, undefined, 3)
      const far = ends(k, 4).reduce((a, b) => (Math.abs(b.y - k.y) > Math.abs(a.y - k.y) ? b : a))
      return Math.sign(far.y - k.y)
    }
    expect(lean(-0.3)).toBe(-1)
    expect(lean(0.3)).toBe(1)
  })

  it('two shots alike do not leave the same mark, and one shot leaves the same on every phone', () => {
    const mark = (tick: number): string => JSON.stringify(ends(skidOn(7, 10, 10, { x: 9, y: 9.7, vx: 14, vy: 0 }, undefined, tick), 3).map((b) => [b.x, b.y]))
    expect(new Set(Array.from({ length: 20 }, (_, t) => mark(t))).size).toBeGreaterThan(12)
    expect(mark(5)).toBe(mark(5))
  })

  it('whole pixels, a white head that gets further each tick, and nothing before or after', () => {
    const k = skidOn(7, 10, 10, { x: 9, y: 9.7, vx: 14, vy: 0 }, undefined, 3)
    const far = Array.from({ length: SKID.ticks }, (_, s) => Math.max(...ends(k, s).map((b) => Math.hypot(b.x - k.x, b.y - k.y))))
    expect(far).toEqual([...far].sort((a, b) => a - b))
    expect(far.at(-1)!).toBeLessThan(1.5 * TILE_PX)
    for (let s = 0; s < SKID.ticks; s++) {
      expect(ends(k, s).length).toBeGreaterThan(3)
      expect(ends(k, s).length).toBeLessThan(70)
      for (const b of ends(k, s)) for (const n of [b.x, b.y, b.w, b.h]) expect(Number.isInteger(n)).toBe(true)
    }
    for (const s of [-1, SKID.ticks, NaN]) expect(ends(k, s)).toEqual([])
  })

  it('a calm picture keeps the streaks and goes without the flash', () => {
    const k = skidOn(7, 10, 10, undefined, { x: 5, y: 10 }, 3)
    for (let s = 0; s < SKID.ticks; s++) {
      const [calm, loud] = [skidBlocks(k, s, true), skidBlocks(k, s, false)]
      expect(loud.slice(0, calm.length)).toEqual(calm)
      expect(loud.length - calm.length).toBe(s < SKID.flash ? 2 : 0)
    }
  })

  it('no round, nobody to have fired it, a round that stands still: still a mark, with numbers in it', () => {
    for (const k of [skidOn(1, 2, 2, undefined, undefined, 0), skidOn(1, 2, 2, undefined, { x: 2, y: 2 }, 0), skidOn(1, 2, 2, { x: 2, y: 2, vx: 0, vy: 0 }, undefined, 0)]) {
      expect(Math.hypot(k.dx, k.dy)).toBeCloseTo(1)
      expect(Number.isFinite(k.x + k.y + k.tilt)).toBe(true)
    }
  })
})

describe('which round it was, and whose', () => {
  const round = (x: number, y: number, vx: number, vy: number, tick = 10): Flight & { tick: number } => ({ x, y, vx, vy, tick })
  it('the nearest one on its way there, seen just now', () => {
    const [near, far] = [round(4, 5, 14, 0), round(3.2, 5, 14, 0)]
    expect(roundThatStruck([far, near], 5, 5, 11)).toBe(near)
    expect(roundThatStruck([near, far], 5, 5, 11)).toBe(near)
    expect(roundThatStruck([round(4, 5, 14, 0, 2)], 5, 5, 11)).toBeUndefined() // long ago
    expect(roundThatStruck([round(4, 5, -14, 0)], 5, 5, 11)).toBeUndefined() // going the other way
    expect(roundThatStruck([round(1, 5, 14, 0)], 5, 5, 11)).toBeUndefined() // still a way off
    expect(roundThatStruck([], 5, 5, 11)).toBeUndefined()
  })
  it('yours if it comes from where you stand', () => {
    expect(cameFrom(round(4, 5, 14, 0), { x: 1, y: 5.2 })).toBe(true)
    expect(cameFrom(round(4, 5, 14, 0), { x: 1, y: 7 })).toBe(false) // beside you
    expect(cameFrom(round(4, 5, 14, 0), { x: 8, y: 5 })).toBe(false) // towards you
    expect(cameFrom(round(4, 5, 0, 0), { x: 1, y: 5 })).toBe(false)
  })
})

describe('a friend across the room', () => {
  const pen = (): World => {
    const w = worldFromRows(walledRoom(20, 12), { seed: 5 })
    for (const y of [3.5, 8.5]) {
      const e = spawnNpc(w, 'brute', 12.5, y)
      Object.assign(e, { speed: 0, status: { stun: 1e6, sleep: 0, hitFlashUntil: 0, cloakUntil: 0 } })
      e.health!.hp = e.health!.max = 1e6
    }
    return w
  }
  it.each<[string, (i: number) => number]>([
    ['side by side', () => 0],
    ['a line that stutters', (i) => (i * 7919) % 5],
  ])('%s: sees every skid the host sees, and no spark in place of one', async (_line, lag) => {
    const shoot = { sample: (): InputCmd => ({ ...emptyInput(), attack: true, aimX: 1, aimY: 0 }) }
    const rig = await coopRig({ makeWorld: pen, hostInput: shoot, guestInput: () => shoot })
    for (const [i, e] of rig.hostSession.world.entities.filter((q) => q.playerCtl).entries()) {
      e.health!.hp = e.health!.max = 1e6
      arm(e, 'rivetDriver')
      e.pos = { x: 6.5, y: [3.5, 8.5][i] }
    }
    const [host, friend] = [onlooker(), onlooker()]
    rig.host.readers.push(host.look)
    rig.guest.readers.push(friend.look)
    await rig.play({ frames: 60 * 8, hostDraws: (i) => i % 2 === 0, guestDraws: (i) => i % 2 === 0, lag })
    const each = (o: ReturnType<typeof onlooker>): number[] => [...new Set(host.seen.skids.map((s) => s.id))].map((id) => o.seen.skids.filter((s) => s.id === id).length)
    expect(host.seen.skids.length).toBeGreaterThan(15)
    expect(each(host)).toHaveLength(2)
    expect(each(friend)).toEqual(each(host))
    expect([...host.seen.sparks, ...friend.seen.sparks]).toEqual([])
    // And each of them knows which shots were their own.
    expect(host.plates.mine.times).toBeGreaterThan(5)
    expect(friend.plates.mine.times).toBeGreaterThan(5)
    expect(friend.plates.mine.times).toBeLessThan(friend.seen.skids.length)
  })
})
