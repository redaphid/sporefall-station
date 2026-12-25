// The card on a door is a promise. Someone reads "use starts the pick", stands
// still in the open for two seconds, and nothing was ever going to happen.
//
// So press Use on real doors and hold each card to what the station then does.

import { describe, expect, it } from 'vitest'
import type { Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { populateWorld } from '../game/populate'
import { setupFloor } from '../game/systems/missions'
import { emptyInput, type SimEvent } from '../game/types'
import { createWorld, tickWorld, type World } from '../game/world'
import { buildInfoCard, type InfoCard } from './inspectModel'
import { sealHintText } from './sealHintModel'

const rows = (c: InfoCard): Record<string, string> => Object.fromEntries(c.rows.map((r) => [r.label, r.value]))

/** Walk up, read the card, press Use: what the card said, and what came of it. */
const press = (w: World, p: Entity, d: Entity): { card: InfoCard; came: SimEvent[] } => {
  p.pos = { x: d.pos.x + 0.9, y: d.pos.y }
  p.prevPos = { ...p.pos }
  delete p.playerCtl!.channel
  const card = buildInfoCard(d, { selfId: p.id, self: p }, (archetype) => archetype)
  tickWorld(w, new Map([[0, emptyInput()]]))
  tickWorld(w, new Map([[0, { ...emptyInput(), interact: true }]]))
  return { card, came: w.events.filter((e) => 'byId' in e && e.byId === p.id) }
}

/** A real floor with nobody else awake in it. */
const quietFloor = (seed: number, floor: number): { w: World; p: Entity } => {
  const w = createWorld(seed, floor, 'casual')
  populateWorld(w)
  setupFloor(w)
  for (const e of w.entities) if (e.ai) e.ai.dormant = true
  const p = spawnPlayer(w, 0, w.level.spawn.x, w.level.spawn.y)
  p.health!.max = p.health!.hp = 1e6
  return { w, p }
}

describe('the card on a door says what Use will really do', () => {
  it('every locked door on eight floors: a pick time if, and only if, Use starts a pick', () => {
    const met = new Set<string>()
    for (const [seed, floor] of [[1, 1], [2, 2], [2, 3], [3, 3], [4, 3], [5, 3], [6, 3], [7, 3]]) {
      const { w, p } = quietFloor(seed, floor)
      for (const d of w.entities.filter((e) => e.door && !e.door.open && (e.door.locked || e.door.overgrown))) {
        const { card, came } = press(w, p, d)
        const say = `${seed}/${floor} door ${d.id} ${JSON.stringify(d.door)}`
        const denied = came.find((e) => e.type === 'sealDenied')
        const picks = came.some((e) => e.type === 'pickStart')
        expect(picks || !!denied, `${say}: the press did nothing at all`).toBe(true)
        expect(rows(card)['Pick time'] !== undefined, say).toBe(picks)
        expect(/pick/i.test(card.tagline!), say).toBe(picks)
        // Refused: the card already said what the refusal will.
        if (denied?.type === 'sealDenied') expect(card.tagline, say).toBe(sealHintText(denied.sealKind, (a) => a, d.door!.keyId))
        met.add(denied?.type === 'sealDenied' ? denied.sealKind : 'pick')
      }
    }
    expect([...met].sort()).toEqual(['keycard', 'overgrown', 'pick', 'power'])
  })

  it('the right keycard in the pocket: the card says so, and Use opens it', () => {
    const { w, p } = quietFloor(2, 3)
    const d = w.entities.find((e) => e.door?.sealKind === 'keycard')!
    const { keyId } = d.door!
    p.loadout!.inventory.push({ itemId: 'keycard.wing99', qty: 1 })
    expect(buildInfoCard(d, { self: p }).tagline, 'somebody else`s card').toMatch(/^Sealed\. Find/)
    p.loadout!.inventory.push({ itemId: keyId!, qty: 1 })
    const { card } = press(w, p, d)
    expect(card.tagline).toBe('Sealed. Your keycard opens it')
    expect([d.door!.open, d.door!.locked]).toEqual([true, false])
    expect(buildInfoCard(d, { self: p }).tagline).toBe('Walk on through')
  })

  it('a hatch that wants the power cut is not talked round by a keycard', () => {
    const { w, p } = quietFloor(7, 3)
    const d = w.entities.find((e) => e.door?.sealKind === 'power')!
    p.loadout!.inventory.push({ itemId: 'keycard', qty: 1 })
    const { card, came } = press(w, p, d)
    expect(card.tagline).toMatch(/^Sealed\. Hack or shoot the generator/)
    expect(came).toContainEqual({ type: 'sealDenied', entityId: d.id, byId: p.id, sealKind: 'power' })
  })

  it('names the state, not a lock level nobody can pick', () => {
    const { w } = quietFloor(4, 3)
    const d = w.entities.find((e) => e.door?.overgrown)!
    expect(rows(buildInfoCard(d)).Door).toBe('Overgrown')
    Object.assign(d.door!, { overgrown: false, sealKind: 'power' })
    expect(rows(buildInfoCard(d)).Door).toBe('Sealed')
    // The growth burnt off and the lock with it: a door again.
    Object.assign(d.door!, { sealKind: undefined, locked: false })
    expect(rows(buildInfoCard(d)).Door).toBe('Closed')
    expect(buildInfoCard(d).tagline).toBe('Closed — opens on use')
  })
})
