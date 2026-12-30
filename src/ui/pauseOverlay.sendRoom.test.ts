// @vitest-environment happy-dom
//
// Tuck has finished the dishes. The others are on deck two by now, and the code was read
// out before the pudding. It stands in the menu of everybody aboard, and goes to Tuck from
// there: e2e/send-the-code.mjs taps the real thing.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity } from '../game/entity'
import { MAX_PLAYERS } from '../net/types'
import { createPauseOverlay } from './pauseOverlay'

const crew = (n: number): RenderView => {
  const entities = Array.from({ length: n }, (_, slot) => {
    const e = makeEntity('player', 'player', 50 + slot, 50)
    e.id = slot + 1
    e.playerCtl = { playerId: slot } as typeof e.playerCtl
    return e
  })
  return { entities: [...entities, makeEntity('npc', 'warden', 1, 1)], self: entities[0], events: [], tick: 1, gameOver: false } as unknown as RenderView
}
const menu = (over: Partial<Parameters<typeof createPauseOverlay>[1]> = {}) => {
  const overlay = createPauseOverlay(document.body, { onResume: () => {}, onMainMenu: () => {}, title: () => 'MENU', room: 'K7QX', ownsRoom: true, onSendRoom: () => Promise.resolve('Sent'), ...over })
  const button = (): HTMLButtonElement | undefined => {
    const b = document.querySelector<HTMLButtonElement>('[data-role="send-code"]')
    return b && b.style.display !== 'none' ? b : undefined
  }
  return { show: (n = 2) => overlay.update(true, crew(n)), button, press: (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === label)!.click() }
}
const settled = (): Promise<void> => new Promise((done) => setTimeout(done))

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('the room, sent out of a run', () => {
  it('stands beside its code, says how that went, and can go to the next one', async () => {
    const onSendRoom = vi.fn(() => Promise.resolve('Link copied'))
    const m = menu({ onSendRoom })
    m.show()
    expect(m.button()!.textContent).toBe('Send it')
    expect(m.button()!.previousSibling!.textContent).toBe('K7QX')
    vi.useFakeTimers()
    m.button()!.click()
    m.button()!.click() // the sheet is up: a second thumb opens no second one
    await vi.advanceTimersByTimeAsync(1)
    m.show()
    expect(m.button()!.textContent).toBe('Link copied')
    expect(onSendRoom).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(3000)
    expect(m.button()!.textContent).toBe('Send it')
    m.button()!.click()
    expect(onSendRoom).toHaveBeenCalledTimes(2)
  })

  it('goes on saying "Send it" when they thought better of it', async () => {
    const m = menu({ onSendRoom: () => Promise.resolve(undefined) })
    m.show()
    m.button()!.click()
    await settled()
    expect(m.button()!.textContent).toBe('Send it')
  })

  it('sends nobody to a full house, and does again when a seat is free', () => {
    const m = menu()
    for (const [n, there] of [[1, true], [MAX_PLAYERS - 1, true], [MAX_PLAYERS, false], [MAX_PLAYERS - 1, true]] as const) {
      m.show(n)
      expect([n, !!m.button()]).toEqual([n, there])
    }
  })

  it('nor to a room without a line: there it says why instead', () => {
    let shut = true
    const m = menu({ roomShut: () => shut })
    m.show()
    expect(m.button()).toBeUndefined()
    expect(document.querySelector('[data-role="pause-room"]')!.textContent).toContain('no connection')
    shut = false
    m.show()
    expect(m.button()).toBeDefined()
  })

  it('gives way to the question whether to leave, and comes back after it', () => {
    const m = menu()
    m.show()
    m.press('Main menu')
    m.show()
    expect(m.button()).toBeUndefined()
    m.press('Keep playing')
    m.show()
    expect(m.button()).toBeDefined()
  })

  it.each([
    ['alone', { room: undefined, onSendRoom: undefined }],
    ['over Bluetooth', { room: '', onSendRoom: undefined }],
    ['a code nobody can send', { onSendRoom: undefined }],
  ])('is not there: %s', (_, over) => {
    const m = menu(over)
    m.show()
    expect(m.button()).toBeUndefined()
  })
})
