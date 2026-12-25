// @vitest-environment happy-dom
// The view from the floor. "YOU'RE DOWN" covers the whole phone, body, ring and
// all, so the one player who most wants to know gets a ring of their own.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { HostSession } from '../app/hostSession'
import { applyDamage } from '../game/systems/combat'
import { emptyInput } from '../game/types'
import { createScreens } from './screens'

/** A canvas that keeps a diary. happy-dom has none to give. */
const inked: string[] = []
const pen = new Proxy({}, {
  get: (_, name) => (...args: unknown[]) => void (typeof name === 'string' && inked.push(`${name} ${args.join(' ')}`)),
  set: (_, name, value) => (inked.push(`${String(name)}=${String(value)}`), true),
})

const dial = (): HTMLCanvasElement => document.querySelector<HTMLCanvasElement>('[data-role="revive-dial"]')!
const shown = (): boolean => dial().style.display !== 'none'

const play = () => {
  const session = new HostSession(5, { sample: () => emptyInput() })
  const screens = createScreens(document.body, () => {})
  const self = session.renderView().self!
  return {
    self,
    draw: (over = {}) => {
      inked.length = 0
      screens.update({ ...session.renderView(), ...over })
    },
    fall: () => {
      self.health!.iframes = 0
      applyDamage(session.world, self, 10_000, self.pos.x, self.pos.y, 0, -1)
    },
  }
}

beforeEach(() => {
  document.body.innerHTML = ''
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(pen as never)
})

describe('the dial on the YOU ARE DOWN screen', () => {
  it('is not there while you are on your feet', () => {
    const p = play()
    p.draw()
    expect(shown()).toBe(false)
  })

  it('comes up as you go down, and goes when you stand', () => {
    const p = play()
    p.draw()
    p.fall()
    p.draw()
    expect(shown()).toBe(true)
    expect(inked.some((l) => l.startsWith('arc'))).toBe(true)
    p.self.playerCtl!.downed = undefined
    p.draw()
    expect(shown()).toBe(false)
  })

  it('never takes a tap meant for a button', () => {
    const p = play()
    p.fall()
    p.draw()
    expect(dial().style.pointerEvents).toBe('none')
  })

  it('asks the arrows that roam the screen edge to go round it', () => {
    play().draw()
    expect(dial().dataset.hudBox).toBe('')
  })

  it('is gone once the run is: there is nothing left to wait for', () => {
    const p = play()
    p.fall()
    p.draw()
    p.draw({ gameOver: true })
    expect(shown()).toBe(false)
  })

  it('a phone with no canvas to give still gets its buttons', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    const p = play()
    p.fall()
    expect(() => p.draw()).not.toThrow()
    expect(document.querySelector<HTMLElement>('#restart')).toBeTruthy()
  })
})
