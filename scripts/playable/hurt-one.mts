// hurt-one: two brutes in plate, who feel very little, and three sporelings, who feel all
// of it. They came as a group. Tonight they leave as one.
import { arm, npc, save, Sketch, stage } from './lib.mts'

const rows = new Sketch(23, 13, '#').fill(1, 1, 21, 11, '.').put(3, 6, '@').rows
const { w, p } = stage(rows, { seed: 29, hp: 240 })
arm(p, 'rivetDriver', [{ id: 'tether', stacks: 1 }])
npc(w, 'brute', 13, 5)
npc(w, 'brute', 14, 8)
for (const [x, y] of [[12, 3], [16, 6], [13, 10]] as const) npc(w, 'sporeling', x, y)
save('hurt-one', w)
