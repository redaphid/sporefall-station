// Mum rings in the middle of a run. She has no idea, and nobody will tell her: she
// is always told it was a good time.
//
// A phone that locks, or takes a call, stops drawing frames, and with them the game.
// The line stays open and nothing on it says so. Here the two phones are real
// sessions, and "dark" is what it is on a phone: no more frames.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { deserializeWorld, serializeWorld } from '../game/serialize'
import { expectWorldEqual, walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, SIM_RATE, type InputCmd } from '../game/types'
import { tickWorld, type World } from '../game/world'
import { spawnNpc } from '../game/populate'
import { SendQueue } from '../net/channel/sendQueue'
import { encodeJson } from '../net/framing/codec'
import { edgeBits, type InputRecord } from '../net/protocol/messages'
import { MsgType } from '../net/types'
import { coopRig, FRAME, type CoopRigOptions } from './earshotTestkit'
import { foldInputRecord, LET_GO_TICKS, newInputState, takeTickInput } from './inputGate'
import { HOST_AWAY, LINK_COPY, WAITING_AFTER_TICKS } from './linkHealth'

afterEach(() => void vi.restoreAllMocks())

const TICK = 2 * FRAME
const seconds = (n: number): number => Math.round(n * SIM_RATE)
const corridor = (seed: number): World => worldFromRows(walledRoom(80, 9), { seed, hostile: false })

/** Odile hosts, Bram is the guest. Bram does whatever `thumbs` says. */
const crew = async (over: Partial<CoopRigOptions> = {}) => {
  const thumbs: Partial<InputCmd> = {}
  const rig = await coopRig({ makeWorld: corridor, guestInput: () => ({ sample: () => ({ ...emptyInput(), aimX: 1, ...thumbs }) }), ...over })
  const world = rig.hostSession.world
  const bram = () => world.entities.find((e) => e.playerCtl?.playerId === 1)!
  if (!over.late) Object.assign(bram().pos, { x: 6, y: 4 })
  const ran: InputCmd[] = []
  rig.hostSession.onTickInputs = (inputs) => void ran.push({ ...inputs.get(1)! })
  /** One tick on each phone that is awake. */
  const step = async (n: number, asleep: 'nobody' | 'odile' | 'bram' = 'nobody'): Promise<void> => {
    for (let i = 0; i < n; i++) {
      if (asleep !== 'odile') rig.host.frame(TICK)
      await rig.deliver()
      if (asleep !== 'bram') rig.guest.frame(TICK)
    }
  }
  /** What the guest's line does with each packet on its way up. */
  const line: { does: 'carry' | 'hold' | 'lose' } = { does: 'carry' }
  const inside = rig.hostSession as unknown as { onData(peer: string, bytes: Uint8Array, datagram: boolean): void }
  const onData = inside.onData.bind(rig.hostSession)
  const held: Parameters<typeof onData>[] = []
  inside.onData = (...packet) => {
    if (line.does !== 'lose') held.push(packet)
    if (line.does === 'carry') for (const p of held.splice(0)) onData(...p)
  }
  const sign = (): string | undefined => rig.guestSession.peekView().waiting
  await step(12)
  return { ...rig, world, bram, thumbs, ran, step, sign, line }
}

describe("the host's phone goes dark", () => {
  it('the friend is told why the world stopped, for as long as it does, and not a moment longer', async () => {
    const { step, sign } = await crew()
    expect(sign()).toBeUndefined()
    // Her last picture may have been two ticks old already.
    await step(WAITING_AFTER_TICKS - 2, 'odile')
    expect(sign()).toBeUndefined()
    await step(3, 'odile')
    expect(sign()).toBe(HOST_AWAY)
    for (let s = 0; s < 40; s++) {
      await step(seconds(1), 'odile')
      expect(sign()).toBe(HOST_AWAY)
    }
    await step(3)
    expect(sign()).toBeUndefined()
  })

  it('the goal line goes on naming the goal', async () => {
    const { step, guestSession } = await crew()
    const goal = guestSession.peekView().missionText
    expect(goal).not.toBe('')
    await step(seconds(5), 'odile')
    expect(guestSession.peekView().missionText).toBe(goal)
  })

  it('a phone that still answers pings with its screen off is dark all the same', async () => {
    const { step, sign, guestSession } = await crew()
    const inside = guestSession as unknown as { onMessage(m: Uint8Array): void }
    for (let s = 0; s < 6; s++) {
      await step(seconds(0.5), 'odile')
      inside.onMessage(encodeJson(MsgType.Pong, { t: 0 }))
    }
    expect(sign()).toBe(HOST_AWAY)
  })

  it('but any other word is a word: a line with no room for pictures is not a dark phone', async () => {
    const { step, sign, guestSession, world } = await crew()
    const inside = guestSession as unknown as { onMessage(m: Uint8Array): void }
    for (let s = 0; s < 6; s++) {
      await step(seconds(1), 'odile')
      inside.onMessage(encodeJson(MsgType.Events, { tick: world.tick, events: [] }))
      expect(sign()).toBeUndefined()
    }
    await step(seconds(3), 'odile')
    expect(sign()).toBe(HOST_AWAY)
  })

  it('the friend stands where they are, on their own screen too', async () => {
    const { step, thumbs, guestSession } = await crew()
    Object.assign(thumbs, { moveX: 1 })
    await step(WAITING_AFTER_TICKS + 2, 'odile')
    const at = { ...guestSession.peekView().self!.pos }
    await step(seconds(20), 'odile')
    expect(guestSession.peekView().self!.pos).toEqual(at)
  })

  it('may still look about', async () => {
    const { step, thumbs, guestSession } = await crew()
    await step(seconds(3), 'odile')
    Object.assign(thumbs, { aimX: 0, aimY: 1 })
    await step(seconds(1), 'odile')
    expect(guestSession.peekView().self!.facing).toBeCloseTo(Math.PI / 2, 1)
  })

  it('nothing pressed at the stopped world goes off when it wakes', async () => {
    const { step, thumbs, ran, bram } = await crew()
    await step(seconds(3), 'odile')
    const [before, at] = [ran.length, { ...bram().pos }]
    for (let i = 0; i < 20; i++) {
      Object.assign(thumbs, { moveX: 1, attack: true, interact: true, special: true, roll: true, throwItem: true, hotbar: i % 3, modSwap: 1, draftPick: 1 })
      await step(5, 'odile')
      for (const k of Object.keys(thumbs) as (keyof InputCmd)[]) delete thumbs[k]
      await step(5, 'odile')
    }
    await step(seconds(2))
    const after = ran.slice(before)
    expect(after.length).toBe(seconds(2))
    for (const cmd of after) expect(cmd).toMatchObject({ moveX: 0, moveY: 0, attack: false, interact: false, special: false, roll: false, throwItem: false, hotbar: -1 })
    for (const cmd of after) expect([cmd.modSwap, cmd.draftPick]).toEqual([undefined, undefined])
    expect(bram().pos).toEqual(at)
  })

  it('and a thumb that is on the stick when it wakes walks at once', async () => {
    const { step, thumbs, bram } = await crew()
    await step(seconds(10), 'odile')
    Object.assign(thumbs, { moveX: 1 })
    await step(seconds(1), 'odile')
    const { x } = bram().pos
    await step(12)
    expect(bram().pos.x).toBeGreaterThan(x + 0.5)
  })

  it('no clock on their screen runs out meanwhile', async () => {
    const { step, guestSession, world } = await crew()
    await step(seconds(30), 'odile')
    const now = guestSession.peekView().simTick!
    expect(now).toBeGreaterThanOrEqual(world.tick)
    expect(now).toBeLessThanOrEqual(world.tick + WAITING_AFTER_TICKS)
    await step(6)
    expect(Math.abs(guestSession.peekView().simTick! - world.tick)).toBeLessThanOrEqual(4)
  })
})

describe('not every silence is the host', () => {
  it('a friend whose own phone slept has not been kept waiting', async () => {
    const { step, sign, guest } = await crew()
    await step(seconds(60), 'bram')
    guest.frame(60)
    expect(sign()).toBeUndefined()
  })

  it('a run that is over says so, and nothing else', async () => {
    const { step, sign, world } = await crew()
    world.gameOver = true
    await step(seconds(10))
    expect(sign()).toBeUndefined()
  })

  it('in the lobby, however long, and in the first moment of the run', async () => {
    const { guest, join, sign, step } = await crew({ late: true })
    for (let i = 0; i < seconds(30); i++) guest.frame(TICK)
    expect(sign()).toBeUndefined()
    await join()
    expect(sign()).toBeUndefined()
    await step(1)
    expect(sign()).toBeUndefined()
  })

  it('a dropped line has its own words, in their own place', async () => {
    const { drop, guest, sign, guestSession } = await crew()
    await drop()
    for (let i = 0; i < seconds(10); i++) guest.frame(TICK)
    expect(sign()).toBeUndefined()
    expect(guestSession.peekView().missionText).toBe(LINK_COPY.local.reconnecting)
  })

  it.each([
    ['two tabs', 244, 3],
    ['Bluetooth on its smallest packet', 20, 1],
    ['the same, at a third of the pace', 20, 3],
  ])('a crowded hall over a slow line is slow, not dark: %s', async (_, radio, pace) => {
    const hall = (seed: number): World => {
      const w = worldFromRows(walledRoom(30, 20), { seed, hostile: false })
      for (let i = 0; i < 40; i++) spawnNpc(w, 'civilian', 3 + (i % 8) * 3, 3 + Math.floor(i / 8) * 3)
      return w
    }
    let t = 0
    const { play, guest, ring } = await crew({ makeWorld: hall, radio, hostInput: { sample: () => ({ ...emptyInput(), moveX: Math.cos(++t / 20), moveY: Math.sin(t / 20), attack: true, aimX: 1 }) } })
    const said: string[] = []
    guest.readers.push((view) => view.waiting && said.push(view.waiting))
    await play({ frames: 30 * 60, lag: () => pace - 1, before: (i) => i % 4 === 0 && ring({ type: 'gunfire', x: 5, y: 5, byId: 1 } as never) })
    expect(said).toEqual([])
  })
})

describe("a friend's phone goes dark", () => {
  it('with a thumb on the stick: a second later they stand still, and stay', async () => {
    const { step, thumbs, bram } = await crew()
    Object.assign(thumbs, { moveX: 1 })
    await step(10)
    const from = bram().pos.x
    await step(LET_GO_TICKS, 'bram')
    const stride = bram().pos.x - from
    expect(stride).toBeGreaterThan(1)
    await step(3, 'bram')
    const at = { ...bram().pos }
    expect(at.x - from).toBeLessThan(stride * 1.2)
    await step(seconds(60), 'bram')
    expect(bram().pos).toEqual(at)
  })

  it('with a thumb on the trigger: the gun falls silent, and still points where it did', async () => {
    const { step, thumbs, ran } = await crew()
    Object.assign(thumbs, { attack: true, special: true, aimX: -0.6, aimY: 0.8 })
    await step(10)
    await step(seconds(5), 'bram')
    const late = ran.slice(-seconds(3))
    for (const cmd of late) expect(cmd).toMatchObject({ attack: false, special: false })
    for (const cmd of late) {
      expect(cmd.aimX).toBeCloseTo(-0.6, 1)
      expect(cmd.aimY).toBeCloseTo(0.8, 1)
    }
  })

  it('and walks on with the first word they send', async () => {
    const { step, thumbs, bram } = await crew()
    Object.assign(thumbs, { moveX: 1 })
    await step(10)
    await step(seconds(20), 'bram')
    const { x } = bram().pos
    await step(12)
    expect(bram().pos.x).toBeGreaterThan(x + 0.5)
  })

  it('who can still speak says so: a phone that knows it is going dark stops them there and then', async () => {
    const { step, thumbs, bram, ran, guestSession, deliver } = await crew()
    Object.assign(thumbs, { moveX: 1, attack: true, aimX: 0, aimY: -1 })
    await step(10)
    guestSession.letGo()
    await deliver()
    const { x } = bram().pos
    await step(seconds(20), 'bram')
    expect(bram().pos.x).toBeCloseTo(x, 1)
    expect(ran.at(-1)).toMatchObject({ moveX: 0, attack: false })
    expect(ran.at(-1)!.aimY).toBeCloseTo(-1, 1)
  })

  it('and takes the last press along, which would else go off when the phone wakes', async () => {
    const { step, thumbs, ran, guestSession, guest, deliver } = await crew()
    // Pressed on the tick between two letters.
    while ((guestSession as unknown as { tickCount: number }).tickCount % 2 !== 0) guest.frame(TICK)
    Object.assign(thumbs, { special: true, hotbar: 1 })
    guest.frame(TICK)
    for (const k of Object.keys(thumbs) as (keyof InputCmd)[]) delete thumbs[k]
    const from = ran.length
    guestSession.letGo()
    await deliver()
    await step(seconds(10), 'bram')
    const asleep = ran.slice(from)
    expect(asleep.filter((c) => c.special).length).toBe(1)
    expect(asleep.filter((c) => c.hotbar === 1).length).toBe(1)
    await step(seconds(1))
    expect(ran.slice(from + asleep.length).some((c) => c.special || c.hotbar >= 0)).toBe(false)
  })

  it('and says it on the lane that loses nothing: no other letter follows to make it good', async () => {
    const { step, thumbs, bram, guestSession, deliver } = await crew()
    Object.assign(thumbs, { moveX: 1 })
    await step(10)
    vi.spyOn(SendQueue.prototype, 'queueSnapshot').mockImplementation(() => {})
    guestSession.letGo()
    vi.restoreAllMocks()
    await deliver()
    const { x } = bram().pos
    await step(seconds(2), 'bram')
    expect(bram().pos.x).toBeCloseTo(x, 1)
  })

  it('has nothing to say before the run, in its first moment, or after it', async () => {
    const early = await crew({ late: true })
    expect(() => early.guestSession.letGo()).not.toThrow()
    await early.join()
    expect(() => early.guestSession.letGo()).not.toThrow()
    const late = await crew()
    await late.drop()
    expect(() => late.guestSession.letGo()).not.toThrow()
  })

  it.each([
    ['held up and then all there at once, as Bluetooth does it', 'hold'],
    ['lost for good', 'lose'],
  ] as const)('a bad stretch of line is not a dark phone: letters %s, and they never break stride', async (_, does) => {
    const { step, thumbs, ran, line } = await crew()
    Object.assign(thumbs, { moveX: 1 })
    await step(10)
    const from = ran.length
    // Nine tenths of every second there is no line at all.
    for (let i = 0; i < 12; i++) {
      line.does = does
      await step(27)
      line.does = 'carry'
      await step(3)
    }
    expect(ran.length - from).toBe(seconds(12))
    for (const cmd of ran.slice(from)) expect(cmd.moveX).toBeCloseTo(1, 1)
  })

  it.each([
    ['a turn', { moveX: -1 }, (c: InputCmd) => c.moveX < -0.9],
    ['a roll', { roll: true }, (c: InputCmd) => c.roll],
    ['a shot', { attack: true }, (c: InputCmd) => c.attack],
    ['a throw', { throwItem: true }, (c: InputCmd) => c.throwItem],
    ['Use', { interact: true }, (c: InputCmd) => c.interact],
  ] as const)('the first press after they wake counts at once: %s', async (_, press, took) => {
    const { step, thumbs, ran, guestSession, deliver } = await crew()
    Object.assign(thumbs, { moveX: 1 })
    await step(10)
    guestSession.letGo()
    await deliver()
    await step(seconds(20), 'bram')
    delete thumbs.moveX
    Object.assign(thumbs, press)
    const from = ran.length
    await step(1)
    for (const k of Object.keys(thumbs) as (keyof InputCmd)[]) delete thumbs[k]
    await step(6)
    const since = ran.slice(from)
    expect(since.findIndex(took)).toBeGreaterThanOrEqual(0)
    expect(since.findIndex(took)).toBeLessThanOrEqual(3)
    expect(since.some((c) => c.moveX > 0.1)).toBe(false)
  })

  it('what was recorded is what was played: the tape runs to the same world', async () => {
    const { step, thumbs, hostSession } = await crew()
    const start = serializeWorld(hostSession.world)
    const tape: Map<number, InputCmd>[] = []
    hostSession.onTickInputs = (inputs) => void tape.push(new Map([...inputs].map(([slot, cmd]) => [slot, { ...cmd }])))
    Object.assign(thumbs, { moveX: 1, attack: true })
    await step(10)
    await step(seconds(5), 'bram')
    const again = deserializeWorld(start)
    for (const inputs of tape) tickWorld(again, inputs)
    expectWorldEqual(again, hostSession.world)
  })
})

describe('a pack of hounds comes by while she rings', () => {
  const pack = (world: World, at: { x: number; y: number }) => {
    world.hostile = true
    return [-3, 3].map((dx) => {
      const e = spawnNpc(world, 'gloamhound', at.x + dx, at.y)
      Object.assign(e.ai!, { mode: 'aggro', targetId: 2 })
      return e
    })
  }

  it('a second after the phone goes dark nothing touches the body, until the first press', async () => {
    const { step, thumbs, world, bram } = await crew()
    Object.assign(world.entities.find((e) => e.playerCtl?.playerId === 0)!.pos, { x: 78, y: 4 })
    await step(LET_GO_TICKS + 4, 'bram')
    pack(world, bram().pos)
    await step(seconds(20), 'bram')
    expect(bram().health!.hp).toBe(bram().health!.max)
    // She has hung up. He looks at the screen, and it is still nobody's body.
    await step(seconds(5))
    expect(bram().health!.hp).toBe(bram().health!.max)
    thumbs.moveX = 1
    await step(4)
    expect(bram().playerCtl!.asleep).toBeUndefined()
    await step(seconds(8))
    expect(bram().health!.hp).toBeLessThan(bram().health!.max)
  })

  it('who plays on is never taken for asleep, on a line that drops a letter now and then', async () => {
    const { step, thumbs, world, bram, line } = await crew()
    for (let i = 0; i < 40; i++) {
      thumbs.moveX = i % 2 ? 1 : -1
      line.does = i % 5 === 4 ? 'lose' : 'carry'
      await step(12)
      expect(bram().playerCtl!.asleep, `${world.tick}`).toBeUndefined()
    }
  })

  it('nor is the captain, who never writes to herself', async () => {
    const { step, world } = await crew()
    await step(seconds(6), 'bram')
    expect(world.entities.filter((e) => e.playerCtl?.asleep !== undefined).map((e) => e.playerCtl!.playerId)).toEqual([1])
  })
})

describe('letting go', () => {
  const letter = (seq: number, cmd: Partial<InputCmd>, roll = false): InputRecord => ({
    cmd: { ...emptyInput(), seq, ...cmd },
    edges: edgeBits({ attack: false, interact: false, special: false, roll }),
  })

  it('an old letter that turns up late does not put the thumb back on the stick', () => {
    const s = newInputState()
    foldInputRecord(s, letter(9, { moveX: 1 }))
    for (let i = 0; i < LET_GO_TICKS; i++) expect(takeTickInput(s).moveX).toBe(1)
    expect(takeTickInput(s).moveX).toBe(0)
    for (const seq of [9, 8, 3]) {
      foldInputRecord(s, letter(seq, { moveX: 1 }))
      expect(takeTickInput(s).moveX).toBe(0)
    }
    foldInputRecord(s, letter(10, { moveX: 1 }))
    expect(takeTickInput(s).moveX).toBe(1)
  })

  it('but a roll it carries is still rolled, once', () => {
    const s = newInputState()
    foldInputRecord(s, letter(9, { moveX: 1 }))
    for (let i = 0; i < seconds(2); i++) takeTickInput(s)
    foldInputRecord(s, letter(8, { moveX: 1 }, true))
    expect([takeTickInput(s).roll, takeTickInput(s).roll]).toEqual([true, false])
  })

  it('the letter itself is not rewritten: who reads it again finds it as sent', () => {
    const s = newInputState()
    foldInputRecord(s, letter(9, { moveX: 1, attack: true }))
    for (let i = 0; i < seconds(2); i++) takeTickInput(s)
    expect(s.latestCmd).toMatchObject({ moveX: 1, attack: true })
  })
})
