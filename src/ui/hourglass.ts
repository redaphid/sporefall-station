// How long words stay up. They do not run out while nobody can read them: a menu lies over
// them, or the phone has rung and is somewhere else, with its clock running on all the
// while.
//
// Mara lays hers on its side when she has to go to the door.

/** Words nobody could see for a while stand at least this long when they are seen again:
 * the eye has to find them first. */
export const FIND_AGAIN_MS = 1200
/** An alarm clock that rings so late has been away itself: a phone in a pocket stops them. */
const LATE_MS = 1000

export interface Hourglass {
  /** Calls `then` when the words have been up for `ms`. Returns the way to call it off. */
  after(ms: number, then: () => void): () => void
  /** Once for every frame: does a menu lie over the words? */
  frame(covered: boolean): void
}

interface Sand {
  due: number
  then: () => void
  /** Not while it waits to be seen. */
  run?: ReturnType<typeof setTimeout>
}

export const createHourglass = (): Hourglass => {
  const all = new Set<Sand>()
  let covered = false
  const pour = (sand: Sand, ms: number): void => {
    clearTimeout(sand.run)
    sand.due = performance.now() + ms
    sand.run = setTimeout(() => {
      sand.run = undefined
      if (covered || document.hidden || performance.now() - sand.due > LATE_MS) return
      all.delete(sand)
      sand.then()
    }, ms)
  }
  return {
    after(ms, then) {
      if (ms === Infinity) return () => {}
      const sand: Sand = { due: 0, then }
      all.add(sand)
      pour(sand, ms)
      return () => {
        clearTimeout(sand.run)
        all.delete(sand)
      }
    },
    frame(now) {
      const back = covered && !now
      covered = now
      if (now) return
      for (const sand of all) if (back || !sand.run) pour(sand, Math.max(FIND_AGAIN_MS, sand.due - performance.now()))
    },
  }
}
