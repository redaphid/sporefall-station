// @vitest-environment happy-dom
// Odile is in the thick of it, and her brother rings. She takes it: he never rings.
// Whatever had its arm raised must still have it raised when she has hung up, and the
// first thing her thumb does must not be to let it finish.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HostSession } from '../app/hostSession'
import { watchSight } from '../app/outOfSight'
import { serializeWorld } from '../game/serialize'
import { loadFixture } from '../game/testkit'
import { emptyInput } from '../game/types'
import { createGamepadCoop } from '../input/gamepadCoop'
import { createPauseOverlay } from './pauseOverlay'
import { REST_MS } from './restedHands'

const A = 0
const B = 1
const START = 9

let ms = 0
let frames: Map<number, () => void>
let handles = 0
let held: Set<number>
let listening: AbortController

beforeEach(() => {
  ms = 5000
  frames = new Map()
  held = new Set()
  listening = new AbortController()
  vi.spyOn(performance, 'now').mockImplementation(() => ms)
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => (frames.set(++handles, cb), handles))
  vi.stubGlobal('cancelAnimationFrame', (h: number) => void frames.delete(h))
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
    configurable: true,
    get(this: HTMLElement) {
      return this.closest('[style*="display: none"]') ? null : this.parentElement
    },
  })
})
afterEach(() => {
  listening.abort()
  document.body.replaceChildren()
  delete (HTMLElement.prototype as { offsetParent?: unknown }).offsetParent
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const pad = (): Gamepad =>
  ({
    index: 0,
    connected: true,
    mapping: 'standard',
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: held.has(i), touched: held.has(i), value: held.has(i) ? 1 : 0 })),
  }) as unknown as Gamepad

/** The run and its pause card, wired as main.ts wires them, on a page that can go away.
 * `padded`: played with a controller, which is on the table from the first. */
const run = ({ padded = false } = {}) => {
  vi.stubGlobal('navigator', { getGamepads: () => (padded ? [pad()] : []) })
  const session = new HostSession(1, { sample: () => emptyInput() }, createGamepadCoop(() => (padded ? [pad()] : [])))
  session.resume(loadFixture('mid-run'))
  let visibilityState: DocumentVisibilityState = 'visible'
  const page = Object.defineProperty(new EventTarget(), 'visibilityState', { get: () => visibilityState }) as unknown as Document
  const sight = watchSight(page, () => void (session.isPaused = true))
  const overlay = createPauseOverlay(document.body, { onResume: () => void (session.isPaused = false), onMainMenu: () => {}, back: () => sight.back })
  /** One picture, and the tick that goes with it. Nobody draws for a page out of sight. */
  const frame = (by = 33): void => {
    ms += by
    if (visibilityState === 'hidden') return
    session.tick()
    sight.frame(session.isPaused)
    overlay.update(session.isPaused, session.renderView())
    const due = [...frames.values()]
    frames.clear()
    for (const f of due) f()
  }
  const wait = (total: number): void => {
    for (let t = 0; t < total; t += 33) frame()
  }
  const go = (v: DocumentVisibilityState): void => {
    visibilityState = v
    page.dispatchEvent(new Event('visibilitychange'))
  }
  frame()
  if (padded) {
    held.add(A) // sits down with it
    frame()
    held.clear()
    frame()
  }
  const now = (): string => JSON.stringify(serializeWorld(session.world))
  return {
    session,
    frame,
    wait,
    now,
    leave: () => go('hidden'),
    come: () => go('visible'),
    card: () => document.querySelector<HTMLElement>('[data-role="pause-menu"]')!.style.display !== 'none',
    resume: [...document.querySelectorAll('button')].find((b) => b.textContent === 'Resume')!,
    press(button: number) {
      held.add(button)
      frame()
      held.delete(button)
      frame()
    },
    key(code: string) {
      const el = document.activeElement ?? document.body
      const down = new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true })
      Object.defineProperty(down, 'timeStamp', { value: ms })
      // What a browser does with a key on the button under the ring.
      if (el.dispatchEvent(down) && ['Space', 'Enter'].includes(code)) (el as HTMLElement).click()
      const up = new KeyboardEvent('keyup', { code, bubbles: true })
      Object.defineProperty(up, 'timeStamp', { value: ms })
      el.dispatchEvent(up)
      frame()
    },
  }
}

describe('the call', () => {
  it('Odile stands where it hurts: three seconds without her hands cost her blood', () => {
    const r = run()
    const { hp } = r.session.self.health!
    r.wait(3000)
    expect(r.session.self.health!.hp).toBeLessThan(hp - 20)
  })

  it('she hangs up, and not a hair of the world has moved, however long she talked or looks at it', () => {
    const r = run()
    r.wait(300)
    const then = r.now()
    r.leave()
    r.wait(60_000)
    r.come()
    r.wait(4000)
    expect(r.card()).toBe(true)
    expect(r.now()).toBe(then)
  })

  it('and goes on from there to the very same end as if nobody had rung', () => {
    const [rung, quiet] = [run(), run()]
    for (const r of [rung, quiet]) for (let i = 0; i < 9; i++) r.session.tick()
    rung.leave()
    rung.come()
    rung.wait(REST_MS)
    rung.resume.click()
    expect(rung.session.isPaused).toBe(false)
    for (const r of [rung, quiet]) while (r.session.world.tick < 200 + loadFixture('mid-run').tick) r.session.tick()
    expect(rung.now()).toBe(quiet.now())
  })
})

describe('her hands, when she comes back', () => {
  it.each(['Space', 'Enter'])('%s, still meant for the fight, does not let it go on; after a breath it does', (code) => {
    const r = run()
    r.leave()
    r.wait(5000)
    r.come()
    r.frame()
    r.frame()
    expect(document.activeElement).toBe(r.resume)
    for (let i = 0; i < 12; i++) r.key(code)
    expect(r.card()).toBe(true)
    r.wait(REST_MS + 40)
    r.key(code)
    expect(r.card()).toBe(false)
  })

  it.each([['A', A], ['B', B]])('nor does %s on a controller, hammered or held since before the call', (_, button) => {
    const r = run({ padded: true })
    held.add(button)
    r.frame()
    r.leave()
    r.wait(5000)
    r.come()
    r.wait(2000)
    expect(r.card()).toBe(true)
    held.clear()
    r.frame()
    for (let i = 0; i < 12; i++) r.press(button)
    expect(r.card()).toBe(true)
    r.wait(REST_MS + 40)
    r.press(button)
    expect(r.card()).toBe(false)
  })

  it('a finger that finds Resume has read it: no waiting', () => {
    const r = run()
    r.leave()
    r.come()
    r.frame()
    r.frame()
    const at = (type: string, el: HTMLElement): void => {
      const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 420, clientY: 200, detail: 1 })
      Object.defineProperties(e, { timeStamp: { value: ms }, pointerId: { value: 1 } })
      el.dispatchEvent(e)
    }
    for (const type of ['pointerdown', 'pointerup', 'click']) at(type, r.resume)
    r.frame()
    expect(r.card()).toBe(false)
  })

  it('the card she had opened herself is the same card, and just as slow to go when she comes back to it', () => {
    const r = run({ padded: true })
    r.press(START)
    r.wait(REST_MS * 2)
    r.leave()
    r.wait(5000)
    r.come()
    r.frame()
    expect(r.card()).toBe(true)
    r.press(A)
    expect(r.card()).toBe(true)
    r.wait(REST_MS + 40)
    r.press(A)
    expect(r.card()).toBe(false)
  })

  it('he rings again before she has pressed anything: it starts over', () => {
    const r = run({ padded: true })
    r.leave()
    r.come()
    r.wait(REST_MS * 2)
    r.leave()
    r.wait(5000)
    r.come()
    r.frame()
    r.press(A)
    expect(r.card()).toBe(true)
  })

  it('and a menu she opens later hears the first press, as ever', () => {
    const r = run({ padded: true })
    r.leave()
    r.come()
    r.wait(REST_MS + 80)
    r.press(A)
    expect(r.card()).toBe(false)
    r.press(START)
    expect(r.card()).toBe(true)
    r.press(A)
    expect(r.card()).toBe(false)
  })
})
