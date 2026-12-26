// what-got-you: a small room, a brute, a mite and a cinder husk, and no way
// this ends well. Stand still and lose; the screen that comes up says who did it.
import { arm, npc, room, save, stage } from './lib.mts'

const rows = room(16, 10, 7, 5).rows
const { w, p } = stage(rows, { hp: 168 })
arm(p, 'rivetDriver', [])
for (const [who, x, y] of [['brute', 11, 5], ['sporeling', 4, 2], ['cinder', 9, 3]] as const) {
  const e = npc(w, who, x, y)
  e.ai!.mode = 'aggro' // introductions were made before you came in
  e.ai!.targetId = p.id
  e.ai!.lastKnownTargetPos = { ...p.pos }
  e.ai!.faction = 'neutral' // and they have agreed not to argue over you
}
save('what-got-you', w)
