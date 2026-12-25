// A co-op guest's events arrive whenever the link delivers them, often between
// two frames of one tick. Every consumer (toasts, sparks, sound) reads a tick's
// events once, so renderView must hand each batch to a tick's FIRST frame.

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { emptyInput, type InputCmd, type SimEvent } from '../game/types'
import { decodeJson, encodeJson } from '../net/framing/codec'
import { joinEvents, type EventsMsg } from '../net/protocol/messages'
import { MsgType } from '../net/types'
import { createEventLog, createEventReader } from './eventLog'
import { HostSession } from './hostSession'
import { createInspect } from './inspect'
import type { NetClientSession } from './netClient'
import { netGuest, SELF, wire, type NetGuest } from './netGuestTestkit'

const cut = (wing: string): SimEvent => ({ type: 'powerCut', wing, byId: 1 })

describe("a net client's events in renderView", () => {
  it('reach a once-per-tick reader exactly once, in order, whenever they arrive', async () => {
    const g = await netGuest()
    const seen: SimEvent[] = []
    let lastTick = -1
    const frame = (): void => {
      const v = g.session.renderView()
      if (v.tick === lastTick) {
        expect(v.events, 'a second frame of a tick repeats nothing and takes nothing').toEqual([])
        return
      }
      lastTick = v.tick
      seen.push(...v.events)
    }

    const sent: SimEvent[] = []
    const send = (wing: string): void => {
      sent.push(cut(wing))
      g.events(cut(wing))
    }
    // Four frames a tick (120 Hz), with a delivery in every gap.
    for (let t = 0; t < 5; t++) {
      send(`${t}.before`)
      g.session.tick()
      for (let f = 0; f < 4; f++) {
        frame()
        send(`${t}.${f}`)
      }
    }
    g.session.tick()
    frame()

    expect(seen).toEqual(sent)
  })

  it('keeps every tick of a slow frame that ran several', async () => {
    const g = await netGuest()
    g.session.tick()
    g.events(cut('a'))
    g.session.tick()
    g.events(cut('b'))
    g.session.tick()
    expect(g.session.renderView().events).toEqual([cut('a'), cut('b')])
  })
})

describe('ticks that waited together on a slow link', () => {
  const envelope = (tick: number, ...events: SimEvent[]): Uint8Array => encodeJson(MsgType.Events, { tick, events })
  const ticks: [number, SimEvent[]][] = [
    [40, [cut('a'), cut('b')]],
    [41, [cut('c')]],
    [55, [cut('d')]],
  ]
  /** Everything on the guest that keeps or shows an event, after `messages`. */
  const kept = async (messages: Uint8Array[]) => {
    const g = await netGuest()
    const log = createEventLog()
    const read = createEventReader()
    const heard: SimEvent[] = []
    const inspect = createInspect({
      getWorld: () => undefined,
      getView: () => g.session.peekView(),
      sessionInfo: () => ({}),
      devWrites: true,
      version: '1',
    })
    const frame = (): void => {
      g.session.tick()
      const view = g.session.renderView()
      log.frame(view.tick, view.events)
      heard.push(...read({ ...view, eventLog: log.entries }))
      inspect.frame(view)
    }
    frame()
    for (const m of messages) g.deliver(m)
    frame()
    frame()
    return { heard, log: [...log.entries], console: inspect.ns.events(), debug: inspect.ns.verb('events') }
  }
  const apart = ticks.map(([tick, events]) => envelope(tick, ...events))

  it('are kept and shown exactly as if each had come alone', async () => {
    const joined = apart.reduce((a, b) => joinEvents(a, b)!)
    expect(decodeJson<EventsMsg>(joined).tick).toBe(40)
    const alone = await kept(apart)
    expect(alone.heard).toEqual(ticks.flatMap(([, events]) => events))
    expect(await kept([joined])).toEqual(alone)
  })

  it('and the tick on the envelope dates none of them', async () => {
    const alone = await kept(apart)
    const events = ticks.flatMap(([, evs]) => evs)
    for (const tick of [0, 55, -7, 1e12, null as unknown as number]) expect(await kept([envelope(tick, ...events)])).toEqual(alone)
  })
})

/** Input sources that read the session while it samples them. The mouse does:
 * it aims from where the player stands (main.ts, readPointerAim). */
const readers: [string, (s: NetClientSession) => { events: readonly SimEvent[] }][] = [
  ['peekView, as mouse aim does', (s) => s.peekView()],
  ['renderView, by mistake', (s) => s.renderView()],
]

describe.each(readers)('a guest whose input reads the session with %s', (_name, read) => {
  /** `ticks` and `frames` of one display pass, over ten passes. */
  it.each([
    { ticks: 1, frames: 1 },
    { ticks: 1, frames: 4 },
    { ticks: 4, frames: 1 },
    { ticks: 3, frames: 2 },
  ])('draws every event once, in order, at $ticks tick(s) then $frames frame(s)', async ({ ticks, frames }) => {
    let sampled = 0
    let taken = 0
    const g: NetGuest = await netGuest({
      sample: (): InputCmd => {
        sampled++
        taken += read(g.session).events.length
        return emptyInput()
      },
    })
    const sent: SimEvent[] = []
    const seen: SimEvent[] = []
    const send = (wing: string): void => {
      sent.push(cut(wing))
      g.events(cut(wing))
    }
    for (let pass = 0; pass < 10; pass++) {
      for (let t = 0; t < ticks; t++) {
        send(`${pass}.t${t}`)
        g.session.tick()
      }
      send(`${pass}.late`)
      for (let f = 0; f < frames; f++) seen.push(...g.session.renderView().events)
    }
    g.session.tick()
    seen.push(...g.session.renderView().events)
    expect(sampled).toBe(10 * ticks + 1)
    expect(seen).toEqual(sent)
    expect(taken, 'events the input source was handed').toBe(0)
  })
})

describe('peekView', () => {
  it('shows a guest the same world as the frame, and leaves the events for it', async () => {
    const g = await netGuest()
    g.snap(wire(9, 'door'))
    g.events(cut('a'))
    g.session.tick()
    const peek = g.session.peekView()
    expect(peek.self!.id).toBe(SELF)
    expect(peek.events).toEqual([])
    const drawn = g.session.renderView()
    expect(drawn.events).toEqual([cut('a')])
    expect({ ...drawn, events: [] }).toEqual(peek)
  })

  it('is the ordinary view on a host, whose events nobody can take', () => {
    const host = new HostSession(7, { sample: () => emptyInput() })
    host.tick()
    expect(host.peekView()).toEqual(host.renderView())
  })

  it('is what main.ts reads everywhere but the frame loop', () => {
    const main = readFileSync('src/main.ts', 'utf8')
    expect(main.match(/renderView/g), 'only the frame may take the events').toHaveLength(1)
    expect(main).toContain('const drawn = session.renderView()')
  })
})
