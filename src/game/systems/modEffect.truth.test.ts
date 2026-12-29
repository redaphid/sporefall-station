// The display/behaviour contract for mods (#88): for every mod on every weapon,
// `modVerdict` says "inert" exactly when firing the REAL weapon with the mod
// produces the same result as firing it without. A new mod
// whose effect the fire path ignores (or a fire-path change that stops reading a
// field) fails here instead of shipping a chip that lies.

import { describe, expect, it } from 'vitest'
import { WEAPONS } from '../data/items'
import { MODS } from '../data/mods'
import { makeEntity, type Entity, type WeaponMod } from '../entity'
import { spawnPlayer } from '../player'
import { deserializeWorld, serializeWorld, type WorldJson } from '../serialize'
import { arm } from '../testkit'
import { emptyInput } from '../types'
import { addEntity, createWorld, tickWorld, type World } from '../world'
import { fireWeapon } from './combat'
import { weaponStack } from './inventory'
import { isPayloadMod } from './modSequence'
import { modVerdict } from './modEffect'

const MOD_IDS = Object.keys(MODS)
const WEAPON_IDS = Object.keys(WEAPONS)
// An id the registry does not know: liveEntries/resolveWeapon skip it, so it
// stands in for "no mod here" while keeping the list non-empty.
const EMPTY_SLOT = '__none__'

const npc = (w: World, x: number, hp: number): Entity => {
  const e = addEntity(w, makeEntity('npc', 'mutant', x, 20.5))
  e.health = { hp, max: hp, iframes: 0 }
  return e
}

/** Shooter facing east at a target one tile away. `fragile` makes the target die
 * to any blow, with a bystander in blast range, so on-kill triggers show. */
const rig = (weaponId: string, fragile: boolean): WorldJson => {
  const w = createWorld(1, 1)
  const p = spawnPlayer(w, 0, 20.5, 20.5)
  p.health!.iframes = 0
  p.loadout!.inventory = []
  arm(p, weaponId)
  p.facing = 0
  npc(w, 21.5, fragile ? 1 : 100000)
  if (fragile) npc(w, 22.7, 100000)
  return serializeWorld(w)
}

const rigs = new Map<string, WorldJson>()
const rigFor = (weaponId: string, fragile: boolean): WorldJson => {
  const key = `${weaponId}/${fragile}`
  if (!rigs.has(key)) rigs.set(key, rig(weaponId, fragile))
  return rigs.get(key)!
}

/** Everything one trigger pull changed that the game plays out: projectiles as
 * spawned (minus `mods`, the renderer's provenance tag), what the swing did to
 * the bodies in front, events, and the shooter's cooldown. */
const pullOutcome = (weaponId: string, mods: WeaponMod[]): string => {
  const scenes = WEAPONS[weaponId].kind === 'melee' ? [false, true] : [false]
  return scenes
    .map((fragile) => {
      const w = deserializeWorld(rigFor(weaponId, fragile))
      const p = w.entities.find((e) => e.playerCtl)!
      weaponStack(p)!.mods = mods.map((m) => ({ ...m }))
      fireWeapon(w, p)
      const shots = w.entities
        .filter((e) => e.projectile)
        .map((e) => ({ pos: e.pos, vel: e.vel, projectile: { ...e.projectile, mods: undefined } }))
      const bodies = w.entities.filter((e) => e.health && !e.playerCtl)
      return JSON.stringify({ shots, bodies, line: p.playerCtl!.tether, events: w.events, cooldown: p.combat!.cooldown })
    })
    .join('|')
}

const m = (id: string): WeaponMod => ({ id, stacks: 1 })

describe('mod verdict equals executed behaviour', () => {
  // One-cast wands only, so the cast the mod rides in is the whole pull and
  // cadence (a one-cast wand never recharges) is identical with and without
  // it: every mod alone, a modifier after another modifier, a modifier before
  // each payload, and a payload after each modifier.
  for (const weaponId of WEAPON_IDS) {
    it(`${weaponId}: every mod in a one-cast wand`, () => {
      const disagreements: string[] = []
      for (const id of MOD_IDS) {
        for (const x of [undefined, ...MOD_IDS]) {
          if (x === id) continue
          if (x && isPayloadMod(id) && isPayloadMod(x)) continue
          const list = !x ? [m(id)] : isPayloadMod(x) ? [m(id), m(x)] : [m(x), m(id)]
          const hollow = list.map((e) => (e.id === id ? m(EMPTY_SLOT) : e))
          const inert = pullOutcome(weaponId, list) === pullOutcome(weaponId, hollow)
          const verdict = modVerdict(WEAPONS[weaponId], list, id)
          if (inert !== (verdict.kind === 'inert')) disagreements.push(`${id} in [${list.map((e) => e.id)}]: fired ${inert ? 'inert' : 'live'}, shown ${verdict.kind}`)
        }
      }
      expect(disagreements).toEqual([])
    })
  }
})

/** What `pulls` trigger pulls do, one after another, each fired as soon as the gun can. */
const pullsOutcome = (weaponId: string, mods: WeaponMod[], pulls: number): string => {
  const w = deserializeWorld(rigFor(weaponId, false))
  const p = w.entities.find((e) => e.playerCtl)!
  weaponStack(p)!.mods = mods.map((e) => ({ ...e }))
  const seen: unknown[] = []
  let when = 0
  for (let n = 0; n < pulls; n++) {
    const old = new Set(w.entities)
    fireWeapon(w, p)
    const shots = w.entities.filter((e) => !old.has(e) && e.projectile).map((e) => ({ vel: e.vel, projectile: { ...e.projectile, mods: undefined } }))
    const marks = w.entities.filter((e) => e.health && !e.playerCtl).map((e) => ({ hp: e.health!.hp, status: e.status }))
    seen.push({ when, shots, marks, line: p.playerCtl!.tether && { ...p.playerCtl!.tether, until: 0 } })
    const ready = Math.max(w.tick + p.combat!.cooldown, weaponStack(p)!.rechargeUntil ?? 0)
    when += ready - w.tick
    w.tick = ready
    p.combat!.cooldown = 0
  }
  return JSON.stringify(seen)
}

describe('a verdict of nothing, for a gun of several shots', () => {
  // An element ends a shot. Whatever comes after it starts another, and the gun
  // recharges behind that one: a mod that does nothing by itself is then a shot of
  // nothing, every other time.
  for (const weaponId of WEAPON_IDS) {
    it(`${weaponId}: "no effect" is said only when the gun fires as it would without it`, () => {
      const lies: string[] = []
      for (const id of MOD_IDS)
        for (const element of MOD_IDS.filter((x) => isPayloadMod(x) && x !== id))
          for (const rest of [[], ['heavy'], ['pierce', 'rapid']].map((r) => r.filter((x) => x !== id))) {
            const list = [m(element), ...rest.map(m), m(id)]
            const verdict = modVerdict(WEAPONS[weaponId], list, id)
            if (verdict.kind !== 'inert') continue
            if (pullsOutcome(weaponId, list, 6) !== pullsOutcome(weaponId, list.filter((e) => e.id !== id), 6))
              lies.push(`${id} in [${list.map((e) => e.id)}]: said "${verdict.reason}"`)
          }
      expect(lies).toEqual([])
    })
  }
})

describe('a shot of nothing is a real loss', () => {
  it.each(['frost', 'incendiary', 'shock'])('Rapid Fire behind %s: fewer shots in ten seconds than without it, and half of them bare', (element) => {
    const fired = (mods: WeaponMod[]): { shots: number; marked: number } => {
      const w = deserializeWorld(rigFor('rivetDriver', false))
      const p = w.entities.find((e) => e.playerCtl)!
      weaponStack(p)!.mods = mods
      const seen = new Set<number>()
      let marked = 0
      for (let t = 0; t < 300; t++) {
        tickWorld(w, new Map([[0, { ...emptyInput(), attack: true, aimX: 1, aimY: 0 }]]))
        for (const e of w.entities)
          if (e.projectile && !seen.has(e.id)) {
            seen.add(e.id)
            if (e.projectile.onHit) marked++
          }
      }
      return { shots: seen.size, marked }
    }
    const [plain, behind, sorted] = [[m(element)], [m(element), m('rapid')], [m('rapid'), m(element)]].map(fired)
    expect(plain.marked).toBe(plain.shots)
    expect(behind.shots).toBeLessThan(plain.shots)
    expect(behind.marked).toBeLessThanOrEqual(Math.ceil(behind.shots / 2))
    expect(sorted.shots).toBeGreaterThan(plain.shots)
    expect(sorted.marked).toBe(sorted.shots)
  })
})

describe('verdict reasons', () => {
  it('every inert or penalty reason, on every weapon, is five words or fewer', () => {
    for (const weaponId of WEAPON_IDS)
      for (const id of MOD_IDS)
        for (const x of [undefined, ...MOD_IDS])
          for (const list of x && x !== id ? [[m(x), m(id)], [m(id), m(x)]] : [[m(id)]]) {
            const v = modVerdict(WEAPONS[weaponId], list, id)
            if (v.kind !== 'live') expect(v.reason.split(/\s+/).length, `${weaponId} [${list.map((e) => e.id)}] ${id}: ${v.reason}`).toBeLessThanOrEqual(5)
          }
  })
})
