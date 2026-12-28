// @vitest-environment happy-dom
//
// "Which one was it again?" Asked with the pause card open and nobody to ask.
//
// The row on the card names a button for everything there is to do. What it says is
// held here against the keyboard and the controller themselves.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { HostSession } from '../app/hostSession'
import { emptyInput, type InputCmd } from '../game/types'
import { createKeyboard } from '../input/keyboard'
import { readPad } from '../input/readPad'
import { padProfile } from '../input/padProfile'
import { buttonName, defaultButtonMap, remapProfile, resetButtonMapCacheForTest, setButtonMap } from '../input/remap'
import { heldWith, type HeldWith } from '../input/useKey'
import { createKeyRow, keyRow } from './keyRow'
import { createPauseOverlay } from './pauseOverlay'
import { trickKey } from './tricks'
import { TRICKS } from './tricksModel'

beforeEach(() => {
  localStorage.clear()
  resetButtonMapCacheForTest()
  document.body.innerHTML = ''
})
afterEach(resetButtonMapCacheForTest)

const did = (c: InputCmd): string[] => [
  ...(c.moveX || c.moveY ? ['walk'] : []),
  ...(c.attack ? ['shoot'] : []),
  ...(c.roll ? ['roll'] : []),
  ...(c.special ? ['grenade'] : []),
  ...(c.throwItem ? ['throw'] : []),
  ...(c.interact ? ['use'] : []),
]

describe('it says what is so', () => {
  const CODES: Record<string, string[]> = { WASD: ['KeyW', 'KeyA', 'KeyS', 'KeyD'], SPACE: ['Space'], SHIFT: ['ShiftLeft'] }
  const press = (type: string, code: string): void => void window.dispatchEvent(new KeyboardEvent(type, { code }))

  it('every key on the row does that, and only that, on the real keyboard', () => {
    const row = keyRow('keys')
    expect(row.map((r) => r.does)).toEqual(['walk', 'shoot', 'roll', 'grenade', 'throw', 'use'])
    for (const { key, does } of row)
      for (const code of CODES[key] ?? [`Key${key}`]) {
        const keyboard = createKeyboard()
        press('keydown', code)
        expect(did(keyboard.sample()), code).toEqual([does])
        press('keyup', code)
      }
  })

  const pad = (down: number): Gamepad =>
    ({ id: 'x', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === down, touched: false, value: i === down ? 1 : 0 })) }) as never
  /** What the button of that name does on a real read of the controller. */
  const does = (name: string): string[] => {
    const held = pad(Array.from({ length: 17 }, (_, i) => buttonName(i)).indexOf(name))
    const s = readPad(held, remapProfile(padProfile(held)))
    return [...(s.attack ? ['shoot'] : []), ...(s.roll ? ['roll'] : []), ...(s.special ? ['grenade'] : []), ...(s.throwItem ? ['throw'] : []), ...(s.interact ? ['use'] : [])]
  }

  it.each([
    ['as it left the shop', {}],
    ['with everything somewhere else', { roll: [11], hotbarNext: [4], throw: [3], special: [2, 8] }],
  ])('every button on the row does that on the controller, %s', (_how, moved) => {
    setButtonMap({ ...defaultButtonMap(), ...moved })
    const row = keyRow('pad')
    expect(row.map((r) => r.does)).toEqual(['shoot', 'roll', 'grenade', 'throw', 'use'])
    for (const r of row) expect(does(r.key), r.key).toEqual([r.does])
  })

  it('an action without a button is not on it', () => {
    setButtonMap({ ...defaultButtonMap(), roll: [], throw: [] })
    expect(keyRow('pad').map((r) => r.does)).toEqual(['shoot', 'grenade', 'use'])
    expect(keyRow('keys')).toHaveLength(6)
  })

  it('and it is the same button the line at the foot named', () => {
    for (const on of ['keys', 'pad'] as const)
      for (const t of TRICKS) expect(keyRow(on).find((r) => r.does === t)!.key).toBe(trickKey(t, on))
  })
})

describe('for the hands that are on it', () => {
  const DESK = { touchCapable: false, coarsePrimary: false }
  const LAPTOP = { touchCapable: true, coarsePrimary: false }
  const PHONE = { touchCapable: true, coarsePrimary: true }
  const mine = [{ slot: 0 }]
  const friend = [{ slot: 1 }]
  it.each<[string, 'pad' | 'touch' | 'mouse' | null, typeof DESK, { slot: number | null }[], HeldWith[]]>([
    ['a keyboard', null, DESK, [], ['keys']],
    ['a mouse on a laptop you can touch', 'mouse', LAPTOP, [], ['keys']],
    ['a finger on it', 'touch', LAPTOP, [], []],
    ['a phone', null, PHONE, [], []],
    ['his own controller', 'pad', DESK, mine, ['pad']],
    ['a controller on a phone', 'pad', PHONE, mine, ['pad']],
    ['keys for him, a controller for the friend beside him', 'pad', DESK, friend, ['keys', 'pad']],
    ['thumbs for him, a controller for the friend', 'pad', PHONE, friend, ['pad']],
    ['a controller on the table that nobody has picked up', 'mouse', DESK, [{ slot: null }], ['keys']],
  ])('%s', (_who, lastActor, caps, pads, want) => expect(heldWith({ lastActor }, caps, pads, 0)).toEqual(want))
})

describe('on the pause card', () => {
  const open = (held: () => readonly HeldWith[]) => {
    const session = new HostSession(18, { sample: () => emptyInput() })
    const overlay = createPauseOverlay(document.body, { onResume: () => {}, onMainMenu: () => {}, heldWith: held })
    const look = (on = true): void => overlay.update(on, session.renderView())
    look()
    const el = document.querySelector<HTMLElement>('[data-role="pause-keys"]')!
    return { el, look, lines: () => (el.style.display === 'none' ? [] : [...el.children].map((l) => [...l.children].map((c) => c.textContent).join(' '))) }
  }

  it('one line for one kind of hands, two for two, none for thumbs', () => {
    let held: HeldWith[] = ['keys']
    const { look, lines } = open(() => held)
    expect(lines()).toEqual(['WASDwalk SPACEshoot Froll SHIFTgrenade Qthrow Euse'])
    held = ['keys', 'pad']
    look()
    expect(lines()).toHaveLength(2)
    held = []
    look()
    expect(lines()).toEqual([])
  })

  it('follows a button moved while the card is open', () => {
    const { look, lines } = open(() => ['pad'])
    expect(lines()[0]).toContain('LBroll')
    setButtonMap({ ...defaultButtonMap(), roll: [11], hotbarNext: [] })
    look()
    expect(lines()[0]).toContain('R3roll')
  })

  it('is nothing to press, comes after everything that is, and is written once', () => {
    const { el, look } = open(() => ['keys'])
    expect(el.querySelector('button, a, input, [tabindex]')).toBeNull()
    expect(el.parentElement!.lastElementChild).toBe(el)
    const [first] = el.children
    look()
    expect(el.children[0]).toBe(first)
  })

  it('a row alone, before anybody has said who holds what, shows nothing', () => {
    const row = createKeyRow()
    row.update([])
    expect(row.el.style.display).not.toBe('flex')
  })

  it('on the lowest phones the buttons need the room', () => {
    open(() => ['pad'])
    expect(document.getElementById('sf-pause-style')!.textContent).toMatch(/@container \(max-height:350px\)\{\.sf-pause \.sf-keys\{display:none!important\}\}/)
  })
})
