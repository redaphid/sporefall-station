// @vitest-environment happy-dom
//
// The renderer's ears, on both phones: sparks and shake, sound, the motor, the
// blackout, the shockwave shader, the lockpick ring and the raid tells. A host
// and a guest live through the same fight in the real sessions and the real
// GameRenderer, and the ledger counts what each ear was handed. A phone that
// stutters owes its player the same fight as one that does not.

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  coopRig,
  createLedger,
  createStamper,
  device,
  FRAME,
  ONCE_EACH,
  tally,
  type CoopRig,
  type CoopRigOptions,
  type Device,
  type Ledger,
} from '../app/earshotTestkit'
import { HostSession } from '../app/hostSession'
import type { RenderView } from '../app/session'
import { startStateReplay } from '../app/stateReplay'
import { captureState, StateRing } from '../debug/stateLink'
import { spawnPlayer } from '../game/player'
import { makeEntity, type Entity } from '../game/entity'
import { spawnNpc } from '../game/populate'
import { deserializeWorld } from '../game/serialize'
import { spawnRaid } from '../game/systems/groups'
import { arm, walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type InputCmd, type SimEvent } from '../game/types'
import { addEntity, tickWorld, type World } from '../game/world'
import type { InputSource } from '../input/input'
import { fakeArt, shown, type Frame as SpriteFrame } from './animTestkit'
import { HITSTOP_MAX } from './juice'
import { EntityViews } from './sprites'

const EARS = ['juice', 'sound', 'haptics', 'dark wing', 'distortion', 'pick ring', 'raid tells', 'minds'] as const
type Ear = (typeof EARS)[number]

/** The ledger of whichever renderer is drawing now, and its dark wing. */
const now = vi.hoisted((): { hear: (ear: string, events: readonly unknown[]) => void; dark: unknown } => ({ hear: () => {}, dark: null }))
/** `events`, telling the ledger of each one the reader actually takes. */
const counted = vi.hoisted(() => (ear: string, events: readonly unknown[]): never[] => {
  const out = [...events] as never[]
  out[Symbol.iterator] = function* () {
    for (const e of events) {
      now.hear(ear, [e])
      yield e as never
    }
  } as never
  return out
})

vi.mock('pixi.js', async (load) => (await import('./rendererTestkit')).fakePixi(await load()))
vi.mock('./themeLoader', async () => (await import('./rendererTestkit')).fakeThemeLoader)
vi.mock('./juice', async (load) => {
  const real = await load<typeof import('./juice')>()
  return { ...real, shakeForEvent: (ev: SimEvent, self: boolean) => (now.hear('juice', [ev]), real.shakeForEvent(ev, self)) }
})
vi.mock('./sound', () => ({
  Sound: class {
    mute() {}
    shots() {}
    handle(events: readonly SimEvent[]): void {
      now.hear('sound', events)
    }
  },
}))
vi.mock('./haptics', async (load) => ({
  ...(await load<typeof import('./haptics')>()),
  createHaptics: () => ({ handle: (events: readonly SimEvent[]) => now.hear('haptics', events) }),
}))
vi.mock('./complexLook', async (load) => {
  const real = await load<typeof import('./complexLook')>()
  return { ...real, updateDarkWing: (d: never, events: never[], t: number) => (now.hear('dark wing', events), (now.dark = real.updateDarkWing(d, events, t))) }
})
vi.mock('./distortion', async (load) => {
  const real = await load<typeof import('./distortion')>()
  return { ...real, specsForEvents: (events: never[], t: number) => (now.hear('distortion', events), real.specsForEvents(events, t)) }
})
vi.mock('./pickModel', async (load) => {
  const real = await load<typeof import('./pickModel')>()
  return {
    ...real,
    createPickTracker: () => {
      const t = real.createPickTracker()
      return { update: (v: RenderView) => t.update({ ...v, events: counted('pick ring', v.events) }) }
    },
  }
})
vi.mock('./groupFxModel', async (load) => {
  const real = await load<typeof import('./groupFxModel')>()
  return {
    ...real,
    createGroupFxTracker: () => {
      const t = real.createGroupFxTracker()
      return { update: (v: RenderView, minds: Parameters<typeof t.update>[1]) => t.update({ ...v, events: counted('raid tells', v.events) }, minds) }
    },
  }
})
vi.mock('./minds', async (load) => {
  const real = await load<typeof import('./minds')>()
  return {
    ...real,
    createMinds: () => {
      const m = real.createMinds()
      return { ...m, update: (v: RenderView) => m.update({ ...v, events: counted('minds', v.events) }) }
    },
  }
})

let createRenderer: typeof import('./renderer').createRenderer
beforeAll(async () => {
  history.replaceState(null, '', '?fx=off')
  ;({ createRenderer } = await import('./renderer'))
})
afterEach(() => vi.restoreAllMocks())

/** The real renderer drawing a device's frames, and what each ear took. */
const drawOn = async (dev: Device) => {
  const ears = Object.fromEntries(EARS.map((e) => [e, createLedger()])) as Record<Ear, Ledger>
  const renderer = await createRenderer(document.body)
  let level: RenderView['level'] | undefined
  dev.readers.push((view) => {
    now.hear = (ear, events) => ears[ear as Ear].hear(events as SimEvent[])
    if (view.level !== level) renderer.setLevel((level = view.level))
    renderer.draw(view, 0.5, FRAME)
  })
  return { renderer, tally: (sent: readonly number[]) => Object.fromEntries(EARS.map((e) => [e, tally(sent, ears[e])])) }
}

const EVERY_EAR = Object.fromEntries(EARS.map((e) => [e, ONCE_EACH]))
/** Who has the whole station in the phone, alone or as the host, need not be told which wing
 * is dark: it looks (app/reelLight.test.ts). Every other ear is as good as a guest's. */
const EVERY_EAR_AT_HOME = { ...EVERY_EAR, 'dark wing': expect.anything() }

/** Holds the middle of the room and empties a phosphor hose, sweeping. */
const gunner = (): InputSource => {
  let t = 0
  return {
    sample: (): InputCmd => {
      const a = (t++ / 45) * Math.PI
      return { ...emptyInput(), attack: true, aimX: Math.cos(a), aimY: Math.sin(a) }
    },
  }
}

const mutants = (w: World): World => {
  for (let i = 0; i < 12; i++) {
    const m = spawnNpc(w, 'mutant', 4.5 + (i % 6) * 4, i < 6 ? 3.5 : 16.5)
    m.health!.hp = m.health!.max = 200
  }
  return w
}
const brawl = (seed: number): World => mutants(worldFromRows(walledRoom(30, 20), { seed }))

/** Nobody in this fight gets to lie down. */
const gunUp = (e: World['entities'][number]): void => {
  arm(e, 'phosphorHose')
  e.health!.hp = e.health!.max = 1_000_000
}

const fight = async (opts: CoopRigOptions = {}) => {
  const rig = await coopRig({ makeWorld: brawl, hostInput: gunner(), ...opts })
  const { self } = rig.hostSession
  gunUp(self)
  if (opts.makeWorld !== undefined || !('makeWorld' in opts)) self.pos = { x: 14.5, y: 9.5 }
  return { rig, host: await drawOn(rig.host), guest: await drawOn(rig.guest) }
}

/** A frame every `n` ticks. */
const everyTicks = (n: number) => (i: number): boolean => i % (2 * n) === 0
/** Packets bunch up and spread out, and never swap places. */
const jitter = (i: number): number => (i * 7919) % 5

describe('one fight, two phones: every ear hears every event once', () => {
  it.each([
    ['two frames to a tick', {}],
    ['two ticks to a frame', { hostDraws: everyTicks(2), guestDraws: everyTicks(2) }],
    ['three ticks to a frame, on the host alone', { hostDraws: everyTicks(3) }],
    ['three ticks to a frame, on the guest alone', { guestDraws: everyTicks(3) }],
    ['seven ticks to a frame', { hostDraws: everyTicks(7), guestDraws: everyTicks(7) }],
    ['a stall every half second', { hostDraws: (i: number) => i % 30 >= 13, guestDraws: (i: number) => (i + 9) % 30 >= 13 }],
  ])('%s', async (_name, play) => {
    const { rig, host, guest } = await fight()
    await rig.play({ frames: 600, lag: jitter, ...play })
    expect(rig.sent.length).toBeGreaterThan(200)
    expect(host.tally(rig.sent)).toEqual(EVERY_EAR_AT_HOME)
    expect(guest.tally(rig.sent)).toEqual(EVERY_EAR)
  })

  it('through blast after blast, each one holding the actors still', async () => {
    const { rig, host, guest } = await fight()
    const boom = (): SimEvent => ({ type: 'explosion', x: 9, y: 9, radius: 2 })
    await rig.play({ frames: 240, before: (i) => i % 8 === 0 && rig.ring(boom()), hostDraws: everyTicks(2) })
    expect(host.tally(rig.sent)).toEqual(EVERY_EAR_AT_HOME)
    expect(guest.tally(rig.sent)).toEqual(EVERY_EAR)
  })

  it('down the stairs of a whole floor and into the next run', async () => {
    const { rig, host, guest } = await fight({ makeWorld: undefined })
    const w = (): World => rig.hostSession.world
    await rig.play({ frames: 60, hostDraws: everyTicks(3) })
    w().mission.exitUnlocked = true
    const { exit } = w().level
    rig.hostSession.self.pos = { x: exit.x + 0.5, y: exit.y + 0.5 }
    rig.hostSession.self.prevPos = { ...rig.hostSession.self.pos }
    await rig.play({ frames: 60, hostDraws: everyTicks(3) })
    expect(w().floor).toBe(2)
    rig.hostSession.restart(99)
    gunUp(rig.hostSession.self)
    await rig.play({ frames: 120, hostDraws: everyTicks(3) })
    expect(w().floor).toBe(1)
    expect(host.tally(rig.sent)).toEqual(EVERY_EAR_AT_HOME)
    expect(guest.tally(rig.sent)).toEqual(EVERY_EAR)
  })
})

describe('a wing that loses power', () => {
  it('goes dark on the guest`s screen in the second run as it did in the first, and comes back on time', async () => {
    const { rig, guest } = await fight({ hostInput: undefined })
    const tick = async (n: number): Promise<void> => {
      for (let i = 0; i < n; i++) {
        rig.host.frame(2 * FRAME)
        await rig.deliver()
        rig.guest.frame(2 * FRAME)
      }
    }
    for (const run of ['first', 'second']) {
      await tick(200)
      const until = rig.hostSession.world.tick + 40
      rig.ring({ type: 'lightsOut', wing: 2, until, x: 1, y: 1, w: 8, h: 8 })
      await tick(20)
      expect(now.dark, `${run} run, power out`).toMatchObject({ wing: 2 })
      await tick(30)
      expect(now.dark, `${run} run, power back`).toBeNull()
      rig.hostSession.restart()
    }
    expect(guest.tally(rig.sent)).toEqual(EVERY_EAR)
  })
})

describe('one phone, playing alone', () => {
  const solo = (session: HostSession, replay?: Parameters<typeof device>[1]) => {
    const { stamp, made } = createStamper()
    return { made, dev: device(session, { ...replay, made: stamp }) }
  }
  const alone = (): HostSession => {
    const s = new HostSession(1, gunner())
    s.world = brawl(1)
    s.self = spawnPlayer(s.world, 0, 14.5, 9.5)
    gunUp(s.self)
    return s
  }

  it('a pause in the middle of a slow fight repeats nothing', async () => {
    const s = alone()
    const { dev, made } = solo(s)
    const ears = await drawOn(dev)
    for (let i = 0; i < 90; i++) {
      s.isPaused = i % 30 >= 20
      dev.frame(3 * FRAME * 2)
    }
    expect(made.length).toBeGreaterThan(40)
    expect(ears.tally(made)).toEqual(EVERY_EAR_AT_HOME)
  })

  it('a shared moment, replayed on a slow phone, is heard in full, and so is what comes after', async () => {
    const w = alone().world
    const ring = new StateRing(w, 20)
    const inputs = gunner()
    for (let i = 0; i < 90; i++) {
      const cmd = new Map([[0, inputs.sample()]])
      tickWorld(w, cmd)
      ring.observe(w, cmd)
    }
    const payload = JSON.parse(JSON.stringify(captureState(w, {}, ring.rewind()))) as ReturnType<typeof captureState>
    const s = new HostSession(1, gunner())
    s.world = deserializeWorld(payload.rewind!.world)
    s.self = s.world.entities.find((e) => e.playerCtl)!
    let ok: boolean | undefined
    const replay = startStateReplay(payload, () => s.world, document.body, (check) => (ok = check.ok))
    const { dev, made } = solo(s, { replay })
    const ears = await drawOn(dev)
    for (let i = 0; i < 60; i++) dev.frame(4 * FRAME)
    expect(ok).toBe(true)
    expect(made.length).toBeGreaterThan(20)
    expect(ears.tally(made)).toEqual(EVERY_EAR_AT_HOME)
  })
})

describe('a lob that lands between two frames of one tick', () => {
  const siege = (seed: number): World => worldFromRows(walledRoom(44, 30), { seed, floor: 4 })
  /** 8 attack frames at the default tpf of 2. */
  const CLIP = 16

  it('swings the gun on the guest`s screen once for every shell the host fires', async () => {
    const rig: CoopRig = await coopRig({ makeWorld: siege })
    const w = rig.hostSession.world
    gunUp(rig.hostSession.self)
    rig.hostSession.self.pos = { x: 8.5, y: 15.5 }
    const guestBody = w.byId.get(rig.hostSession.peersBySlot.get(1)!.entityId!)!
    guestBody.pos = { x: 20.5, y: 15.5 }
    guestBody.health!.hp = guestBody.health!.max = 1_000_000
    spawnRaid(w, 'siege', { x: 30.5, y: 15.5 }, rig.hostSession.self)
    const gun = w.entities.find((e) => e.archetype === 'lobber')!

    const views = new EntityViews(fakeArt({ lobber: { attack: 8 } }), { tumble: false })
    views.setLevel(w.level)
    const swings: number[] = []
    let last = ''
    rig.guest.readers.push((view) => {
      views.update(view.entities, 0.5, view.tick, view.floor, view.eventLog)
      const v = (views as unknown as { views: Map<number, { sprite: { texture: { label?: string } } }> }).views.get(gun.id)
      const clip = v ? shown({ tex: v.sprite.texture.label ?? '' } as SpriteFrame) : ''
      if (clip === 'attack.0' && last !== 'attack.0') swings.push(view.tick)
      last = clip
    })
    let shells = 0
    rig.guest.frame(FRAME) // half a tick in: from here the first frame of a pair ticks
    for (let t = 0; t < 400; t++) {
      rig.guest.frame(FRAME)
      const { tick } = rig.guestSession.peekView()
      rig.host.frame(2 * FRAME)
      shells += w.events.filter((e) => e.type === 'lob' && e.entityId === gun.id).length
      await rig.deliver()
      rig.guest.frame(FRAME)
      expect(rig.guestSession.peekView().tick, 'the packet lands inside the tick').toBe(tick)
    }
    for (let t = 0; t < CLIP; t++) rig.guest.frame(FRAME)
    expect(shells).toBeGreaterThan(2)
    expect(swings).toHaveLength(shells)
  })
})

describe('ten ticks of blasts that waited on the radio and landed together', () => {
  it('are each heard once, and shake and freeze the guest no longer than they did the host', async () => {
    const calm = (seed: number): World => worldFromRows(walledRoom(30, 20), { seed, hostile: false })
    const { rig, host, guest } = await fight({ makeWorld: calm, hostInput: undefined, radio: 244 })
    const shaken = (r: typeof host): number => (r.renderer.camera as unknown as { shakeMag: number }).shakeMag
    const moved = vi.spyOn(EntityViews.prototype, 'update')
    const frame = (dev: Device, r: typeof host) => {
      moved.mockClear()
      dev.frame(FRAME)
      return { still: moved.mock.calls.length === 0, shake: shaken(r) }
    }
    rig.guest.frame(2 * FRAME)
    const onHost = Array.from({ length: 60 }, (_, i) => {
      if (i % 2 === 0 && i < 20) rig.ring({ type: 'explosion', x: 9, y: 9, radius: 2 })
      return frame(rig.host, host)
    })
    await rig.deliver()
    const onGuest = Array.from({ length: 60 }, () => frame(rig.guest, guest))
    const still = (fs: typeof onHost): number => fs.filter((f) => f.still).length
    const worst = (fs: typeof onHost): number => Math.max(...fs.map((f) => f.shake))

    expect(rig.sent.length).toBeGreaterThanOrEqual(10)
    expect(guest.tally(rig.sent)).toEqual(EVERY_EAR)
    expect(still(onGuest)).toBeGreaterThan(0)
    expect(still(onGuest)).toBeLessThanOrEqual(HITSTOP_MAX)
    expect(still(onGuest)).toBeLessThan(still(onHost))
    expect(worst(onGuest)).toBeLessThanOrEqual(worst(onHost))
  })
})

describe('a slow frame is no heavier than the tick it stands for', () => {
  /** Eight blasts, one a tick, drawn `ticks` to a frame: the hardest jolt the
   * camera got from one frame, and how long the actors then stood still. */
  const jolt = async (ticks: number): Promise<{ jolt: number; still: number }> => {
    const { rig, host } = await fight({ makeWorld: (seed) => worldFromRows(walledRoom(30, 20), { seed, hostile: false }), hostInput: undefined })
    const { camera } = host.renderer
    const shake = vi.spyOn(camera, 'shake')
    const moved = vi.spyOn(EntityViews.prototype, 'update')
    let blasts = 0
    rig.hostSession.onTickInputs = () => {
      if (blasts++ < 8) rig.ring({ type: 'explosion', x: 9, y: 9, radius: 2 })
    }
    const out = { jolt: 0, still: 0 }
    for (let t = 0; t < 32; t += ticks) {
      shake.mockClear()
      moved.mockClear()
      rig.host.frame(2 * ticks * FRAME)
      out.jolt = Math.max(out.jolt, shake.mock.calls.reduce((sum, [m]) => sum + m, 0))
      if (moved.mock.calls.length === 0) out.still++
    }
    return out
  }

  it('eight ticks of blasts in one frame jolt the camera like one blast', async () => {
    const one = await jolt(1)
    const eight = await jolt(8)
    expect(one.jolt).toBeCloseTo(0.28)
    expect(eight.jolt).toBeCloseTo(one.jolt)
    expect(eight.still).toBeLessThan(HITSTOP_MAX)
  })
})

describe('the freeze on a heavy hit holds the hit, not the moment before it', () => {
  /** A room with one mutant in it, and `grenades` at its feet, each this many
   * ticks from going off. Draws a frame every `rate` ticks (0.5 is 60 a second)
   * and says whether the actors were drawn on it and the mutant stood lit. */
  const blast = async (rate: number, grenades: readonly number[] = [4]) => {
    const { rig } = await fight({ makeWorld: (seed) => worldFromRows(walledRoom(30, 20), { seed, hostile: false }), hostInput: undefined })
    const w = rig.hostSession.world
    rig.hostSession.self.pos = { x: 25.5, y: 15.5 }
    const m = spawnNpc(w, 'mutant', 9.5, 9.5)
    m.speed = 0
    m.health!.hp = m.health!.max = 10_000
    rig.host.frame(2 * FRAME)
    for (const ttl of grenades) {
      const g = addEntity(w, makeEntity('projectile', 'grenade', 9.5, 9.5, 0.15))
      g.projectile = { ownerId: 0, damage: 0, ttl, arc: true, explode: { radius: 2, damage: 30 } } as NonNullable<Entity['projectile']>
    }
    const drew = vi.spyOn(EntityViews.prototype, 'update')
    const frames: { tick: number; bang: boolean; drawn: boolean; lit: boolean }[] = []
    let heard = w.tick
    for (let f = 0; f < 60; f++) {
      drew.mockClear()
      rig.host.frame(2 * rate * FRAME)
      const views = drew.mock.contexts.at(-1) as unknown as { views: Map<number, { flashing: boolean }> } | undefined
      const last = frames.at(-1)
      const bang = rig.host.log.entries.some((e) => e.tick > heard && e.events.some((ev) => ev.type === 'explosion'))
      heard = w.tick
      frames.push({ tick: w.tick, bang, drawn: !!views, lit: views ? !!views.views.get(m.id)?.flashing : !!last?.lit })
    }
    return frames
  }

  it('draws the frame the blast lands on, stands still for five, and moves on', async () => {
    const frames = await blast(0.5)
    const at = frames.findIndex((f) => f.bang)
    expect(at).toBeGreaterThan(0)
    expect(frames.slice(at - 1, at + 8).map((f) => (f.drawn ? 'drawn' : 'held'))).toEqual(['drawn', 'drawn', 'held', 'held', 'held', 'held', 'held', 'drawn', 'drawn'])
    expect(frames.filter((f) => !f.drawn)).toHaveLength(5)
  })

  it.each([
    [60, 0.5],
    [30, 1],
    [20, 1.5],
  ])('at %i frames a second, whoever the blast caught is lit from the frame it lands', async (_fps, rate) => {
    const frames = await blast(rate)
    const at = frames.findIndex((f) => f.bang)
    expect(frames[at - 1].lit).toBe(false)
    expect(frames[at].lit).toBe(true)
    expect(frames.at(-1)!.lit, 'and not for ever').toBe(false)
  })

  it('a second blast inside the freeze is shown too, and nobody stands still for longer than the limit', async () => {
    const frames = await blast(0.5, [4, 5, 6])
    const bangs = frames.filter((f) => f.bang)
    expect(bangs).toHaveLength(3)
    expect(bangs.every((f) => f.drawn)).toBe(true)
    let run = 0
    for (const f of frames) {
      run = f.drawn ? 0 : run + 1
      expect(run).toBeLessThanOrEqual(HITSTOP_MAX)
    }
  })

  it('whoever takes a heavy blow sees it land on themselves, not three frames later', async () => {
    const { rig } = await fight({ makeWorld: (seed) => worldFromRows(walledRoom(30, 20), { seed, hostile: false }), hostInput: undefined })
    const { self, world: w } = rig.hostSession
    self.health = { hp: 10_000, max: 10_000, iframes: 0 }
    rig.host.frame(2 * FRAME)
    const shell = addEntity(w, makeEntity('projectile', 'projectile', self.pos.x, self.pos.y, 0.15))
    shell.projectile = { ownerId: 0, damage: 40, ttl: 30 }
    const drew = vi.spyOn(EntityViews.prototype, 'update')
    /** What the picture on screen says, held or drawn, from the blow on. */
    const screen: string[] = []
    let lit = false
    for (let f = 0; f < 12; f++) {
      drew.mockClear()
      rig.host.frame(FRAME)
      const views = drew.mock.contexts.at(-1) as unknown as { views: Map<number, { flashing: boolean }> } | undefined
      if (views) lit = !!views.views.get(self.id)?.flashing
      if (self.health.hp < 10_000) screen.push(`${views ? 'drawn' : 'held'}${lit ? ' lit' : ''}`)
    }
    expect(self.health.hp).toBe(9_960)
    expect(screen.slice(0, 5)).toEqual(['drawn lit', 'held lit', 'held lit', 'held lit', 'drawn'])
  })
})
