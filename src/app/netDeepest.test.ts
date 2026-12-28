// @vitest-environment happy-dom
//
// "Deepest yet!" says Odile's phone. Bram's says "FLOOR 2". They came down in the same
// lift, and neither has ever been here before.
//
// A real host and a real guest over a relay, a real screen on each, and the stairs taken
// at every tick between two posts. The picture of the new deck and the number on its wall
// come to Bram one after the other.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyInput, SIM_RATE } from '../game/types'
import { createWorld } from '../game/world'
import { Hub } from '../net/transport/testRelay'
import { WsTransport } from '../net/transport/wsTransport'
import { createDepthLog } from '../ui/deepest'
import { localDraft } from '../ui/draftScreen'
import { createScreens } from '../ui/screens'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'

let clock = 0
const still = { sample: () => emptyInput() }
beforeEach(() => {
  clock = 0
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  document.body.replaceChildren()
})

const station = async () => {
  const hub = new Hub()
  const lines = (['host', 'client'] as const).map((role) => new WsTransport(role, 'AF98', 'ws://relay/ws', hub.connect))
  const host = new NetHostSession(3, 'Odile', still, lines[0], 'normal', () => clock, (seed, mode) => createWorld(seed, 1, mode))
  const guest = new NetClientSession('Bram', still, lines[1], () => clock)
  await host.start()
  await guest.start()
  await vi.advanceTimersByTimeAsync(50)
  host.beginGame()
  /** What each phone has said across its middle, and how deep it thinks it has been. */
  const said = { host: [] as string[], guest: [] as string[] }
  const kept = { host: [] as number[], guest: [] as number[] }
  const seat = (name: 'host' | 'guest', s: NetHostSession | NetClientSession): (() => void) => {
    const mount = document.createElement('div')
    document.body.append(mount)
    const screens = createScreens(mount, () => {}, undefined, undefined, undefined, undefined, undefined, undefined, createDepthLog(1, (n) => kept[name].push(n)))
    return () => {
      const view = s.renderView()
      const mine = view.self?.playerCtl?.playerId
      const draft = localDraft(view.entities, new Set([mine ?? 0]) as never, view.self, undefined as never, view.restless)
      screens.update(view, false, !view.gameOver && !!draft.offer && !draft.inPlay)
      const banner = mount.querySelector<HTMLElement>('[data-role="banner"]')!
      const now = banner.style.opacity === '1' ? banner.textContent! : ''
      if (now && now !== said[name].at(-1)) said[name].push(now)
    }
  }
  const looks = [seat('host', host), seat('guest', guest)]
  const run = async (ticks: number): Promise<void> => {
    for (let i = 0; i < ticks; i++) {
      clock += 33
      host.tick()
      guest.tick()
      await vi.advanceTimersByTimeAsync(33)
      looks.forEach((look) => look())
    }
  }
  const down = (): void => {
    const w = host.world
    Object.assign(w.mission, { complete: true, exitUnlocked: true, lockdownTick: -1e6 })
    const me = w.entities.find((e) => e.playerCtl && !e.dead)!
    Object.assign(me.pos, { x: w.level.exit.x + 0.5, y: w.level.exit.y + 0.5 })
  }
  const cardsDown = (): void => {
    for (const e of host.world.entities) if (e.playerCtl) delete e.playerCtl.draft
  }
  return { host, guest, said, kept, run, down, cardsDown, stop: () => Promise.all(lines.map((l) => l.stop())) }
}

// The number on the wall comes with word of how the run stands, and that may be late.
describe.each([0, 1, 7, 15])('both phones say it, the number %i ticks behind the picture', (late) => {
  it.each(Array.from({ length: SIM_RATE / 2 }, (_, i) => i))('whenever the stairs are taken: %i ticks on', async (off) => {
    const { host, said, kept, run, down, cardsDown, stop } = await station()
    const tell = host['tellState'].bind(host)
    if (late) host['tellState'] = (...how) => void setTimeout(() => tell(...how), late * 33)
    await run(60 + off)
    down()
    await run(1 + (off % 4)) // some are quicker with their cards than others
    cardsDown()
    await run(150)
    for (const phone of [said.host, said.guest]) expect(phone.filter((words) => words.startsWith('FLOOR 2'))).toEqual(['FLOOR 2 — DEEPEST YET'])
    expect(kept).toEqual({ host: [2], guest: [2] })
    await stop()
  })
})

it('a guest who is out for good is told the name of the floor, and keeps no mark', async () => {
  const { host, said, kept, run, down, cardsDown, stop } = await station()
  await run(60)
  host.world.revivesLeft = 0
  const bram = host.world.entities.find((e) => e.playerCtl?.playerId === 1)!
  bram.health!.hp = 0
  bram.dead = true
  await run(10)
  down()
  await run(3)
  cardsDown()
  await run(150)
  expect(said.host).toContain('FLOOR 2 — DEEPEST YET')
  expect(said.guest.join('|')).not.toContain('DEEPEST')
  expect(kept).toEqual({ host: [2], guest: [] })
  await stop()
})
