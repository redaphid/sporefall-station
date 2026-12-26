// @vitest-environment happy-dom
//
// Something was moving in the rafters. The card would have told them what, had
// its name not been filed behind the orders of the day.

import { afterEach, describe, expect, it } from 'vitest'
import { HostSession } from '../app/hostSession'
import { spawnObject } from '../game/systems/objects'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput } from '../game/types'
import { markHudBox } from './hudRoom'
import { createOverlay } from './overlay'

afterEach(() => document.body.replaceChildren())

/** A phone on its side with the objective across the top, or no objective. */
const phone = (objective: boolean) => {
  const [mount, ui] = [document.createElement('div'), document.createElement('div')]
  for (const layer of [mount, ui]) {
    Object.defineProperties(layer, { clientWidth: { value: 740 }, clientHeight: { value: 360 } })
    document.body.append(layer)
  }
  if (objective) {
    const pill = document.createElement('div')
    pill.getBoundingClientRect = () => new DOMRect(200, 36, 340, 24)
    markHudBox(pill)
    ui.append(pill)
  }
  const session = new HostSession(1, { sample: emptyInput })
  session.world = worldFromRows(walledRoom(24, 14), { seed: 5 })
  const crate = spawnObject(session.world, 'crate', 12, 2)
  Object.assign(session.world.mission, { kind: 'sabotage', targetEntityId: crate.id })
  // The camera looks at the floor below the crate: it is drawn 45 px from the top.
  const camera = { x: crate.pos.x, y: crate.pos.y + 135 / 32, zoom: 1, screenW: 740, screenH: 360 }
  const located: number[] = []
  const overlay = createOverlay(mount, () => camera, { cardMount: ui, onFocus: ({ targetId }) => void located.push(targetId) })
  overlay.update(session.renderView())
  overlay.inspectAt('card', 370, 45)
  overlay.update(session.renderView())
  const card = ui.querySelector<HTMLElement>('.inspect-card')!
  Object.defineProperties(card, { offsetWidth: { value: 200 }, offsetHeight: { value: 80 } })
  overlay.update(session.renderView())
  return { text: card.textContent, y: Number(card.style.transform.match(/, (-?\d+)px/)?.[1]), nextFrame: () => overlay.update(session.renderView()), crate, located }
}

describe('the card of something at the top of the screen', () => {
  it('opens beside it, or just below the objective when that is in the way', () => {
    const [free, busy] = [phone(false), phone(true)]
    expect(free.text).toContain('Smash it')
    expect(busy.text).toBe(free.text)
    expect(free.y).toBeLessThan(36)
    expect(busy.y).toBe(60 + 6)
  })
})

describe('the buttons on a card', () => {
  const THUMB = 44

  it('closes under a thumb, though the mark looks small and takes no room from the name', () => {
    const { nextFrame } = phone(false)
    const x = document.querySelector<HTMLElement>('[data-inspect-close]')!
    expect([x.style.width, x.style.height].map(parseFloat)).toEqual([THUMB, THUMB])
    expect(x.style.pointerEvents).toBe('auto')
    expect(THUMB + parseFloat(x.style.marginLeft) + parseFloat(x.style.marginRight)).toBeLessThanOrEqual(20)
    x.click()
    nextFrame()
    expect(document.querySelector<HTMLElement>('.inspect-card')!.style.display).toBe('none')
  })

  it('finds the mission target under a thumb too', () => {
    const { crate, located } = phone(false)
    const find = document.querySelector<HTMLElement>('[data-inspect-mission]')!
    expect(parseFloat(find.style.minHeight)).toBeGreaterThanOrEqual(THUMB)
    expect(find.style.pointerEvents).toBe('auto')
    find.click()
    expect(located).toEqual([crate.id])
  })
})
