// @vitest-environment happy-dom
//
// Bram has been to look at the clouds. Odile still stands where she stood, and holds his gun.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { comeBackAnew, forgetRoom, markRoom, takeRoom } from './backToRoom'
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
    for (const role of ['join', 'host', 'asked'] as const) {
      markRoom(tab, { role, code: K7QX, at: 1e12 })
      expect(takeRoom(tab, 1e12 + 5)).toEqual({ role, code: K7QX, at: 1e12 })
      expect(takeRoom(tab, 1e12 + 5)).toBeUndefined()
    }
  })

  it('grows no younger by being handed on', () => {
    const tab = drawer()
    markRoom(tab, { role: 'join', code: K7QX, at: 1e12 })
    for (let min = 1; min < 60; min++) markRoom(tab, takeRoom(tab, 1e12 + min * 60_000)!)
    expect(takeRoom(tab, 1e12 + 60 * 60_000)).toBeUndefined()
  })

  it('is wiped off when there is nothing to come back to', () => {
    const tab = drawer()
    markRoom(tab, { role: 'join', code: K7QX, at: 1e12 })
    forgetRoom(tab)
    expect(tab.map.size).toBe(0)
    forgetRoom(tab)
    expect(() => forgetRoom(undefined)).not.toThrow()
    expect(() => forgetRoom(shut)).not.toThrow()
  })

  it('is nothing to lose a page over', () => {
    expect(() => markRoom(shut, { role: 'join', code: K7QX, at: Date.now() })).not.toThrow()
    expect(takeRoom(shut)).toBeUndefined()
    expect(() => markRoom(undefined, { role: 'join', code: K7QX, at: Date.now() })).not.toThrow()
    expect(takeRoom(undefined)).toBeUndefined()
    expect(takeRoom(drawer())).toBeUndefined()
  })

  it('is good for the hour, and not for the next day: by then the code may be somebody else’s', () => {
    const HOUR = 3_600_000
    for (const [ago, good] of [[0, true], [3000, true], [HOUR - 1, true], [HOUR, false], [24 * HOUR, false], [-5000, false]] as const) {
      const tab = drawer()
      markRoom(tab, { role: 'join', code: K7QX, at: 1e12 - ago })
      expect([ago, !!takeRoom(tab, 1e12)]).toEqual([ago, good])
      expect(tab.map.size).toBe(0)
    }
  })

  it.each(['', 'join', 'K7QX', 'join K7QX', 'join K7QX soon', `join K7Q ${Date.now()}`, `join K7Q! ${Date.now()}`, `watch K7QX ${Date.now()}`, ` K7QX ${Date.now()}`, '{"role":"join"}'])('knows a scribble when it sees one: %j', (scribble) => {
    const tab = drawer()
    markRoom(tab, { role: 'join', code: K7QX, at: Date.now() })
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
