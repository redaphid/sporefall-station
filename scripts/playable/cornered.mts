// cornered: three hurt spore mites in a hold with one gap in the far wall. Walk at
// them and they back into a corner and watch you. Come round the other side and they
// run along the wall and out at the gap: you can herd them.
import { Sketch, npc, save, stage } from './lib.mts'

const rows = new Sketch(20, 16, '#').fill(1, 1, 18, 2, '.').fill(8, 3, 9, 4, '.').fill(1, 5, 18, 14, '.').put(4, 11, '@').rows
const { w } = stage(rows, { hp: 400 })
for (const [x, y] of [[11, 9], [13, 10], [13, 8]] as const) {
  const e = npc(w, 'sporeling', x, y)
  e.health = { ...e.health!, hp: 3, max: 120 } // too badly hurt to do anything but run
  e.ai!.sightRange = 14 // and it does not lose you across the hold
}
save('cornered', w)
