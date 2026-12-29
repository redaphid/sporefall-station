import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { mulberry32 } from '../game/rng'
import type { EntityId, SimEvent } from '../game/types'
import { createBadges, LAST_BADGE, NAMES_IN_NEWS } from './badges'

// A gate, a clerk, and a box of 65,535 badges that nobody ever thought to count.

/** `aboard`: who stands on the station. `crew`: who has a seat. */
const gate = (crew: EntityId[] = [194]) => {
  const aboard = new Set<EntityId>()
  return { aboard, crew, badges: createBadges((id) => aboard.has(id), () => crew) }
}

describe('the clerk at the gate', () => {
  it.each([1, 2, 194, 4096, LAST_BADGE])('%i goes by its own number', (id) => expect(gate().badges.of(id)).toBe(id))

  it.each([LAST_BADGE + 1, LAST_BADGE * 2, LAST_BADGE * 2 + 1, 1e9, 2 ** 40])('%i is given one that fits in two bytes, and keeps it', (id) => {
    const { badges } = gate()
    const badge = badges.of(id)
    expect(badge).toBeGreaterThanOrEqual(1)
    expect(badge).toBeLessThanOrEqual(LAST_BADGE)
    for (let other = id + 1; other < id + 5000; other++) badges.of(other)
    expect(badges.of(id)).toBe(badge)
  })

  it('nobody is given what Bram wears, on his feet or six hours dead', () => {
    const { badges, aboard } = gate([2, 194, 195])
    aboard.add(2)
    for (let id = LAST_BADGE + 1; id < LAST_BADGE * 3; id++) if ([2, 194, 195].includes(badges.of(id))) throw new Error(`${id} came in as ${badges.of(id)}`)
  })

  it('nor what Tam wears, who came at midnight with a long number', () => {
    const { badges, crew } = gate()
    const tam = LAST_BADGE + 700
    crew.push(tam)
    const his = badges.of(tam)
    for (let id = tam + 1; id < tam + LAST_BADGE * 2 + 9; id++) if (badges.of(id) === his) throw new Error(`${id} has it`)
    expect(badges.of(tam)).toBe(his)
  })

  it('nor what the old locker wears that has stood here since the first box', () => {
    const { badges, aboard } = gate()
    aboard.add(300)
    expect(badges.of(LAST_BADGE + 300)).not.toBe(300)
    aboard.delete(300)
    expect(badges.of(LAST_BADGE * 2 + 300)).toBe(300)
  })

  it('and somebody who had to be given another keeps that one too, however many come after', () => {
    const { badges, aboard } = gate([194])
    const guest = LAST_BADGE + 194
    aboard.add(guest)
    const badge = badges.of(guest)
    expect(badge).not.toBe(194)
    for (let id = guest + 1; id < guest + LAST_BADGE; id++) if (badges.of(id) === badge) throw new Error(`${id} has it as well`)
    expect(badges.of(guest)).toBe(badge)
  })

  it('no two who stand here together wear the same, through three whole boxes of badges', () => {
    const rng = mulberry32(12)
    const { badges, aboard, crew } = gate([146, 147, 148])
    const wears = new Map<EntityId, number>()
    const inUse = new Set<number>(crew)
    // Six hundred of the furniture stay for the night. The rest are rivets.
    for (let id = 60_000; id < 260_000; id++) {
      aboard.add(id)
      const badge = badges.of(id)
      if (inUse.has(badge)) throw new Error(`${id} and somebody else are both ${badge}`)
      inUse.add(badge)
      wears.set(id, badge)
      if (wears.size <= 600) continue
      // Mostly one of the newest goes, now and then one who has been here all evening.
      const all = rng.next() < 0.9 ? id - rng.int(0, 5) : wears.keys().next().value!
      const goes = wears.has(all) ? all : id
      if (badges.of(goes) !== wears.get(goes)) throw new Error(`${goes} came as ${wears.get(goes)} and goes as ${badges.of(goes)}`)
      inUse.delete(wears.get(goes)!)
      aboard.delete(goes)
      wears.delete(goes)
    }
    for (const [id, badge] of wears) expect(badges.of(id)).toBe(badge)
  })
})

describe('a station with somebody on every badge', () => {
  it('keeps nobody waiting at the gate for ever', () => {
    const badges = createBadges(() => true, () => [])
    expect(badges.of(LAST_BADGE + 9)).toBeLessThanOrEqual(LAST_BADGE)
  })
})

describe('news of people with long numbers', () => {
  it('knows every word in the news that is somebody', () => {
    const types = readFileSync('src/game/types.ts', 'utf8')
    const told = types.slice(types.indexOf('export interface Blame'))
    const words = new Set([...told.matchAll(/(\w+)\??: EntityId(?:\[\])?/g)].map((m) => m[1]))
    expect(words.size).toBeGreaterThan(7)
    const wire = readFileSync('src/net/protocol/messages.ts', 'utf8')
    const added = wire.slice(wire.indexOf('export interface HitNews'), wire.indexOf('/** What the host looks up to say so'))
    for (const m of added.matchAll(/(\w+)\??: EntityId(?:\[\])?/g)) words.add(m[1])
    expect([...words].sort()).toEqual([...NAMES_IN_NEWS].sort())
  })

  it('calls each by the badge, and leaves every other figure alone', () => {
    const { badges } = gate()
    const [a, b, c] = [70_000, 70_001, 300]
    const events: SimEvent[] = [
      { type: 'hit', x: 1.5, y: 2, targetId: a, amount: 90_000, byPlayer: c },
      { type: 'activity', entityId: b, kind: 'cards', phase: 'start', seats: [a, c, b] },
      { type: 'raidRouted', groupId: 70_000, reason: 'leader', x: 1, y: 1, count: 3 },
    ]
    expect(badges.news(events)).toEqual([
      { ...events[0], targetId: badges.of(a) },
      { ...events[1], entityId: badges.of(b), seats: [badges.of(a), c, badges.of(b)] },
      events[2],
    ])
    expect(badges.of(a)).toBeLessThanOrEqual(LAST_BADGE)
  })

  it('passes on the news of an ordinary evening as it is', () => {
    const ev: SimEvent = { type: 'use', entityId: 12, byId: 194 }
    expect(gate().badges.news([ev])[0]).toBe(ev)
  })
})
