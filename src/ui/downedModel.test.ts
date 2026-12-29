// "Wait for a revive," said the screen, to someone alone on a space station.
//
// So nothing here checks the words against a list of words. Somebody goes down,
// the line is read out, and then the clock is run to see whether it was true.

import { describe, expect, it } from 'vitest'
import type { Entity } from '../game/entity'
import { PLAYER_START_WEAPON, spawnPlayer } from '../game/player'
import { kill } from '../game/systems/combat'
import { nextFloor } from '../game/systems/missions'
import { runTicks, walledRoom, worldFromRows } from '../game/testkit'
import type { World } from '../game/world'
import { createWorld } from '../game/world'
import { downedText, fallOf, getsUp, outOfIt, untilWhen } from './downedModel'

/** An empty room and `n` people in it, far apart, with something to lose. */
const party = (n: number, mode: World['mode'] = 'normal'): { w: World; people: Entity[] } => {
  const w = worldFromRows(walledRoom(40, 40))
  w.mode = mode
  w.revivesLeft = 5
  const people = Array.from({ length: n }, (_, i) => {
    const p = spawnPlayer(w, i, 5 + i * 8, 5)
    p.playerCtl!.cash = 70
    p.loadout!.inventory.push({ itemId: 'scatterFunnel', qty: 1 })
    return p
  })
  return { w, people }
}
const clock = (p: Entity, known: boolean): number | undefined => (known ? p.playerCtl!.downed?.bleedTicks : undefined)
const read = (w: World, self: Entity, timed = true): string | undefined => downedText({ mode: w.mode, self, entities: w.entities }, clock(self, timed))
const guns = (p: Entity): string[] => p.loadout!.inventory.map((s) => s.itemId)
const beside = (p: Entity, q: Entity): void => void Object.assign(p.pos, { x: q.pos.x + 1, y: q.pos.y })
const down = (w: World, p: Entity): void => (kill(w, p), expect(p.playerCtl!.downed).toBeDefined(), undefined)

describe('nobody else is here', () => {
  it('says you get up on your own, when, and what it costs; and that is what happens', () => {
    const { w, people: [me] } = party(1)
    down(w, me)
    expect(read(w, me)).toBe("You'll get up on your own in 30s, minus guns and scrip")
    runTicks(w, new Map(), 600)
    expect(read(w, me)).toBe("You'll get up on your own in 10s, minus guns and scrip")
    runTicks(w, new Map(), 299)
    expect(read(w, me)).toContain('in 1s')
    runTicks(w, new Map(), 1)
    expect(read(w, me)).toBeUndefined()
    expect(me.playerCtl!.cash).toBe(0)
    expect(guns(me)).toEqual([PLAYER_START_WEAPON])
  })

  it('names no price in casual, where there is none', () => {
    const { w, people: [me] } = party(1, 'casual')
    down(w, me)
    expect(read(w, me)).toBe("You'll get up on your own in 30s")
    runTicks(w, new Map(), 900)
    expect(read(w, me)).toBeUndefined()
    expect(me.playerCtl!.cash).toBe(70)
    expect(guns(me)).toContain('scatterFunnel')
  })
})

// "Minus guns and scrip," it said, to somebody who then stood up with their gun in their
// hand and all of its mods gone.
describe('the price it names is the price', () => {
  const HAD = {
    guns: (p: Entity) => p.loadout!.inventory.push({ itemId: 'scatterFunnel', qty: 1 }),
    mods: (p: Entity) => (p.loadout!.inventory[0].mods = [{ id: 'rapid', stacks: 2 }]),
    grenades: (p: Entity) => p.loadout!.inventory.push({ itemId: 'grenade', qty: 3 }),
    scrip: (p: Entity) => (p.playerCtl!.cash = 7),
  }
  type Thing = keyof typeof HAD
  const THINGS = Object.keys(HAD) as Thing[]
  const has = (p: Entity): Thing[] => {
    const all = p.loadout!.inventory
    const there: Record<Thing, boolean> = {
      guns: all.some((s) => s.itemId === 'scatterFunnel'),
      mods: all.some((s) => s.mods?.length),
      grenades: all.some((s) => s.itemId === 'grenade'),
      scrip: p.playerCtl!.cash > 0,
    }
    return THINGS.filter((t) => there[t])
  }
  const every = Array.from({ length: 16 }, (_, n) => THINGS.filter((_, i) => n & (1 << i)))

  it.each(every.map((had) => [had.join(', ') || 'nothing', had] as const))('with %s', (_, had) => {
    for (const helped of [false, true]) {
      const { w, people: [me, mate] } = party(2)
      me.playerCtl!.cash = 0
      me.loadout!.inventory = me.loadout!.inventory.slice(0, 1)
      me.loadout!.inventory.push({ itemId: 'keycard.wing2', qty: 1 }) // the one thing you do keep
      for (const thing of had) HAD[thing](me)
      down(w, me)
      if (helped) beside(mate, me)
      const said = read(w, me)!
      const words = said.split(', minus ')[1]?.split(/, | and /) ?? []
      const named = THINGS.filter((t) => words.includes(t) || ((t === 'guns' || t === 'grenades') && words.includes('weapons')))
      runTicks(w, new Map(), helped ? 90 : 900)
      expect(me.playerCtl!.downed).toBeUndefined()
      expect(named).toEqual(had.filter((t) => !has(me).includes(t)))
      expect(has(me)).toEqual([])
      expect(guns(me)).toEqual([PLAYER_START_WEAPON, 'keycard.wing2'])
    }
  })

  it('a ram is a gun to whoever loses it', () => {
    const { w, people: [me] } = party(1)
    me.playerCtl!.cash = 0
    me.loadout!.inventory.splice(1, 1, { itemId: 'cageRam', qty: 1, mods: [] }) // and nothing on it
    down(w, me)
    expect(read(w, me)).toBe("You'll get up on your own in 30s, minus guns")
    runTicks(w, new Map(), 900)
    expect(guns(me)).toEqual([PLAYER_START_WEAPON])
  })

  it('says it like a person', () => {
    const { w, people: [me] } = party(1)
    HAD.mods(me)
    HAD.grenades(me)
    down(w, me)
    expect(read(w, me)).toBe("You'll get up on your own in 30s, minus weapons, mods and scrip")
  })
})

describe('who gets up whatever anybody does', () => {
  type How = 'up' | 'down' | 'dead'
  const HOW: How[] = ['up', 'down', 'dead']
  const crews: How[][] = [[], ...HOW.map((a) => [a]), ...HOW.flatMap((a) => HOW.map((b) => [a, b]))]

  it.each(crews.map((c) => [c.join(' and ') || 'nobody', c] as const))('you are down, and with you is %s', (_, crew) => {
    const { w, people: [me, ...mates] } = party(1 + crew.length)
    down(w, me)
    crew.forEach((how, i) => {
      if (how === 'down') {
        down(w, mates[i])
        mates[i].playerCtl!.downed!.bleedTicks = 2000
      }
      if (how === 'dead') mates[i].dead = true
    })
    const promised = getsUp({ self: me, entities: w.entities, gameOver: w.gameOver })
    runTicks(w, new Map(), 901)
    expect(!me.dead && !me.playerCtl!.downed, `promised ${promised}`).toBe(promised)
  })

  it('nobody on their feet, nobody dead, and nobody once the run is over', () => {
    const { w, people: [me] } = party(1)
    const view = { self: me, entities: w.entities, gameOver: false }
    expect(getsUp(view)).toBe(false)
    down(w, me)
    expect(getsUp(view)).toBe(true)
    expect(getsUp({ ...view, gameOver: true })).toBe(false)
    expect(getsUp({ ...view, self: null as never })).toBe(false)
    me.dead = true
    expect(getsUp(view)).toBe(false)
  })
})

describe('the team is on its feet', () => {
  it('either way up is real: the wait, and the hand', () => {
    for (const helped of [false, true]) {
      const { w, people: [me, mate] } = party(2)
      down(w, me)
      expect(read(w, me)).toBe("A teammate can get you up, or you'll get up in 30s, minus guns and scrip")
      if (helped) {
        beside(mate, me)
        expect(read(w, me)).toBe('A teammate is getting you up, minus guns and scrip')
      }
      runTicks(w, new Map(), helped ? 90 : 900)
      expect(read(w, me), `helped: ${helped}`).toBeUndefined()
      expect(me.playerCtl!.cash).toBe(0)
    }
  })

  it('a hand counts from exactly where the rules say it reaches', () => {
    for (const [gap, near] of [[1.29, true], [1.31, false]] as const) {
      const { w, people: [me, mate] } = party(2)
      down(w, me)
      Object.assign(mate.pos, { x: me.pos.x, y: me.pos.y + gap })
      expect(read(w, me)!.includes('is getting you up'), `${gap}`).toBe(near)
      runTicks(w, new Map(), 90)
      expect(me.playerCtl!.downed === undefined, `${gap}`).toBe(near)
    }
  })

  it('a hand taken away is not promised any longer', () => {
    const { w, people: [me, mate] } = party(2)
    down(w, me)
    beside(mate, me)
    runTicks(w, new Map(), 60)
    mate.pos.x += 5
    expect(read(w, me)).toContain('A teammate can get you up')
    runTicks(w, new Map(), 60)
    expect(me.playerCtl!.downed).toBeDefined()
  })
})

describe('someone else is down too', () => {
  it('warns that this time the clock is death, and it is, for good', () => {
    const { w, people: [me, mate] } = party(3)
    down(w, mate)
    runTicks(w, new Map(), 30)
    down(w, me)
    mate.playerCtl!.downed!.bleedTicks = 2000 // still lying there when my time comes
    expect(read(w, me)).toBe("A teammate must reach you in 30s, or you die for good")
    runTicks(w, new Map(), 899)
    expect(read(w, me)).toContain('in 1s')
    runTicks(w, new Map(), 1)
    expect(w.gameOver).toBe(false)
    expect(read(w, me)).toBe('Nobody can revive you now. Your team plays on')
    nextFloor(w)
    runTicks(w, new Map(), 5)
    expect(w.entities.filter((e) => e.playerCtl)).not.toContain(me)
    expect(read(w, me)).toBe('Nobody can revive you now. Your team plays on')
  })

  it('takes the warning back when the other gets up first', () => {
    const { w, people: [me, mate] } = party(3)
    down(w, mate)
    mate.playerCtl!.downed!.bleedTicks = 2000
    down(w, me)
    expect(read(w, me)).toContain('must reach you')
    mate.playerCtl!.downed = undefined
    expect(read(w, me)).toContain("or you'll get up in ")
    runTicks(w, new Map(), 900)
    expect(read(w, me)).toBeUndefined()
  })

  it('the hand that comes still counts, and a downed one beside you does not', () => {
    const { w, people: [me, mate, medic] } = party(3)
    down(w, mate)
    down(w, me)
    beside(mate, me)
    expect(read(w, me)).toContain('must reach you')
    beside(medic, me)
    expect(read(w, me)).toContain('is getting you up')
    runTicks(w, new Map(), 90)
    expect(read(w, me)).toBeUndefined()
  })

  it('the last one left, after the others are out, is alone again', () => {
    const { w, people: [me, mate] } = party(2)
    w.revivesLeft = 0
    kill(w, mate)
    runTicks(w, new Map(), 1)
    w.revivesLeft = 1
    down(w, me)
    expect(read(w, me)).toBe("You'll get up on your own in 30s, minus guns and scrip")
    runTicks(w, new Map(), 900)
    expect(w.gameOver).toBe(false)
    expect(read(w, me)).toBeUndefined()
  })
})

describe('somebody said goodbye and left their body standing', () => {
  const left = (w: World, self: Entity, gone: number[], timed = true): string | undefined =>
    downedText({ mode: w.mode, self, entities: w.entities, gone }, clock(self, timed))

  it('nobody is told to wait for it, and up they get', () => {
    const { w, people: [me] } = party(2)
    down(w, me)
    expect(left(w, me, [1])).toBe("You'll get up on your own in 30s, minus guns and scrip")
    expect(left(w, me, [])).toContain('A teammate can get you up')
    runTicks(w, new Map(), 900)
    expect(left(w, me, [1])).toBeUndefined()
    expect(me.dead).toBeFalsy()
  })

  it('a friend who is still here can come, whoever else has gone', () => {
    const { w, people: [me] } = party(3)
    down(w, me)
    expect(left(w, me, [1])).toBe("A teammate can get you up, or you'll get up in 30s, minus guns and scrip")
  })

  it('one down, one gone: nobody is coming, and that is the end of it', () => {
    const { w, people: [me, mate] } = party(3)
    down(w, mate)
    mate.playerCtl!.downed!.bleedTicks = 2000
    down(w, me)
    expect(left(w, me, [2])).toBe('Nobody is left to reach you. You die for good in 30s')
    expect(left(w, me, [2], false)).toBe('Nobody is left to reach you. You die for good soon')
    expect(left(w, me, [])).toContain('A teammate must reach you')
    runTicks(w, new Map(), 900)
    expect(me.dead).toBe(true)
  })

  it('the one who left was down: no rescue, while the one who stayed still can', () => {
    const { w, people: [me, mate] } = party(3)
    down(w, mate)
    mate.playerCtl!.downed!.bleedTicks = 2000
    down(w, me)
    expect(left(w, me, [1])).toBe('A teammate must reach you in 30s, or you die for good')
  })

  it('fallen right beside it: it does haul you up, so the line says so', () => {
    const { w, people: [me, mate] } = party(2)
    down(w, me)
    beside(mate, me)
    expect(left(w, me, [1])).toContain('is getting you up')
    runTicks(w, new Map(), 90)
    expect(left(w, me, [1])).toBeUndefined()
  })
})

describe('a phone that does not know the clock', () => {
  it('never makes up a number', () => {
    const { w, people: [me, mate] } = party(3)
    down(w, me)
    expect(read(w, me, false)).toBe("A teammate can get you up, or you'll get up in time, minus guns and scrip")
    down(w, mate)
    expect(read(w, me, false)).toBe("A teammate must reach you in time, or you die for good")
    expect(downedText({ mode: undefined, self: me, entities: [me] }, undefined)).toBe("You'll get up on your own, minus guns and scrip")
  })

  it('says "soon" once its own count is through, and makes nothing of nonsense', () => {
    const { w, people: [me, mate] } = party(3)
    const at = (left: number): string | undefined => downedText({ mode: w.mode, self: me, entities: w.entities }, left)
    const alone = (left: number): string | undefined => downedText({ mode: 'casual', self: me, entities: [me] }, left)
    down(w, me)
    expect([at(31), at(30), at(1)].map((s) => s?.match(/in \d+s/)?.[0])).toEqual(['in 2s', 'in 1s', 'in 1s'])
    for (const over of [0, -1, -900]) {
      expect(at(over)).toBe("A teammate can get you up, or you'll get up soon, minus guns and scrip")
      expect(alone(over)).toBe("You'll get up on your own soon")
    }
    for (const odd of [NaN, Infinity, -Infinity]) expect(alone(odd)).toBe("You'll get up on your own")
    down(w, mate)
    expect(at(0)).toBe('A teammate must reach you soon, or you die for good')
    expect(downedText({ mode: w.mode, self: me, entities: [me, mate] }, 0)).toBe('Nobody is left to reach you. You die for good soon')
  })

  it('has nothing to say to someone standing, or to nobody', () => {
    const { w, people: [me] } = party(1)
    expect(read(w, me)).toBeUndefined()
    expect(downedText({ self: undefined, entities: [] }, 900)).toBeUndefined()
  })
})

describe('the same, for a sofa: by name, in a corner', () => {
  const said = (w: World, who: Entity): string => {
    const f = fallOf(w, who)
    return f ? [f.head, f.tail].filter(Boolean).join('. ') : ''
  }

  it('the friend is up: when it ends by itself, and who can end it sooner; both are true', () => {
    for (const helped of [false, true]) {
      const { w, people: [me, mate] } = party(2)
      expect(said(w, me)).toBe('')
      down(w, me)
      expect(said(w, me)).toBe('P1 is back up in 30s. Sooner, if P2 gets to them')
      if (helped) {
        beside(mate, me)
        expect(said(w, me)).toBe('P1 is down. P2 is getting them up')
        runTicks(w, new Map(), 89)
      } else {
        runTicks(w, new Map(), 899)
        expect(said(w, me)).toContain('in 1s')
      }
      expect(said(w, me), `helped: ${helped}`).not.toBe('')
      runTicks(w, new Map(), 1)
      expect(said(w, me), `helped: ${helped}`).toBe('')
    }
  })

  it('two down: it says dies, and dies is what happens', () => {
    const { w, people: [me, mate] } = party(3)
    down(w, mate)
    down(w, me)
    mate.playerCtl!.downed!.bleedTicks = 2000
    expect(said(w, me)).toBe('P1 dies in 30s. P3 must get to them')
    expect(said(w, mate)).toBe('P2 dies in 67s. P3 must get to them')
    runTicks(w, new Map(), 899)
    expect(said(w, me)).toContain('dies in 1s')
    runTicks(w, new Map(), 1)
    expect([me.dead, said(w, me)]).toEqual([true, 'P1 is out for good'])
    runTicks(w, new Map(), 5)
    expect(said(w, me)).toBe('P1 is out for good')
    expect(said(w, mate)).toMatch(/^P2 is back up in \d+s\. Sooner, if P3 gets to them$/) // the dead no longer count against them
  })

  it('names everybody who can come, and only those', () => {
    const { w, people } = party(4)
    down(w, people[1])
    expect(said(w, people[1])).toBe('P2 is back up in 30s. Sooner, if P1, P3 or P4 gets to them')
    down(w, people[0])
    expect(said(w, people[1])).toBe('P2 dies in 30s. P3 or P4 must get to them')
    beside(people[0], people[1]) // lying beside them is no help
    expect(said(w, people[1])).toContain('dies')
  })

  it('nobody can come: it says when, and no more', () => {
    const { w, people } = party(2)
    for (const p of people) down(w, p)
    expect(said(w, people[0])).toBe('P1 dies in 30s')
    const alone = party(1)
    down(alone.w, alone.people[0])
    expect(said(alone.w, alone.people[0])).toBe('P1 is back up in 30s')
  })
})

describe('out for this floor, and back on the next', () => {
  const three = () => {
    const w = createWorld(7, 1)
    const [me, ...others] = [0, 1, 2].map((slot) => spawnPlayer(w, slot, 10 + slot * 20, 20))
    return { w, me, others }
  }

  it('the dead are told what brings them back, and what it costs', () => {
    const { w, me } = three()
    me.dead = true
    expect(downedText({ self: me, entities: w.entities, out: [0] }, undefined)).toBe('You come back when your team takes the exit, minus guns and scrip')
    expect(untilWhen({ self: me, out: [0] })).toBe('Back on the next floor')
  })

  it.each([undefined, [], [1]])('a host that does not have them on its list (%j) promises them nothing', (out) => {
    const { w, me } = three()
    me.dead = true
    expect(downedText({ self: me, entities: w.entities, out }, undefined)).toBe('Nobody can revive you now. Your team plays on')
    expect(untilWhen({ self: me, out })).toBeUndefined()
    expect(untilWhen({ self: undefined, out })).toBeUndefined()
  })

  it('the clock that ends in death says for how long', () => {
    const { me, others: [near, far] } = three()
    const down = { bleedTicks: 900, reviveProgress: 0 }
    me.playerCtl!.downed = { ...down }
    near.playerCtl!.downed = { ...down }
    expect(downedText({ self: me, entities: [me, near, far], out: [] }, 900)).toBe("A teammate must reach you in 30s, or you're out for this floor")
    expect(downedText({ self: me, entities: [me, near], out: [] }, 900)).toBe('Nobody is left to reach you. You die in 30s')
  })

  it('and the corner of the screen they share says it by name', () => {
    expect(outOfIt(1, [1])).toEqual({ head: 'P2 is out', tail: 'Back on the next floor' })
    expect(outOfIt(1, [0])).toEqual({ head: 'P2 is out for good', tail: '' })
  })
})
