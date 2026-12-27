// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { createAimRing } from './aimRing'

describe('the ring where the mouse aims', () => {
  it('sits on the spot, goes when there is none, and is in nobody’s way', () => {
    const mount = document.createElement('div')
    const ring = createAimRing(mount)
    const el = mount.querySelector<HTMLElement>('[data-role="aim-ring"]')!
    expect(el.style.display).toBe('none')
    ring.update({ x: 0, y: 212.5 })
    expect([el.style.display, el.style.transform]).toEqual(['block', 'translate(0px,212.5px)'])
    // Its own middle is on the spot, not its corner.
    const size = Number(el.querySelector('svg')!.getAttribute('width'))
    expect([el.style.left, el.style.top]).toEqual([`${-size / 2}px`, `${-size / 2}px`])
    ring.update(undefined)
    expect(el.style.display).toBe('none')
    expect(el.style.pointerEvents).toBe('none')
  })
})
