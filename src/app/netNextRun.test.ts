// The lift doors shut on Bram's signal just as somebody pressed "Run it back".
//
// When he looked up they were a floor down without him, and his phone said that he
// had been away too long. It had been three seconds. Now they keep him a seat.
//
// Real sessions and the relay's own planner: a blink is a socket that closes.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DRAFT_TICKS } from '../game/systems/draft'
import { emptyInput, SIM_RATE } from '../game/types'
import { Hub } from '../net/transport/testRelay'
import { WsTransport } from '../net/transport/wsTransport'
import { MAX_PLAYERS } from '../net/types'
import type { KeptPlace, Ticket } from './keptPlace'
import { NetClientSession, PLACE_KEPT_MS } from './netClient'
import { NetHostSession, REJOIN_GRACE_TICKS } from './netHost'

let clock = 0
const still = { sample: () => emptyInput() }
const open: (() => void)[] = []

const run = async (ms: number, ...sessions: { tick: () => void }[]): Promise<void> => {
  for (let t = 0; t < ms; t += 100) {
    clock += 100
    for (const s of sessions) for (let i = 0; i < 3; i++) s.tick()
    await vi.advanceTimersByTimeAsync(100)
  }
}

const hosting = async (hub: Hub, cards = false) => {
  const line = new WsTransport('host', 'AF98', 'ws://relay/ws', hub.connect)
  const host = new NetHostSession(3, 'Odile', still, line, 'normal', () => clock, undefined, cards)
  await host.start()
  host.beginGame()
  open.push(() => void line.stop())
  const crew = () => host.world.entities.filter((e) => e.playerCtl && !e.dead)
  return Object.assign(host, {
    crew,
    slots: () => crew().map((e) => e.playerCtl!.playerId),
    /** Everybody is down, and the card is up. */
    lose: () => void (host.world.gameOver = true),
    heard: () => host.renderView().crewNews?.text,
  })
}

/** A phone, and what it keeps when the page is gone. `tunnel` cuts the line and
 * holds it cut: no way to the relay until `daylight`. */
const phone = async (hub: Hub, name: string, kept: { ticket?: Ticket } = {}) => {
  let dark = false
  let cut = (): void => {}
  const line = new WsTransport('client', 'AF98', 'ws://relay/ws', (url) => {
    if (dark) throw new Error('no signal')
    const socket = hub.connect(url)
    cut = () => socket.close()
    return socket
  })
  const place: KeptPlace = {
    ticket: kept.ticket,
    keep: ({ slot, token }) => void (kept.ticket = { slot, token }),
    forget: () => void (kept.ticket = undefined),
  }
  const me = new NetClientSession(name, still, line, () => clock, place)
  await me.start()
  open.push(() => void line.stop())
  await vi.advanceTimersByTimeAsync(50)
  return Object.assign(me, {
    kept,
    tunnel: async () => {
      dark = true
      cut()
      await vi.advanceTimersByTimeAsync(0)
    },
    daylight: () => void (dark = false),
  })
}

beforeEach(() => {
  clock = 0
  vi.useFakeTimers()
})
afterEach(() => {
  for (const close of open.splice(0)) close()
  vi.useRealTimers()
})

describe('a phone that blinks while somebody presses "Run it back"', () => {
  it('is in the new run, in its own seat, with a body of its own', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    const bram = await phone(hub, 'Bram')
    const cleo = await phone(hub, 'Cleo')
    await run(1000, host, bram, cleo)
    host.world.floor = 4
    host.lose()
    await run(1000, host, bram, cleo)
    await bram.tunnel()
    expect(bram.phase).toBe('reconnecting')

    host.restart()
    await run(1000, host, bram, cleo)
    expect(host.slots(), 'nobody stands about for him').toEqual([0, 2])

    bram.daylight()
    await run(5000, host, bram, cleo)
    expect(bram.phase).toBe('playing')
    expect(bram.rejectReason).toBe('')
    expect(host.slots().sort()).toEqual([0, 1, 2])
    const { self, floor, gameOver, level } = bram.renderView()
    expect(self?.playerCtl?.playerId).toBe(1)
    expect(self?.id).toBe(host.crew().find((e) => e.playerCtl!.playerId === 1)!.id)
    expect([floor, gameOver]).toEqual([1, false])
    expect([...level.tiles]).toEqual([...host.world.level.tiles])
    expect(bram.renderView().startedOver, 'the last run ended before his eyes').toBe(false)
  })

  it('and it is his: what he does there, the body does', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    const bram = await phone(hub, 'Bram')
    await run(500, host, bram)
    host.lose()
    await bram.tunnel()
    host.restart()
    bram.daylight()
    await run(5000, host, bram)
    for (const e of host.world.entities) if (e.ai) e.dead = true
    const body = host.crew()[1]
    body.playerCtl!.cash = 77
    const { x, y } = body.pos
    const sample = vi.spyOn(still, 'sample').mockReturnValue({ ...emptyInput(), moveX: 1, moveY: 0.4 })
    await run(1500, bram, host)
    sample.mockRestore()
    expect(Math.hypot(body.pos.x - x, body.pos.y - y)).toBeGreaterThan(0.3)
    expect(bram.renderView().self!.playerCtl!.cash).toBe(77)
  })

  it('on another station too, and he is told that they started over when the old run was still going', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    const bram = await phone(hub, 'Bram')
    await run(1000, host, bram)
    await bram.tunnel()
    host.restart(44)
    bram.daylight()
    await run(5000, host, bram)
    expect(bram.phase).toBe('playing')
    expect([...bram.renderView().level.tiles]).toEqual([...host.world.level.tiles])
    expect(bram.renderView().startedOver).toBe(true)
  })

  it('is dealt the opening hand like everybody else, if the others are still choosing', async () => {
    const hub = new Hub()
    const host = await hosting(hub, true)
    const bram = await phone(hub, 'Bram')
    await run(500, host, bram)
    host.lose()
    await bram.tunnel()
    host.restart()
    bram.daylight()
    await run(5000, host, bram)
    expect(host.world.tick).toBeLessThan(DRAFT_TICKS)
    expect(bram.renderView().self?.playerCtl?.draft?.offer).toEqual(host.self.playerCtl!.draft!.offer)
  })

  it('twice in a row, and again', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    const bram = await phone(hub, 'Bram')
    for (let i = 0; i < 4; i++) {
      await run(500, host, bram)
      host.lose()
      await bram.tunnel()
      host.restart()
      host.restart() // a thumb that bounces
      bram.daylight()
      await run(5000, host, bram)
      expect(bram.phase, `run ${i}`).toBe('playing')
      expect(host.slots()).toEqual([0, 1])
    }
  })

  it('a whole crew in the same tunnel: each gets their own seat', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    const friends = []
    for (let i = 1; i < MAX_PLAYERS; i++) friends.push(await phone(hub, `Friend ${i}`))
    await run(500, host, ...friends)
    host.lose()
    for (const f of friends) await f.tunnel()
    host.restart()
    expect(host.slots()).toEqual([0])
    for (const f of [...friends].reverse()) f.daylight()
    await run(6000, host, ...friends)
    expect(friends.map((f) => f.phase)).toEqual(friends.map(() => 'playing'))
    expect(friends.map((f) => f.renderView().self?.playerCtl?.playerId)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(new Set(host.crew().map((e) => e.id)).size).toBe(MAX_PLAYERS)
  })

  it('a phone whose app was killed finds the seat as well', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    const bram = await phone(hub, 'Bram')
    const cleo = await phone(hub, 'Cleo')
    await run(500, host, bram, cleo)
    const { token } = bram.kept.ticket!
    host.lose()
    await bram.tunnel() // and that page is never seen again
    await run(200, host, cleo)
    host.restart()
    await run(2000, host, cleo)
    const again = await phone(hub, 'Bram', bram.kept)
    await run(1000, host, again, cleo)
    expect(again.phase).toBe('playing')
    expect(again.renderView().self?.playerCtl?.playerId).toBe(1)
    expect(again.kept.ticket).toEqual({ slot: 1, token })
    expect(host.slots().sort()).toEqual([0, 1, 2])
  })
})

describe('the long tunnel', () => {
  const under = async (ms: number) => {
    const hub = new Hub()
    const host = await hosting(hub)
    const bram = await phone(hub, 'Bram')
    await run(500, host, bram)
    const body = host.crew()[1]
    await bram.tunnel()
    await run(ms, host, bram)
    return { host, bram, body }
  }

  it('is as long for his phone as it is for the host', () => {
    expect(PLACE_KEPT_MS).toBe((REJOIN_GRACE_TICKS / SIM_RATE) * 1000)
  })

  it.each([85_000, 95_000, 290_000])('%i ms of it, and he is back by himself, where he stood', async (ms) => {
    const { host, bram, body } = await under(ms)
    expect(bram.phase).toBe('reconnecting')
    bram.daylight()
    await run(4_000, host, bram)
    expect(bram.phase).toBe('playing')
    expect(host.crew()[1]).toBe(body)
    expect(bram.renderView().self!.id).toBe(body.id)
  })

  it('five minutes and a bit: his seat is gone, and so is the waiting', async () => {
    const { host, bram } = await under(PLACE_KEPT_MS + 3_000)
    expect(bram.phase).toBe('ended')
    expect(host.slots()).toEqual([0])
  })

  // Odile has not updated since last week.
  it('a host that keeps it for the old ninety seconds says so, and he stops calling', async () => {
    const { host, bram } = await under(89_000)
    for (const g of (host as unknown as { ghosts: Map<number, { expiresAtTick: number }> }).ghosts.values()) g.expiresAtTick = host.world.tick + 30
    await run(60_000, host, bram)
    expect(bram.phase).toBe('reconnecting')
    bram.daylight()
    await run(4_000, host, bram)
    expect([bram.phase, bram.rejectReason]).toEqual(['rejected', 'Away too long. Join again to start fresh'])
  })
})

describe('the seat is held no longer than it was', () => {
  it.each([5, 60, 240])('%i s away before the new run, and what is left of the five minutes after it', async (before) => {
    const hub = new Hub()
    const host = await hosting(hub)
    const bram = await phone(hub, 'Bram')
    await run(20_000, host, bram)
    host.lose()
    await bram.tunnel()
    await run(before * 1000, host)
    host.restart()
    await run((300 - before) * 1000 - 500, host)
    const seats = () => (host as unknown as { ghosts: Map<number, unknown> }).ghosts.size
    expect(seats()).toBe(1)
    await run(1000, host)
    expect(seats()).toBe(0)
    expect(host.crew()).toEqual([host.self]) // and it took nobody with it when it went
  })

  it('takes no body for theirs that only has the same number as the one they left', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    const bram = await phone(hub, 'Bram')
    await run(500, host, bram)
    const old = host.crew()[1].id
    host.lose()
    await bram.tunnel()
    host.restart()
    const cleo = await phone(hub, 'Cleo')
    await run(300, host, cleo)
    const hers = host.crew()[1]
    expect(hers.id, 'numbers are handed out again').toBe(old)
    bram.daylight()
    await run(5000, host, bram, cleo)
    expect(bram.renderView().self!.id).not.toBe(old)
    expect(cleo.renderView().self!.id).toBe(old)
    await bram.tunnel()
    await run(301_000, host, cleo)
    expect(host.crew()).toEqual([host.self, hers])
  })

  it('a stranger does not get it, and the seat is still free for him', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    const bram = await phone(hub, 'Bram')
    await run(500, host, bram)
    host.lose()
    await bram.tunnel()
    host.restart()
    const scrounger = await phone(hub, 'Bram', { ticket: { slot: 1, token: 'a good guess' } })
    await run(1000, host, scrounger)
    expect(scrounger.renderView().self?.playerCtl?.playerId).toBe(2)
    bram.daylight()
    await run(5000, host, bram, scrounger)
    expect(bram.renderView().self?.playerCtl?.playerId).toBe(1)
  })

  it('whoever said goodbye to the old run has no seat in this one, and comes as anyone would', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    const bram = await phone(hub, 'Bram')
    await run(500, host, bram)
    host.lose()
    await bram.close()
    await run(5000, host)
    host.restart()
    await run(8000, host)
    expect(host.heard(), 'he left the last one').toBeUndefined()
    const again = await phone(hub, 'Bram', bram.kept)
    await run(1000, host, again)
    expect(again.phase).toBe('playing')
    expect(host.slots()).toEqual([0, 1])
  })
})

describe('the run they come back to', () => {
  it('may be over again: he sees how it ended, and is in the next one', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    const bram = await phone(hub, 'Bram')
    await run(500, host, bram)
    host.lose()
    await bram.tunnel()
    host.restart()
    await run(3000, host)
    host.world.floor = 2
    host.lose()
    bram.daylight()
    await run(6000, host, bram)
    expect(bram.phase).toBe('playing')
    expect(bram.renderView()).toMatchObject({ gameOver: true, floor: 2 })
    expect(host.slots(), 'no body dropped into a run that is over').toEqual([0])
    expect(host.heard() ?? '').not.toMatch(/left/)

    // ...and the line may blink there as well.
    await bram.tunnel()
    await run(1000, host, bram)
    bram.daylight()
    await run(5000, host, bram)
    expect(bram.phase).toBe('playing')
    expect(host.slots()).toEqual([0])

    host.restart()
    await run(1000, host, bram)
    expect(host.slots()).toEqual([0, 1])
    expect(bram.renderView()).toMatchObject({ gameOver: false, floor: 1 })
    expect(bram.renderView().self?.playerCtl?.playerId).toBe(1)
  })

  it('tells the crew why there is one fewer, and that he is back', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    const bram = await phone(hub, 'Bram')
    await run(30_000, host, bram)
    host.lose()
    await bram.tunnel()
    host.restart()
    const said: string[] = []
    const listen = async (ms: number, ...who: { tick: () => void }[]) => {
      for (let t = 0; t < ms; t += 100) {
        await run(100, host, ...who)
        const line = host.heard()
        if (line && line !== said.at(-1)) said.push(line)
      }
    }
    await listen(20_000)
    bram.daylight()
    await listen(8000, bram)
    expect(said).toEqual(["P2's phone went quiet", 'P2 is back'])
  })

  it('a phone in the dark for good gives up when nobody keeps the seat any more', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    const bram = await phone(hub, 'Bram')
    await run(500, host, bram)
    host.lose()
    await bram.tunnel()
    host.restart()
    await run(PLACE_KEPT_MS + 3000, host, bram)
    expect(bram.phase).toBe('ended')
    expect(host.slots()).toEqual([0])
  })
})
