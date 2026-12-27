// Draw src/game/__fixtures__/bunker-salvage.json: a strongroom on an empty causeway,
// the canister in its innermost chamber, and three locked doors in between. The player
// stands before the first of them. Backs e2e/lockpick-progression.mjs and
// src/input/bunkerSalvage.test.ts, which play the same script on it.
//
// The rows are drawn here, not generated. This used to be whatever seed 7 made of
// floor 3, until the generator learned to build something else there and the script
// went on picking a lock that was no longer in the wall.
//
// Usage: pnpm exec tsx scripts/test/gen-bunker-salvage-fixture.mts
import { makeEntity } from '../../src/game/entity'
import { levelFromJson } from '../../src/game/levelgen/levelText'
import { spawnPlayer } from '../../src/game/player'
import { spawnNpc } from '../../src/game/populate'
import { spawnObject } from '../../src/game/systems/objects'
import { addEntity, worldFromState } from '../../src/game/world'
import { placeDoor, Sketch, writeSave } from '../saves/lib.mts'

const s = new Sketch(36, 24, ':')
s.fill(0, 0, 35, 0, '#').fill(0, 23, 35, 23, '#').fill(0, 0, 0, 23, '#').fill(35, 0, 35, 23, '#')
s.fill(3, 3, 21, 18, '#').fill(5, 5, 19, 16, '%') // two walls thick, and a band to walk round inside
s.fill(7, 7, 17, 14, '#').fill(8, 8, 16, 13, '+') // the chamber
s.fill(19, 10, 19, 12, '#') // the airlock: a door, one tile, a door
s.fill(19, 11, 21, 11, '%')
s.put(7, 13, '%') // and the chamber's own, on the far side
s.put(33, 3, 'E')

const w = worldFromState({
  seed: 7,
  floor: 3,
  level: levelFromJson({
    rows: s.rows,
    spawn: { x: 24.7, y: 11.5 },
    buildings: [
      {
        rect: { x: 3, y: 3, w: 19, h: 16 },
        rooms: [{ x: 5, y: 5, w: 15, h: 12 }, { x: 8, y: 8, w: 9, h: 6 }],
        doors: [{ x: 21, y: 11 }, { x: 19, y: 11 }, { x: 7, y: 13 }],
        role: 'medbay',
        poi: 'bunker',
        objectiveRoom: { x: 8, y: 8, w: 9, h: 6 },
      },
    ],
  }),
})

for (const { x, y } of w.level.buildings[0].doors) placeDoor(w, x, y, { locked: true, lockLevel: 2 })
const chamber = w.entities[w.entities.length - 1]
chamber.door!.objectiveGate = true

const canister = makeEntity('pickup', 'pickup.canister', 12.5, 11, 0.3)
canister.pickup = { itemId: 'canister', qty: 1 }
addEntity(w, canister)
w.mission = { template: 'steal', targetEntityId: canister.id, targetBuilding: 0, objectiveDoorId: chamber.id, complete: false, exitUnlocked: false, description: 'Extract the specimen canister from the infirmary' }

for (const [kind, tx, ty] of [['cabinet', 9, 8], ['bench', 15, 8], ['crate', 6, 5], ['crate', 18, 5], ['crate', 27, 6], ['barrel', 28, 17]] as const) spawnObject(w, kind, tx, ty)
// The night shift. They sleep through everything but a wound: this is about the doors.
for (const [x, y] of [[9.5, 5.5], [15.5, 5.5]]) spawnNpc(w, 'mutant', x, y).status!.sleep = 100_000

const p = spawnPlayer(w, 0, w.level.spawn.x, w.level.spawn.y)
p.facing = Math.PI

writeSave('bunker-salvage', w)
console.log(s.rows.join('\n'))
