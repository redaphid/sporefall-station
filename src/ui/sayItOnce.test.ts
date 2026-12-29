// @vitest-environment happy-dom
//
// The corner of the visor used to tell you about the magnets, then show you the
// magnets, then mention that the magnets were next. There was a mite behind it.
import { beforeEach, describe, expect, it } from 'vitest'
import { emptyInput } from '../game/types'
import { HostSession } from '../app/hostSession'
import { applyScenario } from '../game/scenarios'
import { weaponStack } from '../game/systems/inventory'
import { MODS } from '../game/data/mods'
import { createTouch } from '../input/touch'
import { createHud } from './hud'
import { buildSequence } from './sequenceModel'
import { createSequenceStrip } from './sequenceStrip'
import { swapDone } from './swapWords'

let mount: HTMLElement
beforeEach(() => {
  document.body.innerHTML = ''
  mount = document.createElement('div')
  document.body.appendChild(mount)
})

/** A diver with a loaded gun, on floor 3. */
const armed = (): HostSession => {
  const s = new HostSession(7, { sample: emptyInput })
  applyScenario(s.world, 'armed', { floor: 3 })
  s.tick()
  return s
}
const corner = (): HTMLElement => mount.querySelector<HTMLElement>('#kit')!.parentElement!
const line = (): string => mount.querySelector('#info')!.textContent!
const times = (text: string, icon: string): number => text.split(icon).length - 1

describe('the corner says each thing once', () => {
  it('shows every mod on the gun one time, whatever is on it', () => {
    const hud = createHud(mount)
    const s = armed()
    const stack = weaponStack(s.self!)!
    for (const id of Object.keys(MODS))
      for (const stacks of [1, 3]) {
        stack.mods = [{ id, stacks }]
        delete stack.castIndex
        hud.update(s.renderView())
        expect(times(corner().textContent!, MODS[id].icon), id).toBe(1)
        expect(line(), id).not.toContain(MODS[id].icon)
        expect(corner().querySelectorAll('button[data-i]')).toHaveLength(1)
      }
    stack.mods = Object.keys(MODS).map((id) => ({ id, stacks: 1 }))
    hud.update(s.renderView())
    expect(corner().querySelectorAll('button[data-i]')).toHaveLength(Object.keys(MODS).length)
    expect(corner().textContent).not.toMatch(/next|recharging/)
  })

  it('names the gun and counts the money, with mods or without', () => {
    const hud = createHud(mount)
    const s = armed()
    s.self!.playerCtl!.cash = 35
    hud.update(s.renderView())
    const withMods = line()
    expect(withMods).toMatch(/^Coil Repeater\u00a0· 35\u00a0scrip/)
    weaponStack(s.self!)!.mods = []
    hud.update(s.renderView())
    expect(line()).toBe(withMods)
  })

  it('keeps the canister in the line', () => {
    const hud = createHud(mount)
    const s = armed()
    s.self!.loadout!.inventory.push({ itemId: 'canister', qty: 1 })
    hud.update(s.renderView())
    expect(line()).toMatch(/scrip\u00a0· 🧪/)
  })

  it('leaves the grenade to its button while there are thumbs, and takes it back for a controller', () => {
    const hud = createHud(mount)
    const s = armed()
    s.self!.playerCtl!.abilityCooldown = 0
    hud.update(s.renderView())
    const special = mount.querySelector<HTMLElement>('#special')!
    expect(special.textContent).toMatch(/Grenade\u00a0✓$/)
    expect(special.getAttribute('style')).toContain('display:var(--sf-hud-items, inline)')
    s.self!.playerCtl!.abilityCooldown = 61
    hud.update(s.renderView())
    expect(special.textContent).toMatch(/Grenade\u00a03s$/)
    expect(mount.querySelector('#purse')!.textContent).not.toMatch(/Grenade/)
    const touch = createTouch(mount)
    expect(mount.style.getPropertyValue('--sf-hud-items')).toBe('none')
    touch.setVisible(false)
    expect(mount.style.getPropertyValue('--sf-hud-items')).toBe('')
  })
})

describe('the strip you fight under', () => {
  const next = () => buildSequence(armed().self, 0)!

  it('has no words until you pick one up to move it, and none again once you have', () => {
    const s = createSequenceStrip(() => {}, { compact: true })
    s.update(next())
    const words = (): string => [...s.el.children].slice(1).map((e) => e.textContent).join('')
    expect(words()).toBe('')
    const chip = (i: number): HTMLElement => s.el.querySelector<HTMLElement>(`button[data-i="${i}"]`)!
    chip(0).click()
    expect(words()).toBe('tap another to swap')
    chip(1).click()
    expect(words()).toBe('')
  })

  it('still marks what fires next, and still shows it charging', () => {
    const s = createSequenceStrip(() => {}, { compact: true })
    const m = next()
    s.update({ ...m, entries: m.entries.map((e, i) => ({ ...e, next: i === 1 })) })
    const gold = [...s.el.querySelectorAll<HTMLElement>('button[data-i]')].map((b) => /box-shadow/.test(b.getAttribute('style')!))
    expect(gold.indexOf(true)).toBe(1)
    expect(gold.filter(Boolean)).toHaveLength(1)
    s.update({ ...m, rechargeLeft: 9, rechargeTotal: 20 })
    expect(s.el.querySelector('[data-role=mod-recharge]')).not.toBeNull()
    expect(s.el.textContent).not.toContain('recharging')
  })

  it('says it all in words on the pause screen', () => {
    swapDone() // until then the line is about how it is done (swapWords.test.ts)
    const s = createSequenceStrip(() => {})
    const m = next()
    s.update(m)
    expect(s.el.textContent).toContain('next:')
    s.update({ ...m, rechargeLeft: 9, rechargeTotal: 20 })
    expect(s.el.textContent).toContain('recharging')
  })
})
