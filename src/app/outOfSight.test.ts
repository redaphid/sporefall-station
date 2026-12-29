import { describe, expect, it, vi } from 'vitest'
import { playedByHand, watchSight } from './outOfSight'

// Night shift on Deck Nine. The lookout may leave the window for as long as she likes,
// provided somebody stops the clock, and nobody touches it until she has sat down again.

const post = (visibilityState: DocumentVisibilityState = 'visible') => {
  const page = Object.assign(new EventTarget(), { visibilityState })
  const pause = vi.fn()
  const sight = watchSight(page as unknown as Document, pause)
  const go = (v: DocumentVisibilityState): void => {
    page.visibilityState = v
    page.dispatchEvent(new Event('visibilitychange'))
  }
  return { page, pause, sight, leave: () => go('hidden'), come: () => go('visible') }
}

describe('a run that goes out of sight', () => {
  it('is paused the moment it goes, once, and not again for coming back', () => {
    const p = post()
    expect(p.pause).not.toHaveBeenCalled()
    p.leave()
    expect(p.pause).toHaveBeenCalledTimes(1)
    p.come()
    expect(p.pause).toHaveBeenCalledTimes(1)
    p.leave()
    expect(p.pause).toHaveBeenCalledTimes(2)
  })

  it.each(['blur', 'focusout', 'pagehide', 'freeze', 'resize'])('is not paused by a mere %s: it is still being looked at', (type) => {
    const p = post()
    p.page.dispatchEvent(new Event(type))
    expect(p.pause).not.toHaveBeenCalled()
    expect(p.sight.back).toBe(0)
  })

  it('opened behind another page, it has not gone anywhere: it begins as it always did', () => {
    const p = post('hidden')
    expect(p.pause).not.toHaveBeenCalled()
    p.come()
    p.sight.frame(false)
    expect(p.sight.back).toBe(0)
  })
})

describe('coming back to the card', () => {
  it('a run from yesterday opens on it: that is a return like any other', () => {
    const page = Object.assign(new EventTarget(), { visibilityState: 'visible' as const })
    const pause = vi.fn()
    const sight = watchSight(page as unknown as Document, pause, true)
    expect(sight.back).toBe(1)
    expect(pause).not.toHaveBeenCalled() // whoever opens it says so themselves
    sight.frame(true)
    expect(sight.back).toBe(1)
    page.dispatchEvent(new Event('visibilitychange'))
    expect(sight.back).toBe(2)
    sight.frame(false)
    expect(sight.back).toBe(0)
  })

  it('counts each return, so that every one is a new sight of the card', () => {
    const p = post()
    expect(p.sight.back).toBe(0)
    p.leave()
    expect(p.sight.back).toBe(0)
    p.come()
    p.sight.frame(true)
    expect(p.sight.back).toBe(1)
    p.sight.frame(true)
    expect(p.sight.back).toBe(1)
    p.leave()
    p.come()
    p.sight.frame(true)
    expect(p.sight.back).toBe(2)
  })

  it('is over with the card: the next one they open is their own', () => {
    const p = post()
    p.leave()
    p.come()
    p.sight.frame(true)
    p.sight.frame(false)
    expect(p.sight.back).toBe(0)
    p.sight.frame(true)
    expect(p.sight.back).toBe(0)
  })

  it('coming back to a fight, with no card up, leaves nothing over for a later one', () => {
    const p = post()
    p.leave()
    p.come()
    p.sight.frame(false)
    p.sight.frame(true)
    expect(p.sight.back).toBe(0)
  })
})

describe('whose run it is', () => {
  it.each(['', '?mode=solo&seed=7', '?mode=solo&seed=7&scenario=armed&floor=3&draft=off', '?utm=debugger', '?theme=state'])('%j: their own', (q) => {
    expect(playedByHand(new URLSearchParams(q))).toBe(true)
  })
  it.each(['?state=476pxv62r4k9yrmj', '?world=castle-siege', '?play=quickdraw', '?play=quickdraw&demo', '?mode=solo&script=walk', '?e2e=1', '?mode=solo&seed=7&debug', '?debug=odile'])('%j: driven, and left alone', (q) => {
    expect(playedByHand(new URLSearchParams(q))).toBe(false)
  })
})
