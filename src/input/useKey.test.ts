// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { defaultButtonMap, resetButtonMapCacheForTest, setButtonMap } from './remap'
import { useKey } from './useKey'

const DESK = { touchCapable: false, coarsePrimary: false }
const PHONE = { touchCapable: true, coarsePrimary: true }
const pad = (slot: number | null) => [{ slot }]

afterEach(() => {
  localStorage.clear()
  resetButtonMapCacheForTest()
})

describe('the button on the tag is the one in this player’s hands', () => {
  it('keyboard: E', () => expect(useKey({ lastActor: null }, DESK, [], 0)).toBe('E'))
  it('a phone in two hands: no key, the USE button has the words', () => expect(useKey({ lastActor: null }, PHONE, [], 0)).toBeUndefined())
  it('a finger on a touchscreen laptop: the same', () => expect(useKey({ lastActor: 'touch' }, { touchCapable: true, coarsePrimary: false }, [], 0)).toBeUndefined())
  it('a pad, on a desk or clipped to a phone', () => {
    expect(useKey({ lastActor: 'pad' }, DESK, pad(0), 0)).toBe('B')
    expect(useKey({ lastActor: 'pad' }, PHONE, pad(0), 0)).toBe('B')
  })
  it('a pad on the couch beside the keyboard plays somebody else', () => {
    expect(useKey({ lastActor: 'pad' }, DESK, pad(1), 0)).toBe('E')
    expect(useKey({ lastActor: 'pad' }, DESK, pad(null), undefined)).toBe('E')
  })
  it('follows a remap, and an unbound Use has no key to show', () => {
    setButtonMap({ ...defaultButtonMap(), interact: [3], attack: [0] })
    expect(useKey({ lastActor: 'pad' }, DESK, pad(0), 0)).toBe('Y')
    setButtonMap({ ...defaultButtonMap(), interact: [] })
    expect(useKey({ lastActor: 'pad' }, DESK, pad(0), 0)).toBeUndefined()
  })
})
