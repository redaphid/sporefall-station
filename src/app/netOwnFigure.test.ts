// Two people run the same corridor, one of them down a bad line. The one on the
// bad line used to arrive in pieces.
//
// A real host and a real friend, on a real floor with nobody else on it. What is
// measured is the friend's own figure on their own phone, frame by frame, the
// way it is drawn: how far it is from where the host has it, and how far it
// jumps. Nothing here may change what the host decides.

import { describe, expect, it } from 'vitest'
import type { Entity } from '../game/entity'
import { isSolidTile, type Level } from '../game/levelgen/level'
import { spawnNpc } from '../game/populate'
import { floorDraftOffer } from '../game/systems/draft'
import { circleOverlapsTile } from '../game/systems/movement'
import { spawnObject } from '../game/systems/objects'
import { ROLL_SPEED, ROLL_TICKS } from '../game/systems/roll'
import { emptyInput, SIM_DT, type InputCmd } from '../game/types'
import { createWorld, type World } from '../game/world'
import { selectAim } from '../input/aim'
import type { Transport, TransportEvent } from '../net/types'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'

const SEED = 3
const WALK = 4.5 * SIM_DT
const ROLL = ROLL_SPEED * SIM_DT
/** What the wire itself loses: it says where you are to 1/32 of a tile, and a
 * guess that close to what it says is as good as what it says. */
const ROUNDING = 0.07

const settle = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r))
}

/** Each way, in 60ths of a second. A lost letter is one off the unreliable lane. */
interface Line {
  lag: number
  jitter: number
  loss: number
}
const CLEAN: Line = { lag: 1, jitter: 0, loss: 0 }
const BAD: Line = { lag: 5, jitter: 5, loss: 0.08 }
const SLOW: Line = { lag: 9, jitter: 6, loss: 0 }

/** Everybody else goes home, and takes the doors along. */
const empty = (w: World): void => {
  w.entities = w.entities.filter((e) => e.playerCtl)
  w.byId.clear()
  for (const e of w.entities) w.byId.set(e.id, e)
}

/** The middle of the widest open ground on the floor, and how far it reaches. */
const clearing = (level: Level): { x: number; y: number; reach: number } => {
  let best = { x: 0, y: 0, reach: 0 }
  const open = (x: number, y: number, r: number): boolean => {
    for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) if (isSolidTile(level, x + i, y + j)) return false
    return true
  }
  for (let y = 0; y < level.h; y++) {
    for (let x = 0; x < level.w; x++) {
      let reach = 0
      while (open(x, y, reach + 1)) reach++
      if (reach > best.reach && open(x, y, 0)) best = { x: x + 0.5, y: y + 0.5, reach }
    }
  }
  return best
}

/** Gaps in a wall one tile wide, with room to walk up to them and on. */
const doorways = (level: Level): [number, number][] => {
  const solid = (x: number, y: number): boolean => isSolidTile(level, x, y)
  const gaps: [number, number][] = []
  for (let y = 4; y < level.h - 4; y++)
    for (let x = 4; x < 60; x++) {
      const clear = [-3, -2, -1, 1, 2, 3].every((j) => !solid(x, y + j)) && [1, 2].every((i) => !solid(x - i, y + 1) && !solid(x - i, y + 2))
      if (!solid(x, y) && solid(x - 1, y) && solid(x + 1, y) && clear) gaps.push([x, y])
    }
  return gaps
}

/** As a real pad sends it: with no aim of its own, it aims where it walks. */
const pressed = (keys: Partial<InputCmd>): InputCmd => {
  const cmd = { ...emptyInput(), aimX: 0, aimY: 0, ...keys }
  const aim = selectAim(cmd.moveX, cmd.moveY, cmd.aimX, cmd.aimY)
  return { ...cmd, aimX: aim.x, aimY: aim.y }
}

/** `keys` is what the friend presses, by the tick of their own phone. */
const corridor = async (line: Line, keys: (tick: number) => Partial<InputCmd> = () => ({}), luck = 1) => {
  let dice = luck
  const roll = (): number => (dice = (dice * 1664525 + 1013904223) >>> 0) / 2 ** 32
  let now = 0
  let running = false
  let dead = false
  let stalled = 0
  let tick = 0
  let posted = 0
  const air: { at: number; n: number; up: boolean; e: TransportEvent }[] = []
  const lastTrain = [0, 0]
  let toHost: (e: TransportEvent) => void = () => {}
  let toFriend: (e: TransportEvent) => void = () => {}
  /** The limits here were measured with a letter on the state of things every half
   * second. Now it goes when there is something to say. The die is thrown for it all the
   * same, or the weather would be another one from the first letter that stays at home. */
  let told = false
  const weather = (): void => {
    if (running && !told && host.world.tick % 15 === 0) roll()
    told = false
  }
  const post = (up: boolean, bytes: Uint8Array, datagram: boolean): void => {
    told ||= new TextDecoder().decode(bytes).includes('"missionText"')
    if (datagram && running && (dead || roll() < line.loss)) return
    let at = now + (running ? line.lag + Math.floor(roll() * (line.jitter + 1)) : 0)
    if (!datagram) at = lastTrain[+up] = Math.max(at, lastTrain[+up])
    air.push({ at, n: posted++, up, e: { type: 'data', peer: up ? 'friend' : 'host', bytes: bytes.slice(), datagram } })
  }
  const wire = (role: 'host' | 'client'): Transport => ({
    role,
    medium: 'online',
    maxPacket: 1200,
    start: async () => {},
    stop: async () => {},
    sendPacket: async (_p, bytes) => post(role === 'client', bytes, false),
    sendDatagram: (_p, bytes) => (post(role === 'client', bytes, true), true),
    on: (h) => {
      if (role === 'host') toHost = h
      else toFriend = h
      return () => {}
    },
    peers: () => [role === 'host' ? 'friend' : 'host'],
  })
  const deliver = async (): Promise<void> => {
    for (;;) {
      await settle()
      const due = air.filter((p) => p.at <= now).sort((a, b) => a.at - b.at || a.n - b.n)
      if (due.length === 0) return
      for (const p of due) {
        air.splice(air.indexOf(p), 1)
        ;(p.up ? toHost : toFriend)(p.e)
      }
    }
  }
  const host = new NetHostSession(SEED, 'Host', { sample: emptyInput }, wire('host'), 'casual')
  const friend = new NetClientSession('Friend', { sample: () => pressed(running ? keys(tick) : {}) }, wire('client'))
  await host.start()
  await friend.start()
  toHost({ type: 'peerConnected', peer: 'friend' })
  toFriend({ type: 'peerConnected', peer: 'host' })
  await deliver()
  host.beginGame()
  empty(host.world)
  await deliver()
  const level = host.world.level
  const ground = clearing(level)
  const [hostBody, body] = host.world.entities
  const place = (e: Entity, x: number, y: number): void => {
    e.pos.x = e.prevPos.x = x
    e.pos.y = e.prevPos.y = y
  }
  place(hostBody, ground.x, ground.y - ground.reach + 1)
  place(body, ground.x, ground.y)
  for (let i = 0; i < 12; i++) {
    host.tick()
    await deliver()
    friend.tick()
    await deliver()
  }
  running = true

  const own = (): Entity => friend.peekView().self!
  const drawn: { x: number; y: number }[] = []
  const tumbling: boolean[] = []
  /** Whole ticks; the two phones' clocks run half a tick apart. */
  const play = async (ticks: number, each?: () => void): Promise<void> => {
    for (let i = 0; i < ticks * 2; i++) {
      now++
      if (i % 2 === 1) {
        host.tick()
        weather()
      }
      await deliver()
      if (i % 2 === 0 && stalled-- <= 0) {
        friend.tick()
        tick++
      }
      const s = own()
      const part = (i % 2) / 2
      drawn.push({ x: s.prevPos.x + (s.pos.x - s.prevPos.x) * part, y: s.prevPos.y + (s.pos.y - s.prevPos.y) * part })
      tumbling.push((s.playerCtl!.roll?.untilTick ?? 0) > friend.peekView().tick)
      each?.()
    }
  }
  return {
    host,
    friend,
    level,
    ground,
    body,
    mate: hostBody,
    /** Anything on the floor, as the friend sees it. */
    shown: (id: number): Entity => friend.peekView().entities.find((e) => e.id === id)!,
    own,
    play,
    place,
    tumbling,
    gap: () => Math.hypot(own().pos.x - body.pos.x, own().pos.y - body.pos.y),
    /** The size of each drawn step since the last call, in tiles per frame. */
    strides: (): number[] => {
      const all = drawn.splice(0, drawn.length - 1)
      all.push(drawn[0])
      return all.slice(1).map((p, i) => Math.hypot(p.x - all[i].x, p.y - all[i].y))
    },
    cut: (yes: boolean) => void (dead = yes),
    /** The friend's phone misses this many ticks. */
    stall: (ticks: number) => void (stalled = ticks),
  }
}

const biggest = (steps: number[]): number => Math.max(...steps)
/** How deep two bodies are in one another. */
const inside = (a: Entity, b: Entity, girth: number): number => Math.max(0, girth - Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y))
const round = (n: number): number => Math.round(n * 1e6) / 1e6
/** Round and round on the clearing, a new way every `every` ticks. */
const about = (every: number) => (t: number) => {
  const a = Math.floor(t / every) * 2.4
  return { moveX: Math.cos(a), moveY: Math.sin(a) }
}

describe('a shove', () => {
  for (const [name, line] of [['clean', CLEAN], ['bad', BAD]] as const) {
    it(`on a ${name} line is felt, not kept: the friend slides to where they really are, and stands still`, async () => {
      for (let way = 0; way < 8; way++) {
        const p = await corridor(line, undefined, 7 + way)
        await p.play(20)
        const a = (way * Math.PI) / 4
        p.body.vel = { x: Math.cos(a) * 5, y: Math.sin(a) * 5 }
        await p.play(6)
        p.strides()
        expect(Math.hypot(p.body.pos.x - p.ground.x, p.body.pos.y - p.ground.y)).toBeGreaterThan(0.35)
        await p.play(30)
        expect(p.gap(), `shoved ${way}/8 round`).toBeLessThan(ROUNDING)
        expect(biggest(p.strides())).toBeLessThan(WALK)
        await p.play(15)
        expect(biggest(p.strides()), 'no shuffling afterwards').toBe(0)
      }
    })
  }

  it('as they walk is folded into the walk', async () => {
    const p = await corridor(CLEAN, () => ({ moveX: 1 }))
    p.place(p.body, p.ground.x - p.ground.reach + 1, p.ground.y)
    await p.play(12)
    p.strides()
    p.body.vel = { x: 0, y: 5 }
    await p.play(60)
    expect(biggest(p.strides())).toBeLessThan((WALK / 2) * 1.7)
    expect(Math.abs(p.own().pos.y - p.body.pos.y)).toBeLessThan(0.08)
  })

  it('never puts them in a wall on the way back', async () => {
    // Every corner of the clearing's edge: a wall beside them, then shoved along
    // it, off it, and into it.
    const p = await corridor(CLEAN)
    const spots: [number, number][] = []
    for (let y = 1; y < p.level.h - 1; y++)
      for (let x = 1; x < 60; x++) {
        const walls = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([i, j]) => isSolidTile(p.level, x + i, y + j)).length
        if (!isSolidTile(p.level, x, y) && walls === 1 && isSolidTile(p.level, x + 1, y + 1)) spots.push([x + 0.5, y + 0.5])
      }
    expect(spots.length).toBeGreaterThan(20)
    for (const [i, [x, y]] of spots.slice(0, 24).entries()) {
      p.place(p.body, x, y)
      await p.play(16)
      const a = i * 2.4
      p.body.vel = { x: Math.cos(a) * 6, y: Math.sin(a) * 6 }
      await p.play(40, () => {
        const { pos, radius } = p.own()
        for (let ty = Math.floor(pos.y - radius); ty <= Math.floor(pos.y + radius); ty++)
          for (let tx = Math.floor(pos.x - radius); tx <= Math.floor(pos.x + radius); tx++)
            if (isSolidTile(p.level, tx, ty)) expect(circleOverlapsTile(pos.x, pos.y, radius, tx, ty), `in the wall at ${pos.x},${pos.y}`).toBe(false)
      })
      expect(p.gap(), `spot ${x},${y}`).toBeLessThan(ROUNDING)
    }
  })

  it('in a doorway goes round the jamb with them, not through it or against it', async () => {
    for (const line of [CLEAN, BAD]) {
      const p = await corridor(line)
      for (const [i, [x, y]] of doorways(p.level).slice(0, 4).entries()) {
        for (const [dx, dy] of [[4, 5], [-4, 5], [5, -4], [0, 6]]) {
          p.place(p.body, x + 0.5, y + 0.5)
          await p.play(25)
          p.body.vel = { x: dx, y: dy }
          p.strides()
          await p.play(40)
          expect(p.gap(), `door ${i}, thrown ${dx},${dy}`).toBeLessThan(ROUNDING)
          expect(biggest(p.strides())).toBeLessThan(WALK * 1.5)
        }
      }
    }
  })

  it('against the frame of a doorway they are walking into carries them round it, on both phones alike', async () => {
    for (const line of [CLEAN, BAD]) {
      let push = { moveX: 0, moveY: 0 }
      const p = await corridor(line, () => push)
      for (const [i, [x, y]] of doorways(p.level).slice(0, 4).entries()) {
        for (const side of [0, 1]) {
          push = { moveX: 0, moveY: 0 }
          p.place(p.body, x + 0.5, y + 2.4)
          await p.play(25)
          p.strides()
          p.friend.predictionCorrections = 0
          // At the frame, a hair inside its corner, as a thumb in a hurry would.
          const a = Math.atan2(-1.4, side ? 0.4 : -0.4)
          push = { moveX: Math.cos(a), moveY: Math.sin(a) }
          await p.play(30)
          push = { moveX: 0, moveY: 0 }
          await p.play(25)
          const at = `door ${i}, corner ${side}`
          expect(p.body.pos.y, `${at}: through it`).toBeLessThan(y + 1)
          expect(p.own().pos.y, `${at}: on their own phone too`).toBeLessThan(y + 1)
          expect(p.gap(), at).toBeLessThan(ROUNDING)
          expect(biggest(p.strides()), at).toBeLessThan(WALK * 1.1)
          if (line === CLEAN) expect(p.friend.predictionCorrections, at).toBe(0)
        }
      }
    }
  })

  it('that leaves a wall between them and themselves does not leave them pushing at it', async () => {
    const p = await corridor(CLEAN)
    let walls = 0
    for (let x = 2; x < p.level.w - 2 && walls < 6; x++) {
      const y = Math.floor(p.ground.y)
      const [here, wall, there] = [x - 1, x, x + 1].map((i) => isSolidTile(p.level, i, y))
      if (here || !wall || there) continue
      walls++
      p.place(p.body, x - 0.5, y + 0.5)
      await p.play(12)
      p.place(p.body, x + 1.5, y + 0.5)
      await p.play(20)
      expect(p.gap(), `wall at ${x}`).toBeLessThan(ROUNDING)
    }
    expect(walls).toBeGreaterThan(1)
  })

  it('across the room is a jump, not a slide through everything between', async () => {
    const p = await corridor(CLEAN)
    await p.play(10)
    p.place(p.body, p.ground.x + 6, p.ground.y)
    p.strides()
    await p.play(8)
    expect(p.gap()).toBeLessThan(ROUNDING)
    expect(p.friend.predictionCorrections, 'one wrong guess, counted once').toBe(1)
    expect(p.strides().filter((s) => s > 0).length).toBeLessThanOrEqual(2)
  })
})

describe('walking', () => {
  it('on a clean line is every step alike, round every corner, and stops when you do', async () => {
    for (const stop of [60, 61]) {
      const p = await corridor(CLEAN, (t) => (t < stop ? about(13)(t) : {}))
      p.friend.predictionCorrections = 0
      await p.play(stop)
      // A corner cut between two frames is shorter; no step is ever longer.
      const steps = p.strides().slice(2)
      expect(biggest(steps)).toBeLessThan(WALK / 2 + 1e-6)
      expect(steps.filter((s) => round(s) < round(WALK / 2)).length).toBeLessThanOrEqual(Math.floor(stop / 13))
      await p.play(20)
      expect(p.strides().slice(2).every((s) => s === 0), 'not one hair further').toBe(true)
      expect(p.gap()).toBeLessThan(ROUNDING)
      expect(p.friend.predictionCorrections).toBe(0)
    }
  })

  it('on a bad line never lurches', async () => {
    for (let luck = 1; luck <= 4; luck++) {
      const p = await corridor(BAD, about(20), luck)
      await p.play(30)
      p.strides()
      await p.play(300)
      expect(biggest(p.strides()), `luck ${luck}`).toBeLessThan(WALK * 1.25)
    }
  })

  it('takes a small gap in its stride', async () => {
    const p = await corridor(CLEAN, () => ({ moveX: 1 }))
    p.place(p.body, p.ground.x - p.ground.reach + 1, p.ground.y)
    await p.play(20)
    p.body.pos.y += 0.1
    p.strides()
    await p.play(30)
    expect(biggest(p.strides().map((s) => Math.abs(s - WALK / 2)))).toBeLessThan(WALK / 100)
    expect(Math.abs(p.own().pos.y - p.body.pos.y)).toBeLessThan(ROUNDING)
  })

  it('goes on evenly after their phone has stood still for half a second', async () => {
    for (const line of [CLEAN, BAD]) {
      const p = await corridor(line, (t) => (t < 72 ? { moveX: 1 } : {}))
      p.place(p.body, p.ground.x - p.ground.reach + 1, p.ground.y)
      await p.play(30)
      p.stall(15)
      p.strides()
      await p.play(39)
      expect(biggest(p.strides())).toBeLessThan(WALK * 2)
      expect(p.own().pos.x, 'a step ahead of the host again').toBeGreaterThan(p.body.pos.x)
      await p.play(50)
      expect(p.gap()).toBeLessThan(ROUNDING)
    }
  })

  // The wire rounds whoever touches a wall into it, and from in there there was
  // no walking along it: they stood, and were thrown, and stood.
  it('with a shoulder to any wall slides along it like the host does', async () => {
    const along: [string, number, number][] = [['north', 0.6, -0.8], ['south', -0.6, 0.8], ['west', -0.8, 0.6], ['east', 0.8, -0.6]]
    for (const line of [CLEAN, BAD]) {
      for (const [wall, moveX, moveY] of along) {
        const p = await corridor(line, () => ({ moveX, moveY }))
        const [dx, dy] = Math.abs(moveX) > Math.abs(moveY) ? [Math.sign(moveX), 0] : [0, Math.sign(moveY)]
        const [cx, cy] = [Math.floor(p.ground.x), Math.floor(p.ground.y)]
        let to = 1
        while (!isSolidTile(p.level, cx + dx * to, cy + dy * to)) to++
        const flush = to - 0.5 - p.body.radius - 1e-4
        p.place(p.host.world.entities.find((e) => e !== p.body)!, p.ground.x, p.ground.y)
        p.place(p.body, p.ground.x + dx * flush - moveX * 5 * (1 - Math.abs(dx)), p.ground.y + dy * flush - moveY * 5 * (1 - Math.abs(dy)))
        await p.play(20)
        p.strides()
        await p.play(40)
        const steps = p.strides()
        const pace = (WALK / 2) * 0.6
        expect(Math.max(...steps.map((s) => Math.abs(s - pace))), `${wall} wall, ${line === BAD ? 'bad' : 'clean'} line`).toBeLessThan(line === BAD ? pace * 0.75 : 1e-6)
      }
    }
  })

  it('through a doorway on a bad line is not held at the jamb', async () => {
    // Up beside the door and round into it, a little early or a little late.
    const gaps = doorways(createWorld(SEED, 1).level)
    expect(gaps.length).toBeGreaterThan(2)
    let through = 0
    for (const [i, [x, y]] of gaps.slice(0, 8).entries()) {
      const p = await corridor(BAD, (t) => (t < 25 || t > 60 ? {} : { moveX: 0.6, moveY: -0.8 }), i + 1)
      p.place(p.body, x - 0.9, y + 2)
      await p.play(22)
      const walked: { x: number; y: number }[] = []
      const seen: { x: number; y: number }[] = []
      await p.play(70, () => {
        walked.push({ ...p.body.pos })
        seen.push({ ...p.own().pos })
      })
      const astray = seen.map((s) => Math.min(...walked.map((h) => Math.hypot(h.x - s.x, h.y - s.y))))
      expect(biggest(astray), `off the path they really took, by the door at ${x},${y}`).toBeLessThan(0.5)
      expect(p.gap()).toBeLessThan(ROUNDING)
      if (p.body.pos.y < y) through++
    }
    expect(through).toBeGreaterThan(1)
  })
})

describe('somebody in the way', () => {
  const things: [string, number, (p: Awaited<ReturnType<typeof corridor>>, x: number, y: number) => Entity][] = [
    ['a crate', 0.75, (p, x, y) => spawnObject(p.host.world, 'crate', x - 0.5, y - 0.5)],
    ['a teammate who will not budge', 0.7, (p, x, y) => (p.place(p.mate, x, y), p.mate)],
    ['a spire', 0.7, (p, x, y) => {
      const spire = spawnNpc(p.host.world, 'hivespire', x, y)
      delete spire.ai // it only has to stand there
      spire.hive = { nextSpawnAt: Infinity, nextSpreadAt: Infinity, children: [] }
      return spire
    }],
  ]
  for (const [what, girth, put] of things)
    for (const [name, line] of [['clean', CLEAN], ['bad', BAD]] as const)
      it(`${what}, on a ${name} line, is leaned on and not stood in`, async () => {
        for (let way = 0; way < 4; way++) {
          const a = (way * Math.PI) / 2
          const p = await corridor(line, (t) => (t >= 30 && t < 160 ? { moveX: Math.cos(a), moveY: Math.sin(a) } : {}), 40 + way)
          const thing = put(p, p.ground.x + Math.cos(a) * 1.6, p.ground.y + Math.sin(a) * 1.6)
          let [theirs, mine] = [0, 0]
          await p.play(160, () => {
            theirs = Math.max(theirs, inside(p.body, thing, girth))
            const seen = p.shown(thing.id)
            if (seen) mine = Math.max(mine, inside(p.own(), seen, girth))
          })
          expect(theirs, 'they did meet').toBeGreaterThan(0.1)
          expect(mine, `way ${way}, the host had them ${theirs} deep`).toBeLessThan(theirs + 0.2)
          expect(biggest(p.strides()), `way ${way}`).toBeLessThan(WALK * 0.9)
          await p.play(40)
          const seen = p.shown(thing.id)
          expect(p.gap(), `way ${way}, at rest`).toBeLessThan(ROUNDING)
          expect(Math.hypot(seen.pos.x - thing.pos.x, seen.pos.y - thing.pos.y), `way ${way}, at rest`).toBeLessThan(ROUNDING)
        }
      })

  it('goes along when shoved, on the friend’s own screen, from the first push', async () => {
    const p = await corridor(CLEAN, (t) => (t >= 20 ? { moveX: 1 } : {}))
    const crate = spawnObject(p.host.world, 'crate', p.ground.x + 0.3, p.ground.y - 0.5)
    let [before, moved] = [0, 0]
    await p.play(50, () => {
      const seen = p.shown(crate.id)
      if (!seen || moved || seen.pos.x < p.ground.x + 0.8 + ROUNDING) return
      moved = 1
      before = crate.pos.x - (p.ground.x + 0.8)
    })
    expect(moved).toBe(1)
    expect(before, 'the host had hardly heard of it').toBeLessThan(0.1)
  })

  it('left where it is, it stays there, give or take a hand’s breadth', async () => {
    for (let luck = 1; luck <= 6; luck++) {
      const p = await corridor(BAD, (t) => (t < 20 ? {} : t < 80 ? { moveX: 1 } : { moveX: -1 }), luck)
      const crate = spawnObject(p.host.world, 'crate', p.ground.x + 0.6, p.ground.y - 0.5)
      const at: number[] = []
      await p.play(120, () => void at.push(p.shown(crate.id)?.pos.x ?? 0))
      expect(crate.pos.x).toBeGreaterThan(p.ground.x + 3)
      expect(Math.max(...at), `luck ${luck}`).toBeLessThan(crate.pos.x + 0.2)
      expect(Math.max(...at.slice(1).map((x, i) => at[i] - x)), `luck ${luck}`).toBeLessThan(WALK)
      expect(Math.abs(at[at.length - 1] - crate.pos.x), `luck ${luck}`).toBeLessThan(ROUNDING)
    }
  })

  it('gone in a puff of splinters lets them walk on without a lurch', async () => {
    for (const line of [CLEAN, BAD]) {
      const p = await corridor(line, (t) => (t >= 10 ? { moveX: -1 } : {}), 3)
      const crate = spawnObject(p.host.world, 'crate', p.ground.x - 2, p.ground.y - 0.5)
      await p.play(30)
      p.strides()
      crate.dead = true
      await p.play(20)
      expect(biggest(p.strides())).toBeLessThan(WALK * 0.95)
      await p.play(1)
      expect(p.own().pos.x).toBeLessThan(p.ground.x - 2)
    }
  })
})

describe('in single file', () => {
  /** The host walks on ahead for `ticks`, the way `way` says, a body's length and
   * a bit in front of a friend who does as they do. */
  const march = async (line: Line, luck: number, ticks: number, way: (t: number) => number, friendsWay = way) => {
    const p = await corridor(line, (t) => ({ moveX: friendsWay(t) }), luck)
    p.place(p.body, p.ground.x - p.ground.reach, p.ground.y)
    p.place(p.mate, p.ground.x - p.ground.reach + 1.15, p.ground.y)
    const at: { deep: number; ahead: number; x: number; own: number }[] = []
    let frame = 0
    await p.play(ticks, () => {
      const seen = p.shown(p.mate.id)
      at.push({ deep: inside(p.own(), seen, 0.7), ahead: seen.pos.x - p.mate.pos.x, x: seen.pos.x, own: p.own().pos.x })
      if (++frame % 2 === 0) p.place(p.mate, p.mate.pos.x + WALK * way(frame / 2), p.mate.pos.y)
    })
    return at.slice(24)
  }

  it('they see themselves behind their teammate, not inside them', async () => {
    for (const line of [CLEAN, BAD])
      for (let luck = 1; luck <= 6; luck++) {
        const at = await march(line, luck, 45, () => 1)
        expect(Math.max(...at.map((f) => f.deep)), `lag ${line.lag}, luck ${luck}`).toBeLessThan(0.2)
        expect(Math.max(...at.map((f) => f.ahead)), `lag ${line.lag}, luck ${luck}: moved up no further than they are`).toBeLessThan(WALK * 2)
        expect(biggest(at.slice(1).map((f, i) => Math.abs(f.x - at[i].x))), `lag ${line.lag}, luck ${luck}`).toBeLessThan(WALK * 2.2)
      }
  })

  it('they never bump into a teammate who is walking on, however slow the post', async () => {
    for (let luck = 1; luck <= 12; luck++) {
      const at = await march(SLOW, luck, 60, () => 1)
      const steps = at.slice(2).map((f, i) => f.own - at[i].own)
      expect(Math.min(...steps), `luck ${luck}`).toBeGreaterThan(WALK * 0.7)
      expect(biggest(steps), `luck ${luck}`).toBeLessThan(WALK * 1.7)
      expect(Math.max(...at.map((f) => f.deep)), `luck ${luck}`).toBeLessThan(0.05)
    }
  })

  it('a teammate they turn away from walks on, with no spring in their step', async () => {
    for (const line of [CLEAN, BAD])
      for (let luck = 1; luck <= 6; luck++) {
        const at = await march(line, luck, 48, () => 1, (t) => (t < 30 ? 1 : -1))
        const steps = at.slice(1).map((f, i) => f.x - at[i].x)
        expect(biggest(steps), `lag ${line.lag}, luck ${luck}`).toBeLessThan(WALK * 2.01)
        expect(Math.min(...steps), `lag ${line.lag}, luck ${luck}`).toBeGreaterThan(-WALK / 2)
      }
  })

  it('a teammate who stops or turns back is where they are again in a moment', async () => {
    for (const then of [0, -1])
      for (let luck = 1; luck <= 6; luck++) {
        const at = await march(BAD, luck, 60, (t) => (t < 30 ? 1 : t < 45 ? then : 0))
        expect(Math.abs(at[at.length - 1].ahead), `then ${then}, luck ${luck}`).toBeLessThan(ROUNDING)
        expect(biggest(at.slice(1).map((f, i) => Math.abs(f.x - at[i].x))), `then ${then}, luck ${luck}`).toBeLessThan(WALK * 2.2)
      }
  })
})

// Somebody walking backwards out of a room keeps their eyes on it.
describe('looking', () => {
  const [UP, LEFT, DOWN] = [-Math.PI / 2, Math.PI, Math.PI / 2]
  const turned = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)))
  /** The wire has 256 ways to look. */
  const NOTCH = Math.PI / 256 + 1e-6
  /** Paced to and fro, a new way every `every` ticks. */
  const pace = (t: number, every = 10) => ({ moveX: Math.floor(t / every) % 2 ? 1 : -1 })
  /** How the friend looks on their own phone, tick by tick. */
  const watched = async (p: Awaited<ReturnType<typeof corridor>>, ticks: number): Promise<number[]> => {
    const looks: number[] = []
    for (let i = 0; i < ticks; i++) await p.play(1, () => looks.push(p.own().facing))
    return looks
  }

  for (const [name, line] of [['clean', CLEAN], ['bad', BAD], ['slow', SLOW]] as const)
    it(`goes where they aim and not where they walk, on a ${name} line`, async () => {
      const p = await corridor(line, (t) => ({ ...pace(t), aimX: 0, aimY: -1 }))
      const looks = await watched(p, 120)
      expect(biggest(looks.map((a) => turned(a, UP)))).toBeLessThan(NOTCH)
      expect(turned(p.body.facing, UP)).toBeLessThan(1e-6)
    })

  it('turns with the stick at once, standing still, and no late letter turns them back', async () => {
    for (let luck = 1; luck <= 4; luck++) {
      const aims = [UP, LEFT, DOWN, 0, 2.2]
      const at = (t: number): number => aims[Math.floor(t / 15) % aims.length]
      let t = 0
      const p = await corridor(BAD, (tick) => ({ aimX: Math.cos(at((t = tick))), aimY: Math.sin(at(tick)) }), luck)
      let worst = 0
      await p.play(150, () => (worst = Math.max(worst, turned(p.own().facing, at(t)))))
      expect(worst, `luck ${luck}`).toBeLessThan(NOTCH)
    }
  })

  it('goes where they walk when they aim at nothing, and stays there when they stop', async () => {
    const p = await corridor(BAD, (t) => (t < 20 ? { moveX: -1 } : t < 30 ? { moveY: 1 } : {}))
    const looks = await watched(p, 70)
    for (const [from, to, way] of [[0, 40, LEFT], [40, 60, DOWN], [60, 140, DOWN]]) {
      expect(biggest(looks.slice(from, to).map((a) => turned(a, way))), `frames ${from} to ${to}`).toBeLessThan(NOTCH)
    }
    expect(turned(p.body.facing, DOWN)).toBeLessThan(1e-6)
  })

  it('is free through a whole tumble the other way', async () => {
    let t = 0
    const at = (tick: number): number => (tick < 24 ? LEFT : UP)
    const p = await corridor(SLOW, (tick) => ({ moveX: 1, aimX: Math.cos(at((t = tick))), aimY: Math.sin(at(tick)), roll: tick === 20 }))
    await p.play(15)
    p.tumbling.length = 0
    let worst = 0
    await p.play(40, () => (worst = Math.max(worst, turned(p.own().facing, at(t)))))
    expect(p.tumbling.filter(Boolean)).toHaveLength(ROLL_TICKS * 2)
    expect(worst).toBeLessThan(NOTCH)
  })

  it('is not theirs to choose while they are out cold, on the floor or at the cards', async () => {
    const cases: [string, (e: Entity) => void][] = [
      ['stunned', (e) => (e.status = { stun: 200, sleep: 0, hitFlashUntil: 0, cloakUntil: 0 })],
      ['asleep', (e) => (e.status = { stun: 0, sleep: 200, hitFlashUntil: 0, cloakUntil: 0 })],
      ['down', (e) => (e.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 })],
      ['at the cards', (e) => (e.playerCtl!.draft = { offer: floorDraftOffer(SEED, 1), cursor: 0, held: 0, until: 1e9 })],
    ]
    for (const [name, befall] of cases) {
      const p = await corridor(CLEAN, (t) => ({ aimX: 0, aimY: t < 20 ? -1 : 1 }))
      await p.play(10)
      befall(p.body)
      await p.play(8)
      const looks = await watched(p, 40)
      expect(biggest(looks.map((a) => turned(a, UP))), name).toBeLessThan(NOTCH)
      expect(turned(p.body.facing, UP), name).toBeLessThan(1e-6)
    }
  })

  it('is back with the stick the moment they come round', async () => {
    const p = await corridor(CLEAN, (t) => ({ aimX: 0, aimY: t < 20 ? -1 : 1 }))
    await p.play(10)
    p.body.status = { stun: 40, sleep: 0, hitFlashUntil: 0, cloakUntil: 0 }
    await p.play(60)
    expect(turned(p.body.facing, DOWN)).toBeLessThan(1e-6)
    expect(turned(p.own().facing, DOWN)).toBeLessThan(NOTCH)
  })
})

describe('a dodge roll', () => {
  const once = (at: number, o: Partial<InputCmd>) => (t: number) => ({ moveX: 0.6, moveY: 0.8, ...(t === at ? { roll: true, ...o } : {}) })

  it('starts on the press, long before the host can have heard it', async () => {
    for (const at of [30, 31]) {
      const p = await corridor({ lag: 12, jitter: 0, loss: 0 }, once(at, {}))
      await p.play(at)
      p.strides()
      p.tumbling.length = 0
      await p.play(4)
      const [last, ...rolling] = p.strides()
      expect(last).toBeLessThan(WALK)
      expect(biggest(rolling.map((s) => Math.abs(s - ROLL / 2))), `pressed on tick ${at}`).toBeLessThan(0.02)
      expect(p.tumbling).toEqual(Array(8).fill(true))
      expect(p.body.playerCtl!.roll).toBeUndefined()
    }
  })

  it('goes the way the host rolls them, however late the stick turns and wherever they aim', async () => {
    const turns: [string, (t: number) => Partial<InputCmd>][] = [
      ['a flick', (t) => (t < 30 ? { moveX: 0.6, moveY: 0.8 } : t < 32 ? { moveX: -1 } : {})],
      ['a turn on the heel', (t) => ({ moveX: t < 30 ? 1 : -1 })],
      ['a still thumb', () => ({ aimX: -0.6, aimY: 0.8 })],
      ['a walk aimed behind', () => ({ moveY: 1, aimX: 0, aimY: -1 })],
    ]
    for (const [name, stick] of turns) {
      for (const at of [30, 31]) {
        const p = await corridor(CLEAN, (t) => ({ ...stick(t), roll: t === at }))
        await p.play(30)
        p.strides()
        await p.play(40)
        expect(biggest(p.strides()), `${name}, on tick ${at}`).toBeLessThan((ROLL / 2) * 1.25)
        expect(p.gap(), `${name}, on tick ${at}`).toBeLessThan(0.36) // what a walk is ahead by
      }
    }
  })

  it('is one smooth tumble on a clean line, and ends where the host ends it', async () => {
    const p = await corridor(CLEAN, (t) => (t < 31 ? { moveX: 0.6, moveY: 0.8 } : t < 33 ? { moveX: -1, roll: t === 31 } : {}))
    await p.play(31)
    p.strides()
    p.tumbling.length = 0
    await p.play(40)
    expect(biggest(p.strides())).toBeLessThan((ROLL / 2) * 1.25)
    expect(p.tumbling.filter(Boolean)).toHaveLength(ROLL_TICKS * 2)
    expect(p.tumbling.lastIndexOf(true)).toBe(ROLL_TICKS * 2 - 1)
    expect(p.gap()).toBeLessThan(ROUNDING)
  })

  it('after roll on a bad line, never throws them after themselves', async () => {
    let [mine, theirs] = [0, 0]
    for (let luck = 1; luck <= 4; luck++) {
      const p = await corridor(BAD, (t) => ({ ...about(20)(t), roll: t % 60 === 24 }), luck)
      p.host.tick() // a phone that was a beat behind to begin with
      await p.play(20)
      p.strides()
      await p.play(400, () => {
        if (p.body.playerCtl!.roll) theirs++
      })
      mine += p.tumbling.filter(Boolean).length
      expect(biggest(p.strides()), `luck ${luck}`).toBeLessThan(ROLL * 0.75)
    }
    expect(theirs).toBeGreaterThan(0)
    expect(mine).toBe(4 * 7 * ROLL_TICKS * 2)
  })

  it('through a silence does not run on past where the host left it', async () => {
    // The host hears the press, and then nothing for a second.
    const p = await corridor(CLEAN, (t) => (t === 20 ? { roll: true, moveX: 1 } : {}))
    await p.play(23)
    p.cut(true)
    await p.play(20)
    p.cut(false)
    p.strides()
    await p.play(25)
    expect(p.gap()).toBeLessThan(0.21)
    expect(biggest(p.strides())).toBeLessThan(ROLL / 2)
  })

  it('the host forbids is given back gently', async () => {
    // The spore got to them on the tick they pressed; their own phone hears later.
    const p = await corridor({ lag: 4, jitter: 0, loss: 0 }, (t) => (t === 20 ? { roll: true, moveX: 1 } : {}))
    await p.play(20)
    p.body.status = { stun: 60, sleep: 0, hitFlashUntil: 0, cloakUntil: 0 }
    p.strides()
    const gaps: number[] = []
    await p.play(35, () => gaps.push(p.gap()))
    expect(p.body.pos.x).toBe(p.ground.x)
    expect(p.gap()).toBeLessThan(0.08)
    // From the moment they hear of it, not one step more of a roll that never was.
    const told = gaps.indexOf(biggest(gaps))
    expect(gaps[told + 10]).toBeLessThan(gaps[told] / 4)
    expect(p.tumbling.at(-1)).toBe(false)
    expect(biggest(p.strides())).toBeLessThan(ROLL * 1.2)
  })

  it('is not guessed for a body that is down, or fast asleep', async () => {
    const cases: ((e: Entity) => void)[] = [
      (e) => (e.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 }),
      (e) => (e.status = { stun: 0, sleep: 200, hitFlashUntil: 0, cloakUntil: 0 }),
    ]
    for (const befall of cases) {
      const p = await corridor(CLEAN, (t) => ({ roll: t >= 20, moveX: 1 }))
      befall(p.body)
      await p.play(18)
      p.strides()
      await p.play(20)
      expect(biggest(p.strides())).toBe(0)
      expect(p.tumbling.some(Boolean)).toBe(false)
    }
  })

  it('meets a wall as the host does', async () => {
    const p = await corridor(CLEAN, (t) => ({ moveX: 1, roll: t === 10 }))
    p.place(p.body, p.ground.x + p.ground.reach - 2, p.ground.y)
    await p.play(5)
    const before = p.friend.predictionCorrections // being stood there was one
    await p.play(60)
    expect(p.gap()).toBeLessThan(0.21)
    expect(p.friend.predictionCorrections).toBe(before)
  })
})

// Out of grenades, the throw button is a backflip. Everyone finds out the same way.
describe('a backflip off the throw button', () => {
  const walk = { moveX: 0.6, moveY: 0.8 }
  const once = (at: number, o: Partial<InputCmd> = {}) => (t: number) => ({ ...walk, ...(t === at ? { throwItem: true, ...o } : {}) })
  /** A friend whose bag is down to `grenades`, and whose phone has heard. */
  const down = async (line: Line, keys: (t: number) => Partial<InputCmd>, grenades = 0, luck = 1) => {
    const p = await corridor(line, keys, luck)
    p.body.loadout!.inventory = [{ itemId: 'rivetDriver', qty: 1 }, ...(grenades ? [{ itemId: 'grenade', qty: grenades }] : [])]
    p.body.loadout!.activeSlot = 0
    return p
  }

  it('starts on the press, long before the host can have heard it', async () => {
    for (const at of [30, 31]) {
      const p = await down({ lag: 12, jitter: 0, loss: 0 }, once(at))
      await p.play(at)
      p.strides()
      p.tumbling.length = 0
      await p.play(5)
      const [, press, second, ...rolling] = p.strides()
      expect(biggest([press, second]), 'on the press itself the legs still walk').toBeLessThan(WALK)
      expect(biggest(rolling.map((s) => Math.abs(s - ROLL / 2))), `pressed on tick ${at}`).toBeLessThan(0.02)
      expect(p.tumbling).toEqual(Array(10).fill(true))
      expect(p.body.playerCtl!.roll).toBeUndefined()
    }
  })

  it('goes the way the host flips them, however late the stick turns and wherever they aim', async () => {
    const turns: [string, (t: number) => Partial<InputCmd>][] = [
      ['a flick', (t) => (t < 30 ? walk : t < 32 ? { moveX: -1 } : {})],
      ['a turn on the heel', (t) => ({ moveX: t < 30 ? 1 : -1 })],
      ['a still thumb', () => ({ aimX: -0.6, aimY: 0.8 })],
      ['a walk aimed behind', () => ({ moveY: 1, aimX: 0, aimY: -1 })],
    ]
    for (const [name, stick] of turns) {
      for (const at of [30, 31]) {
        const p = await down(CLEAN, (t) => ({ ...stick(t), throwItem: t === at }))
        await p.play(30)
        p.strides()
        await p.play(40)
        expect(biggest(p.strides()), `${name}, on tick ${at}`).toBeLessThan((ROLL / 2) * 1.25)
        expect(p.gap(), `${name}, on tick ${at}`).toBeLessThan(0.36)
      }
    }
  })

  it('is one smooth tumble on a clean line, and ends where the host ends it', async () => {
    const p = await down(CLEAN, (t) => (t < 31 ? walk : t < 33 ? { moveX: -1, throwItem: t === 31 } : {}))
    await p.play(31)
    p.strides()
    p.tumbling.length = 0
    await p.play(40)
    expect(biggest(p.strides())).toBeLessThan((ROLL / 2) * 1.25)
    expect(p.tumbling.filter(Boolean)).toHaveLength(ROLL_TICKS * 2)
    expect(p.tumbling.lastIndexOf(true)).toBe(ROLL_TICKS * 2 - 1)
    expect(p.gap()).toBeLessThan(ROUNDING)
  })

  it('after flip on a bad line, never throws them after themselves', async () => {
    let [mine, theirs] = [0, 0]
    for (let luck = 1; luck <= 4; luck++) {
      const p = await down(BAD, (t) => ({ ...about(20)(t), throwItem: t % 60 === 24 }), 0, luck)
      p.host.tick()
      await p.play(20)
      p.strides()
      await p.play(400, () => {
        if (p.body.playerCtl!.roll) theirs++
      })
      mine += p.tumbling.filter(Boolean).length
      expect(biggest(p.strides()), `luck ${luck}`).toBeLessThan(ROLL * 0.75)
    }
    expect(theirs).toBeGreaterThan(0)
    expect(mine).toBe(4 * 7 * ROLL_TICKS * 2)
  })

  it('waits for the last grenade to be gone', async () => {
    for (const line of [CLEAN, BAD]) {
      const p = await down(line, (t) => ({ ...about(20)(t), throwItem: t % 60 === 24 }), 2)
      const flips: number[] = []
      for (let k = 0; k < 4; k++) {
        p.strides()
        p.tumbling.length = 0
        await p.play(60)
        expect(biggest(p.strides()), `press ${k + 1}`).toBeLessThan(ROLL * 0.75)
        flips.push(p.tumbling.filter(Boolean).length)
      }
      expect(flips).toEqual([0, 0, ROLL_TICKS * 2, ROLL_TICKS * 2])
    }
  })

  it('is not promised while the gun is still warm', async () => {
    // Leaning on the trigger, the button does nothing at all.
    const p = await down(BAD, (t) => ({ ...about(20)(t), attack: true, throwItem: t % 7 === 3 && t % 18 !== 0 }))
    let theirs = 0
    await p.play(200, () => {
      if (p.body.playerCtl!.roll) theirs++
    })
    expect(p.tumbling.filter(Boolean).length).toBeLessThanOrEqual(theirs)
  })

  it('that the phone did not see coming is believed at once, and paid for: no second one for free', async () => {
    // A shot, and a tap just as the gun cools: only the host can tell which came first.
    let caught = 0
    for (let after = 14; after < 24; after++) {
      const at = 40 + after
      const p = await down({ lag: 3, jitter: 0, loss: 0 }, (t) => ({ ...walk, attack: t === 40, throwItem: t === at, roll: t === at + ROLL_TICKS + 8 }))
      let theirs = 0
      await p.play(at)
      p.strides()
      p.tumbling.length = 0
      await p.play(50, () => {
        if ((p.body.playerCtl!.roll?.untilTick ?? 0) > p.host.world.tick) theirs++
      })
      const mine = p.tumbling.filter(Boolean).length
      if (theirs > 0) caught++
      // One tumble, short of the frames before the host's word came, and not a second.
      expect(mine, `${after} ticks after the shot, host ${theirs}`).toBeLessThanOrEqual(ROLL_TICKS * 2)
      expect(mine, `${after} ticks after the shot, host ${theirs}`).toBeGreaterThanOrEqual(ROLL_TICKS * 2 - 12)
      expect(biggest(p.strides()), `${after} ticks after the shot`).toBeLessThan(ROLL * 3)
      expect(p.gap()).toBeLessThan(0.75)
    }
    expect(caught).toBe(10)
  })
})
