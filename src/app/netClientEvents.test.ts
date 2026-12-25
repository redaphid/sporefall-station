// A co-op guest's events arrive whenever the link delivers them, often between
// two frames of one tick. Every consumer (toasts, sparks, sound) reads a tick's
// events once, so renderView must hand each batch to a tick's FIRST frame.

import { describe, expect, it } from 'vitest'
import type { SimEvent } from '../game/types'
import { netGuest } from './netGuestTestkit'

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
