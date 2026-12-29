// @vitest-environment happy-dom
//
// Ilse's phone rang on floor two. When she had hung up, the barrels still went off, the
// brute still snorted, and not a sound of it reached her. She thought it was her ears.
//
// When the synth can be heard, and what becomes of a sound that nobody can hear.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SimEvent } from '../game/types'
import { Sound } from './sound'

/** A browser's audio, with the rules it has about being heard. */
const phone = {
  /** Let it play: from a press on, as a rule. */
  lets: false,
  /** 'interrupted' until whoever is calling hangs up. */
  call: false,
  made: [] as Audio[],
}
const param = () => ({ value: 0, setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {}, linearRampToValueAtTime: () => {} })
class Audio {
  state = 'suspended'
  currentTime = 0
  sampleRate = 100
  destination = {}
  asked = 0
  /** What was put on it: with its clock running, and with its clock standing. */
  played = 0
  piled = 0
  stuck = false
  constructor() {
    phone.made.push(this)
  }
  private node = () => ({
    gain: param(),
    frequency: param(),
    connect: (to: unknown) => to,
    start: () => void (this.state === 'running' ? this.played++ : this.piled++),
    stop: () => {},
  })
  createGain = this.node
  createOscillator = this.node
  createBufferSource = this.node
  createBiquadFilter = this.node
  createBuffer = (_: number, n: number) => ({ getChannelData: () => new Float32Array(n) })
  resume = () => {
    this.asked++
    if (phone.call || this.stuck || !phone.lets) return Promise.reject(new Error('not allowed'))
    this.state = 'running'
    return Promise.resolve()
  }
  close = () => {
    this.state = 'closed'
    return Promise.resolve()
  }
}

let clock = 10_000
/** Every listener a test's synth put up, so that the next one is alone. */
let up: [EventTarget, string, EventListenerOrEventListenerObject, unknown][] = []
beforeEach(() => {
  Object.assign(phone, { lets: false, call: false, made: [] })
  for (const target of [window, document]) {
    const add = target.addEventListener.bind(target)
    vi.spyOn(target, 'addEventListener').mockImplementation(((type: string, on: EventListenerOrEventListenerObject, how?: unknown) => {
      up.push([target, type, on, how])
      add(type, on, how as AddEventListenerOptions)
    }) as never)
  }
  vi.stubGlobal('AudioContext', Audio)
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
})
afterEach(() => {
  for (const [target, type, on, how] of up) target.removeEventListener(type, on, how as AddEventListenerOptions)
  up = []
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const boom: SimEvent = { type: 'explosion', x: 0, y: 0, radius: 2 }
const all: SimEvent[] = [boom, { type: 'missionComplete' }, { type: 'stationAlert' }, { type: 'pickup' }, { type: 'death', x: 0, y: 0, entityId: 9 }] as SimEvent[]
const press = (type = 'pointerup'): void => {
  phone.lets = type !== 'pointerdown' // a finger that lands is no leave yet
  window.dispatchEvent(new Event(type, { cancelable: true }))
  phone.lets = false
}
const sight = (state: DocumentVisibilityState): void => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  document.dispatchEvent(new Event('visibilitychange'))
}
const last = (): Audio => phone.made.at(-1)!
const bang = (s: Sound): number => {
  clock += 5000
  const before = last()?.played ?? 0
  s.handle([boom])
  return last().played - before
}

describe('from the first press on', () => {
  it.each(['pointerup', 'touchend', 'keydown'])('%s lets it be heard', (type) => {
    const s = new Sound()
    press(type)
    expect(bang(s)).toBe(1)
  })

  it('a finger that lands is not enough on some phones: the one that lifts is asked as well', () => {
    const s = new Sound()
    press('pointerdown')
    expect(bang(s)).toBe(0)
    press('pointerup')
    expect(bang(s)).toBe(1)
  })

  it('a press that a button keeps to itself counts too', () => {
    const s = new Sound()
    const button = document.body.appendChild(document.createElement('button'))
    button.addEventListener('pointerup', (ev) => ev.stopPropagation())
    phone.lets = true
    button.dispatchEvent(new Event('pointerup', { bubbles: true }))
    phone.lets = false
    expect(bang(s)).toBe(1)
    button.remove()
  })
})

describe('before it can be heard', () => {
  it('nothing is put on it: an hour of blasts does not go off at the first press', () => {
    const s = new Sound()
    for (let i = 0; i < 600; i++) {
      clock += 6000
      s.handle(all)
    }
    expect([last().played, last().piled]).toEqual([0, 0])
    press()
    expect([last().played, last().piled]).toEqual([0, 0])
    expect(bang(s)).toBe(1)
  })

  it('and it is not asked for sixty times a second', () => {
    const s = new Sound()
    for (let i = 0; i < 600; i++) {
      clock += 1000 / 60
      s.handle(all)
    }
    expect(last().asked).toBeGreaterThan(5)
    expect(last().asked).toBeLessThan(12)
  })

  it('a friend back on their feet is not kept for later either', () => {
    const s = new Sound()
    s.revived()
    expect(last().piled).toBe(0)
  })
})

describe('after a call', () => {
  const inCall = (): Sound => {
    const s = new Sound()
    press()
    expect(bang(s)).toBe(1)
    phone.call = true
    last().state = 'interrupted'
    sight('hidden')
    expect(bang(s)).toBe(0)
    return s
  }

  it('it is back as soon as they are, where the phone lets it', () => {
    const s = inCall()
    phone.call = false
    phone.lets = true
    sight('visible')
    expect(bang(s)).toBe(1)
    expect(phone.made).toHaveLength(1)
  })

  it('or else at the first press', () => {
    const s = inCall()
    phone.call = false
    sight('visible')
    expect(bang(s)).toBe(0)
    press()
    expect(bang(s)).toBe(1)
    expect(phone.made).toHaveLength(1)
  })

  it('nobody asks while the page is out of sight', () => {
    inCall()
    const { asked } = last()
    phone.call = false
    phone.lets = true
    sight('hidden')
    expect([last().asked, last().state]).toEqual([asked, 'interrupted'])
  })

  it('one tap is one try, though it is four events long', () => {
    inCall()
    sight('visible')
    for (const type of ['pointerdown', 'pointerup', 'touchend', 'keydown']) {
      press(type)
      clock += 90
    }
    expect(phone.made).toHaveLength(1)
    clock += 1000
    for (const type of ['pointerdown', 'pointerup', 'touchend', 'keydown']) {
      press(type)
      clock += 90
    }
    expect(phone.made).toHaveLength(2)
  })

  it('coming back is a new start: one that slept through many presses gets its moment', () => {
    inCall()
    press()
    clock += 5000
    sight('visible')
    phone.call = false
    press()
    expect(phone.made).toHaveLength(1)
    expect(last().state).toBe('running')
  })

  it('a call that never took the page away is no other: hung up, pressed, heard', () => {
    const s = new Sound()
    for (let round = 0; round < 8; round++) {
      press()
      expect(bang(s)).toBe(1)
      press()
      last().state = 'interrupted'
      last().stuck = true
      press()
      clock += 1200
      press()
      expect(bang(s)).toBe(1)
    }
  })

  it('or by itself, when a sound asks at a good moment', () => {
    const s = inCall()
    phone.call = false
    phone.lets = true
    bang(s) // this one asks
    expect(bang(s)).toBe(1)
  })

  it('one that never wakes again is changed for a new one, at a press', () => {
    const s = inCall()
    phone.call = false
    const old = last()
    old.stuck = true
    sight('visible')
    press()
    expect(phone.made).toHaveLength(1) // give it a moment
    clock += 1200
    press()
    expect(phone.made).toHaveLength(2)
    expect(old.state).toBe('closed')
    expect(bang(s)).toBe(1)
  })

  it('pressing about all through a long call does not make a hundred of them', () => {
    const s = inCall()
    sight('visible')
    for (let i = 0; i < 300; i++) {
      clock += 700
      press()
    }
    expect(phone.made.length).toBeLessThanOrEqual(4)
    phone.call = false
    press()
    expect(bang(s)).toBe(1)
  })

  it('and the next call finds the same help', () => {
    const s = inCall()
    for (let round = 0; round < 6; round++) {
      phone.call = false
      last().stuck = true
      sight('visible')
      press()
      clock += 1200
      press()
      expect(bang(s)).toBe(1)
      press()
      last().state = 'interrupted'
    }
    expect(phone.made).toHaveLength(7)
  })
})

describe('while it plays', () => {
  it('a press leaves it alone', () => {
    const s = new Sound()
    press()
    const { asked } = last()
    for (let i = 0; i < 50; i++) {
      clock += 3000
      press()
    }
    expect([phone.made.length, last().asked]).toEqual([1, asked])
    expect(bang(s)).toBe(1)
  })

  it('a device without audio stays silent, and nothing breaks', () => {
    vi.stubGlobal('AudioContext', class {
      constructor() {
        throw new Error('no sound card')
      }
    })
    const s = new Sound()
    expect(() => {
      press()
      clock += 5000
      press()
      s.handle(all)
      s.revived()
      sight('visible')
    }).not.toThrow()
  })
})
