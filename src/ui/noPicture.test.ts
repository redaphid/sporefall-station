// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createNoPicture, DARK_S } from './noPicture'

const card = (): HTMLElement | null => document.querySelector('[data-role="no-picture"]')
const words = (): string => card()?.textContent ?? ''

describe('no picture', () => {
  beforeEach(() => vi.stubGlobal('requestAnimationFrame', () => 0))
  afterEach(() => {
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })
  const up = (then = 'Your run is kept.') => {
    const again = vi.fn()
    const ask = vi.fn(() => then)
    return { it: createNoPicture(document.body, ask, again), again, ask }
  }

  it('says nothing while there is a picture, however long', () => {
    const { it: page } = up()
    for (let i = 0; i < 100; i++) page.frame(false, 1)
    expect(card()).toBeNull()
    expect(page.up).toBe(false)
  })

  it('nor for as long as a phone may take to bring it back', () => {
    const { it: page, ask } = up()
    for (let t = 0; t < DARK_S - 0.5; t += 0.5) page.frame(true, 0.5)
    expect(card()).toBeNull()
    expect(ask).not.toHaveBeenCalled()
  })

  it('then says so once, with what becomes of the run', () => {
    const { it: page } = up()
    for (let i = 0; i < 60; i++) page.frame(true, 0.5)
    expect(document.querySelectorAll('[data-role="no-picture"]')).toHaveLength(1)
    expect(words()).toContain('The picture is gone')
    expect(words()).toContain('Your run is kept.')
    expect(page.up).toBe(true)
  })

  it('asks what becomes of the run when it says so, not before', () => {
    const { it: page, ask } = up()
    page.frame(true, 1)
    ask.mockReturnValue('Your friends play on, and you can join them again.')
    page.frame(true, DARK_S)
    expect(words()).toContain('join them again')
  })

  it('two short ones do not add up', () => {
    const { it: page } = up()
    page.frame(true, DARK_S - 1)
    page.frame(false, 0.1)
    page.frame(true, DARK_S - 1)
    expect(card()).toBeNull()
  })

  it('goes by itself when the picture comes after all, and can come again', () => {
    const { it: page } = up()
    page.frame(true, DARK_S)
    page.frame(false, 0.1)
    expect(card()).toBeNull()
    expect(page.up).toBe(false)
    page.frame(true, DARK_S)
    expect(card()).not.toBeNull()
  })

  it('its button loads the game again', () => {
    const { it: page, again } = up()
    page.frame(true, DARK_S)
    expect(again).not.toHaveBeenCalled()
    card()!.querySelector('button')!.click()
    expect(again).toHaveBeenCalledTimes(1)
  })
})
