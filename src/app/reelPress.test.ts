// @vitest-environment happy-dom
// "Press anything to go back." Juno reached over to the controller on the table, which
// nobody had touched all evening, and pressed A. The film went away; and there on the
// card, beside a run that had been over for a minute, stood a second player.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createGamepadCoop } from '../input/gamepadCoop'
import { applyDamage } from '../game/systems/combat'
import { arm } from '../game/testkit'
import { emptyInput } from '../game/types'
import { createReelScreen } from '../ui/reelScreen'
import { createScreens } from '../ui/screens'
import { createEventLog } from './eventLog'
import { HostSession } from './hostSession'
import type { RenderView } from './session'

afterEach(() => document.body.replaceChildren())

const pad = (index: number, down: number[] = [], axes = [0, 0, 0, 0]): Gamepad =>
  ({ index, id: 'Xbox Wireless Controller', mapping: 'standard', connected: true, axes, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i), touched: false, value: Number(down.includes(i)) })) }) as unknown as Gamepad

/** One player, on the first controller. A second lies on the table: nobody has touched it. */
const alone = () => {
  const table = { pads: [pad(0), pad(1)] as Gamepad[] }
  const coop = createGamepadCoop(() => table.pads)
  const s = new HostSession(7, { sample: emptyInput }, coop)
  const mount = document.body.appendChild(document.createElement('div'))
  const screens = createScreens(mount, () => {}, undefined, () => {}, undefined, () => {})
  const reel = createReelScreen(mount, () => table.pads)
  const log = createEventLog()
  const tick = (): void => {
    s.tick()
    log.afterTick(s.world.tick, s.world.events)
  }
  // As main.ts puts it together.
  const card = (): void => {
    const drawn = s.renderView()
    const ids = coop.debug().flatMap((p) => (p.slot === null ? [] : [p.slot]))
    const sofa = ids.filter((slot) => slot !== drawn.self?.playerCtl?.playerId)
    screens.update({ ...drawn, eventLog: log.entries, ...(sofa.length > 0 && { sofa }) } as RenderView)
  }
  const live = (n: number): void => {
    for (let i = 0; i < n; i++) {
      tick()
      card()
    }
  }
  table.pads = [pad(0, [0]), pad(1)]
  tick()
  card()
  table.pads = [pad(0), pad(1)]
  live(30)
  arm(s.self, 'coilRepeater')
  s.world.revivesLeft = 0
  s.self.health!.iframes = 0
  applyDamage(s.world, s.self, 9999, s.self.pos.x + 1, s.self.pos.y, 0, -1)
  live(30)
  expect(s.world.gameOver).toBe(true)
  const crew = (): number => s.world.entities.filter((e) => e.playerCtl).length
  const cards = (): number => mount.querySelectorAll('.sf-last__one').length
  return { table, s, reel, tick, card, live, crew, cards }
}

describe('a controller that nobody has played with', () => {
  it('ends the film, and seats nobody in a run that is over', () => {
    const e = alone()
    expect([e.crew(), e.cards()]).toEqual([0, 0])
    const was = { crew: e.crew(), cards: e.cards(), sat: e.s.beside.length }
    const stop = vi.fn(() => e.reel.end())
    e.reel.start('Brute: 9', stop)
    for (let i = 0; i < 20; i++) {
      e.tick()
      e.reel.frame({ left: 1 })
    }
    expect(stop).not.toHaveBeenCalled()
    e.table.pads = [pad(0), pad(1, [0])]
    e.tick()
    e.reel.frame({ left: 1 })
    expect(stop).toHaveBeenCalledTimes(1)
    e.table.pads = [pad(0), pad(1)]
    e.tick()
    e.card()
    expect({ crew: e.crew(), cards: e.cards(), sat: e.s.beside.length }).toEqual(was)
  })

  it('and is in the next one, from its first tick, with nothing more to press', () => {
    const e = alone()
    e.table.pads = [pad(0), pad(1, [0])]
    e.tick()
    e.table.pads = [pad(0), pad(1)]
    e.live(5)
    expect([e.crew(), e.cards()]).toEqual([0, 0])
    e.s.restart()
    e.tick()
    expect(e.s.world.entities.filter((p) => p.playerCtl).map((p) => p.playerCtl!.playerId)).toEqual([0, 1])
    expect(e.s.beside).toEqual([1])
  })
})
