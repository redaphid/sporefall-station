// @vitest-environment happy-dom
// The pages before a game. Eight friends in one room, a host nobody can find, a radio
// that is off: whatever happens here, there is a way on or a way back.
//
// That it all FITS is measured in a real browser (e2e/lobby-room.mjs).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLobbyUi, pickHost, pickJoinTransport } from './menu'
import { pickOnline } from './onlineMenu'

const CREW = ['Odile', 'Bram', 'Sefa', 'Tuck', 'Ines', 'Moth', 'Garrow', 'Wren']

let root: HTMLElement
let frames: FrameRequestCallback[]
let held: number[] | null
const realOffsetParent = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetParent')

beforeEach(() => {
  document.body.innerHTML = ''
  root = document.createElement('div')
  document.body.append(root)
  frames = []
  held = null
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
  vi.stubGlobal('cancelAnimationFrame', (id: number) => void (frames[id - 1] = () => {}))
  // happy-dom lays nothing out, so every connected button counts as showing.
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
    configurable: true,
    get(this: HTMLElement) {
      return this.isConnected ? document.body : null
    },
  })
  Object.defineProperty(navigator, 'getGamepads', {
    configurable: true,
    value: () => [held && { axes: [0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: held!.includes(i) })) }],
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  if (realOffsetParent) Object.defineProperty(HTMLElement.prototype, 'offsetParent', realOffsetParent)
  delete (navigator as unknown as { getGamepads?: unknown }).getGamepads
})

const frame = (): void => {
  const due = frames
  frames = []
  for (const cb of due) cb(0)
}
/** Press `btn` on the pad and let go, `times` over. */
const press = (btn: number, times = 1): void => {
  for (let i = 0; i < times; i++) {
    held = []
    frame()
    held = [btn]
    frame()
  }
  held = []
  frame()
}
const A = 0
const B = 1

const labels = (): string[] => [...root.querySelectorAll('button')].map((b) => b.textContent ?? '')
const button = (label: RegExp): HTMLButtonElement => [...root.querySelectorAll('button')].find((b) => label.test(b.textContent ?? ''))!
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

describe('a way back, on every page before a game', () => {
  const pages: Record<string, (leave: () => void) => void> = {
    'waiting for a host to start': (leave) => void createLobbyUi(root, false, leave),
    'scanning, and nobody is hosting': (leave) => void pickHost(root, () => {}, leave),
    'scanning, and two rooms are found': (leave) =>
      void pickHost(root, (found) => ['Deck 9', 'Bridge'].forEach((name) => found({ deviceId: name, name })), leave),
    'the radio is off': (leave) => void pickHost(root, (_, failed) => failed('Bluetooth is off'), leave),
    'how to join': (leave) => void pickJoinTransport(root, () => new Promise(() => {}), leave),
    'the host left': (leave) => void createLobbyUi(root, false, leave).offerBack('Host left').then(leave),
  }
  it.each(Object.keys(pages))('%s: one tap', async (name) => {
    const leave = vi.fn()
    pages[name]!(leave)
    expect(labels().filter((l) => /back/i.test(l))).toEqual(['Back to menu'])
    button(/Back to menu/).click()
    await flush()
    expect(leave).toHaveBeenCalledTimes(1)
  })

  it.each(Object.keys(pages))('%s: one press of B', async (name) => {
    const leave = vi.fn()
    pages[name]!(leave)
    press(B)
    await flush()
    expect(leave).toHaveBeenCalledTimes(1)
  })

  it.each(['waiting for a host to start', 'scanning, and nobody is hosting'])('%s: a bored thumb on A stays', (name) => {
    const leave = vi.fn()
    pages[name]!(leave)
    press(A, 20)
    expect(leave).not.toHaveBeenCalled()
  })

  it('the radio is off: A is enough, there is nothing else to do', () => {
    const leave = vi.fn()
    pages['the radio is off']!(leave)
    expect(root.textContent).toContain('Bluetooth is off')
    press(A)
    expect(leave).toHaveBeenCalledTimes(1)
  })

  it('play online: B goes back to the start menu, and the A that opened it hosts nothing', async () => {
    held = [A]
    const picked = vi.fn()
    void pickOnline(root).then(picked)
    for (let i = 0; i < 10; i++) frame()
    await flush()
    expect(picked).not.toHaveBeenCalled()
    press(B)
    await flush()
    expect(picked).toHaveBeenCalledWith(null)
    expect(root.childElementCount).toBe(0)
  })
})

describe('the host in a full room', () => {
  const hosting = () => {
    const leave = vi.fn()
    const started = vi.fn()
    const lobby = createLobbyUi(root, true, leave)
    lobby.setPlayers(CREW.map((name, slot) => ({ slot, name })))
    void lobby.waitForStart().then(started)
    return { lobby, leave, started }
  }

  it('names everyone, and offers Start before the way back', () => {
    hosting()
    expect([...root.querySelectorAll('#players > *')].map((r) => r.textContent)).toEqual(CREW.map((n, i) => `P${i + 1} · ${n}`))
    expect(labels()).toEqual(['Start game', 'Back to menu'])
  })

  it('does not lose the room to one stray tap, nor when somebody joins in between', () => {
    const { lobby, leave, started } = hosting()
    button(/Back to menu/).click()
    expect(leave).not.toHaveBeenCalled()
    expect(labels()).toEqual(['Start game', 'Stop hosting? Press again'])
    lobby.setPlayers([{ slot: 0, name: 'Odile' }])
    button(/Press again/).click()
    expect(leave).toHaveBeenCalledTimes(1)
    expect(started).not.toHaveBeenCalled()
  })

  it('on a pad: A starts, B asks, B again leaves', async () => {
    const first = hosting()
    press(B)
    expect(first.leave).not.toHaveBeenCalled()
    press(B)
    expect(first.leave).toHaveBeenCalledTimes(1)
    root.replaceChildren()
    const second = hosting()
    press(A)
    await flush()
    expect(second.started).toHaveBeenCalledTimes(1)
  })

  it('the A that chose "Host co-op" does not start the run while it is still down', async () => {
    held = [A]
    const { started } = hosting()
    for (let i = 0; i < 30; i++) frame()
    await flush()
    expect(started).not.toHaveBeenCalled()
  })

  it('can go back while the room is still opening, and after a failure has been answered', async () => {
    const leave = vi.fn()
    const lobby = createLobbyUi(root, true, leave)
    expect(labels()).toEqual(['Back to menu'])
    void lobby.offerRetry('No answer')
    button(/Retry/).click()
    await flush()
    expect(labels()).toEqual(['Back to menu'])
  })
})

describe('once the run has begun', () => {
  // The host's phone can die an hour later, and the boot code still says so here.
  it('the lobby is gone for good: bad news puts no page up, and B leaves nothing', () => {
    const leave = vi.fn()
    const lobby = createLobbyUi(root, false, leave)
    lobby.close()
    void lobby.offerBack('Host disconnected').then(leave)
    void lobby.offerRetry('Host disconnected').then(leave)
    press(B, 5)
    press(A, 5)
    expect(leave).not.toHaveBeenCalled()
    expect(root.childElementCount).toBe(0)
  })
})

describe('the page itself', () => {
  it('scrolls, centres without hiding its top, and keeps the way on in sight', () => {
    createLobbyUi(root, true, () => {})
    const css = document.getElementById('sf-page-style')!.textContent!
    expect(css).toMatch(/\.sf-page\{[^}]*overflow:auto;touch-action:pan-x pan-y/)
    expect(css).toMatch(/\.sf-page__inner\{[^}]*min-height:100%/)
    expect(css).toMatch(/\.sf-page__actions\{position:sticky;bottom:0/)
    expect(css).toMatch(/\.sf-page__btn\{[^}]*min-height:44px/)
    expect(css).not.toMatch(/\dv[wh]\b/) // the glass's own measures: wrong on a turned stage
    expect(document.querySelectorAll('#sf-page-style')).toHaveLength(1)
  })
})
