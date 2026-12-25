// Everyone on the guest's phone, checked against the host's: whose body it is,
// what it holds and when it struck. Real sessions, real framing, and a link that
// is by turns good, slow, cut and handed to somebody new.

import { describe, expect, it } from 'vitest'
import { NPCS } from '../game/data/npcs'
import type { Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { populateWorld, spawnNpc } from '../game/populate'
import { nextFloor, setupFloor } from '../game/systems/missions'
import { arm, walledRoom, worldFromRows } from '../game/testkit'
import { createWorld, type World } from '../game/world'
import { emptyInput, type InputCmd } from '../game/types'
import { encodeJson } from '../net/framing/codec'
import type { RosterLine } from '../net/protocol/roster'
import { MsgType } from '../net/types'
import { coopRig, type CoopRig, type CoopRigOptions } from './earshotTestkit'
import { netGuest, wire } from './netGuestTestkit'

const immortal = (e: Entity): void => void (e.health!.hp = e.health!.max = 1e6)

/** A full station floor, its crew armed by the seed's own dice. */
const station = (seed: number): World => {
  const w = createWorld(seed, 1)
  populateWorld(w)
  setupFloor(w)
  return w
}

/** A guard room: one of everything that carries something. */
const guardRoom = (): World => {
  const w = worldFromRows(walledRoom(20, 12), { seed: 5 })
  for (const [i, [who, weapon]] of ([['mutant', 'scatterFunnel'], ['acolyte'], ['drowner'], ['breacher', 'sparkCoil'], ['brute'], ['gloamhound']] as const).entries()) {
    const e = spawnNpc(w, who, 12.5, 1.5 + i * 1.5)
    if (weapon) arm(e, weapon)
    immortal(e)
  }
  return w
}

/** What the guest has wrong about the bodies it is shown. */
const wrong = (rig: CoopRig): string[] => {
  const out: string[] = []
  const host = rig.hostSession.world.byId
  for (const m of rig.guestSession.peekView().entities) {
    const e = host.get(m.id)
    if (!e) continue
    if (m.combat?.weapon !== e.combat?.weapon) out.push(`${e.archetype} ${e.id}: ${e.combat?.weapon}, not ${m.combat?.weapon}`)
    if (m.playerCtl?.playerId !== e.playerCtl?.playerId) out.push(`player ${e.playerCtl?.playerId}, not ${m.playerCtl?.playerId}`)
  }
  return out
}
const armed = (rig: CoopRig): number => rig.guestSession.peekView().entities.filter((e) => e.combat).length

const rigOf = async (opts: CoopRigOptions = {}): Promise<CoopRig> => {
  const rig = await coopRig({ makeWorld: guardRoom, ...opts })
  for (const e of rig.hostSession.world.entities) if (e.playerCtl) immortal(e)
  return rig
}

/** Has the guest had `id`'s weapon wrong for longer than a snapshot takes? */
const wrongFor = new Map<number, number>()
const wrongLater = (rig: CoopRig, id: number): boolean => {
  const now = rig.guestSession.peekView().entities.find((e) => e.id === id)?.combat?.weapon
  const off = now !== undefined && now !== rig.hostSession.world.byId.get(id)?.combat?.weapon
  wrongFor.set(id, off ? (wrongFor.get(id) ?? 0) + 1 : 0)
  return wrongFor.get(id)! > 8
}

/** The roster messages the host sends from here on. */
const countRosters = (rig: CoopRig): (() => number) => {
  let n = 0
  const inside = rig.guestSession as unknown as { roster: { hear: (m: unknown) => void } }
  const hear = inside.roster.hear
  inside.roster.hear = (m) => (n++, hear(m))
  return () => n
}

describe('who is who and who holds what, on a guest', () => {
  it('every body in view, across twelve stations', async () => {
    let seen = 0
    let odd = 0
    for (let seed = 1; seed <= 12; seed++) {
      const rig = await coopRig({ makeWorld: () => station(seed) })
      const { world } = rig.hostSession
      const me = world.entities.find((e) => e.playerCtl?.playerId === 1)!
      const crew = world.entities.filter((e) => e.ai)
      for (const at of [crew[0], crew[crew.length >> 1], crew[crew.length - 1]]) {
        immortal(me)
        me.pos = { ...at.pos }
        me.prevPos = { ...at.pos }
        await rig.play({ frames: 24 })
        expect(wrong(rig)).toEqual([])
        seen += armed(rig)
        odd += rig.guestSession.peekView().entities.filter((e) => e.kind === 'npc' && e.combat?.weapon !== NPCS[e.archetype]?.weapon).length
      }
    }
    expect(seen).toBeGreaterThan(100)
    expect(odd).toBeGreaterThan(20) // and some of them were not carrying what their kind is issued
  })

  it('tells four friends apart', async () => {
    const rig = await rigOf()
    for (const slot of [2, 5]) spawnPlayer(rig.hostSession.world, slot, 3.5, 3.5 + slot)
    await rig.play({ frames: 30 })
    expect(wrong(rig)).toEqual([])
    const slots = rig.guestSession.peekView().entities.flatMap((e) => (e.playerCtl ? [e.playerCtl.playerId] : []))
    expect(slots.sort()).toEqual([0, 1, 2, 5])
  })

  it('says it once: twenty seconds of nothing new send nothing', async () => {
    const rig = await rigOf()
    // Asleep: a guard on duty wears its weapon out, and that is news.
    for (const e of rig.hostSession.world.entities) if (e.ai) e.status = { stun: 0, sleep: 1e6, hitFlashUntil: 0, cloakUntil: 0 }
    await rig.play({ frames: 30 })
    const sent = countRosters(rig)
    await rig.play({ frames: 60 * 20 })
    expect(sent()).toBe(0)
    arm(rig.hostSession.self, 'frostCondenser')
    await rig.play({ frames: 30 })
    expect(sent()).toBe(1)
    expect(wrong(rig)).toEqual([])
  })

  it('a hound that breaks its last fang is seen to have none', async () => {
    const rig = await rigOf()
    const hound = rig.hostSession.world.entities.find((e) => e.archetype === 'gloamhound')!
    // However long it takes to notice the player and bite through one of them.
    for (let s = 0; s < 90 && hound.combat?.weapon !== 'fists'; s++) {
      await rig.play({ frames: 60, before: () => expect(wrongLater(rig, hound.id)).toBe(false) })
    }
    await rig.play({ frames: 60 })
    expect(hound.combat?.weapon).toBe('fists')
    expect(wrong(rig)).toEqual([])
  })

  it('over a slow link, frame by frame, nobody is ever shown a weapon they do not hold', async () => {
    const rig = await rigOf()
    const lies: string[] = []
    let asked = 0
    // No weapon changes hands here, so anything but the truth or an empty hand is a lie.
    rig.guest.readers.push(() => {
      asked++
      lies.push(...wrong(rig).filter((l) => !l.includes('not undefined') && !l.includes('not -1')))
    })
    await rig.play({ frames: 300, lag: (i) => 4 + (i % 7), guestDraws: (i) => i % 3 !== 1 })
    expect(asked).toBeGreaterThan(100)
    expect(new Set(lies)).toEqual(new Set())
    expect(wrong(rig)).toEqual([])
  })

  it('a friend who drops out of range and comes back is told again', async () => {
    const rig = await rigOf()
    await rig.play({ frames: 30 })
    await rig.drop()
    arm(rig.hostSession.self, 'cageRam') // while nobody was listening
    await rig.play({ frames: 60 })
    await rig.join()
    await rig.play({ frames: 60 })
    expect(armed(rig)).toBeGreaterThan(5)
    expect(wrong(rig)).toEqual([])
  })

  it('a friend who comes late is told everything', async () => {
    const rig = await rigOf({ late: true })
    await rig.play({ frames: 120 })
    await rig.join()
    await rig.play({ frames: 60 })
    expect(armed(rig)).toBeGreaterThan(5)
    expect(wrong(rig)).toEqual([])
  })

  it('downstairs the ids are dealt again, and so is the list', async () => {
    const rig = await coopRig({ makeWorld: () => station(3) })
    for (let floor = 1; floor < 4; floor++) {
      await rig.play({ frames: 30 })
      nextFloor(rig.hostSession.world)
      await rig.play({ frames: 30 })
      expect(rig.guestSession.peekView().floor).toBe(floor + 1)
      expect(armed(rig)).toBeGreaterThan(1)
      expect(wrong(rig)).toEqual([])
    }
  })

  it('play again, seven times over', async () => {
    const rig = await rigOf()
    for (let i = 0; i < 7; i++) {
      rig.hostSession.restart(40 + i)
      await rig.play({ frames: 30 })
      expect(armed(rig)).toBeGreaterThan(5)
      expect(wrong(rig)).toEqual([])
    }
  })

  it('a list that comes after the bodies dresses them at once, before the next snapshot', async () => {
    const g = await netGuest()
    g.startRun(0)
    g.snap(wire(10, 'mutant'))
    const hands = (): string | undefined => g.session.peekView().entities.find((e) => e.id === 10)?.combat?.weapon
    expect(hands()).toBe(NPCS.mutant.weapon)
    g.deliver(encodeJson(MsgType.Roster, { epoch: 0, floor: 1, bodies: [[10, 'scatterFunnel']] satisfies RosterLine[] }))
    expect(hands()).toBe('scatterFunnel')
  })

  it('a host whose phone died starts at run 0 again: its old list is nobody\'s', async () => {
    const g = await netGuest()
    g.startRun(0)
    g.snap(wire(10, 'mutant'))
    g.deliver(encodeJson(MsgType.Roster, { epoch: 0, floor: 1, bodies: [[10, 'scatterFunnel']] satisfies RosterLine[] }))
    g.deliver(encodeJson(MsgType.GameStart, { epoch: 0, seed: 2, players: [], floor: 1 }))
    g.deliver(encodeJson(MsgType.Go, { startTick: 0, entityIds: { 1: 7 } }))
    g.snap(wire(10, 'brute'))
    expect(g.session.peekView().entities.find((e) => e.id === 10)?.combat?.weapon).toBe(NPCS.brute.weapon)
  })

  it('a friend who has to ask twice is told twice', async () => {
    const rig = await rigOf()
    await rig.play({ frames: 30 })
    const sent = countRosters(rig)
    const inside = rig.guestSession as unknown as { queue: { queueReliable: (m: Uint8Array) => void }; helloBytes: Uint8Array }
    inside.queue.queueReliable(inside.helloBytes)
    await rig.play({ frames: 30 })
    expect(sent()).toBe(1)
    expect(wrong(rig)).toEqual([])
  })

  it('leaves the guest\'s own hands as its own inventory has them, on every frame of a swap', async () => {
    const rig = await rigOf()
    await rig.play({ frames: 30 })
    const me = rig.hostSession.world.entities.find((e) => e.playerCtl?.playerId === 1)!
    const mine = new Set<string>()
    rig.guest.readers.push((v) => mine.add(v.self!.combat!.weapon))
    arm(me, 'sparkCoil')
    await rig.play({ frames: 60, lag: () => 5 })
    expect(mine).toEqual(new Set(['rivetDriver', 'sparkCoil']))
    expect(rig.guestSession.peekView().self?.combat?.weapon).toBe('sparkCoil')
  })
})

describe('who struck, on a guest', () => {
  /** Ticks on which each body's cooldown rose on the host, and the ticks on
   * which the guest heard of a strike. */
  const watch = (rig: CoopRig) => {
    const host = new Map<number, number[]>()
    const guest = new Map<number, number[]>()
    const was = new Map<number, number>()
    const last = new Map<number, number>()
    rig.host.readers.push((v) => {
      for (const e of v.entities) {
        if (!e.combat) continue
        if (e.combat.cooldown > (was.get(e.id) ?? Infinity)) host.set(e.id, [...(host.get(e.id) ?? []), v.tick])
        was.set(e.id, e.combat.cooldown)
      }
    })
    rig.guest.readers.push((v) => {
      for (const e of v.entities) {
        if (e.struckShown === undefined || e.struckShown === last.get(e.id)) continue
        last.set(e.id, e.struckShown)
        guest.set(e.id, [...(guest.get(e.id) ?? []), v.tick])
      }
    })
    return { host, guest }
  }
  const trigger = { sample: (): InputCmd => ({ ...emptyInput(), attack: true, aimX: 1, aimY: 0 }) }

  it('hears of every blow and every shot, its own too, within a snapshot of each', async () => {
    const rig = await rigOf({ hostInput: trigger, guestInput: () => trigger })
    const { host, guest } = watch(rig)
    await rig.play({ frames: 900 })
    expect(host.size).toBeGreaterThanOrEqual(5)
    for (const [id, blows] of host) {
      const heard = guest.get(id) ?? []
      // Two inside one snapshot arrive as one; a pull every four ticks or slower never does.
      const windows = new Set(blows.map((t) => Math.ceil(t / 3)))
      expect(Math.abs(heard.length - windows.size), `${rig.hostSession.world.byId.get(id)?.archetype}`).toBeLessThanOrEqual(1)
    }
  })

  it('an idle room strikes nothing', async () => {
    const rig = await coopRig({ makeWorld: () => worldFromRows(walledRoom(12, 8), { seed: 1 }) })
    const { host, guest } = watch(rig)
    await rig.play({ frames: 300 })
    expect([host.size, guest.size]).toEqual([0, 0])
  })

  it('a new floor or a new run is not a blow, whoever now wears the id', async () => {
    const rig = await coopRig({ makeWorld: () => station(3) })
    const { guest } = watch(rig)
    await rig.play({ frames: 30 })
    const before = guest.size
    for (const e of rig.hostSession.world.entities) if (e.combat) e.combat.cooldown = 0
    nextFloor(rig.hostSession.world)
    for (const e of rig.hostSession.world.entities) if (e.kind === 'npc' && e.combat) e.combat.cooldown = 25
    await rig.play({ frames: 6 })
    expect(guest.size).toBe(before)
  })
})
