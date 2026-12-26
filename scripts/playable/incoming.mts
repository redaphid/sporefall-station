// incoming: a cargo hall and two siege guns. The far one can see you. The near
// one is behind a wall and cannot, but it is told where to aim, and a shell goes
// over a wall as if it were not there.
import { membersOf, spawnRaid } from '../../src/game/systems/groups'
import { arm, room, save, stage } from './lib.mts'

const rows = room(30, 17, 8, 8)
  .fill(13, 7, 13, 13, '#').rows
const { w, p } = stage(rows, { hp: 240 })
w.floor = 4
p.health!.iframes = 0 // no landing grace: the first ring must mean what it says
arm(p, 'rivetDriver', [])
const g = spawnRaid(w, 'siege', { x: 18.5, y: 5.5 }, p, ['artillery', 'artillery'])
const posts = [
  [17.5, 4.5],
  [16.5, 10.5],
] as const
membersOf(w, g.id).forEach((gun, i) => {
  gun.pos = { x: posts[i][0], y: posts[i][1] }
  gun.facing = Math.PI
  gun.ai!.lobAt = 40 + i * 16 // the second while the first is in the air
})
save('incoming', w)
