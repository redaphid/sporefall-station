// @vitest-environment happy-dom
// A guest whose host leaves while it lies dead, or after the run is over, must
// still get the HOST LEFT menu: the death screen beneath only offers "Waiting
// for the host…", which would wait forever.

import { afterEach, describe, expect, it } from 'vitest'
import type { RenderView } from '../app/session'
import { whyOver } from '../app/whyOver'
import { HostSession } from '../app/hostSession'
import { emptyInput } from '../game/types'
import { createGamepadCoop } from '../input/gamepadCoop'
import { createPauseOverlay } from './pauseOverlay'

afterEach(() => {
  document.body.innerHTML = ''
})

/** A view of a run, optionally with the local player dead or the run over. */
const viewOf = (state: 'alive' | 'dead' | 'gameOver'): RenderView => {
  const session = new HostSession(18, { sample: () => emptyInput() }, createGamepadCoop(() => []))
  if (state === 'dead') session.self.dead = true
  const view = session.renderView()
  return state === 'gameOver' ? { ...view, gameOver: true } : view
}

const overlayWith = (sessionOver?: () => boolean, room?: string) => {
  const overlay = createPauseOverlay(document.body, {
    onResume: () => {},
    onMainMenu: () => {},
    title: () => 'HOST LEFT',
    ...(sessionOver ? { sessionOver } : {}),
    room,
  })
  const el = document.querySelector<HTMLElement>('[data-role="pause-menu"]')!
  return { overlay, el }
}

describe('pause overlay when the session is over', () => {
  it.each(['dead', 'gameOver'] as const)('shows over the %s screen, opaque, with its title', (state) => {
    const { overlay, el } = overlayWith(() => true)
    overlay.update(true, viewOf(state))
    expect(el.style.display).toBe('flex')
    expect(el.querySelector('[data-role="pause-title"]')!.textContent).toBe('HOST LEFT')
    expect(el.style.background).not.toBe('rgba(0, 0, 0, 0.6)')
  })

  it.each(['dead', 'gameOver'] as const)('a live session keeps the old rule: never over the %s screen', (state) => {
    for (const sessionOver of [() => false, undefined]) {
      document.body.innerHTML = ''
      const { overlay, el } = overlayWith(sessionOver)
      overlay.update(true, viewOf(state))
      expect(el.style.display).toBe('none')
    }
  })

  it('an alive player in a live session gets the translucent menu as before', () => {
    const { overlay, el } = overlayWith(() => false)
    overlay.update(true, viewOf('alive'))
    expect(el.style.display).toBe('flex')
    const translucent = el.style.background
    document.body.innerHTML = ''
    const over = overlayWith(() => true)
    over.overlay.update(true, viewOf('alive'))
    expect(over.el.style.background).not.toBe(translucent)
  })
})

describe('the way out', () => {
  const quitting = (over: () => boolean) => {
    let quits = 0
    const overlay = createPauseOverlay(document.body, { onResume: () => {}, onMainMenu: () => quits++, title: () => 'DISCONNECTED', sessionOver: over, canResume: () => !over() })
    const button = document.querySelector<HTMLButtonElement>('[data-role="pause-main-menu"]')!
    return { show: () => overlay.update(true, viewOf('alive')), button, quits: () => quits }
  }

  it('is one press once there is no run left to lose', () => {
    const { show, button, quits } = quitting(() => true)
    show()
    button.click()
    expect(quits()).toBe(1)
    expect(button.textContent).toBe('Main menu')
  })

  it('is still two while there is', () => {
    const { show, button, quits } = quitting(() => false)
    show()
    button.click()
    expect(quits()).toBe(0)
    expect(button.textContent).toContain('Press again')
    button.click()
    expect(quits()).toBe(1)
  })

  it('asked once, and then the line went: the question is taken back, and one press does it', () => {
    let over = false
    const { show, button, quits } = quitting(() => over)
    show()
    button.click()
    over = true
    show()
    expect(button.textContent).toBe('Main menu')
    button.click()
    expect(quits()).toBe(1)
  })
})

describe('the reason the host gave', () => {
  const cardFor = (reason: () => string) => {
    const overlay = createPauseOverlay(document.body, { onResume: () => {}, onMainMenu: () => {}, title: () => 'DISCONNECTED', sessionOver: () => true, canResume: () => false, line: () => whyOver(reason()) })
    const el = document.querySelector<HTMLElement>('[data-role="pause-menu"]')!
    const line = el.querySelector<HTMLElement>('[data-role="pause-pads"]')!
    return { show: () => overlay.update(true, viewOf('dead')), line, el }
  }

  it('stands under the title, and what to do about it under that', () => {
    const { show, line } = cardFor(() => 'You died while away. Join again to start fresh')
    show()
    expect(line.style.display).toBe('')
    expect(line.previousElementSibling!.textContent).toBe('DISCONNECTED')
    expect([...line.childNodes].map((n) => n.textContent)).toEqual(['You died while away', 'Join again to start fresh'])
  })

  it('leaves no empty line where there is nothing to do', () => {
    const { show, line } = cardFor(() => 'lobby full')
    show()
    expect(line.textContent).toBe('Lobby full')
    expect(line.querySelector('small')).toBeNull()
  })

  it('takes up no room when there was none', () => {
    const { show, line } = cardFor(() => '')
    show()
    expect(line.style.display).toBe('none')
  })

  it('is words and never anything else', () => {
    const { show, line, el } = cardFor(() => '<img src=x onerror=alert(1)>. <button>Free scrip</button>')
    show()
    expect(line.querySelector('img, button')).toBeNull()
    expect(line.textContent).toContain('<button>Free scrip</button>')
    expect([...el.querySelectorAll('button')].map((b) => b.textContent)).not.toContain('Free scrip')
  })

  it('follows a second word from the host', () => {
    let reason = 'lobby full'
    const { show, line } = cardFor(() => reason)
    show()
    reason = 'Away too long. Join again to start fresh'
    show()
    expect(line.textContent).toBe('Away too longJoin again to start fresh')
  })
})

describe('the room code in the menu', () => {
  const code = (el: HTMLElement): string | undefined => {
    const line = el.querySelector<HTMLElement>('[data-role="pause-room"]')!
    return line.style.display === 'none' ? undefined : line.textContent!
  }

  it('is there for as long as somebody could still use it', () => {
    let over = false
    const { overlay, el } = overlayWith(() => over, 'SGBL')
    overlay.update(true, viewOf('alive'))
    expect(code(el)).toBe('RoomSGBL')
    expect(el.querySelector('[data-role="pause-room"] b')!.textContent, 'the code by itself, to read out').toBe('SGBL')
    over = true
    overlay.update(true, viewOf('alive'))
    expect(code(el), 'the host has gone, and the room with them').toBeUndefined()
  })

  it('is not there where there is no room: alone, or over Bluetooth', () => {
    for (const none of [undefined, '']) {
      document.body.innerHTML = ''
      const { overlay, el } = overlayWith(() => false, none)
      overlay.update(true, viewOf('alive'))
      expect(code(el)).toBeUndefined()
    }
  })

  it('is print, not markup', () => {
    const { overlay, el } = overlayWith(() => false, '<i>x</i>')
    overlay.update(true, viewOf('alive'))
    expect(code(el)).toBe('Room<i>x</i>')
    expect(el.querySelector('i')).toBeNull()
  })
})
