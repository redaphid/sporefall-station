// three-duds: the lift doors are shut, the way on is clear, and the machine on the wall
// has dealt three cards that do nothing for you at all. It hums. There is a slot in it
// the size of a scrip coin.
import { draftCards, draftLoadout, draftOffer } from '../../src/game/systems/draft'
import { mulberry32 } from '../../src/game/rng'
import { arm, npc, save, Sketch, stage } from './lib.mts'

const rows = new Sketch(19, 9, '#').fill(1, 1, 7, 7, '.').fill(10, 1, 17, 7, '.').fill(8, 3, 9, 5, '.').put(3, 4, '@').rows
const { w, p } = stage(rows, { seed: 12 })
arm(p, 'rivetDriver', ['frost', 'bounce', 'homing', 'pierce'].map((id) => ({ id, stacks: 1 })))
for (const [x, y] of [[12, 4], [14, 3], [14, 5]] as const) npc(w, 'sporeling', x, y)
p.playerCtl!.cash = 200
const dud = (offer: readonly string[]): boolean => draftCards(offer, draftLoadout(p)).every((c) => c.verdict?.kind !== 'live')
let n = 1
while (!dud(draftOffer(mulberry32(n)))) n++
p.playerCtl!.draft = { offer: draftOffer(mulberry32(n)), cursor: 0, until: w.tick + 1800, held: 7 }
save('three-duds', w)
