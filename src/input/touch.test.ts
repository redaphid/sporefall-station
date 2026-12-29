// @vitest-environment happy-dom
// The on-screen touch controls. Playtest fixes: the ATK button is GONE (the aim
// joystick fires, twin-stick style), the action buttons form a compact bottom-
// right cluster, and every control hides under an active gamepad.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity } from '../game/entity'
import { CARDS, markHudBox } from '../ui/hudRoom'
import { aimFires, createTouch } from './touch'

const mount = (): HTMLElement => {
  document.body.innerHTML = ''
  const el = document.createElement('div')
  document.body.appendChild(el)
  return el
}

/** Leaf (childless) divs carrying text — the action buttons at construction time
 * (the hotbar strip is empty until update() runs). */
const buttons = (root: HTMLElement): HTMLElement[] =>
  [...root.querySelectorAll<HTMLElement>('div')].filter((d) => d.children.length === 0 && (d.textContent?.trim() ?? '') !== '')

const labels = (root: HTMLElement): string[] => buttons(root).map((b) => b.textContent!.trim())

const px = (v: string): number => parseFloat(v || '0')
/** Bounding box in bottom-right-anchored coords (right/bottom grow left/up). */
const box = (b: HTMLElement): { r: number; b: number; w: number; h: number } => ({
  r: px(b.style.right),
  b: px(b.style.bottom),
  w: px(b.style.width),
  h: px(b.style.height),
})
const overlaps = (a: HTMLElement, c: HTMLElement): boolean => {
  const x = box(a)
  const y = box(c)
  // Two axis-aligned rects overlap iff they overlap on both axes.
  const xGap = Math.abs(x.r - y.r) >= (x.w + y.w) / 2
  const yGap = Math.abs(x.b - y.b) >= (x.h + y.h) / 2
  return !(xGap || yGap)
}

describe('touch controls — #2 the ATK button is removed (aim joystick fires)', () => {
  let root: HTMLElement
  beforeEach(() => {
    root = mount()
  })

  it('renders no ATK / fire button', () => {
    createTouch(root)
    expect(labels(root)).not.toContain('ATK')
  })

  it('a deflected aim stick still produces an attack input — firing survives', () => {
    const touch = createTouch(root)
    const aimZone = [...root.querySelectorAll<HTMLElement>('div')].find(
      (z) => z.style.width === '50%' && z.style.right === '0px',
    )!
    aimZone.setPointerCapture = () => {}
    const PE = (window as unknown as { PointerEvent: typeof PointerEvent }).PointerEvent
    aimZone.dispatchEvent(new PE('pointerdown', { pointerId: 1, clientX: 100, clientY: 100 }))
    aimZone.dispatchEvent(new PE('pointermove', { pointerId: 1, clientX: 200, clientY: 100 }))
    expect(touch.sample().attack).toBe(true)
  })

  it('aimFires: only a deflection past the fire threshold shoots', () => {
    expect(aimFires(0, 0)).toBe(false)
    expect(aimFires(0.4, 0)).toBe(false)
    expect(aimFires(0.9, 0)).toBe(true)
    expect(aimFires(0, -0.8)).toBe(true)
    expect(createTouch(mount()).sample().attack).toBe(false) // centred → no fire
  })

  it('the MOVE stick snaps to (0,0) on release — a lifted finger never keeps walking', () => {
    const touch = createTouch(root)
    const moveZone = [...root.querySelectorAll<HTMLElement>('div')].find(
      (z) => z.style.width === '50%' && z.style.left === '0px',
    )!
    moveZone.setPointerCapture = () => {}
    moveZone.releasePointerCapture = () => {}
    const PE = (window as unknown as { PointerEvent: typeof PointerEvent }).PointerEvent
    moveZone.dispatchEvent(new PE('pointerdown', { pointerId: 3, clientX: 100, clientY: 100 }))
    moveZone.dispatchEvent(new PE('pointermove', { pointerId: 3, clientX: 200, clientY: 100 }))
    expect(Math.abs(touch.sample().moveX)).toBeGreaterThan(0.5) // deflected → moving
    // Lift the finger: the released stick MUST report exactly neutral.
    moveZone.dispatchEvent(new PE('pointerup', { pointerId: 3, clientX: 200, clientY: 100 }))
    const cmd = touch.sample()
    expect(cmd.moveX).toBe(0)
    expect(cmd.moveY).toBe(0)
  })

  it('a lost pointer (pointercancel mid-drag) also snaps the MOVE stick to (0,0)', () => {
    const touch = createTouch(root)
    const moveZone = [...root.querySelectorAll<HTMLElement>('div')].find(
      (z) => z.style.width === '50%' && z.style.left === '0px',
    )!
    moveZone.setPointerCapture = () => {}
    moveZone.releasePointerCapture = () => {}
    const PE = (window as unknown as { PointerEvent: typeof PointerEvent }).PointerEvent
    moveZone.dispatchEvent(new PE('pointerdown', { pointerId: 4, clientX: 100, clientY: 100 }))
    moveZone.dispatchEvent(new PE('pointermove', { pointerId: 4, clientX: 100, clientY: 220 }))
    expect(Math.abs(touch.sample().moveY)).toBeGreaterThan(0.5)
    moveZone.dispatchEvent(new PE('pointercancel', { pointerId: 4, clientX: 100, clientY: 220 }))
    const cmd = touch.sample()
    expect(cmd.moveX).toBe(0)
    expect(cmd.moveY).toBe(0)
  })
})

describe('touch controls — #3 the action buttons are a compact, non-overlapping cluster', () => {
  let root: HTMLElement
  beforeEach(() => {
    root = mount()
  })

  it('renders exactly the four action verbs', () => {
    createTouch(root)
    expect(labels(root).sort()).toEqual(['ROLL', 'SPC', 'THROW', 'USE'])
  })

  it('the throw button is written anew when the number changes, and only then', () => {
    const touch = createTouch(root)
    const self = makeEntity('player', 'player', 0, 0)
    self.loadout = { inventory: [{ itemId: 'grenade', qty: 2 }], activeSlot: -1 }
    const see = () => touch.update({ entities: [], self } as unknown as RenderView)
    const button = buttons(root).find((b) => b.textContent === 'THROW')!
    see()
    expect([button.textContent, button.style.opacity || '1']).toEqual(['THROW ×2', '1'])
    const [word] = button.childNodes
    see()
    expect(button.firstChild).toBe(word)
    self.loadout.inventory = []
    see()
    expect([button.textContent, button.style.opacity]).toEqual(['THROW', '0.4'])
  })

  it('every button is small (≤ 56px) — noticeably smaller than the old 64–84px', () => {
    createTouch(root)
    for (const b of buttons(root)) {
      expect(box(b).w).toBeLessThanOrEqual(56)
      expect(box(b).h).toBeLessThanOrEqual(56)
    }
  })

  it('no two buttons overlap, and all sit in the thumb-reachable bottom-right', () => {
    createTouch(root)
    const bs = buttons(root)
    for (let i = 0; i < bs.length; i++)
      for (let j = i + 1; j < bs.length; j++) expect(overlaps(bs[i], bs[j])).toBe(false)
    // Bottom-right cluster: clears the centred hotbar (bottom:12) and hugs the corner.
    for (const b of bs) {
      expect(box(b).b).toBeGreaterThanOrEqual(60) // above the hotbar band
      expect(box(b).r).toBeLessThan(160) // near the right edge
    }
  })
})

describe('touch controls — #4 hide under an active controller', () => {
  let root: HTMLElement
  beforeEach(() => {
    root = mount()
  })

  it('setVisible(false) hides all controls; (true) shows them', () => {
    const touch = createTouch(root)
    const wrapper = root.firstElementChild as HTMLElement
    expect(wrapper.style.display).not.toBe('none') // visible by default
    touch.setVisible(false)
    expect(wrapper.style.display).toBe('none')
    touch.setVisible(true)
    expect(wrapper.style.display).toBe('block')
  })
})

describe('touch controls — UI chrome is press-EXEMPT (the settings-gear bug class)', () => {
  let root: HTMLElement
  const PE = (window as unknown as { PointerEvent: typeof PointerEvent }).PointerEvent
  const zoneOf = (side: 'left' | 'right'): HTMLElement =>
    root.querySelector<HTMLElement>(`[data-stick-zone="${side}"]`)!

  beforeEach(() => {
    root = mount()
  })

  it('a tap on a data-ui-chrome element nested in the touch layer NEVER classifies as inspect', () => {
    const touch = createTouch(root)
    const fired: string[] = []
    touch.setInspectHandler((mode) => fired.push(mode))
    // Adversarial: some future overlay mounts its chrome INSIDE a stick zone.
    const gearish = document.createElement('button')
    gearish.dataset.uiChrome = ''
    zoneOf('right').appendChild(gearish)
    gearish.dispatchEvent(new PE('pointerdown', { pointerId: 7, clientX: 30, clientY: 30, bubbles: true }))
    gearish.dispatchEvent(new PE('pointerup', { pointerId: 7, clientX: 30, clientY: 30, bubbles: true }))
    expect(fired).toEqual([]) // chrome owns its tap outright
  })

  it('control case: the same tap on the bare zone DOES classify as an inspect tap', () => {
    const touch = createTouch(root)
    const fired: string[] = []
    touch.setInspectHandler((mode) => fired.push(mode))
    const zone = zoneOf('right')
    zone.setPointerCapture = () => {}
    zone.dispatchEvent(new PE('pointerdown', { pointerId: 8, clientX: 30, clientY: 30, bubbles: true }))
    zone.dispatchEvent(new PE('pointerup', { pointerId: 8, clientX: 30, clientY: 30, bubbles: true }))
    expect(fired).toEqual(['tap'])
  })

  it('a press that starts on a zone but is RELEASED over chrome never inspects (sub-slop drift onto the gear)', () => {
    const touch = createTouch(root)
    const fired: string[] = []
    touch.setInspectHandler((mode) => fired.push(mode))
    const zone = zoneOf('right')
    zone.setPointerCapture = () => {}
    const gearish = document.createElement('button')
    gearish.dataset.uiChrome = ''
    zone.appendChild(gearish)
    zone.dispatchEvent(new PE('pointerdown', { pointerId: 9, clientX: 40, clientY: 40, bubbles: true }))
    gearish.dispatchEvent(new PE('pointerup', { pointerId: 9, clientX: 44, clientY: 42, bubbles: true }))
    expect(fired).toEqual([])
  })
})

// Odile stands behind a barrel and waits, a thumb on the glass. The barrel's papers fly
// up over the hounds, and stay for twenty seconds of the worst fight she has had.
describe('a thumb that rests, and then goes on', () => {
  const PE = (window as unknown as { PointerEvent: typeof PointerEvent }).PointerEvent
  const said: string[] = []
  let zone: HTMLElement
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    said.length = 0
    const root = mount()
    createTouch(root).setInspectHandler((mode, x, y) => said.push(`${mode} ${x},${y}`))
    zone = root.querySelector<HTMLElement>('[data-stick-zone="left"]')!
    zone.setPointerCapture = () => {}
  })
  afterEach(() => void vi.useRealTimers())
  const finger = (type: string, x: number, pointerId = 7): void =>
    void zone.dispatchEvent(new PE(type, { pointerId, clientX: x, clientY: 200, bubbles: true }))

  it('asks, and takes it back the moment it walks', () => {
    finger('pointerdown', 100)
    vi.advanceTimersByTime(1000)
    expect(said).toEqual(['longpress 100,200'])
    finger('pointermove', 105)
    expect(said).toHaveLength(1)
    for (const x of [130, 150, 130]) finger('pointermove', x)
    finger('pointerup', 130)
    expect(said).toEqual(['longpress 100,200', 'walked 130,200'])
  })

  it('a thumb lifted again has asked and means it', () => {
    finger('pointerdown', 100)
    vi.advanceTimersByTime(1000)
    finger('pointerup', 103)
    expect(said).toEqual(['longpress 100,200'])
  })

  it('a thumb that walks at once says nothing at all', () => {
    finger('pointerdown', 100)
    finger('pointermove', 140)
    vi.advanceTimersByTime(1000)
    finger('pointerup', 140)
    expect(said).toEqual([])
  })
})

// Bram has taken his card and goes on with his thumbs. Odile, on the controller, still
// reads hers: they stand at the foot of the picture, right where his grenades were.
describe('the items at the foot, and a friend’s cards over them', () => {
  let root: HTMLElement
  let touch: ReturnType<typeof createTouch>
  const self = makeEntity('player', 'player', 0, 0)
  self.loadout = { inventory: [{ itemId: 'rivetDriver', qty: 1 }, { itemId: 'grenade', qty: 3 }], activeSlot: 1 } as typeof self.loadout
  const see = () => touch.update({ entities: [], self } as unknown as RenderView)
  const pills = () => root.querySelector<HTMLElement>('[data-role=touch-items]')!
  const down = () => pills().style.display !== 'none'
  /** The HUD at the top lists them unless it is told that a thumb has them. */
  const up = () => root.style.getPropertyValue('--sf-hud-items') !== 'none'
  const deal = (): HTMLElement => {
    const strip = document.createElement('div')
    markHudBox(strip, CARDS)
    root.appendChild(strip)
    return strip
  }
  beforeEach(() => {
    root = mount()
    touch = createTouch(root)
    see()
  })

  it('they are listed in one place, never in two and never in none', () => {
    expect(pills().textContent).toContain('3')
    expect([down(), up()]).toEqual([true, false])
    const strip = deal()
    see()
    expect([down(), up()], 'cards at the foot: at the top').toEqual([false, true])
    strip.remove()
    see()
    expect([down(), up()], 'cards gone: under the thumb again').toEqual([true, false])
  })

  it('the controls go and come while the cards are there', () => {
    const strip = deal()
    see()
    touch.setVisible(false)
    see()
    expect(up()).toBe(true)
    touch.setVisible(true)
    expect([down(), up()], 'on that very frame').toEqual([false, true])
    see()
    expect([down(), up()]).toEqual([false, true])
    touch.setVisible(false)
    strip.remove()
    see()
    expect(up(), 'no thumbs, no cards: still at the top').toBe(true)
    touch.setVisible(true)
    see()
    expect([down(), up()]).toEqual([true, false])
  })

  it('cards over everything are somebody else’s business: they hide it all by themselves', () => {
    const full = document.createElement('div')
    full.className = 'draft-screen'
    root.appendChild(full)
    see()
    expect([down(), up()]).toEqual([true, false])
  })
})
