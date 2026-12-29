// Who has just fired, and what with. Nothing in the news says so: the sim has no word
// for a shot. The sign is the one the pose goes by (animTracker.ts), a cooldown that
// rose, or for a guest the host's word that the body struck.

import type { RenderView } from '../app/session'
import type { Entity } from '../game/entity'
import type { EntityId } from '../game/types'
import { hasVoice } from './gunVoices'

export interface Shot {
  type: 'shot'
  entityId: EntityId
  gun: string
  x: number
  y: number
}

/** As near as this to a new grenade, in tiles, and its cooldown rose for the throw. */
const AN_ARM = 1.5

export const createShots = () => {
  let was = new Map<EntityId, { cooldown: number; struck: number | undefined }>()
  let known = new Set<EntityId>()
  /** Once per tick of the world. */
  return (view: Pick<RenderView, 'entities'>): Shot[] => {
    const now: typeof was = new Map()
    const air = new Set<EntityId>()
    const thrown: Entity[] = []
    const fired: Shot[] = []
    for (const e of view.entities) {
      if (e.kind === 'projectile' && e.archetype !== 'projectile') {
        air.add(e.id)
        if (!known.has(e.id)) thrown.push(e)
      }
    }
    for (const e of view.entities) {
      if (!e.combat) continue
      const { cooldown, weapon } = e.combat
      now.set(e.id, { cooldown, struck: e.struckShown })
      const before = was.get(e.id)
      if (!before || e.dead || !hasVoice(weapon)) continue
      if (!(cooldown > before.cooldown || (e.struckShown !== undefined && e.struckShown !== before.struck))) continue
      if (thrown.some((g) => (g.projectile?.ownerId || e.id) === e.id && Math.hypot(g.pos.x - e.pos.x, g.pos.y - e.pos.y) < AN_ARM)) continue
      fired.push({ type: 'shot', entityId: e.id, gun: weapon, x: e.pos.x, y: e.pos.y })
    }
    was = now
    known = air
    return fired
  }
}
