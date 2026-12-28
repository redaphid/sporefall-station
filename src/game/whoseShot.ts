// Whose shot is that? The sim never asks: a round hits the first body in its way
// but its shooter and the shooter's own squad. So every round the station fires
// can hurt you, whatever it was aimed at, and that is the one thing a player has
// to read off it before it lands. A friend's round can hurt you too. It is still a
// friend's, and says so: they will be sorry, and nothing else out there will.

import type { Entity } from './entity'
import type { EntityId } from './types'

/** Did something other than a player fire this round? `find` looks its shooter up
 * by id. One that is not there any more died with the round in the air, and only
 * the station's own are swept off the floor: a player goes down and stays. A
 * guest's round names no shooter, and says what the host told it. */
export const isFoeRound = (e: Entity, find: (id: EntityId) => Entity | undefined): boolean => {
  if (e.kind !== 'projectile') return false
  const by = e.projectile?.ownerId
  return by ? find(by)?.kind !== 'player' : e.foeShown === true
}
