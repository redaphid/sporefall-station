// @vitest-environment happy-dom
//
// Something with too many teeth walks up to Bram. Odile, on the same sofa, on the same
// picture, has a quiet minute. Her hands should say so.
//
// The real renderer over a fake pixi, a real host and two real players. The motors are
// stand-ins that write down what they were asked for.

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEventLog } from '../app/eventLog'
import { HostSession } from '../app/hostSession'
import type { Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { spawnNpc } from '../game/populate'
import { detonate } from '../game/systems/combat'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type SimEvent } from '../game/types'
import type { PadInHand } from '../input/padsInHand'
import type { HapticCmd } from './haptics'

const phone = vi.hoisted((): { pulses: unknown[]; deaths: number[] } => ({ pulses: [], deaths: [] }))
vi.mock('pixi.js', async (load) => (await import('./rendererTestkit')).fakePixi(await load()))
vi.mock('./themeLoader', async () => (await import('./rendererTestkit')).fakeThemeLoader)
vi.mock('./sound', () => ({
  Sound: class {
    mute() {}
    shots() {}
    handle(events: readonly SimEvent[], hear: (ev: SimEvent) => { vol: number }): void {
      phone.deaths.push(...events.filter((ev) => ev.type === 'death').map((ev) => hear(ev).vol))
    }
  },
}))
vi.mock('./hapticsDriver', () => ({
  nativeHapticDriver: () => ({ isNative: () => true, now: () => performance.now(), impact: (cmd: unknown) => phone.pulses.push(cmd) }),
}))

let createRenderer: typeof import('./renderer').createRenderer
beforeAll(async () => {
  history.replaceState(null, '', '?fx=off')
  ;({ createRenderer } = await import('./renderer'))
})
beforeEach(() => {
  localStorage.clear()
  phone.pulses.length = phone.deaths.length = 0
})

const motor = () => {
  const asked: GamepadEffectParameters[] = []
  return { asked, stops: 0, playEffect: (_: string, p?: GamepadEffectParameters) => (asked.push(p!), Promise.resolve('complete' as const)), reset: vi.fn(() => Promise.resolve('complete' as const)) }
}

const deck = async (perFrame = 1) => {
  const s = new HostSession(7, { sample: emptyInput })
  s.world = worldFromRows(walledRoom(60, 20), { hostile: true })
  s.self = spawnPlayer(s.world, 0, 10, 10)
  const bram = spawnPlayer(s.world, 1, 50, 10)
  const odile = s.self
  const renderer = await createRenderer(document.body)
  renderer.setLevel(s.world.level)
  const [a, b] = [motor(), motor()]
  const hands: PadInHand[] = [
    { pad: 0, slot: 0, motor: a },
    { pad: 1, slot: 1, motor: b },
  ]
  renderer.setPads(hands)
  const log = createEventLog()
  const draw = (): void => renderer.draw({ ...s.renderView(), eventLog: log.entries }, 0.5, 1 / 60)
  /** `first`: what else happens in the first tick of it. */
  const frames = (n: number, first = (): void => {}): void => {
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < perFrame; k++) {
        s.tick()
        if (i === 0 && k === 0) first()
        log.afterTick(s.world.tick, s.world.events)
      }
      draw()
    }
  }
  frames(1)
  return { s, renderer, odile, bram, a, b, hands, frames, draw }
}
const lost = (e: Entity): number => e.health!.max - e.health!.hp

describe('a monster and two controllers', () => {
  it('the hands it bites know it, and the others do not', async () => {
    const { s, odile, bram, a, b, frames } = await deck()
    spawnNpc(s.world, 'mutant', 51.2, 10)
    frames(120)
    expect(lost(bram)).toBeGreaterThan(0)
    expect(lost(odile)).toBe(0)
    expect(b.asked.length).toBeGreaterThan(0)
    expect(a.asked).toEqual([])
  })

  it('a frame drawn twice is not a second bite', async () => {
    const { s, bram, b, frames, draw } = await deck()
    spawnNpc(s.world, 'mutant', 51.2, 10)
    while (lost(bram) === 0 && s.world.tick < 200) frames(1)
    const once = b.asked.length
    expect(once).toBe(1)
    const until = performance.now() + 400 // well past any hum
    while (performance.now() < until) draw()
    expect(b.asked.length).toBe(once)
  })

  it('the pause card, or the last screen: nothing hums, and what did stops', async () => {
    const { s, renderer, bram, b, frames } = await deck()
    spawnNpc(s.world, 'mutant', 51.2, 10)
    while (lost(bram) === 0 && s.world.tick < 200) frames(1)
    renderer.setPads([])
    expect(b.reset).toHaveBeenCalledTimes(1)
    const [had, hurt] = [b.asked.length, lost(bram)]
    frames(200)
    expect(lost(bram)).not.toBe(hurt)
    expect(b.asked.length).toBe(had)
  })
})

describe('the blow there is no getting up from', () => {
  /** One scratch from it, and somebody beside him to give it. */
  const bitten = async (revives: number, perFrame = 1) => {
    const it = await deck(perFrame)
    it.s.world.revivesLeft = revives
    it.bram.health!.hp = 1
    const mutant = spawnNpc(it.s.world, 'mutant', 51.2, 10)
    return { ...it, mutant, gone: () => it.bram.dead || !!it.bram.playerCtl!.downed }
  }

  it.each([[2, 1], [2, 6], [0, 1], [0, 6]])('is felt, with %i to come and %i ticks to a frame, and in no other hands', async (revives, perFrame) => {
    const { s, bram, a, b, frames, gone } = await bitten(revives, perFrame)
    while (!gone() && s.world.tick < 300) frames(1)
    expect(gone()).toBe(true)
    // With none left the body is swept off the deck in that same tick.
    expect(s.world.entities.includes(bram)).toBe(revives > 0)
    expect(b.asked).toHaveLength(1)
    expect(b.asked[0].strongMagnitude).toBeGreaterThan(0)
    expect(a.asked).toEqual([])
  })

  it.each([2, 0])('is heard at the other end of the hall, where Odile stands, with %i to come', async (revives) => {
    const { s, bram, frames, gone } = await bitten(revives)
    while (!gone() && s.world.tick < 300) frames(1)
    expect(s.world.entities.includes(bram)).toBe(revives > 0)
    expect(phone.deaths).toHaveLength(1)
    expect(phone.deaths[0]).toBeGreaterThanOrEqual(0.35)
  })

  it('and whoever is gone feels nothing more', async () => {
    const { s, b, frames, gone } = await bitten(0)
    while (!gone() && s.world.tick < 300) frames(1)
    const until = performance.now() + 400 // well past any hum
    while (performance.now() < until) frames(1)
    frames(1, () => detonate(s.world, 50, 10, 2, 0, 0))
    expect(b.asked).toHaveLength(1)
  })

  it('ends the run: it rings out, and what goes on behind the last screen is not felt', async () => {
    const { s, renderer, odile, mutant, a, b, hands, gone } = await bitten(0)
    odile.dead = true // long before
    // As main.ts does it, every frame: whose hands, and whether it is over.
    const frame = (first?: () => void): void => {
      s.tick()
      first?.()
      renderer.setPads(hands, s.world.gameOver)
      renderer.draw({ ...s.renderView(), eventLog: [{ tick: s.world.tick, events: s.world.events.slice() }] }, 0.5, 1 / 60)
    }
    while (!gone() && s.world.tick < 300) frame()
    expect(s.world.gameOver).toBe(true)
    expect(b.asked).toHaveLength(1)
    const until = performance.now() + 400
    while (performance.now() < until) frame()
    frame(() => detonate(s.world, 50, 10, 2, 0, 0))
    mutant.dead = true
    expect([a.asked.length, b.asked.length, b.reset.mock.calls.length]).toEqual([0, 1, 0])
  })
})

describe('a blast', () => {
  it.each<[string, number, number, number]>([
    ['beside one of them', 13, 1, 0],
    ['beside the other', 47, 0, 1],
    ['in the middle of the hall, twenty tiles from both', 30, 0, 0],
  ])('%s', async (_, x, forA, forB) => {
    const { s, a, b, frames } = await deck()
    frames(1, () => detonate(s.world, x, 10, 2, 0, 0))
    expect([a.asked.length, b.asked.length]).toEqual([forA, forB])
  })

  it('in a tick that no frame was drawn for is felt all the same', async () => {
    const { s, a, frames } = await deck(6)
    frames(1, () => detonate(s.world, 13, 10, 2, 0, 0))
    expect(a.asked).toHaveLength(1)
  })
})

describe('the phone', () => {
  it('lies still while its player’s own hands feel it, and hums again once they do not', async () => {
    const { s, renderer, odile, a, hands, frames } = await deck()
    spawnNpc(s.world, 'mutant', 11.2, 10)
    while (lost(odile) === 0 && s.world.tick < 200) frames(1)
    expect(a.asked.length).toBeGreaterThan(0)
    expect(phone.pulses).toEqual([])
    renderer.setPads(hands.slice(1)) // she put it down and took the phone
    const was = lost(odile)
    while (lost(odile) === was && s.world.tick < 600) frames(1)
    expect((phone.pulses as HapticCmd[]).map((c) => c.key)).toContain('hurt')
  })

  it('and a friend’s controller is no reason for it to be silent', async () => {
    const { s, renderer, odile, hands, frames } = await deck()
    renderer.setPads(hands.slice(1))
    spawnNpc(s.world, 'mutant', 11.2, 10)
    while (lost(odile) === 0 && s.world.tick < 200) frames(1)
    expect(phone.pulses.length).toBeGreaterThan(0)
  })
})

describe('the strength, from the sofa', () => {
  const pressing = (m: ReturnType<typeof motor> | null, down: number[] = []) =>
    ({ connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i) })), vibrationActuator: m }) as unknown as Gamepad

  it.each([
    ['with a controller: that one, and not the phone', [15], [1, 0, 0]],
    ['with a thumb on the glass: every controller, and the phone', [], [1, 1, 1]],
  ])('%s', async (_, down, [mine, theirs, glass]) => {
    const { a, b } = await deck()
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { getGamepads: () => [pressing(a, down), pressing(b)] }))
    const slider = [...document.querySelectorAll<HTMLInputElement>('#hin')].at(-1)!
    slider.value = '0.2'
    slider.dispatchEvent(new Event('input'))
    vi.unstubAllGlobals()
    expect([a.asked.length, b.asked.length, phone.pulses.length]).toEqual([mine, theirs, glass])
    expect(a.asked[0].strongMagnitude).toBeCloseTo(0.18) // the new strength, already
  })
})
