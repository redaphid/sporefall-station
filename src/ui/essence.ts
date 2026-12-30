// What sank here, five words at a time (docs/LORE.md, "story in sub-second fragments").
//
// Most of what lies on the floor keeps this to itself until somebody holds a finger on
// it. The rare ones say it out loud, once: the station remembers, and does not repeat
// itself. Nobody has to read it to play. Whoever reads them all knows what happened.

import type { RenderView } from '../app/session'
import { MODS, type ModDef } from '../game/data/mods'

export const ESSENCE_OF = 'essence of'
/** Quieter than anything that helps you play. */
export const ESSENCE_LOOK = 'color:#cfe3dc;font:italic 500 13px/1.35 system-ui;opacity:.92;text-wrap:balance'
/** What the line adds to the time the find itself stands there. */
export const ESSENCE_MS = 1000

export const essenceLine = (mod: ModDef): string => `${ESSENCE_OF}: ${mod.essence}`

export interface Essences {
  /** What to whisper under a find, or nothing: a common thing, or one heard this run. */
  of(view: Pick<RenderView, 'runEpoch'>, modId: string): string | undefined
}

export const createEssences = (): Essences => {
  let run: number | undefined
  const heard = new Set<string>()
  return {
    of(view, modId) {
      if (view.runEpoch !== run) {
        run = view.runEpoch
        heard.clear()
      }
      const mod = MODS[modId]
      if (!mod?.essence || mod.rarity === 'common' || heard.has(modId)) return undefined
      heard.add(modId)
      return essenceLine(mod)
    },
  }
}
