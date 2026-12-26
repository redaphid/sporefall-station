// Old tapes. A recording or a `?state=` link made before deaths carried the
// killing blow holds bare death events. The tape is not lying, it is only older
// than the question: replaying it must still come back green, and a tape that
// really does disagree must still come back red.

import { describe, expect, it } from 'vitest'
import { spawnNpc } from '../game/populate'
import { spawnPlayer } from '../game/player'
import { arm, walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type InputCmd, type SimEvent } from '../game/types'
import { tickWorld } from '../game/world'
import { asRecorded } from './asRecorded'
import { GameHarness } from './harness'
import { replay, type Recording } from './record'
import { captureState, StateRing, verifyStateLink, type StateLinkPayload } from './stateLink'

/** The same events, as a build from before the blow wrote them down. */
const forget = (events: SimEvent[]): SimEvent[] =>
  events.map((ev) => {
    if (ev.type !== 'death') return ev
    const bare = { ...ev }
    delete bare.dir
    delete bare.force
    return bare
  })

/** Forty ticks of seed 42, where somebody dies across town on tick 33 whatever
 * the player does about it. */
const tape = (): Recording => {
  const h = new GameHarness()
  h.create({ seed: 42 })
  h.start()
  h.startRecording()
  h.setInput(0, { attack: true, aimX: 1 })
  h.stepTicks(40)
  return h.stopRecording()
}

/** One rivet, one mutant, and the link taken on the very tick it drops. */
const linkOnTheKill = (): StateLinkPayload => {
  const w = worldFromRows(walledRoom(20, 10), { seed: 5 })
  const p = spawnPlayer(w, 0, 5.5, 5.5)
  arm(p, 'rivetDriver')
  const m = spawnNpc(w, 'mutant', 9.5, 5.5)
  m.speed = 0
  m.health!.hp = 5
  const ring = new StateRing(w)
  const inputs = new Map<number, InputCmd>([[0, { ...emptyInput(), attack: true, aimX: 1 }]])
  for (let i = 0; i < 60 && !w.events.some((e) => e.type === 'death'); i++) {
    tickWorld(w, inputs)
    ring.observe(w, inputs)
  }
  expect(w.events.some((e) => e.type === 'death')).toBe(true)
  return JSON.parse(JSON.stringify(captureState(w, {}, ring.rewind()))) as StateLinkPayload
}

describe('an old `?state=` link, taken on the tick of a death', () => {
  it('verifies as it was, and with the blow forgotten', () => {
    const link = linkOnTheKill()
    expect(verifyStateLink(link)).toMatchObject({ ok: true })
    link.world.events = forget(link.world.events)
    expect(verifyStateLink(link)).toMatchObject({ ok: true })
  })

  it('still goes red when the death it recorded is not the death that happened', () => {
    const link = linkOnTheKill()
    link.world.events = forget(link.world.events).map((e) => (e.type === 'death' ? { ...e, x: e.x + 1 } : e))
    expect(verifyStateLink(link)).toMatchObject({ ok: false, difference: { path: expect.stringMatching(/^events\[\d+\]\.x$/) } })
  })

  it('a NEW link whose blow points the wrong way is a real divergence', () => {
    const link = linkOnTheKill()
    link.world.events = link.world.events.map((e) => (e.type === 'death' ? { ...e, dir: 17 } : e))
    expect(verifyStateLink(link)).toMatchObject({ ok: false, difference: { path: expect.stringMatching(/\.dir$/) } })
  })
})

describe('an old recording', () => {
  it('of a beating, from before the blows had names', () => {
    const w = worldFromRows(walledRoom(20, 10), { seed: 5 })
    const p = spawnPlayer(w, 0, 5.5, 5.5)
    p.health!.iframes = 0
    Object.assign(spawnNpc(w, 'brute', 6.7, 5.5).ai!, { mode: 'aggro', targetId: p.id })
    const ring = new StateRing(w)
    const struck = (): boolean => w.events.some((e) => e.type === 'hit' && e.by === 'brute')
    for (let i = 0; i < 200 && !struck(); i++) {
      tickWorld(w, new Map())
      ring.observe(w, new Map())
    }
    expect(struck()).toBe(true)
    const link = JSON.parse(JSON.stringify(captureState(w, {}, ring.rewind()))) as StateLinkPayload
    expect(verifyStateLink(link)).toMatchObject({ ok: true })
    const retell = (by: string | undefined): StateLinkPayload => {
      const old = structuredClone(link)
      for (const e of old.world.events as { type: string; by?: string }[])
        if (e.type === 'hit') {
          if (by) e.by = by
          else delete e.by
        }
      return old
    }
    expect(verifyStateLink(retell(undefined))).toMatchObject({ ok: true })
    expect(verifyStateLink(retell('mutant'))).toMatchObject({ ok: false, difference: { path: expect.stringMatching(/\.by$/) } })
  })

  it('replays green with its deaths bare', () => {
    const rec = tape()
    expect(rec.ticks.flatMap((t) => t.events).filter((e) => e.type === 'death').length).toBeGreaterThan(0)
    expect(replay(rec).ok).toBe(true)
    const bare: Recording = { ...rec, ticks: rec.ticks.map((t) => ({ ...t, events: forget(t.events) })) }
    expect(JSON.stringify(bare)).not.toContain('"force"')
    expect(replay(bare)).toMatchObject({ ok: true, eventMismatches: [] })
  })

  it('replays red when the tape lost the death altogether', () => {
    const rec = tape()
    const redacted: Recording = { ...rec, ticks: rec.ticks.map((t) => ({ ...t, events: t.events.filter((e) => e.type !== 'death') })) }
    expect(replay(redacted).ok).toBe(false)
  })
})

describe('asRecorded', () => {
  const death = (over: object = {}): SimEvent => ({ type: 'death', x: 1, y: 2, entityId: 3, dir: 8, force: 60, ...over }) as SimEvent
  const hit: SimEvent = { type: 'hit', x: 1, y: 2, targetId: 3, amount: 4 }

  it('drops the blow only from the deaths the tape kept bare', () => {
    const [bare] = forget([death()])
    expect(asRecorded([hit, bare], [hit, death()])).toEqual([hit, bare])
    expect(asRecorded([hit, death()], [hit, death()])).toEqual([hit, death()])
    expect(asRecorded([bare, death({ entityId: 4 })], [death(), death({ entityId: 4 })])).toEqual([bare, death({ entityId: 4 })])
  })

  it('drops the dealer only from the hits the tape kept nameless', () => {
    const named = { ...hit, by: 'brute', took: 2 } as SimEvent
    const friendly = { ...hit, by: 'player', byPlayer: 9 } as SimEvent
    expect(asRecorded([hit, named], [named, named])).toEqual([hit, named])
    expect(asRecorded([hit], [friendly])).toEqual([hit])
    expect(asRecorded([named], [friendly])).toEqual([friendly])
    // Recorded since, by somebody long gone: what it took is said, and no name.
    const nameless = { ...hit, took: 2 } as SimEvent
    expect(asRecorded([nameless], [named])).toEqual([named])
  })

  it('drops what a shock took only where the tape never said', () => {
    const shock: SimEvent = { type: 'shock', x: 1, y: 2, targetId: 3 }
    const wet = { ...shock, amount: 25, by: 'electrified' } as SimEvent
    expect(asRecorded([shock, wet], [wet, wet])).toEqual([shock, wet])
  })

  it('drops who took the exit only where the tape never said', () => {
    const down: SimEvent = { type: 'floorChange', floor: 2 }
    const led: SimEvent = { ...down, bySlot: 0 }
    expect(asRecorded([down], [led])).toEqual([down])
    expect(asRecorded([{ ...led, bySlot: 1 }], [led])).toEqual([led])
    expect(asRecorded([down], [{ ...led, floor: 3 }])).toEqual([{ ...down, floor: 3 }])
  })

  it('leaves everything else exactly as it is: extra events, fewer events, other kinds', () => {
    expect(asRecorded([], [death()])).toEqual([death()])
    expect(asRecorded([hit], [death()])).toEqual([death()])
    expect(asRecorded([hit, hit], [])).toEqual([])
  })
})
