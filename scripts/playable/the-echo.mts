// the-echo: a bare hold with four pillars, and something at the far end that was a crew
// once. It answers everything you do to it, a little better every time.
import { spawnEcho } from '../../src/game/systems/bosses'
import { room, save, stage } from './lib.mts'

const rows = room(26, 19, 6, 9).fill(9, 4, 10, 5, '#').fill(9, 13, 10, 14, '#').fill(16, 4, 17, 5, '#').fill(16, 13, 17, 14, '#').rows
const { w } = stage(rows, { hp: 240 })
spawnEcho(w, 19.5, 9.5).facing = Math.PI
save('the-echo', w)
