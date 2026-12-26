import { describe, expect, it } from 'vitest'
import { isSolidTile } from '../game/levelgen/level'
import { emptyInput, type InputCmd } from '../game/types'
import type { InputSource } from '../input/input'
import { frameMessage } from '../net/framing/chunkedStream'
import { encodeJson } from '../net/framing/codec'
import { encodeSnapshot, type WireEntity } from '../net/protocol/messages'
import { MsgType, type PeerId, type Transport, type TransportEvent } from '../net/types'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'

/**
 * TWEENING REMOTE ENTITIES.
 *
 * Snapshots are 10 Hz against a 30 Hz sim, so for two ticks out of every three
 * the client is easing toward a target it already reached. Easing a fixed
 * fraction of that sawtooth error draws a sawtooth SPEED — measured on a REAL
 * host/client pair over a clean link with zero packet loss, a teammate walking
 * at a constant 4.50 tiles/s was drawn at 7.16 -> 3.94 -> 2.17 -> 7.16 tiles/s,
 * a 3.3x pulse at 10 Hz. Packet loss compounds it into a stall-then-dart
 * (0.38 tiles/s, then 12.44).
 *
 * These tests measure what a PLAYER SEES: the per-tick displacement of the
 * remote sprite, which is what the renderer turns into apparent speed
 * (`sprites.ts` draws `prevPos + (pos - prevPos) * alpha`, so sub-tick alpha
 * subdivides these segments but cannot remove a discontinuity between them).
 * Asserting on positional error alone would pass while the screen jerks: the
 * lag here is a steady ~0.5 tiles in BOTH the good and the bad case.
 *
 * Every test below was watched go RED against the pre-fix client (a fixed
 * 0.45-per-tick ease toward the last known position, no projection) — see the
 * `expected pre-fix` note on each.
 */

// --- harness ----------------------------------------------------------------

class Hub {
  hostTransport: Transport
  private hostHandler: ((e: TransportEvent) => void) | null = null
  private centrals = new Map<PeerId, (bytes: Uint8Array) => void>()

  constructor() {
    this.hostTransport = {
      role: 'host',
      medium: 'local',
      maxPacket: 180,
      start: async () => {},
      stop: async () => {},
      sendPacket: (peer: PeerId, bytes: Uint8Array) => Promise.resolve().then(() => this.centrals.get(peer)?.(bytes)),
      on: (h) => {
        this.hostHandler = h
        return () => {}
      },
      peers: () => [...this.centrals.keys()],
    }
  }

  addClient(name: string, input: InputSource): ClientHandle {
    const peer: PeerId = `central-${this.centrals.size + 1}`
    let clientHandler: ((e: TransportEvent) => void) | null = null
    const deliver = (bytes: Uint8Array): void => {
      void Promise.resolve().then(() => clientHandler?.({ type: 'data', peer: 'host', bytes }))
    }
    this.centrals.set(peer, deliver)
    const clientTransport: Transport = {
      role: 'client',
      maxPacket: 180,
      medium: 'local',
      start: async () => {},
      stop: async () => {},
      sendPacket: (_p: PeerId, bytes: Uint8Array) => Promise.resolve().then(() => this.hostHandler?.({ type: 'data', peer, bytes })),
      on: (h) => {
        clientHandler = h
        return () => {}
      },
      peers: () => ['host'],
    }
    const session = new NetClientSession(name, input, clientTransport)
    return {
      session,
      connect: () => {
        void Promise.resolve().then(() => this.hostHandler?.({ type: 'peerConnected', peer }))
        void Promise.resolve().then(() => clientHandler?.({ type: 'peerConnected', peer: 'host' }))
      },
      inject: (msg: Uint8Array) => {
        for (const pkt of frameMessage(msg, 180)) deliver(pkt)
      },
    }
  }
}

interface ClientHandle {
  session: NetClientSession
  connect: () => void
  inject: (msg: Uint8Array) => void
}

const stubInput = (cmd: Partial<InputCmd> = {}): InputSource => ({ sample: () => ({ ...emptyInput(), ...cmd }) })

const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0))
}

const SIM_HZ = 30
/** Well clear of any id the generator hands out, so injected snapshots cannot
 * collide with a real entity. */
const REMOTE = 60001

const wire = (id: number, x: number, y: number, archetype = 'player'): WireEntity => ({
  id,
  archetype,
  x,
  y,
  facing: 0,
  hpPct: 1,
  flags: 0,
})

interface Rig {
  bob: ClientHandle
  /** Deliver one snapshot carrying the client's own avatar plus `others`. */
  send: (tick: number, others: WireEntity[]) => Promise<void>
  /** Advance `n` client ticks, returning the remote sprite's drawn position after each. */
  run: (n: number, id?: number) => { x: number; y: number }[]
  selfId: number
  selfPos: { x: number; y: number }
}

const rig = async (seed = 4242): Promise<Rig> => {
  const hub = new Hub()
  const host = new NetHostSession(seed, 'Alice', stubInput(), hub.hostTransport)
  const bob = hub.addClient('Bob', stubInput())
  await host.start()
  await bob.session.start()
  bob.connect()
  await flush()
  host.beginGame()
  await flush()
  const selfId = host.peersBySlot.get(1)!.entityId!
  const avatar = host.world.byId.get(selfId)!
  const selfPos = { x: avatar.pos.x, y: avatar.pos.y }
  // The real host is no longer needed: every snapshot below is hand-built so the
  // target sequence is exact and the test cannot flake on host-side pathing.
  return {
    bob,
    selfId,
    selfPos,
    send: async (tick, others) => {
      bob.inject(
        encodeSnapshot({
          tick,
          floor: 1,
          alarm: 0,
          epoch: 0, lastInputSeq: 0,
          entities: [wire(selfId, selfPos.x, selfPos.y), ...others],
        }),
      )
      await flush()
    },
    run: (n, id = REMOTE) => {
      const out: { x: number; y: number }[] = []
      for (let i = 0; i < n; i++) {
        bob.session.tick()
        const e = bob.session.renderView().entities.find((x) => x.id === id)
        out.push(e ? { x: e.pos.x, y: e.pos.y } : { x: NaN, y: NaN })
      }
      return out
    },
  }
}

/** Apparent on-screen speed, tiles/s, from consecutive drawn positions. */
const speeds = (pts: { x: number; y: number }[]): number[] => {
  const out: number[] = []
  for (let i = 1; i < pts.length; i++) out.push(Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y) * SIM_HZ)
  return out
}

// --- tests ------------------------------------------------------------------

describe('remote entities are drawn at a steady speed on a CLEAN link', () => {
  /**
   * The headline case, and the one that is NOT about packet loss: every snapshot
   * arrives, and the pre-fix client still drew a 3.3x speed pulse at 10 Hz.
   *
   * expected pre-fix: speeds cycle ~7.2 / ~4.0 / ~2.2 tiles/s, so both the
   * spread assertion (3.3 > 1.5) and the per-tick band assertion fail.
   */
  it('draws a constant-velocity walker at a constant speed', async () => {
    const r = await rig()
    const TRUE = 4.5 // tiles/s, the player walk speed (netClient stepSelf)
    const per = TRUE / SIM_HZ // tiles per tick
    let x = 20
    await r.send(3, [wire(REMOTE, x, 20)])
    r.run(3)
    // Ten snapshot intervals of dead-straight walking.
    const drawn: { x: number; y: number }[] = []
    for (let s = 2; s <= 11; s++) {
      x += per * 3
      await r.send(s * 3, [wire(REMOTE, x, 20)])
      drawn.push(...r.run(3))
    }
    const sp = speeds(drawn.slice(6)) // discard the first two intervals of warm-up
    const spread = Math.max(...sp) / Math.min(...sp)
    expect(spread).toBeLessThan(1.5)
    for (const v of sp) expect(v).toBeGreaterThan(TRUE * 0.75)
    for (const v of sp) expect(v).toBeLessThan(TRUE * 1.25)
  })

  /**
   * The sprite must also END UP in roughly the right place — a filter that is
   * smooth because it ignores the snapshots would pass the test above.
   *
   * expected pre-fix: PASSES (lag is ~0.5 tiles either way). This is the control
   * that stops the suite from rewarding smoothness bought with lag, and it is
   * why the speed assertions above are the ones that carry the fix.
   */
  it('still tracks the authoritative position (smoothness is not bought with lag)', async () => {
    const r = await rig()
    const per = 4.5 / SIM_HZ
    let x = 20
    await r.send(3, [wire(REMOTE, x, 20)])
    r.run(3)
    let last: { x: number; y: number } = { x, y: 20 }
    for (let s = 2; s <= 11; s++) {
      x += per * 3
      await r.send(s * 3, [wire(REMOTE, x, 20)])
      last = r.run(3).at(-1)!
    }
    expect(Math.abs(last.x - x)).toBeLessThan(0.75)
  })
})

describe('a DROPPED snapshot degrades gracefully', () => {
  /**
   * One snapshot lost = a 200 ms gap, which is ~9% of intervals at 5% BLE packet
   * loss (a snapshot is 2 packets, and losing either loses the message).
   *
   * expected pre-fix: the sprite coasts to a near standstill against the stale
   * target (min ~0.9 tiles/s here) and then darts (max ~11 tiles/s), so both
   * bounds fail.
   */
  it('does not stall then dart across a 200 ms gap', async () => {
    const r = await rig()
    const TRUE = 4.5
    const per = TRUE / SIM_HZ
    let x = 20
    await r.send(3, [wire(REMOTE, x, 20)])
    r.run(3)
    for (let s = 2; s <= 5; s++) {
      x += per * 3
      await r.send(s * 3, [wire(REMOTE, x, 20)])
      r.run(3)
    }
    // The gap: the host keeps walking, but this snapshot never arrives.
    x += per * 3
    const during = r.run(3)
    // Recovery: the next snapshot lands, carrying two intervals of movement.
    x += per * 3
    await r.send(7 * 3, [wire(REMOTE, x, 20)])
    const after = r.run(3)

    const gapSpeeds = speeds([...during])
    const recoverySpeeds = speeds([during.at(-1)!, ...after])
    // No visible stall: the sprite keeps moving through the gap instead of
    // coasting to a halt against a target it already reached.
    expect(Math.min(...gapSpeeds)).toBeGreaterThan(TRUE * 0.45)
    // No visible dart: it does not lurch to catch up when the snapshot lands.
    expect(Math.max(...recoverySpeeds)).toBeLessThan(TRUE * 1.9)
  })

  /**
   * Projection is capped at PROJECT_CAP_TICKS (150 ms). A link that stops
   * delivering entirely must leave the sprite STANDING STILL, not walking off
   * through the scenery forever.
   *
   * expected pre-fix: PASSES (the pre-fix client never projected at all). This
   * one guards the new code against its own worst failure mode rather than
   * proving the fix, so it is expected to be green on both sides.
   */
  it('freezes rather than running away when snapshots stop entirely', async () => {
    const r = await rig()
    const per = 4.5 / SIM_HZ
    let x = 20
    await r.send(3, [wire(REMOTE, x, 20)])
    r.run(3)
    for (let s = 2; s <= 4; s++) {
      x += per * 3
      await r.send(s * 3, [wire(REMOTE, x, 20)])
      r.run(3)
    }
    const lastTarget = x
    // 90 ticks (3 s) of total silence.
    const quiet = r.run(90)
    const end = quiet.at(-1)!
    // Capped projection is 4.5 ticks of the measured velocity beyond the last
    // snapshot; nothing may carry it further than that.
    expect(end.x - lastTarget).toBeLessThan(per * 4.5 + 0.05)
    expect(end.x).toBeGreaterThan(lastTarget - 0.05)
    // And it must have come to rest, not still be creeping.
    const tail = speeds(quiet.slice(-10))
    expect(Math.max(...tail)).toBeLessThan(0.05)
  })
})

describe('projectiles are exempt from projection', () => {
  /**
   * Thrown items fly at 7-9 tiles/s. Projecting them would slide them fast PAST
   * the impact point. They keep the old constant and no projection, so between
   * long silences their drawn path must be BIT-IDENTICAL to the pre-fix ease.
   *
   * expected pre-fix: PASSES, by construction — that is the point. This test
   * pins projectile behaviour as unchanged, and it fails loudly if someone later
   * folds projectiles into the projected path.
   */
  it('draws a thrown item exactly as the old fixed-0.45 ease did', async () => {
    const r = await rig()
    const per = 8 / SIM_HZ // grenade speed (data/items THROWABLES.grenade)
    let x = 20
    await r.send(3, [wire(REMOTE, x, 20, 'grenade')])
    r.run(3)
    // Reference model: the pre-fix filter, written out longhand. It must chase
    // the QUANTISED target — positions ride a u16 at 1/32-tile precision
    // (`POS_SCALE`), so the client never sees the exact float the host held.
    const q = (v: number): number => Math.round(v * 32) / 32
    let ref = x
    const refPath: number[] = []
    const drawn: { x: number; y: number }[] = []
    for (let s = 2; s <= 6; s++) {
      x += per * 3
      await r.send(s * 3, [wire(REMOTE, x, 20, 'grenade')])
      for (let i = 0; i < 3; i++) {
        ref += (q(x) - ref) * 0.45
        refPath.push(ref)
      }
      drawn.push(...r.run(3))
    }
    drawn.forEach((p, i) => expect(p.x).toBeCloseTo(refPath[i], 9))
  })

  /** A thrown item really does arrive as kind 'projectile' even though its
   * archetype is the bare item id — the exemption keys off `kind`, so if that
   * mapping ever changed the exemption would silently stop applying. */
  it('a thrown grenade arrives as kind projectile, which is what the exemption keys off', async () => {
    const r = await rig()
    await r.send(3, [wire(REMOTE, 20, 20, 'grenade')])
    const e = r.bob.session.renderView().entities.find((x) => x.id === REMOTE)
    expect(e?.kind).toBe('projectile')
  })
})

describe('velocity inference cannot be fooled', () => {
  /**
   * A teleport (respawn, floor change, a host-side shove) is not motion. If its
   * step were treated as a velocity the sprite would be flung across the room at
   * the speed of the teleport.
   *
   * expected pre-fix: PASSES (nothing was ever projected). Guards the new code.
   */
  it('does not project a teleport-sized step as if it were velocity', async () => {
    const r = await rig()
    await r.send(3, [wire(REMOTE, 20, 20)])
    r.run(3)
    // A 9-tile jump in one interval: far beyond SNAP_DIST.
    await r.send(6, [wire(REMOTE, 29, 20)])
    const pts = r.run(6)
    // It lands exactly on the authoritative position and stays there — no
    // inferred 9-tiles-per-interval velocity carrying it onward.
    for (const p of pts) expect(p.x).toBeCloseTo(29, 9)
  })

  /**
   * On first sighting there is only ONE known position, so there is no velocity
   * to infer and nothing may be projected.
   *
   * expected pre-fix: PASSES. Guards the new code against reading uninitialised
   * previous-target state.
   */
  it('does not project an entity it has only seen once', async () => {
    const r = await rig()
    await r.send(3, [wire(REMOTE, 20, 20)])
    const pts = r.run(9)
    for (const p of pts) expect(p.x).toBeCloseTo(20, 9)
    for (const p of pts) expect(p.y).toBeCloseTo(20, 9)
  })
})

describe('a line that STUTTERS tells the same story, only unevenly', () => {
  /**
   * A snapshot says when it was true; when it lands is the line's business. Two
   * that left three ticks apart and landed one apart were read as a teammate
   * running at three times their speed, and the drawing ran on ahead of them, as
   * much as four tiles, then slunk back. By the host's clock they walk.
   */
  const PER = 4.5 / SIM_HZ
  interface Line {
    /** Ticks the nth snapshot spends on the way. */
    trip: (n: number) => number
    lost?: (n: number) => boolean
  }
  /** Host and guest tick together from `from`; `x` is where the walker is at a
   * tick. Returns where they were drawn and where they were. */
  const ride = async (r: Rig, x: (t: number) => number, { trip, lost }: Line, ticks: number, clock = 0) => {
    const due = new Map<number, number[]>()
    for (let n = 1; n * 3 <= ticks; n++) {
      if (lost?.(n)) continue
      const at = n * 3 + trip(n)
      due.set(at, [...(due.get(at) ?? []), n * 3])
    }
    const out: { drawn: number; truth: number }[] = []
    for (let t = 1; t <= ticks; t++) {
      for (const stamp of due.get(t) ?? []) await r.send(clock + stamp, [wire(REMOTE, x(stamp), 20)])
      out.push({ drawn: r.run(1)[0].x, truth: x(t) })
    }
    return out
  }
  const walk = (t: number): number => 20 + PER * t
  const dice = (n: number, sides: number): number => ((n * 48271) % 2147483647) % sides

  it.each<[string, Line]>([
    ['every other snapshot dawdles', { trip: (n) => (n % 2 ? 4 : 1) }],
    ['two land in one tick', { trip: (n) => (n % 2 ? 4 : 1) - (n % 4 === 1 ? 0 : 1) }],
    ['they come in threes', { trip: (n) => [7, 4, 1][n % 3] }],
    ['by the dice', { trip: (n) => 1 + dice(n, 4) }],
    ['by the dice, and one in six lost', { trip: (n) => 1 + dice(n, 4), lost: (n) => n % 6 === 3 }],
  ])('%s: a walker is drawn walking, and never ahead of themselves', async (_name, line) => {
    const seen = (await ride(await rig(), walk, line, 120)).slice(24)
    for (const { drawn, truth } of seen) {
      expect(drawn - truth).toBeLessThan(0.05)
      expect(truth - drawn).toBeLessThan(PER * 11)
    }
    const steps = seen.slice(1).map((p, i) => p.drawn - seen[i].drawn)
    expect(Math.min(...steps), 'never backwards').toBeGreaterThan(0)
    expect(Math.max(...steps)).toBeLessThan(PER * 2)
  })

  it('one who stops dead is not drawn sliding far on, and settles where they stand', async () => {
    const stop = 45
    const seen = await ride(await rig(), (t) => walk(Math.min(t, stop)), { trip: (n) => [7, 4, 1][n % 3] }, 90)
    const at = walk(stop)
    expect(Math.max(...seen.slice(9).map((p) => p.drawn))).toBeLessThan(at + PER * 3)
    expect(Math.abs(seen.at(-1)!.drawn - at)).toBeLessThan(0.04)
  })

  it('a slower line from here on is learnt, not fought', async () => {
    const seen = await ride(await rig(), walk, { trip: (n) => (n < 15 ? 1 : 6) }, 150)
    const steps = seen.slice(100).map((p, i, all) => (i ? p.drawn - all[i - 1].drawn : PER))
    expect(Math.min(...steps)).toBeGreaterThan(PER * 0.8)
    expect(Math.max(...steps)).toBeLessThan(PER * 1.2)
  })

  it('a phone that dozed off for two seconds does not wake to a sprint', async () => {
    const r = await rig()
    await ride(r, walk, { trip: () => 1 }, 60)
    // Sixty ticks of the host's go by without one of ours.
    const seen = await ride(r, (t) => walk(t + 120), { trip: () => 1 }, 60, 120)
    const steps = seen.slice(9).map((p, i, all) => (i ? p.drawn - all[i - 1].drawn : PER))
    expect(Math.max(...steps)).toBeLessThan(PER * 1.5)
    for (const { drawn, truth } of seen.slice(9)) expect(drawn - truth).toBeLessThan(0.05)
  })

  it('a new run, with the host`s clock back at nought, is walked from the first step', async () => {
    const r = await rig()
    await ride(r, walk, { trip: () => 1 }, 90)
    r.bob.inject(encodeJson(MsgType.GameStart, { epoch: 0, seed: 77, players: [], floor: 1 }))
    r.bob.inject(encodeJson(MsgType.Go, { startTick: 0, entityIds: { 1: r.selfId } }))
    await flush()
    const stop = 12
    const seen = await ride(r, (t) => walk(Math.min(t, stop)), { trip: () => 1 }, 30)
    expect(Math.max(...seen.slice(4).map((p) => p.drawn))).toBeLessThan(walk(stop) + PER * 2.5)
  })
})

describe('a long silence, and then somebody is far off', () => {
  /**
   * A roll covers 4.8 tiles in 12 ticks. When the letters of those ticks are
   * lost, the next one has the teammate past SNAP_DIST, and they were put there
   * in one frame, as if they had never been in between. How long the step took is
   * on the letter: at a speed somebody can go, they went.
   */
  const ROLL = 0.4
  /** The first row where `pattern` fits: '.' is open ground, '#' is wall. */
  const ground = (r: Rig, pattern: string): { x: number; y: number } => {
    const { level } = r.bob.session.renderView()
    for (let y = 1; y < level.h - 1; y++)
      for (let x = 1; x + pattern.length < level.w; x++)
        if ([...pattern].every((c, i) => isSolidTile(level, x + i, y) === (c === '#'))) return { x: x + 0.5, y: y + 0.5 }
    throw new Error(`nowhere like ${pattern}`)
  }
  const OPEN = '.'.repeat(11)
  /** Seen standing at tick 6, then nothing until `tick`, when they are `far` on. */
  const leap = async (far: number, tick: number, { pattern = OPEN, archetype = 'player' } = {}) => {
    const r = await rig()
    const { x, y } = ground(r, pattern)
    const at = (d: number) => [wire(REMOTE, x + d, y, archetype)]
    await r.send(3, at(0))
    r.run(3)
    await r.send(6, at(0))
    r.run(tick - 6)
    await r.send(tick, at(far))
    const [first] = r.run(1)
    const e = r.bob.session.renderView().entities.find((q) => q.id === REMOTE)!
    const { kind, prevPos } = e
    const from = prevPos.x - x
    const drawn = [first, ...r.run(13)].map((p) => p.x - x)
    return { kind, from, drawn, steps: drawn.map((d, i) => d - (drawn[i - 1] ?? 0)) }
  }

  it('a teammate who rolled meanwhile is seen to go, not to be gone', async () => {
    const { drawn, steps } = await leap(12 * ROLL, 18)
    expect(Math.max(...steps)).toBeLessThan(0.8)
    expect(Math.min(...steps), 'and never backwards').toBeGreaterThanOrEqual(0)
    expect(drawn.filter((d) => d > 1 && d < 4).length).toBeGreaterThanOrEqual(3)
    expect(drawn[13]).toBeCloseTo(12 * ROLL, 1)
  })

  it('the next letter, midway, does not cut it short', async () => {
    const r = await rig()
    const { x, y } = ground(r, OPEN)
    const drawn: number[] = [0]
    await r.send(3, [wire(REMOTE, x, y)])
    r.run(12)
    for (const [tick, d] of [[15, 4.8], [16, 4.95], [17, 5.1]]) {
      await r.send(tick, [wire(REMOTE, x + d, y)])
      drawn.push(r.run(1)[0].x - x)
    }
    drawn.push(...r.run(12).map((p) => p.x - x))
    expect(Math.max(...drawn.slice(1).map((d, i) => d - drawn[i]))).toBeLessThan(0.8)
    expect(Math.abs(drawn.at(-1)! - 5.1)).toBeLessThan(0.7)
  })

  it('a bullet too: it is seen to fly', async () => {
    const { kind, steps } = await leap(9 * (14 / SIM_HZ), 15, { archetype: 'projectile' })
    expect(kind).toBe('projectile')
    expect(Math.max(...steps)).toBeLessThan(1.2)
    expect(steps.filter((s) => s > 0.4).length).toBeGreaterThanOrEqual(3)
  })

  it.each<[string, number, number, string]>([
    ['faster than anybody goes', 4.8, 9, OPEN],
    ['through a wall', 4, 26, '..#..'],
    ['so far that it would be a sprint', 8, 60, OPEN],
  ])('%s: they are put there at once', async (_name, far, tick, pattern) => {
    const { drawn, steps } = await leap(far, tick, { pattern })
    expect(steps[0]).toBeCloseTo(far, 1)
    for (const d of drawn) expect(d).toBeCloseTo(far, 1)
  })

  it('and whoever is put there does not come sliding in from where they were', async () => {
    const { from, drawn } = await leap(4.8, 9)
    expect(from).toBeCloseTo(drawn[0], 9)
  })
})
