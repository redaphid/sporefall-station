// spore-hatch: the bog has grown over a hatch, and the way on is through it. Blow
// it and the sac behind bursts, and your doorway is full of cloud. It is not on
// fire. It never was; it only used to look it.
import { addEntity } from '../../src/game/world'
import { makeEntity } from '../../src/game/entity'
import { arm, npc, save, Sketch, stage } from './lib.mts'

const rows = new Sketch(19, 11, '#').fill(1, 1, 8, 9, '.').fill(10, 1, 17, 9, '.').put(9, 5, '.').put(4, 5, '@').rows
const { w, p } = stage(rows)
arm(p, 'rivetDriver', [])
const hatch = makeEntity('door', 'door', 9.5, 5.5, 0.5)
hatch.facing = 0
hatch.door = { open: false, locked: true, overgrown: true, growthHp: 12 }
hatch.flammable = true
addEntity(w, hatch)
// Two on the far side. They have breathed this in for longer than you have.
for (const [x, y] of [[13, 3], [14, 7]] as const) npc(w, 'sporeling', x, y)
save('spore-hatch', w)
