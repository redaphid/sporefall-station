// @vitest-environment happy-dom
//
// Eight bells, one clang. A stutter hands the synth several ticks of events in
// one call, and a pile of the same blast must still sound like one blast.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SimEvent } from '../game/types'
import { Sound } from './sound'

/** An audio clock that only counts the voices started on it. */
const voices: string[] = []
const param = () => ({ value: 0, setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {}, linearRampToValueAtTime: () => {} })
const node = (kind?: string) => {
  const n = {
    gain: param(),
    frequency: param(),
    connect: (to: unknown) => to,
    start: () => kind && voices.push(kind),
    stop: () => {},
  }
  return n
}
class FakeAudio {
  state = 'running'
  currentTime = 0
  sampleRate = 100
  destination = {}
  createGain = () => node()
  createOscillator = () => node('tone')
  createBufferSource = () => node('noise')
  createBiquadFilter = () => node()
  createBuffer = (_ch: number, n: number) => ({ getChannelData: () => new Float32Array(n) })
}

let clock = 10_000
beforeEach(() => {
  voices.length = 0
  vi.stubGlobal('AudioContext', FakeAudio)
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const boom: SimEvent = { type: 'explosion', x: 0, y: 0, radius: 2 }
const crack: SimEvent = { type: 'noise', x: 0, y: 0 }

describe('a stall`s worth of events in one call', () => {
  it('eight blasts sound once', () => {
    new Sound().handle(Array<SimEvent>(8).fill(boom))
    expect(voices).toEqual(['noise'])
  })

  it('sixty mixed bangs start one voice per kind, not sixty', () => {
    new Sound().handle(Array.from({ length: 60 }, (_, i) => (i % 2 ? boom : crack)))
    expect(voices.sort()).toEqual(['noise', 'tone'])
  })

  it('and the next blast, when its turn comes, sounds again', () => {
    const s = new Sound()
    s.handle([boom, boom])
    clock += 200
    s.handle([boom])
    expect(voices).toEqual(['noise', 'noise'])
  })
})
