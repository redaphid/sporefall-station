// Bram answers his sister in the middle of a raid. Odile does not stop shooting for it.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { spawnNpc } from '../game/populate'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type SimEvent } from '../game/types'
import type { Entity } from '../game/entity'
import { Hub } from '../net/transport/testRelay'
import { WsTransport } from '../net/transport/wsTransport'
import { createFallReader } from '../ui/whatGotYou'
import { createEventLog } from './eventLog'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'
import { AWAY_MS, createNewsBox, SETTLE_MS } from './oldNoise'

const BRAM = 7
const hit = (targetId = 40): SimEvent => ({ type: 'hit', x: 3, y: 4, targetId, amount: 9 })
const bang: SimEvent = { type: 'explosion', x: 3, y: 4, radius: 2 }
const card: SimEvent = { type: 'pickup', entityId: 12, byId: 6, itemId: 'keycard.cryo' }
const crisps: SimEvent = { type: 'pickup', entityId: 13, byId: 6, itemId: 'medkit' }

describe('the box the news lies in', () => {
  it('tells everything, in order and once, to whoever keeps looking', () => {
    const box = createNewsBox()
    const said = [hit(), bang, crisps, hit(BRAM), card]
    for (const ev of said) box.hear(ev, 100)
    expect(box.tell(5000, BRAM)).toEqual({ events: said, missed: [] }) // a slow phone is not a phone in a pocket
    expect(box.tell(5033, BRAM)).toEqual({ events: [], missed: [] })
  })

  it('tells whoever comes back what is still so, and not what only made a noise', () => {
    const box = createNewsBox()
    const lockdown: SimEvent = { type: 'lockdown' }
    for (const ev of [hit(), lockdown, bang, crisps, card]) box.hear(ev, 100)
    box.back(20_000)
    expect(box.tell(20_010, BRAM)).toEqual({ events: [lockdown, card], missed: [] })
  })

  it('a cord between two creatures is news for as long as it holds', () => {
    const box = createNewsBox()
    const cord: SimEvent = { type: 'tether', by: 6, a: 40, b: 41, ticks: 120 }
    const later: SimEvent = { ...cord, by: BRAM }
    box.hear(cord, 15_000)
    box.hear(later, 18_000)
    box.back(20_000)
    expect(box.tell(20_010, BRAM)).toEqual({ events: [later], missed: [] })
  })

  it('keeps apart what was done to them: it makes no noise either, and they may ask', () => {
    const box = createNewsBox()
    const fall: SimEvent = { type: 'death', x: 1, y: 1, entityId: BRAM }
    const other: SimEvent = { type: 'death', x: 1, y: 1, entityId: 40 }
    for (const ev of [hit(BRAM), hit(), other, fall]) box.hear(ev, 100)
    box.back(20_000)
    expect(box.tell(20_010, BRAM)).toEqual({ events: [], missed: [hit(BRAM), fall] })
  })

  it('knows nobody without a body, and does not mix them up with a stranger', () => {
    const box = createNewsBox()
    box.hear(hit(BRAM), 100)
    box.back(20_000)
    expect(box.tell(20_010)).toEqual({ events: [], missed: [] })
  })

  it('still warns of a shell in the air and a fuse that burns', () => {
    const lob: SimEvent = { type: 'lob', entityId: 9, shell: 10, x: 1, y: 1, tx: 5, ty: 5, ticks: 30 }
    const charge: SimEvent = { type: 'sapperCharge', entityId: 9, doorId: 11, x: 1, y: 1, fuse: 48 }
    const box = createNewsBox()
    box.hear(lob, 18_000) // down since a second
    box.hear(charge, 18_000) // gone off as well
    box.hear(lob, 19_500)
    box.hear(charge, 19_500)
    box.back(20_000)
    expect(box.tell(20_010).events).toEqual([lob, charge])
  })

  it('gives a phone that slept a moment to read what lies there, and then every bang counts', () => {
    const box = createNewsBox()
    box.back(20_000)
    box.hear(hit(), 20_000 + SETTLE_MS - 1)
    expect(box.tell(20_000 + SETTLE_MS - 1).events).toEqual([])
    box.hear(hit(), 20_000 + SETTLE_MS - 1)
    expect(box.tell(20_000 + SETTLE_MS).events).toEqual([hit()])
  })
})

describe('the raid Bram did not see', () => {
  beforeEach(() => void vi.useFakeTimers())
  const lines: WsTransport[] = []
  afterEach(() => {
    for (const line of lines.splice(0)) void line.stop()
    vi.useRealTimers()
  })

  const raid = async () => {
    let clock = 0
    const hub = new Hub(20)
    const dial = (role: 'host' | 'client') => {
      const line = new WsTransport(role, 'LOUD', 'ws://relay/ws', hub.connect)
      lines.push(line)
      return line
    }
    const still = { sample: () => emptyInput() }
    const gun = { sample: () => ({ ...emptyInput(), aimX: 1, attack: true }) }
    const odile = new NetHostSession(7, 'Odile', gun, dial('host'), 'casual', () => clock, (seed, mode) => worldFromRows(walledRoom(24, 10), { seed, mode, hostile: true }))
    const bram = new NetClientSession('Bram', still, dial('client'), () => clock)
    const log = createEventLog()
    const got = createFallReader()
    const pictures: { events: readonly SimEvent[]; fall: ReturnType<typeof got> }[] = []
    const bodyOf = (slot: number): Entity => odile.world.entities.find((e) => e.playerCtl?.playerId === slot)!
    /** `s` seconds of it, with Bram's eyes on it or not. */
    const run = async (s: number, looks = true): Promise<void> => {
      for (let t = 0; t < s * 30; t++) {
        clock += 1000 / 30
        odile.tick()
        if (looks) {
          bram.tick()
          const view = bram.renderView()
          log.frame(view.tick, [...(view.missed ?? []), ...view.events])
          pictures.push({ events: view.events, fall: got({ ...view, eventLog: log.entries }) })
        }
        await vi.advanceTimersByTimeAsync(t % 3 === 0 ? 34 : 33)
      }
    }
    void odile.start()
    await vi.advanceTimersByTimeAsync(500)
    void bram.start()
    await run(1)
    odile.beginGame()
    await run(1)
    Object.assign(bodyOf(0).pos, { x: 3, y: 3 })
    Object.assign(bodyOf(1).pos, { x: 3, y: 7 })
    for (const slot of [0, 1]) delete bodyOf(slot).playerCtl!.draft
    /** One more of them, right in front of Odile's gun. */
    const target = () => Object.assign(spawnNpc(odile.world, 'mutant', 6, 3).health!, { hp: 5, max: 5 })
    await run(1)
    pictures.length = 0
    return { odile, bram, run, target, bodyOf, pictures }
  }
  const count = (events: readonly SimEvent[], type: SimEvent['type']): number => events.filter((ev) => ev.type === type).length
  const all = (pictures: { events: readonly SimEvent[] }[]): SimEvent[] => pictures.flatMap((p) => p.events)

  it('is loud while he looks, and over when he comes back', async () => {
    const { run, target, pictures } = await raid()
    target()
    await run(2)
    expect(count(all(pictures), 'hit')).toBeGreaterThan(0)
    expect(count(all(pictures), 'death')).toBe(1)
    pictures.length = 0
    for (let i = 0; i < 6; i++) {
      target()
      await run(3, false)
    }
    await run(0.4)
    expect(all(pictures).filter((ev) => ev.type === 'hit' || ev.type === 'death')).toEqual([])
    await run(1)
    pictures.length = 0
    target()
    await run(2)
    expect(count(all(pictures), 'death')).toBe(1)
  })

  it('has a name for what got him, though he was not there', async () => {
    const { odile, run, bodyOf, pictures } = await raid()
    const brute = spawnNpc(odile.world, 'brute', 4.2, 7)
    Object.assign(brute.health!, { hp: 9000, max: 9000 })
    // He looks away as it lifts its arm: the blow lands before the host takes him for
    // asleep, and nothing hurts him any more.
    Object.assign(bodyOf(1).health!, { hp: 1, iframes: 0 })
    for (let i = 0; i < 300 && !brute.ai!.attack; i++) await run(1 / 30)
    expect(bodyOf(1).playerCtl!.downed).toBeUndefined()
    await run(15, false)
    expect(bodyOf(1).playerCtl?.downed ?? bodyOf(1).dead).toBeTruthy()
    pictures.length = 0
    await run(1)
    expect(pictures.at(-1)!.fall?.[0]?.by).toBe('brute')
    // And nobody hits him a second time for it.
    expect(all(pictures).filter((ev) => ev.type === 'hit' && ev.targetId === bodyOf(1).id)).toEqual([])
  })

  it('a phone that stutters is no phone in a pocket', async () => {
    const { run, target, pictures } = await raid()
    target()
    await run(AWAY_MS / 1000 - 0.3, false)
    await run(0.4)
    expect(count(all(pictures), 'death')).toBe(1)
  })
})
