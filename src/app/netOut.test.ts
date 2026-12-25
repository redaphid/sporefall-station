// The friend had been dead for two floors before anyone thought to mention it.
//
// The host takes the dead out of the world, so a friend who died for good simply
// stopped being in the news. Their phone went on walking them about. A real host
// and a real friend here, and both screens are read aloud.

import { describe, expect, it } from 'vitest'
import type { Entity } from '../game/entity'
import { kill } from '../game/systems/combat'
import { DRAFT_TICKS } from '../game/systems/draft'
import { nextFloor } from '../game/systems/missions'
import { emptyInput, type InputCmd } from '../game/types'
import { createWorld, type RunMode } from '../game/world'
import type { Transport, TransportEvent } from '../net/types'
import { downedText } from '../ui/downedModel'
import { restartAffordance } from '../ui/screens'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'
import type { RenderView } from './session'

const settle = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r))
}
const OUT = 'Nobody can revive you now. Your team plays on'

/** What a phone's run-over screen says, if it is up. */
const screen = (v: RenderView, timed: boolean): string | undefined => {
  const { reason } = restartAffordance(v)
  return reason === 'gameOver' ? 'game over' : reason ? downedText(v, timed) : undefined
}

const pair = async (mode: RunMode, revives = 2) => {
  let toHost: (e: TransportEvent) => void = () => {}
  let toFriend: (e: TransportEvent) => void = () => {}
  const stick: Partial<InputCmd> = {}
  let [peer, up] = ['friend', true]
  const wire = { medium: 'online' as const, maxPacket: 65536, start: async () => {}, stop: async () => {} }
  const host = new NetHostSession(1, 'Host', { sample: emptyInput }, {
    ...wire,
    role: 'host',
    sendPacket: async (_p, bytes) => void (up && toFriend({ type: 'data', peer: 'host', bytes: bytes.slice() })),
    on: (h) => ((toHost = h), () => {}),
    peers: () => [peer],
  } satisfies Transport, mode, undefined, () => createWorld(3, 2, mode, false))
  const phone = () => new NetClientSession('Friend', { sample: () => ({ ...emptyInput(), ...stick }) }, {
    ...wire,
    role: 'client',
    reconnect: async () => {},
    sendPacket: async (_p, bytes) => void (up && toHost({ type: 'data', peer, bytes: bytes.slice() })),
    on: (h) => ((toFriend = h), () => {}),
    peers: () => ['host'],
  } satisfies Transport)
  let friend = phone()
  await host.start()
  await friend.start()
  toHost({ type: 'peerConnected', peer })
  toFriend({ type: 'peerConnected', peer: 'host' })
  await settle()
  host.beginGame()
  const drop = async (): Promise<void> => {
    up = false
    toHost({ type: 'peerDisconnected', peer, reason: 'error' })
    toFriend({ type: 'peerDisconnected', peer: 'host', reason: 'error' })
    await settle()
  }
  const reconnect = async (): Promise<void> => {
    ;[peer, up] = ['friend again', true]
    toHost({ type: 'peerConnected', peer })
    toFriend({ type: 'peerConnected', peer: 'host' })
    await settle()
  }
  /** Main menu, then the same room again. */
  const joinAgain = async (): Promise<NetClientSession> => {
    await friend.close()
    toHost({ type: 'peerDisconnected', peer, reason: 'left' })
    await settle()
    peer = 'friend again'
    friend = phone()
    await friend.start()
    toHost({ type: 'peerConnected', peer })
    toFriend({ type: 'peerConnected', peer: 'host' })
    await settle()
    return friend
  }
  const watch: { each?: () => void } = {}
  const play = async (ticks: number): Promise<void> => {
    for (let i = 0; i < ticks; i++) {
      host.tick()
      await settle()
      friend.tick()
      watch.each?.()
    }
  }
  await play(6)
  host.world.revivesLeft = revives
  const quiet = (): void => host.world.entities.forEach((e) => e.ai && (e.ai.dormant = true))
  quiet()
  const people = (): Entity[] => host.world.entities.filter((e) => e.playerCtl)
  return { host, friend, stick, play, drop, reconnect, joinAgain, watch, quiet, people, hostSays: () => screen(host.renderView(), true), friendSays: () => screen(friend.renderView(), false) }
}

describe('a friend who dies for good', () => {
  it('is told so, stops walking, and is still told on the next floor', async () => {
    const { host, friend, stick, play, people, quiet, hostSays, friendSays } = await pair('normal', 0)
    expect(friendSays()).toBeUndefined()
    kill(host.world, people()[1])
    await play(4)
    expect(people()).toHaveLength(1)
    expect(friendSays()).toBe(OUT)
    expect(hostSays()).toBeUndefined()

    const lay = { ...friend.renderView().self!.pos }
    stick.moveX = 1
    await play(30)
    expect(friend.renderView().self!.pos).toEqual(lay)

    nextFloor(host.world)
    quiet()
    await play(20)
    const v = friend.renderView()
    expect(v.level.w).toBe(host.world.level.w)
    expect(v.entities.some((e) => e.playerCtl)).toBe(true) // the host, still going
    expect(friendSays()).toBe(OUT)
  })

  it('a bleed-out says what is coming, then that it came', async () => {
    const { host, play, watch, people, friendSays } = await pair('casual')
    const [h, f] = people()
    h.pos.x += 9 // they land side by side, which is already a rescue
    kill(host.world, f)
    await play(4)
    expect(friendSays()).toBe("A teammate can get you up, or you'll get up in time")
    // The host is down as well, and a third would be needed: stand one in.
    const third = { ...structuredClone(h), id: 90_000 }
    third.playerCtl!.playerId = 5
    third.pos.x += 9
    host.world.entities.push(third)
    host.world.byId.set(third.id, third)
    kill(host.world, h)
    h.playerCtl!.downed!.bleedTicks = 5000
    await play(4)
    expect(friendSays()).toBe("A teammate must reach you in time, or you die for good")
    const heard = new Set<string | undefined>()
    watch.each = () => heard.add(friendSays())
    await play(900)
    expect(friendSays()).toBe(OUT)
    expect([...heard]).toEqual(["A teammate must reach you in time, or you die for good", OUT])
  })

  it('comes back when the host runs it back', async () => {
    const { host, friend, play, people, friendSays } = await pair('normal', 0)
    kill(host.world, people()[1])
    await play(4)
    expect(friendSays()).toBe(OUT)
    host.restart()
    await play(12)
    expect(friendSays()).toBeUndefined()
    const self = friend.renderView().self!
    expect(self.dead).toBeFalsy()
    expect(friend.renderView().entities).toContain(self)
  })

  it('sees the run end when the last of the team falls', async () => {
    const { host, play, people, hostSays, friendSays } = await pair('normal', 0)
    kill(host.world, people()[1])
    await play(4)
    kill(host.world, people()[0])
    await play(40)
    expect([hostSays(), friendSays()]).toEqual(['game over', 'game over'])
  })
})

describe('the line drops', () => {
  it('a living friend who comes back is not taken for dead', async () => {
    const { friend, play, drop, reconnect, people, friendSays } = await pair('normal')
    await drop()
    await play(20)
    await reconnect()
    await play(20)
    expect(friend.phase).toBe('playing')
    expect(people()).toHaveLength(2)
    expect(friendSays()).toBeUndefined()
  })

  // The rule today: that character is gone, and the seat is open to a new one.
  it.each(['before', 'after'])('a friend who died for good %s the drop is told so, and may join again as someone new', async (when) => {
    const { host, friend, play, drop, reconnect, people } = await pair('normal', 0)
    const [h, f] = people()
    if (when === 'before') kill(host.world, f)
    await play(4)
    await drop()
    if (when === 'after') kill(host.world, f)
    await play(20)
    await reconnect()
    await play(4)
    expect(people()).toEqual([h])
    expect(friend.phase).toBe('rejected')
    expect(friend.rejectReason).toContain('your character did not survive')
  })
})

describe('leaving and joining again', () => {
  // Why the screen never says they are out for the whole run.
  it('gets a friend who died for good a new character', async () => {
    const { host, play, joinAgain, people, friendSays } = await pair('normal', 0)
    const [h, f] = people()
    kill(host.world, f)
    await play(4)
    expect(friendSays()).toBe(OUT)
    const back = await joinAgain()
    await play(12)
    expect(back.phase).toBe('playing')
    expect(friendSays()).toBeUndefined()
    expect(people()).toHaveLength(2)
    expect(people()[0]).toBe(h)
    expect(people()[1]).not.toBe(f)
  })
})

describe('the team without them', () => {
  it('the host finishes the floor and picks a mod alone: nothing waits for the dead', async () => {
    const { host, play, people, quiet, friendSays } = await pair('normal', 0)
    const w = host.world
    kill(w, people()[1])
    await play(4)
    Object.assign(w.mission, { complete: true, exitUnlocked: true })
    const [h] = people()
    h.pos = { x: w.level.exit.x + 0.5, y: w.level.exit.y + 0.5 }
    await play(2)
    expect(w.floor).toBe(3)
    quiet()
    expect(h.playerCtl!.draft).toBeDefined()
    const drafting = w.entities.filter((e) => e.playerCtl?.draft)
    expect(drafting).toEqual([h])
    await play(DRAFT_TICKS + 5)
    expect(h.playerCtl!.draft).toBeUndefined()
    const before = w.tick
    await play(10)
    expect(w.tick).toBe(before + 10)
    expect(w.gameOver).toBe(false)
    expect(friendSays()).toBe(OUT)
  })
})

describe('the host who dies for good', () => {
  it('is not told to wait for a revive, and the friend plays on', async () => {
    const { host, play, people, hostSays, friendSays, quiet } = await pair('normal', 0)
    kill(host.world, people()[0])
    await play(4)
    expect([hostSays(), friendSays()]).toEqual([OUT, undefined])
    nextFloor(host.world)
    quiet()
    await play(20)
    expect([hostSays(), friendSays()]).toEqual([OUT, undefined])
  })
})

describe('nobody is buried alive', () => {
  it('down, up, down a floor, and in a crowd: never once told they are out', async () => {
    const { host, play, watch, people, quiet, friendSays } = await pair('casual')
    const heard = new Set<string | undefined>()
    watch.each = () => heard.add(friendSays())
    kill(host.world, people()[1])
    await play(960)
    expect(people()[1].playerCtl!.downed).toBeUndefined()
    // More bodies round the friend than one snapshot can hold.
    const f = people()[1]
    for (const [i, e] of host.world.entities.filter((x) => !x.playerCtl).slice(0, 80).entries()) e.pos = { x: f.pos.x + (i % 9) / 4, y: f.pos.y + i / 40 }
    await play(30)
    nextFloor(host.world)
    quiet()
    await play(30)
    expect([...heard]).not.toContain(OUT)
    expect(heard.size).toBe(2) // on their feet, and the one time they were not
  })
})
