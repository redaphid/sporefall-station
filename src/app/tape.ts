// What has just happened, always at hand: a copy of the world every second and every
// command since (debug/stateLink.ts). A link takes the last second of it, the end of a
// run the last eight (lastSeconds.ts).

import { StateRing } from '../debug/stateLink'
import type { InputCmd } from '../game/types'
import type { World } from '../game/world'
import { filmOf, REEL_TICKS, type Film } from './lastSeconds'

export interface Tape {
  /** The history of the world as it is now, and not of one it has replaced. */
  readonly ring: StateRing
  /** Call after every live tick, or with what a link pressed in a tick that it played
   * itself. */
  afterTick(replayed?: ReadonlyMap<number, InputCmd>): void
  /** The end of this run, once it has one and there is enough of it to show. */
  readonly film: Film | undefined
}

export interface Taped {
  readonly world: World
  onTickInputs?: (inputs: Map<number, InputCmd>) => void
}

export const createTape = (host: Taped): Tape => {
  let ring = new StateRing(host.world, undefined, REEL_TICKS)
  // ORDER MATTERS, and getting it wrong is exactly the bug a link is built to catch.
  // `onTickInputs` fires BEFORE `tickWorld`, so it can only STASH the composed
  // slot→command map — the ground-truth input the world is a pure function of. The ring
  // is fed AFTER the tick, because a checkpoint taken pre-tick is misaligned by one tick
  // against the inputs recorded alongside it, and a replay from it drifts.
  let pending: ReadonlyMap<number, InputCmd> | undefined
  host.onTickInputs = (inputs) => {
    pending = new Map([...inputs].map(([slot, cmd]) => [slot, { ...cmd }]))
  }
  // New Seed / play-again REPLACES the world object; the buffered history then
  // belongs to a world that no longer exists, so start the ring over.
  let seen = host.world
  /** Every seat that has done anything in this run. */
  const crew = new Set<number>()
  /** True: the ring begins with the world as it stands now. */
  const rebind = (): boolean => {
    if (host.world === seen) return false
    seen = host.world
    ring = new StateRing(seen, undefined, REEL_TICKS)
    crew.clear()
    return true
  }
  let film: Film | undefined
  let ended = false
  return {
    get ring() {
      rebind()
      return ring
    },
    afterTick(replayed) {
      const inputs = replayed ?? pending
      pending = undefined
      // A new run's first tick is over by now, and is in the copy it begins with.
      if (!rebind() && inputs) ring.observe(host.world, inputs)
      for (const slot of inputs?.keys() ?? []) crew.add(slot)
      if (host.world.gameOver === ended) return
      ended = host.world.gameOver
      film = ended ? filmOf(ring, host.world, crew.size) : undefined
    },
    get film() {
      return film
    },
  }
}
