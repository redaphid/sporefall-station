// burning-low: somebody knocked a lamp over in the only way through, and nobody
// has come to see about it. The floor is phosphor from wall to wall. It burns
// green, it burns for as long as it burns, and the ones on the far side would
// rather come through it than wait. You can wait.
import { igniteCell } from '../../src/game/systems/fire'
import { arm, npc, save, Sketch, stage } from './lib.mts'

const rows = new Sketch(19, 9, '#').fill(1, 1, 7, 7, '.').fill(10, 1, 17, 7, '.').fill(8, 3, 9, 5, '.').put(3, 4, '@').rows
const { w, p } = stage(rows)
arm(p, 'rivetDriver', [])
for (const x of [8, 9]) for (const y of [3, 4, 5]) igniteCell(w, x, y)!.fire!.fuel = 260
for (const [kind, x, y] of [['mutant', 11, 4], ['sporeling', 12, 3], ['brute', 13, 5]] as const) {
  const e = npc(w, kind, x, y)
  if (kind === 'brute') e.health!.hp = 50 // it has been through one of these before
}
save('burning-low', w)
