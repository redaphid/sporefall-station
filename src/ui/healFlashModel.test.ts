// When stolen blood shows on the hp bar, and how brightly (issue #11). The sim
// says what was gained (`lifesteal` events, lifestealEvent.test.ts); this pins
// what the bar does with it: bigger heal, bigger flash; a volley swells; nothing
// ever strobes.

import { describe, expect, it } from 'vitest'
import { createEventLog } from '../app/eventLog'
import { makeEntity, type Entity } from '../game/entity'
import { arm, runTicks, walledRoom, worldFromRows } from '../game/testkit'
import { spawnPlayer } from '../game/player'
import { addEntity } from '../game/world'
import { applyStatus } from '../game/systems/statusFx'
import { mulberry32 } from '../game/rng'
import { SIM_RATE, type InputCmd, type SimEvent } from '../game/types'
import { createHealFlash, type HealFlashLook } from './healFlashModel'

const ODILE = 7
const BRAM = 8
const MAX = 120

const diver = (over: { hp?: number; downed?: boolean; dead?: boolean } = {}): Entity => {
  const e = makeEntity('player', 'player', 1, 1)
  e.id = ODILE
  e.health = { hp: over.hp ?? 60, max: MAX, iframes: 0 }
  e.dead = over.dead
  e.playerCtl = {
    playerId: 0,
    ...(over.downed ? { downed: { bleedTicks: 900, reviveProgress: 0 } } : {}),
  } as Entity['playerCtl']
  return e
}

const drank = (amount: number, entityId = ODILE): SimEvent => ({ type: 'lifesteal', entityId, amount })

/** What `view.events` says in every test that has a log. A bar that read it, and
 * not the log, would drink all night. */
const DECOY: readonly SimEvent[] = [drank(50)]

/** The bar as main.ts drives it: ticks feed the log, frames read it. */
const rig = (self = diver()) => {
  const log = createEventLog()
  const flash = createHealFlash()
  let tick = 0
  let runEpoch = 0
  const look = (): HealFlashLook => flash.update({ self, tick, runEpoch, events: DECOY, eventLog: log.entries })
  return {
    self,
    log,
    look,
    tick: (...events: SimEvent[]): HealFlashLook => {
      log.afterTick(++tick, events)
      return look()
    },
    /** `n` sim ticks before the next frame is drawn (a slow phone). */
    ticksUndrawn: (...perTick: SimEvent[][]): void => perTick.forEach((evs) => log.afterTick(++tick, evs)),
    restart: (): void => {
      tick = 0
      runEpoch++
    },
    jump: (n: number): void => {
      tick += n
    },
  }
}

/** Every look for `n` ticks, heals placed by tick index (0 = the first). */
const play = (n: number, heals: Record<number, number>, r = rig()): HealFlashLook[] =>
  Array.from({ length: n }, (_, i) => r.tick(...(heals[i] ? [drank(heals[i])] : [])))

const peak = (looks: HealFlashLook[]): number => Math.max(...looks.map((l) => l.glow))

/** Ticks on which the glow starts to climb after having fallen (or from dark):
 * the start of each flash an eye would count. */
const flashStarts = (looks: HealFlashLook[]): number[] => {
  const starts: number[] = []
  let falling = true
  let prev = 0
  looks.forEach((l, i) => {
    if (l.glow > prev && falling) {
      starts.push(i)
      falling = false
    } else if (l.glow < prev) falling = true
    prev = l.glow
  })
  return starts
}

describe('one heal, one flash', () => {
  it('is dark until blood arrives, bright within a tenth of a second, dark again within 1.5 s', () => {
    const looks = play(60, { 5: 3 })
    expect(looks.slice(0, 5)).toEqual(Array(5).fill({ hp: 0, glow: 0 }))
    expect(looks[5].glow).toBeGreaterThan(0)
    expect(looks[8].glow).toBeCloseTo(peak(looks), 1)
    expect(looks.slice(50)).toEqual(Array(10).fill({ hp: 0, glow: 0 }))
  })

  it('the sliver reaches exactly the hp gained and never more', () => {
    for (const amount of [1, 3, 5, 16, 40]) {
      const looks = play(60, { 0: amount })
      expect(Math.max(...looks.map((l) => l.hp))).toBe(amount)
    }
  })

  it('armour, a plain hit and a frost crack are three plainly different flashes', () => {
    const [sulk, usual, crack] = [1, 3, 16].map((hp) => peak(play(60, { 0: hp })))
    expect(usual).toBeGreaterThan(sulk * 2)
    expect(crack).toBeGreaterThan(usual * 2)
    expect(crack).toBeLessThanOrEqual(1)
  })

  it('the glow grows with every hp healed, up to a whole bar', () => {
    const peaks = Array.from({ length: MAX }, (_, i) => peak(play(40, { 0: i + 1 }, rig(diver({ hp: MAX })))))
    for (let i = 1; i < peaks.length; i++) expect(peaks[i]).toBeGreaterThanOrEqual(peaks[i - 1])
    expect(peaks.every((p) => p > 0 && p <= 1)).toBe(true)
  })

  it('the same hp is a smaller flash on a bigger bar', () => {
    const tank = diver()
    tank.health!.max = 240
    expect(peak(play(40, { 0: 8 }, rig(tank)))).toBeLessThan(peak(play(40, { 0: 8 })))
  })
})

describe('many heals swell, never strobe', () => {
  it('a round through three bodies climbs step by step and falls once', () => {
    const looks = play(70, { 0: 3, 4: 3, 8: 3 })
    expect(flashStarts(looks)).toEqual([0])
    expect(looks[3].glow).toBeGreaterThan(looks[0].glow)
    expect(looks[7].glow).toBeGreaterThan(looks[3].glow)
    expect(looks[11].glow).toBeGreaterThan(looks[7].glow)
    expect(looks[11].hp).toBeCloseTo(9, 0)
  })

  it('a rivet driver on the trigger (one hit per 18 ticks) pulses once per hit', () => {
    const heals = Object.fromEntries([0, 18, 36, 54, 72].map((t) => [t, 3]))
    expect(flashStarts(play(120, heals))).toEqual([0, 18, 36, 54, 72])
  })

  it('a stream of 1 hp heals every 5 ticks for ten seconds never flashes 3 times in any second', () => {
    const heals = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [i * 5, 1]))
    const looks = play(340, heals)
    expectNoStrobe(looks)
    // and it stays a warm trickle: it does not add up to a boss-sized flash
    expect(peak(looks)).toBeLessThan(peak(play(40, { 0: 6 })))
  })

  const expectNoStrobe = (looks: HealFlashLook[]): void => {
    const starts = flashStarts(looks)
    for (let i = 2; i < starts.length; i++) expect(starts[i] - starts[i - 2]).toBeGreaterThanOrEqual(SIM_RATE)
  }

  it('no schedule of heals can make it flash 3 times in a second (300 random logs)', () => {
    const rng = mulberry32(0xb100d)
    for (let run = 0; run < 300; run++) {
      const density = rng.next()
      const heals: Record<number, number> = {}
      for (let t = 0; t < 300; t++) if (rng.next() < density) heals[t] = 1 + Math.floor(rng.next() * 30)
      expectNoStrobe(play(360, heals))
    }
  })

  it('nor can any steady cadence, from every tick to every second', () => {
    for (let gap = 1; gap <= 30; gap++)
      for (const hp of [1, 16]) {
        const heals = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i * gap, hp]))
        expectNoStrobe(play(12 * gap + 60, heals))
      }
  })

  it('a crack that lands as a small flash fades still shows its full size', () => {
    for (let at = 1; at < 40; at++) {
      const looks = play(at + 40, { 0: 1, [at]: 16 })
      expect(Math.max(...looks.map((l) => l.hp))).toBeGreaterThanOrEqual(16)
    }
  })
})

describe('it tells the truth about whose blood, and when', () => {
  it('a teammate`s heal leaves this bar dark', () => {
    const r = rig()
    expect([r.tick(drank(16, BRAM)), r.tick(), r.tick()]).toEqual(Array(3).fill({ hp: 0, glow: 0 }))
  })

  it('a medic, a hit, a death and a pickup are not lifesteal', () => {
    const r = rig()
    const others: SimEvent[] = [
      { type: 'heal', entityId: ODILE, byId: 3, amount: 20 },
      { type: 'hit', targetId: ODILE, amount: 20, x: 0, y: 0 },
      { type: 'death', entityId: ODILE, x: 0, y: 0 },
      { type: 'pickup', entityId: 3, byId: ODILE, itemId: 'grenade' },
    ]
    expect([r.tick(...others), r.tick()]).toEqual(Array(2).fill({ hp: 0, glow: 0 }))
  })

  it('hp rising with no event (regen, a revive, the next floor) leaves it dark', () => {
    const r = rig(diver({ hp: 10 }))
    for (let i = 0; i < 30; i++) {
      r.self.health!.hp += 3
      expect(r.tick()).toEqual({ hp: 0, glow: 0 })
    }
  })

  it.each([
    ['downed', { downed: true }],
    ['dead', { dead: true }],
  ])('goes out the moment the player is %s, and does not resume on getting up', (_, over) => {
    const r = rig()
    r.tick(drank(16))
    expect(r.tick().glow).toBeGreaterThan(0.5)
    const gone = diver({ hp: 0, ...over })
    r.self.health = gone.health
    r.self.dead = gone.dead
    r.self.playerCtl = gone.playerCtl
    expect(r.tick(drank(5))).toEqual({ hp: 0, glow: 0 })
    r.self.health!.hp = 40
    r.self.dead = undefined
    r.self.playerCtl!.downed = undefined
    expect(r.tick()).toEqual({ hp: 0, glow: 0 })
  })

  it('never paints more of the bar than the hp left on it', () => {
    const r = rig(diver({ hp: 30 }))
    r.tick(drank(16))
    r.tick()
    r.tick()
    r.self.health!.hp = 4
    expect(r.tick().hp).toBe(4)
    r.self.health!.hp = 0
    expect(r.tick().hp).toBe(0)
  })

  it('a new run starts dark, even mid-flash', () => {
    const r = rig()
    r.tick(drank(16))
    r.tick()
    r.restart()
    expect(r.tick()).toEqual({ hp: 0, glow: 0 })
  })

  it('a body with no health, or no body at all, is dark', () => {
    const flash = createHealFlash()
    const bare = diver()
    bare.health = undefined
    const log = [{ tick: 1, events: [drank(9)] }]
    expect(flash.update({ self: bare, tick: 1, runEpoch: 0, events: DECOY, eventLog: log })).toEqual({ hp: 0, glow: 0 })
    expect(flash.update({ self: undefined, tick: 2, runEpoch: 0, events: DECOY, eventLog: log })).toEqual({ hp: 0, glow: 0 })
  })

  it('with no log to read it stays dark, and does not count one heal every frame', () => {
    const flash = createHealFlash()
    for (let tick = 1; tick < 10; tick++)
      expect(flash.update({ self: diver(), tick, runEpoch: 0, events: [drank(3)] })).toEqual({ hp: 0, glow: 0 })
  })
})

describe('it reads every heal once, however frames fall', () => {
  it('a frame that ran four ticks still sees the heal in the second', () => {
    const r = rig()
    r.tick()
    r.ticksUndrawn([], [drank(16)], [], [])
    expect(r.look().hp).toBeGreaterThan(10)
  })

  it('drawing the same tick many times (120 Hz, or paused) changes nothing', () => {
    const once = rig()
    const often = rig()
    for (let t = 0; t < 40; t++) {
      const evs = t === 3 ? [drank(3)] : []
      const a = once.tick(...evs)
      const b = often.tick(...evs)
      for (let i = 0; i < 5; i++) expect(often.look()).toEqual(b)
      expect(b).toEqual(a)
    }
  })

  it('a client`s event that lands on a tick already drawn is not lost', () => {
    const self = diver()
    const log = createEventLog()
    const flash = createHealFlash()
    const frame = (tick: number, events: SimEvent[]): HealFlashLook => {
      log.frame(tick, events)
      return flash.update({ self, tick, runEpoch: 0, events: DECOY, eventLog: log.entries })
    }
    frame(10, [])
    frame(10, [drank(2)])
    frame(10, [drank(2)])
    const looks = Array.from({ length: 4 }, (_, i) => frame(11 + i, []))
    expect(Math.max(...looks.map((l) => l.hp))).toBe(4)
  })

  it('a phone that slept through the fight wakes to a dark bar', () => {
    const r = rig()
    r.tick(drank(16))
    r.tick()
    r.jump(100000)
    expect(r.look()).toEqual({ hp: 0, glow: 0 })
  })
})

describe('driven by the real sim', () => {
  const FIRE = new Map<number, Partial<InputCmd>>([[0, { attack: true, aimX: 1, aimY: 0 }]])

  /** Odile empties one second of rivets into a foe; the brightest flash. */
  const brawl = (prep: (foe: Entity, w: ReturnType<typeof worldFromRows>) => void): number => {
    const w = worldFromRows(walledRoom(20, 10), { seed: 5 })
    const p = spawnPlayer(w, 0, 4.5, 4.5)
    p.health = { hp: 40, max: MAX, iframes: 0 }
    arm(p, 'rivetDriver').mods = [{ id: 'lifesteal', stacks: 2 }]
    const foe = addEntity(w, makeEntity('npc', 'civilian', 7.5, 4.5))
    foe.health = { hp: 10000, max: 10000, iframes: 0 }
    prep(foe, w)
    const log = createEventLog()
    const flash = createHealFlash()
    let best = 0
    for (let t = 0; t < 15; t++) {
      runTicks(w, FIRE, 1)
      log.afterTick(w.tick, w.events)
      best = Math.max(best, flash.update({ self: p, tick: w.tick, runEpoch: 0, events: DECOY, eventLog: log.entries }).glow)
    }
    return best
  }

  it('a frost crack outshines a plain hit, which outshines armour', () => {
    const armour = brawl((foe) => (foe.resist = { physical: 0.35 }))
    const plain = brawl(() => {})
    const crack = brawl((foe, w) => applyStatus(w, foe, 'frozen', 60))
    expect(armour).toBeGreaterThan(0)
    expect(plain).toBeGreaterThan(armour * 2)
    expect(crack).toBeGreaterThan(plain * 2)
  })
})
