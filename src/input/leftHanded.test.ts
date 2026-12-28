// @vitest-environment happy-dom
//
// Ines does everything with the other hand. For three decks the gun did not.
//
// A tick in the settings, and the thumbs change places: the right one walks, the
// left one shoots and has the four buttons. Nothing else moves, and nobody else in
// the game can tell.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clampSettings, loadSettings } from '../app/settings'
import type { RenderView } from '../app/session'
import { HostSession } from '../app/hostSession'
import { emptyInput } from '../game/types'
import { createSettingsPanel } from '../render/settingsPanel'
import { restingPlace, RING } from '../ui/firstSteps'
import { createHud } from '../ui/hud'
import { BUTTONS_LEFT, hudBoxes } from '../ui/hudRoom'
import { meets, type Box } from '../ui/locatorModel'
import type { ZoomSink } from '../render/zoomModel'
import { createTouch, type TouchInput } from './touch'

type Side = 'left' | 'right'
let root: HTMLElement
const zone = (side: Side): HTMLElement => root.querySelector<HTMLElement>(`[data-stick-zone="${side}"]`)!
const finger = (side: Side, type: string, id: number, x: number, y = 200): void =>
  void zone(side).dispatchEvent(new PointerEvent(type, { pointerId: id, clientX: x, clientY: y, bubbles: true }))
const down = (side: Side, id: number): void => finger(side, 'pointerdown', id, side === 'left' ? 100 : 500)
/** All the way over, to the right. */
const push = (side: Side, id: number): void => finger(side, 'pointermove', id, side === 'left' ? 180 : 580)
const lift = (side: Side, id: number): void => finger(side, 'pointerup', id, 0)
/** What the thumbs ask of the sim this tick. */
const asks = (t: TouchInput) => {
  const { moveX, moveY, attack } = t.sample()
  return { walk: Math.hypot(moveX, moveY) > 0, shoot: attack }
}
const NOTHING = { walk: false, shoot: false }
const buttons = (): HTMLElement[] => [...root.querySelectorAll<HTMLElement>('[data-hud-box="touch-actions"]')]
const button = (label: string): HTMLElement => buttons().find((b) => b.textContent === label)!

beforeEach(() => {
  document.body.innerHTML = ''
  root = document.createElement('div')
  document.body.appendChild(root)
})

describe('the thumbs change places', () => {
  it('as it always was, until somebody says otherwise', () => {
    const t = createTouch(root)
    down('left', 1)
    push('left', 1)
    expect(asks(t)).toEqual({ walk: true, shoot: false })
    expect(t.held()).toEqual({ walk: true, shoot: false })
    lift('left', 1)
    down('right', 2)
    push('right', 2)
    expect(asks(t)).toEqual({ walk: false, shoot: true })
  })

  it('left-handed: the right thumb walks and the left one shoots, and each is known by its job', () => {
    const t = createTouch(root)
    t.setLeftHanded(true)
    down('right', 1)
    push('right', 1)
    expect(asks(t)).toEqual({ walk: true, shoot: false })
    expect(t.held()).toEqual({ walk: true, shoot: false })
    down('left', 2)
    push('left', 2)
    expect(asks(t)).toEqual({ walk: true, shoot: true })
    expect(t.held()).toEqual({ walk: true, shoot: true })
    lift('right', 1)
    expect(asks(t)).toEqual({ walk: false, shoot: true })
    lift('left', 2)
    expect([asks(t), t.held()]).toEqual([NOTHING, NOTHING])
  })

  it('aims where the left thumb points, not where the right one walks', () => {
    const t = createTouch(root)
    t.setLeftHanded(true)
    down('right', 1)
    push('right', 1) // walk east
    down('left', 2)
    finger('left', 'pointermove', 2, 100, 120) // aim north
    const c = t.sample()
    expect([Math.sign(c.moveX), Math.round(c.moveY), Math.round(c.aimX), Math.sign(c.aimY)]).toEqual([1, 0, 0, -1])
  })

  it('ticked with both thumbs down: both come to rest, and neither finds itself in the other job', () => {
    for (const [from, to] of [[false, true], [true, false]]) {
      const t = createTouch(root)
      t.setLeftHanded(from)
      down('left', 1)
      push('left', 1)
      down('right', 2)
      push('right', 2)
      expect(asks(t)).toEqual({ walk: true, shoot: true })
      t.setLeftHanded(to)
      expect([asks(t), t.held()]).toEqual([NOTHING, NOTHING])
      // Still on the glass and still pushing: they were let go, and stay let go.
      push('left', 1)
      finger('right', 'pointermove', 2, 420)
      expect([asks(t), t.held()]).toEqual([NOTHING, NOTHING])
      lift('left', 1)
      lift('right', 2)
      expect(asks(t)).toEqual(NOTHING)
      // Put down again, each has its new work.
      down('left', 3)
      push('left', 3)
      expect(asks(t)).toEqual(to ? { walk: false, shoot: true } : { walk: true, shoot: false })
      root.replaceChildren()
    }
  })

  it('ticked with one thumb down: it is that job which stops, not the other', () => {
    for (const [side, dx] of [['left', 80], ['right', 80], ['left', -40], ['right', -40]] as const)
      for (const from of [false, true]) {
        const t = createTouch(root)
        t.setLeftHanded(from)
        down(side, 1)
        finger(side, 'pointermove', 1, (side === 'left' ? 100 : 500) + dx)
        t.setLeftHanded(!from)
        for (let tick = 0; tick < 5; tick++) expect(asks(t), `${side}, from ${from}`).toEqual(NOTHING)
        const c = t.sample()
        expect([c.moveX, c.moveY]).toEqual([0, 0])
        root.replaceChildren()
      }
  })

  it('no ring is left standing where a thumb was', () => {
    const t = createTouch(root)
    down('left', 1)
    down('right', 2)
    const art = [...root.querySelectorAll<HTMLElement>('div')].filter((d) => d.style.borderRadius === '50%' && !d.dataset.hudBox)
    expect(art.map((d) => d.style.display)).toEqual(['block', 'block', 'block', 'block'])
    t.setLeftHanded(true)
    expect(art.map((d) => d.style.display)).toEqual(['none', 'none', 'none', 'none'])
  })

  it('told the same thing every frame, it lets nobody go', () => {
    for (const on of [false, true]) {
      const t = createTouch(root)
      t.setLeftHanded(on)
      down('left', 1)
      push('left', 1)
      for (let i = 0; i < 60; i++) t.setLeftHanded(on)
      expect(t.held()).toEqual({ walk: !on, shoot: on })
      root.replaceChildren()
    }
  })

  it('a button pressed just before the change still counts, once', () => {
    const t = createTouch(root)
    button('ROLL').dispatchEvent(new PointerEvent('pointerdown', { pointerId: 9, bubbles: true }))
    t.setLeftHanded(true)
    expect([t.sample().roll, t.sample().roll]).toEqual([true, false])
  })

  it('changed while a controller has them put away: they come back the new way round', () => {
    const t = createTouch(root)
    t.setVisible(false)
    t.setLeftHanded(true)
    t.setVisible(true)
    down('right', 1)
    push('right', 1)
    expect(asks(t)).toEqual({ walk: true, shoot: false })
    expect(button('USE').style.left).toBe('20px')
  })

  it('two fingers of one hand still zoom, on either side', () => {
    const zoom = { get: () => 1, set: vi.fn(), reset: vi.fn() } satisfies ZoomSink
    const t = createTouch(root, zoom)
    t.setLeftHanded(true)
    for (const side of ['left', 'right'] as const) {
      const x = side === 'left' ? 60 : 460
      zoom.set.mockClear()
      finger(side, 'pointerdown', 1, x)
      finger(side, 'pointerdown', 2, x + 60)
      finger(side, 'pointermove', 2, x + 140)
      expect(zoom.set, side).toHaveBeenCalled()
      expect(asks(t), side).toEqual(NOTHING)
      finger(side, 'pointerup', 1, x)
      finger(side, 'pointerup', 2, x + 140)
    }
  })
})

describe('the four buttons', () => {
  const spot = (b: HTMLElement) => [b.textContent, b.style.left, b.style.right, b.style.bottom]

  it('stand under the thumb that shoots, a mirror image: what was nearest the edge still is', () => {
    const t = createTouch(root)
    const usual = [['USE', '', '20px', '92px'], ['ROLL', '', '84px', '92px'], ['THROW', '', '20px', '156px'], ['SPC', '', '84px', '156px']]
    expect(buttons().map(spot)).toEqual(usual)
    t.setLeftHanded(true)
    expect(buttons().map(spot)).toEqual(usual.map(([word, , x, y]) => [word, x, '', y]))
    t.setLeftHanded(false)
    expect(buttons().map(spot)).toEqual(usual)
  })

  it('keep clear of the notch and the bar at the foot, on whichever side: the frame they stand in does', () => {
    const t = createTouch(root)
    t.setLeftHanded(true)
    for (const b of buttons()) expect(b.parentElement!.dataset.role).toBe('touch-safe-area')
  })

  it('do what they say', () => {
    const t = createTouch(root)
    t.setLeftHanded(true)
    const press = (word: string) => {
      button(word).dispatchEvent(new PointerEvent('pointerdown', { pointerId: 9, bubbles: true }))
      const { interact, roll, throwItem, special } = t.sample()
      return [interact, roll, throwItem, special]
    }
    expect(['USE', 'ROLL', 'THROW', 'SPC'].map(press)).toEqual([
      [true, false, false, false],
      [false, true, false, false],
      [false, false, true, false],
      [false, false, false, true],
    ])
  })
})

describe('the cards on the gun', () => {
  // Below the health bar a long run's cards would lie on the four buttons.
  const session = new HostSession(7, { sample: emptyInput })
  const view = (over: Partial<RenderView> = {}): RenderView => ({ ...session.renderView(), ...over })
  const swapped: number[][] = []
  const strip = (): HTMLElement => root.querySelector<HTMLElement>('[data-role="mod-sequence"]')!
  const across = (): HTMLElement => root.querySelector<HTMLElement>('[data-role="cards-across"]')!
  const kit = (): HTMLElement => root.querySelector<HTMLElement>('#kit')!
  const cards = (): string[] => [...strip().querySelectorAll('button')].map((b) => b.title.split(' (')[0])
  beforeEach(() => {
    swapped.length = 0
    const gun = session.world.entities.find((e) => e.playerCtl)!.loadout!.inventory[0]
    gun.mods = ['rapid', 'heavy', 'bounce'].map((id) => ({ id, stacks: 1 }))
  })
  const hudOf = () => {
    const hud = createHud(root, (a, b) => swapped.push([a, b]))
    return { update: (v: RenderView, left = false): void => (root.toggleAttribute(BUTTONS_LEFT, left), hud.update(v)) }
  }

  it('are under the health bar while the buttons are on the other side, before the place where items are listed', () => {
    const hud = hudOf()
    hud.update(view())
    expect(strip().parentElement).toBe(kit())
    expect(strip().nextElementSibling!.id).toBe('hotbar')
    expect(across().childElementCount).toBe(0)
  })

  it('change sides with them, there and back, in the same order', () => {
    const hud = hudOf()
    hud.update(view())
    const order = cards()
    expect(order).toHaveLength(3)
    for (const left of [true, true, false, true, false]) {
      hud.update(view(), left)
      expect(strip().parentElement).toBe(left ? across() : kit())
      expect(root.querySelectorAll('[data-role="mod-sequence"]')).toHaveLength(1)
      expect(cards()).toEqual(order)
    }
    expect(strip().nextElementSibling!.id).toBe('hotbar')
  })

  it('two taps still change their order there, also when they change sides between the two', () => {
    const hud = hudOf()
    hud.update(view(), true)
    const tap = (i: number): void => strip().querySelectorAll('button')[i].click()
    tap(0)
    tap(2)
    expect(swapped).toEqual([[0, 2]])
    tap(1)
    hud.update(view(), false)
    tap(0)
    expect(swapped).toEqual([[0, 2], [1, 0]])
  })

  it('are something the arrows and the news keep off, and go grey with the rest when the run is over', () => {
    hudOf().update(view(), true)
    expect(across().dataset.hudBox).toBeDefined()
    expect(across().dataset.hudVeiled).toBeDefined()
    vi.spyOn(across(), 'getBoundingClientRect').mockReturnValue(new DOMRect(500, 112, 174, 60))
    expect(hudBoxes(root)).toContainEqual({ left: 500, top: 112, right: 674, bottom: 172 })
    vi.restoreAllMocks()
  })

  it('are gone while their owner lies there and watches a friend, and back when they are up', () => {
    const hud = hudOf()
    const self = view().self!
    const watching = {} as RenderView['watching']
    const shown = (over: Partial<RenderView>): boolean => (hud.update(view(over), true), across().style.display !== 'none')
    expect(shown({})).toBe(true)
    expect(shown({ watching })).toBe(false)
    expect(shown({})).toBe(true)
    const downed = { ...self, health: { ...self.health!, hp: 0 }, playerCtl: { ...self.playerCtl!, downed: { bleedTicks: 690, reviveProgress: 0 } } }
    expect(shown({ self: downed, standIn: self })).toBe(false)
    expect(shown({})).toBe(true)
    expect(shown({ watching, gameOver: true })).toBe(true)
    expect(shown({ watching, self: undefined })).toBe(false)
  })

  it('stay at home while a controller has the buttons put away: the touch layer says where those are', () => {
    root.toggleAttribute(BUTTONS_LEFT, false)
    const t = createTouch(root)
    const hud = createHud(root)
    const away = (): boolean => (hud.update(view()), strip().parentElement === across())
    expect(away()).toBe(false)
    t.setLeftHanded(true)
    expect(away()).toBe(true)
    t.setVisible(false)
    expect(away()).toBe(false)
    t.setVisible(true)
    expect(away()).toBe(true)
    t.setVisible(false)
    t.setLeftHanded(false)
    t.setVisible(true)
    expect(away()).toBe(false)
  })
})

describe('the two rings that teach it', () => {
  const box = (left: number, top: number, right: number, bottom: number): Box => ({ left, top, right, bottom })

  it('are the usual ones seen in a mirror, on every phone, wherever the player stands', () => {
    for (const [w, h] of [[568, 320], [667, 375], [740, 360], [852, 393]]) {
      const safe = box(0, 0, w, h)
      const flip = (b: Box): Box => box(w - b.right, b.top, w - b.left, b.bottom)
      const four = box(w - 136, h - 208, w - 20, h - 92)
      let shown = 0
      for (let x = 0; x < w; x += 15)
        for (let y = 0; y < h; y += 15) {
          const me = box(x - 22, y - 54, x + 22, y + 10)
          for (const step of ['walk', 'shoot'] as const) {
            const usual = restingPlace(step, safe, [four, me])
            const other = restingPlace(step, safe, [flip(four), flip(me)], undefined, true)
            expect(other, `${step} at ${x},${y} on ${w}x${h}`).toEqual(usual && flip(usual))
            if (other) shown++
          }
        }
      expect(shown).toBeGreaterThan(100)
    }
  })

  it('a ring does not stay on the side the job has left', () => {
    const safe = box(0, 0, 740, 360)
    const was = restingPlace('walk', safe, [])!
    const now = restingPlace('walk', safe, [], was, true)!
    expect(was.right).toBeLessThan(370)
    expect(now.left).toBeGreaterThan(370)
    expect(meets(was, now)).toBe(false)
    expect(now.right - now.left).toBe(RING)
  })
})

describe('the tick in the settings', () => {
  const kept = new Map<string, string>()
  const KEY = 'sporefall.settings'
  beforeEach(() => {
    kept.clear()
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })
  const open = (fingers = 5) => {
    vi.spyOn(navigator, 'maxTouchPoints', 'get').mockReturnValue(fingers)
    const told: (boolean | undefined)[] = []
    const mount = document.createElement('div')
    document.body.appendChild(mount)
    const panel = createSettingsPanel(mount, false, (s) => told.push(s.leftHanded))
    return { panel, told, mount, box: mount.querySelector<HTMLInputElement>('#left') }
  }

  it('is off until ticked, is heard at once, and is still there tomorrow', () => {
    const { box, told, panel } = open()
    expect([box!.checked, panel.settings().leftHanded]).toEqual([false, undefined])
    box!.click()
    expect([told, panel.settings().leftHanded, loadSettings().leftHanded]).toEqual([[true], true, true])
    const tomorrow = open()
    expect(tomorrow.box!.checked).toBe(true)
    tomorrow.box!.click()
    expect([tomorrow.told, open().box!.checked]).toEqual([[false], false])
  })

  it('says which thumb does what, in the words of the rings', () => {
    expect(open().box!.closest('label')!.textContent!.replace(/\s+/g, ' ').trim()).toBe('Left-handedRight thumb walks, left one shoots')
  })

  it('no fingers, no row: a desk has nothing to swap', () => {
    expect(open(0).box).toBeNull()
    expect(() => open(0).panel.settings()).not.toThrow()
  })

  it('another setting changed leaves it alone, either way', () => {
    for (const on of [false, true]) {
      kept.clear()
      const { box, mount } = open()
      if (on) box!.click()
      const q = mount.querySelector<HTMLSelectElement>('#q')!
      q.value = 'low'
      q.dispatchEvent(new Event('change'))
      expect(loadSettings().leftHanded === true).toBe(on)
    }
  })

  it('only a plain yes counts: what somebody else wrote there does not swap a thumb', () => {
    for (const v of [undefined, null, 0, 1, 'true', 'left', {}, [], NaN]) expect(clampSettings({ leftHanded: v })).not.toHaveProperty('leftHanded')
    expect(clampSettings({ leftHanded: true }).leftHanded).toBe(true)
    kept.set(KEY, '{"leftHanded":')
    expect(loadSettings()).not.toHaveProperty('leftHanded')
  })
})
