// The friend had been dead for two floors before anyone thought to mention it.
//
// The host takes the dead out of the world, so a friend who died for good simply
// stopped being in the news. Their phone went on walking them about. A real host
// and a real friend here, and both screens are read aloud.
//
// Later the owner changed the rule itself: out is out until the lift goes down again.

import { describe, expect, it } from 'vitest'
import type { Entity } from '../game/entity'
import { kill } from '../game/systems/combat'
import { DRAFT_TICKS } from '../game/systems/draft'
import { nextFloor } from '../game/systems/missions'
import { emptyInput, type InputCmd } from '../game/types'
import { createWorld, type RunMode } from '../game/world'
import { encodeJson } from '../net/framing/codec'
import { encodeSnapshot } from '../net/protocol/messages'
import { MsgType, type Transport, type TransportEvent } from '../net/types'
import { downedText } from '../ui/downedModel'
import { restartAffordance } from '../ui/screens'
import { NEWS_TICKS } from './crewWatch'
import { NetClientSession } from './netClient'
import { netGuest, SELF } from './netGuestTestkit'
import { NetHostSession } from './netHost'
import type { RenderView } from './session'

const settle = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r))
}
const OUT = 'You come back when your team takes the exit, minus guns and scrip'

/** What a phone's run-over screen says, if it is up. */
const screen = (v: RenderView): string | undefined => {
  const { reason } = restartAffordance(v)
  return reason === 'gameOver' ? 'game over' : reason ? downedText(v, v.fallLeft ?? (v.snapshot ? undefined : v.self?.playerCtl?.downed?.bleedTicks)) : undefined
}

const pair = async (mode: RunMode, revives = 2, medium: Transport['medium'] = 'online') => {
  let toHost: (e: TransportEvent) => void = () => {}
  let toFriend: (e: TransportEvent) => void = () => {}
  const stick: Partial<InputCmd> = {}
  let [peer, up] = ['friend', true]
  const wire = { medium, maxPacket: medium === 'bluetooth' ? 180 : 65536, start: async () => {}, stop: async () => {} }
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
  return { host, friend, stick, play, drop, reconnect, joinAgain, watch, quiet, people, hostSays: () => screen(host.renderView()), friendSays: () => screen(friend.renderView()) }
}

describe('a friend who dies for good', () => {
  it.each(['online', 'bluetooth', 'local'] as const)('is told so, stops walking, and walks again on the next floor (%s)', async (medium) => {
    const { host, friend, stick, play, people, quiet, hostSays, friendSays } = await pair('normal', 0, medium)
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

    stick.moveX = 0
    nextFloor(host.world)
    quiet()
    await play(20)
    const v = friend.renderView()
    expect(v.level.w).toBe(host.world.level.w)
    expect(friendSays()).toBeUndefined()
    expect(v.entities).toContain(v.self)
    const { x, y } = v.self!.pos
    stick.moveX = stick.moveY = 1
    await play(20)
    stick.moveX = stick.moveY = -1
    await play(20)
    const at = friend.renderView().self!.pos
    expect([at.x, at.y]).not.toEqual([x, y])
    expect(people()[1].pos).not.toEqual({ x, y }) // and over there as well
  })

  it('a bleed-out says what is coming, then that it came', async () => {
    const { host, play, watch, people, friendSays } = await pair('casual')
    const [h, f] = people()
    h.pos.x += 9 // they land side by side, which is already a rescue
    kill(host.world, f)
    await play(4)
    expect(friendSays()).toBe("A teammate can get you up, or you'll get up in 30s")
    // The host is down as well, and a third would be needed: stand one in.
    const third = { ...structuredClone(h), id: 90_000 }
    third.playerCtl!.playerId = 5
    third.pos.x += 9
    host.world.entities.push(third)
    host.world.byId.set(third.id, third)
    kill(host.world, h)
    h.playerCtl!.downed!.bleedTicks = 5000
    await play(4)
    expect(friendSays()).toBe("A teammate must reach you in 30s, or you're out for this floor")
    const heard = new Set<string | undefined>()
    watch.each = () => heard.add(friendSays())
    await play(900)
    expect(friendSays()).toBe(OUT)
    const countdown = Array.from({ length: 30 }, (_, i) => `A teammate must reach you in ${30 - i}s, or you're out for this floor`)
    // Their own count is through a breath before the word from the station is.
    expect([...heard]).toEqual([...countdown, "A teammate must reach you soon, or you're out for this floor", OUT])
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
    const { host, friend, play, drop, reconnect, people, friendSays } = await pair('normal')
    await drop()
    await play(20)
    await reconnect()
    await play(20)
    expect(friend.phase).toBe('playing')
    expect(people()).toHaveLength(2)
    expect(friendSays()).toBeUndefined()
    expect(friend.renderView().crewNews).toBeUndefined()
    // Whoever dies now was here to see it.
    host.world.revivesLeft = 0
    kill(host.world, people()[1])
    await play(4)
    expect(friendSays()).toBe(OUT)
    expect(friend.renderView().crewNews).toBeUndefined()
  })

  // They used to be thrown out of the room for it: "You died while away. Join again".
  it.each([
    ['before the drop'],
    ['while they were away'],
  ])('a friend who died for good %s has their seat back, and the news with it', async (when) => {
    const { host, friend, play, drop, reconnect, people, friendSays } = await pair('normal', 0)
    const [h, f] = people()
    if (when === 'before the drop') kill(host.world, f)
    await play(4)
    await drop()
    if (when !== 'before the drop') kill(host.world, f)
    await play(20)
    await reconnect()
    await play(4)
    expect([friend.phase, friend.rejectReason]).toEqual(['playing', ''])
    expect(friendSays()).toBe(OUT)
    // Still dead, and nobody new: a bad line is no way round the rule.
    expect(people()).toEqual([h])
    const news = friend.renderView().crewNews
    expect(news?.text).toBe(when === 'before the drop' ? undefined : 'You died while you were away')
    const v = friend.renderView()
    expect([v.floor, v.level.w]).toEqual([host.world.floor, host.world.level.w])
    expect(v.entities.some((e) => e.playerCtl?.playerId === 0)).toBe(true)
    // Told once, and not again when the line drops again.
    await play(1)
    expect(friend.renderView().crewNews?.n).toBe(news?.n)
    await play(NEWS_TICKS)
    expect(friend.renderView().crewNews).toBeUndefined()
    await drop()
    await play(9)
    await reconnect()
    await play(4)
    expect([friend.phase, friend.renderView().crewNews]).toEqual(['playing', undefined])
  })

  // Their body stood on the new floor with nobody in it, as anybody's does who is off the line.
  it.each([
    ['before the drop', 1],
    ['before the drop', 2],
    ['while they were away', 1],
    ['while they were away', 2],
  ])('a friend who died for good %s, and the team took %i stairs since, finds a body waiting', async (when, stairs) => {
    const { host, friend, stick, play, drop, reconnect, people, quiet, friendSays } = await pair('normal', 0)
    const f = people()[1]
    f.playerCtl!.cash = 90
    if (when === 'before the drop') kill(host.world, f)
    await play(4)
    await drop()
    if (when !== 'before the drop') kill(host.world, f)
    await play(20)
    for (let i = 0; i < stairs; i++) {
      nextFloor(host.world)
      await play(1)
      quiet()
      expect(people()[1].status!.stun, 'nobody is in it').toBeGreaterThan(2000)
      await play(5)
    }
    await reconnect()
    await play(12)
    expect([friend.phase, friendSays()]).toEqual(['playing', undefined])
    expect(people()).toHaveLength(2)
    expect(people()[1]).toMatchObject({ id: f.id, playerCtl: { playerId: 1, cash: 0 }, status: { stun: 0 } })
    const v = friend.renderView()
    expect([v.floor, v.self!.id, v.self!.playerCtl!.cash]).toEqual([host.world.floor, f.id, 0])
    stick.attack = true // take the card, then walk
    await play(3)
    stick.attack = false
    const { x, y } = people()[1].pos
    stick.moveX = stick.moveY = 1
    await play(15)
    stick.moveX = stick.moveY = -1
    await play(15)
    expect(people()[1].pos).not.toEqual({ x, y })
  })

  it('their place was given up before the stairs came: nobody steps out in their name', async () => {
    const { host, play, drop, people, quiet } = await pair('normal', 0)
    kill(host.world, people()[1])
    await play(4)
    await drop()
    expect(host.renderView().out).toEqual([1])
    host.world.tick += 100_000
    await play(2)
    expect(host.renderView().out).toEqual([])
    nextFloor(host.world)
    quiet()
    await play(2)
    expect(people()).toHaveLength(1)
  })

  it('and it is theirs every time it drops', async () => {
    const { host, friend, play, drop, reconnect, people, friendSays } = await pair('normal', 0)
    kill(host.world, people()[1])
    for (let i = 0; i < 4; i++) {
      await play(9)
      await drop()
      await play(30)
      await reconnect()
      await play(4)
      expect([friend.phase, friendSays()]).toEqual(['playing', OUT])
    }
  })

  it('from that seat they get up with everybody else when the host runs it back', async () => {
    const { host, friend, play, drop, reconnect, people, friendSays } = await pair('normal', 0)
    kill(host.world, people()[1])
    await play(4)
    await drop()
    await play(20)
    await reconnect()
    await play(4)
    host.restart()
    await play(12)
    expect(friendSays()).toBeUndefined()
    expect(people()).toHaveLength(2)
    expect(friend.renderView().self).toMatchObject({ id: people()[1].id })
    expect(friend.renderView().self!.dead).toBeFalsy()
  })

  it('back to a run that ended without them, they see that it did', async () => {
    const { host, friend, play, drop, reconnect, people, friendSays } = await pair('normal', 0)
    const [h, f] = people()
    await play(4)
    await drop()
    kill(host.world, f)
    kill(host.world, h)
    await play(20)
    expect(host.world.gameOver).toBe(true)
    await reconnect()
    await play(4)
    expect([friend.phase, friendSays()]).toEqual(['playing', 'game over'])
  })
})

describe('leaving and joining again', () => {
  it('gets a friend who died for good a new character, and only that one', async () => {
    const { host, play, joinAgain, people, quiet, friendSays } = await pair('normal', 0)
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
    const [, again] = people()
    nextFloor(host.world)
    quiet()
    await play(4)
    expect(people()).toEqual([h, again])
  })
})

describe('the team without them', () => {
  it('the host takes the exit alone, nothing waits for the dead, and both hold a hand of cards after', async () => {
    const { host, friend, play, people, quiet, friendSays } = await pair('normal', 0)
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
    expect(drafting.map((e) => e.id)).toEqual([h.id, people()[1].id])
    expect(friend.renderView().self!.playerCtl!.draft?.offer).toEqual(h.playerCtl!.draft!.offer)
    await play(DRAFT_TICKS + 5)
    expect(h.playerCtl!.draft).toBeUndefined()
    const before = w.tick
    await play(10)
    expect(w.tick).toBe(before + 10)
    expect(w.gameOver).toBe(false)
    expect(friendSays()).toBeUndefined()
  })
})

describe('the host who dies for good', () => {
  it('is not told to wait for a revive, the friend plays on, and the stairs bring them back to their own hands', async () => {
    const { host, play, people, hostSays, friendSays, quiet } = await pair('normal', 0)
    kill(host.world, people()[0])
    await play(4)
    expect([hostSays(), friendSays()]).toEqual([OUT, undefined])
    const { self } = host
    const { exit } = host.world.level
    Object.assign(host.world.mission, { complete: true, exitUnlocked: true })
    people()[0].pos = { x: exit.x + 0.5, y: exit.y + 0.5 }
    await play(2)
    quiet()
    await play(20)
    expect([hostSays(), friendSays()]).toEqual([undefined, undefined])
    expect(host.self).toBe(people().find((e) => e.playerCtl!.playerId === 0))
    expect(host.self).not.toBe(self)
    expect(host.renderView().self).toBe(host.self)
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

describe('one body to a run', () => {
  /** The newest thing the host drew before it knew us, with nobody of ours in it. */
  const without = (epoch: number, floor: number, tick: number) => encodeSnapshot({ tick, floor, alarm: 0, epoch, lastInputSeq: 0, entities: [] })

  it('on new stairs, a picture without them is the word that they stayed behind', async () => {
    const g = await netGuest()
    g.snap()
    g.goDown()
    expect(g.session.renderView().self).toBeUndefined()
    g.deliver(without(0, 2, 2000))
    expect(g.session.renderView().self).toMatchObject({ id: SELF, dead: true })
  })

  it('and one with them is the word that they did not', async () => {
    const g = await netGuest()
    g.snap()
    g.goDown()
    g.snap()
    expect(g.session.renderView().self!.dead).toBeFalsy()
  })

  it('the body on last night\'s stairs is not carried into a new run', async () => {
    const g = await netGuest()
    g.snap()
    g.goDown()
    g.deliver(encodeJson(MsgType.GameStart, { epoch: 1, seed: 2, players: [], floor: 1 }))
    // The first picture of the new run can overtake the word on which body is ours.
    g.deliver(without(1, 1, 3))
    expect(g.session.renderView().self).toBeUndefined()
  })
})
