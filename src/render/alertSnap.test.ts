// THE DOUBLE TAKE. One night on the station, seen from the other side: the
// watch is dull, somebody drops a wrench, and everyone in the room looks up.
//
// The bodies run the real sim and are drawn by the real EntityViews
// (animTestkit.ts). Most tests render the same scene with the double take ON
// and OFF: OFF is the game as it was, so whatever differs is the double take.

import type { Sprite } from 'pixi.js'
import { describe, expect, it } from 'vitest'
import { createEventLog, type TickEvents } from '../app/eventLog'
import { NetClientSession } from '../app/netClient'
import { NetHostSession } from '../app/netHost'
import { NPCS } from '../game/data/npcs'
import type { Entity } from '../game/entity'
import { isSolidTile } from '../game/levelgen/level'
import { assignPatrol, spawnNpc } from '../game/populate'
import { spawnPlayer } from '../game/player'
import { deserializeWorld, serializeWorld } from '../game/serialize'
import { applyDamage } from '../game/systems/combat'
import { groupSpeedMult } from '../game/systems/groupFx'
import { membersOf, spawnPack } from '../game/systems/groups'
import { ENRAGE_SPEED_MULT } from '../game/systems/mireclaw'
import { movementSystem } from '../game/systems/movement'
import { applyStatus } from '../game/systems/statusFx'
import { arm, expectWorldEqual, runTicks, walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, SIM_DT, type InputCmd, type SimEvent } from '../game/types'
import type { World } from '../game/world'
import type { Transport, TransportEvent } from '../net/types'
import { createShouts, noticesIn, SHOUT, shoutPop, SNAP, snapHolds, snapLag, snapStretch, type Startled } from './alertSnap'
import { charFootPx } from './anim'
import { ANIM_PRIORITY } from './animState'
import { fakeArt, KINDS, shown, tank, teleport, trace, type Frame, type Scene, type TraceOpts } from './animTestkit'
import { trackAnim, type AnimMemory } from './animTracker'
import { CHAR_PX, TILE_PX } from './art'
import { createMinds } from './minds'
import { EntityViews } from './sprites'
import { VerbMarkerLayer } from './verbMarkerLayer'

const NOISE = 10
/** The tick the sleepers notice: the shot rings on tick 11 and is heard on 12. */
const WOKEN = NOISE + 2
const START = { attack: true, aimX: 0, aimY: 1 }

type Watch = Scene & { crew: Entity[] }

/** A room where everyone sleeps until, on tick NOISE, a player fires one shot
 * at the floor. `kinds` stand 5 tiles to the west in a column, facing away. */
const nightWatch = (kinds: readonly string[] = ['mutant'], edit: (w: World, crew: Entity[]) => void = () => {}): Watch => {
  const w = worldFromRows(walledRoom(40, 24), { seed: 7 })
  const p = tank(w, 24.5, 12.5)
  arm(p, 'rivetDriver')
  const crew = kinds.map((k, i) => {
    const e = spawnNpc(w, k, 19.5, 12.5 + (i - (kinds.length - 1) / 2) * 0.9)
    e.facing = Math.PI
    e.ai!.dormant = true
    e.ai!.wakeOn = ['noise']
    return e
  })
  edit(w, crew)
  return { w, crew, focus: crew, n: 60, before: () => {}, inputsAt: (i) => new Map([[0, i === NOISE ? START : {}]]) }
}

/** A guard walking its beat straight towards a player it cannot see yet. */
const beat = (): Scene => {
  const w = worldFromRows(walledRoom(40, 12), { seed: 7 })
  tank(w, 30.5, 6.5)
  const g = spawnNpc(w, 'mutant', 8.5, 6.5)
  g.ai!.sightRange = 12
  assignPatrol(g, [
    { x: 28.5, y: 6.5 },
    { x: 8.5, y: 6.5 },
  ])
  return { w, focus: [g], n: 260, before: () => {} }
}

const ON: TraceOpts = { alert: true }
const OFF: TraceOpts = { alert: false }

interface Watched {
  frames: Frame[]
  /** Tick → the bodies the views called startled. */
  startled: Map<number, Startled[]>
  /** Tick the first focus body noticed, by the views. */
  at: number
}
const watch = (scene: Scene, opts: TraceOpts = ON, art = fakeArt()): Watched => {
  const startled = new Map<number, Startled[]>()
  const id = scene.focus[0].id
  const frames = trace(scene, art, { ...opts, inspect: (v, t) => void startled.set(t, v.startled()) })[id]
  const first = [...startled.values()].flat().find((s) => s.id === id)
  return { frames, startled, at: first?.at ?? NaN }
}
const frameAt = (fs: Frame[], tick: number): Frame => fs.find((f) => f.tick === tick)!

describe('the shape of it', () => {
  const s = { at: 100 }

  it('nothing on the tick it notices, up first, then down, then itself again', () => {
    const at = (e: number): number => snapStretch(s, 100 + e)
    expect(at(0)).toBe(0)
    expect(at(3)).toBeGreaterThan(0.1)
    expect(at(7)).toBeLessThan(-0.1)
    expect(at(SNAP.ticks)).toBe(0)
    expect(at(SNAP.ticks + 500)).toBe(0)
    for (let e = 0; e < SNAP.ticks; e += 0.1) expect(Math.abs(at(e + 0.1) - at(e)), `no jump at ${e}`).toBeLessThan(0.03)
  })

  it('a cut lets go within SNAP.cutTicks, whatever it was doing', () => {
    for (let cut = 100; cut < 100 + SNAP.ticks; cut++) {
      const s = { at: 100, cutAt: cut, held: { x: 1, y: 1 } }
      expect(snapStretch(s, cut + SNAP.cutTicks)).toBeCloseTo(0, 12)
      expect(snapLag(s, 1.4, 1, cut + SNAP.cutTicks)).toEqual({ x: 0, y: 0 })
      expect(snapHolds(s, cut)).toBe(false)
    }
  })

  it('ADVERSARIAL: before the notice, and no notice at all', () => {
    expect(snapStretch(s, -5)).toBe(0)
    expect(snapLag(undefined, 1, 1, 100)).toEqual({ x: 0, y: 0 })
    expect(snapHolds(undefined, 100)).toBe(false)
  })
})

describe('caught standing: freeze, stretch, crouch, spring', () => {
  it('holds where it stood while the sim walks it off, then catches up and never overshoots', () => {
    const on = watch(nightWatch())
    const off = watch(nightWatch(), OFF)
    expect(on.at).toBe(WOKEN)
    const home = frameAt(off.frames, on.at - 1).x
    expect(frameAt(off.frames, on.at + 3).x).toBeGreaterThan(home + TILE_PX * 0.2) // the sim did not wait
    for (let e = 0; e < SNAP.hold; e++) expect(frameAt(on.frames, on.at + e).x).toBeCloseTo(home, 6)
    let was = home
    for (const f of on.frames.filter((f) => f.tick >= on.at && f.tick < on.at + 30)) {
      expect(f.x).toBeGreaterThanOrEqual(was - 1e-9)
      expect(f.x).toBeLessThanOrEqual(frameAt(off.frames, f.tick).x + 1e-9)
      was = f.x
    }
    const back = on.at + SNAP.hold + SNAP.release
    expect(frameAt(on.frames, back).x).toBeCloseTo(frameAt(off.frames, back).x, 6)
  })

  it('shows its idle frame while frozen and its legs the moment it goes', () => {
    const { frames, at } = watch(nightWatch())
    for (let e = 0; e < SNAP.hold; e++) expect(shown(frameAt(frames, at + e))).toBe('idle')
    expect(shown(frameAt(frames, at + SNAP.hold))).toMatch(/^walk/)
  })

  it('taller, then lower, than the body it would have been; narrower, then wider', () => {
    const on = watch(nightWatch())
    const off = watch(nightWatch(), OFF)
    const ratio = (tick: number, k: 'sx' | 'sy'): number => Math.abs(frameAt(on.frames, tick)[k] / frameAt(off.frames, tick)[k])
    // Compared on the walk, where both draw the same gait.
    expect(ratio(on.at + 4, 'sy')).toBeGreaterThan(1.08)
    expect(ratio(on.at + 4, 'sx')).toBeLessThan(0.97)
    expect(ratio(on.at + 8, 'sy')).toBeLessThan(0.9)
    expect(ratio(on.at + 8, 'sx')).toBeGreaterThan(1.05)
  })

  it('outside the window ON is OFF, to the pixel', () => {
    const on = watch(nightWatch())
    const off = watch(nightWatch(), OFF)
    const outside = (fs: Frame[]): Frame[] => fs.filter((f) => f.tick < on.at || f.tick >= on.at + SNAP.ticks)
    expect(outside(on.frames)).toEqual(outside(off.frames))
    expect(on.frames).not.toEqual(off.frames)
  })

  it('cuts the scratch it was in the middle of, and does not go back to it', () => {
    const art = (): ReturnType<typeof fakeArt> => fakeArt({ mutant: { fidget: 8 } })
    // Awake and bored, rooted to the spot, seeing nobody.
    const bored = (): Watch => {
      const s = nightWatch()
      const [m] = s.crew
      m.ai!.dormant = false
      m.ai!.sightRange = 0
      m.speed = 0
      return { ...s, n: 460, inputsAt: () => new Map() }
    }
    const scratch = watch(bored(), OFF, art()).frames.find((f) => shown(f) === 'fidget.3')!.tick
    const s = bored()
    const views = new EntityViews(art(), { alert: true })
    const log = createEventLog()
    const seen: string[] = []
    while (s.w.tick < scratch + 40) {
      runTicks(s.w, new Map(), 1)
      log.afterTick(s.w.tick, s.w.tick === scratch ? [{ type: 'woke', entityId: s.crew[0].id, by: 'noise' }] : [])
      views.update(s.w.entities, 0.5, s.w.tick, s.w.floor, log.entries)
      if (s.w.tick >= scratch - 1) seen.push(spriteOf(views, s.crew[0].id)!.texture.label!.split('.').slice(2).join('.'))
    }
    expect(seen[0]).toMatch(/^fidget/)
    expect(new Set(seen.slice(1))).toEqual(new Set(['idle']))
  })

  it('plays a drawn alert clip when the pack has one, without the stand-in stretch', () => {
    const scene = nightWatch(['mutant'], (_w, [m]) => void (m.speed = 0))
    const { frames, at } = watch(scene, ON, fakeArt({ mutant: { alert: 7 } }))
    const clip = frames.filter((f) => f.tick >= at && f.tick < at + SNAP.ticks)
    expect(clip.map(shown)).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6].map((n) => `alert.${n}`))
    for (const f of clip) expect(f.sy).toBe(clip[0].sy)
  })
})

describe('the spring out of the freeze', () => {
  /** The tick the noise comes. */
  const HEARD = 20
  const everybody = fakeArt(Object.fromEntries(Object.keys(NPCS).map((k) => [k, {}])))

  interface Dash {
    w: World
    m: Entity
    /** Tiles it covers in one tick at a dead run. */
    run: number
  }
  /** One creature standing by itself, who will bolt along `heading`. `wild`:
   * rallied, raging and enraged all at once, which is faster than any of them
   * ever goes. */
  const standing = (kind: string, wild = false, rows = walledRoom(40, 20), x = 12.5, y = 10.5): Dash => {
    const w = worldFromRows(rows, { seed: 7 })
    const m = spawnNpc(w, kind, x, y)
    if (wild) {
      m.ai!.rallyUntil = m.ai!.rageUntil = Infinity
      if (kind === 'boss') m.speed *= ENRAGE_SPEED_MULT
    }
    return { w, m, run: m.speed * groupSpeedMult(m, 0) * SIM_DT }
  }

  interface Shot {
    /** View time: tick + alpha. */
    t: number
    x: number
    y: number
  }
  interface Reel {
    alert?: boolean
    /** Ticks per frame, and which tick of the first frame the reel starts on. */
    stride?: number
    phase?: number
    /** Frames per tick, when a tick has several. */
    alphas?: readonly number[]
    until?: number
    /** The way it runs, from the tick it hears. */
    heading?: (tick: number, m: Entity) => { x: number; y: number }
    /** Done to it before the tick runs / after it has run. */
    before?: (tick: number, m: Entity) => void
    after?: (tick: number, m: Entity) => void
  }
  /** Runs the real movement system under the dash and films it. */
  const film = ({ w, m }: Dash, r: Reel = {}): Shot[] => {
    const { stride = 1, phase = 0, alphas = [0.5], until = HEARD + 24, heading = () => ({ x: 1, y: 0 }) } = r
    const views = new EntityViews(everybody, { alert: r.alert ?? true })
    const log: TickEvents[] = [{ tick: HEARD, events: [{ type: 'woke', entityId: m.id, by: 'noise' }] }]
    const out: Shot[] = []
    for (let t = 1; t <= until; t++) {
      w.tick = t
      m.prevPos = { ...m.pos }
      m.intent = t < HEARD ? { x: 0, y: 0 } : heading(t, m)
      r.before?.(t, m)
      movementSystem(w, new Map())
      r.after?.(t, m)
      if ((t + phase) % stride !== 0) continue
      for (const a of alphas) {
        views.update(w.entities, a, t, 1, log.filter((l) => l.tick <= t))
        const s = spriteOf(views, m.id)!
        // A sprite stands half a tile below the point the sim moves.
        out.push({ t: t + a, x: s.position.x / TILE_PX, y: s.position.y / TILE_PX - 0.5 })
      }
    }
    return out
  }

  /** The longest and shortest step of the reel, in lengths of its own run. */
  const strides = (shots: Shot[], run: number): { most: number; least: number } => {
    const steps = shots.slice(1).map((s, i) => (s.x - shots[i].x) / ((s.t - shots[i].t) * (run || 1)))
    return { most: Math.max(...steps), least: Math.min(...steps) }
  }
  const DISPLAYS: [string, Reel][] = [
    ['60 fps', { alphas: [0, 0.5] }],
    ...[2, 3, 7].flatMap((stride) =>
      Array.from({ length: stride }, (_, phase): [string, Reel] => [`${stride} ticks a frame, from the ${phase + 1}.`, { stride, phase }]),
    ),
  ]

  for (const [pace, wild] of [
    ['at its own pace', false],
    ['rallied, raging and enraged', true],
  ] as const) {
    it(`nobody in the bestiary jumps ahead or slips back, ${pace}, on any display`, () => {
      for (const kind of Object.keys(NPCS)) {
        for (const [display, reel] of DISPLAYS) {
          const d = standing(kind, wild)
          const { most, least } = strides(film(d, reel), d.run)
          expect(most, `${kind}, ${display}`).toBeLessThan(1.6)
          expect(least, `${kind}, ${display}`).toBeGreaterThan(-1e-6)
        }
      }
    })
  }

  it('something better to do, on any tick of it, hurries it along without a jump', () => {
    for (const kind of Object.keys(NPCS)) {
      for (let cut = HEARD; cut < HEARD + SNAP.ticks; cut++) {
        const before = (t: number, m: Entity): void => void (t === cut && (m.status!.hitFlashUntil = t + 3))
        const reel = { alphas: [0, 0.5], before }
        const d = standing(kind)
        // A blow rocks the body as well. That is the flinch, there without us:
        // take it off, and put the run back.
        const flinch = film(standing(kind), { ...reel, alert: false })
        const on = film(d, reel).map((s, i) => ({ ...s, x: s.x - flinch[i].x + Math.max(0, s.t - HEARD) * d.run }))
        const { most, least } = strides(on, d.run)
        // Two ticks to cover what a run has nine for.
        expect(most, `${kind}, hurt ${cut - HEARD} ticks in`).toBeLessThan(3)
        expect(least, `${kind}, hurt ${cut - HEARD} ticks in`).toBeGreaterThan(-1e-6)
      }
    }
  })

  /** Every frame from tick `from` on shows it exactly where the game without a
   * double take does. */
  const isWhereItIs = (dash: () => Dash, reel: Reel, from: number, why: string): void => {
    const off = film(dash(), { ...reel, alert: false })
    film(dash(), reel).forEach((s, i) => {
      if (s.t < from) return
      expect(Math.hypot(s.x - off[i].x, s.y - off[i].y), `${why}, seen at ${s.t}`).toBeLessThan(1e-6)
    })
  }

  it('gone up the stairs: it is at the top on the very next frame, and stays there', () => {
    // [ticks a frame, tiles]: the least hop told from a run at that frame rate,
    // back or forth, and a whole storey's worth.
    for (const [stride, least] of [
      [1, 1],
      [2, 1.5],
      [3, 2],
      [7, 3],
    ]) {
      for (const hop of [least, -least, 20]) {
        for (let phase = 0; phase < stride; phase++) {
          for (let when = HEARD - 1; when < HEARD + SNAP.ticks; when++) {
            // Moved in a frame before the noise: it wakes at the top, and jumps there.
            if (when < HEARD && (when + phase) % stride === 0) continue
            const after = (t: number, m: Entity): void => void (t === when && teleport(m, m.pos.x + hop, m.pos.y))
            isWhereItIs(() => standing('lurker'), { stride, phase, after }, when, `${stride} ticks a frame, ${hop} tiles, ${when - HEARD} ticks in`)
          }
        }
      }
    }
  })

  it('on the next floor, somebody else by the same number: not one frame of the last one', () => {
    const d = standing('mutant')
    const views = new EntityViews(everybody, { alert: true })
    views.update(d.w.entities, 0.5, HEARD - 1, 1, [])
    d.m.prevPos = { ...d.m.pos }
    d.m.pos = { x: d.m.pos.x + 0.1, y: d.m.pos.y }
    views.update(d.w.entities, 0.5, HEARD, 1, [{ tick: HEARD, events: [{ type: 'woke', entityId: d.m.id, by: 'noise' }] }])
    teleport(d.m, 14.5, 9.5)
    views.update(d.w.entities, 0.5, HEARD + 1, 2, [])
    expect(spriteOf(views, d.m.id)!.position.x).toBeCloseTo(14.5 * TILE_PX, 6)
  })

  it('blown off its feet: it flies from where it was hit, not from where it woke', () => {
    for (let when = HEARD + 1; when < HEARD + 9; when++) {
      const blast = (t: number, m: Entity): void => {
        if (t !== when) return
        m.vel.x -= 16
        m.status!.hitFlashUntil = t + 3
      }
      isWhereItIs(() => standing('mutant'), { alphas: [0, 0.5], before: blast }, when, `${when - HEARD} ticks in`)
    }
  })

  // What is accepted: a body still catching up cuts the corner the sim went
  // round, so its side may brush the wall. Its middle never does.
  it('round a corner, stopped dead, or knocked any which way: its middle never enters a wall', () => {
    const rows = walledRoom(24, 20).map((r, y) => (y >= 10 && y < 16 ? r.slice(0, 12) + '####' + r.slice(16) : r))
    const NUDGES = [0, 4, 7, 16]
    for (const wild of [false, true]) {
      for (let back = 0; back <= 2; back += 0.4) {
        for (const nudge of NUDGES) {
          for (let when = HEARD + 1; when < HEARD + 9; when += nudge === 0 ? 100 : 1) {
            for (let a = 0; a < (nudge === 0 ? 1 : 8); a++) {
              // Along the top of the block, then down its far side.
              const d = standing('lurker', wild, rows, 16.4 - back, 9.6)
              const heading = (t: number, m: Entity): { x: number; y: number } => {
                if (nudge === 0 && t > HEARD + 6) return { x: 0, y: 0 }
                return m.pos.x < 16.36 ? { x: 1, y: 0 } : { x: 0, y: 1 }
              }
              const before = (t: number, m: Entity): void => {
                if (t !== when) return
                m.vel.x += nudge * Math.cos((a * Math.PI) / 4)
                m.vel.y += nudge * Math.sin((a * Math.PI) / 4)
              }
              for (const s of film(d, { alphas: [0, 0.5], heading, before, until: HEARD + 12 })) {
                const at = `${back.toFixed(1)} short of the corner, knocked ${nudge} on tick ${when}, seen at ${s.t} on ${s.x}, ${s.y}`
                expect(isSolidTile(d.w.level, Math.floor(s.x), Math.floor(s.y)), at).toBe(false)
              }
            }
          }
        }
      }
    }
  })
})

describe('caught walking: no skating, no freezing', () => {
  it('a guard on its beat keeps every step it would have taken; only its height changes', () => {
    const on = watch(beat())
    const off = watch(beat(), OFF)
    expect(on.at).toBeGreaterThan(20)
    const steps = (fs: Frame[]): unknown[] => fs.map((f) => [f.tick, f.tex, f.x, f.rot])
    expect(steps(on.frames)).toEqual(steps(off.frames))
    expect(frameAt(on.frames, on.at + 3).sy).toBeGreaterThan(frameAt(off.frames, on.at + 3).sy)
  })
})

describe('something better to do cuts it short', () => {
  /** The night watch, with `then` done to the sleeper `after` ticks into its start. */
  const interrupted = (after: number, then: (w: World, m: Entity) => void): Scene => {
    const s = nightWatch()
    return { ...s, before: (i) => void (i === WOKEN + after - 1 && then(s.w, s.crew[0])) }
  }
  const cases: [string, (w: World, m: Entity) => void][] = [
    ['stunned', (_w, m) => void (m.status!.stun = 40)],
    ['put to sleep', (_w, m) => void (m.status!.sleep = 40)],
    ['frozen', (w, m) => void applyStatus(w, m, 'frozen', 40)],
    ['hurt', (w, m) => void (m.status!.hitFlashUntil = w.tick + 5)],
    ['swinging', (_w, m) => void (m.combat!.cooldown = 20)],
  ]
  for (const [name, then] of cases) {
    for (const after of [1, 3, 6]) {
      it(`${name} ${after} ticks in: it is where the sim has it, at its own height, a moment later`, () => {
        const on = watch(interrupted(after, then))
        const off = watch(interrupted(after, then), OFF)
        const later = on.frames.filter((f) => f.tick > on.at + after + SNAP.cutTicks)
        expect(later.length).toBeGreaterThan(20)
        for (const f of later) {
          const o = frameAt(off.frames, f.tick)
          expect([f.x, f.y, f.sx, f.sy].map((v) => +v.toFixed(6)), `tick ${f.tick}`).toEqual([o.x, o.y, o.sx, o.sy].map((v) => +v.toFixed(6)))
        }
      })
    }
  }

  it('hit on any tick of it, by the real thing: under the white it stands or runs, never back in its start', () => {
    const drawn = fakeArt({ mutant: { idle: 1, walk: 2, alert: 3 } })
    expect(watch(nightWatch(), ON, drawn).frames.map(shown)).toContain('alert.1')
    for (let after = 1; after < SNAP.ticks; after++) {
      const on = watch(interrupted(after, (w, m) => void applyDamage(w, m, 1, 0, 0, 0, 0)), ON, drawn)
      const since = on.frames.filter((f) => f.tick >= on.at + after)
      expect(since[0].hurt, `hit ${after} ticks in`).toBe(true)
      expect(since.map((f) => f.tex).filter((k) => k.includes('.alert')), `hit ${after} ticks in`).toEqual([])
    }
  })

  it('a brute that looks up with you in reach: all wind-up and no double take, for exactly as long as ever', () => {
    const { windup } = NPCS.brute.attack!
    const horns = fakeArt({ brute: { windup: 3, attack: 2, recover: 1 } })
    let atOnce = 0
    let onTheRun = 0
    for (const gap of [1.3, 1.8, 2.3, 2.8, 3.3, 3.8]) {
      for (const stride of [1, 2, 3, 7]) {
        const scene = (): Scene => nightWatch(['brute'], (_w, [b]) => teleport(b, 24.5 - gap, 12.5))
        const on = watch(scene(), { ...ON, stride }, horns)
        const off = watch(scene(), { ...OFF, stride }, horns)
        const tell = off.frames.filter((f) => shown(f).startsWith('windup')).map((f) => f.tick)
        const why = `${gap} tiles off, ${stride} ticks a frame`
        expect(on.frames.filter((f) => shown(f).startsWith('windup')).map((f) => f.tick), why).toEqual(tell)
        if (stride === 1) expect(tell, why).toEqual(Array.from({ length: windup }, (_, i) => tell[0] + i))
        const settled = tell[0] <= WOKEN + stride - 1 ? 0 : tell[0] + SNAP.cutTicks
        const from = (fs: Frame[]): Frame[] => fs.filter((f) => f.tick >= settled)
        expect(from(on.frames), why).toEqual(from(off.frames))
        for (const [t, marks] of on.startled) {
          const up = marks.filter((s) => t < s.at + SHOUT.delay + SHOUT.ticks)
          if (t >= tell[0]) expect(up, `${why}, tick ${t}`).toEqual([])
        }
        if (settled === 0) atOnce++
        else onTheRun++
      }
    }
    expect(atOnce).toBeGreaterThan(3)
    expect(onTheRun).toBeGreaterThan(3)
  })

  it('only walking, idling and fidgeting rank with it: a blow, or anything like one, always wins', () => {
    expect(ANIM_PRIORITY.slice(ANIM_PRIORITY.indexOf('alert') - 1)).toEqual(['walk', 'alert', 'fidget', 'idle'])
  })

  it('a body that cannot react when the noise comes does not react when it can', () => {
    for (const hold of ['stun', 'sleep'] as const) {
      const scene = (): Scene => {
        const s = nightWatch()
        return { ...s, before: (i) => void (i === NOISE && (s.crew[0].status![hold] = 12)) }
      }
      expect(watch(scene()).frames).toEqual(watch(scene(), OFF).frames)
    }
  })

  it('killed on the very tick it noticed: no mark over the corpse, and it falls as it always did', () => {
    const fall = (alert: boolean): unknown[] => {
      const { w, crew } = nightWatch()
      const views = new EntityViews(fakeArt(), { alert })
      const out: unknown[] = []
      for (let t = 1; t < 30; t++) {
        runTicks(w, new Map(), 1)
        const bodies = t < 10 ? w.entities : w.entities.filter((e) => e !== crew[0])
        const events: SimEvent[] = [{ type: 'woke', entityId: crew[0].id, by: 'damage' }]
        views.update(bodies, 0.5, t, 1, t < 10 ? [] : [{ tick: 10, events }])
        const [ghost] = (views as unknown as { ghosts: { sprite: Sprite }[] }).ghosts
        out.push(views.startled(), ghost && [ghost.sprite.position.x, ghost.sprite.rotation, ghost.sprite.scale.y])
      }
      return out
    }
    expect(fall(true)).toEqual(fall(false))
    expect(fall(true).filter((x) => Array.isArray(x) && x.length === 0).length).toBe(29) // nobody was ever startled
  })

  it('killed mid-start: it falls the way it always did, from where it was drawn, and the mark goes with it', () => {
    interface Spot {
      ghost: boolean
      x: number
      y: number
      rot: number
    }
    const look = fakeArt({ warden: {} }, {}, { warden: 'spore-drone' }, undefined, CHAR_PX)
    /** The night watch, shot dead `after` ticks into its start, frame by frame. */
    const shotDead = (kind: string, after: number, alert: boolean, tumble: boolean): Spot[] => {
      const s = nightWatch([kind])
      const [m] = s.crew
      const views = new EntityViews(look, { alert, tumble, slam: tumble })
      views.setLevel(s.w.level)
      const log = createEventLog()
      const out: Spot[] = []
      for (let i = 0; i < WOKEN + 30; i++) {
        runTicks(s.w, s.inputsAt!(i), 1)
        if (s.w.tick === WOKEN + after) applyDamage(s.w, m, 9999, m.pos.x + 1, m.pos.y, 4, 0)
        log.afterTick(s.w.tick, s.w.events)
        views.update(s.w.entities, 0.5, s.w.tick, 1, log.entries)
        const alive = spriteOf(views, m.id)
        const body = alive ?? (views as unknown as { ghosts: { sprite: Sprite }[] }).ghosts[0]?.sprite
        if (body) out.push({ ghost: !alive, x: body.position.x, y: body.position.y, rot: body.rotation })
        if (!alive) expect(views.startled()).toEqual([])
      }
      return out
    }
    for (const kind of ['mutant', 'gloamhound', 'sporeling', 'warden']) {
      for (const tumble of [false, true]) {
        for (let after = 1; after < SNAP.hold + SNAP.release; after++) {
          const on = shotDead(kind, after, true, tumble)
          const off = shotDead(kind, after, false, tumble)
          const died = on.findIndex((f) => f.ghost)
          const behind = on[died - 1].x - off[died - 1].x
          const why = `${kind} ${tumble ? 'thrown' : 'toppling'} ${after} ticks in, drawn ${behind.toFixed(1)} px behind`
          if (after > 2) expect(behind, why).toBeLessThan(-1)
          expect(on.length - died, why).toBeGreaterThan(5)
          for (let i = died; i < on.length; i++) {
            expect(on[i].x - off[i].x, `${why}, frame ${i - died} of the fall`).toBeCloseTo(behind, 6)
            expect(on[i].y - off[i].y, why).toBeCloseTo(0, 6)
            expect(on[i].rot, why).toBeCloseTo(off[i].rot, 6)
          }
        }
      }
    }
  })
})

describe('who noticed whom', () => {
  const w = worldFromRows(walledRoom(20, 10), { seed: 1 })
  const you = spawnPlayer(w, 0, 5.5, 5.5)
  const thrall = spawnNpc(w, 'mutant', 8.5, 5.5)
  const body = spawnNpc(w, 'warden', 9.5, 5.5)
  const on = (...events: SimEvent[]): Map<number, number> => noticesIn([{ tick: 9, events }], 8, 9, w.entities)
  const turn = (goal: string, prev: string, targetId?: number): SimEvent => ({ type: 'aiGoal', entityId: body.id, goal, prev, targetId })

  it('an errand dropped for the hunt is a notice; a hunter changing its mind is not', () => {
    for (const prev of ['wander', 'work', 'patrol', 'investigate', 'search', 'garrison', 'cards', 'rest']) {
      expect(on(turn('battle', prev, you.id)), prev).toEqual(new Map([[body.id, 9]]))
      expect(on(turn('pursue', prev, you.id)), prev).toEqual(new Map([[body.id, 9]]))
    }
    for (const prev of ['battle', 'pursue', 'flee', 'ring', 'retreat', 'none']) expect(on(turn('battle', prev, you.id)), prev).toEqual(new Map())
    for (const goal of ['flee', 'wander', 'alert', 'search']) expect(on(turn(goal, 'wander', you.id)), goal).toEqual(new Map())
  })

  it('a quarrel between creatures is their business', () => {
    expect(on(turn('battle', 'wander', thrall.id), { type: 'alerted', entityId: body.id, byId: thrall.id, targetId: thrall.id })).toEqual(new Map())
    expect(on(turn('battle', 'wander', undefined), turn('battle', 'wander', 4096))).toEqual(new Map())
  })

  it('told about you, or woken: both count, and the first of several wins', () => {
    expect(on({ type: 'alerted', entityId: body.id, byId: thrall.id, targetId: you.id }).get(body.id)).toBe(9)
    const woke = (id: number): SimEvent => ({ type: 'woke', entityId: id, by: 'noise' })
    const log: TickEvents[] = [
      { tick: 7, events: [woke(body.id)] },
      { tick: 8, events: [woke(thrall.id)] },
      { tick: 9, events: [turn('battle', 'wander', you.id), woke(thrall.id)] },
      { tick: 10, events: [woke(you.id)] },
    ]
    expect(noticesIn(log, 7, 9, w.entities)).toEqual(
      new Map([
        [thrall.id, 8],
        [body.id, 9],
      ]),
    )
  })

  it('a hound pack catches the scent together, on the tick it starts the hunt', () => {
    const pw = worldFromRows(walledRoom(40, 24), { seed: 3 })
    tank(pw, 26.5, 12.5)
    const hounds = membersOf(pw, spawnPack(pw, { x: 19.5, y: 12.5 }, 4)!.id)
    for (const h of hounds) h.facing = 0
    const seen = new Map<number, number>()
    for (let i = 0; i < 300; i++) {
      runTicks(pw, new Map(), 1)
      const now = noticesIn([{ tick: pw.tick, events: pw.events.filter((e) => e.type === 'packHunt') }], pw.tick - 1, pw.tick, pw.entities)
      for (const [id, t] of now) if (!seen.has(id)) seen.set(id, t)
    }
    expect([...seen.keys()].sort()).toEqual(hounds.map((h) => h.id).sort())
    expect(new Set(seen.values()).size).toBe(1)
  })
})

describe('twice in a row', () => {
  const body = (): Entity => nightWatch().crew[0]

  it('a second alarm inside the rearm time is ignored; one after it is a fresh start', () => {
    const m: AnimMemory = {}
    const e = body()
    const hear = (t: number): void => void trackAnim(m, e, t, {}, undefined, t)
    hear(10)
    hear(12)
    hear(10 + SNAP.rearm - 1)
    expect(m.snap!.at).toBe(10)
    hear(10 + SNAP.rearm)
    expect(m.snap!.at).toBe(10 + SNAP.rearm)
  })

  it('a cut one still counts: a body stunned out of its start does not start again as it comes round', () => {
    const m: AnimMemory = {}
    const e = body()
    trackAnim(m, e, 10, {}, undefined, 10)
    e.status!.stun = 5
    trackAnim(m, e, 12, {})
    e.status!.stun = 0
    trackAnim(m, e, 20, {}, undefined, 20)
    expect(m.snap).toEqual({ at: 10, cutAt: 12 })
  })

  it('a rewind takes the start with it', () => {
    const m: AnimMemory = {}
    const e = body()
    trackAnim(m, e, 50, {}, undefined, 50)
    expect(trackAnim(m, e, 40, {}).state).toBe('idle')
    expect(m.snap).toBeUndefined()
  })
})

describe('one yell per pack', () => {
  const you = { x: 0, y: 0 }
  const at = (id: number, x: number, y: number, t = 100): Startled => ({ id, at: t, x, y, head: { x, y: y - 1.5 } })
  const ids = (s: readonly Startled[]): number[] => s.map((x) => x.id).sort((a, b) => a - b)

  it('ten in a huddle on one tick: the nearest to you speaks for all of them, start to finish', () => {
    const crowd = Array.from({ length: 10 }, (_, i) => at(i + 1, 6 + (i % 4) * 0.4, (i >> 2) * 0.4))
    const s = createShouts()
    for (let t = 101; t < 101 + SHOUT.ticks; t++) expect(ids(s.update(crowd, t, you)), `tick ${t}`).toEqual([1])
    expect(s.update(crowd, 101 + SHOUT.ticks, you)).toEqual([])
  })

  it('ten all round the room: SHOUT.max of them, the nearest', () => {
    const ring = Array.from({ length: 10 }, (_, i) => at(i + 1, 3 * (10 - i), 0))
    expect(ids(createShouts().update(ring, 101, you))).toEqual([8, 9, 10])
  })

  it('the choice holds while they run past each other, and a latecomer beside a yell stays quiet', () => {
    const s = createShouts()
    expect(ids(s.update([at(1, 3, 0), at(2, 9, 0)], 101, you))).toEqual([1, 2])
    expect(ids(s.update([at(1, 4, 0), at(2, 4, 0)], 103, you))).toEqual([1, 2])
    expect(ids(s.update([at(1, 4, 0), at(2, 4, 0), at(3, 4.5, 0, 103)], 104, you))).toEqual([1, 2])
  })

  it('a commotion three rooms away takes nobody\'s turn, and is not heard late if it runs this way', () => {
    const s = createShouts()
    const away = [at(1, 40, 0), at(2, 45, 0), at(3, 50, 0), at(4, 55, 0)]
    expect(s.update(away, 101, you)).toEqual([])
    expect(ids(s.update([...away, at(5, 9, 0, 104)], 105, you))).toEqual([5])
    expect(ids(s.update([at(1, 4, 0), at(5, 9, 0, 104)], 107, you))).toEqual([5])
  })

  it('a dead yeller falls silent, and its neighbour does not pop up late in its place', () => {
    const s = createShouts()
    s.update([at(1, 3, 0), at(2, 3.5, 0)], 101, you)
    expect(s.update([at(2, 3.5, 0)], 102, you)).toEqual([])
  })

  it('ADVERSARIAL: nobody to be surprised by, nobody surprised, one body on another', () => {
    const s = createShouts()
    expect(s.update([], 5, undefined)).toEqual([])
    expect(ids(s.update([at(9, 1, 1), at(4, 1, 1)], 101, undefined))).toEqual([4])
  })

  it('ten sleepers and one shot, for real: all ten jump, no more than SHOUT.max yell', () => {
    const scene = nightWatch(Array<string>(10).fill('mutant'))
    const { startled, at: noticed } = watch(scene)
    const now = startled.get(noticed + 2)!
    expect(now.length).toBe(10)
    const yells = createShouts().update(now, noticed + 2, scene.w.entities.find((e) => e.playerCtl)!.pos)
    expect(yells.length).toBeGreaterThanOrEqual(1)
    expect(yells.length).toBeLessThanOrEqual(SHOUT.max)
  })

  it('the mark is drawn over the head, and a body already wearing a panic mark gets no second one', () => {
    const { w, crew } = nightWatch()
    const drawn = (startled: Startled[]): { x: number; y: number; width: number; height: number } => {
      const layer = new VerbMarkerLayer()
      const minds = createMinds()
      minds.update({ tick: 20, floor: 1, events: [], entities: w.entities })
      layer.update(w.entities, 0, 20, minds, startled)
      return layer.root.getLocalBounds().rectangle
    }
    const [e] = crew
    const s = at(e.id, e.pos.x, e.pos.y, 10)
    expect(drawn([]).height).toBe(0)
    const mark = drawn([s])
    expect(mark.height).toBeGreaterThan(TILE_PX / 2)
    expect(mark.y + mark.height).toBeLessThanOrEqual(s.head.y * TILE_PX)
    expect(mark.x + mark.width / 2).toBeCloseTo(s.head.x * TILE_PX, 6)
    applyStatus(w, e, 'burning', 60)
    const panic = drawn([])
    expect(panic.height).toBeGreaterThan(0)
    expect(drawn([s])).toEqual(panic)
  })

  it('on a friend\'s phone, which is sent no minds, a body in a panic still gets no second mark', () => {
    const { w, crew } = nightWatch()
    const [e] = crew
    applyStatus(w, e, 'burning', 60)
    const seen = w.entities.map((x) => ({ ...x, ai: undefined }))
    const drawn = (bolts: boolean, startled: Startled[]): { x: number; y: number; width: number; height: number } => {
      const minds = createMinds()
      const events: SimEvent[] = bolts ? [{ type: 'aiGoal', entityId: e.id, goal: 'flee', prev: 'idle' }] : []
      minds.update({ tick: 20, floor: 1, events, entities: seen })
      const layer = new VerbMarkerLayer()
      layer.update(seen, 0, 20, minds, startled)
      return layer.root.getLocalBounds().rectangle
    }
    const s = at(e.id, e.pos.x, e.pos.y, 10)
    const panic = drawn(true, [])
    expect(panic.height).toBeGreaterThan(0)
    expect(drawn(true, [s])).toEqual(panic)
    expect(drawn(false, [s]).height).toBeGreaterThan(panic.height)
  })

  it('the mark pops past full size, settles, and is gone', () => {
    expect(shoutPop(100, 100).scale).toBe(0)
    expect(shoutPop(100, 103).scale).toBeGreaterThan(1.2)
    expect(shoutPop(100, 110)).toEqual({ scale: 1, alpha: 1 })
    expect(shoutPop(100, 100 + SHOUT.delay + SHOUT.ticks)).toEqual({ scale: 0, alpha: 0 })
  })
})

describe('every way a creature gets about', () => {
  const gaits: Record<string, string> = { stride: 'mutant', hover: 'spore-drone', pulse: 'brood-sac', waddle: 'sporeling-mite' }
  for (const [name, kind] of Object.entries(gaits)) {
    it(`${name}: up, down, and back to its own gait`, () => {
      const art = (): ReturnType<typeof fakeArt> => fakeArt({}, {}, { mutant: kind })
      const on = watch(nightWatch(), ON, art())
      const off = watch(nightWatch(), OFF, art())
      const ratio = (e: number): number => frameAt(on.frames, on.at + e).sy / frameAt(off.frames, on.at + e).sy
      expect(ratio(4)).toBeGreaterThan(1.08)
      expect(ratio(8)).toBeLessThan(0.9)
      expect(frameAt(on.frames, on.at + SNAP.ticks)).toEqual(frameAt(off.frames, on.at + SNAP.ticks))
    })
  }

  it('a drone goes on floating while it stares', () => {
    const scene = nightWatch(['mutant'], (_w, [m]) => void (m.speed = 0))
    const { frames, at } = watch(scene, ON, fakeArt({}, {}, { mutant: 'spore-drone' }))
    const ys = frames.filter((f) => f.tick >= at && f.tick < at + SNAP.ticks).map((f) => f.y)
    expect(new Set(ys).size).toBeGreaterThan(5)
  })

  it('every kind in the pack lives through its own start', () => {
    for (const k of KINDS.filter((k) => k !== 'player')) expect(watch(nightWatch([k])).at, k).toBe(WOKEN)
  })
})

describe('the same start on every device', () => {
  it('slow frames and a hitstop land on the same frames as a smooth display', () => {
    const smooth = watch(nightWatch()).frames
    for (const opts of [{ stride: 2 }, { stride: 3 }, { frozen: (t: number) => t >= NOISE && t < NOISE + 5 }]) {
      const rough = watch(nightWatch(), { ...ON, ...opts }).frames
      expect(rough.length).toBeLessThan(smooth.length)
      // Past the start itself the sleeper reaches its man and swings, on whichever
      // tick each display happened to look.
      for (const f of rough.filter((f) => f.tick < WOKEN + SNAP.ticks + 5)) expect(f).toEqual(frameAt(smooth, f.tick))
    }
  })

  it('a replay from a save shows it frame for frame, and the sim never knew', () => {
    const live = nightWatch()
    const saved = deserializeWorld(serializeWorld(live.w))
    const again: Scene = { ...live, w: saved, focus: live.crew.map((e) => saved.byId.get(e.id)!) }
    const a = watch(live).frames
    expect(watch(again).frames).toEqual(a)
    expectWorldEqual(live.w, saved)
    const unwatched = nightWatch()
    for (let i = 0; i < unwatched.n; i++) runTicks(unwatched.w, unwatched.inputsAt!(i), 1)
    expectWorldEqual(live.w, unwatched.w)
  })
})

describe('on a guest phone', () => {
  /** A host and one guest over a wire that holds the host's packets until
   * `deliver`. */
  const coop = async (makeWorld: () => World) => {
    const to: Partial<Record<'host' | 'guest', (e: TransportEvent) => void>> = {}
    const wire: Uint8Array[] = []
    const transport = (me: 'host' | 'guest'): Transport => ({
      role: me === 'host' ? 'host' : 'client',
      medium: 'local',
      maxPacket: 180,
      start: async () => {},
      stop: async () => {},
      sendPacket: async (_peer, bytes) => {
        if (me === 'host') wire.push(bytes.slice())
        else to.host?.({ type: 'data', peer: 'guest', bytes: bytes.slice() })
      },
      on: (h) => {
        to[me] = h
        return () => {}
      },
      peers: () => [me === 'host' ? 'guest' : 'host'],
    })
    let shot = false
    const trigger = { sample: (): InputCmd => ({ ...emptyInput(), ...(shot ? START : {}) }) }
    const host = new NetHostSession(1, 'Host', trigger, transport('host'), 'casual', undefined, makeWorld)
    const guest = new NetClientSession('Guest', { sample: () => emptyInput() }, transport('guest'))
    const settle = async (): Promise<void> => {
      for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0))
    }
    const deliver = async (): Promise<void> => {
      await settle()
      for (const bytes of wire.splice(0)) to.guest!({ type: 'data', peer: 'host', bytes })
      await settle()
    }
    await host.start()
    await guest.start()
    to.host!({ type: 'peerConnected', peer: 'guest' })
    to.guest!({ type: 'peerConnected', peer: 'host' })
    for (let i = 0; i < 3; i++) await deliver()
    host.beginGame()
    // The guest stands by its host, near enough to be sent the sleeper.
    teleport(host.world.entities.find((e) => e.playerCtl?.playerId === 1)!, 24.5, 14.5)
    await deliver()
    return { host, guest, deliver, shoot: (on: boolean) => void (shot = on) }
  }

  for (const [wire, stalled] of [
    ['a clean wire', () => false],
    ['a wire that stalls for a fifth of a second around the shot', (i: number) => i >= 29 && i <= 34],
  ] as const) {
    it(`${wire}: the guest sees the same start`, async () => {
      let id = 0
      const { host, guest, deliver, shoot } = await coop(() => {
        const s = nightWatch()
        id = s.crew[0].id
        return s.w
      })
      const views = new EntityViews(fakeArt(), { alert: true })
      const log = createEventLog()
      const heights: number[] = []
      const lags: number[] = []
      let startled = 0
      for (let i = 0; i < 90; i++) {
        shoot(i === 30)
        host.tick()
        guest.tick()
        // Two frames a tick, and the news comes in between them.
        for (const alpha of [0.25, 0.75]) {
          const v = guest.renderView()
          log.frame(v.tick, v.events)
          views.update(v.entities, alpha, v.tick, v.floor, log.entries)
          const sprite = spriteOf(views, id)
          const e = v.entities.find((e) => e.id === id)
          if (sprite) heights.push(sprite.scale.y)
          if (sprite && e) lags.push(sprite.position.x / TILE_PX - (e.prevPos.x + (e.pos.x - e.prevPos.x) * alpha))
          startled = Math.max(startled, views.startled().length)
          if (alpha < 0.5 && !stalled(i)) await deliver()
        }
      }
      expect(startled).toBe(1)
      expect(Math.max(...heights)).toBeGreaterThan(1.08)
      expect(Math.min(...heights)).toBeLessThan(0.9)
      expect(heights[heights.length - 1]).toBeGreaterThan(0.95)
      // The wire hands the guest a jerky run; the start must not add a jump to it.
      const jumps = lags.slice(1).map((l, i) => Math.abs(l - lags[i]))
      expect(Math.max(...jumps)).toBeLessThan(0.12)
    })
  }
})

function spriteOf(views: EntityViews, id: number): Sprite | undefined {
  return (views as unknown as { views: Map<number, { sprite: Sprite }> }).views.get(id)?.sprite
}

describe('what else hangs over a head', () => {
  const drawn = (kind: string, at: { x: number; y: number }): { views: EntityViews; e: Entity; w: World } => {
    const w = worldFromRows(walledRoom(20, 12), { seed: 7 })
    const e = spawnNpc(w, kind, at.x, at.y)
    const views = new EntityViews(fakeArt(), { alert: true })
    views.update(w.entities, 1, 1, 1, [])
    return { views, e, w }
  }

  it('the Alpha\'s head is half as high again as anybody else\'s, and right over its feet', () => {
    const [small, big] = ['mutant', 'boss'].map((kind) => {
      const { views, e } = drawn(kind, { x: 8.5, y: 6.5 })
      const head = views.headOf(e.id)!
      expect(head.x).toBeCloseTo(8.5, 6)
      return charFootPx(6.5, TILE_PX) / TILE_PX - head.y
    })
    expect(small).toBeCloseTo((0.96 * CHAR_PX) / TILE_PX, 6)
    expect(big / small).toBeCloseTo(1.5, 6)
  })

  it('it goes where the body goes, and does not nod with the walk', () => {
    const { views, e, w } = drawn('mutant', { x: 4.5, y: 6.5 })
    const heights = new Set<string>()
    for (let t = 2; t < 40; t++) {
      e.prevPos.x = e.pos.x
      e.pos.x += 0.1
      e.vel.x = 3
      views.update(w.entities, 1, t, 1, [])
      const head = views.headOf(e.id)!
      heights.add(head.y.toFixed(6))
      expect(head.x).toBeCloseTo(e.pos.x, 6)
    }
    expect(heights.size).toBe(1)
  })

  it('a crate has none, nor has somebody who was never here, nor somebody who has gone', () => {
    const { views, e, w } = drawn('mutant', { x: 8.5, y: 6.5 })
    const crate = spawnNpc(w, 'mutant', 4.5, 4.5)
    crate.archetype = 'crate'
    views.update(w.entities, 1, 2, 1, [])
    expect([views.headOf(crate.id), views.headOf(999)]).toEqual([undefined, undefined])
    expect(views.headOf(e.id)).toBeDefined()
    views.update(w.entities.filter((o) => o !== e), 1, 3, 1, [])
    expect(views.headOf(e.id)).toBeUndefined()
  })

  it('the layer knows whose head is taken, by either mark, and only for as long as it is', () => {
    const { w, crew } = nightWatch(['mutant', 'mutant'])
    const [scared, startled] = crew
    const layer = new VerbMarkerLayer()
    const minds = createMinds()
    const look = (s: Startled[], here = w.entities): number[] => {
      minds.update({ tick: 20, floor: 1, events: [], entities: here })
      layer.update(here, 0, 20, minds, s)
      return [...layer.marked].sort((a, b) => a - b)
    }
    expect(look([])).toEqual([])
    applyStatus(w, scared, 'burning', 60)
    const s = { id: startled.id, at: 10, x: startled.pos.x, y: startled.pos.y, head: { x: startled.pos.x, y: startled.pos.y - 1 } }
    expect(look([s])).toEqual([scared.id, startled.id])
    expect(look([])).toEqual([scared.id])
    expect(look([], w.entities.filter((e) => e !== scared)), 'and gone with the body').toEqual([])
  })
})
