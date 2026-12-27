// @vitest-environment happy-dom
// Bram looks behind the sofa. Odile holds the left, which is nothing at all while the
// clock stands. When he has found two that work, the button that proves it must not be
// the one that lets the mutant finish.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { controllerLine, watchControllers } from '../app/controllerOff'
import { HostSession } from '../app/hostSession'
import { serializeWorld } from '../game/serialize'
import { loadFixture } from '../game/testkit'
import { emptyInput } from '../game/types'
import { createGamepadCoop } from '../input/gamepadCoop'
import { BLINK } from '../input/lostSeats'
import { playerColor } from '../render/playerIdentity'
import { createPauseOverlay } from './pauseOverlay'
import { REST_MS } from './restedHands'

const [A, B, START] = [0, 1, 9]
const TICK = 34

let ms = 0
let frames: Map<number, () => void>
let handles = 0

beforeEach(() => {
  ms = 5000
  frames = new Map()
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
  document.body.replaceChildren()
  delete (HTMLElement.prototype as { offsetParent?: unknown }).offsetParent
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

interface Fake {
  id: string
  held: Set<number>
  x: number
}
const shown = (f: Fake, index: number): Gamepad =>
  ({
    index,
    id: f.id,
    connected: true,
    mapping: 'standard',
    axes: [f.x, 0, 0, 0],
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: f.held.has(i), touched: f.held.has(i), value: f.held.has(i) ? 1 : 0 })),
  }) as unknown as Gamepad

/** The run, its controllers and its card, wired as main.ts wires them. */
const sofa = (names: string[]) => {
  const list: (Fake | null)[] = []
  const all = names.map((id): Fake => ({ id, held: new Set(), x: 0 }))
  const look = (): (Gamepad | null)[] => list.map((f, i) => f && shown(f, i))
  vi.stubGlobal('navigator', { getGamepads: look })
  const coop = createGamepadCoop(look)
  const session = new HostSession(1, { sample: () => emptyInput() }, coop)
  session.resume(loadFixture('mid-run'))
  const pause = vi.fn(() => void (session.isPaused = true))
  const batteries = watchControllers(() => look().map((p) => p?.id ?? '').join('|'), pause)
  let crew = new Set<number>()
  const overlay = createPauseOverlay(document.body, {
    onResume: () => void (session.isPaused = false),
    onMainMenu: () => {},
    back: () => batteries.visit(),
    controllers: () => controllerLine(batteries.words, crew.size < 2),
  })
  /** The page draws twice as often as the station thinks, so every other picture there
   * has been no tick, and the card looks at the controllers before the game does. */
  const draw = (tick: boolean): void => {
    ms += TICK / 2
    if (tick) session.tick()
    const view = session.renderView()
    crew = new Set(view.entities.flatMap((e) => (e.playerCtl && !e.dead ? [e.playerCtl.playerId] : [])))
    batteries.frame(coop.dark(), crew, session.isPaused)
    overlay.update(session.isPaused, view)
    coop.update(view)
    const due = [...frames.values()]
    frames.clear()
    for (const f of due) f()
  }
  const wait = (total: number): void => {
    for (let t = 0; t < total; t += TICK) for (const tick of [false, true]) draw(tick)
  }
  const press = (f: Fake, button: number, hold = TICK): void => {
    f.held.add(button)
    wait(hold)
    f.held.delete(button)
    wait(TICK)
  }
  wait(TICK)
  for (const f of all) {
    list.push(f)
    press(f, A)
  }
  const card = (): boolean => document.querySelector<HTMLElement>('[data-role="pause-menu"]')!.style.display !== 'none'
  const line = document.querySelector<HTMLElement>('[data-role="pause-pads"]')!
  return {
    session,
    all,
    pause,
    wait,
    press,
    draw,
    card,
    line,
    said: () => (line.style.display === 'none' ? '' : line.textContent),
    resume: [...document.querySelectorAll('button')].find((b) => b.textContent === 'Resume')!,
    body: (slot: number) => session.world.entities.find((e) => e.playerCtl?.playerId === slot)!,
    now: () => JSON.stringify(serializeWorld(session.world)),
    /** Out: its place in the list is open. */
    out: (f: Fake): void => void (list[list.indexOf(f)] = null),
    /** Back, at the first place that is open. */
    back: (f: Fake): void => void (list[list.indexOf(null)] = f),
  }
}
const GONE = (BLINK + 2) * TICK
const two = () => sofa(['odile', 'bram'])

describe('Bram runs out of battery', () => {
  it('everything waits, and the card says whose it is', () => {
    const r = two()
    const [, bram] = r.all
    expect(r.session.isPaused).toBe(false)
    r.out(bram)
    r.wait(GONE)
    expect(r.card()).toBe(true)
    expect(r.said()).toBe('P2: controller offPress any button on it')
    expect(r.line.querySelector('b')!.style.color).toBe(playerColor(1))
    const then = r.now()
    r.wait(60_000)
    expect(r.now()).toBe(then)
    expect(r.pause).toHaveBeenCalledTimes(1)
  })

  it('a blink stops nobody, and he walks on', () => {
    const r = two()
    const [, bram] = r.all
    bram.x = 1
    r.wait(TICK * 4)
    r.out(bram)
    r.wait(TICK * (BLINK - 1))
    r.back(bram)
    const { x } = r.body(1).pos
    r.wait(400)
    expect(r.pause).not.toHaveBeenCalled()
    expect(r.body(1).pos.x).toBeGreaterThan(x)
  })

  it.each([['A', A], ['B', B], ['Start', START]])('%s wakes it: he is player two again, and the card is still there', (_, button) => {
    const r = two()
    const [, bram] = r.all
    r.out(bram)
    r.wait(9000)
    bram.held.add(button) // which is how the browser finds it at all
    r.back(bram)
    r.wait(1200)
    expect(r.card()).toBe(true)
    expect(r.said()).toBe('P2: controller backReady when you are')
    bram.held.clear()
    r.wait(TICK)
    expect(r.card()).toBe(true)
    r.wait(REST_MS)
    r.press(bram, A)
    expect(r.card()).toBe(false)
    const { x } = r.body(1).pos
    bram.x = 1
    r.wait(400)
    expect(r.body(1).pos.x).toBeGreaterThan(x)
  })

  it('seen by the card first or by the game first, it is the same', () => {
    for (const first of [true, false]) {
      const r = two()
      const [, bram] = r.all
      r.out(bram)
      r.wait(9000)
      r.back(bram)
      bram.held.add(A)
      r.draw(first)
      r.draw(!first)
      expect(r.card()).toBe(true)
      document.body.replaceChildren()
      frames.clear()
    }
  })

  it('Odile was still firing: that does not close it', () => {
    const r = two()
    const [odile, bram] = r.all
    r.out(bram)
    for (let i = 0; i < 40; i++) r.press(odile, A)
    expect(r.card()).toBe(true)
    r.wait(REST_MS)
    r.press(odile, A)
    expect(r.card()).toBe(false)
  })

  it('she goes on without him, and is not asked again; he can pick it up at any time', () => {
    const r = two()
    const [, bram] = r.all
    r.out(bram)
    r.wait(GONE)
    r.resume.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    r.wait(3000)
    expect(r.card()).toBe(false)
    expect(r.pause).toHaveBeenCalledTimes(1)
    r.back(bram)
    r.press(bram, A)
    const { x } = r.body(1).pos
    bram.x = 1
    r.wait(400)
    expect(r.body(1).pos.x).toBeGreaterThan(x)
    r.session.isPaused = true // and her own card later says nothing of it
    r.wait(TICK)
    expect(r.said()).toBe('')
  })

  it('it gives out again: he is asked for again', () => {
    const r = two()
    const [, bram] = r.all
    for (let i = 1; i <= 3; i++) {
      r.out(bram)
      r.wait(GONE)
      expect(r.pause).toHaveBeenCalledTimes(i)
      r.back(bram)
      r.press(bram, A)
      r.session.isPaused = false
      r.wait(TICK * 3)
    }
  })
})

describe('and the others', () => {
  it('both at once, as when the television takes the dongle with it: both are named, and each gets their own back', () => {
    const r = two()
    const [odile, bram] = r.all
    r.out(odile)
    r.out(bram)
    r.wait(GONE)
    expect(r.said()).toBe('P1 and P2: controllers offPress any button on them')
    r.back(bram) // at the place that was Odile's
    r.press(bram, A)
    expect(r.said()).toBe('P1: controller offPress any button on it')
    r.back(odile)
    r.press(odile, A)
    expect(r.said()).toBe('P1 and P2: controllers backReady when you are')
    expect(r.card()).toBe(true)
    r.wait(REST_MS)
    r.press(odile, A)
    expect(r.card()).toBe(false)
    const [one, other] = [r.body(0).pos.x, r.body(1).pos.x]
    bram.x = 1
    r.wait(400)
    expect(r.body(1).pos.x).toBeGreaterThan(other)
    expect(r.body(0).pos.x).toBe(one)
  })

  it('playing by yourself, it is just the controller', () => {
    const r = sofa(['odile'])
    r.out(r.all[0])
    r.wait(GONE)
    expect(r.card()).toBe(true)
    expect(r.said()).toBe('Controller offPress any button on it')
  })

  it('it goes while the card is up already: the card says so, and the button that wakes it does not close that either', () => {
    const r = two()
    const [odile, bram] = r.all
    r.press(odile, START)
    expect(r.card()).toBe(true)
    expect(r.said()).toBe('')
    r.out(bram)
    r.wait(GONE)
    expect(r.said()).toBe('P2: controller offPress any button on it')
    r.wait(5000)
    r.back(bram)
    r.press(bram, A, 300)
    expect(r.card()).toBe(true)
    expect(r.pause).not.toHaveBeenCalled()
  })
})
