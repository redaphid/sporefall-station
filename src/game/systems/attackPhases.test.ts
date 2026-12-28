// The committed blow (NpcDef.attack, systems/attackPhases.ts): the Carapace
// Brute winds up, surges down the line it picked, then stands spent. Real
// worlds from authored rows, real NPCs, the real tickWorld.
//
// Ticks below are SIM ticks: the `w.tick` a system ran at, read before the tick
// advances it. A wind-up that starts on tick S is live from S + windup.
//
// The diver in these scenes is Ansa Quill, who logged the first brute anyone
// walked away from: "It paws. Then it goes where you were. So don't be there."

import { describe, expect, it } from 'vitest'
import { NPCS, type AttackPattern } from '../data/npcs'
import { makeEntity, type AttackPhase, type Entity } from '../entity'
import { PLAYER_HP, spawnPlayer } from '../player'
import { spawnNpc } from '../populate'
import { deserializeWorld, serializeWorld } from '../serialize'
import { arm, expectWorldEqual, runTicks, walledRoom, worldFromRows } from '../testkit'
import type { InputCmd } from '../types'
import { addEntity, type World } from '../world'
import { applyDamage } from './combat'
import { spawnObject } from './objects'
import { ROLL_TICKS } from './roll'
import { applyStatus } from './statusFx'

const P = NPCS.brute.attack!
const BLOW = 40 // horns 16 x 2.5
const CYCLE = P.windup + P.active + P.recover

const teleport = (e: Entity, x: number, y: number): void => {
  e.pos = { x, y }
  e.prevPos = { x, y }
}

/** A brute and Quill in a bare room, `gap` tiles apart on a bearing (radians,
 * from the brute to her), nothing else in it. She has her spawn grace behind
 * her and does nothing unless told. */
const duel = ({ gap = 1.6, bearing = 0, seed = 11, size = 24 } = {}) => {
  const w = worldFromRows(walledRoom(size, size), { seed })
  const quill = spawnPlayer(w, 0, 3.5, 3.5)
  quill.health!.iframes = 0
  const brute = spawnNpc(w, 'brute', size / 2, size / 2)
  teleport(quill, brute.pos.x + Math.cos(bearing) * gap, brute.pos.y + Math.sin(bearing) * gap)
  return { w, quill, brute }
}

interface Row {
  t: number
  phase: AttackPhase | undefined
  hp: number
  facing: number
  x: number
  y: number
}

/** Run `n` ticks of `w`. `before(t, brute)` may set state ahead of sim tick t
 * and returns Quill's input for it. */
const watch = (w: World, brute: Entity, quill: Entity, n: number, before: (t: number) => Partial<InputCmd> | void = () => {}): Row[] => {
  const rows: Row[] = []
  for (let i = 0; i < n; i++) {
    const t = w.tick
    const cmd = before(t) ?? {}
    runTicks(w, new Map([[0, cmd]]), 1)
    rows.push({ t, phase: brute.ai?.attack?.phase, hp: quill.health!.hp, facing: brute.facing, x: brute.pos.x, y: brute.pos.y })
  }
  return rows
}

/** Tick the brute until it commits; returns the tick its wind-up started. */
const untilWindup = (w: World, brute: Entity): number => {
  for (let i = 0; i < 200; i++) {
    runTicks(w, new Map([[0, {}]]), 1)
    if (brute.ai?.attack?.phase === 'windup') return brute.ai.attack.since
  }
  throw new Error('the brute never wound up')
}

const count = (rows: Row[], phase: AttackPhase): number => rows.filter((r) => r.phase === phase).length

describe('the committed blow: the data', () => {
  it('the brute was the pilot; the Alpha is the only other that commits (bossWindup.test.ts)', () => {
    expect(Object.keys(NPCS).filter((a) => NPCS[a].attack)).toEqual(['boss', 'brute'])
  })

  it('is fair on paper: a walking player who starts 0.4 s late still clears the lane', () => {
    const lateral = P.lane + 0.35 // the lane, plus her own radius
    const ticksToClear = (lateral / 4.5) * 30
    expect(P.windup - 12).toBeGreaterThan(ticksToClear)
    expect(ROLL_TICKS, 'one roll covers the whole live window').toBeGreaterThan(P.active)
  })
})

describe('the committed blow: three ways it can go', () => {
  it('Quill stands still: hit once, for a heavy blow, on the first live tick', () => {
    const { w, quill, brute } = duel()
    const s = untilWindup(w, brute)
    const rows = watch(w, brute, quill, P.windup + 5)
    expect(rows.filter((r) => r.t < s + P.windup).every((r) => r.hp === PLAYER_HP && r.phase === 'windup')).toBe(true)
    expect(rows.find((r) => r.hp < PLAYER_HP)).toMatchObject({ t: s + P.windup, hp: PLAYER_HP - BLOW })
    expect(rows.at(-1)!.hp).toBe(PLAYER_HP - BLOW)
  })

  it('she stands still at the far edge of its reach: the surge carries the horns to her', () => {
    const { w, quill, brute } = duel({ gap: 4 })
    const s = untilWindup(w, brute)
    expect(Math.hypot(quill.pos.x - brute.pos.x, quill.pos.y - brute.pos.y)).toBeGreaterThan(2.3)
    const rows = watch(w, brute, quill, CYCLE)
    const hit = rows.find((r) => r.hp < PLAYER_HP)!
    expect(hit.t).toBeGreaterThan(s + P.windup)
    expect(hit.t).toBeLessThan(s + P.windup + P.active)
    expect(hit.hp).toBe(PLAYER_HP - BLOW)
  })

  for (const side of [1, -1]) {
    it(`she steps aside (${side > 0 ? 'its right' : 'its left'}) during the wind-up: it goes past where she was`, () => {
      const { w, quill, brute } = duel()
      const s = untilWindup(w, brute)
      const from = { x: brute.pos.x, y: brute.pos.y }
      const rows = watch(w, brute, quill, CYCLE - 1, (t) => (t >= s + 12 && t < s + P.windup ? { moveY: side } : {}))
      expect(quill.health!.hp).toBe(PLAYER_HP)
      expect(count(rows, 'active'), 'a miss runs the live window out').toBe(P.active)
      expect(brute.pos.x - from.x, 'it surged through her old spot').toBeGreaterThan(1)
      expect(Math.abs(brute.pos.y - from.y)).toBeLessThan(0.2)
    })
  }

  it('she rolls as it comes: straight through the horns, untouched', () => {
    const { w, quill, brute } = duel()
    const s = untilWindup(w, brute)
    const rows = watch(w, brute, quill, CYCLE - 1, (t) => (t === s + P.windup - 1 ? { roll: true, moveX: -1 } : {}))
    expect(quill.health!.hp).toBe(PLAYER_HP)
    expect(count(rows, 'recover')).toBeGreaterThan(0)
    expect(quill.pos.x, 'and she ends up behind it').toBeLessThan(brute.pos.x)
  })

  it('the roll that saves her is the i-frames, not the distance: rolling on the spot against a wall works', () => {
    const { w, quill, brute } = duel()
    // Her back to the east wall, the brute square on, close enough to land at once.
    teleport(quill, 22.6, 12)
    teleport(brute, 21.1, 12)
    const s = untilWindup(w, brute)
    watch(w, brute, quill, P.windup + P.active, (t) => (t === s + P.windup - 1 ? { roll: true, moveX: 1 } : {}))
    expect(quill.health!.hp).toBe(PLAYER_HP)
    expect(Math.abs(quill.pos.x - 22.6)).toBeLessThan(0.2)
  })

  it('a panicked early roll into that same wall is spent before the horns arrive: hit', () => {
    const { w, quill, brute } = duel()
    teleport(quill, 22.6, 12)
    teleport(brute, 21.1, 12)
    const s = untilWindup(w, brute)
    watch(w, brute, quill, P.windup + P.active, (t) => (t === s + 2 ? { roll: true, moveX: 1 } : {}))
    expect(s + 2 + ROLL_TICKS).toBeLessThan(s + P.windup)
    expect(quill.health!.hp).toBe(PLAYER_HP - BLOW)
  })
})

describe('the committed blow: the shape of it', () => {
  it('a miss runs wind-up, live and recovery for exactly their ticks, and announces itself once', () => {
    const { w, quill, brute } = duel()
    const events: number[] = []
    let s = -1
    const rows: Row[] = []
    for (let i = 0; i < 120 && (s < 0 || w.tick < s + CYCLE); i++) {
      rows.push(...watch(w, brute, quill, 1, () => {
        if (s >= 0) teleport(quill, 3.5, 3.5) // long gone
      }))
      if (w.events.some((e) => e.type === 'windup' && e.entityId === brute.id)) {
        events.push(w.tick - 1)
        s = w.tick - 1
      }
    }
    expect(events).toEqual([s])
    expect([count(rows, 'windup'), count(rows, 'active'), count(rows, 'recover')]).toEqual([P.windup, P.active, P.recover])
  })

  it('from commit to recovered it neither turns, thinks nor walks, whatever she does round it', () => {
    const { w, quill, brute } = duel({ bearing: 0.4 })
    const s = untilWindup(w, brute)
    const goal = brute.ai!.goalSince
    const aim = brute.facing
    const rows = watch(w, brute, quill, P.windup + P.active + P.recover - 1, (t) => {
      const a = 0.4 + (t - s) * 0.2 // she runs rings round it, never in the lane twice
      teleport(quill, brute.pos.x + Math.cos(a) * 3, brute.pos.y + Math.sin(a) * 3)
    })
    expect(rows.every((r) => r.facing === aim)).toBe(true)
    expect(brute.ai!.goalSince).toBe(goal)
    const planted = rows.filter((r) => r.phase === 'windup')
    expect(new Set(planted.map((r) => `${r.x},${r.y}`)).size, 'planted through the wind-up').toBe(1)
    const spent = rows.filter((r) => r.phase === 'recover')
    expect(new Set(spent.slice(1).map((r) => `${r.x},${r.y}`)).size, 'planted through the recovery').toBe(1)
  })

  it('it commits again as soon as it has recovered: a standing target is hit every cycle, never faster', () => {
    const { w, quill, brute } = duel()
    quill.health = { hp: 5000, max: 5000, iframes: 0 }
    const rows = watch(w, brute, quill, 400)
    const hits = rows.filter((r, i) => i > 0 && r.hp < rows[i - 1].hp).map((r) => r.t)
    expect(hits.length).toBeGreaterThan(5)
    const gaps = hits.slice(1).map((t, i) => t - hits[i])
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(P.windup + P.recover)
    expect(Math.max(...gaps)).toBeLessThanOrEqual(CYCLE)
  })

  it('works on every bearing: standing is hit, a late sidestep is not', () => {
    for (let k = 0; k < 16; k++) {
      const bearing = (k * Math.PI) / 8
      const still = duel({ bearing })
      untilWindup(still.w, still.brute)
      watch(still.w, still.brute, still.quill, P.windup + P.active)
      expect(still.quill.health!.hp, `bearing ${k}/16 still`).toBe(PLAYER_HP - BLOW)

      const steps = duel({ bearing })
      const s = untilWindup(steps.w, steps.brute)
      watch(steps.w, steps.brute, steps.quill, P.windup + P.active, (t) =>
        t >= s + 12 ? { moveX: -Math.sin(bearing), moveY: Math.cos(bearing) } : {},
      )
      expect(steps.quill.health!.hp, `bearing ${k}/16 aside`).toBe(PLAYER_HP)
    }
  })
})

describe('the committed blow: the punish window', () => {
  /** Quill fights in arm's reach with a Pressure Lance for 40 s, swinging only
   * when the brute is in reach. `dodge` is what she does about a wind-up. With
   * nothing to read (the old brute) she gets the best she could do blind: swing
   * on cooldown, or roll whenever the roll is up. */
  const trade = (dodge: 'aside' | 'roll' | 'none'): { landed: number; taken: number } => {
    const { w, quill, brute } = duel({ gap: 1.5 })
    arm(quill, 'pressureLance')
    let landed = 0
    let taken = 0
    for (let i = 0; i < 1200; i++) {
      quill.health!.hp = PLAYER_HP
      brute.health!.hp = brute.health!.max
      const dx = brute.pos.x - quill.pos.x
      const dy = brute.pos.y - quill.pos.y
      const d = Math.hypot(dx, dy)
      const toward = d > 1.7 ? { moveX: dx / d, moveY: dy / d } : {}
      const off = { moveX: -Math.sin(brute.facing), moveY: Math.cos(brute.facing) }
      const a = brute.ai!.attack
      const reads = NPCS.brute.attack !== undefined
      const late = a?.phase === 'windup' && w.tick >= a.since + 12
      const coming = late || a?.phase === 'active'
      runTicks(w, new Map([[0, {
        aimX: dx / d,
        aimY: dy / d,
        ...(dodge === 'aside' && coming ? off : toward),
        ...(dodge === 'roll' && (reads ? a?.phase === 'windup' && w.tick >= a.until - 2 : d < 1.8) ? { roll: true, ...off } : {}),
        attack: d <= 1.9 && (!reads || dodge === 'none' || a?.phase === 'recover'),
      }]]), 1)
      if (w.events.some((e) => e.type === 'hit' && e.targetId === brute.id)) landed++
      if (w.events.some((e) => e.type === 'hit' && e.targetId === quill.id)) taken++
    }
    return { landed, taken }
  }

  it('hits landed while it is spent are free; the old brute charged for every one', () => {
    const aside = trade('aside')
    const roll = trade('roll')
    const pattern = NPCS.brute.attack
    delete NPCS.brute.attack
    let oldRoll: { landed: number; taken: number }
    let oldTrade: { landed: number; taken: number }
    try {
      oldRoll = trade('roll')
      oldTrade = trade('none')
    } finally {
      NPCS.brute.attack = pattern
    }
    expect(aside.taken).toBe(0)
    expect(aside.landed, 'a step aside keeps her in reach: about two swings a cycle').toBeGreaterThan(30)
    expect(roll.taken).toBe(0)
    expect(roll.landed, 'a roll carries her off, and she still gets back for one').toBeGreaterThan(10)
    // Before, she never came out ahead: one taken for every one landed.
    for (const old of [oldRoll, oldTrade]) expect(old.landed - old.taken).toBeLessThanOrEqual(0)
  })

  it('it gives ground again once spent: a hit in recovery knocks it back, one in the wind-up does not', () => {
    const { w, quill, brute } = duel()
    const s = untilWindup(w, brute)
    const at = brute.pos.x
    applyDamage(w, brute, 14, quill.pos.x, quill.pos.y, 7, quill.id)
    expect(brute.health!.hp, 'it still bleeds').toBeLessThan(brute.health!.max)
    watch(w, brute, quill, 4)
    expect(brute.pos.x, 'planted').toBe(at)
    watch(w, brute, quill, s + P.windup + 6 - w.tick)
    expect(brute.ai!.attack!.phase).toBe('recover')
    const spentAt = brute.pos.x
    applyDamage(w, brute, 14, quill.pos.x, quill.pos.y, 7, quill.id)
    watch(w, brute, quill, 4)
    expect(brute.pos.x).toBeLessThan(spentAt - 0.2)
  })
})

describe('the committed blow: what breaks it', () => {
  const CONTROLS = ['stun', 'sleep', 'frozen', 'electrified'] as const

  for (const kind of CONTROLS) {
    it(`${kind} in the wind-up cancels it: no blow lands, and it must wind up afresh`, () => {
      const { w, quill, brute } = duel()
      const s = untilWindup(w, brute)
      watch(w, brute, quill, 10)
      applyStatus(w, brute, kind, 30, quill.id)
      const rows = watch(w, brute, quill, 120)
      expect(rows[0].phase).toBeUndefined()
      const again = rows.find((r) => r.phase === 'windup')!
      expect(again.t).toBeGreaterThanOrEqual(s + 10 + 30)
      const hit = rows.find((r) => r.hp < PLAYER_HP)!
      expect(hit.t, 'the next blow pays for a whole new wind-up').toBeGreaterThanOrEqual(again.t + P.windup)
    })

    it(`${kind} in recovery never shortens it: it is still spent on every tick it would have been`, () => {
      const { w, quill, brute } = duel()
      const s = untilWindup(w, brute)
      watch(w, brute, quill, P.windup + 2)
      const until = brute.ai!.attack!.until
      expect(brute.ai!.attack!.phase).toBe('recover')
      applyStatus(w, brute, kind, 6, quill.id)
      const rows = watch(w, brute, quill, until - w.tick)
      expect(rows.every((r) => r.phase === 'recover')).toBe(true)
      expect(s).toBeLessThan(until)
    })
  }

  it('catching fire breaks its nerve: it drops the blow and bolts from her', () => {
    const { w, quill, brute } = duel()
    untilWindup(w, brute)
    watch(w, brute, quill, 8)
    applyStatus(w, brute, 'burning', 90, quill.id)
    const before = Math.hypot(brute.pos.x - quill.pos.x, brute.pos.y - quill.pos.y)
    watch(w, brute, quill, 30)
    expect(brute.ai!.attack).toBeUndefined()
    expect(quill.health!.hp).toBe(PLAYER_HP)
    expect(Math.hypot(brute.pos.x - quill.pos.x, brute.pos.y - quill.pos.y)).toBeGreaterThan(before + 1)
  })

  it('pistol fire does not: the carapace shrugs it off and the horns still come', () => {
    const { w, quill, brute } = duel()
    const s = untilWindup(w, brute)
    const rows = watch(w, brute, quill, P.windup + P.active, () => ({ attack: true, aimX: -1 }))
    expect(brute.health!.hp).toBeLessThan(brute.health!.max)
    expect(rows.find((r) => r.hp < PLAYER_HP)?.t).toBe(s + P.windup)
  })

  it(`the line is ${P.poise} hp after resist: one under holds, on it staggers into a full recovery`, () => {
    // Raw damage that comes out of its 0.35 plating as exactly `net`.
    const raw = (net: number): number => net / NPCS.brute.resist!.physical
    for (const [net, breaks] of [[P.poise - 1, false], [P.poise, true]] as const) {
      const { w, quill, brute } = duel()
      untilWindup(w, brute)
      watch(w, brute, quill, 5)
      const hp = brute.health!.hp
      applyDamage(w, brute, raw(net), quill.pos.x, quill.pos.y, 3, quill.id)
      expect(hp - brute.health!.hp).toBe(net)
      if (breaks) expect(brute.ai!.attack).toEqual({ phase: 'recover', since: w.tick, until: w.tick + P.recover })
      else expect(brute.ai!.attack!.phase).toBe('windup')
    }
  })

  it('her grenade is exactly enough, thrown for real at her own feet range', () => {
    const { w, quill, brute } = duel({ gap: 2.2 })
    untilWindup(w, brute)
    const rows = watch(w, brute, quill, P.windup, (t) => ({ special: t % 3 === 0, aimX: -1 }))
    expect(brute.health!.max - brute.health!.hp).toBe(P.poise)
    expect(rows.some((r) => r.phase === 'recover')).toBe(true)
  })

  it('the frost crack: a shot that shatters the ice breaks a blow already coming', () => {
    const { w, quill, brute } = duel()
    untilWindup(w, brute)
    // The ice and the wind-up on one tick, before the brute's own turn drops it.
    brute.fx = { frozen: { until: w.tick + 60 } }
    applyDamage(w, brute, 14, quill.pos.x, quill.pos.y, 3, quill.id)
    expect(brute.fx.frozen).toBeUndefined()
    expect(brute.ai!.attack!.phase).toBe('recover')
  })

  for (const [name, into] of [['wind-up', 6], ['live window', P.windup + 1], ['recovery', P.windup + P.active + 4]] as const) {
    it(`killed in the ${name}: gone the same tick, and nothing lands afterwards`, () => {
      const { w, quill, brute } = duel()
      untilWindup(w, brute)
      watch(w, brute, quill, into, () => teleport(quill, brute.pos.x, brute.pos.y + 6))
      applyDamage(w, brute, 100_000, quill.pos.x, quill.pos.y, 0, quill.id)
      teleport(quill, brute.pos.x + 1.4, brute.pos.y)
      watch(w, brute, quill, 60)
      expect(w.byId.has(brute.id)).toBe(false)
      expect(quill.health!.hp).toBe(PLAYER_HP)
    })
  }
})

describe('the committed blow: who and what it lands on', () => {
  it('a target that dies or leaves mid wind-up does not call it off: it gores the air and recovers', () => {
    const { w, quill, brute } = duel()
    const mark = spawnNpc(w, 'civilian', quill.pos.x, quill.pos.y)
    teleport(quill, 3.5, 3.5)
    brute.ai!.mode = 'aggro'
    brute.ai!.targetId = mark.id
    brute.ai!.thinkAt = Number.MAX_SAFE_INTEGER
    untilWindup(w, brute)
    applyDamage(w, mark, 1000, 0, 0, 0, quill.id)
    const rows = watch(w, brute, quill, CYCLE - 1)
    expect(w.byId.has(mark.id)).toBe(false)
    expect([count(rows, 'active'), count(rows, 'recover')]).toEqual([P.active, P.recover])
  })

  it('ducking round a corner saves her: horns do not reach through a wall', () => {
    const w = worldFromRows(['########', '#......#', '#.@....#', '#......#', '#..##..#', '#......#', '#......#', '########'], { seed: 3 })
    const quill = spawnPlayer(w, 0, 4.5, 3.6)
    quill.health!.iframes = 0
    const brute = spawnNpc(w, 'brute', 3, 3.5)
    untilWindup(w, brute)
    // Same reach, same lane, a wall between them.
    brute.facing = Math.PI / 2
    teleport(brute, 3.5, 3.6)
    teleport(quill, 3.5, 5.4)
    watch(w, brute, quill, P.windup + P.active)
    expect(quill.health!.hp).toBe(PLAYER_HP)
  })

  it('a door shut on it holds too, and opens the way when it opens', () => {
    for (const open of [false, true]) {
      const w = worldFromRows(['#####', '#...#', '#.@.#', '##.##', '#...#', '#...#', '#####'], { seed: 3 })
      const quill = spawnPlayer(w, 0, 2.5, 4.4)
      quill.health!.iframes = 0
      const door = addEntity(w, makeEntity('door', 'door.wood', 2.5, 3.5))
      door.door = { open: true, locked: false, lockLevel: 0 }
      const brute = spawnNpc(w, 'brute', 2.5, 2.5)
      untilWindup(w, brute)
      door.door!.open = open
      watch(w, brute, quill, P.windup + P.active)
      expect(quill.health!.hp, open ? 'open' : 'shut').toBe(open ? PLAYER_HP - BLOW : PLAYER_HP)
    }
  })

  it('whoever stands in the lane takes it: a crate, or its own packmate, spends the blow', () => {
    for (const blocker of ['crate', 'mutant'] as const) {
      const { w, quill, brute } = duel({ gap: 2.3 })
      untilWindup(w, brute)
      const x = brute.pos.x + 1.1
      const b = blocker === 'crate' ? spawnObject(w, 'crate', x, brute.pos.y)! : spawnNpc(w, 'mutant', x, brute.pos.y)
      if (b.ai) b.ai.dormant = true
      const hp = b.health!.hp
      watch(w, brute, quill, P.windup + 1)
      expect(b.health!.hp, blocker).toBeLessThan(hp)
      expect(brute.ai!.attack!.phase).toBe('recover')
      expect(quill.health!.hp, `Quill behind the ${blocker}`).toBe(PLAYER_HP)
    }
  })

  it('it is not wasted on a downed diver: it goes over her and finds the friend behind', () => {
    const { w, quill, brute } = duel({ gap: 1.1 })
    const friend = spawnPlayer(w, 1, 3.5, 20)
    friend.health!.iframes = 0
    untilWindup(w, brute)
    quill.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 }
    teleport(friend, brute.pos.x + 1.9, brute.pos.y)
    watch(w, brute, quill, P.windup + P.active)
    expect(friend.health!.hp).toBe(PLAYER_HP - BLOW)
  })

  it('two rolling divers and one standing: only the one standing is hit', () => {
    const { w, quill, brute } = duel({ gap: 1.2 })
    const others = [1, 2].map((slot) => spawnPlayer(w, slot, 3.5, 18 + slot))
    for (const o of others) o.health!.iframes = 0
    const s = untilWindup(w, brute)
    teleport(others[0], brute.pos.x + 1.5, brute.pos.y + 0.3)
    teleport(others[1], brute.pos.x + 1.8, brute.pos.y - 0.2)
    for (let i = 0; i < P.windup + P.active; i++) {
      const roll = w.tick === s + P.windup - 1
      runTicks(w, new Map([[0, { roll, moveX: 1 }], [1, { roll, moveY: 1 }], [2, {}]]), 1)
    }
    expect([quill.health!.hp, others[0].health!.hp, others[1].health!.hp]).toEqual([PLAYER_HP, PLAYER_HP, PLAYER_HP - BLOW])
  })

  it('i-frames from another hit hold it off for as long as they last, and no longer', () => {
    const { w, quill, brute } = duel()
    const s = untilWindup(w, brute)
    const rows = watch(w, brute, quill, P.windup + P.active, (t) => {
      if (t === s + P.windup) quill.health!.iframes = 3
    })
    expect(rows.find((r) => r.hp < PLAYER_HP)?.t).toBe(s + P.windup + 3)
  })
})

describe('the committed blow: saves and replays', () => {
  it('a save on ANY tick of the cycle resumes identically', () => {
    const { w, quill, brute } = duel()
    untilWindup(w, brute)
    teleport(quill, 3.5, 3.5) // a miss, so every phase runs its length
    const seen = new Set<string>()
    for (let i = 0; i < CYCLE + 4; i++) {
      seen.add(brute.ai!.attack?.phase ?? 'none')
      const copy = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))))
      const ref = deserializeWorld(serializeWorld(w))
      const input = new Map([[0, { moveY: i % 3 === 0 ? 1 : 0 }]])
      runTicks(copy, input, 70)
      runTicks(ref, input, 70)
      expectWorldEqual(copy, ref)
      runTicks(w, new Map([[0, {}]]), 1)
    }
    expect([...seen].sort()).toEqual(['active', 'none', 'recover', 'windup'])
  })

  it('a save taken mid wind-up plays out tick for tick as the run it was cut from', () => {
    const { w, brute, quill } = duel()
    const s = untilWindup(w, brute)
    watch(w, brute, quill, 9)
    const copy = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))))
    expect(copy.byId.get(brute.id)!.ai!.attack).toEqual({ phase: 'windup', since: s, until: s + P.windup })
    for (let i = 0; i < 100; i++) {
      runTicks(w, new Map([[0, {}]]), 1)
      runTicks(copy, new Map([[0, {}]]), 1)
      expectWorldEqual(copy, w)
    }
    expect(quill.health!.hp).toBeLessThan(PLAYER_HP)
  })

  it('the same seed and inputs give the same bytes', () => {
    const run = (): string => {
      const { w, quill, brute } = duel({ gap: 6, seed: 909 })
      watch(w, brute, quill, 400, (t) => ({ moveY: Math.sign((t % 40) - 20), roll: t % 77 === 0, attack: true, aimX: -1 }))
      return JSON.stringify(serializeWorld(w))
    }
    expect(run()).toBe(run())
  })
})

describe('the committed blow: everyone else, and odd rows', () => {
  const withPattern = <T>(arch: string, attack: AttackPattern | undefined, run: () => T): T => {
    const saved = NPCS[arch].attack
    if (attack) NPCS[arch].attack = attack
    else delete NPCS[arch].attack
    try {
      return run()
    } finally {
      if (saved) NPCS[arch].attack = saved
      else delete NPCS[arch].attack
    }
  }

  /** Run one scene with the brute's pattern and without it, and return the first
   * sim tick after which the two worlds differ (undefined = never in `n`). */
  const firstDivergence = (n: number, hostile: boolean, at: { x: number; y: number }): { tick?: number; committed?: number; moved: number } => {
    const build = (): World => {
      const w = worldFromRows(walledRoom(40, 40), { seed: 77, hostile })
      spawnPlayer(w, 0, at.x, at.y).health!.iframes = 0
      for (const [x, y] of [[8, 8], [30, 9], [20, 30]]) spawnNpc(w, 'brute', x, y)
      spawnNpc(w, 'civilian', 12, 20)
      return w
    }
    const now = build()
    const old = build()
    const home = now.entities.filter((e) => e.archetype === 'brute').map((e) => ({ e, x: e.pos.x, y: e.pos.y }))
    const input = (t: number): Map<number, Partial<InputCmd>> => new Map([[0, { moveX: Math.sign((t % 50) - 25), aimX: 1 }]])
    let committed: number | undefined
    let moved = 0
    for (let i = 0; i < n; i++) {
      const t = now.tick
      runTicks(now, input(t), 1)
      withPattern('brute', undefined, () => runTicks(old, input(t), 1))
      if (now.entities.some((e) => e.ai?.attack)) committed ??= t
      for (const h of home) moved = Math.max(moved, Math.hypot(h.e.pos.x - h.x, h.e.pos.y - h.y))
      if (JSON.stringify(serializeWorld(now)) !== JSON.stringify(serializeWorld(old))) return { tick: t, committed, moved }
    }
    return { committed, moved }
  }

  it('replays: brutes that only wander are byte-identical to the old ones, tick for tick, for 30 s', () => {
    const { tick, committed, moved } = firstDivergence(900, false, { x: 20, y: 20 })
    expect(moved, 'they really were on the move').toBeGreaterThan(1)
    expect(committed).toBeUndefined()
    expect(tick).toBeUndefined()
  })

  it('replays: a hunting one is identical too, through the whole chase, until the tick it commits', () => {
    const { tick, committed, moved } = firstDivergence(900, true, { x: 20, y: 20 })
    expect(moved, 'it closed on her').toBeGreaterThan(3)
    expect(committed).toBeGreaterThan(30)
    expect(tick).toBe(committed)
  })

  it('no other archetype ever carries the record, in a brawl of all of them', () => {
    const w = worldFromRows(walledRoom(30, 30), { seed: 5 })
    const quill = spawnPlayer(w, 0, 15.5, 15.5)
    quill.health = { hp: 100_000, max: 100_000, iframes: 0 }
    Object.keys(NPCS).forEach((a, i) => {
      const e = spawnNpc(w, a, 3.5 + (i % 6) * 4.5, 4.5 + Math.floor(i / 6) * 5)
      e.health = { hp: 5000, max: 5000, iframes: 0 }
    })
    const carriers = new Set<string>()
    const announced = new Set<number>()
    for (let i = 0; i < 400; i++) {
      runTicks(w, new Map([[0, {}]]), 1)
      for (const e of w.entities) if (e.ai?.attack) carriers.add(e.archetype)
      for (const ev of w.events) if (ev.type === 'windup') announced.add(ev.entityId)
    }
    expect([...carriers].sort()).toEqual(['boss', 'brute'])
    expect(announced.size).toBe(2)
  })

  it('with the row removed the brute is the old brute: in reach, it hits on the tick it can', () => {
    withPattern('brute', undefined, () => {
      const { w, quill, brute } = duel()
      const rows = watch(w, brute, quill, 60)
      expect(rows.some((r) => r.phase)).toBe(false)
      expect(rows.filter((r, i) => i > 0 && r.hp < rows[i - 1].hp).length).toBeGreaterThan(2)
      expect(quill.health!.max - rows.find((r) => r.hp < PLAYER_HP)!.hp).toBe(16)
    })
  })

  it('a second enemy is a data row: a mutant given one winds up its lance', () => {
    withPattern('mutant', { ...P, windup: 9 }, () => {
      const w = worldFromRows(walledRoom(16, 16), { seed: 2 })
      const quill = spawnPlayer(w, 0, 9.5, 8.5)
      quill.health!.iframes = 0
      const mutant = spawnNpc(w, 'mutant', 8.2, 8.5)
      const s = untilWindup(w, mutant)
      const rows = watch(w, mutant, quill, 20)
      expect(rows.find((r) => r.hp < PLAYER_HP)?.t).toBe(s + 9)
    })
  })

  it('a brute handed a gun fires it as it always would: the pattern is for blows', () => {
    const { w, quill, brute } = duel({ gap: 4 })
    arm(brute, 'rivetDriver')
    const rows = watch(w, brute, quill, 90)
    expect(rows.some((r) => r.phase)).toBe(false)
    expect(quill.health!.hp).toBeLessThan(PLAYER_HP)
  })

  it('degenerate rows hold: a one-tick live window, no wind-up at all, a rooted body', () => {
    for (const row of [{ ...P, active: 1 }, { ...P, windup: 0 }, { ...P, lunge: 0 }]) {
      withPattern('brute', row, () => {
        const { w, quill, brute } = duel({ gap: 1.4 })
        watch(w, brute, quill, 80)
        expect(quill.health!.hp).toBeLessThan(PLAYER_HP)
      })
    }
    const { w, quill, brute } = duel()
    untilWindup(w, brute)
    brute.speed = 0
    teleport(quill, 3.5, 3.5)
    watch(w, brute, quill, CYCLE)
    expect(Number.isFinite(brute.pos.x) && Number.isFinite(brute.pos.y)).toBe(true)
  })

  it('a body that stops being a brute mid-blow drops it and thinks again', () => {
    const { w, quill, brute } = duel()
    untilWindup(w, brute)
    brute.archetype = 'mutant'
    watch(w, brute, quill, 1)
    expect(brute.ai!.attack).toBeUndefined()
  })
})
