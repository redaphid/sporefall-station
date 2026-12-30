// @vitest-environment happy-dom
//
// "P2 · your name?" One tap, four letters. Or a sandwich in the other hand, and none.
// Who hears of it afterwards is app/netSayName.test.ts.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NAME_MOST } from '../app/callName'
import { MAX_PLAYERS } from '../net/types'
import { createLobbyUi, type LobbyUi } from './menu'

let mount: HTMLElement
let frame: () => void
/** Who still waits for the next picture. */
let awake: () => number
let pads: (Gamepad | null)[]
beforeEach(() => {
  document.body.innerHTML = ''
  mount = document.createElement('div')
  document.body.append(mount)
  const waiting = new Map<number, () => void>()
  let next = 0
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => (waiting.set(++next, cb), next))
  vi.stubGlobal('cancelAnimationFrame', (id: number) => void waiting.delete(id))
  awake = () => waiting.size
  frame = () => {
    const now = [...waiting.values()]
    waiting.clear()
    for (const cb of now) cb()
  }
  pads = []
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => pads })
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', { configurable: true, get: () => mount })
})

const lobby = (called = '', isHost = false) => {
  const said: string[] = []
  const left = vi.fn()
  let name = called
  const ui: LobbyUi = createLobbyUi(mount, isHost, left, undefined, { now: () => name, say: (n) => void said.push((name = n)) })
  const crew = (n: number, me = isHost ? 0 : 1): void => ui.setPlayers(Array.from({ length: n }, (_, slot) => ({ slot, name: slot === me && name ? name : `Player ${slot + 1}` })), me)
  crew(3)
  return { ui, said, left, crew }
}
const q = <T extends HTMLElement>(sel: string): T | null => mount.querySelector<T>(sel)
const row = (): HTMLButtonElement => q<HTMLButtonElement>('[data-role="say-name"]')!
const field = (): HTMLInputElement | null => q('[data-role="your-name"] input')
const done = (): HTMLButtonElement => q('[data-role="your-name"] button')!
const key = (init: KeyboardEventInit): boolean => field()!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }))
const press = (b: number): void => {
  for (const held of [true, false]) {
    pads = [{ index: 0, connected: true, axes: [0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: held && i === b, value: 0, touched: false })) } as unknown as Gamepad]
    frame()
  }
}

describe('one’s own row', () => {
  it('asks, and is the only one that can be pressed', () => {
    lobby()
    expect([...mount.querySelectorAll('#players > *')].map((r) => r.textContent)).toEqual(['P1', 'P2 · your name?', 'P3'])
    expect([...mount.querySelectorAll('#players button')]).toEqual([row()])
  })

  it.each([0, 1, 7])('is a button for number %i of eight as well', (me) => {
    const { crew } = lobby()
    crew(MAX_PLAYERS, me)
    expect(row().closest('[aria-current]')!.textContent).toBe(`P${me + 1} · your name?`)
  })

  it('shows a name for what it is, and takes another', () => {
    const { said } = lobby('<b>Bram</b>')
    expect(row().textContent).toBe('P2 · <b>Bram</b>')
    row().click()
    expect(field()!.value).toBe('<b>Bram</b>')
    field()!.value = 'Bram'
    done().click()
    expect(said).toEqual(['Bram'])
  })
})

describe('the field', () => {
  it('has the keyboard within the tap, takes no more letters than a name has, and Done ends it', () => {
    const { said } = lobby()
    row().click()
    expect(document.activeElement).toBe(field())
    expect(field()!.maxLength).toBe(NAME_MOST)
    field()!.value = '  Bram '
    done().click()
    expect(field()).toBeNull()
    expect(said).toEqual(['Bram'])
  })

  it('Enter ends it as well, once, and presses nothing behind it', () => {
    const { said } = lobby('', true)
    row().click()
    field()!.value = 'Odile'
    expect(key({ key: 'Enter' })).toBe(false) // the browser does nothing more with it
    expect(said).toEqual(['Odile'])
    expect(field()).toBeNull()
  })

  it('but not the Enter that picks a word out of a keyboard’s list', () => {
    const { said } = lobby()
    row().click()
    field()!.value = '水'
    key({ key: 'Enter', isComposing: true })
    expect(field()).not.toBeNull()
    expect(said).toEqual([])
  })

  it('Escape, or B, and nothing was said', () => {
    const { said, left } = lobby('Bram')
    row().click()
    field()!.value = 'Brammmm'
    key({ key: 'Escape' })
    expect(field()).toBeNull()
    row().click()
    expect(field()!.value).toBe('Bram')
    frame()
    press(1)
    expect(field()).toBeNull()
    expect(said).toEqual([])
    expect(left).not.toHaveBeenCalled() // B was for the field, not for the door
  })

  it('no letters are an answer; the same letters are none', () => {
    const { said } = lobby('Bram')
    row().click()
    done().click()
    expect(said).toEqual([])
    row().click()
    field()!.value = '   '
    done().click()
    expect(said).toEqual([''])
  })

  it('two taps on the row are one field', () => {
    lobby()
    const it = row()
    it.click()
    it.click()
    expect(mount.querySelectorAll('[data-role="your-name"]')).toHaveLength(1)
  })

  it('somebody comes in meanwhile: the letters stay', () => {
    const { crew, said } = lobby()
    row().click()
    field()!.value = 'Bra'
    crew(5)
    expect(field()!.value).toBe('Bra')
    field()!.value = 'Bram'
    done().click()
    expect(said).toEqual(['Bram'])
  })

  it('the run begins: it goes with the lobby, and what was half written is not said', () => {
    const { ui, said } = lobby()
    row().click()
    field()!.value = 'Bra'
    ui.close()
    expect(mount.childElementCount).toBe(0)
    expect(said).toEqual([])
    frame()
    expect(awake()).toBe(0) // and nothing of it goes on listening
  })

  it('the host goes: it makes way for the news, and B is the way back again', async () => {
    const { ui, said } = lobby()
    row().click()
    field()!.value = 'Bra'
    const back = vi.fn()
    void ui.offerBack('The host closed the room').then(back)
    expect(field()).toBeNull()
    expect(mount.textContent).toContain('The host closed the room')
    frame()
    press(1)
    await Promise.resolve()
    expect(back).toHaveBeenCalledTimes(1)
    expect(said).toEqual([])
  })

  it('a controller over it starts no run and leaves no room', async () => {
    const { ui, left } = lobby('', true)
    const started = vi.fn()
    void ui.waitForStart().then(started)
    row().click()
    for (let i = 0; i < 40; i++) frame()
    press(0)
    await Promise.resolve()
    expect(started).not.toHaveBeenCalled()
    expect(left).not.toHaveBeenCalled()
  })
})

describe('with a keyboard, "Start game" is not where one lands', () => {
  const host = () => {
    const l = lobby('', true)
    const started = vi.fn()
    void l.ui.waitForStart().then(started)
    frame()
    frame()
    return { ...l, started }
  }
  const on = (): string | undefined => (document.activeElement as HTMLElement).dataset.role

  it('somebody comes in, goes, and comes in again: they still stand on their own row', () => {
    const { crew } = host()
    row().focus()
    for (const n of [4, 1, 8, 3]) {
      crew(n)
      expect(on()).toBe('say-name')
      frame()
      frame()
      expect(document.activeElement).toBe(row())
    }
  })

  it('whoever stands somewhere else stays there', () => {
    const { crew } = host()
    const start = [...mount.querySelectorAll('button')].find((b) => b.textContent === 'Start game')!
    start.focus()
    crew(4)
    frame()
    expect(document.activeElement).toBe(start)
  })

  it.each([
    ['Enter', 'Bram'],
    ['Escape', ''],
  ])('%s in the field puts them back on their row', (how, name) => {
    const { crew, said } = host()
    row().focus()
    row().click()
    field()!.value = 'Bram'
    key({ key: how })
    crew(3)
    frame()
    frame()
    expect(said).toEqual(name ? [name] : [])
    expect(on()).toBe('say-name')
  })
})
