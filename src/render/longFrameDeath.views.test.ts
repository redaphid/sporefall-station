// A body that dies during a long frame still dies on screen (#178). The real
// sim kills a mutant; EntityViews is drawn once before and once 7 to 20 ticks
// later, the death in between. A slow frame is not a scene cut: a floor
// change, a restart and a loaded world are.
import { describe, expect, it } from 'vitest'
import type { Sprite } from 'pixi.js'
import { createEventLog } from '../app/eventLog'
import type { Entity } from '../game/entity'
import { spawnNpc } from '../game/populate'
import { deserializeWorld, serializeWorld } from '../game/serialize'
import { arm, runTicks, walledRoom, worldFromRows } from '../game/testkit'
import type { World } from '../game/world'
import { fakeArt, tank } from './animTestkit'
import { CHAR_PX } from './art'
import { STATE_TICKS } from './animState'
import type { BodyTrack } from './displayBody'
import { isCrash } from './droneCrash'
import { EntityViews } from './sprites'

interface GhostPeek {
  id: number
  start: number
  sprite: Sprite
  body?: BodyTrack
}
const ghostsOf = (v: EntityViews): GhostPeek[] => (v as unknown as { ghosts: GhostPeek[] }).ghosts
const art = fakeArt({}, {}, {}, undefined, CHAR_PX)

interface Run {
  w: World
  m: Entity
  views: EntityViews
  /** Run n ticks, logged as main.ts logs them, without drawing. */
  ticks: (n: number) => void
  /** Draw a frame at the world's tick. */
  draw: (log?: 'log' | 'none') => void
}

/** A mutant shot dead from 4 tiles off: `max` 24 is thrown, 200 topples. */
const start = (max: number, look = art): Run => {
  const w = worldFromRows(walledRoom(24, 10), { seed: 5 })
  const p = tank(w, 6.5, 5.5)
  arm(p, 'rivetDriver')
  const m = spawnNpc(w, 'mutant', 10.5, 5.5)
  m.speed = 0
  m.health!.max = max
  m.health!.hp = 1
  const views = new EntityViews(look, { tumble: true, slam: true })
  views.setLevel(w.level)
  const log = createEventLog()
  // Hold fire long enough to draw a frame 20 ticks before the kill.
  const input = (): Map<number, object> => new Map([[0, w.tick < 24 ? {} : { attack: true, aimX: 1, aimY: 0 }]])
  return {
    w,
    m,
    views,
    ticks: (n) => {
      for (let i = 0; i < n; i++) {
        runTicks(w, input(), 1)
        log.afterTick(w.tick, w.events)
      }
    },
    draw: (l = 'log') => views.update(w.entities, 0.5, w.tick, w.floor, l === 'log' ? log.entries : []),
  }
}

/** The tick the shot kills on. */
const deathTick = (max: number): number => {
  const r = start(max)
  while (r.w.byId.has(r.m.id) && !r.m.dead) r.ticks(1)
  return r.w.tick
}

/** Drawn up to `before` ticks short of the death, then one frame of `gap`. */
const longFrame = (max: number, gap: number, before: number, look = art): Run & { death: number } => {
  const death = deathTick(max)
  const r = start(max, look)
  while (r.w.tick < death - before) {
    r.ticks(1)
    r.draw()
  }
  r.ticks(gap)
  return { ...r, death }
}

const pose = (g: GhostPeek): string => [g.sprite.position.x, g.sprite.position.y, g.sprite.rotation, g.sprite.alpha].join()

describe('a death inside a long frame', () => {
  for (let gap = 7; gap <= 20; gap++) {
    it(`${gap} ticks in one frame, the kill on its first, middle and last tick: the thrown body is where a smooth run shows it`, () => {
      for (const before of [1, Math.ceil(gap / 2), gap]) {
        const r = longFrame(24, gap, before)
        r.draw()
        const g = ghostsOf(r.views)
        expect(g.map((x) => x.id)).toEqual([r.m.id])
        expect(g[0].start).toBe(r.death)
        expect(g[0].body).toBeDefined()
        const smooth = start(24)
        while (smooth.w.tick < r.w.tick) {
          smooth.ticks(1)
          smooth.draw()
        }
        expect(pose(g[0])).toBe(pose(ghostsOf(smooth.views)[0]))
      }
    })
  }

  it('a topple is still seen: from the death tick when recent, from a third of the way in when it is older', () => {
    const late = STATE_TICKS.death / 3
    for (let gap = 7; gap <= 20; gap++) {
      for (const before of [1, gap - 2, gap]) {
        const r = longFrame(200, gap, before)
        r.draw()
        const [g] = ghostsOf(r.views)
        expect(g.body).toBeUndefined()
        expect(g.start).toBe(Math.max(r.death, r.w.tick - late))
        expect(g.sprite.alpha).toBeGreaterThan(0.5)
        // Then it runs out as any topple does.
        for (let i = 0; i < STATE_TICKS.death; i++) {
          r.ticks(1)
          r.draw()
        }
        expect(ghostsOf(r.views)).toHaveLength(0)
        expect(g.sprite.destroyed).toBe(true)
      }
    }
  })

  it('a death log that lags the snapshot (a client): the ghost starts now, it is not skipped', () => {
    const r = longFrame(200, 12, 6)
    r.draw('none')
    expect(ghostsOf(r.views).map((g) => g.start)).toEqual([r.w.tick])
  })

  it('a ghost already falling survives a long frame', () => {
    const r = longFrame(24, 1, 1)
    r.draw()
    const [g] = ghostsOf(r.views)
    r.ticks(20)
    r.draw()
    expect(ghostsOf(r.views)).toEqual([g])
    expect(g.sprite.destroyed).toBe(false)
  })

  it('nobody died: a long frame makes no ghost', () => {
    const r = start(24)
    r.draw()
    const quiet = deathTick(24) - 1 - r.w.tick
    expect(quiet).toBeGreaterThan(6)
    r.ticks(quiet)
    r.draw()
    expect(ghostsOf(r.views)).toHaveLength(0)
  })
})

describe('a shot drone and a long frame', () => {
  const drones = fakeArt({ mutant: {} }, {}, { mutant: 'spore-drone' }, undefined, CHAR_PX)

  for (const gap of [7, 12, 20, 40]) {
    it(`${gap} ticks in one frame: shot inside it, it crashes where a smooth run shows it`, () => {
      for (const before of [1, Math.min(gap, 20)]) {
        const r = longFrame(24, gap, before, drones)
        r.draw()
        const [g] = ghostsOf(r.views)
        expect(g.body && isCrash(g.body)).toBe(true)
        const smooth = start(24, drones)
        while (smooth.w.tick < r.w.tick) {
          smooth.ticks(1)
          smooth.draw()
        }
        // Past its landing a late ghost starts on the settled wreck.
        if (r.w.tick - r.death <= g.body!.settle) expect(pose(g)).toBe(pose(ghostsOf(smooth.views)[0]))
        else expect(g.start).toBe(r.w.tick - g.body!.settle)
      }
    })

    it(`${gap} ticks in one frame: a wreck already on the floor is still there, on the same spot`, () => {
      const r = longFrame(24, 1, 1, drones)
      r.draw()
      const [g] = ghostsOf(r.views)
      while (r.w.tick < g.start + g.body!.settle + 2) {
        r.ticks(1)
        r.draw()
      }
      const at = pose(g)
      r.ticks(gap)
      r.draw()
      expect(ghostsOf(r.views)).toEqual([g])
      expect(pose(g)).toBe(at)
    })
  }

  it('a floor change still sweeps the wreck away', () => {
    const r = longFrame(24, 7, 3, drones)
    r.draw()
    expect(ghostsOf(r.views)).toHaveLength(1)
    r.views.update([], 0.5, r.w.tick + 7, r.w.floor + 1, [])
    expect(ghostsOf(r.views)).toHaveLength(0)
  })
})

describe('a real scene cut still cuts', () => {
  /** A falling ghost on screen, then the cut; the views must drop both it and
   * the mutant that vanished with the old scene. */
  const falling = (): Run => {
    const r = longFrame(24, 1, 1)
    spawnNpc(r.w, 'mutant', 15.5, 7.5)
    r.draw()
    expect(ghostsOf(r.views)).toHaveLength(1)
    return r
  }

  for (const gap of [1, 7, 20]) {
    it(`a floor change ${gap} ticks on: no ghosts`, () => {
      const r = falling()
      const [g] = ghostsOf(r.views)
      const next = worldFromRows(walledRoom(24, 10), { seed: 6 })
      const p = tank(next, 3.5, 3.5)
      r.views.setLevel(next.level)
      r.views.update([p], 0.5, r.w.tick + gap, r.w.floor + 1, [])
      expect(ghostsOf(r.views)).toHaveLength(0)
      expect(g.sprite.destroyed).toBe(true)
    })

    it(`a replay seek ${gap} ticks FORWARD on the same floor (another world object): no ghosts`, () => {
      const r = falling()
      const saved = serializeWorld(r.w)
      const w = deserializeWorld(saved)
      w.entities = w.entities.filter((e) => e.playerCtl)
      r.views.setLevel(w.level)
      r.views.update(w.entities, 0.5, r.w.tick + gap, w.floor, [])
      expect(ghostsOf(r.views)).toHaveLength(0)
      // And it is a cut once: the next kill in the new world is a death.
      const m = spawnNpc(w, 'mutant', 15.5, 7.5)
      r.views.setLevel(w.level)
      r.views.update(w.entities, 0.5, r.w.tick + gap + 1, w.floor, [])
      r.views.update(w.entities.filter((e) => e !== m), 0.5, r.w.tick + gap + 2, w.floor, [])
      expect(ghostsOf(r.views).map((g) => g.id)).toEqual([m.id])
    })
  }

  it('a tick that went backwards (restart, rewind) on the same level: no ghosts', () => {
    const r = falling()
    r.views.update([], 0.5, r.w.tick - 1, r.w.floor, [])
    expect(ghostsOf(r.views)).toHaveLength(0)
  })

  it('a gap past the event log (a client back from a long stall): no ghosts', () => {
    const r = falling()
    r.views.update([], 0.5, r.w.tick + 61, r.w.floor, [])
    expect(ghostsOf(r.views)).toHaveLength(0)
  })
})
