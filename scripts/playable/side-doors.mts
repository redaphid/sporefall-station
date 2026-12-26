// side-doors: three doorways in one long line, side on, and a brood behind you.
// Your boots start level with the middle of the first. Hold right and you are through all
// three; turn round in the last room and they come back down the line one at a time.
import { CHAR_FOOT_OFFSET } from '../../src/render/anim'
import { Sketch, arm, npc, save, stage } from './lib.mts'

const ROW = 4
const rows = new Sketch(30, 9, '#')
  .fill(1, 1, 8, 7, '.').fill(10, 1, 14, 7, '.').fill(16, 1, 20, 7, '.').fill(22, 1, 28, 7, '.')
  .put(9, ROW, '.').put(15, ROW, '.').put(21, ROW, '.')
  .put(6, ROW, '@').rows
const { w, p } = stage(rows, { hp: 400 })
p.pos.y = p.prevPos.y = ROW + 0.5 - CHAR_FOOT_OFFSET // the boots, not the body, are what you line up
p.facing = 0
arm(p, 'rivetDriver', [])
for (const x of [1, 2, 3]) {
  const e = npc(w, 'sporeling', x, ROW)
  e.pos.y = e.prevPos.y = p.pos.y
  e.ai!.mode = 'aggro' // it has your scent already
  e.ai!.targetId = p.id
  e.ai!.lastKnownTargetPos = { ...p.pos }
  e.ai!.sightRange = 24
}
save('side-doors', w)
