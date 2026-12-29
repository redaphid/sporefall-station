// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WeaponMod } from '../game/entity'
import { weaponStack } from '../game/systems/inventory'
import { arm } from '../game/testkit'
import { emptyInput, type InputCmd } from '../game/types'
import { createModSwapQueue, withModSwaps } from '../input/modSwapQueue'
import { withMenu } from '../input/spentPresses'
import { Hub } from '../net/transport/testRelay'
import { WsTransport } from '../net/transport/wsTransport'
import { createPauseOverlay } from '../ui/pauseOverlay'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'

// Cleo plays on the television with a controller, over the net, and her gun is full. The
// menu pauses nothing: Bram's station goes on behind it, and what she carries may change
// while she stands there with one icon lifted. All she has is the pad.

const [A, B, UP, RIGHT] = [0, 1, 12, 15]
const saved = { getGamepads: navigator.getGamepads, offsetParent: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetParent') }
let clock = 0
let held: number[] = []
let rafs: FrameRequestCallback[] = []
const open: (() => void)[] = []

beforeEach(() => {
  vi.useFakeTimers()
  clock = 0
  held = []
  rafs = []
  document.body.innerHTML = ''
  const button = (i: number) => ({ pressed: held.includes(i), touched: held.includes(i), value: held.includes(i) ? 1 : 0 })
  const pad = () => ({ index: 0, id: 'Couch pad (STANDARD GAMEPAD)', mapping: 'standard', connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => button(i)) })
  ;(navigator as unknown as { getGamepads: () => unknown }).getGamepads = () => [pad()]
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => rafs.push(cb))
  vi.stubGlobal('cancelAnimationFrame', () => {})
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
    configurable: true,
    get(this: HTMLElement) {
      return this.closest('[style*="display: none"], [style*="display:none"]') ? null : this.parentElement
    },
  })
})
afterEach(() => {
  for (const close of open.splice(0)) close()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  ;(navigator as unknown as { getGamepads: typeof saved.getGamepads }).getGamepads = saved.getGamepads
  if (saved.offsetParent) Object.defineProperty(HTMLElement.prototype, 'offsetParent', saved.offsetParent)
})

const mods = (...ids: string[]): WeaponMod[] => ids.map((id) => ({ id, stacks: 1 }))
const names = (list: readonly WeaponMod[] | undefined): string => (list ?? []).map((m) => m.id).join(' ')

/** Cleo at her television as main.ts wires it, and Bram, who hosts. */
const evening = async () => {
  const hub = new Hub()
  const line = new WsTransport('host', 'AF98', 'ws://relay/ws', hub.connect)
  const host = new NetHostSession(3, 'Bram', { sample: () => emptyInput() }, line, 'normal', () => clock)
  await host.start()
  const menu = { open: false }
  const swaps = createModSwapQueue()
  /** Her thumbs, which never let go of the stick and the trigger. */
  const thumbs: Partial<InputCmd> = { moveX: 1, attack: true }
  const input = withModSwaps(withMenu({ sample: () => ({ ...emptyInput(), ...thumbs }) }, () => menu.open), swaps)
  const wire = new WsTransport('client', 'AF98', 'ws://relay/ws', hub.connect)
  const cleo = new NetClientSession('Cleo', input, wire, () => clock)
  await cleo.start()
  open.push(() => void line.stop(), () => void wire.stop())
  await vi.advanceTimersByTimeAsync(50)
  host.beginGame()
  for (const e of host.world.entities) if (e.ai) e.dead = true
  const overlay = createPauseOverlay(document.body, {
    onResume: () => void (menu.open = false),
    onMainMenu: () => {},
    modSwaps: swaps,
    title: () => 'MENU',
    canResume: () => !cleo.over,
    sessionOver: () => cleo.over,
  })
  const pass = async (ms: number): Promise<void> => {
    for (let t = 0; t < ms; t += 33) {
      clock += 33
      host.tick()
      cleo.tick()
      overlay.update(menu.open, cleo.renderView())
      for (const cb of rafs.splice(0)) cb(clock)
      await vi.advanceTimersByTimeAsync(33)
    }
  }
  const press = async (...buttons: number[]): Promise<void> => {
    for (const b of buttons) {
      held = [b]
      await pass(66)
      held = []
      await pass(66)
    }
  }
  const body = () => host.world.entities.find((e) => e.playerCtl?.playerId === 1)!
  await pass(500)
  for (const e of host.world.entities) if (e.playerCtl) delete e.playerCtl.draft
  arm(body(), 'rivetDriver').mods = mods('heavy', 'rapid', 'velocity', 'pierce', 'frost')
  await pass(500)
  return {
    host, cleo, menu, swaps, pass, press, body,
    /** What the gun really is, where the station is. */
    gun: () => names(weaponStack(body())!.mods),
    /** The row of icons in her menu, by what each is called. */
    row: () => [...document.querySelectorAll<HTMLElement>('.sf-pause__strip button[data-i]')].map((b) => b.title.split(' (')[0]),
    openMenu: async () => {
      menu.open = true
      await pass(700) // the hands come to rest first
    },
  }
}

const lit = (): string | undefined => (document.activeElement as HTMLElement | null)?.dataset.i

describe('a full gun, a controller, and friends over the net', () => {
  /** With the pad: up to the row, if they are not on it, and along to the icon of mod `i`. */
  const walkTo = async (e: Awaited<ReturnType<typeof evening>>, i: number): Promise<void> => {
    if (lit() === undefined) await e.press(UP)
    for (let n = 0; n < 8 && lit() !== String(i); n++) await e.press(RIGHT)
    expect(lit()).toBe(String(i))
  }
  const lift = async (e: Awaited<ReturnType<typeof evening>>, i: number): Promise<void> => {
    await walkTo(e, i)
    await e.press(A)
  }

  it('one lifted, one lit, and they change places: the station has it, and her menu shows it', async () => {
    const e = await evening()
    await e.openMenu()
    expect(e.row()).toHaveLength(5)
    const { x } = e.body().pos
    await lift(e, 4)
    await e.press(RIGHT, A) // round the end of the row to the first
    await e.pass(400)
    expect(e.gun()).toBe('frost rapid velocity pierce heavy')
    expect(e.row()[0]).toMatch(/Cryo/)
    expect(e.menu.open, 'and she is still in the menu').toBe(true)
    expect(e.body().pos.x, 'where nothing else of her hands gets through').toBe(x)
    expect(e.body().combat!.cooldown).toBe(0)
    await e.press(B)
    expect(e.menu.open).toBe(false)
    await e.pass(400)
    expect(e.gun(), 'once, and not again when the menu goes').toBe('frost rapid velocity pierce heavy')
    expect(e.body().pos.x).not.toBe(x)
  })

  it('a find comes in behind the menu while one is lifted: it is that one that moves', async () => {
    const e = await evening()
    await e.openMenu()
    await lift(e, 4)
    weaponStack(e.body())!.mods!.push(...mods('homing'))
    await e.pass(600)
    expect(e.row()).toHaveLength(6)
    await lift(e, 0)
    await e.pass(400)
    expect(e.gun()).toBe('frost rapid velocity pierce heavy homing')
  })

  it('the lifted one is gone: nothing is in the hand any more, and nothing moves', async () => {
    const e = await evening()
    await e.openMenu()
    await lift(e, 4)
    weaponStack(e.body())!.mods!.pop()
    await e.pass(600)
    expect(e.row()).toHaveLength(4)
    await lift(e, 0)
    await e.pass(400)
    expect(e.gun()).toBe('heavy rapid velocity pierce')
  })

  it('a swap for a place that is gone when it arrives does nothing', async () => {
    const e = await evening()
    await e.openMenu()
    e.swaps.push(4, 0)
    weaponStack(e.body())!.mods = mods('heavy', 'rapid')
    await e.pass(600)
    expect(e.gun()).toBe('heavy rapid')
  })

  it('all of it lost: the row goes, and the controller has a button to stand on', async () => {
    const e = await evening()
    await e.openMenu()
    await lift(e, 2)
    weaponStack(e.body())!.mods = []
    await e.pass(600)
    expect(e.row()).toEqual([])
    await e.press(B)
    expect(e.menu.open).toBe(false)
  })

  it('Bram takes the stairs, and the menu is still up on the next floor: the row works there', async () => {
    const e = await evening()
    await e.openMenu()
    await lift(e, 4)
    const { world } = e.host
    Object.assign(world.mission, { complete: true, exitUnlocked: true, lockdownTick: -1e6 })
    for (const p of world.entities) if (p.playerCtl) for (const q of [p.pos, p.prevPos]) Object.assign(q, { x: world.level.exit.x + 0.5, y: world.level.exit.y + 0.5 })
    await e.pass(1500)
    expect(e.host.world.floor).toBe(2)
    for (const p of e.host.world.entities) if (p.playerCtl) delete p.playerCtl.draft
    await e.pass(700)
    const before = e.gun().split(' ')
    expect(e.row()).toHaveLength(before.length)
    e.swaps.push(0, 1)
    await e.pass(400)
    expect(e.gun().split(' ').slice(0, 2)).toEqual([before[1], before[0]])
  })

  it('the host has left: a gun that is only a memory cannot be moved about', async () => {
    const e = await evening()
    await e.openMenu()
    expect(e.row()).toHaveLength(5)
    await e.host.close()
    await e.pass(1500)
    expect(e.cleo.over).toBe(true)
    expect(e.row()).toEqual([])
  })
})
