// The Mireclaw Alpha's committed blow (NpcDef.attack on its row): the boss rears
// up, points, and only then strikes. attackPhases.test.ts holds the rules of a
// committed blow; this file is what is the boss's own: its numbers, its brood, its
// phases, and a crew of up to four round it.
//
// Ansa Quill again, a floor deeper than the brute: "Same trick, more legs."

import { describe, expect, it } from 'vitest'
import { WEAPONS } from '../data/items'
import { NPCS } from '../data/npcs'
import type { AttackPhase, Entity } from '../entity'
import { PLAYER_HP, spawnPlayer } from '../player'
import { spawnNpc } from '../populate'
import { deserializeWorld, serializeWorld } from '../serialize'
import { expectWorldEqual, runTicks, walledRoom, worldFromRows } from '../testkit'
import type { InputCmd } from '../types'
import type { World } from '../world'
import { applyDamage } from './combat'
import { MIRECLAW_ENRAGE_FRAC } from './behaviors'
import { ENRAGE_SPEED_MULT, SUMMON_INTERVAL } from './mireclaw'
import { ROLL_TICKS } from './roll'
import { seedSpore } from './spore'
import { applyStatus } from './statusFx'

const P = NPCS.boss.attack!
const BLOW = Math.round(22 * P.damage)
const CYCLE = P.windup + P.active + P.recover

const put = (e: Entity, x: number, y: number): void => {
  e.pos = { x, y }
  e.prevPos = { x, y }
}

/** The Alpha in a bare room with `crew` divers at the given offsets from it. It has been
 * seen, and holds its brood back unless `brood` is asked for. */
const fight = (offsets: readonly (readonly [number, number])[], { hp = 1, brood = false, seed = 7 } = {}) => {
  const w = worldFromRows(walledRoom(26, 26), { seed })
  const boss = spawnNpc(w, 'boss', 13, 13)
  boss.health = { hp: Math.round(NPCS.boss.hp * hp), max: NPCS.boss.hp, iframes: 0 }
  w.mission.bossRevealed = true
  if (!brood) boss.ai!.summonAt = 1_000_000
  const crew = offsets.map(([dx, dy], slot) => {
    const p = spawnPlayer(w, slot, 3.5, 3.5 + slot)
    p.health!.iframes = 0
    put(p, boss.pos.x + dx, boss.pos.y + dy)
    return p
  })
  return { w, boss, crew, quill: crew[0] }
}

const step = (w: World, n: number, cmds: (t: number) => (Partial<InputCmd> | undefined)[] = () => []): void => {
  for (let i = 0; i < n; i++) {
    const c = cmds(w.tick)
    runTicks(w, new Map([0, 1, 2, 3].map((slot) => [slot, c[slot] ?? {}])), 1)
  }
}

const phase = (e: Entity): AttackPhase | undefined => e.ai?.attack?.phase

/** Until it rears up; the tick it started on. */
const reared = (w: World, boss: Entity): number => {
  for (let i = 0; i < 200; i++) {
    step(w, 1)
    if (phase(boss) === 'windup') return boss.ai!.attack!.since
  }
  throw new Error('the Alpha never reared up')
}

describe('the Alpha rears up: the numbers', () => {
  it('a diver who walks off its line 0.35 s late still gets clear, and one roll covers the blow', () => {
    const ticksToClear = ((P.lane + 0.35) / 4.5) * 30
    expect(P.windup - Math.round(0.35 * 30)).toBeGreaterThan(ticksToClear)
    expect(ROLL_TICKS).toBeGreaterThan(P.active)
  })

  it('stood in front of, it gives the whole warning and then hits once, for more than a claw', () => {
    const { w, boss, quill } = fight([[1.8, 0]])
    const s = reared(w, boss)
    step(w, P.windup - 1)
    expect(w.tick).toBe(s + P.windup)
    expect(quill.health!.hp, 'not a scratch before the time is up').toBe(PLAYER_HP)
    step(w, P.active)
    expect(quill.health!.hp).toBe(PLAYER_HP - BLOW)
    expect(BLOW).toBeGreaterThan(22)
  })

  it('no blow it lands is one a full-health diver cannot stand up from', () => {
    expect(BLOW * 2).toBeLessThan(PLAYER_HP)
  })

  it('stepped aside, it strikes the floor and stands spent for all of its recovery', () => {
    const { w, boss, quill } = fight([[1.8, 0]])
    const s = reared(w, boss)
    step(w, CYCLE - 1, (t) => [t < s + P.windup ? { moveY: 1 } : {}])
    expect(quill.health!.hp).toBe(PLAYER_HP)
    expect(phase(boss)).toBe('recover')
    expect(boss.ai!.attack!.until - boss.ai!.attack!.since).toBe(P.recover)
  })
})

describe('the Alpha rears up: with a crew round it', () => {
  it('it points at the nearest and at nobody else: three others may stand and shoot', () => {
    const { w, boss, crew } = fight([[1.8, 0], [-4, 0], [0, 4.5], [0, -4.5]])
    reared(w, boss)
    expect(Math.abs(boss.facing), 'square at the nearest').toBeLessThan(0.1)
    const before = boss.health!.hp
    step(w, P.windup + P.active, () => [{}, { attack: true, aimX: 1 }, { attack: true, aimY: -1 }, { attack: true, aimY: 1 }])
    expect(crew.map((p) => p.health!.hp < PLAYER_HP)).toEqual([true, false, false, false])
    expect(boss.health!.hp, 'and what they shot went in').toBeLessThan(before)
  })

  it('with two it does not turn to the other one either, whoever comes closer meanwhile', () => {
    const { w, boss, crew } = fight([[1.8, 0], [-3.5, 0]])
    const s = reared(w, boss)
    const aim = boss.facing
    step(w, P.windup + P.active - 1, (t) => [t < s + P.windup ? { moveY: 1 } : {}, { moveX: 1 }])
    expect(boss.facing).toBe(aim)
    expect(crew.map((p) => p.health!.hp), 'one stepped off its line, one stood behind it').toEqual([PLAYER_HP, PLAYER_HP])
  })

  it('two in its line: it goes over the first and through to the second, once each', () => {
    const { w, boss, crew } = fight([[1.4, 0], [2.6, 0]])
    reared(w, boss)
    step(w, P.windup + P.active + 4)
    expect(crew.map((p) => p.health!.hp)).toEqual([PLAYER_HP - BLOW, PLAYER_HP - BLOW])
  })

  it('two shoulder to shoulder in front of it: both on the same tick, once each', () => {
    const { w, boss, crew } = fight([[1.8, -0.38], [1.8, 0.38]])
    reared(w, boss)
    const hits: number[][] = [[], []]
    for (let i = 0; i < CYCLE - 1; i++) {
      const was = crew.map((p) => p.health!.hp)
      step(w, 1)
      crew.forEach((p, slot) => p.health!.hp < was[slot] && hits[slot].push(w.tick))
    }
    expect(hits[0]).toHaveLength(1)
    expect(hits[1]).toEqual(hits[0])
    expect(crew.map((p) => p.health!.hp)).toEqual([PLAYER_HP - BLOW, PLAYER_HP - BLOW])
  })

  it('it is ready again a cycle later, and by then looks for the nearest afresh', () => {
    const { w, boss, crew } = fight([[1.8, 0], [-9, 0]])
    reared(w, boss)
    put(crew[0], boss.pos.x + 9, boss.pos.y)
    put(crew[1], boss.pos.x - 2.5, boss.pos.y)
    step(w, CYCLE)
    reared(w, boss)
    expect(Math.abs(boss.facing), 'round to the other side').toBeGreaterThan(3)
  })
})

describe('the Alpha rears up: what breaks it', () => {
  it('one grenade is exactly enough', () => {
    const { w, boss, quill } = fight([[3.2, 0]])
    reared(w, boss)
    let staggered = false
    for (let i = 0; i < P.windup - 1; i++) {
      step(w, 1, () => [{ special: i % 3 === 0, aimX: -1 }])
      staggered ||= phase(boss) === 'recover'
    }
    expect(boss.health!.max - boss.health!.hp).toBe(P.poise)
    expect(staggered).toBe(true)
    step(w, P.active)
    expect(quill.health!.hp, 'and nothing came').toBe(PLAYER_HP)
  })

  it('a bare rivet is not, nor every rivet of a crew of four', () => {
    const { w, boss } = fight([[1.8, 0], [-3, 0], [0, 3], [0, -3]])
    const s = reared(w, boss)
    step(w, P.windup - 1, () => [[-1, 0], [1, 0], [0, -1], [0, 1]].map(([aimX, aimY]) => ({ attack: true, aimX, aimY })))
    expect(w.tick).toBe(s + P.windup)
    expect(boss.health!.hp).toBeLessThan(boss.health!.max)
    expect(phase(boss)).toBe('windup')
  })

  it('a blow just under the line holds, one on it staggers it into a full recovery', () => {
    for (const [net, breaks] of [[P.poise - 1, false], [P.poise, true]] as const) {
      const { w, boss, quill } = fight([[1.8, 0]])
      reared(w, boss)
      applyDamage(w, boss, net / NPCS.boss.resist!.physical!, quill.pos.x, quill.pos.y, 3, quill.id)
      expect(boss.ai!.attack!.phase).toBe(breaks ? 'recover' : 'windup')
    }
  })

  for (const kind of ['frozen', 'stun', 'electrified'] as const) {
    it(`${kind} as it rears, it lets go: nobody is hit, and it must rear up afresh`, () => {
      const { w, boss, quill } = fight([[1.8, 0]])
      const s = reared(w, boss)
      step(w, 8)
      applyStatus(w, boss, kind, 20)
      step(w, 2)
      expect(boss.ai!.attack).toBeUndefined()
      const again = reared(w, boss)
      step(w, P.windup - 1)
      expect(again).toBeGreaterThan(s + 8)
      expect(w.tick).toBe(again + P.windup)
      expect(quill.health!.hp, 'the warning is a whole one').toBe(PLAYER_HP)
    })
  }

  it('killed as it rears, nothing lands', () => {
    const { w, boss, quill } = fight([[1.8, 0]])
    reared(w, boss)
    step(w, P.windup - 2)
    applyDamage(w, boss, 10_000, quill.pos.x, quill.pos.y, 0, quill.id)
    step(w, P.active + 4)
    expect(quill.health!.hp).toBe(PLAYER_HP)
  })
})

describe('the Alpha rears up: with its back or its nose to a wall', () => {
  it('the blow ends at the wall: it is never in it, is spent on time, and the one stood there is hit once', () => {
    for (const stands of [true, false]) {
      const { w, boss, quill } = fight([[1.4, 0]])
      put(boss, 23.2, 13.5)
      put(quill, 24.6, 13.5)
      const s = reared(w, boss)
      const spent: number[] = []
      for (let i = 0; i < CYCLE; i++) {
        step(w, 1, (t) => [!stands && t < s + P.windup ? { moveY: 1 } : {}])
        expect(boss.pos.x, 'the wall starts at 25').toBeLessThan(25)
        if (phase(boss) === 'recover') spent.push(boss.ai!.attack!.since)
      }
      expect(new Set(spent)).toEqual(new Set([s + P.windup + P.active]))
      expect(quill.health!.hp).toBe(stands ? PLAYER_HP - BLOW : PLAYER_HP)
    }
  })

  it('a friend on the far side of a wall is not under it, though the line runs on past them', () => {
    const rows = walledRoom(26, 26).map((row, y) => (y === 0 || y === 25 ? row : `${row.slice(0, 16)}#${row.slice(17)}`))
    const w = worldFromRows(rows, { seed: 7 })
    const boss = spawnNpc(w, 'boss', 14.1, 13.5)
    boss.ai!.summonAt = 1_000_000
    w.mission.bossRevealed = true
    const [here, behind] = [0, 1].map((slot) => spawnPlayer(w, slot, 3.5, 3.5 + slot))
    for (const p of [here, behind]) p.health!.iframes = 0
    put(here, 15.5, 13.5)
    put(behind, 17.36, 13.5)
    const s = reared(w, boss)
    // Out of its way, so nothing but the wall stops it.
    step(w, CYCLE - 1, (t) => [t < s + P.windup ? { moveY: 1 } : {}])
    const reach = Math.hypot(behind.pos.x - boss.pos.x, behind.pos.y - boss.pos.y) - behind.radius - boss.radius
    expect(reach, 'near enough, but for the wall').toBeLessThan(WEAPONS[boss.combat!.weapon].range)
    expect(here.health!.hp).toBe(PLAYER_HP)
    expect(behind.health!.hp).toBe(PLAYER_HP)
    expect(boss.pos.x).toBeLessThan(16)
  })
})

describe('the Alpha rears up: with its brood underfoot', () => {
  /** Quill behind `n` of its brood, who only want to stand there. */
  const behind = (n: number) => {
    const f = fight([[2.6, 0]])
    reared(f.w, f.boss)
    const brood = Array.from({ length: n }, (_, i) => {
      const b = spawnNpc(f.w, 'sporeling', f.boss.pos.x + 1 + i * 0.7, f.boss.pos.y)
      b.ai!.dormant = true
      return b
    })
    return { ...f, brood }
  }

  it('they do not shield her: it goes over them, and they pay for it', () => {
    for (const n of [1, 2]) {
      const { w, quill, brood } = behind(n)
      step(w, P.windup + P.active)
      expect(quill.health!.hp, `behind ${n}`).toBe(PLAYER_HP - BLOW)
      expect(brood.every((b) => b.dead), `${n} of them`).toBe(true)
    }
  })

  it('stepped aside, only the brood is under it', () => {
    const { w, boss, quill, brood } = behind(2)
    const until = boss.ai!.attack!.until
    step(w, P.windup + P.active, (t) => [t < until ? { moveY: 1 } : {}])
    expect(quill.health!.hp).toBe(PLAYER_HP)
    expect(brood.some((b) => b.dead)).toBe(true)
  })

  it('nothing is hit twice in one blow, however long it stays under', () => {
    const { w, boss, quill } = fight([[1.2, 0]])
    const crate = spawnNpc(w, 'brute', boss.pos.x + 1.6, boss.pos.y + 0.6) // too tough to fall over
    crate.ai!.dormant = true
    crate.health = { hp: 9999, max: 9999, iframes: 0 }
    reared(w, boss)
    const hits = new Map<number, number>()
    for (let i = 0; i < P.windup + P.active; i++) {
      quill.health!.iframes = crate.health.iframes = 0
      step(w, 1)
      for (const e of w.events) if (e.type === 'hit') hits.set(e.targetId, (hits.get(e.targetId) ?? 0) + 1)
    }
    expect(hits.get(quill.id)).toBe(1)
    expect(hits.get(crate.id)).toBe(1)
  })

  it('a save in the middle of it remembers whom it has been over', () => {
    const { w, boss, quill } = fight([[1.4, 0]])
    reared(w, boss)
    step(w, P.windup)
    expect(boss.ai!.attack!.over).toEqual([quill.id])
    const copy = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))))
    expect(copy.byId.get(boss.id)!.ai!.attack).toEqual(boss.ai!.attack)
    copy.byId.get(quill.id)!.health!.iframes = 0
    step(copy, P.active)
    expect(copy.byId.get(quill.id)!.health!.hp).toBe(PLAYER_HP - BLOW)
  })
})

describe('the Alpha rears up: in all three of its moods', () => {
  it('calling its brood does not cost it the blow, nor shorten the warning', () => {
    const { w, boss } = fight([[1.8, 0]])
    const s = reared(w, boss)
    boss.ai!.summonAt = w.tick + 5
    step(w, P.windup - 1)
    expect(w.entities.filter((e) => e.archetype === 'sporeling').length).toBeGreaterThan(0)
    expect(w.tick).toBe(s + P.windup)
    expect(phase(boss)).toBe('windup')
    expect(boss.ai!.summonAt! - s, 'and the next brood is a whole wait away').toBeGreaterThan(SUMMON_INTERVAL)
  })

  it('wounded past half as it rears, it strikes first and makes for its cloud after', () => {
    const { w, boss, quill } = fight([[1.8, 0]], { hp: 0.52 })
    for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) seedSpore(w, 6 + x, 13 + y)
    reared(w, boss)
    boss.health!.hp = Math.round(boss.health!.max * 0.4)
    step(w, P.windup + P.active)
    expect(quill.health!.hp).toBeLessThan(PLAYER_HP)
    step(w, P.recover + 45)
    expect(boss.pos.x, 'on its way west').toBeLessThan(12)
    expect(phase(boss)).toBeUndefined()
  })

  it('enraged it runs faster but warns as long, and surges no further', () => {
    const far = (hp: number): { warned: number; surged: number; speed: number } => {
      const { w, boss, quill } = fight([[1.8, 0]], { hp })
      step(w, 1)
      const s = phase(boss) === 'windup' ? boss.ai!.attack!.since : reared(w, boss)
      put(quill, 3.5, 3.5)
      const from = boss.pos.x
      while (phase(boss) === 'windup') step(w, 1)
      const warned = boss.ai!.attack!.since - s
      step(w, P.active)
      return { warned, surged: boss.pos.x - from, speed: boss.speed }
    }
    const [calm, mad] = [far(1), far(MIRECLAW_ENRAGE_FRAC / 2)]
    expect(mad.speed).toBeCloseTo(calm.speed * ENRAGE_SPEED_MULT)
    expect(mad.warned).toBe(P.windup)
    expect(calm.warned).toBe(P.windup)
    expect(mad.surged).toBeCloseTo(calm.surged, 5)
    expect(calm.surged).toBeGreaterThan(1)
  })
})

describe('the Alpha rears up: saves', () => {
  it('a save on any tick of the whole blow goes on as the run it was cut from', () => {
    const { w, boss } = fight([[1.8, 0], [-4, 0]], { brood: true })
    reared(w, boss)
    for (let i = 0; i < CYCLE; i += 5) {
      const copy = deserializeWorld(serializeWorld(w))
      const [a, b] = [deserializeWorld(serializeWorld(w)), copy]
      step(a, 40, () => [{ attack: true, aimX: -1 }])
      step(b, 40, () => [{ attack: true, aimX: -1 }])
      expectWorldEqual(a, b)
      step(w, 5)
    }
  })
})
