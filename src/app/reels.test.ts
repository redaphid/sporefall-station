// The projectionist's own checks. One button, one film, one way out; and when the light
// goes on again the room is as it was, down to who was about to sit where.

import { describe, expect, it } from 'vitest'
import { StateRing } from '../debug/stateLink'
import type { Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { spawnNpc } from '../game/populate'
import { serializeWorld } from '../game/serialize'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput } from '../game/types'
import { tickWorld, type World } from '../game/world'
import type { ReelFrame } from '../ui/reelScreen'
import { filmOf, REEL_TICKS, type Film } from './lastSeconds'
import { createReels, nameOf } from './reels'
import type { RenderView } from './session'

const DT = 1 / 60
const death = (seed = 1, friends = 0): { w: World; film: Film; me: Entity; brute: Entity } => {
  const w = worldFromRows(walledRoom(24, 14), { seed })
  w.revivesLeft = 0
  const me = spawnPlayer(w, 0, 8, 7)
  me.health = { hp: 60, max: 120, iframes: 0 }
  // They have all fallen before, somewhere out of the way.
  for (let i = 1; i <= friends; i++) spawnPlayer(w, i, 3 + i, 12).playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 }
  const brute = spawnNpc(w, 'brute', 14, 7)
  Object.assign(brute.ai!, { mode: 'aggro', targetId: me.id })
  const ring = new StateRing(w, 30, REEL_TICKS)
  while (!w.gameOver) {
    const inputs = new Map([[0, emptyInput()]])
    tickWorld(w, inputs)
    ring.observe(w, inputs)
  }
  return { w, film: filmOf(ring, w)!, me, brute }
}

const theatre = (film: Film | undefined, over: { steady?: boolean; heads?: boolean; ms?: number } = {}) => {
  let clock = 0
  const s = {
    film,
    watch: undefined as (() => void) | undefined,
    offers: [] as boolean[],
    camera: { x: 3, y: 4, steady: over.steady ?? false, moved: 0, snapTo(x: number, y: number) { this.x = x; this.y = y }, follow(x: number, y: number) { this.x = x; this.y = y; this.moved++ } },
    drawn: [] as { view: RenderView; alpha: number; dt: number }[],
    frames: [] as ReelFrame[],
    screen: { running: false, name: '', stop: undefined as (() => void) | undefined, whose: undefined as string | undefined },
    log: [] as string[],
  }
  const reels = createReels({
    film: () => s.film,
    offer: (watch) => {
      s.watch = watch
      s.offers.push(!!watch)
    },
    camera: s.camera,
    glass: () => ({ w: 2000, ui: 1000 }),
    worldToScreen: (x, y) => ({ x: 100 + x * 32, y: 50 + y * 32 }),
    headOf: () => (over.heads === false ? undefined : { y: 5 }),
    draw: (view, alpha, dt) => void s.drawn.push({ view: { ...view, eventLog: view.eventLog!.slice() }, alpha, dt }),
    begins: () => void s.log.push('begins'),
    ends: () => void s.log.push('ends'),
    // Every look at the clock takes this long.
    now: () => (clock += over.ms ?? 0),
    screen: {
      get running() {
        return s.screen.running
      },
      start(name, stop, whose) {
        Object.assign(s.screen, { running: true, name, stop, whose })
      },
      frame: (f) => void s.frames.push(f),
      end: () => Object.assign(s.screen, { running: false }),
    },
  })
  /** To the end of the film, or for `n` frames. */
  const run = (n = 5000): number => {
    let shown = 0
    while (shown < n && reels.show(1 / 60)) shown++
    return shown
  }
  return { s, reels, run }
}
const ready = (film: Film, over?: Parameters<typeof theatre>[1]) => {
  const t = theatre(film, over)
  for (let i = 0; i < 1000 && !t.s.watch; i++) t.reels.develop(DT)
  expect(t.s.watch).toBeDefined()
  return t
}

describe('the offer', () => {
  it.each([
    // Every tick takes a millisecond here. Five of them, and not one more;
    [1 / 200, 5],
    // or a third of how long the frame has been.
    [1 / 60, 6],
    [0.12, 40],
  ])('comes once the film is developed, a little of it each frame (%d s, %i ticks)', (DT, ticks) => {
    const { film } = death()
    const { s, reels } = theatre(film, { ms: 1 })
    reels.develop(DT)
    expect(s.offers).toEqual([false])
    let frames = 1
    while (!s.watch && frames < 1000) {
      reels.develop(DT)
      frames++
    }
    // The frame of the fall brings the last screen, and that is enough for one.
    expect(frames).toBe(1 + Math.ceil((film.run.frames.length + 1) / ticks))
    expect(s.offers).toEqual([false, true])
    for (let i = 0; i < 50; i++) reels.develop(DT)
    expect(s.offers).toEqual([false, true])
  })

  it('never for a film that does not come out', () => {
    const { film } = death()
    const { s, reels } = theatre({ ...film, end: { ...film.end, floor: 9 } })
    for (let i = 0; i < 1000; i++) reels.develop(DT)
    expect(s.offers).toEqual([false])
  })

  it('nor with nothing to show, however often it is asked', () => {
    const { s, reels, run } = theatre(undefined)
    for (let i = 0; i < 20; i++) reels.develop(DT)
    expect(s.offers).toEqual([])
    expect(run()).toBe(0)
  })

  it('is gone with the run it was for, half developed or not', () => {
    const { film } = death()
    for (const done of [true, false]) {
      const { s, reels } = theatre(film, { ms: 1 })
      for (let i = 0; i < (done ? 1000 : 3); i++) reels.develop(DT)
      expect(!!s.watch).toBe(done)
      s.film = undefined
      for (let i = 0; i < 1000; i++) reels.develop(DT)
      expect(s.watch).toBeUndefined()
      expect(s.offers.at(-1)).toBe(false)
    }
  })
})

describe('the show', () => {
  it('starts on the one who falls, says whose blow it was, and leaves the camera where it stood', () => {
    const { film, me } = death()
    const { s, run } = ready(film)
    s.watch!()
    expect(s.screen).toMatchObject({ running: true, name: expect.stringMatching(/^\S.*: \d+$/) })
    const began = film.run.world.entities.find((e) => e.id === me.id) as unknown as Entity
    expect([s.camera.x, s.camera.y]).toEqual([began.pos.x, 7])
    expect(run()).toBeGreaterThan(film.run.frames.length)
    expect(s.screen.running).toBe(false)
    expect([s.camera.x, s.camera.y]).toEqual([3, 4])
    expect(s.log).toEqual(['begins', 'ends'])
    expect(s.drawn.every(({ view }) => !view.gameOver && view.runEpoch < 0 && view.self?.id === me.id)).toBe(true)
  })

  it.each([
    [0, undefined],
    [1, 'P1'],
    [3, 'P1'],
  ])('with %i friends it is the end of %s', (friends, whose) => {
    const { film } = death(1, friends)
    const { s } = ready(film)
    s.watch!()
    expect(s.screen).toMatchObject({ running: true, whose })
  })

  it('every blow of it is heard once, by whoever reads the log', () => {
    const { film, me } = death()
    const { s, run } = ready(film)
    s.watch!()
    run()
    const seen = new Set(s.drawn.flatMap(({ view }) => view.eventLog!.flatMap((t) => t.events.flatMap((e) => (e.type === 'hit' && e.targetId === me.id ? [t.tick] : [])))))
    expect(seen.size).toBeGreaterThan(1)
    expect([...seen].at(-1)).toBe(film.run.frames.at(-1)!.tick)
  })

  it('any press ends it at once, and twice is not worse than once', () => {
    const { film } = death()
    const { s, run } = ready(film)
    s.watch!()
    expect(run(10)).toBe(10)
    s.screen.stop!()
    s.screen.stop!()
    expect(run()).toBe(0)
    expect(s.screen.running).toBe(false)
    expect([s.camera.x, s.camera.y]).toEqual([3, 4])
    expect(s.log).toEqual(['begins', 'ends'])
  })

  it('a second time it is the same film, in a run of its own', () => {
    const { w, film } = death()
    const was = JSON.stringify([serializeWorld(w), film])
    const { s, run } = ready(film)
    const shows = [0, 1].map(() => {
      s.drawn.length = s.frames.length = 0
      s.watch!()
      s.watch!() // a thumb that taps twice
      const frames = run()
      return { frames, epoch: s.drawn[0].view.runEpoch, said: JSON.stringify(s.frames) }
    })
    expect(shows[1].frames).toBe(shows[0].frames)
    expect(shows[1].said).toBe(shows[0].said)
    expect(shows[1].epoch).not.toBe(shows[0].epoch)
    expect(s.offers).toEqual([false, true])
    expect(s.log).toEqual(['begins', 'ends', 'begins', 'ends'])
    expect(JSON.stringify([serializeWorld(w), film])).toBe(was)
  })

  it('a friend starts the next run meanwhile: the light goes on', () => {
    const { film } = death()
    const { s, reels, run } = ready(film)
    s.watch!()
    run(5)
    s.film = undefined
    reels.develop(DT)
    expect(s.screen.running).toBe(false)
    expect(run()).toBe(0)
    expect(s.watch).toBeUndefined()
  })

  it('steady: at one pace, start to end', () => {
    const { film } = death()
    const { s, run } = ready(film, { steady: true })
    s.watch!()
    run()
    expect(new Set(s.drawn.map((d) => d.dt))).toEqual(new Set([1 / 60]))
    const moving = ready(film)
    moving.s.watch!()
    moving.run()
    expect(new Set(moving.s.drawn.map((d) => d.dt)).size).toBe(2)
  })
})

describe('the ring', () => {
  it('goes round all of whoever did it, in the px of the words', () => {
    const { film, brute } = death()
    for (const heads of [true, false]) {
      const { s, run } = ready(film, { heads })
      s.watch!()
      run()
      const [first, last] = [s.frames.findIndex((f) => f.culprit), s.frames.length - 1]
      expect(first).toBeGreaterThan(10)
      expect(s.frames.slice(first).every((f) => f.culprit)).toBe(true)
      const { x, y, size } = s.frames[last].culprit!
      const at = s.drawn[last].view.entities.find((e) => e.id === brute.id)!.pos
      const px = (ty: number): number => (50 + ty * 32) / 2
      expect(Math.abs(x - (100 + at.x * 32) / 2)).toBeLessThan(3)
      // Head and feet are inside of it.
      expect(y - size).toBeLessThan(px(heads ? 5 : at.y - 0.6))
      expect(y + size).toBeGreaterThan(px(at.y + 0.3))
      expect(size).toBeLessThan(px(4) - px(0))
      // Nor a paw outside, however low they are.
      if (!heads) expect(size).toBeCloseTo(px(1) - px(0), 6)
    }
  })

  it.each([
    ['somebody of the station', { by: 'brute', hp: 22 }, /^(?!.*undefined)\S.*: 22$/],
    ['a fire', { by: 'burning', hp: 3 }, /fire|flame|burn/i],
    ['poison', { by: 'poisoned', hp: 3 }, /^Poison: 3$/],
    ['live water', { by: 'electrified', hp: 9.4 }, /^Live water: 9$/],
    ['yourself', { by: 'player', byPlayer: 1, hp: 24 }, /^Your own blast: 24$/],
    ['a friend', { by: 'player', byPlayer: 2, hp: 14 }, /^P2: 14$/],
    ['a friend`s fire', { by: 'burning', byPlayer: 2, hp: 1 }, /^P2's fire: 1$/],
    ['a friend who has left', { by: 'player', byPlayer: 77, hp: 14 }, /^A teammate: 14$/],
    ['nobody that is still there', { hp: 40 }, /^Somebody long gone: 40$/],
  ])('says %s as the card does', (_, blow, words) => {
    const w = worldFromRows(walledRoom(24, 14), { seed: 1 })
    const [me] = [spawnPlayer(w, 0, 8, 7), spawnPlayer(w, 1, 9, 7)]
    expect(nameOf({ tick: 9, ...blow }, me, w.entities)).toMatch(words)
  })
})
