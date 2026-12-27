// @vitest-environment happy-dom
//
// Somebody down on deck four asked their phone, years ago, to please keep still.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { clampSettings, defaultSettings, loadSettings, saveSettings } from './settings'
import { createSteady, deviceMotion, isSteady, STEADY } from './steady'

afterEach(() => vi.unstubAllGlobals())

/** A phone whose owner can change their mind while we look. */
const phone = (matches = false) => ({ matches })

describe('three states: never touched, on, off', () => {
  it.each([
    [undefined, false, false],
    [undefined, true, true],
    [true, false, true],
    [true, true, true],
    [false, false, false],
    [false, true, false],
  ])('chosen %s, the phone asks %s: %s', (steady, matches, want) => {
    expect(isSteady({ steady }, phone(matches))).toBe(want)
  })

  it('a stored choice is kept as it is, and whatever else lies there is no choice', () => {
    expect(clampSettings({ steady: true }).steady).toBe(true)
    expect(clampSettings({ steady: false }).steady).toBe(false)
    for (const steady of [undefined, null, 0, 1, 'true', '', {}, []]) expect(clampSettings({ steady })).not.toHaveProperty('steady')
  })

  it('settings from before the switch read as never touched, and saving them again does not touch it', () => {
    const kept = new Map([['sporefall.settings', JSON.stringify({ effectsQuality: 'low', fullscreen: false })]])
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) })
    saveSettings({ ...loadSettings(), theme: 'settlement' })
    expect(kept.get('sporefall.settings')).not.toContain('steady')
    expect(loadSettings()).toEqual({ ...defaultSettings(), effectsQuality: 'low', fullscreen: false, theme: 'settlement' })
    expect(isSteady(loadSettings(), phone(true))).toBe(true)
    saveSettings({ ...loadSettings(), steady: false })
    expect(isSteady(loadSettings(), phone(true))).toBe(false)
  })
})

describe('the page', () => {
  it('follows the phone while the game runs, both ways, and is only touched when it changes', () => {
    const root = document.createElement('html')
    const touch = vi.spyOn(root, 'toggleAttribute')
    const device = phone()
    const steadily = createSteady(root, device)
    const see = (): boolean[] => [steadily({}), root.hasAttribute(STEADY)]
    for (let i = 0; i < 60; i++) expect(see()).toEqual([false, false])
    expect(touch).not.toHaveBeenCalled()
    device.matches = true
    for (let i = 0; i < 60; i++) expect(see()).toEqual([true, true])
    device.matches = false
    for (let i = 0; i < 60; i++) expect(see()).toEqual([false, false])
    expect(touch).toHaveBeenCalledTimes(2)
  })

  it('and stops following it the moment they choose', () => {
    const root = document.createElement('html')
    const device = phone(true)
    const steadily = createSteady(root, device)
    expect(steadily({ steady: false })).toBe(false)
    expect(root.hasAttribute(STEADY)).toBe(false)
    device.matches = false
    expect(steadily({ steady: true })).toBe(true)
    expect(root.hasAttribute(STEADY)).toBe(true)
  })
})

describe('the phone', () => {
  it('is asked for less motion, and nothing else', () => {
    const asked: string[] = []
    vi.stubGlobal('matchMedia', (q: string) => (asked.push(q), { matches: true }))
    expect(deviceMotion().matches).toBe(true)
    expect(asked).toEqual(['(prefers-reduced-motion: reduce)'])
  })

  it('that cannot say, or says nothing, asks for nothing', () => {
    vi.stubGlobal('matchMedia', undefined)
    expect(deviceMotion().matches).toBe(false)
    vi.stubGlobal('matchMedia', () => null)
    expect(deviceMotion().matches).toBe(false)
  })
})
