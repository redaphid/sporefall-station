// @vitest-environment happy-dom
//
// The promise a siege shell's mark makes: it lies where the shell will land, it is as
// wide as the blast, it closes on the very frame the blast is shown, and there is
// time to walk out of it. The same on both phones, however late the news.

import { Container, Texture, type Sprite } from 'pixi.js'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { coopRig, FRAME } from '../app/earshotTestkit'
import type { TickEvents } from '../app/eventLog'
import type { Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { spawnNpc } from '../game/populate'
import { deserializeWorld, serializeWorld } from '../game/serialize'
import { LOB_RADIUS, LOB_SPEED } from '../game/systems/groups'
import { loadFixture, runTicks, walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type InputCmd, type SimEvent } from '../game/types'
import type { World } from '../game/world'
import { TILE_PX } from './art'
import { INCOMING, IncomingLayer, markParts, shellAt, tipAt } from './incoming'
import { LANE } from './windupFx'

vi.mock('pixi.js', async (load) => (await import('./rendererTestkit')).fakePixi(await load()))
vi.mock('./themeLoader', async () => (await import('./rendererTestkit')).fakeThemeLoader)

let createRenderer: typeof import('./renderer').createRenderer
beforeAll(async () => {
  history.replaceState(null, '', '?fx=off')
  ;({ createRenderer } = await import('./renderer'))
})
afterEach(() => localStorage.clear())

type Lob = Extract<SimEvent, { type: 'lob' }>
type Boom = Extract<SimEvent, { type: 'explosion' }>
const lobOf = (o: Partial<Lob> = {}): Lob => ({ type: 'lob', entityId: 1, shell: 50, x: 12, y: 3, tx: 5, ty: 6, ticks: 30, ...o })
const playerOf = (w: World): Entity => w.entities.find((e) => e.playerCtl)!
const all = (c: Container): Container[] => [c, ...c.children.flatMap((k) => all(k as Container))]

/** The authored scene (`?play=incoming`), a tick at a time. */
const siege = (o: { ticks: number; cmd?: (w: World, tick: number) => InputCmd; each: (w: World, events: readonly SimEvent[]) => void }): World => {
  const w = loadFixture('incoming')
  for (let i = 0; i < o.ticks; i++) {
    runTicks(w, new Map([[0, o.cmd?.(w, w.tick) ?? emptyInput()]]), 1)
    o.each(w, w.events)
  }
  return w
}

describe('it is drawn where the sim says', () => {
  it('the shell on screen is over the sim’s shell all the way, and lands when and where that does', () => {
    const lobs: { lob: Lob; at: number }[] = []
    const landed: number[] = []
    siege({
      ticks: 330,
      each: (w, events) => {
        for (const e of events) if (e.type === 'lob') lobs.push({ lob: e, at: w.tick })
        for (const { lob, at } of lobs) {
          const body = w.byId.get(lob.shell)
          const seen = shellAt(lob, w.tick - at)
          if (body && !body.dead) expect(Math.hypot(body.pos.x - seen.x, body.pos.y - seen.y), `tick ${w.tick}`).toBeLessThan(0.35)
          const boom = events.find((e): e is Boom => e.type === 'explosion' && Math.hypot(e.x - lob.tx, e.y - lob.ty) < 0.01)
          if (!boom) continue
          landed.push(lob.shell)
          expect(boom.radius).toBe(LOB_RADIUS)
          expect(shellAt(lob, w.tick - at)).toMatchObject({ u: 1, up: 0 })
          expect(shellAt(lob, w.tick - at - 1).u).toBeLessThan(1)
        }
      },
    })
    expect(landed.length).toBeGreaterThanOrEqual(5)
    expect(new Set(landed).size).toBe(landed.length)
  })

  it('goes up and comes down, higher the further it has to go, and always over a wall', () => {
    for (const far of [0, 4, 8, 14]) {
      const lob = lobOf({ x: 2, y: 2, tx: 2 + far, ty: 2 })
      const ups = Array.from({ length: 30 }, (_, i) => shellAt(lob, i).up)
      const top = ups.indexOf(Math.max(...ups))
      expect(ups.slice(0, top + 1)).toEqual([...ups.slice(0, top + 1)].sort((a, b) => a - b))
      expect(ups.slice(top)).toEqual([...ups.slice(top)].sort((a, b) => b - a))
      expect(ups[0]).toBeCloseTo(INCOMING.muzzle, 6)
      expect(ups[29]).toBe(0)
      expect(ups[top]).toBeGreaterThan(1.5)
    }
  })

  it('is nowhere absurd for a shell that is given no time, or asked for early or late', () => {
    for (const ticks of [1, 2, 60]) {
      for (const age of [-5, 0, 0.5, 1, 59, 1e6]) {
        const s = shellAt(lobOf({ ticks }), age)
        for (const v of Object.values(s)) expect(Number.isFinite(v)).toBe(true)
        expect(s.u).toBeGreaterThanOrEqual(0)
        expect(s.u).toBeLessThanOrEqual(1)
        expect(s.up).toBeGreaterThanOrEqual(0)
      }
    }
  })
})

describe('it is as wide as it hurts', () => {
  const { ring, bed, arrow } = markParts(LOB_RADIUS)
  const R = LOB_RADIUS * TILE_PX

  it('the ring runs along the edge all the way round, and never past it', () => {
    for (let a = 0; a < 360; a++) {
      const at = (r: number): [number, number] => [Math.cos((a * Math.PI) / 180) * r, Math.sin((a * Math.PI) / 180) * r]
      expect(ring(...at(R - 0.5))).toBe(true)
      expect(ring(...at(R - INCOMING.ring - 0.5))).toBe(false)
      expect(ring(...at(R + 0.01))).toBe(false)
      expect(bed(...at(R - 0.01))).toBe(true)
      expect(bed(...at(R + 0.01))).toBe(false)
    }
  })

  it('the arrowheads set out from inside the ring, only ever close, and all but touch', () => {
    const tips = Array.from({ length: 60 }, (_, i) => tipAt(LOB_RADIUS, i / 59))
    expect(tips).toEqual([...tips].sort((a, b) => b - a))
    expect(tips[0] + INCOMING.arrow.sweep + INCOMING.arrow.thick).toBeLessThanOrEqual(R - INCOMING.ring + 0.5)
    expect(tips[59]).toBe(INCOMING.gap)
    // It points at the middle: the tip is the end nearest to it.
    expect(arrow(0.5, 0.2)).toBe(true)
    expect(arrow(-0.5, 0.2)).toBe(false)
    expect(arrow(INCOMING.arrow.sweep + 0.5, INCOMING.arrow.half - 0.5)).toBe(true)
  })

  /** Whether the first shell of the scene hurts a body whose near side is `gap`
   * tiles outside its ring. */
  const hurt = (gap: number, angle: number): boolean => {
    let lob: Lob | undefined
    const w = siege({ ticks: 45, each: (_, events) => (lob ??= events.find((e): e is Lob => e.type === 'lob')) })
    const e = spawnNpc(w, 'mutant', 3.5, 3.5)
    e.status = { stun: 0, hitFlashUntil: 0, cloakUntil: 0, ...e.status, sleep: 9000 }
    const away = LOB_RADIUS + gap + e.radius
    e.pos = { x: lob!.tx + Math.cos(angle) * away, y: lob!.ty + Math.sin(angle) * away }
    e.prevPos = { ...e.pos }
    // The player well out of it, so nothing else is going on there.
    playerOf(w).pos = { x: 3.5, y: 14.5 }
    const back = deserializeWorld(serializeWorld(w))
    const hp = back.byId.get(e.id)!.health!.hp
    let boom = false
    while (!boom) {
      runTicks(back, new Map(), 1)
      boom = back.events.some((ev) => ev.type === 'explosion')
    }
    const body = back.byId.get(e.id)
    return !body || !!body.dead || body.health!.hp < hp
  }

  it('whoever the ring touches is hurt, creatures too, and nobody it does not', () => {
    for (const angle of [0.3, 1.8, 3.4, 5]) {
      expect(hurt(-0.05, angle), `touched, at ${angle}`).toBe(true)
      expect(hurt(0.05, angle), `missed, at ${angle}`).toBe(false)
    }
  })
})

describe('there is time to walk out of it', () => {
  /** Health lost to the first volley by somebody who starts to walk `react` ticks
   * after each ring opens, straight away from its middle; or who never does. */
  const lost = (react: number): number => {
    const rings: { lob: Lob; at: number }[] = []
    const w = siege({
      ticks: 110,
      cmd: (now, tick) => {
        const { pos, radius } = playerOf(now)
        const over = rings.filter(({ lob, at }) => tick >= at + react && tick < at + lob.ticks && Math.hypot(pos.x - lob.tx, pos.y - lob.ty) < LOB_RADIUS + radius + 0.1)
        if (over.length === 0) return emptyInput()
        // Out by the short way: straight from the middle of all of them.
        const [mx, my] = [over.reduce((s, r) => s + pos.x - r.lob.tx, 0), over.reduce((s, r) => s + pos.y - r.lob.ty, 0)]
        const d = Math.hypot(mx, my) || 1
        return { ...emptyInput(), moveX: mx / d, moveY: my / d }
      },
      each: (now, events) => {
        for (const e of events) if (e.type === 'lob') rings.push({ lob: e, at: now.tick })
      },
    })
    const p = playerOf(w)
    return p.health!.max - p.health!.hp
  }

  it('stand still and it costs you; walk, even a third of a second late, and it does not', () => {
    expect(lost(Infinity)).toBeGreaterThan(20)
    expect(lost(0)).toBe(0)
    expect(lost(10)).toBe(0)
  })

  it('the shortest flight there is gives longer than the walk from the very middle', () => {
    const w = worldFromRows(walledRoom(20, 9))
    const p = spawnPlayer(w, 0, 4.5, 4.5)
    const from = p.pos.x
    let ticks = 0
    while (Math.abs(p.pos.x - from) <= LOB_RADIUS + p.radius) {
      runTicks(w, new Map([[0, { ...emptyInput(), moveX: 1 }]]), 1)
      ticks++
    }
    expect(ticks).toBeLessThan(18)
    expect(LOB_SPEED).toBeLessThanOrEqual(8) // faster, and the ring is only bad news
  })
})

describe('the layer', () => {
  const stage = () => {
    const root = new Container()
    const layer = new IncomingLayer(root, { shell: () => Texture.WHITE, white: (t) => t }, { floor: -1, sky: 1e6 })
    const log: TickEvents[] = []
    const show = (tick: number, events: SimEvent[] = [], entities: Entity[] = [], cut = false): void => {
      if (events.length > 0) log.push({ tick, events })
      layer.update(entities, log, tick, tick, cut)
    }
    const named = (name: string): Container[] => root.children.filter((c) => c.label === `incoming.${name}`)
    return { root, layer, log, show, named }
  }
  const boom = (lob: Lob): Boom => ({ type: 'explosion', x: lob.tx, y: lob.ty, radius: LOB_RADIUS })

  it('is there from the tick it is fired to the tick it lands, over the spot, and leaves nothing', () => {
    const { root, layer, show, named } = stage()
    const lob = lobOf()
    show(100, [lob])
    expect(layer.holds(lob.shell)).toBe(true)
    for (let t = 101; t < 129; t++) {
      show(t)
      for (const part of ['bed', 'floor', 'over']) expect(named(part).map((c) => [c.x, c.y])).toEqual([[5 * TILE_PX, 6 * TILE_PX]])
    }
    show(129, [boom(lob)])
    expect(root.children).toEqual([])
    expect(layer.holds(lob.shell)).toBe(false)
  })

  it('turns from amber to white-hot for the end of it, the ring and its own shell together', () => {
    const { show, named } = stage()
    const tints = (): Set<number> => {
      const [ring, shell] = ['floor', 'shell'].map((name) => new Set(all(named(name)[0]).filter((c) => c.children.length === 0).map((c) => c.tint as number)))
      expect(shell).toEqual(new Set([...ring, 0xffffff])) // and the shell in its own colours
      return ring
    }
    show(0, [lobOf()])
    expect(tints()).toEqual(new Set([LANE.shade, LANE.lit]))
    show(29 - INCOMING.hotTicks - 1)
    expect(tints()).toEqual(new Set([LANE.shade, LANE.lit]))
    show(29 - INCOMING.hotTicks)
    expect(tints()).toEqual(new Set([LANE.shade, LANE.hot]))
  })

  it('news that comes late, or never: it waits closed for a moment, then goes', () => {
    const { root, show, named } = stage()
    show(0, [lobOf()])
    show(30 + INCOMING.late - 1)
    expect(named('floor')).toHaveLength(1)
    show(30 + INCOMING.late)
    expect(root.children).toEqual([])
  })

  it('several at once: each goes with its own bang, and a bang beside one leaves it alone', () => {
    const { layer, show } = stage()
    const lobs = [lobOf({ shell: 1 }), lobOf({ shell: 2, tx: 5.8 }), lobOf({ shell: 3, tx: 5, ty: 7.2 })]
    show(0, lobs)
    const held = (): number[] => [1, 2, 3].filter((id) => layer.holds(id))
    show(10, [{ type: 'explosion', x: 5.4, y: 6, radius: 2.4 }])
    expect(held()).toEqual([1, 2, 3])
    show(29, [boom(lobs[1])])
    expect(held()).toEqual([1, 3])
    show(29, [boom(lobs[2])])
    expect(held()).toEqual([1])
  })

  it('every bed lies under every ring, the shadow on them, and the shell over all', () => {
    const { show, named } = stage()
    show(0, [lobOf({ shell: 1 }), lobOf({ shell: 2, tx: 6 })])
    const z = (name: string): number[] => named(name).map((c) => c.zIndex)
    expect(Math.max(...z('bed'))).toBeLessThan(Math.min(...z('floor')))
    expect(Math.max(...z('floor'))).toBeLessThan(Math.min(...z('shadow')))
    expect(Math.max(...z('shadow'))).toBeLessThan(0) // under a body at the very top of the map
    expect(Math.max(...z('over'))).toBeLessThan(Math.min(...z('shell')))
  })

  it('shows through fire and spores that stand on it, and otherwise stays under everybody', () => {
    const { show, named } = stage()
    const thing = (kind: string, archetype: string, x: number, o: object = {}): Entity => ({ kind, archetype, pos: { x, y: 6 }, ...o }) as unknown as Entity
    const over = (...on: Entity[]): boolean => {
      show(5, [], on)
      return named('over')[0].visible
    }
    show(0, [lobOf()])
    expect(over()).toBe(false)
    expect(over(thing('npc', 'mutant', 5), thing('prop', 'barrel', 5))).toBe(false)
    expect(over(thing('fire', 'fire', 6.5))).toBe(true)
    expect(over(thing('prop', 'spore', 4))).toBe(true)
    expect(over(thing('fire', 'fire', 9))).toBe(false)
    expect(over(thing('fire', 'fire', 5, { dead: true }))).toBe(false)
  })

  it('is told the same thing twice, and draws it once', () => {
    const { layer, root, log } = stage()
    log.push({ tick: 3, events: [lobOf()] })
    layer.update([], log, 3, 3, false)
    const n = root.children.length
    layer.update([], log, 3, 3.5, false)
    layer.update([], [{ tick: 3, events: [lobOf()] }], 3, 3.5, false) // a view with no log makes a new entry each frame
    expect(root.children).toHaveLength(n)
  })

  it('goes with the floor it was on, and news from the future waits', () => {
    const { root, layer, show, log } = stage()
    show(500, [lobOf()])
    log.length = 0
    log.push({ tick: 501, events: [lobOf({ shell: 77 })] }) // the old run’s, not cleared yet
    layer.update([], log, 2, 2, true)
    expect(root.children).toEqual([])
    expect(layer.holds(77)).toBe(false)
  })

  it('a shell with no time to fly marks nothing', () => {
    const { root, show } = stage()
    show(0, [lobOf({ ticks: 0 }), lobOf({ shell: 51, ticks: -4 }), lobOf({ shell: 52, ticks: NaN })])
    expect(root.children).toEqual([])
  })
})

describe('in the real renderer, on two phones', () => {
  const eye = async (d: Awaited<ReturnType<typeof coopRig>>['host']) => {
    const { app, ...renderer } = await createRenderer(document.body)
    let level: unknown
    let bodies: Container[] = []
    const frames: { mark: number[][]; shell: number; flat: number; alone: number; blast: number[][] }[] = []
    d.readers.push((view) => {
      if (level !== view.level) renderer.setLevel((level = view.level))
      renderer.draw(view, 0, FRAME)
      const on = all(app.stage)
      bodies = on.find((c) => c.label === 'incoming.floor')?.parent?.children ?? bodies
      /** Shells with nobody near enough to be taken for them. */
      const alone = view.entities.filter((e) => e.archetype === 'grenade' && !view.entities.some((o) => o !== e && Math.hypot(o.pos.x - e.pos.x, o.pos.y - e.pos.y) < 2))
      frames.push({
        mark: on.filter((c) => c.label === 'incoming.floor').map((c) => [c.x, c.y]),
        shell: on.filter((c) => c.label === 'incoming.shell').length,
        // The sim's shell, drawn sliding along the floor as it used to be.
        flat: alone.filter((e) => bodies.some((c) => !c.label.startsWith('incoming') && Math.hypot(c.x / TILE_PX - e.pos.x, c.y / TILE_PX - e.pos.y) < 0.6)).length,
        alone: alone.length,
        blast: on.filter((c) => (c as Sprite).texture?.label === 'blast').map((c) => [c.x, c.y]),
      })
    })
    return frames
  }
  /** The scene with nobody in it yet: each phone brings its own diver. */
  const hall = (): World => {
    const w = loadFixture('incoming')
    const p = playerOf(w)
    w.level.spawn = { ...p.pos }
    w.entities.splice(w.entities.indexOf(p), 1)
    w.byId.delete(p.id)
    return w
  }
  const run = async (lag: number) => {
    const rig = await coopRig({ makeWorld: hall })
    const self = playerOf(rig.hostSession.world)
    for (const g of rig.hostSession.world.groups!.list) g.targetId = self.id
    const lobs = new Set<SimEvent>()
    rig.host.readers.push((view) => view.eventLog?.forEach(({ events }) => events.forEach((e) => e.type === 'lob' && lobs.add(e))))
    const [host, guest] = [await eye(rig.host), await eye(rig.guest)]
    await rig.play({ frames: 260, lag: () => lag })
    return { shots: lobs.size, host, guest }
  }

  it.each([0, 5, 14])('the news %i frames late: both see every ring, in the same places, and each gives way to its blast on one frame', async (lag) => {
    const { shots, host, guest } = await run(lag)
    const spots = (frames: typeof host): string[] => [...new Set(frames.flatMap((f) => f.mark.map(String)))]
    expect(shots).toBeGreaterThanOrEqual(2)
    expect(spots(host)).toHaveLength(shots)
    for (const frames of [host, guest]) {
      expect(spots(frames)).toEqual(spots(host))
      for (const spot of spots(frames)) {
        const seen = frames.flatMap((f, i) => (f.mark.map(String).includes(spot) ? [i] : []))
        const [first, last] = [seen[0], seen[seen.length - 1]]
        expect(seen, spot).toHaveLength(last - first + 1) // it never blinks
        expect(last - first, spot).toBeGreaterThanOrEqual(24 * 2 - 4) // drawn frames: two to a tick
        if (last === frames.length - 1) continue
        expect(frames[last].blast.map(String), spot).not.toContain(spot)
        expect(frames[last + 1].blast.map(String), spot).toContain(spot)
      }
      expect(frames.map((f) => f.shell)).toEqual(frames.map((f) => f.mark.length))
      expect(frames.filter((f) => f.alone > 0).length).toBeGreaterThan(20)
    }
    expect(Math.max(...host.map((f) => f.flat))).toBe(0)
    // A guest may see a shell a frame or two before it is told whose it is.
    expect(guest.filter((f) => f.flat > 0).length).toBeLessThanOrEqual(lag)
  })
})
