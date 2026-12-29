// The gun as it was before the card that is on it now.
//
// The rules put a found card on the gun and say so in the same breath, so by the time
// anybody reads the news the old gun is gone. A guest hears the two apart, the news with
// the picture and the gun in a letter of its own, and nobody knows which comes first.
// So each screen keeps in mind what was on the guns a moment ago.

import type { RenderView } from '../app/session'
import type { Entity } from '../game/entity'
import type { WeaponDef } from '../game/data/items'
import { SIM_RATE } from '../game/types'
import { draftLoadout, type DraftLoadout } from '../game/systems/draft'
import { withPick } from '../game/systems/modEffect'

type Mods = { id: string; stacks: number }[]

/** The news of a card and the gun with the card on it are never further apart than this. */
export const APART_TICKS = 2 * SIM_RATE

export interface GunMemory {
  /** Every frame, before its news is read. */
  look(view: Pick<RenderView, 'entities' | 'tick' | 'runEpoch'>): void
  /** The gun `modId` was put on, as it was before. Ask once for every card that went on one,
   * in the order they are told. Undefined where that gun was never seen. */
  before(who: Entity, modId: string): DraftLoadout | undefined
}

interface Known {
  weapon: string
  mods: Mods
  /** On the gun already, and who told of it is still to come. */
  steps: { from: Mods; gained: Map<string, number>; told: string[]; tick: number }[]
  /** Told, and not on the gun yet. */
  owed: { modId: string; tick: number }[]
  /** Met on this very frame: what it had before is anybody's guess. */
  met: number
}

const copy = (mods: readonly { id: string; stacks: number }[]): Mods => mods.map(({ id, stacks }) => ({ id, stacks }))
const alike = (a: Mods, b: Mods): boolean => a.length === b.length && a.every((m, i) => m.id === b[i].id && m.stacks === b[i].stacks)
const stacksOf = (mods: Mods, id: string): number => mods.find((m) => m.id === id)?.stacks ?? 0
const withAll = (weapon: WeaponDef, mods: Mods, ids: readonly string[]): Mods => ids.reduce((list, id) => withPick(weapon, list, id), copy(mods))

export const createGunMemory = (): GunMemory => {
  let run = NaN
  let looks = 0
  let at = 0
  const guns = new Map<number, Known>()
  return {
    look({ entities, tick, runEpoch }) {
      if (runEpoch !== run) guns.clear()
      run = runEpoch
      looks++
      for (const e of entities) {
        if (!e.playerCtl) continue
        const gun = draftLoadout(e)
        const known = guns.get(e.id)
        if (!gun) guns.delete(e.id)
        else if (known?.weapon !== gun.weapon.id) guns.set(e.id, { weapon: gun.weapon.id, mods: copy(gun.mods), steps: [], owed: [], met: looks })
        else {
          known.steps = known.steps.filter((s) => tick - s.tick < APART_TICKS)
          known.owed = known.owed.filter((o) => tick - o.tick < APART_TICKS)
          const now = copy(gun.mods)
          if (alike(known.mods, now)) continue
          const gained = new Map(now.map((m) => [m.id, m.stacks - stacksOf(known.mods, m.id)]))
          const told: string[] = []
          known.owed = known.owed.filter(({ modId }) => {
            const here = told.filter((id) => id === modId).length < (gained.get(modId) ?? 0)
            if (here) told.push(modId)
            return !here
          })
          known.steps.push({ from: known.mods, gained, told, tick })
          known.mods = now
        }
      }
      at = tick
    },
    before(who, modId) {
      const known = guns.get(who.id)
      if (!known || known.met === looks) return undefined
      const { weapon } = draftLoadout(who)!
      const step = known.steps.find((s) => s.told.filter((id) => id === modId).length < (s.gained.get(modId) ?? 0))
      const mods = step ? withAll(weapon, step.from, step.told) : withAll(weapon, known.mods, known.owed.map((o) => o.modId))
      if (step) step.told.push(modId)
      else known.owed.push({ modId, tick: at })
      return { weapon, mods }
    },
  }
}
