// knock-knock: the card for this hatch went down the bog with whoever had it. You
// have three grenades off the floor, and it turns out that is a sort of key. It is
// not a quiet one: there is a crew asleep on their feet next door.
import { addEntity } from '../../src/game/world'
import { makeEntity } from '../../src/game/entity'
import { arm, npc, save, Sketch, stage } from './lib.mts'

const rows = new Sketch(24, 11, '#').fill(1, 1, 8, 9, '.').fill(10, 1, 22, 9, '.').put(9, 5, '.').put(5, 5, '@').rows
const { w, p } = stage(rows, { hp: 240 })
p.facing = 0
arm(p, 'rivetDriver', [])
p.loadout!.inventory.push({ itemId: 'grenade', qty: 3 })
const hatch = makeEntity('door', 'door', 9.5, 5.5, 0.5)
hatch.facing = 0
hatch.door = { open: false, locked: true, lockLevel: 2, sealKind: 'keycard', keyId: 'keycard.wing3.essence_lab' }
hatch.interact = { verb: 'open', range: 1.3 }
addEntity(w, hatch)
// All of them well inside earshot of the hatch, and none of them with a reason to look.
for (const [x, y] of [[17, 2], [19, 5], [17, 8]] as const) {
  const e = npc(w, 'mutant', x, y)
  e.facing = 0
}
save('knock-knock', w)
