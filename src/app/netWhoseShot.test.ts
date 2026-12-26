// Two phones, one corridor, and something at the far end of it with a gun. Both of
// you should be able to say which shots are yours.

import { expect, it } from 'vitest'
import { spawnNpc } from '../game/populate'
import { arm, walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type InputCmd } from '../game/types'
import { isFoeRound } from '../game/whoseShot'
import type { World } from '../game/world'
import { coopRig } from './earshotTestkit'

const corridor = (): World => {
  const w = worldFromRows(walledRoom(22, 9), { seed: 5 })
  for (const y of [2.5, 6.5]) {
    const diver = spawnNpc(w, 'drowner', 14.5, y)
    diver.health!.hp = diver.health!.max = 1e6
  }
  return w
}
const gunner = { sample: (): InputCmd => ({ ...emptyInput(), attack: true, aimX: 1, aimY: 0 }) }

it('the host and the friend agree on every round in the air', async () => {
  const rig = await coopRig({ makeWorld: corridor, hostInput: gunner, guestInput: () => gunner })
  const { world } = rig.hostSession
  world.entities.filter((e) => e.playerCtl).forEach((p, i) => {
    p.health!.hp = p.health!.max = 1e6
    arm(p, 'rivetDriver')
    p.pos = { x: 6.5, y: 2.5 + i * 4 }
  })
  const told = new Map<number, boolean>()
  const truth = new Map<number, boolean>()
  rig.host.readers.push(() => {
    for (const e of world.entities) if (e.archetype === 'projectile') truth.set(e.id, world.byId.get(e.projectile!.ownerId)?.kind !== 'player')
  })
  rig.guest.readers.push((view) => {
    for (const e of view.entities) if (e.archetype === 'projectile') told.set(e.id, isFoeRound(e, (id) => view.entities.find((o) => o.id === id)))
  })
  await rig.play({ frames: 400 })
  const both = [...told].map(([id, foe]) => [foe, truth.get(id)])
  expect(both.filter(([a, b]) => a !== b)).toEqual([])
  expect(both.filter(([foe]) => foe).length).toBeGreaterThan(5)
  expect(both.filter(([foe]) => !foe).length).toBeGreaterThan(5)
})
