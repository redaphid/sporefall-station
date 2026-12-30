// @vitest-environment happy-dom
//
// Bram, on a phone of his own two rooms from the host's, steps on something that shines.
// The news of it comes with the picture and his gun by letter. Either may be first, and
// what he reads is the sum on the gun he had.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeEntity } from '../game/entity'
import { weaponStack } from '../game/systems/inventory'
import { emptyInput } from '../game/types'
import { addEntity } from '../game/world'
import { Hub } from '../net/transport/testRelay'
import { WsTransport } from '../net/transport/wsTransport'
import { createScreens } from '../ui/screens'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'

let clock = 0
const still = { sample: () => emptyInput() }
const open: (() => void)[] = []
beforeEach(() => {
  clock = 0
  vi.useFakeTimers()
  document.body.innerHTML = ''
})
afterEach(() => {
  for (const close of open.splice(0)) close()
  vi.useRealTimers()
})

/** Cleo hosts, Bram is the guest. `late`: his letters lie on the mat that many frames. */
const evening = async (late = 0) => {
  const hub = new Hub()
  const line = new WsTransport('host', 'AF98', 'ws://relay/ws', hub.connect)
  const host = new NetHostSession(3, 'Cleo', still, line, 'normal', () => clock)
  await host.start()
  const wire = new WsTransport('client', 'AF98', 'ws://relay/ws', hub.connect)
  const bram = new NetClientSession('Bram', still, wire, () => clock)
  await bram.start()
  open.push(() => void line.stop(), () => void wire.stop())
  await vi.advanceTimersByTimeAsync(50)
  host.beginGame()
  for (const e of host.world.entities) if (e.ai || e.pickup) e.dead = true
  const mat: { at: number; letter: unknown }[] = []
  let frame = 0
  let read: unknown
  Object.defineProperty(bram, 'localInv', { get: () => read, set: (letter) => void mat.push({ at: frame + late, letter }) })
  const mount = document.body.appendChild(document.createElement('div'))
  const screens = createScreens(mount)
  const toast = mount.querySelector<HTMLElement>('[data-role="toast"]')!
  const said: string[] = []
  /** What the rare ones were, under what they do (ui/essence.ts). */
  const whispered: string[] = []
  const run = async (frames: number): Promise<void> => {
    for (let i = 0; i < frames; i++, frame++) {
      clock += 1000 / 30
      host.tick()
      bram.tick()
      while (mat.length && mat[0].at <= frame) read = mat.shift()!.letter
      toast.textContent = ''
      screens.update(bram.renderView())
      if (toast.firstChild) said.push(toast.firstChild.textContent!.replaceAll(/[\u00a0\u2003]/g, ' '))
      const under = toast.querySelector('[data-role=essence]')?.textContent
      if (under) whispered.push(under)
      await vi.advanceTimersByTimeAsync(1000 / 30)
    }
  }
  await run(60)
  const him = host.world.entities.find((e) => e.playerCtl?.playerId === 1)!
  const lay = (modId: string): void => {
    const e = makeEntity('pickup', `mod.${modId}`, him.pos.x, him.pos.y, 0.3)
    e.pickup = { itemId: modId, qty: 1 }
    addEntity(host.world, e)
  }
  return { him, lay, run, said, whispered }
}

describe.each([0, 1, 3, 20])('a guest finds a card, and his letters are %i frames late', (late) => {
  it('he reads what it did to the gun he had', async () => {
    const { him, lay, run, said } = await evening(late)
    lay('heavy')
    await run(40)
    expect(weaponStack(him)!.mods).toEqual([{ id: 'heavy', stacks: 1 }])
    expect(said).toEqual(['Got 🪨 Heavy Rounds: 14 → 18 dmg ▲ 1.7 → 1.5/s ▼'])
  })

  it('and the next, and one behind an element, each on top of the last', async () => {
    const { lay, run, said, whispered } = await evening(late)
    for (const id of ['heavy', 'heavy', 'frost', 'bounce']) {
      lay(id)
      await run(8)
    }
    await run(40)
    expect(said).toEqual([
      'Got 🪨 Heavy Rounds: 14 → 18 dmg ▲ 1.7 → 1.5/s ▼',
      expect.stringMatching(/^Got 🪨 Heavy Rounds: 18 → \d+ dmg ▲ 1\.5 → 1\.\d\/s ▼$/),
      'Got ❄️ Cryo Rounds: freezes what it hits',
      'Got 🪃 Bouncy: bounces off walls, every 2nd shot',
    ])
    expect(whispered, 'on his own phone too').toEqual(['essence of: the cold store, door open', 'essence of: a rattle on the stairs'])
  })
})
