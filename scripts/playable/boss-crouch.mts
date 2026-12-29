// boss-crouch: the Mireclaw Alpha across a bare hold, awake and on its way. It used to
// strike the tick it arrived. Now it crouches, marks the floor it means to cross, and
// goes there whether or not you are still in it.
import { npc, room, save, stage } from './lib.mts'

const rows = room(26, 19, 6, 9).fill(9, 4, 10, 5, '#').fill(9, 13, 10, 14, '#').rows
const { w } = stage(rows, { hp: 240 })
const alpha = npc(w, 'boss', 18, 9)
alpha.facing = Math.PI
save('boss-crouch', w)
