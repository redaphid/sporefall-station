// crooked-doors: three bulkheads in a row, a doorway in each, no two in line, and a
// brood at your heels. Hold the stick at a doorway and clip its frame on the way: you
// roll round it and keep going, and so do they.
import { Sketch, npc, save, stage } from './lib.mts'

const rows = new Sketch(27, 13, '#')
  .fill(1, 1, 7, 11, '.').fill(9, 1, 13, 11, '.').fill(15, 1, 19, 11, '.').fill(21, 1, 25, 11, '.')
  .put(8, 4, '.').put(14, 8, '.').put(20, 3, '.')
  .put(4, 9, '@').rows
const { w, p } = stage(rows, { hp: 400 })
for (const [x, y] of [[1, 11], [2, 11], [1, 10]] as const) {
  const e = npc(w, 'sporeling', x, y)
  e.ai!.mode = 'aggro' // it has your scent already
  e.ai!.targetId = p.id
  e.ai!.lastKnownTargetPos = { ...p.pos }
  e.ai!.sightRange = 16
}
save('crooked-doors', w)
