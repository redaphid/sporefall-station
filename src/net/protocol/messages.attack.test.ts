// The phase of an NPC's committed blow (game/systems/attackPhases.ts) rides in
// the snapshot's two door flag bits, which no NPC used: a co-op client sees the
// wind-up, and no record grows by a byte.

import { describe, expect, it } from 'vitest'
import { NPCS } from '../../game/data/npcs'
import { makeEntity, type AttackPhase, type Entity } from '../../game/entity'
import { shownAttack } from '../../game/systems/attackPhases'
import { applyWireEntity, ARCHETYPES, decodeSnapshot, encodeSnapshot, kindOf, toWireEntity, type WireEntity } from './messages'

const P = NPCS.brute.attack!
const PHASES: (AttackPhase | undefined)[] = [undefined, 'windup', 'active', 'recover']

const host = (phase?: AttackPhase, archetype = 'brute'): Entity => {
  const e = makeEntity('npc', archetype, 10, 12)
  e.id = 7
  e.ai = { mode: 'aggro', thinkAt: 0 } as Entity['ai']
  if (phase) e.ai!.attack = { phase, since: 500, until: 500 + P[phase] }
  return e
}
/** Through the real codec, as a client would get it. */
const ship = (e: Entity): { we: WireEntity; bytes: number } => {
  const bytes = encodeSnapshot({ tick: 1, floor: 1, alarm: 0, epoch: 0, lastInputSeq: 0, entities: [toWireEntity(e, 510)] })
  return { we: decodeSnapshot(bytes).entities[0], bytes: bytes.length }
}

describe('committed blow on the wire', () => {
  it('every phase arrives, named, on the client clock', () => {
    for (const phase of PHASES) {
      const c = applyWireEntity(undefined, ship(host(phase)).we, 90)
      expect(shownAttack(c)).toEqual(phase && { phase, since: 90, until: 90 + P[phase] })
    }
  })

  it('costs nothing: the record is the same size in every phase', () => {
    expect(new Set(PHASES.map((p) => ship(host(p)).bytes)).size).toBe(1)
  })

  it('a phase restated keeps its start; a new one restarts the clock; none clears it', () => {
    let c: Entity | undefined
    const at = (tick: number, phase?: AttackPhase): Entity => (c = applyWireEntity(c, ship(host(phase)).we, tick))
    expect(at(30, 'windup').attackShown!.since).toBe(30)
    expect(at(33, 'windup').attackShown!.since).toBe(30)
    expect(at(48, 'windup').attackShown!.since).toBe(30)
    expect(at(51, 'active').attackShown).toMatchObject({ phase: 'active', since: 51 })
    expect(at(54, 'recover').attackShown).toMatchObject({ phase: 'recover', since: 54 })
    expect(at(57)).not.toHaveProperty('attackShown')
  })

  it('sits beside the other flags without disturbing them', () => {
    for (const phase of PHASES) {
      const e = host(phase)
      e.status = { stun: 3, sleep: 0, hitFlashUntil: 999, cloakUntil: 0 }
      const c = applyWireEntity(undefined, ship(e).we, 90)
      expect(shownAttack(c)?.phase).toBe(phase)
      expect(c.status).toMatchObject({ stun: 1, sleep: 0, hitFlashUntil: 92 })
      expect(c.door).toBeUndefined()
    }
  })

  it('ADVERSARIAL: the bits on anything that does not commit mean nothing', () => {
    for (const archetype of ARCHETYPES) {
      if (NPCS[archetype]?.attack) continue
      const we: WireEntity = { id: 3, archetype, x: 1, y: 1, facing: 0, hpPct: 1, flags: 0xff }
      const c = applyWireEntity(undefined, we, 5)
      expect(shownAttack(c), archetype).toBeUndefined()
      if (kindOf(archetype) === 'door') expect(c.door).toMatchObject({ open: true, locked: true })
    }
  })

  it('a door still ships its own two bits', () => {
    for (const [open, locked] of [[true, false], [false, true], [true, true], [false, false]]) {
      const d = makeEntity('door', 'door', 3, 3, 0.5)
      d.id = 4
      d.door = { open, locked, lockLevel: 2 }
      const c = applyWireEntity(undefined, ship(d).we, 5)
      expect(c.door).toEqual({ open, locked, lockLevel: 2 })
      expect(c.attackShown).toBeUndefined()
    }
  })
})
