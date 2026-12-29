// Something in the mission room is listening. Every shot you put into it, it writes down.

import { describe, expect, it } from 'vitest'
import type { Entity } from '../entity'
import { spawnPlayer } from '../player'
import { spawnNpc } from '../populate'
import { deserializeWorld, serializeWorld } from '../serialize'
import { runTicks, walledRoom, worldFromRows } from '../testkit'
import { emptyInput, type SimEvent } from '../types'
import { createWorld, type World } from '../world'
import { HostSession } from '../../app/hostSession'
import { phaseAt, attackPattern } from './attackPhases'
import { ECHO_HP, spawnEcho, spawnMissionBoss, startBosses } from './bosses'
import { applyDamage } from './combat'
import { ECHO_DULLEST, ECHO_FORGETS, echoInForce, echoLearn, echoMult } from './echo'
import { shock } from './interactions'
import { ECHO_BROOD, revealInForce } from './mireclaw'
import { nextFloor } from './missions'
import { addStatus, applyStatus } from './statusFx'

const den = (still = true): { w: World; me: Entity; echo: Entity } => {
  const w = worldFromRows(walledRoom(30, 17), { seed: 1229, hostile: true })
  const me = spawnPlayer(w, 0, 6.5, 8.5)
  me.health = { hp: 1e6, max: 1e6, iframes: 0 }
  const echo = spawnEcho(w, 14.5, 8.5)
  if (still) {
    echo.speed = 0
    w.mission.bossRevealed = true
    echo.ai!.summonAt = 1e9
  }
  return { w, me, echo }
}
const hit = (w: World, e: Entity, n = 14): number => {
  e.health!.iframes = 0
  return applyDamage(w, e, n, 0, 0, 0, 1)!
}
const spend = (w: World, e: Entity): void => { e.ai!.attack = phaseAt(attackPattern(e)!, 'recover', w.tick) }
type EchoSaid = Extract<SimEvent, { type: 'echo' }>
/** Everything it lets be known in `ticks`, with `at` done before each. */
const heard = (w: World, ticks: number, at: (t: number) => void = () => {}): EchoSaid[] => {
  const out: EchoSaid[] = []
  for (let t = 0; t < ticks; t++) {
    at(t)
    runTicks(w, new Map(), 1)
    out.push(...w.events.filter((e): e is EchoSaid => e.type === 'echo'))
  }
  return out
}

describe('it learns', () => {
  it('the same round again and again does less and less, down to a quarter and never to nothing', () => {
    const { w, echo } = den()
    echo.health = { hp: 5000, max: 300, iframes: 0 }
    const dealt = Array.from({ length: 60 }, () => hit(w, echo, 40))
    dealt.slice(1).forEach((d, i) => expect(d).toBeLessThanOrEqual(dealt[i]))
    expect(dealt[0]).toBe(30) // the Alpha's plate: 0.75
    expect(dealt.at(-1)).toBe(Math.round(30 * (1 - ECHO_DULLEST / 1000)))
    expect(hit(w, echo, 1), 'the least blow still does one').toBe(1)
    expect(hit(w, echo, 0)).toBe(0)
  })

  it('each kind by itself: a gun gone dull leaves fire and shocks as they were', () => {
    const { w, echo } = den()
    for (let i = 0; i < 20; i++) hit(w, echo)
    expect(echoMult(echo, 'physical')).toBeLessThan(0.5)
    expect([echoMult(echo, 'burning'), echoMult(echo, 'electrified'), echoMult(echo, 'spore')]).toEqual([1, 1, 1])
  })

  it('fire and shocks are learned too', () => {
    const { w, me, echo } = den()
    addStatus(w, echo, 'burning', 400, me.id)
    runTicks(w, new Map(), 300)
    expect(echoMult(echo, 'burning')).toBeLessThan(0.9)
    applyStatus(w, echo, 'wet', 60)
    shock(w, echo, 5, me.id)
    expect(echoMult(echo, 'electrified')).toBeLessThan(1)
  })

  it('and once learned, fire and shocks do less', () => {
    const [fresh, used] = [den(), den()].map(({ w, me, echo }, i) => {
      if (i === 1) echo.echo = { burning: 749, electrified: 749 }
      echo.ai!.behavior = 'none'
      const full = echo.health!.hp
      applyStatus(w, echo, 'wet', 60)
      shock(w, echo, 5, me.id)
      const shocked = full - echo.health!.hp
      const { w: w2, me: me2, echo: e2 } = den()
      if (i === 1) e2.echo = { burning: 749 }
      addStatus(w2, e2, 'burning', 90, me2.id)
      runTicks(w2, new Map(), 60)
      return { shocked, burnt: e2.health!.max - e2.health!.hp }
    })
    expect(used.shocked).toBeGreaterThan(0)
    expect(used.shocked).toBeLessThan(fresh.shocked / 2)
    expect(used.burnt).toBeGreaterThan(0)
    expect(used.burnt).toBeLessThan(fresh.burnt / 2)
  })

  it('left alone it forgets, a little every tick, and not a trace stays', () => {
    const { w, echo } = den()
    hit(w, echo, 60)
    const at = echo.echo!.physical!
    runTicks(w, new Map(), 10)
    expect(echo.echo!.physical).toBe(at - 10 * ECHO_FORGETS)
    runTicks(w, new Map(), 500)
    expect(echo.echo).toEqual({})
  })

  it('garbage teaches it nothing', () => {
    const { w, echo } = den()
    for (const n of [0, -9, NaN]) echoLearn(w, echo, 'physical', n)
    for (const kind of ['frozen', 'said', '__proto__', '']) echoLearn(w, echo, kind, 50)
    expect(echo.echo).toEqual({})
    expect(echoMult(echo, '__proto__')).toBe(1)
  })

  it('nor does anything before somebody has seen it', () => {
    const { w, echo } = den()
    w.mission.bossRevealed = undefined
    for (let i = 0; i < 9; i++) hit(w, echo)
    expect(echo.echo).toEqual({})
  })
})

describe('it strikes, and forgets', () => {
  it('spent after a blow it has forgotten everything, and learns nothing until it is up', () => {
    const { w, echo } = den()
    for (let i = 0; i < 20; i++) hit(w, echo)
    expect(hit(w, echo, 40)).toBeLessThan(15)
    spend(w, echo)
    runTicks(w, new Map(), 1)
    expect([hit(w, echo, 40), hit(w, echo, 40), hit(w, echo, 40)]).toEqual([30, 30, 30])
  })

  it('a grenade’s worth while it crouches knocks it over, and that counts', () => {
    const { w, echo } = den()
    for (let i = 0; i < 6; i++) hit(w, echo)
    echo.ai!.attack = phaseAt(attackPattern(echo)!, 'windup', w.tick)
    hit(w, echo, 90)
    expect(echo.ai!.attack.phase).toBe('recover')
    runTicks(w, new Map(), 1)
    expect(echoMult(echo, 'physical')).toBe(1)
  })

  it('a real fight: it warns for its full wind-up before every blow that lands', () => {
    const { w, me, echo } = den(false)
    ECHO_BROOD.most = 0
    try {
      let warned = 0
      let blows = 0
      for (let t = 0; t < 1200; t++) {
        const hp = me.health!.hp
        me.health!.lastHurtTick = w.tick // no regen, so every loss is a blow
        if (echo.ai!.attack?.phase === 'windup') warned++
        runTicks(w, new Map(), 1)
        if (me.health!.hp < hp) {
          blows++
          expect(warned).toBeGreaterThanOrEqual(attackPattern(echo)!.windup)
          warned = 0
        }
      }
      expect(blows).toBeGreaterThan(5)
    } finally {
      ECHO_BROOD.most = 4
    }
  })
})

describe('what the players are told', () => {
  it('why the gun is dull, once; that it is spent, once; and when it is well again', () => {
    const { w, echo } = den()
    echo.health = { hp: 9000, max: 300, iframes: 0 }
    const said = heard(w, 40, () => hit(w, echo, 20))
    expect(said).toEqual([{ type: 'echo', entityId: echo.id, dull: ['physical'] }])
    spend(w, echo)
    expect(heard(w, 5)).toEqual([{ type: 'echo', entityId: echo.id, dull: [], spent: true }])
    delete echo.ai!.attack
    expect(heard(w, 60)).toEqual([{ type: 'echo', entityId: echo.id, dull: [] }])
  })

  it('it does not stammer: at the edge of dull the words stay up', () => {
    const { w, echo } = den()
    echo.health = { hp: 9000, max: 300, iframes: 0 }
    const said = heard(w, 600, (t) => { if (t % 20 === 0) hit(w, echo, 14) })
    expect(said.length).toBeLessThanOrEqual(2)
  })

  it('its entrance says who it is, and whoever comes late hears both', () => {
    const { w, echo } = den(false)
    runTicks(w, new Map(), 2)
    expect(revealInForce(w)).toMatchObject({ type: 'bossReveal', who: 'echo', maxHp: echo.health!.max })
    for (let i = 0; i < 20; i++) hit(w, echo)
    runTicks(w, new Map(), 1)
    expect(echoInForce(w)).toEqual({ type: 'echo', entityId: echo.id, dull: ['physical'] })
    const other = worldFromRows(walledRoom(20, 12), { hostile: true })
    spawnNpc(other, 'boss', 8, 6)
    other.mission.bossRevealed = true
    expect(revealInForce(other)).not.toHaveProperty('who')
    expect(echoInForce(other)).toBeUndefined()
  })
})

describe('its brood', () => {
  it('two to begin with, then one at a time, four about it at the most, from its entrance to its end', () => {
    const { w, echo } = den()
    delete echo.ai!.summonAt
    const brood = (within = 99): number => w.entities.filter((e) => e.archetype === 'sporeling' && !e.dead && Math.hypot(e.pos.x - echo.pos.x, e.pos.y - echo.pos.y) <= within).length
    runTicks(w, new Map(), 1)
    expect(brood(), 'one for the player, and one over').toBe(2)
    echo.health!.hp = 20 // the Alpha has stopped calling by now
    runTicks(w, new Map(), ECHO_BROOD.every)
    expect(brood()).toBe(3)
    for (let i = 0; i < ECHO_BROOD.most; i++) spawnNpc(w, 'sporeling', echo.pos.x + 2, echo.pos.y + i - 1.5).speed = 0
    const all = brood()
    runTicks(w, new Map(), 2 * ECHO_BROOD.every)
    expect(brood(), 'no more while four are about it').toBe(all)
  })
})

describe('where it waits', () => {
  it('never as the first boss of a run; after that about one in four, by the seed alone', () => {
    let echoes = 0
    for (let seed = 1; seed <= 400; seed++) {
      const w = worldFromRows(walledRoom(20, 12), { seed, hostile: true })
      w.floor = 3
      expect(spawnMissionBoss(w, 8, 6).echo).toBeUndefined()
      w.bosses = 0
      expect(spawnMissionBoss(w, 8, 6).echo).toBeUndefined()
      w.bosses = 1
      const dice = w.rng.state()
      const twice = [spawnMissionBoss(w, 8, 6), spawnMissionBoss(w, 8, 6)].map((e) => !!e.echo)
      expect(twice[0]).toBe(twice[1])
      expect(w.rng.state()).toBe(dice)
      w.rng.next() // two crews on today's station have not rolled the same dice by now
      expect(!!spawnMissionBoss(w, 8, 6).echo).toBe(twice[0])
      if (twice[0]) echoes++
    }
    expect(echoes).toBeGreaterThan(70)
    expect(echoes).toBeLessThan(130)
  })

  it('real runs, floor by floor: the first is an Alpha, an Echo does come, and the mission names it', () => {
    let echoes = 0
    for (let seed = 1; seed <= 24; seed++) {
      const w = createWorld(seed, 1)
      startBosses(w)
      let met = 0
      for (let floor = 1; floor <= 7; floor++) {
        const boss = w.entities.find((e) => e.archetype === 'boss')
        expect(w.bosses).toBe(met)
        if (boss) {
          if (met++ === 0) expect(boss.echo).toBeUndefined()
          expect(w.mission.description).toContain(boss.echo ? 'urge the Echo' : 'urge the Mireclaw Alpha')
          if (boss.echo) echoes++
        }
        nextFloor(w)
      }
    }
    expect(echoes).toBeGreaterThan(3)
  }, 120_000)

  it('it is the Alpha’s archetype with less hp', () => {
    const w = worldFromRows(walledRoom(20, 12), { hostile: true })
    const [alpha, echo] = [spawnNpc(w, 'boss', 5, 5), spawnEcho(w, 9, 5)]
    expect(echo.archetype).toBe('boss')
    expect(echo.health!.max).toBe(Math.round(alpha.health!.max * ECHO_HP))
  })
})

describe('a real start', () => {
  it('counts its bosses from the first deck on', () => {
    const run = new HostSession(77, { sample: () => emptyInput() }, undefined, 'normal', true)
    expect(run.world.bosses).toBe(0)
  })
})

describe('saves', () => {
  it('in the middle of a lesson: it goes on as if nobody had saved', () => {
    const { w, echo } = den(false)
    runTicks(w, new Map(), 30)
    for (let i = 0; i < 6; i++) hit(w, echo)
    w.bosses = 2
    const again = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))) as ReturnType<typeof serializeWorld>)
    expect(again.bosses).toBe(2)
    runTicks(w, new Map(), 300)
    runTicks(again, new Map(), 300)
    expect(serializeWorld(again)).toEqual(serializeWorld(w))
  })

  it('a run from yesterday meets the Alpha to its end, and its world is not a letter longer', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const w = createWorld(seed, 1)
      for (let floor = 1; floor <= 7; floor++) {
        expect(w.entities.some((e) => e.echo)).toBe(false)
        expect(serializeWorld(w)).not.toHaveProperty('bosses')
        nextFloor(w)
      }
    }
  }, 120_000)

  it('an Alpha somebody saved yesterday is an Alpha, and learns nothing', () => {
    const w = worldFromRows(walledRoom(20, 12), { hostile: true })
    const alpha = spawnNpc(w, 'boss', 8, 6)
    w.mission.bossRevealed = true
    const saved = JSON.stringify(serializeWorld(w))
    expect(saved).not.toMatch(/echo|bosses/)
    const back = deserializeWorld(JSON.parse(saved) as ReturnType<typeof serializeWorld>)
    const he = back.byId.get(alpha.id)!
    expect(Array.from({ length: 12 }, () => hit(back, he, 14))).toEqual(Array(12).fill(11))
  })
})
