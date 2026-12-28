// @vitest-environment happy-dom
// Gale was still shouting at the brute when it stopped being Gale's problem. The thumb
// had not heard yet.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import { createWorld } from '../game/world'
import { pickMode } from './menu'
import { createPauseOverlay } from './pauseOverlay'
import { createDoorman, createHands, REST_MS } from './restedHands'
import { createScreens } from './screens'

let ms = 0
let frames: Map<number, () => void>
let handles = 0
let buttons: Set<number>
let axes: number[]
let mount: HTMLElement

/** One picture drawn, `by` milliseconds later. */
const frame = (by = 16): void => {
  ms += by
  const due = [...frames.values()]
  frames.clear()
  for (const f of due) f()
}
const wait = (total: number): void => {
  for (let t = 0; t < total; t += 20) frame(20)
}

beforeEach(() => {
  ms = 5000
  frames = new Map()
  buttons = new Set()
  axes = [0, 0, 0, 0]
  mount = document.createElement('div')
  document.body.appendChild(mount)
  vi.spyOn(performance, 'now').mockImplementation(() => ms)
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => (frames.set(++handles, cb), handles))
  vi.stubGlobal('cancelAnimationFrame', (h: number) => void frames.delete(h))
  vi.stubGlobal('navigator', {
    getGamepads: () => [{ index: 0, connected: true, mapping: 'standard', axes, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: buttons.has(i), value: buttons.has(i) ? 1 : 0 })) }],
  })
})
afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const A = 0
const ROLL = 1
const RIGHT = 15
const tap = (button: number, hold = 80): void => {
  buttons.add(button)
  wait(hold)
  buttons.delete(button)
  frame()
}
/** What a browser does with a key: a press on the button that has the focus is a click,
 * unless somebody has said no to it. */
const key = (code: string, hold = 60): void => {
  const target = document.activeElement ?? document.body
  const ev = (type: string): boolean => target.dispatchEvent(new KeyboardEvent(type, { code, key: code === 'Space' ? ' ' : code, bubbles: true, cancelable: true }))
  const down = ev('keydown')
  wait(hold)
  const up = ev('keyup')
  if (down && up && target instanceof HTMLButtonElement && !target.disabled && ['Space', 'Enter', 'NumpadEnter'].includes(code)) target.click()
}
/** A finger or a mouse on `el`, as the browser reports it. */
const at = (name: string, el: Element, x: number, y: number, detail = 0): void => {
  const e = new MouseEvent(name, { bubbles: true, cancelable: true, detail, clientX: x, clientY: y })
  Object.defineProperty(e, 'pointerId', { value: 7 })
  el.dispatchEvent(e)
}
const pointer = (el: Element, x = 500, y = 300): void => {
  at('pointerdown', el, x, y)
  frame()
  at('pointerup', el, x, y)
  at('click', el, x, y, 1)
}

const shown = (el: HTMLElement): boolean => {
  for (let p: HTMLElement | null = el; p && p !== document.body; p = p.parentElement) if (p.style.display === 'none' || p.style.visibility === 'hidden') return false
  return true
}
/** happy-dom lays nothing out: say what is shown by hand. */
const layOut = (): void => {
  for (const b of document.querySelectorAll('button')) Object.defineProperty(b, 'offsetParent', { get: () => (shown(b) ? mount : null), configurable: true })
}

describe('one pair of hands', () => {
  it('listens from the first when nothing has come up', () => expect(createHands().press(0)).toBe(true))

  it('a press counts after a breath of quiet, and not a moment before', () => {
    const h = createHands()
    h.opened(1000)
    expect(h.press(1000 + REST_MS - 1)).toBe(false)
    expect(h.press(1000 + REST_MS + REST_MS - 2)).toBe(false)
    expect(h.press(1000 + 3 * REST_MS)).toBe(true)
    expect(h.press(1001 + 3 * REST_MS), 'and from then on').toBe(true)
  })

  it('never hears whoever does not stop, not after ten seconds either', () => {
    const h = createHands()
    h.opened(0)
    for (let t = 250; t <= 10_000; t += 250) expect(h.press(t)).toBe(false)
  })

  it('a button let go is as fresh as one pressed', () => {
    const h = createHands()
    h.opened(0)
    h.stir(REST_MS - 100)
    expect(h.press(2 * REST_MS - 200)).toBe(false)
  })

  it('each time something comes up it starts over', () => {
    const h = createHands()
    h.opened(0)
    expect(h.press(REST_MS)).toBe(true)
    h.opened(REST_MS)
    expect(h.press(REST_MS + 1)).toBe(false)
  })
})

describe('the doorman', () => {
  const door = (look?: () => HTMLElement[]): { b: HTMLButtonElement; clicks: () => number; d: ReturnType<typeof createDoorman> } => {
    const b = document.createElement('button')
    mount.append(b)
    let n = 0
    b.addEventListener('click', () => n++)
    const d = createDoorman(() => ms, look)
    return { b, clicks: () => n, d }
  }

  it('a finger or a mouse that comes from elsewhere is let through at once', () => {
    const { b, clicks, d } = door()
    pointer(mount, 100, 300)
    d.watch([b])
    pointer(b)
    pointer(b)
    expect(clicks()).toBe(2)
    d.stop()
  })

  it('one that goes on tapping where it was shooting is still shooting, for as long as it does', () => {
    const { b, clicks, d } = door()
    pointer(mount, 480, 310)
    d.watch([b])
    for (let i = 0; i < 40; i++) {
      ms += 200
      pointer(b, 500 + (i % 3) * 20, 300)
    }
    expect(clicks()).toBe(0)
    ms += REST_MS
    pointer(b)
    expect(clicks()).toBe(1)
    d.stop()
  })

  it('a thumb the button came up under has not pressed it, however long it lay there', () => {
    const { b, clicks, d } = door()
    at('pointerdown', mount, 500, 300)
    d.watch([b])
    ms += 5000
    at('pointerup', mount, 500, 300)
    at('click', b, 500, 300, 1)
    expect(clicks()).toBe(0)
    ms += 200
    pointer(b)
    expect(clicks(), 'and when it comes down again, it has only been lifted').toBe(0)
    ms += REST_MS
    pointer(b)
    expect(clicks()).toBe(1)
    d.stop()
  })

  it('nor one it changed places under', () => {
    const { b, clicks, d } = door()
    const other = document.createElement('button')
    mount.append(other)
    d.watch([other])
    at('pointerdown', other, 500, 300)
    d.watch([b])
    at('pointerup', b, 500, 300)
    at('click', b, 500, 300, 1)
    expect(clicks()).toBe(0)
    d.stop()
  })

  it('nor one that went away and came back under it', () => {
    const { b, clicks, d } = door()
    d.watch([b])
    at('pointerdown', b, 500, 300)
    d.watch([])
    d.watch([b])
    at('pointerup', b, 500, 300)
    at('click', b, 500, 300, 1)
    expect(clicks()).toBe(0)
    d.stop()
  })

  it('two thumbs: the one that walks does not speak for the one that chooses', () => {
    const { b, clicks, d } = door()
    d.watch([b])
    at('pointerdown', b, 500, 300)
    at('pointerdown', mount, 90, 290)
    at('pointerup', b, 500, 300)
    at('click', b, 500, 300, 1)
    expect(clicks()).toBe(1)
    d.stop()
  })

  it('the hands are asked one by one: restless thumbs do not silence the keys', () => {
    const { b, clicks, d } = door()
    d.watch([b])
    b.focus()
    for (let i = 0; i < 4; i++) {
      ms += 200
      pointer(mount)
    }
    key('Enter')
    expect(clicks()).toBe(1)
    d.stop()
  })

  describe('the card came up behind their back, a moment ago', () => {
    const late = (): ReturnType<typeof door> & { arrive: () => void } => {
      let there = false
      const { b, clicks, d } = door(() => (there ? [b] : []))
      d.watch([])
      return { b, clicks, d, arrive: () => void (there = true) }
    }

    it('and the thumb that was shooting lifts before they look round again', () => {
      const { b, clicks, d, arrive } = late()
      at('pointerdown', mount, 500, 300)
      arrive()
      at('pointerup', b, 500, 300)
      at('click', b, 500, 300, 1)
      expect(clicks()).toBe(0)
      d.watch([b])
      pointer(b)
      expect(clicks(), 'still at it').toBe(0)
      ms += REST_MS
      pointer(b)
      expect(clicks(), 'and now they mean it').toBe(1)
      d.stop()
    })

    it('nor has a whole tap in that moment been read', () => {
      const { b, clicks, d, arrive } = late()
      arrive()
      at('pointerdown', b, 500, 300)
      at('pointerup', b, 500, 300)
      at('click', b, 500, 300, 1)
      expect(clicks()).toBe(0)
      d.stop()
    })

    it('the keys rest from when it was seen, and the next look does not begin again', () => {
      const { b, d, arrive } = late()
      arrive()
      at('click', mount, 20, 20, 1)
      const seen = performance.now()
      ms += REST_MS
      d.watch([b])
      b.focus()
      const e = new KeyboardEvent('keydown', { code: 'Space', bubbles: true, cancelable: true })
      Object.defineProperty(e, 'timeStamp', { value: seen + REST_MS })
      expect(b.dispatchEvent(e)).toBe(true)
      d.stop()
    })

    it('what they click beside it is none of our business, nor what the game clicks itself', () => {
      const { b, clicks, d, arrive } = late()
      arrive()
      const other = document.createElement('button')
      const heard = vi.fn()
      other.addEventListener('click', heard)
      mount.append(other)
      pointer(other, 40, 40)
      expect(heard).toHaveBeenCalledOnce()
      b.click()
      expect(clicks()).toBe(1)
      d.stop()
    })
  })

  it('leaves every key to the game, and every other button alone', () => {
    const { b, d } = door()
    d.watch([b])
    const heard: string[] = []
    const note = (e: Event): void => void heard.push(`${(e as KeyboardEvent).code}${e.defaultPrevented ? ' refused' : ''}`)
    window.addEventListener('keydown', note)
    const other = document.createElement('button')
    mount.append(other)
    other.focus()
    key('Space')
    b.focus()
    key('KeyF')
    key('Tab')
    key('Space')
    window.removeEventListener('keydown', note)
    expect(heard).toEqual(['Space', 'KeyF', 'Tab', 'Space refused'])
    d.stop()
  })

  it('a cheap pad that rests with a trigger down is a pad at rest', () => {
    const { b, d } = door()
    const held = [false, false, true]
    const finger = (i: number): boolean => i < 2
    d.watch([b])
    d.pad(held, finger)
    for (let i = 0; i < 10; i++) {
      ms += REST_MS / 10
      d.watch([b])
      d.pad(held, finger)
    }
    expect(d.pad([true, false, true], finger)).toBe(true)
    d.stop()
  })

  it('a second when the game itself stood still is no rest: nobody saw the thumbs', () => {
    const { b, d } = door()
    d.watch([b])
    d.pad([false], () => true)
    ms += 3000
    d.watch([b])
    expect(d.pad([true], () => true)).toBe(false)
    d.stop()
  })

  it('and a key that waited behind that second is judged by when it was pressed', () => {
    const { b, clicks, d } = door()
    d.watch([b])
    b.focus()
    // Pressed at 0.1, 0.2 ... 0.9 s, all heard at 1 s.
    const t0 = ms
    ms += 1000
    let through = 0
    for (let i = 1; i < 10; i++) {
      for (const type of ['keydown', 'keyup']) {
        const e = new KeyboardEvent(type, { code: 'Space', bubbles: true, cancelable: true })
        Object.defineProperty(e, 'timeStamp', { value: t0 + i * 100 })
        if (b.dispatchEvent(e)) through++
      }
    }
    expect([through, clicks()]).toEqual([0, 0])
    d.stop()
  })

  it('after its menu is gone it says nothing any more', () => {
    const { b, clicks, d } = door()
    d.watch([b])
    d.stop()
    b.focus()
    key('Space')
    expect(clicks()).toBe(1)
  })
})

const { level } = createWorld(7, 1)
const gale = (over: { dead?: boolean; downed?: boolean }): Entity => {
  const e = makeEntity('player', 'player', 10, 20)
  e.id = 101
  e.health = { hp: 0, max: 100, iframes: 0 }
  if (over.dead) e.dead = true
  e.playerCtl = { playerId: 1, cash: 0, abilityCooldown: 0, ...(over.downed ? { downed: { bleedTicks: 900, reviveProgress: 0 } } : {}) } as unknown as Entity['playerCtl']
  return e
}
const view = (self: Entity, over: Partial<RenderView> = {}): RenderView =>
  ({ entities: [self], events: [], tick: 1, runEpoch: 1, level, floor: 2, missionText: '', missionComplete: false, gameOver: false, alarm: 0, self, ...over }) as RenderView

/** `alone`: they can run it back. Otherwise a friend, whose one live button is the way out. */
const fall = (alone: boolean, self: Entity, over: Partial<RenderView> = {}, meanwhile = (): void => {}): string[] => {
  const did: string[] = []
  const say = (what: string) => () => void did.push(what)
  const s = createScreens(mount, alone ? say('restart') : undefined, undefined, alone ? say('new seed') : undefined, undefined, say('main menu'), undefined, say('next'))
  meanwhile()
  s.update(view(self, over))
  layOut()
  return did
}
const ringed = (): string[] => [...document.querySelectorAll('button')].filter((b) => shown(b) && b.style.boxShadow).map((b) => b.textContent ?? '')
const HAMMERS: [string, () => void][] = [
  ['Space', () => key('Space')],
  ['Enter', () => key('Enter')],
  ['roll on a controller', () => tap(ROLL)],
  ['every face button in turn', () => [0, 1, 2, 3, 9].forEach((b) => tap(b, 40))],
]
const FALLS: [string, () => Entity][] = [
  ['down, with a friend on the way', () => gale({ downed: true })],
  ['dead for good', () => gale({ dead: true, downed: true })],
]

describe('whoever goes on hammering after the fall', () => {
  for (const [how, hit] of HAMMERS) {
    for (const [what, self] of FALLS) {
      for (const alone of [true, false]) {
        it(`${how}, ${what}, ${alone ? 'alone' : 'in a friend\'s game'}: ten seconds, and nobody has gone anywhere`, () => {
          const did = fall(alone, self())
          for (const end = ms + 10_000; ms < end; wait(120)) hit()
          expect(did).toEqual([])
          expect([...document.querySelectorAll('[data-armed]')]).toEqual([])
        })
      }
    }
  }

  it('and a button held down since the fight is not a rest', () => {
    const did = fall(true, gale({ downed: true }), { gameOver: true })
    buttons.add(ROLL)
    wait(3000)
    buttons.delete(ROLL)
    frame()
    tap(A)
    expect(did).toEqual([])
    wait(REST_MS)
    tap(A)
    expect(did).toEqual(['restart'])
  })

  it('nor is a stick still running away from it', () => {
    const did = fall(true, gale({ downed: true }))
    axes = [-1, 0, 0, 0]
    wait(3000)
    tap(A)
    expect(did).toEqual([])
  })
})

describe('whoever has stopped, and read it', () => {
  it('alone, and about to get up: no press of any kind starts over by itself, however rested', () => {
    for (const press of [() => key('Space'), () => key('Enter'), () => tap(A)]) {
      mount.replaceChildren()
      frames.clear()
      const did = fall(true, gale({ downed: true }))
      wait(REST_MS + 40)
      expect(ringed()).toEqual([])
      for (let i = 0; i < 4; i++) press()
      expect(did).toEqual([])
      tap(RIGHT) // the way to the buttons is one push away
      expect(ringed()).toEqual(['Run it back'])
    }
  })

  it('alone, and the run is over: one press runs it back, by key or by controller', () => {
    for (const press of [() => key('Space'), () => key('Enter'), () => tap(A)]) {
      mount.replaceChildren()
      frames.clear()
      const did = fall(true, gale({ downed: true }), { gameOver: true })
      for (let i = 0; i < 5; i++) key('Space')
      wait(REST_MS + 40)
      press()
      expect(did).toEqual(['restart'])
    }
  })

  it('in a friend\'s game the ring does not start on the way out, but goes there when it is sent', () => {
    const did = fall(false, gale({ downed: true }))
    wait(REST_MS + 40)
    expect(ringed()).toEqual([])
    tap(A)
    tap(A)
    expect(did, 'no ring, nothing to press').toEqual([])
    tap(RIGHT)
    expect(ringed()).toEqual(['Main menu'])
    tap(A)
    tap(A)
    expect(did).toEqual(['main menu'])
  })

  it('a push of the stick meant for the fight does not bring it out either', () => {
    fall(false, gale({ downed: true }))
    for (let i = 0; i < 10; i++) tap(RIGHT)
    expect(ringed()).toEqual([])
  })

  it('a finger needs no rest at all', () => {
    const did = fall(false, gale({ downed: true }))
    frame()
    const out = document.querySelector<HTMLButtonElement>('[data-role=gameover-main-menu]')!
    pointer(out)
    pointer(out)
    expect(did).toEqual(['main menu'])
  })

  it('but the thumb that shoots lies right where "Main menu" comes up, and goes nowhere', () => {
    const did = fall(false, gale({ downed: true }), {}, () => pointer(mount, 540, 291))
    frame()
    const out = document.querySelector<HTMLButtonElement>('[data-role=gameover-main-menu]')!
    for (let i = 0; i < 40; i++) {
      wait(200)
      pointer(out, 535, 300)
    }
    expect(did).toEqual([])
    expect(out.dataset.armed).toBeUndefined()
  })

  it('not even the tap that lifts in the frame the card is drawn in', () => {
    const did = fall(false, gale({ downed: true }), {}, () => (layOut(), frame(), at('pointerdown', mount, 540, 291)))
    const out = document.querySelector<HTMLButtonElement>('[data-role=gameover-main-menu]')!
    at('pointerup', out, 540, 291)
    at('click', out, 540, 291, 1)
    expect(out.dataset.armed).toBeUndefined()
    frame()
    pointer(out, 540, 291)
    expect(out.dataset.armed, 'nor the next').toBeUndefined()
    wait(REST_MS)
    pointer(out, 540, 291)
    expect(out.dataset.armed).toBe('')
    pointer(out, 540, 291)
    expect(did).toEqual(['main menu'])
  })

  it('who was picked up and falls again starts over', () => {
    const did: string[] = []
    const s = createScreens(mount, () => void did.push('restart'), undefined, () => {}, undefined, () => {}, undefined, () => {})
    s.update(view(gale({ downed: true })))
    layOut()
    wait(REST_MS + 40)
    const up = gale({})
    up.health!.hp = 40
    for (const [, hit] of HAMMERS) {
      s.update(view(up))
      wait(REST_MS)
      s.update(view(gale({ downed: true })))
      for (let i = 0; i < 20; i++) hit()
      expect(did).toEqual([])
    }
  })
})

describe('the other doors that open by themselves', () => {
  it('the host has left: a hammered button does not leave the last screen unread', () => {
    let over = false
    let quits = 0
    const o = createPauseOverlay(mount, { onResume: () => {}, onMainMenu: () => void quits++, sessionOver: () => over, canResume: () => !over })
    o.update(false, view(gale({ downed: true })))
    layOut()
    for (let i = 0; i < 3; i++) tap(A)
    over = true
    o.update(true, view(gale({ downed: true })))
    frame()
    for (let i = 0; i < 40; i++) (i % 2 ? () => tap(A) : () => key('Space'))()
    expect(quits).toBe(0)
    expect(document.querySelector('[data-armed]')).toBeNull()
    wait(REST_MS + 40)
    tap(A)
    expect(quits, 'and then one is enough: there is no run left to lose').toBe(1)
  })

  it('nor does a thumb that lifts as that screen is drawn', () => {
    let over = false
    const o = createPauseOverlay(mount, { onResume: () => {}, onMainMenu: () => {}, sessionOver: () => over, canResume: () => !over })
    o.update(false, view(gale({})))
    layOut()
    frame()
    at('pointerdown', mount, 540, 291)
    over = true
    o.update(true, view(gale({})))
    const out = document.querySelector<HTMLButtonElement>('[data-role=pause-main-menu]')!
    at('pointerup', out, 540, 291)
    at('click', out, 540, 291, 1)
    expect(document.querySelector('[data-armed]')).toBeNull()
  })

  it('but a menu they opened themselves hears the first tap', () => {
    const o = createPauseOverlay(mount, { onResume: () => {}, onMainMenu: () => {}, sessionOver: () => false, canResume: () => true })
    o.update(false, view(gale({})))
    layOut()
    frame()
    o.update(true, view(gale({})))
    const out = document.querySelector<HTMLButtonElement>('[data-role=pause-main-menu]')!
    at('pointerdown', out, 540, 291)
    at('pointerup', out, 540, 291)
    at('click', out, 540, 291, 1)
    expect(out.dataset.armed).toBe('')
  })

  it('nor at the front door does one that was still on its way out', () => {
    const picked: string[] = []
    at('pointerdown', mount, 540, 291)
    void pickMode(mount, (m) => void picked.push(m))
    layOut()
    const solo = [...document.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Solo run'))!
    at('pointerup', solo, 540, 291)
    at('click', solo, 540, 291, 1)
    expect(picked).toEqual([])
    frame()
    pointer(solo, 540, 291)
    expect(picked, 'a tap of its own').toEqual(['solo'])
  })

  it('back at the front door: that starts no other run, until the hands have rested', () => {
    const picked: string[] = []
    void pickMode(mount, (m) => void picked.push(m))
    layOut()
    frame()
    for (let i = 0; i < 40; i++) (i % 2 ? () => tap(ROLL) : () => key('Space'))()
    expect(picked).toEqual([])
    wait(REST_MS + 40)
    key('Enter')
    expect(picked).toEqual(['solo'])
  })
})
