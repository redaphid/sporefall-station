import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { walledRoom, worldFromRows } from '../game/testkit'
import { serializeWorld } from '../game/serialize'
import { emptyInput } from '../game/types'
import { createWorld, type World } from '../game/world'
import { weaponStack } from '../game/systems/inventory'
import { withDraftPicks, type DraftPickSource } from '../input/draftPick'
import type { InputSource } from '../input/input'
import { FakeRtcNet } from '../net/transport/fakeRtc'
import { RtcTransport, type RtcOptions } from '../net/transport/rtcTransport'
import { Hub } from '../net/transport/testRelay'
import { HOST_AWAY_MS, WsTransport } from '../net/transport/wsTransport'
import { newCaller } from '../net/transport/wsWire'
import { openLog, readLog, wayBackLine, type LogDeps } from './captainsLog'
import type { Ticket } from './keptPlace'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'
import type { RoomCode } from './roomCode'

// The night ferry again. Odile is at the wheel, and Odile's thumb has just found the
// reload button. The ferry is in Odile's head, and nowhere else.
//
// Real sessions on the real transports, through the planner the relay runs, and a log
// that goes through storage as it does on a phone.

const STEP = 1000 / 30
const walk: InputSource = { sample: () => ({ ...emptyInput(), moveX: 1 }) }
const stand: InputSource = { sample: () => emptyInput() }
const DAKY = 'DAKY' as RoomCode

beforeEach(() => void vi.useFakeTimers())
const open: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of open.splice(0)) void stop()
  await vi.advanceTimersByTimeAsync(1000)
  vi.useRealTimers()
})

/** Storage that outlives the page, and one page at a time that has it open. */
const pocket = (): LogDeps & { kept: Map<string, string>; died(): void } => {
  const kept = new Map<string, string>()
  let held = false
  return {
    kept,
    store: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v), removeItem: (k) => void kept.delete(k) },
    locks: {
      request: async (_: string, __: LockOptions, f: (l: Lock | null) => unknown) => {
        if (held) return f(null)
        held = true
        await f({ name: _, mode: 'exclusive' })
        held = false
      },
    } as unknown as LogDeps['locks'],
    died: () => (held = false),
  }
}

const crossing = async ({ direct = true, guests = 1, makeWorld }: { direct?: boolean; guests?: number; makeWorld?: () => World } = {}) => {
  const hub = new Hub(20)
  const net = new FakeRtcNet()
  net.blocked = !direct
  const rtc: RtcOptions = { makePeerConnection: net.makePeerConnection }
  const phone = (role: 'host' | 'client', caller?: string) => {
    const t = new RtcTransport(new WsTransport(role, 'room', 'ws://x/ws', hub.connect, caller), rtc)
    open.push(() => t.stop())
    return t
  }
  const deps = pocket()
  const caller = newCaller()
  const wheel = withDraftPicks(stand)
  const makeHost = (t: RtcTransport): NetHostSession =>
    new NetHostSession(3, 'Odile', wheel, t, 'casual', undefined, makeWorld ?? ((seed, mode) => worldFromRows(walledRoom(40, 12), { seed, mode, hostile: false })))
  let line = phone('host', caller)
  let host = makeHost(line)
  await host.start()
  const log = (await openLog(deps))!
  const crew: { me: NetClientSession; line: RtcTransport; phases: string[]; ticket?: Ticket; thumb: DraftPickSource }[] = []
  const board = async (name: string, ticket?: Ticket) => {
    const t = phone('client')
    const thumb = withDraftPicks(walk)
    const friend = { line: t, phases: [] as string[], ticket: undefined as Ticket | undefined, me: undefined as unknown as NetClientSession, thumb }
    friend.me = new NetClientSession(name, thumb, t, undefined, { ticket, keep: (k) => void (friend.ticket = k), forget: () => void (friend.ticket = undefined) })
    friend.me.onPhaseChange = (p) => friend.phases.push(p)
    await friend.me.start()
    crew.push(friend)
    return friend
  }
  let atTheWheel = true
  const write = () => {
    const run = host.onPaper()
    return log.write(run && { room: DAKY, caller, run })
  }
  const sail = async (ms: number) => {
    for (let t = 0; t < ms; t += STEP) {
      if (atTheWheel) host.tick()
      for (const { me } of crew) me.tick()
      await vi.advanceTimersByTimeAsync(STEP)
    }
  }
  for (const name of ['Bram', 'Cleo'].slice(0, guests)) await board(name)
  await sail(4_000)
  host.beginGame()
  await sail(2_000)
  return {
    hub,
    net,
    deps,
    crew,
    board,
    sail,
    log,
    write,
    wheel,
    get host() {
      return host
    },
    /** The page is loaded again, or closed: it has time to write, and to say when it is back. */
    reload: () => {
      expect(write()).toBe(true)
      line.stepOut()
      atTheWheel = false
      deps.died()
    },
    /** The page dies on the spot. The browser hangs up for it, and nobody says anything
     * on the direct links: they go dead. */
    die: (how: { unseen?: boolean; code?: number } = { code: 1001 }) => {
      hub.breakLines('host', how)
      net.silent = true
      line.stepOut()
      net.silent = false
      atTheWheel = false
      deps.died()
    },
    /** The start menu, and the first button on it. */
    comeBack: async () => {
      const entry = await readLog(deps)
      if (!entry) return undefined
      line = phone('host', entry.caller)
      host = makeHost(line)
      host.takeUp(entry.run)
      await host.start()
      atTheWheel = true
      return entry
    },
  }
}

const bodies = (w: World) => w.entities.filter((e) => e.playerCtl).map((e) => ({ id: e.id, slot: e.playerCtl!.playerId, cash: e.playerCtl!.cash }))

describe('the host loads the page again', () => {
  it.each([
    ['on direct links', true],
    ['over the relay', false],
  ])('%s: a short wait, and everybody goes on where they were', async (_, direct) => {
    const f = await crossing({ direct, guests: 2 })
    f.host.world.entities.find((e) => e.playerCtl?.playerId === 2)!.playerCtl!.cash = 77
    const before = bodies(f.host.world)
    const tick = f.host.world.tick
    f.reload()
    await f.sail(5_000)
    expect(f.crew.map(({ me }) => [me.phase, me.linkStatus().hostOut])).toEqual([['reconnecting', true], ['reconnecting', true]])
    const entry = await f.comeBack()
    expect(wayBackLine(entry!)).toBe('Room DAKY, floor 1, with Bram and Cleo')
    await f.sail(6_000)
    expect(bodies(f.host.world)).toEqual(before)
    for (const { me, phases } of f.crew) {
      expect(me.phase).toBe('playing')
      expect(phases).not.toContain('ended')
      expect(phases).not.toContain('rejected')
      expect(me.linkStatus().path).toBe(direct ? 'p2p' : 'relay')
      // Their picture moves on, and they in it.
      expect(f.host.world.tick - me.renderView().snapshot!.tick).toBeLessThan(15)
      expect(f.host.world.byId.get(f.host.peersBySlot.get(me.slot)!.entityId!)!.status?.stun ?? 0).toBe(0)
    }
    expect(f.host.world.tick - tick).toBeGreaterThan(150)
    expect(f.host.peersBySlot.size).toBe(2)
    expect([f.hub.count('host'), f.hub.count('client')]).toEqual([1, 2])
  })

  it('the relay still counts the old line, for it never saw the page go', async () => {
    const f = await crossing({ direct: false })
    f.write()
    f.die({ unseen: true })
    await f.sail(1_000)
    await f.comeBack()
    await f.sail(6_000)
    expect(f.crew[0].me.phase).toBe('playing')
    expect(f.hub.count('host')).toBe(1)
  })

  it.each([
    ['over direct links', true],
    ['over the relay', false],
  ])('the page died without a word, %s, and the log is ten seconds old: they are back in that moment, all of them', async (_, direct) => {
    const f = await crossing({ guests: 2, direct })
    f.write()
    const then = f.host.world.tick
    await f.sail(10_000)
    f.die()
    await f.sail(2_000)
    const seen = f.crew[0].me.renderView().snapshot!.tick
    await f.comeBack()
    expect(f.host.world.tick).toBe(then)
    await f.sail(4_000)
    expect(f.host.world.tick).toBeLessThan(seen) // still short of what they had seen
    for (const { me } of f.crew) {
      expect(me.phase).toBe('playing')
      const at = me.renderView().snapshot!.tick
      expect(Math.abs(f.host.world.tick - at)).toBeLessThan(15)
    }
    await f.sail(10_000)
    expect(f.host.world.tick - f.crew[1].me.renderView().snapshot!.tick).toBeLessThan(15)
  })

  it.each([
    ['on direct links', true, {}],
    ['over the relay', false, {}],
    ['over a relay that never saw the page go', false, { unseen: true }],
  ])('the log was written upstairs, %s: everybody is upstairs again, and nobody walks into walls that are not there', async (_, direct, how) => {
    const f = await crossing({ guests: 2, direct, makeWorld: () => createWorld(3, 1, 'normal') })
    f.host.world.hostile = false
    const [{ me, thumb }, cleo] = f.crew
    f.write()
    await f.sail(2_000)
    const { exit } = f.host.world.level
    f.host.world.mission.exitUnlocked = true
    f.host.world.alarm = 2
    Object.assign(f.host.self.pos, { x: exit.x + 0.5, y: exit.y + 0.5 })
    await f.sail(1_000)
    f.host.world.entities.find((e) => e.playerCtl?.playerId === cleo.me.slot)!.dead = true
    await f.sail(1_000)
    expect([f.host.world.floor, me.renderView().floor, cleo.me.renderView().self!.dead]).toEqual([2, 2, true])
    const maps: number[] = []
    me.onLevelChange = () => maps.push(me.renderView().floor)
    f.die(how)
    await f.sail(3_000)
    await f.comeBack()
    await f.sail(5_000)
    expect(f.host.world.floor).toBe(1)
    for (const { me } of f.crew) {
      const [v, h] = [me.renderView(), f.host.renderView()]
      expect([me.phase, v.floor, v.alarm, v.missionText]).toEqual(['playing', 1, h.alarm, h.missionText])
      expect(v.level.solid).toEqual(h.level.solid)
      const own = f.host.world.byId.get(f.host.peersBySlot.get(me.slot)!.entityId!)!
      expect([v.self!.id, v.self!.dead ?? false]).toEqual([own.id, false])
      expect(Math.hypot(v.self!.pos.x - own.pos.x, v.self!.pos.y - own.pos.y)).toBeLessThan(0.5)
      expect(v.entities.every((e) => f.host.world.byId.get(e.id)?.archetype === e.archetype)).toBe(true)
    }
    expect(maps).toEqual([1])
    // And the way down is as it always was.
    f.host.world.mission.exitUnlocked = true
    Object.assign(f.host.self.pos, { x: exit.x + 0.5, y: exit.y + 0.5 })
    for (const pick of [f.wheel, thumb, cleo.thumb]) pick.pick(0)
    await f.sail(2_000)
    expect([me.renderView().floor, cleo.me.renderView().floor]).toEqual([2, 2])
    expect(me.renderView().level.solid).toEqual(f.host.world.level.solid)
    expect(maps).toHaveLength(2)
  })

  it('a host who is back where we are builds nobody a new station', async () => {
    const f = await crossing()
    const maps: number[] = []
    f.crew[0].me.onLevelChange = () => maps.push(1)
    f.reload()
    await f.sail(2_000)
    await f.comeBack()
    await f.sail(4_000)
    expect(f.crew[0].me.phase).toBe('playing')
    expect(maps).toEqual([])
  })

  it('"Run it back" afterwards starts the same station from the top, for everybody', async () => {
    const f = await crossing({ guests: 2 })
    f.host.restart(77)
    await f.sail(2_000)
    f.reload()
    await f.sail(2_000)
    await f.comeBack()
    await f.sail(4_000)
    // A friend tells the next run from this one by its number, and it must be the next.
    f.host.restart()
    await f.sail(3_000)
    expect(f.host.world.seed).toBe(77)
    for (const { me } of f.crew) {
      expect(me.phase).toBe('playing')
      expect(Math.abs(f.host.world.tick - me.renderView().snapshot!.tick)).toBeLessThan(15)
    }
  })

  it('what is written is what was: down to the last secret, and who had just waved goodbye', async () => {
    const f = await crossing({ guests: 2 })
    f.host.restart(77)
    await f.sail(2_000)
    f.host.peersBySlot.get(2)!.left = true
    const { world, ...was } = f.host.onPaper()!
    expect(was).toMatchObject({ seed: 77, epoch: 1, crew: [{ slot: 1, name: 'Bram' }, { slot: 2, name: 'Cleo', left: true }] })
    expect(was.crew.map((s) => s.token)).toEqual(f.crew.map(({ ticket }) => ticket!.token))
    f.reload()
    await f.comeBack()
    expect(f.host.onPaper()).toMatchObject(was)
    expect(f.host.world.tick).toBe(world.tick)
  })

  it('what the log knows and nobody else should is in no dump of the world, and so in no link', async () => {
    const f = await crossing({ guests: 2 })
    f.write()
    f.reload()
    const { caller, run } = (await f.comeBack())!
    await f.sail(3_000)
    const dump = JSON.stringify(serializeWorld(f.host.world))
    for (const secret of [caller, ...run.crew.map((s) => s.token)]) {
      expect([...f.deps.kept.values()].join()).toContain(secret)
      expect(dump).not.toContain(secret)
    }
  })

  it('until they are back, their figures stand where they stood', async () => {
    const f = await crossing()
    f.reload()
    await f.comeBack()
    expect(f.host.world.entities.find((e) => e.playerCtl?.playerId === 1)!.status!.stun).toBeGreaterThan(2000)
    expect(f.host.world.entities.find((e) => e.playerCtl?.playerId === 0)!.status?.stun ?? 0).toBe(0)
  })

  it('twice in a row, for a thumb that is not done', async () => {
    const f = await crossing()
    const before = bodies(f.host.world)
    f.reload()
    await f.sail(3_000)
    await f.comeBack()
    // The second page keeps the log the first one opened.
    expect(f.write()).toBe(true)
    await f.sail(4_000)
    expect(f.crew[0].me.phase).toBe('playing')
    expect(bodies(f.host.world)).toEqual(before)
  })
})

describe('tea took longer', () => {
  it('after the minute the crew reads HOST LEFT, and the code still finds everybody their own seat', async () => {
    const f = await crossing({ guests: 2 })
    const [bram] = f.crew
    const own = f.host.peersBySlot.get(bram.me.slot)!.entityId
    f.reload()
    await f.sail(HOST_AWAY_MS + 5_000)
    expect(f.crew.map(({ me }) => me.menuTitle())).toEqual(['HOST LEFT', 'HOST LEFT'])
    await f.comeBack()
    await f.sail(2_000)
    expect(f.host.peersBySlot.size).toBe(0)
    const again = await f.board('Bram', bram.ticket)
    await f.sail(5_000)
    expect(again.me.phase).toBe('playing')
    expect(f.host.peersBySlot.get(again.me.slot)!.entityId).toBe(own)
    expect(f.host.world.byId.get(own!)!.status?.stun).toBe(0)
  })

  it('and if nobody is left after twenty minutes, the run is still the captain\'s, alone', async () => {
    const f = await crossing({ guests: 2 })
    f.reload()
    for (const { me } of f.crew.splice(0)) void me.close()
    await vi.advanceTimersByTimeAsync(20 * 60_000)
    const entry = await f.comeBack()
    expect(entry).toBeDefined()
    await f.sail(290_000)
    expect(bodies(f.host.world)).toHaveLength(3) // the seats are kept, with all the time that anybody gets
    await f.sail(15_000)
    expect(bodies(f.host.world)).toMatchObject([{ slot: 0 }])
    expect([f.host.world.gameOver, f.host.self.dead]).toEqual([false, undefined])
    // And the door is open for somebody new.
    const ines = await f.board('Ines')
    await f.sail(4_000)
    expect(ines.me.phase).toBe('playing')
  })
})

describe('who was in it', () => {
  it('the captain is dead for good and watches: after the reload no less', async () => {
    const f = await crossing()
    f.host.self.dead = true
    await f.sail(500)
    expect(bodies(f.host.world)).toMatchObject([{ slot: 1 }])
    f.reload()
    await f.sail(2_000)
    await f.comeBack()
    await f.sail(4_000)
    expect(f.host.self.dead).toBe(true)
    expect(f.host.renderView().self?.playerCtl?.playerId).toBe(0)
    expect(f.crew[0].me.phase).toBe('playing')
    expect(bodies(f.host.world)).toMatchObject([{ slot: 1 }])
    // Bram finds the lift, and the captain steps out of it.
    const { exit } = f.host.world.level
    f.host.world.mission.exitUnlocked = true
    f.host.world.entities.find((e) => e.playerCtl)!.pos = { x: exit.x + 0.5, y: exit.y + 0.5 }
    await f.sail(500)
    expect(bodies(f.host.world)).toMatchObject([{ slot: 1 }, { slot: 0 }])
    expect(f.host.self.dead).toBeFalsy()
    expect(f.host.world.entities).toContain(f.host.self)
  })

  it('the captain was down: down they are again, with the time that was left, and Bram gets them up', async () => {
    const f = await crossing()
    const bram = () => f.host.world.byId.get(f.host.peersBySlot.get(1)!.entityId!)!
    f.host.self.playerCtl!.downed = { bleedTicks: 600, reviveProgress: 0 }
    await f.sail(1_000)
    const left = f.host.self.playerCtl!.downed!.bleedTicks
    expect(left).toBeLessThan(580)
    f.reload()
    await f.sail(40_000) // longer than they had, and nobody was there to count
    const entry = (await f.comeBack())!
    expect(entry.run.world.entities.find((e) => e.playerCtl?.playerId === 0)!.playerCtl!.downed!.bleedTicks).toBe(left)
    await f.sail(3_000)
    expect(f.host.self.playerCtl!.downed!.bleedTicks).toBeLessThan(left)
    expect(f.crew[0].me.phase).toBe('playing')
    expect(f.host.world.gameOver).toBe(false)
    // Bram walks to the far wall and stays there, as Bram does. Somebody lies at it.
    Object.assign(f.host.self.pos, { x: 38, y: bram().pos.y })
    await f.sail(12_000)
    expect(f.host.self.playerCtl!.downed).toBeUndefined()
    expect(f.host.self.dead).toBeFalsy()
  })

  it('the cards lay on the table: they still do, for whoever had not taken one, and for as long as was left', async () => {
    const f = await crossing({ guests: 2, makeWorld: () => createWorld(3, 1, 'normal') })
    const { exit } = f.host.world.level
    f.host.world.mission.exitUnlocked = true
    Object.assign(f.host.self.pos, { x: exit.x + 0.5, y: exit.y + 0.5 })
    await f.sail(500)
    expect(f.host.world.floor).toBe(2)
    f.crew[1].thumb.pick(1) // Cleo knows what they like
    await f.sail(1_000)
    const table = (w: World) =>
      [0, 1, 2].map((slot) => {
        const e = w.entities.find((q) => q.playerCtl?.playerId === slot)!
        const { draft } = e.playerCtl!
        return { offer: draft?.offer, left: draft && draft.until - w.tick, mods: weaponStack(e)!.mods ?? [] }
      })
    const before = table(f.host.world)
    expect(before.map((p) => [!!p.offer, p.mods.length])).toEqual([[true, 0], [true, 0], [false, 1]])
    f.reload()
    await f.sail(30_000) // longer than a hand is ever held
    expect(table((await f.comeBack())!.run.world)).toEqual(before)
    await f.sail(4_000)
    for (const [i, { me }] of f.crew.entries()) {
      expect(me.phase).toBe('playing')
      expect(me.renderView().self!.playerCtl!.draft?.offer, `on the phone of P${i + 2}`).toEqual(before[i + 1].offer)
    }
    f.wheel.pick(0)
    f.crew[0].thumb.pick(2)
    await f.sail(1_000)
    const [odile, bram, cleo] = table(f.host.world)
    expect([odile.offer, bram.offer, cleo.offer]).toEqual([undefined, undefined, undefined])
    expect(odile.mods).toEqual([{ id: before[0].offer![0], stacks: 1 }])
    expect(bram.mods).toEqual([{ id: before[1].offer![2], stacks: 1 }])
    expect(cleo.mods).toEqual(before[2].mods)
  })

  it('a friend whose phone was dark when the page went still has their seat', async () => {
    const f = await crossing({ guests: 2 })
    const cleo = f.crew.pop()!
    await cleo.line.stop()
    await f.sail(5_000)
    expect(f.host.peersBySlot.size).toBe(1)
    f.reload()
    await f.sail(2_000)
    await f.comeBack()
    await f.sail(60_000)
    const again = await f.board('Cleo', cleo.ticket)
    await f.sail(3_000)
    expect([again.me.phase, again.me.slot]).toEqual(['playing', cleo.me.slot])
    expect(bodies(f.host.world)).toHaveLength(3)
  })

  it('nor has one lost it whose phone was dark at "Run it back" as well: a seat, and no body in it yet', async () => {
    const f = await crossing({ guests: 2 })
    const cleo = f.crew.pop()!
    await cleo.line.stop()
    await f.sail(1_000)
    f.host.restart()
    await f.sail(1_000)
    expect(bodies(f.host.world).map((b) => b.slot)).toEqual([0, 1])
    f.reload()
    expect(wayBackLine((await f.comeBack())!)).toBe('Room DAKY, floor 1, with Bram and Cleo')
    await f.sail(4_000)
    expect(bodies(f.host.world).map((b) => b.slot), 'nobody stands about for them').toEqual([0, 1])
    const again = await f.board('Cleo', cleo.ticket)
    await f.sail(3_000)
    expect([again.me.phase, again.me.slot]).toEqual(['playing', cleo.me.slot])
    expect(bodies(f.host.world).map((b) => b.slot)).toEqual([0, 1, 2])
  })

  it('a friend who had said goodbye is not on the button, and may think better of it', async () => {
    const f = await crossing({ guests: 2 })
    const cleo = f.crew.pop()!
    const { ticket } = cleo
    await cleo.me.close()
    await f.sail(2_000)
    f.reload()
    const entry = await f.comeBack()
    expect(wayBackLine(entry!)).toBe('Room DAKY, floor 1, with Bram')
    await f.sail(2_000)
    const again = await f.board('Cleo', ticket)
    await f.sail(3_000)
    expect(again.me.slot).toBe(cleo.me.slot)
  })

  it('a stranger with the code and somebody else\'s seat number gets a seat of their own', async () => {
    const f = await crossing()
    f.reload()
    await f.sail(1_000)
    await f.comeBack()
    const { slot } = f.crew[0].ticket!
    const stranger = await f.board('Nobody You Know', { slot, token: 'guesswork' })
    await f.sail(6_000)
    expect(f.crew[0].me.slot).toBe(slot)
    expect(stranger.me.slot).not.toBe(slot)
    expect(bodies(f.host.world)).toHaveLength(3)
  })
})

describe('a run that is over', () => {
  it('leaves no way back', async () => {
    const f = await crossing()
    expect(f.host.onPaper()).toBeDefined()
    f.host.world.gameOver = true
    expect(f.host.onPaper()).toBeUndefined()
    f.write()
    f.deps.died()
    expect(await readLog(f.deps)).toBeUndefined()
  })

  it('"Main menu" is a goodbye, and nobody waits', async () => {
    const f = await crossing()
    f.write()
    const line = f.host.close()
    f.log.close()
    f.deps.died()
    await f.sail(1_000)
    await line
    expect(f.crew[0].me.menuTitle()).toBe('HOST LEFT')
    expect(f.deps.kept.size).toBe(0)
  })
})

describe('a real floor', () => {
  it.each([1, 3])('floor %i, ten seconds in: byte for byte the same station', async (floor) => {
    const f = await crossing({ makeWorld: () => createWorld(3, floor, 'normal') })
    await f.sail(10_000)
    f.reload()
    const before = JSON.stringify(serializeWorld(f.host.world))
    const entry = await f.comeBack()
    // Bram's body stands still until Bram is back in it. That is all.
    const after = entry!.run.world
    after.byId.get(f.crew[0].me.slot ? entry!.run.crew[0].entityId : -1)!.status!.stun = JSON.parse(before).entities.find((e: { id: number }) => e.id === entry!.run.crew[0].entityId).status.stun
    expect(JSON.stringify(serializeWorld(after))).toBe(before)
    await f.sail(5_000)
    expect(f.crew[0].me.phase).toBe('playing')
  })
})
