// The snapshot's sparse STRIKE trailer: which records struck or fired since the
// last snapshot, the one sign of an attack a co-op client gets.

import { describe, expect, it } from 'vitest'
import { applyWireEntity, decodeSnapshot, encodeSnapshot, type WireEntity, type WireSnapshot } from './messages'

const npc = (id: number, extra: Partial<WireEntity> = {}): WireEntity => ({ id, archetype: 'drowner', x: 10 + id, y: 12, facing: 0, hpPct: 1, flags: 0, ...extra })
const snap = (entities: WireEntity[]): WireSnapshot => ({ tick: 900, floor: 2, alarm: 0, epoch: 0, lastInputSeq: 7, entities })
const strikers = (s: WireSnapshot): number[] => s.entities.filter((e) => e.struck).map((e) => e.id)
const extras = (s: WireSnapshot) => s.entities.map((e) => ({ s: e.statuses, a: e.activity, aim: e.aiming, hit: e.struck }))

describe('snapshot strike trailer', () => {
  it('costs nothing while nobody strikes', () => {
    const quiet = snap(Array.from({ length: 48 }, (_, i) => npc(i + 1)))
    expect(encodeSnapshot(quiet).length).toBe(11 + 48 * 10)
    const aimed = snap([npc(1, { aiming: true }), npc(2)])
    expect(encodeSnapshot(aimed).length).toBe(11 + 20 + 1 + 1 + 2)
  })

  it('costs its count and a byte per striker beside an aim trailer, and three empty counts more alone', () => {
    const aimed = [npc(1, { aiming: true }), npc(2), npc(3)]
    const both = aimed.map((e, i) => (i > 0 ? { ...e, struck: true as const } : e))
    expect(encodeSnapshot(snap(both)).length - encodeSnapshot(snap(aimed)).length).toBe(1 + 2)
    expect(encodeSnapshot(snap([npc(1, { struck: true })])).length - encodeSnapshot(snap([npc(1)])).length).toBe(3 + 1 + 1)
  })

  it('round-trips beside every mix of the other trailers, on the right records', () => {
    const parts: Partial<WireEntity>[] = [{ statuses: ['frozen'] }, { activity: { kind: 'cards', playing: true } }, { aiming: true }, { struck: true }]
    for (let mask = 0; mask < 16; mask++) {
      const on = parts.filter((_, i) => mask & (1 << i))
      const s = snap([npc(1), ...on.map((p, i) => npc(i + 2, p)), npc(40, Object.assign({}, ...on))])
      const back = decodeSnapshot(encodeSnapshot(s))
      expect(extras(back)).toEqual(extras(s))
    }
  })

  it('ADVERSARIAL: cut anywhere, it marks only strikers it really carries and never throws', () => {
    const s = snap([npc(1, { struck: true }), npc(2, { aiming: true }), npc(3, { struck: true })])
    const bytes = encodeSnapshot(s)
    for (let n = bytes.length - 1; n >= 11 + 30; n--) {
      const cut = decodeSnapshot(bytes.slice(0, n))
      for (const id of strikers(cut)) expect([1, 3]).toContain(id)
    }
    const wild = bytes.slice()
    wild[wild.length - 1] = 200 // a record that is not there
    expect(strikers(decodeSnapshot(wild))).toEqual([1])
  })

  it('stamps the mirrored body with the tick it was heard on, and leaves the stamp alone after', () => {
    const e = applyWireEntity(undefined, npc(1), 50)
    expect(e.struckShown).toBeUndefined()
    applyWireEntity(e, npc(1, { struck: true }), 53)
    applyWireEntity(e, npc(1), 56)
    expect(e.struckShown).toBe(53)
    applyWireEntity(e, npc(1, { struck: true }), 59)
    expect(e.struckShown).toBe(59)
  })
})
