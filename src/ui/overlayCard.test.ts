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
  return { text: card.textContent, y: Number(card.style.transform.match(/, (-?\d+)px/)?.[1]), nextFrame: () => overlay.update(session.renderView()), crate, located, overlay }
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

  it('goes away with the thumb that was only resting there, and comes when asked again', () => {
    const { overlay, nextFrame, crate } = phone(false)
    const card = document.querySelector<HTMLElement>('.inspect-card')!
    expect(crate.selected).toBe(true)
    overlay.takeBack()
    nextFrame()
    expect([card.style.display, crate.selected]).toEqual(['none', undefined])
    overlay.takeBack() // nothing is up: nothing to do
    overlay.inspectAt('card', 370, 45)
    nextFrame()
    expect(card.style.display).not.toBe('none')
    expect(card.textContent).toContain('Smash it')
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

describe('asking with a mouse', () => {
  const room = (mouseShoots: boolean) => {
    const [mount, ui] = [document.createElement('div'), document.createElement('div')]
    document.body.append(mount, ui)
    const session = new HostSession(1, { sample: emptyInput })
    session.world = worldFromRows(walledRoom(24, 14), { seed: 5 })
    const crate = spawnObject(session.world, 'crate', 12, 7)
    const overlay = createOverlay(mount, () => ({ x: crate.pos.x, y: crate.pos.y, zoom: 1, screenW: 740, screenH: 360 }), { cardMount: ui, mouseShoots })
    overlay.update(session.renderView())
    const send = (target: Element, type: string, init: PointerEventInit = {}): boolean =>
      target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: 'mouse', pointerId: 1, clientX: 370, clientY: 180, ...init }))
    const open = (): boolean => (overlay.update(session.renderView()), ui.querySelector<HTMLElement>('.inspect-card')!.style.display !== 'none')
    const press = (button: number, init: PointerEventInit = {}): void => {
      send(mount, 'pointerdown', { button, buttons: button === 2 ? 2 : 1, ...init })
      send(mount, 'pointerup', { button, ...init })
    }
    return { mount, ui, send, open, press }
  }

  it('the right button opens the card, again closes it, and the browser keeps its menu to itself', () => {
    const { mount, send, open, press } = room(true)
    press(2)
    expect(open()).toBe(false) // the press alone is not the question
    expect(send(mount, 'contextmenu', { button: 2 })).toBe(false) // prevented
    expect(open()).toBe(true)
    press(2)
    send(mount, 'contextmenu', { button: 2 })
    expect(open()).toBe(false)
  })

  it('so does Ctrl and a click on a Mac, which says "left"', () => {
    const { mount, send, open } = room(true)
    send(mount, 'pointerdown', { button: 0, buttons: 1, ctrlKey: true })
    send(mount, 'contextmenu', { button: 0, ctrlKey: true })
    expect(open()).toBe(true)
  })

  it('the left button never does, where it shoots; where nobody plays it asks as before', () => {
    const [fight, demo] = [room(true), room(false)]
    fight.press(0)
    expect(fight.open()).toBe(false)
    demo.press(0)
    expect(demo.open()).toBe(true)
    demo.press(0)
    demo.press(2) // and its right button asks once, not twice
    demo.send(demo.mount, 'contextmenu', { button: 2 })
    expect(demo.open()).toBe(true)
  })

  it('a finger or a pen still taps, and the menu it brings up asks nothing twice', () => {
    const { mount, send, open, press } = room(true)
    for (const pointerType of ['touch', 'pen']) {
      press(0, { pointerType })
      expect(open()).toBe(true)
      expect(send(mount, 'contextmenu', { pointerType })).toBe(false)
      expect(open()).toBe(true)
      press(0, { pointerType }) // the same again closes it
      expect(open()).toBe(false)
    }
  })

  it('no menu over a hand of cards, and no card through it; a field and a link keep theirs', () => {
    const { ui, send, open } = room(true)
    const hand = ui.appendChild(document.createElement('div'))
    hand.dataset.uiChrome = ''
    hand.innerHTML = '<p>Pierce</p><input><a href="#">the link</a>'
    const ask = (q: string): boolean => (send(hand.querySelector(q)!, 'pointerdown', { button: 2, buttons: 2 }), send(hand.querySelector(q)!, 'contextmenu', { button: 2 }))
    expect([ask('p'), ask('input'), ask('a')]).toEqual([false, true, true])
    expect(open()).toBe(false)
  })
})
