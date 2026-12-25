// The committed blow on screen (motion.ts windup/blow/recover, windupFx.ts,
// animTracker.observeBlow): the body rocks back, stamps and trembles over a lane
// marked on the floor, springs down it, then sags. The sim side is
// game/systems/attackPhases.test.ts.

import { describe, expect, it } from 'vitest'
import { NPCS } from '../game/data/npcs'
import { makeEntity, type AttackPhase, type Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { spawnNpc } from '../game/populate'
import { blowReach, inLane } from '../game/systems/attackPhases'
import { applyDamage } from '../game/systems/combat'
import { arm, runTicks, walledRoom, worldFromRows } from '../game/testkit'
import { addEntity, type World } from '../game/world'
import { charFootPx } from './anim'
import { trackAnim, type AnimMemory, type Blow } from './animTracker'
import { teleport } from './animTestkit'
import { TILE_PX } from './art'
import { composeMotion, MOTION, type MotionInput, type MotionPose } from './motion'
import { chevron, kickDust, LANE, laneRows, windupLane } from './windupFx'

const P = NPCS.brute.attack!
const FACINGS = Array.from({ length: 16 }, (_, k) => (k * Math.PI) / 8)

const duel = (gap = 1.6): { w: World; quill: Entity; brute: Entity } => {
  const w = worldFromRows(walledRoom(24, 24), { seed: 11 })
  const quill = spawnPlayer(w, 0, 3.5, 3.5)
  quill.health!.iframes = 0
  const brute = spawnNpc(w, 'brute', 12, 12)
  teleport(quill, 12 + gap, 12)
  return { w, quill, brute }
}

/** The state shown on every rendered tick, run-length encoded. */
const states = (w: World, e: Entity, n: number, opts: { stride?: number; before?: (i: number) => void; mirror?: boolean } = {}): string => {
  const mem: AnimMemory = {}
  const seen: string[] = []
  let shownPhase: AttackPhase | undefined
  for (let i = 0; i < n; i++) {
    opts.before?.(i)
    runTicks(w, new Map([[0, {}]]), 1)
    if ((i + 1) % (opts.stride ?? 1) !== 0) continue
    let view = e
    if (opts.mirror) {
      // What a co-op client holds: no AI, no combat, the phase since first seen.
      view = { ...e, ai: undefined, combat: undefined }
      const a = e.ai?.attack
      if (a?.phase !== shownPhase) mirrored = a && { phase: a.phase, since: w.tick, until: w.tick + P[a.phase] }
      shownPhase = a?.phase
      view.attackShown = mirrored
    }
    seen.push(trackAnim(mem, view, w.tick, {}).state)
  }
  const out: string[] = []
  for (let i = 0; i < seen.length; ) {
    let j = i
    while (j < seen.length && seen[j] === seen[i]) j++
    out.push(`${seen[i]}:${j - i}`)
    i = j
  }
  return out.join(' ')
}
let mirrored: Entity['attackShown']

describe('committed blow: which state the body shows', () => {
  it('a point-blank hit: wind-up, the whole lunge, then the sag until it has recovered', () => {
    const { w, quill, brute } = duel()
    const s = states(w, brute, P.windup + P.recover, { before: () => (quill.health!.hp = 120) })
    expect(s).toBe(`windup:${P.windup} attack:6 recover:${P.recover - 6}`)
  })

  it('a miss: the lunge covers the live window, the sag its full length', () => {
    const { w, quill, brute } = duel()
    const s = states(w, brute, P.windup + P.active + P.recover, { before: (i) => i === 3 && teleport(quill, 3.5, 3.5) })
    expect(s).toBe(`windup:${P.windup} attack:${P.active} recover:${P.recover}`)
  })

  it('steady fire never hides the tell, nor stands a spent body back up', () => {
    const { w, quill, brute } = duel()
    const s = states(w, brute, P.windup + P.recover, {
      before: (i) => {
        quill.health!.hp = 120
        if (i > 0 && i % 5 === 0) applyDamage(w, brute, 3, quill.pos.x, quill.pos.y, 0, quill.id)
      },
    })
    expect(s).toBe(`windup:${P.windup} attack:6 recover:${P.recover - 6}`)
  })

  it('a wind-up that is BROKEN staggers: no swing is ever shown', () => {
    const { w, quill, brute } = duel()
    const s = states(w, brute, 30, { before: (i) => i === 9 && applyDamage(w, brute, 100, quill.pos.x, quill.pos.y, 0, quill.id) })
    expect(s).toMatch(/^windup:9 recover:/)
    expect(s).not.toContain('attack')
  })

  it('a stun drops the pose at once', () => {
    const { w, brute } = duel()
    const s = states(w, brute, 20, { before: (i) => i === 9 && (brute.status!.stun = 60) })
    expect(s).toBe('windup:9 idle:11')
  })

  it('a slow frame running three ticks at once shows the same story', () => {
    const { w, quill, brute } = duel()
    const s = states(w, brute, 48, { stride: 3, before: () => (quill.health!.hp = 120) })
    expect(s).toMatch(/^windup:7 attack:[12] recover:\d+$/)
  })

  it('a co-op client, with only the phase to go on, shows it too', () => {
    const { w, quill, brute } = duel()
    const s = states(w, brute, 48, { stride: 3, mirror: true, before: () => (quill.health!.hp = 120) })
    expect(s).toMatch(/^windup:7 attack:2 recover:\d+$/)
  })

  it('first seen mid-blow or already spent, it picks up from there', () => {
    const e = makeEntity('npc', 'brute', 5, 5)
    e.attackShown = { phase: 'active', since: 100, until: 106 }
    expect(trackAnim({}, e, 101, {})).toEqual({ state: 'attack', start: 100 })
    e.attackShown = { phase: 'recover', since: 100, until: 126 }
    expect(trackAnim({}, e, 101, {})).toEqual({ state: 'recover', start: 100 })
  })

  it('a phase a late snapshot leaves standing holds its pose past its due end', () => {
    const e = makeEntity('npc', 'brute', 5, 5)
    e.attackShown = { phase: 'windup', since: 100, until: 122 }
    expect(trackAnim({}, e, 130, {}).state).toBe('windup')
  })

  it('a live blow a late snapshot stretches holds the end of its lunge, and never walks', () => {
    const e = makeEntity('npc', 'brute', 5, 5)
    const mem: AnimMemory = {}
    e.attackShown = { phase: 'windup', since: 100, until: 122 }
    trackAnim(mem, e, 121, {})
    e.attackShown = { phase: 'active', since: 122, until: 128 }
    for (let t = 122; t < 134; t++) {
      e.pos.x += 0.2
      expect(trackAnim(mem, e, t, {}).state, `tick ${t}`).toBe('attack')
      e.prevPos.x = e.pos.x
    }
  })

  it('a body with no pattern still swings off its cooldown', () => {
    const w = worldFromRows(walledRoom(16, 16), { seed: 2 })
    const quill = spawnPlayer(w, 0, 9.4, 8.5)
    quill.health = { hp: 5000, max: 5000, iframes: 0 }
    const mutant = spawnNpc(w, 'mutant', 8.2, 8.5)
    arm(mutant, 'pressureLance')
    const s = states(w, mutant, 60)
    expect(s).toContain('attack:6')
    expect(s).not.toMatch(/windup|recover/)
  })
})

describe('committed blow: the pose', () => {
  const base: MotionInput = { state: 'windup', start: 100, end: 100 + P.windup, tick: 100, t: 100, id: 3, facing: 0, vx: 0, moving: false, blow: true }
  const at = (state: MotionInput['state'], s: number, facing: number, end: number): MotionPose =>
    composeMotion({ ...base, state, facing, end: 100 + end, tick: 100 + Math.floor(s), t: 100 + s })
  /** Px along the facing. */
  const along = (p: MotionPose, f: number): number => p.dx * Math.cos(f) + p.dy * Math.sin(f)

  it('in every facing: back and low in the wind-up, out past the feet in the blow, low again once spent', () => {
    for (const f of FACINGS) {
      const tell = at('windup', 14, f, P.windup)
      expect(along(tell, f), `back ${f}`).toBeLessThan(-3)
      expect(tell.sy, `crouched ${f}`).toBeLessThan(0.95)
      const blow = at('attack', 2, f, 6)
      expect(along(blow, f), `out ${f}`).toBeGreaterThan(6)
      const spent = at('recover', 12, f, P.recover)
      expect(spent.sy, `sagged ${f}`).toBeLessThan(0.93)
      expect(along(spent, f)).toBeGreaterThan(2)
    }
  })

  it('the nose goes down on the side it faces, wind-up and sag', () => {
    for (const [f, sign] of [[0, 1], [Math.PI, -1]] as const) {
      expect(at('windup', 14, f, P.windup).rot * sign).toBeGreaterThan(0.1)
      expect(at('recover', 12, f, P.recover).rot * sign).toBeGreaterThan(0.15)
    }
  })

  it('the tremble grows', () => {
    const shake = (from: number, to: number): number => {
      let sum = 0
      let n = 0
      for (let s = from; s < to; s += 0.25, n++) sum += Math.abs(at('windup', s, Math.PI / 2, P.windup).dx)
      return sum / n
    }
    expect(shake(17, 22)).toBeGreaterThan(shake(6, 11) * 1.4)
  })

  it('joins up: no jump from the coil into the spring, nor from the spring into the sag, nor at the end', () => {
    for (const f of FACINGS) {
      const coil = at('windup', P.windup, f, P.windup)
      const spring = at('attack', 0, f, 6)
      expect(Math.abs(along(coil, f) - along(spring, f)), `coil ${f}`).toBeLessThan(2)
      const landed = at('attack', 6, f, 6)
      const sag = at('recover', 6, f, P.recover)
      expect(Math.abs(along(landed, f) - along(sag, f)), `sag ${f}`).toBeLessThan(0.5)
      expect(Math.abs(landed.rot - sag.rot)).toBeLessThan(0.02)
      const up = at('recover', P.recover, f, P.recover)
      expect(up).toEqual({ dx: expect.closeTo(0, 6), dy: expect.closeTo(0, 6), rot: expect.closeTo(0, 6), sx: 1, sy: 1, alpha: 1 })
    }
  })

  it('a spent body rocks under each hit', () => {
    const still = at('recover', 12, Math.PI / 2, P.recover)
    const hit = composeMotion({ ...base, state: 'recover', facing: Math.PI / 2, end: 100 + P.recover, tick: 112, t: 112.3, hitAt: 111 })
    expect(Math.abs(hit.dx - still.dx)).toBeGreaterThan(0.5)
  })

  it('degenerate windows stay finite', () => {
    for (const state of ['windup', 'attack', 'recover'] as const) {
      for (const end of [undefined, 100, 99]) {
        for (const t of [99, 100, 100.5, 500]) {
          for (const v of Object.values(composeMotion({ ...base, state, end, tick: Math.floor(t), t }))) expect(Number.isFinite(v)).toBe(true)
        }
      }
    }
  })

  it('an ordinary swing keeps the light lunge it had', () => {
    const p = composeMotion({ ...base, state: 'attack', blow: undefined, tick: 103, t: 103 })
    expect(p).toEqual({ dx: expect.closeTo(MOTION.attackLunge.px, 9), dy: 0, rot: 0, sx: 1, sy: 1, alpha: 1 })
  })
})

describe('committed blow: the lane on the floor', () => {
  const open = (): boolean => false
  const spot = { since: 100, until: 100 + P.windup, x: 12, y: 12 }

  it('is the lane the sim strikes: a diver whose feet are clear of it is safe, one standing in it is not', () => {
    for (const f of [0, 0.9, Math.PI / 2, 2.6, Math.PI, 4, 5.5]) {
      for (const along of [0.9, 1.8, 2.8, 3.25, 3.4, 4]) {
        for (const off of [0, 0.5, 0.9, 1, 1.4]) {
          const { w, quill, brute } = duel()
          for (let i = 0; i < 60 && brute.ai!.attack?.phase !== 'windup'; i++) runTicks(w, new Map([[0, {}]]), 1)
          brute.facing = f
          const reach = blowReach(brute, P)
          teleport(quill, 12 + Math.cos(f) * along - Math.sin(f) * off, 12 + Math.sin(f) * along + Math.cos(f) * off)
          const touches = inLane(brute, quill, P) && along <= reach + quill.radius
          const hp = quill.health!.hp
          for (let i = 0; i < P.windup + P.active; i++) runTicks(w, new Map([[0, {}]]), 1)
          const hit = quill.health!.hp < hp
          if (hit) expect(touches, `hit off the mark: f ${f} along ${along} off ${off}`).toBe(true)
          // Square in the marked lane: hit. (Past its corners the arc is rounder.)
          if (off <= P.lane && along <= reach - 0.3) expect(hit, `stood in the mark: f ${f} along ${along} off ${off}`).toBe(true)
        }
      }
    }
  })

  it('lights from the body outward, all lit and hot for the last ticks', () => {
    const lit = Array.from({ length: P.windup }, (_, i) => windupLane(spot, 0, 3, P.lane, 100 + i, open))
    expect(lit.map((l) => l.lit)).toEqual([...lit.map((l) => l.lit)].sort((a, b) => a - b))
    expect(lit[0].lit).toBe(0)
    expect(lit[0].tips.length).toBeGreaterThan(3)
    for (const l of lit.slice(P.windup - LANE.hotTicks)) expect([l.hot, l.lit]).toEqual([true, l.tips.length])
    expect(lit.filter((l) => l.hot)).toHaveLength(LANE.hotTicks)
  })

  it('stops at the first tile that would stop the blow, and never runs past its reach', () => {
    const wall = (tx: number): boolean => tx >= 14
    expect(windupLane(spot, 0, 3, P.lane, 110, wall).to).toBeLessThanOrEqual(2 * TILE_PX + 2)
    expect(windupLane(spot, 0, 3, P.lane, 110, open).to).toBe(3 * TILE_PX)
    // The last mark is the far end, whatever the reach: nothing lands past it.
    for (const reach of [0.8, 1.1, 1.9, 2.67, 3, 4.3]) {
      const l = windupLane(spot, 0, reach, P.lane, 110, open)
      expect(l.tips.at(-1), `reach ${reach}`).toBeCloseTo(l.to, 9)
      expect(l.tips[0]).toBe(LANE.first)
    }
    const boxed = windupLane(spot, 0, 3, P.lane, 110, () => true)
    expect([boxed.to, boxed.tips]).toEqual([0, []])
  })

  it('every mark lies inside the strip, on whole pixels, at any angle', () => {
    for (const f of FACINGS) {
      const l = windupLane(spot, f, 3, P.lane, 115, open)
      const fx = Math.cos(f)
      const fy = Math.sin(f)
      for (const r of l.tips.flatMap((tip) => chevron(l, tip))) {
        expect([r.y, r.x0, r.x1].every(Number.isInteger)).toBe(true)
        for (const x of [r.x0, r.x1]) {
          const dx = x - 12 * TILE_PX
          const dy = r.y + 0.5 - charFootPx(12, TILE_PX)
          expect(dx * fx + dy * fy).toBeLessThanOrEqual(l.to + 1.5)
          expect(Math.abs(dx * fy - dy * fx)).toBeLessThanOrEqual(l.half + 1.5)
        }
      }
    }
  })

  it('a flat or empty shape draws nothing rather than a stray line', () => {
    const l = windupLane(spot, 0, 3, P.lane, 115, open)
    expect(laneRows(l, [[5, 3], [9, 3], [9, 3], [5, 3]])).toEqual([])
  })
})

describe('committed blow: the dust', () => {
  const blow = (over: Partial<Blow> = {}): Blow => ({ phase: 'windup', since: 100, until: 122, x: 12, y: 12, dirX: 1, dirY: 0, ...over })

  it('every stamp throws it back, away from where the blow is going', () => {
    for (const f of FACINGS) {
      const b = blow({ dirX: Math.cos(f), dirY: Math.sin(f) })
      for (const at of MOTION.windup.paws) {
        const puffs = kickDust(b, 5, 100 + at + 2)
        expect(puffs.length).toBeGreaterThan(0)
        for (const p of puffs) expect((p.x - 12 * TILE_PX) * b.dirX + (p.y - charFootPx(12, TILE_PX)) * b.dirY).toBeLessThan(0)
      }
    }
  })

  it('a broken wind-up throws no more; one that springs leaves the biggest cloud', () => {
    const at = MOTION.windup.paws[2] + 100 + 2
    expect(kickDust(blow(), 5, at).length).toBeGreaterThan(0)
    expect(kickDust(blow({ phase: 'recover', brokenAt: 101 }), 5, at)).toEqual([])
    const launch = kickDust(blow({ phase: 'recover', launchedAt: 122 }), 5, 134)
    expect(launch.length).toBeGreaterThan(kickDust(blow(), 5, 100 + MOTION.windup.paws[0] + 2).length)
  })

  it('settles, and is the same on every replay', () => {
    const b = blow({ phase: 'over', launchedAt: 122 })
    expect(kickDust(b, 5, 160)).toEqual([])
    expect(kickDust(b, 5, 125)).toEqual(kickDust(b, 5, 125))
    expect(kickDust(b, 5, 125)).not.toEqual(kickDust(b, 6, 125))
  })
})

describe('committed blow: doors', () => {
  it('a door entity is what `blocked` must see: the sim agrees', () => {
    const w = worldFromRows(['######', '#....#', '#.@..#', '##.###', '#....#', '#....#', '######'], { seed: 3 })
    const door = addEntity(w, makeEntity('door', 'door', 2.5, 3.5, 0.5))
    door.door = { open: false, locked: false, lockLevel: 0 }
    const shut = (tx: number, ty: number): boolean => !door.door!.open && tx === 2 && ty === 3
    const at = { since: 0, until: 22, x: 2.5, y: 2.5 }
    expect(windupLane(at, Math.PI / 2, 3, P.lane, 10, shut).to / TILE_PX).toBeCloseTo(0.5, 1)
    door.door.open = true
    expect(windupLane(at, Math.PI / 2, 3, P.lane, 10, shut).to / TILE_PX).toBe(3)
  })
})
