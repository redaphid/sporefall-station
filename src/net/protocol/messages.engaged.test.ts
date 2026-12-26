// An NPC that is after somebody (`ai.mode === 'aggro'`) says so in the
// snapshot's rolling bit, which no NPC used: a co-op client sees the hand go for
// the gun, and no record grows by a byte.

import { describe, expect, it } from 'vitest'
import { NPCS } from '../../game/data/npcs'
import { makeEntity, type AiMode, type Entity } from '../../game/entity'
import { shownAttack } from '../../game/systems/attackPhases'
import { applyWireEntity, ARCHETYPES, decodeSnapshot, encodeSnapshot, kindOf, toWireEntity, type WireEntity } from './messages'

const MODES: AiMode[] = ['idle', 'wander', 'patrol', 'aggro', 'flee', 'seek', 'sleep', 'perform']

const host = (mode: AiMode, archetype = 'drowner'): Entity => {
  const e = makeEntity('npc', archetype, 10, 12)
  e.id = 7
  e.ai = { mode, thinkAt: 0 } as Entity['ai']
  return e
}
/** Through the real codec, as a client would get it. */
const ship = (e: Entity): { we: WireEntity; bytes: number } => {
  const bytes = encodeSnapshot({ tick: 1, floor: 1, alarm: 0, epoch: 0, lastInputSeq: 0, entities: [toWireEntity(e, 510)] })
  return { we: decodeSnapshot(bytes).entities[0], bytes: bytes.length }
}

describe('who is after somebody, on the wire', () => {
  it('arrives for a body that is, and for no other mood', () => {
    for (const mode of MODES) expect(applyWireEntity(undefined, ship(host(mode)).we, 90).engagedShown, mode).toBe(mode === 'aggro' ? true : undefined)
  })

  it('costs nothing: the record is the same size in every mood', () => {
    expect(new Set(MODES.map((m) => ship(host(m)).bytes)).size).toBe(1)
  })

  it('comes and goes with the mood, and leaves no field behind', () => {
    let c: Entity | undefined
    const at = (mode: AiMode): Entity => (c = applyWireEntity(c, ship(host(mode)).we, 90))
    expect(at('idle')).not.toHaveProperty('engagedShown')
    expect(at('aggro').engagedShown).toBe(true)
    expect(at('aggro').engagedShown).toBe(true)
    expect(at('flee')).not.toHaveProperty('engagedShown')
  })

  it('sits beside a committed blow and every other flag without disturbing them', () => {
    const P = NPCS.brute.attack!
    for (const phase of ['windup', 'active', 'recover'] as const) {
      const e = host('aggro', 'brute')
      e.ai!.attack = { phase, since: 500, until: 500 + P[phase] }
      e.status = { stun: 3, sleep: 0, hitFlashUntil: 999, cloakUntil: 0 }
      const c = applyWireEntity(undefined, ship(e).we, 90)
      expect(c.engagedShown).toBe(true)
      expect(shownAttack(c)?.phase).toBe(phase)
      expect(c.status).toMatchObject({ stun: 1, sleep: 0, hitFlashUntil: 92, cloakUntil: 0 })
    }
  })

  it('it does not make an enemy tumble', () => {
    expect(applyWireEntity(undefined, ship(host('aggro')).we, 90).playerCtl).toBeUndefined()
  })

  it('ADVERSARIAL: the bit on anything but a creature keeps what it meant', () => {
    for (const archetype of ARCHETYPES) {
      const c = applyWireEntity(undefined, { id: 3, archetype, x: 1, y: 1, facing: 0, hpPct: 1, flags: 0xff }, 5)
      expect(c.engagedShown, archetype).toBe(kindOf(archetype) === 'npc' ? true : undefined)
      if (kindOf(archetype) === 'player') expect(c.playerCtl!.roll).toBeDefined()
    }
    const door = makeEntity('door', 'door', 3, 3, 0.5)
    door.id = 4
    door.door = { open: false, locked: true, lockLevel: 0, sealKind: 'power' }
    const c = applyWireEntity(undefined, ship(door).we, 5)
    expect(c.door).toMatchObject({ locked: true, sealKind: 'power' })
    expect(c).not.toHaveProperty('engagedShown')
  })

  it('an older host says nothing of it: nobody is after anybody, as far as a guest can tell', () => {
    const we: WireEntity = { id: 7, archetype: 'drowner', x: 1, y: 1, facing: 0, hpPct: 1, flags: 0, aiming: true }
    expect(applyWireEntity(undefined, we, 5)).toMatchObject({ aimShown: true })
    expect(applyWireEntity(undefined, we, 5)).not.toHaveProperty('engagedShown')
  })
})
