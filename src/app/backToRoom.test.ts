// @vitest-environment happy-dom
//
// Bram has been to look at the clouds. Odile still stands where she stood, and holds his gun.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { comeBackAnew, markRoom, takeRoom } from './backToRoom'
import { goesOwnWay } from './ownWay'
import type { KeyValueStore } from './persistence'
import { parseRoomCode } from './roomCode'

const K7QX = parseRoomCode('K7QX')!
const drawer = (): KeyValueStore & { map: Map<string, string> } => {
  const map = new Map<string, string>()
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) }
}
const no = (): never => {
  throw new DOMException('no', 'SecurityError')
}
const shut: KeyValueStore = { getItem: no, setItem: no, removeItem: no }

describe('the mark', () => {
  it('says which room, and on which side of the door, once', () => {
    const tab = drawer()
    markRoom(tab, { role: 'join', code: K7QX })
    expect(takeRoom(tab)).toEqual({ role: 'join', code: K7QX })
    expect(takeRoom(tab)).toBeUndefined()
    markRoom(tab, { role: 'host', code: K7QX })
    expect(takeRoom(tab)).toEqual({ role: 'host', code: K7QX })
  })

  it('is nothing to lose a page over', () => {
    expect(() => markRoom(shut, { role: 'join', code: K7QX })).not.toThrow()
    expect(takeRoom(shut)).toBeUndefined()
    expect(() => markRoom(undefined, { role: 'join', code: K7QX })).not.toThrow()
    expect(takeRoom(undefined)).toBeUndefined()
    expect(takeRoom(drawer())).toBeUndefined()
  })

  it.each(['', 'join', 'K7QX', 'join K7Q', 'join K7Q!', 'watch K7QX', ' K7QX', '{"role":"join"}'])('knows a scribble when it sees one: %j', (scribble) => {
    const tab = drawer()
    markRoom(tab, { role: 'join', code: K7QX })
    const [key] = tab.map.keys()
    tab.map.set(key, scribble)
    expect(takeRoom(tab)).toBeUndefined()
    expect(tab.map.size).toBe(0) // nor is it kept for the next time
  })
})

describe('a page that is shown', () => {
  const show = (persisted: boolean): boolean => window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }))
  afterEach(() => vi.restoreAllMocks())

  it('loads anew when it had been put by, once, and nobody is asked whether they mean it', () => {
    const reload = vi.spyOn(location, 'reload').mockImplementation(() => expect(goesOwnWay()).toBe(true))
    comeBackAnew()
    show(false)
    expect(reload).not.toHaveBeenCalled()
    show(true)
    show(true) // it is on its way already
    expect(reload).toHaveBeenCalledTimes(1)
  })
})
