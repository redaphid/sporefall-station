// @vitest-environment happy-dom
// The keyboard input source. The load-bearing assertion here is the AIM path:
// with a mouse-aim provider a keyboard player's shot follows the cursor to ANY
// angle, and WITHOUT one it falls back to the 8-way WASD movement vector (the
// historic reason keyboard fire was 8-directional). The sim already fires along
// the continuous aimX/aimY — this proves the keyboard now FEEDS it a continuous
// aim rather than a compass-quantized one.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createKeyboard } from './keyboard'
import type { Aim } from './aim'

const press = (code: string): void => {
  window.dispatchEvent(new KeyboardEvent('keydown', { code }))
}
const release = (code: string): void => {
  window.dispatchEvent(new KeyboardEvent('keyup', { code }))
}

afterEach(() => {
  // Clear any keys still held between cases.
  for (const c of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'])
    release(c)
})

const aimDeg = (cmd: { aimX: number; aimY: number }): number =>
  ((Math.atan2(cmd.aimY, cmd.aimX) * 180) / Math.PI + 360) % 360

describe('a key that was meant for something else', () => {
  const typed = (el: HTMLElement, codes: string[]): ReturnType<ReturnType<typeof createKeyboard>['sample']> => {
    const kb = createKeyboard()
    document.body.append(el)
    for (const code of codes) {
      el.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }))
      el.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }))
    }
    el.remove()
    return kb.sample()
  }
  const SPELLED = [...'GQFELJK'].map((k) => `Key${k}`).concat('Digit2', 'Space')
  const field = (type?: string): HTMLInputElement => {
    const input = document.createElement('input')
    if (type) input.setAttribute('type', type)
    return input
  }
  const nothing = createKeyboard().sample()

  it.each([undefined, 'text'])('a name or a room code, letter by letter, is no throw, no roll and no shot (type %s)', (type) => {
    expect({ ...typed(field(type), SPELLED), seq: 0 }).toEqual({ ...nothing, seq: 0 })
  })

  it('on a tick box and a button the letters still are what they were, and Space is theirs', () => {
    for (const el of [field('checkbox'), document.createElement('button')]) {
      expect(typed(el, ['Space']).attack).toBe(false)
      expect(typed(el, ['KeyJ']).attack).toBe(true)
    }
  })

  it('a key let go in the field is let go, though it went down before', () => {
    const kb = createKeyboard()
    press('KeyD')
    const input = field()
    document.body.append(input)
    input.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyD', bubbles: true }))
    input.remove()
    expect(kb.sample().moveX).toBe(0)
  })
})

describe('keyboard aim', () => {
  it('WITHOUT a mouse provider, aim is the 8-way WASD vector (the legacy bug)', () => {
    const kb = createKeyboard()
    press('KeyD') // east only
    expect(aimDeg(kb.sample())).toBeCloseTo(0, 5)
    press('KeyS') // + south → exact 45° diagonal, no in-between possible
    expect(aimDeg(kb.sample())).toBeCloseTo(45, 5)
  })

  it('WITH a mouse provider, aim follows the cursor to an ARBITRARY angle', () => {
    // Cursor at 100,37 relative to the player → ~20.3°, not a 45° multiple.
    const provider = (): Aim => {
      const m = Math.hypot(100, 37)
      return { x: 100 / m, y: 37 / m }
    }
    const kb = createKeyboard(provider)
    press('KeyW') // moving NORTH, but the mouse must win the aim
    const cmd = kb.sample()
    expect(aimDeg(cmd)).toBeCloseTo(20.303, 2)
    expect(aimDeg(cmd)).not.toBeCloseTo(0, 1)
    expect(aimDeg(cmd)).not.toBeCloseTo(45, 1)
    expect(aimDeg(cmd)).not.toBeCloseTo(270, 1) // NOT the WASD north
  })

  it('a sweep of cursor angles yields correspondingly different, non-bucketed aims', () => {
    const got = [11, 33, 78, 122, 261].map((d) => {
      const r = (d * Math.PI) / 180
      const kb = createKeyboard((): Aim => ({ x: Math.cos(r), y: Math.sin(r) }))
      return aimDeg(kb.sample())
    })
    ;[11, 33, 78, 122, 261].forEach((want, i) => expect(got[i]).toBeCloseTo(want, 3))
  })

  it('falls back to the WASD move vector when the cursor sits on the player', () => {
    const kb = createKeyboard((): Aim => ({ x: 0, y: 0 })) // pointer on player
    press('KeyA') // west
    expect(aimDeg(kb.sample())).toBeCloseTo(180, 5)
  })

  it('a null provider (no mouse yet) is exactly the legacy movement fallback', () => {
    const kb = createKeyboard(() => null)
    press('KeyW')
    expect(aimDeg(kb.sample())).toBeCloseTo(270, 5) // north = -90° = 270°
  })
})

describe('the screen goes dark with a key held', () => {
  it('wakes with nothing held, and the next press counts', () => {
    const kb = createKeyboard()
    press('KeyD')
    press('Space')
    expect(kb.sample()).toMatchObject({ moveX: 1, attack: true })
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    vi.restoreAllMocks()
    expect(kb.sample()).toMatchObject({ moveX: 0, attack: false })
    document.dispatchEvent(new Event('visibilitychange'))
    press('KeyA')
    expect(kb.sample().moveX).toBe(-1)
    release('KeyA')
    release('Space')
  })
})

describe('Space, with a button under it', () => {
  // The panel is shut with the key that also fires. Somebody across the room was standing
  // quite innocently in the way.
  const on = (html: string, code: string): ReturnType<ReturnType<typeof createKeyboard>['sample']> => {
    document.body.innerHTML = html
    const kb = createKeyboard()
    ;(document.querySelector('[data-at]') ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }))
    const cmd = kb.sample()
    release(code)
    return cmd
  }
  it.each([
    ['a button', '<button data-at>Close</button>'],
    ['what is written on a button', '<button><b data-at>Close</b></button>'],
    ['a tick box', '<input type="checkbox" data-at>'],
    ['a list', '<select data-at></select>'],
    ['a link', '<a href="/x" data-at>x</a>'],
  ])('on %s it is not a shot', (_, html) => {
    expect(on(html, 'Space').attack).toBe(false)
    expect(on(html, 'KeyJ').attack).toBe(true) // which presses nothing
    expect(on(html, 'KeyD').moveX).toBe(1)
  })
  it('anywhere else it is one', () => {
    for (const html of ['', '<div data-at></div>', '<a data-at>not a link</a>']) expect(on(html, 'Space').attack).toBe(true)
  })
})
