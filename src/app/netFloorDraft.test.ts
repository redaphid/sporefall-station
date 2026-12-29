// #84 — the floor draft over the co-op link. The host deals the hand; the client
// learns it from the host's state message, taps a card, and the pick travels as
// an input. The client never touches its own loadout.

import { describe, expect, it, vi } from 'vitest'
import type { DraftHand } from '../game/entity'
import { emptyInput, type InputCmd } from '../game/types'
import { weaponStack } from '../game/systems/inventory'
import { DRAFT_TICKS, floorDraftOffer, OPENING_DRAFT_STREAM } from '../game/systems/draft'
import type { InputSource } from '../input/input'
import { withDraftPicks } from '../input/draftPick'
import { choosingText, stillChoosing } from '../ui/choosingTag'
import { createHandTitle, FLOOR_TITLE, handSecondsLeft } from '../ui/draftScreen'
import { decodeInput, encodeInput } from '../net/protocol/messages'
import { MsgType, type PeerId, type Transport, type TransportEvent } from '../net/types'
import { FRIEND_REST_TICKS } from './handRest'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'

class MockHub {
  hostTransport: Transport
  private hostHandler: ((e: TransportEvent) => void) | null = null
  private centrals = new Map<PeerId, (bytes: Uint8Array) => void>()

  constructor() {
    const deliver = (fn: (() => void) | undefined): Promise<void> => Promise.resolve().then(() => fn?.())
    this.hostTransport = {
      role: 'host',
      medium: 'local',
      maxPacket: 180,
      start: async () => {},
      stop: async () => {},
      sendPacket: (peer: PeerId, bytes: Uint8Array) => deliver(() => this.centrals.get(peer)?.(bytes)),
      on: (h) => {
        this.hostHandler = h
        return () => {}
      },
      peers: () => [...this.centrals.keys()],
    }
  }

  addClient(name: string, input: InputSource): { session: NetClientSession; connect: () => void } {
    const peer: PeerId = `central-${this.centrals.size + 1}`
    let clientHandler: ((e: TransportEvent) => void) | null = null
    this.centrals.set(peer, (bytes) => void Promise.resolve().then(() => clientHandler?.({ type: 'data', peer: 'host', bytes })))
    const clientTransport: Transport = {
      role: 'client',
      maxPacket: 180,
      medium: 'local',
      start: async () => {},
      stop: async () => {},
      sendPacket: (_p: PeerId, bytes: Uint8Array) =>
        Promise.resolve().then(() => this.hostHandler?.({ type: 'data', peer, bytes })),
      on: (h) => {
        clientHandler = h
        return () => {}
      },
      peers: () => ['host'],
    }
    const session = new NetClientSession(name, input, clientTransport)
    const connect = (): void => {
      void Promise.resolve().then(() => this.hostHandler?.({ type: 'peerConnected', peer }))
      void Promise.resolve().then(() => clientHandler?.({ type: 'peerConnected', peer: 'host' }))
    }
    return { session, connect }
  }
}

const makeInput = (): { source: InputSource; set: (c: Partial<InputCmd>) => void } => {
  let cur = emptyInput()
  return {
    source: { sample: () => ({ ...cur }) },
    set: (c) => {
      cur = { ...emptyInput(), ...c }
    },
  }
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0))
}

const SEED = 8401

const startPair = async (clientInput: InputSource, opening = false) => {
  const hub = new MockHub()
  const host = new NetHostSession(SEED, 'Host', makeInput().source, hub.hostTransport, 'normal', undefined, undefined, opening)
  const bob = hub.addClient('Bob', clientInput)
  await host.start()
  await bob.session.start()
  bob.connect()
  await flush()
  host.beginGame()
  await flush()
  const avatar = host.world.byId.get(host.peersBySlot.get(1)!.entityId!)!
  return { host, bob, avatar }
}

const step = async (host: NetHostSession, bob: ReturnType<MockHub['addClient']>, n = 1): Promise<void> => {
  for (let i = 0; i < n; i++) {
    host.tick()
    bob.session.tick()
    await flush()
  }
}

/** Put the host's own player on the exit so the next host tick advances the floor. */
const descend = (host: NetHostSession): void => {
  host.world.mission.exitUnlocked = true
  const p = host.self
  p.pos.x = p.prevPos.x = host.world.level.exit.x + 0.5
  p.pos.y = p.prevPos.y = host.world.level.exit.y + 0.5
}

describe('floor draft over co-op', () => {
  it("the client's hand arrives from the host, a tap picks through the host, and the hand closes", async () => {
    const input = makeInput()
    const picks = withDraftPicks(input.source)
    const { host, bob, avatar } = await startPair(picks)
    await step(host, bob, 3)
    descend(host)
    await step(host, bob, 16) // one floor advance + a 2 Hz state message
    const offer = floorDraftOffer(SEED, 1)
    expect(avatar.playerCtl!.draft!.offer).toEqual(offer)
    const clientHand = bob.session.renderView().self!.playerCtl!.draft
    expect(clientHand?.offer).toEqual(offer)
    expect(clientHand?.until).toBe(avatar.playerCtl!.draft!.until)
    // The client never touched its loadout: the gun is still vanilla on both sides.
    expect(weaponStack(avatar)!.mods ?? []).toEqual([])

    picks.pick(2)
    await step(host, bob, 4)
    expect(avatar.playerCtl!.draft).toBeUndefined()
    expect(weaponStack(avatar)!.mods).toEqual([{ id: offer[2], stacks: 1 }])
    expect(weaponStack(bob.session.renderView().self!)!.mods).toEqual([{ id: offer[2], stacks: 1 }])
    await step(host, bob, 16)
    expect(bob.session.renderView().self!.playerCtl!.draft).toBeUndefined()
  })

  it("a friend who is still hammering when the host takes the stairs takes no card by it, but does by a tap", async () => {
    let t = 0
    const thumb: InputSource = { sample: () => ({ ...emptyInput(), attack: t++ % 4 < 2 }) }
    const picks = withDraftPicks(thumb)
    const { host, bob, avatar } = await startPair(picks)
    await step(host, bob, 6)
    descend(host)
    await step(host, bob, 60)
    expect(avatar.playerCtl!.draft?.offer).toEqual(floorDraftOffer(SEED, 1))
    expect(weaponStack(avatar)!.mods ?? []).toEqual([])
    picks.pick(1)
    await step(host, bob, 4)
    expect(weaponStack(avatar)!.mods).toEqual([{ id: floorDraftOffer(SEED, 1)[1], stacks: 1 }])
  })

  it('a drafting client does not predict a walk the host will not make', async () => {
    const input = makeInput()
    const { host, bob, avatar } = await startPair(input.source)
    await step(host, bob, 3)
    descend(host)
    await step(host, bob, 16)
    expect(bob.session.renderView().self!.playerCtl!.draft).toBeDefined()
    const hostAt = { ...avatar.pos }
    input.set({ moveX: 1, moveY: 0.4 })
    await step(host, bob, 20)
    const self = bob.session.renderView().self!
    expect(avatar.pos).toEqual(hostAt)
    expect(Math.hypot(self.pos.x - hostAt.x, self.pos.y - hostAt.y)).toBeLessThan(0.05)
  })
})

describe('choosing a card by stick, over the link', () => {
  const shownTo = (bob: { session: NetClientSession }): number | undefined => bob.session.renderView().self?.playerCtl?.draft?.cursor

  it('the highlight moves at once, wherever in the half-second the push lands', async () => {
    for (let phase = 0; phase < 15; phase++) {
      const input = makeInput()
      const { host, bob, avatar } = await startPair(input.source)
      await step(host, bob, 3)
      descend(host)
      await step(host, bob, 16 + phase)
      expect(shownTo(bob), `phase ${phase}`).toBe(0)
      input.set({ moveX: 1 })
      await step(host, bob, 4)
      expect(avatar.playerCtl!.draft!.cursor, `phase ${phase}`).toBe(1)
      expect(shownTo(bob), `phase ${phase}`).toBe(1)
    }
  })

  it('a mouse on the last card of a friend`s phone brings the ring there, on both', async () => {
    for (let phase = 0; phase < 15; phase++) {
      let seen: () => DraftHand | undefined = () => undefined
      const picks = withDraftPicks(makeInput().source, () => seen())
      const { host, bob, avatar } = await startPair(picks)
      seen = () => bob.session.peekView().self?.playerCtl?.draft
      await step(host, bob, 3)
      descend(host)
      await step(host, bob, 16 + phase)
      picks.point(2)
      await step(host, bob, 6)
      expect([avatar.playerCtl!.draft!.cursor, shownTo(bob)], `phase ${phase}`).toEqual([2, 2])
      await step(host, bob, 30)
      expect(avatar.playerCtl!.draft!.cursor, `phase ${phase}`).toBe(2)
    }
  })

  it('the hand opens and closes at once too', async () => {
    const input = makeInput()
    const { host, bob } = await startPair(input.source)
    await step(host, bob, 3)
    descend(host)
    await step(host, bob, 4) // the stairs, and a snapshot to have a body again
    expect(shownTo(bob)).toBe(0)
    await step(host, bob, FRIEND_REST_TICKS) // time to read them (handRest.ts)
    input.set({ attack: true })
    await step(host, bob, 4)
    expect(shownTo(bob)).toBeUndefined()
  })

  it('ADVERSARIAL: a second set of stairs, the first hand still open, shows the new hand', async () => {
    for (let phase = 0; phase < 15; phase++) {
      const { host, bob, avatar } = await startPair(makeInput().source)
      await step(host, bob, 3)
      descend(host)
      await step(host, bob, 4 + phase)
      const first = avatar.playerCtl!.draft!
      descend(host)
      await step(host, bob, 4)
      const second = avatar.playerCtl!.draft!
      expect([second.cursor, second.until > first.until]).toEqual([0, true])
      expect(bob.session.renderView().self!.playerCtl!.draft, `phase ${phase}`).toMatchObject({ until: second.until, offer: second.offer })
    }
  })

  it('ADVERSARIAL: a stick held over, or a hand left alone, says nothing extra', async () => {
    const input = makeInput()
    const { host, bob } = await startPair(input.source)
    await step(host, bob, 3)
    descend(host)
    await step(host, bob, 4)
    const { queue } = host.peersBySlot.get(1)!
    const say = vi.spyOn(queue, 'queueReliable')
    const states = (): number => say.mock.calls.filter(([m]) => m[0] === MsgType.State).length
    // Nothing new: once in 45 ticks, in case the last one was lost.
    await step(host, bob, 90)
    expect(states()).toBe(2)
    input.set({ moveX: 1 })
    await step(host, bob, 2)
    expect(states()).toBe(2 + 1)
    await step(host, bob, 88)
    expect(states()).toBe(2 + 1 + 2)
  })
})

describe('input wire: the draft pick is an optional record tail', () => {
  const base: InputCmd = { ...emptyInput(), seq: 42, attack: true, hotbar: 1, aimX: 0, aimY: 1 }
  const edges = { attack: true, interact: false, special: false }

  it('a command without a pick carries no pick byte', () => {
    expect(encodeInput(base, edges).length).toBe(11)
    expect(decodeInput(encodeInput(base, edges)).cmd.draftPick).toBeUndefined()
    expect(encodeInput({ ...base, modSwap: 5 }, edges).length).toBe(13)
  })

  it('a pick costs one byte and round-trips, card 0 included', () => {
    for (const pick of [0, 1, 2, 254, 255]) {
      const bytes = encodeInput({ ...base, draftPick: pick }, edges)
      expect(bytes.length).toBe(12)
      const { cmd } = decodeInput(bytes)
      expect(cmd.draftPick).toBe(pick)
      expect(cmd.modSwap).toBeUndefined()
      expect(cmd.hotbar).toBe(1)
    }
  })

  it('a swap and a pick in one packet both survive', () => {
    const { cmd } = decodeInput(encodeInput({ ...base, modSwap: 0x0203, draftPick: 1 }, edges))
    expect(cmd.modSwap).toBe(0x0203)
    expect(cmd.draftPick).toBe(1)
  })

  it('an unencodable pick is dropped, and a stray byte is never read as one', () => {
    for (const bad of [-1, 256, 1000]) expect(encodeInput({ ...base, draftPick: bad }, edges).length).toBe(11)
    const plain = encodeInput(base, edges)
    expect(decodeInput(new Uint8Array([...plain, 3])).cmd.draftPick).toBeUndefined()
  })
})

describe('withDraftPicks', () => {
  it('rides exactly one sampled command, then clears', () => {
    const src = withDraftPicks({ sample: () => emptyInput() })
    expect(src.sample().draftPick).toBeUndefined()
    src.pick(1)
    expect(src.sample().draftPick).toBe(1)
    expect(src.sample().draftPick).toBeUndefined()
  })

  it('a later tap before the next sample wins; junk taps are ignored', () => {
    const src = withDraftPicks({ sample: () => emptyInput() })
    src.pick(0)
    src.pick(2)
    expect(src.sample().draftPick).toBe(2)
    for (const bad of [-1, 1.5, NaN, 255]) src.pick(bad)
    expect(src.sample().draftPick).toBeUndefined()
  })
})

describe('opening draft over co-op', () => {
  const open = (hub: MockHub) =>
    new NetHostSession(SEED, 'Host', makeInput().source, hub.hostTransport, 'normal', undefined, undefined, true)

  it('beginGame deals host and client the opening hand and the client hears it', async () => {
    const hub = new MockHub()
    const host = open(hub)
    const bob = hub.addClient('Bob', makeInput().source)
    await host.start()
    await bob.session.start()
    bob.connect()
    await flush()
    host.beginGame()
    await flush()
    const avatar = host.world.byId.get(host.peersBySlot.get(1)!.entityId!)!
    const offer = floorDraftOffer(SEED, OPENING_DRAFT_STREAM)
    expect(host.self.playerCtl!.draft).toMatchObject({ offer, opening: true, until: DRAFT_TICKS })
    expect(avatar.playerCtl!.draft).toMatchObject({ offer, opening: true, until: DRAFT_TICKS })
    await step(host, bob, 16)
    expect(bob.session.renderView().self!.playerCtl!.draft).toMatchObject({ offer, opening: true })
  })

  it('a client joining mid-opening is dealt the same hand; after the deadline, none', async () => {
    const hub = new MockHub()
    const host = open(hub)
    await host.start()
    host.beginGame()
    for (let i = 0; i < 5; i++) host.tick()
    const eve = hub.addClient('Eve', makeInput().source)
    await eve.session.start()
    eve.connect()
    await flush()
    const evAvatar = host.world.byId.get(host.peersBySlot.get(1)!.entityId!)!
    expect(evAvatar.playerCtl!.draft).toMatchObject({ opening: true, until: DRAFT_TICKS })
    host.world.tick = DRAFT_TICKS
    const lou = hub.addClient('Lou', makeInput().source)
    await lou.session.start()
    lou.connect()
    await flush()
    expect(host.world.byId.get(host.peersBySlot.get(2)!.entityId!)!.playerCtl!.draft).toBeUndefined()
  })

  it('a session without the opening deals none', async () => {
    const { host, avatar } = await startPair(makeInput().source)
    expect(host.self.playerCtl!.draft).toBeUndefined()
    expect(avatar.playerCtl!.draft).toBeUndefined()
  })
})

// The hand's deadline is a tick on the HOST's clock. A guest's phone runs a clock of
// its own, which starts when the phone does and never goes back; the two agree only
// in a first run that everybody was there for.
describe("a guest's countdown is the host's", () => {
  /** What each phone prints under its cards. */
  const clocks = ({ host, bob }: Awaited<ReturnType<typeof startPair>>): { host: number; guest: number } => {
    const [h, g] = [host.peekView(), bob.session.peekView()]
    return {
      host: handSecondsLeft(h.self!.playerCtl!.draft!.until, h),
      guest: handSecondsLeft(g.self!.playerCtl!.draft!.until, g),
    }
  }
  const agree = (c: { host: number; guest: number }): void => {
    expect(c.host).toBeGreaterThan(0)
    expect(Math.abs(c.guest - c.host)).toBeLessThanOrEqual(1)
  }

  it('in the first run', async () => {
    const pair = await startPair(makeInput().source, true)
    await step(pair.host, pair.bob, 45)
    agree(clocks(pair))
  })

  it('in the run after a long one, where it used to read 0s from the first card to the last', async () => {
    const pair = await startPair(makeInput().source, true)
    await step(pair.host, pair.bob, DRAFT_TICKS + 40)
    pair.host.restart()
    await flush()
    await step(pair.host, pair.bob, 45)
    agree(clocks(pair))
  })

  it('for a phone that came late, where it used to promise minutes', async () => {
    const hub = new MockHub()
    const host = new NetHostSession(SEED, 'Odile', makeInput().source, hub.hostTransport, 'normal')
    const bob = hub.addClient('Bram', makeInput().source)
    await host.start()
    host.beginGame()
    for (let i = 0; i < 3 * DRAFT_TICKS; i++) host.tick()
    await bob.session.start()
    bob.connect()
    await flush()
    await step(host, bob, 30)
    descend(host)
    await step(host, bob, 45)
    const pair = { host, bob, avatar: host.world.byId.get(host.peersBySlot.get(1)!.entityId!)! }
    expect(pair.avatar.playerCtl!.draft, 'Bram holds a hand').toBeDefined()
    agree(clocks(pair))
  })

  it('and it stands still when the host goes quiet, since nobody is dealing', async () => {
    const pair = await startPair(makeInput().source, true)
    await step(pair.host, pair.bob, 45)
    const before = clocks(pair)
    for (let i = 0; i < 300; i++) pair.bob.session.tick()
    expect(before.guest - clocks(pair).guest).toBeLessThanOrEqual(2)
  })
})

describe('a guest is told when the host starts over', () => {
  const told = (bob: ReturnType<MockHub['addClient']>): boolean | undefined => bob.session.peekView().startedOver

  it('out of a run that was still going, and not for ever', async () => {
    const { host, bob } = await startPair(makeInput().source, true)
    await step(host, bob, 30)
    expect(told(bob), 'the first run follows nothing').toBe(false)
    host.restart()
    await flush()
    await step(host, bob, 30)
    expect(told(bob)).toBe(true)
    expect(bob.session.peekView().self!.playerCtl!.draft, 'with a hand to print it over').toBeDefined()
    host.world.gameOver = true
    await step(host, bob, 30)
    host.restart(SEED + 1)
    await flush()
    await step(host, bob, 30)
    expect(told(bob), 'the run was over: nobody took it away').toBe(false)
  })

  it('and not when the host only says the admission again', async () => {
    const { host, bob } = await startPair(makeInput().source, true)
    await step(host, bob, 30)
    bob.connect() // the line changed path: Hello, Welcome, GameStart, Go once more
    await flush()
    await step(host, bob, 30)
    expect(told(bob)).toBe(false)
  })

  it('a host is never told about itself', async () => {
    const { host, bob } = await startPair(makeInput().source, true)
    await step(host, bob, 30)
    host.restart()
    expect(host.peekView().startedOver).toBeUndefined()
  })
})

// Bram has answered and is standing in a corridor with two people made of wax.
describe('who is still choosing, on every phone', () => {
  const crewOfThree = async () => {
    const hub = new MockHub()
    const host = new NetHostSession(SEED, 'Odile', makeInput().source, hub.hostTransport, 'normal')
    const [bram, cleo] = ['Bram', 'Cleo'].map((name) => {
      const picks = withDraftPicks(makeInput().source)
      return { picks, ...hub.addClient(name, picks) }
    })
    await host.start()
    for (const g of [bram, cleo]) {
      await g.session.start()
      g.connect()
      await flush()
    }
    host.beginGame()
    await flush()
    const run = async (n: number): Promise<void> => {
      for (let i = 0; i < n; i++) {
        host.tick()
        bram.session.tick()
        cleo.session.tick()
        await flush()
      }
    }
    await run(3)
    return { host, bram, cleo, run }
  }
  const reads = (s: NetClientSession | NetHostSession): string => {
    const view = s.peekView()
    const slots = stillChoosing(view, new Set([view.self!.playerCtl!.playerId])).map((e) => e.playerCtl!.playerId)
    return slots.length ? choosingText(slots) : ''
  }

  it('each hears of the others, and stops hearing when they have chosen', async () => {
    const { host, bram, cleo, run } = await crewOfThree()
    descend(host)
    await run(20)
    expect([host, bram.session, cleo.session].map(reads), 'everybody has cards of their own').toEqual(['', '', ''])
    bram.picks.pick(0)
    await run(20)
    expect([host, bram.session, cleo.session].map(reads)).toEqual(['', 'P1 and P3 are choosing cards', ''])
    cleo.picks.pick(1)
    await run(20)
    expect([host, bram.session, cleo.session].map(reads)).toEqual(['', 'P1 is choosing a card', 'P1 is choosing a card'])
    host.world.tick += DRAFT_TICKS
    await run(20)
    expect([host, bram.session, cleo.session].map(reads), 'time took the last card').toEqual(['', '', ''])
    expect(bram.session.peekView().entities.filter((e) => e.playerCtl?.draft)).toEqual([])
  })

  it('and reads whose step it was, unless it was their own', async () => {
    const { host, bram, cleo, run } = await crewOfThree()
    const titles = [host, bram.session, cleo.session].map((s, slot) => {
      const title = createHandTitle()
      return () => title(s.renderView(), new Set([slot]), false)
    })
    // Bram, who only wanted to see what was behind the door.
    const avatar = host.world.byId.get(host.peersBySlot.get(1)!.entityId!)!
    host.world.mission.exitUnlocked = true
    avatar.pos.x = avatar.prevPos.x = host.world.level.exit.x + 0.5
    avatar.pos.y = avatar.prevPos.y = host.world.level.exit.y + 0.5
    let last: string[] = []
    for (let i = 0; i < 20; i++) {
      await run(1)
      // The host has no log here: its view carries the events of the last tick.
      last = titles.map((t) => t())
    }
    expect(last).toEqual(['P2 FOUND THE EXIT — take one mod', FLOOR_TITLE, 'P2 FOUND THE EXIT — take one mod'])
  })
})
