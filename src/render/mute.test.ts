// @vitest-environment happy-dom
//
// The baby is asleep. The station has never been so polite.
//
// One switch for sound, in two places: behind the gear and beside PAUSED.

import { beforeEach, describe, expect, it } from 'vitest'
import type { RenderView } from '../app/session'
import { clampSettings, loadSettings, type GameSettings } from '../app/settings'
import { createPauseOverlay } from '../ui/pauseOverlay'
import { createSettingsPanel } from './settingsPanel'

beforeEach(() => {
  document.body.innerHTML = ''
  localStorage.clear()
})

const rig = () => {
  const told: GameSettings[] = []
  const panel = createSettingsPanel(document.body, false, (s) => told.push(s))
  const pause = createPauseOverlay(document.body, { onResume: () => {}, sound: panel.sound })
  const box = document.querySelector<HTMLInputElement>('#snd')!
  const button = document.querySelector<HTMLButtonElement>('[data-role="pause-sound"]')!
  const paint = (): void => pause.update(true, { entities: [], tick: 1 } as unknown as RenderView)
  return { told, panel, box, button, paint }
}

describe('the switch', () => {
  it('starts with sound, for whoever has never touched it', () => {
    const { box, button, panel } = rig()
    expect([box.checked, button.textContent, panel.sound.on()]).toEqual([true, '🔊', true])
    expect(clampSettings({ hapticsEnabled: false })).not.toHaveProperty('muted') // yesterday's settings
  })

  it('beside PAUSED: one press, heard at once, kept, and the gear agrees', () => {
    const { told, box, button } = rig()
    button.click()
    expect([told.at(-1)!.muted, loadSettings().muted, box.checked, button.textContent]).toEqual([true, true, false, '🔇'])
    expect(button.getAttribute('aria-label')).toBe('Sound is off')
    button.click()
    expect([told.at(-1)!.muted === true, loadSettings().muted, box.checked, button.textContent]).toEqual([false, undefined, true, '🔊'])
  })

  it('behind the gear: PAUSED agrees the next time it is painted', () => {
    const { box, button, paint } = rig()
    box.click()
    paint()
    expect([loadSettings().muted, button.textContent]).toEqual([true, '🔇'])
  })

  it('is still off tomorrow, and spares every other setting', () => {
    localStorage.setItem('sporefall.settings', JSON.stringify({ hapticsIntensity: 0.3, leftHanded: true }))
    rig().button.click()
    document.body.innerHTML = ''
    const next = rig()
    expect([next.box.checked, next.button.textContent]).toEqual([false, '🔇'])
    expect(loadSettings()).toMatchObject({ hapticsIntensity: 0.3, leftHanded: true, muted: true })
  })

  it('nonsense in the drawer is not quiet', () => {
    for (const muted of [1, 'true', null, {}, []]) expect(clampSettings({ muted })).not.toHaveProperty('muted')
  })
})
