// @vitest-environment happy-dom
//
// Fire rate, and there the glass ended. Odile has the phone against a crate and the
// controller in her lap, and the card goes on for six lines that she was never told of.
//
// happy-dom lays nothing out, so the card gets its measures here; e2e/reads-on.mjs asks
// a real browser.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { spawnPlayer } from '../game/player'
import { createWorld } from '../game/world'
import { createPauseOverlay } from './pauseOverlay'
import { createReadOn, READ_PX_PER_S } from './readOn'
import type { RenderView } from '../app/session'

const pad = (y = 0, over: Partial<Gamepad> = {}): Gamepad =>
  ({ id: 'pad', index: 0, mapping: 'standard', connected: true, axes: [0, 0, 0, y], buttons: [], ...over }) as unknown as Gamepad

/** A card so high, with so much on it, and a scroll that stops at both ends like a real one. */
const sized = (el: HTMLElement, box: { has: number; needs: number }): HTMLElement => {
  let at = 0
  Object.defineProperties(el, {
    clientHeight: { configurable: true, get: () => box.has },
    scrollHeight: { configurable: true, get: () => box.needs },
    scrollTop: { configurable: true, get: () => at, set: (v: number) => (at = Math.max(0, Math.min(box.needs - box.has, v))) },
  })
  return el
}

const table = (box = { has: 240, needs: 430 }) => {
  const card = sized(document.createElement('div'), box)
  const pads: (Gamepad | null)[] = []
  const on = createReadOn(card, () => pads)
  let now = 1000
  const look = (frames = 1, ms = 16): void => {
    for (let i = 0; i < frames; i++) on.look((now += ms))
  }
  return { card, box, pads, on, look, says: () => (on.sign.style.display === 'none' ? null : on.sign.textContent) }
}

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  delete (navigator as { getGamepads?: unknown }).getGamepads
})

describe('the card says that it goes on', () => {
  it('as long as there is more below, and to a finger without a word', () => {
    const { card, box, look, says } = table()
    look()
    expect(says()).toBe('▼')
    expect(card.lastElementChild!.getAttribute('data-role')).toBe('read-on')
    card.scrollTop = 190
    look()
    expect(says()).toBeNull()
    card.scrollTop = 100
    look()
    expect(says()).toBe('▼')
    box.needs = 240
    look()
    expect(says()).toBeNull()
  })

  it('names the stick to a hand that has one, and stops when it is put away', () => {
    const { pads, look, says } = table()
    pads.push(null, pad())
    look()
    expect(says()).toBe('right stick ▼')
    pads[1] = null
    look()
    expect(says()).toBe('▼')
  })

  it('does not promise a stick that is not there or cannot be told from a trigger', () => {
    const { card, pads, look, says } = table()
    // A raw pad: its fourth axis rests at -1 on some of them, and is a trigger on others.
    pads.push(pad(1, { mapping: '' as GamepadMappingType, axes: [0, 0, 0, 1, 0, 0] }))
    look(60)
    expect([card.scrollTop, says()]).toEqual([0, '▼'])
  })

  it('a card that is written anew keeps its foot, once', () => {
    const { card, look } = table()
    look()
    card.innerHTML = '<p>another gun</p>'
    look(3)
    expect(card.querySelectorAll('[data-role="read-on"]')).toHaveLength(1)
    expect(card.lastElementChild!.getAttribute('data-role')).toBe('read-on')
  })

  it('takes no room, and no tap', () => {
    const { style } = table().on.sign
    expect([style.height, style.pointerEvents]).toEqual(['0px', 'none'])
  })
})

describe('the right stick turns the page', () => {
  it('down to the end, back up, and not past either', () => {
    const { card, pads, look, says } = table()
    pads.push(pad(1))
    look(200)
    expect([card.scrollTop, says()]).toEqual([190, null])
    pads[0] = pad(-1)
    look(200)
    expect([card.scrollTop, says()]).toEqual([0, 'right stick ▼'])
  })

  it('by the clock and not by the frame, and slower when it is held less far', () => {
    const run = (y: number, frames: number, ms: number): number => {
      const { card, pads, look } = table({ has: 100, needs: 5000 })
      look()
      pads.push(pad(y))
      look(frames, ms)
      return card.scrollTop
    }
    expect(run(1, 60, 1000 / 60)).toBeCloseTo(READ_PX_PER_S, 0)
    expect(run(1, 120, 1000 / 120)).toBeCloseTo(READ_PX_PER_S, 0)
    expect(run(0.6, 60, 1000 / 60)).toBeGreaterThan(50)
    expect(run(0.6, 60, 1000 / 60)).toBeLessThan(READ_PX_PER_S * 0.6)
  })

  it('a stick that never quite comes home reads nothing', () => {
    const { card, pads, look } = table()
    pads.push(pad(0.2), pad(-0.15))
    look(300)
    expect(card.scrollTop).toBe(0)
  })

  it('anybody on the sofa may turn it; the one who pushes harder has it', () => {
    const { card, pads, look } = table({ has: 100, needs: 5000 })
    pads.push(pad(-0.4), null, pad(1))
    look(30)
    expect(card.scrollTop).toBeGreaterThan(200)
    pads.reverse()
    look(30)
    expect(card.scrollTop).toBeGreaterThan(400)
  })

  it('a page that was away for a minute does not leap, nor does a clock that went back', () => {
    const { card, pads, on } = table({ has: 100, needs: 5000 })
    pads.push(pad(1))
    on.look(1000)
    on.look(61_000)
    expect(card.scrollTop).toBeLessThanOrEqual(READ_PX_PER_S * 0.05)
    const before = card.scrollTop
    on.look(500)
    expect(card.scrollTop).toBe(before)
  })

  it('garbage on the axis is a stick at rest', () => {
    const { card, pads, look } = table()
    for (const axes of [[0, 0, 0, NaN], [0, 0, 0, Infinity], [0, 0]]) {
      pads[0] = pad(0, { axes })
      look(20)
    }
    expect(card.scrollTop).toBe(0)
  })

  it('without a Gamepad API at all it is a card like any other', () => {
    vi.stubGlobal('navigator', {})
    const card = sized(document.createElement('div'), { has: 100, needs: 200 })
    const on = createReadOn(card)
    on.look(1)
    expect(on.sign.textContent).toBe('▼')
    vi.unstubAllGlobals()
  })
})

describe('in the pause', () => {
  const open = () => {
    const w = createWorld(7, 1)
    const p = spawnPlayer(w, 0, 20.5, 20.5)
    const pads: (Gamepad | null)[] = [pad()]
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => pads })
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => (now += 16))
    const mount = document.body.appendChild(document.createElement('div'))
    const onResume = vi.fn()
    const pause = createPauseOverlay(mount, { onResume })
    const card = sized(mount.querySelector<HTMLElement>('.sf-pause__card')!, { has: 240, needs: 430 })
    const view = { self: p, tick: 1, floor: 1, entities: [p] } as unknown as RenderView
    const frames = (n: number, paused = true): void => {
      for (let i = 0; i < n; i++) pause.update(paused, view)
    }
    return { card, pads, frames, onResume }
  }

  it('it is on the gun card, and the next look starts at the gun again', () => {
    const { card, pads, frames, onResume } = open()
    frames(2)
    expect(card.querySelector('[data-role="read-on"]')!.textContent).toBe('right stick ▼')
    pads[0] = pad(1)
    frames(60)
    expect(card.scrollTop).toBe(190)
    pads[0] = pad()
    frames(3, false)
    frames(2)
    expect(card.scrollTop).toBe(0)
    expect(onResume).not.toHaveBeenCalled()
  })

  it('while the station runs the stick aims, and turns nothing', () => {
    const { card, pads, frames } = open()
    frames(2)
    pads[0] = pad(1)
    frames(60, false)
    expect(card.scrollTop).toBe(0)
  })
})
