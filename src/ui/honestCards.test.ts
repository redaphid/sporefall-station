// For five months the card on a settler read "Toward you: Neutral. Peaceful",
// and for five months the settler came at whoever was reading it.
//
// So nobody here takes a card's word. Stand beside the thing, do nothing, or
// press Use, or break it, and hold the card to what the station does next.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { HostSession } from '../app/hostSession'
import { NetHostSession } from '../app/netHost'
import { MODS } from '../game/data/mods'
import { NPCS } from '../game/data/npcs'
import { OBJECTS } from '../game/data/objects'
import type { Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { populateWorld, spawnNpc } from '../game/populate'
import { nearestInteractable } from '../game/systems/interaction'
import { nextFloor, setupFloor } from '../game/systems/missions'
import { destroyObject, spawnObject } from '../game/systems/objects'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput } from '../game/types'
import { createWorld, tickWorld, type World } from '../game/world'
import { isIndoorLevel } from '../render/indoorSkin'
import { themedName, validateManifest } from '../render/theme'
import type { Transport } from '../net/types'
import { buildInfoCard, cardCtx, type InfoCard } from './inspectModel'

const shipped = validateManifest(JSON.parse(readFileSync(join(process.cwd(), 'public/themes/swampspace-hires/manifest.json'), 'utf8')) as unknown).manifest
const nameFor = (archetype: string): string => themedName(archetype, [{ id: 'swampspace-hires', dir: '', manifest: shipped }])
const rows = (c: InfoCard): Record<string, string> => Object.fromEntries(c.rows.map((r) => [r.label, r.value]))

const cardOf = (w: World, e: Entity, p?: Entity): InfoCard =>
  buildInfoCard(e, { selfId: p?.id, self: p, hostile: w.hostile, missionTargetId: w.mission.targetEntityId }, nameFor)

const visitor = (w: World, x: number, y: number): Entity => {
  const p = spawnPlayer(w, 0, x, y)
  p.health!.max = p.health!.hp = 1e6
  return p
}
const wait = (w: World, ticks: number, each: () => void = () => {}): void => {
  for (let i = 0; i < ticks; i++) {
    tickWorld(w, new Map([[0, emptyInput()]]))
    each()
  }
}
/** Stand where Use would reach this one and not its neighbour, and press it. False
 * if it is spent and a door around it answers wherever one stands: then no press
 * reaches it, and nobody misses it. */
const useIt = (w: World, p: Entity, e: Entity): boolean => {
  const beside = [[0.9, 0], [-0.9, 0], [0, 0.9], [0, -0.9]].map(([x, y]) => ({ x: e.pos.x + x, y: e.pos.y + y }))
  const answers = beside.map((pos) => nearestInteractable(w.entities, { ...p, pos }))
  if (e.used && answers.every((a) => a?.door)) return false
  const at = beside[answers.indexOf(e)] as Entity['pos'] | undefined
  expect(at, `${e.archetype} ${e.id} can be reached`).toBeDefined()
  p.pos = { ...at! }
  p.prevPos = { ...at! }
  p.vel = { x: 0, y: 0 }
  tickWorld(w, new Map([[0, { ...emptyInput(), interact: true }]]))
  return true
}

/** The four that will not simply walk up to you, and how their cards own up to it. */
const NEVER = /never fights/i
const WAITS = /dormant till disturbed|up close/i

describe('a creature card says whether it will come for you', () => {
  const quietVisit = (archetype: string, hostile: boolean, dist: number): { card: InfoCard; came: boolean } => {
    const w = worldFromRows(walledRoom(14, 14))
    w.hostile = hostile
    const p = visitor(w, 8 - dist, 7)
    const e = spawnNpc(w, archetype, 8, 7)
    const card = cardOf(w, e, p)
    let came = false
    wait(w, 450, () => (came ||= e.ai?.targetId === p.id && e.ai.mode === 'aggro'))
    return { card, came }
  }

  for (const archetype of Object.keys(NPCS)) {
    for (const [station, hostile] of [['the station as built', true], ['a peaceful station', false]] as const) {
      it(`${archetype}, on ${station}`, () => {
        const near = quietVisit(archetype, hostile, 1.2)
        const far = quietVisit(archetype, hostile, 4)
        const { 'Toward you': stance, Nature } = rows(near.card)
        const said = JSON.stringify(rows(near.card))
        expect(near.came, said).toBe(stance === 'Hostile' && !NEVER.test(Nature))
        expect(far.came, said).toBe(near.came && !WAITS.test(Nature))
        if (far.came) expect(Nature).toMatch(/attacks on sight|preys on the wounded/i)
        else expect(Nature).not.toMatch(/on sight/i)
      })
    }
  }

  it('says "around" only of what gets around', () => {
    for (const archetype of Object.keys(NPCS)) {
      const w = worldFromRows(walledRoom(14, 14))
      w.hostile = false
      const e = spawnNpc(w, archetype, 7, 7)
      const from = { ...e.pos }
      let strayed = 0
      let claimed = false
      wait(w, 900, () => {
        strayed = Math.max(strayed, Math.hypot(e.pos.x - from.x, e.pos.y - from.y))
        claimed ||= cardOf(w, e).tagline === 'Wandering around'
      })
      expect(claimed, `${archetype} strayed ${strayed.toFixed(2)}`).toBe(strayed > 0.5)
    }
  })

  it('a grudge still shows on a peaceful station', () => {
    const w = worldFromRows(walledRoom(14, 14))
    w.hostile = false
    const p = visitor(w, 4, 7)
    const settler = spawnNpc(w, 'civilian', 8, 7)
    expect(rows(cardOf(w, settler, p))['Toward you']).toBe('Neutral')
    settler.ai!.rel = { [p.id]: { hate: 9, code: 'Hostile' } }
    expect(rows(cardOf(w, settler, p))['Toward you']).toBe('Hostile')
  })

  it('the card hears about a peaceful station, playing alone or hosting', () => {
    const idle = { sample: () => emptyInput() }
    const nobodyElse = { on: () => {}, send: () => {}, start: async () => {}, stop: async () => {} } as unknown as Transport
    for (const session of [new HostSession(1, idle), new NetHostSession(1, 'Alice', idle, nobodyElse)]) {
      const settler = spawnNpc(session.world, 'civilian', 8, 7)
      const stance = (): string => rows(buildInfoCard(settler, cardCtx(session.renderView())))['Toward you']
      expect(stance()).toBe('Hostile')
      session.world.hostile = false
      expect(stance()).toBe('Neutral')
    }
  })

  it('a friend is not told what one is thinking, but is told what its kind does', () => {
    const [w, stranger] = [worldFromRows(walledRoom(14, 14)), (e: Entity): Entity => ({ ...e, ai: undefined })]
    const p = visitor(w, 4, 7)
    for (const [i, archetype] of Object.keys(NPCS).entries()) {
      const e = spawnNpc(w, archetype, 2 + (i % 10), 9)
      for (const hostile of [true, false]) {
        w.hostile = hostile
        const [known, heard] = [e, stranger(e)].map((x) => rows(cardOf(w, x, p))['Toward you'])
        expect(heard, `${archetype}, hostile: ${hostile}`).toBe(known === 'Hostile' ? 'Hostile' : undefined)
      }
    }
  })

  it('a sleeper is lying dormant until it is not', () => {
    const w = worldFromRows(walledRoom(14, 14))
    const p = visitor(w, 4, 7)
    const lurker = spawnNpc(w, 'lurker', 8, 7)
    expect(cardOf(w, lurker, p).tagline).toBe('Lying dormant')
    p.pos = { x: 7, y: 7 }
    wait(w, 30)
    expect(cardOf(w, lurker, p).tagline).toBe('Fighting')
  })
})

describe('a furnishing card says what you get for breaking it', () => {
  for (const id of Object.keys(OBJECTS)) {
    it(id, () => {
      const card = cardOf(worldFromRows(walledRoom(9, 9)), spawnObject(worldFromRows(walledRoom(9, 9)), id, 4, 4))
      expect(card.title, 'a name, not a key').not.toMatch(/[a-z][A-Z]/)
      expect(card.tagline).toBeTruthy()
      expect(card.tagline).not.toBe('Unknown object')
      expect(card.rows.map((r) => r.value).join()).not.toMatch(/iframes/)

      const spilled = new Set<string>()
      let blew = false
      for (let tick = 0; tick < 40; tick++) {
        const w = worldFromRows(walledRoom(9, 9))
        for (let i = 0; i < tick; i++) w.rng.next()
        const e = spawnObject(w, id, 4, 4)
        destroyObject(w, e, 0)
        for (const d of w.entities) if (d.pickup) spilled.add(d.pickup.itemId === 'cash' ? 'scrip' : d.pickup.itemId)
        blew ||= w.events.some((v) => v.type === 'explosion')
      }
      expect(/explosive/i.test(card.tagline!)).toBe(blew)
      if (/smash it for/i.test(card.tagline!)) for (const it of spilled) expect(card.tagline).toContain(it)
      if (/nothing inside|flammable/i.test(card.tagline!)) expect([...spilled]).toEqual([])
    })
  }
})

describe('on real floors, Use does what the card says', () => {
  const FLOORS = [[1, 1], [2, 2], [2, 3], [3, 3], [4, 3], [5, 4], [7, 6], [9, 8], [13, 2]] as const
  const quietFloor = (seed: number, floor: number): { w: World; p: Entity } => {
    const w = createWorld(seed, floor, 'casual')
    populateWorld(w)
    setupFloor(w)
    for (const e of w.entities) if (e.ai) e.ai.dormant = true
    return { w, p: visitor(w, w.level.spawn.x, w.level.spawn.y) }
  }

  it('a door is called what it is drawn as: a hatch on the decks, wood outside', () => {
    const seen = new Set<string>()
    for (let seed = 1; seed <= 12; seed++)
      for (const floor of [1, 2, 3]) {
        const { w, p } = quietFloor(seed, floor)
        const door = w.entities.find((e) => e.door)
        if (!door) continue
        const { title } = buildInfoCard(door, cardCtx({ self: p, level: w.level }), nameFor)
        expect(title, `${seed}/${floor}`).toBe(isIndoorLevel(w.level) ? 'Bulkhead Hatch' : 'Wooden Door')
        seen.add(title)
      }
    expect([...seen].sort()).toEqual(['Bulkhead Hatch', 'Wooden Door'])
  })

  it('every door, generator and dispenser, pressed twice', () => {
    const met = new Set<string>()
    for (const [seed, floor] of FLOORS) {
      const { w, p } = quietFloor(seed, floor)
      for (const e of w.entities.filter((e) => e.interact && !e.dead)) {
        for (let press = 0; press < 2; press++) {
          const card = cardOf(w, e, p)
          const promised = rows(card).Interact
          const purse = p.playerCtl!.cash
          delete p.playerCtl!.channel
          if (!useIt(w, p, e)) continue
          const did = w.events.find((v) => 'entityId' in v && v.entityId === e.id && ['doorToggle', 'pickStart', 'use', 'sealOpen'].includes(v.type))
          const say = `${seed}/${floor} ${e.archetype} ${JSON.stringify(e.door ?? {})}: ${JSON.stringify(rows(card))}`
          // Someone in the doorway is the one honest reason a promised Close does not come.
          if (w.events.some((v) => v.type === 'doorBlocked')) continue
          expect(promised !== undefined, say).toBe(did !== undefined)
          if (did?.type === 'doorToggle') expect(promised, say).toBe(did.open ? 'Open' : 'Close')
          if (did?.type === 'pickStart') expect(promised, say).toBe('Pick lock')
          const cut = w.events.some((v) => v.type === 'powerCut')
          expect(promised === 'Cut power', say).toBe(cut)
          expect(/cut this wing/i.test(card.tagline!), say).toBe(cut)
          const paid = p.playerCtl!.cash - purse
          if (paid > 0) expect(rows(card).Dispenses, say).toBe(`${paid} scrip`)
          met.add(promised ?? `refused ${e.door ? 'door' : e.archetype}`)
        }
      }
    }
    expect([...met].sort()).toEqual(['Close', 'Cut power', 'Open', 'Pick lock', 'Use', 'refused door', 'refused generator', 'refused vending'])
  })

  it('a keycard names the hatch it opens, and opens it', () => {
    let opened = 0
    for (let seed = 1; seed <= 12; seed++) {
      const { w, p } = quietFloor(seed, 3)
      const cardOnFloor = w.entities.find((e) => e.pickup?.itemId.startsWith('keycard'))
      if (!cardOnFloor) continue
      const { itemId } = cardOnFloor.pickup!
      const hatch = w.entities.find((e) => e.door?.keyId === itemId)!
      const room = /^Opens the sealed hatch to (the .+)$/.exec(cardOf(w, cardOnFloor, p).tagline!)?.[1]
      expect(w.mission.description, 'the same room the mission sends you to').toContain(room)
      p.loadout!.inventory.push({ itemId, qty: 1 })
      expect(rows(cardOf(w, hatch, p)).Interact).toBe('Unlock')
      useIt(w, p, hatch)
      expect(hatch.door!.open).toBe(true)
      opened++
    }
    expect(opened).toBeGreaterThan(1)
  })

  it('a power hatch asks for its generator, and either way of dealing with that opens it', () => {
    let met = 0
    for (let seed = 1; seed <= 12; seed++) {
      for (const blow of [true, false]) {
        const { w, p } = quietFloor(seed, 3)
        const hatch = w.entities.find((e) => e.door?.sealKind === 'power')
        if (!hatch) continue
        const gen = w.entities.find((e) => e.wing === hatch.door!.wing && e.archetype === 'generator')!
        expect(cardOf(w, hatch, p).tagline).toMatch(/^Sealed\. Hack or shoot the Generator, or blast the hatch/)
        expect(cardOf(w, gen, p).tagline).toBe("Use it or shoot it to cut this wing's power. Explosive")
        if (blow) destroyObject(w, gen, p.id)
        else useIt(w, p, gen)
        wait(w, 2)
        expect(hatch.door!.locked).toBe(false)
        if (!blow) expect(cardOf(w, gen, p).tagline).toBe('The power is already cut. Explosive')
        met++
      }
    }
    expect(met).toBeGreaterThan(2)
  })

  it("a keycard hatch's card knows that a teammate has it, or that nobody ever will", () => {
    let met = 0
    for (let seed = 1; seed <= 12; seed++) {
      const session = new HostSession(seed, { sample: emptyInput })
      while (session.world.floor < 3) nextFloor(session.world)
      const w = session.world
      const card = w.entities.find((e) => e.pickup?.itemId.startsWith('keycard'))
      if (!card) continue
      const hatch = w.entities.find((e) => e.door?.keyId === card.pickup!.itemId)!
      const read = (): string => buildInfoCard(hatch, cardCtx(session.renderView()), nameFor).tagline!
      expect(read()).toMatch(/^Sealed\. Find the /)
      const mate = spawnPlayer(w, 1, card.pos.x, card.pos.y)
      mate.loadout!.inventory.push({ itemId: card.pickup!.itemId, qty: 1 })
      w.entities.splice(w.entities.indexOf(card), 1)
      expect(read()).toMatch(/^Sealed\. A teammate has the /)
      w.entities.splice(w.entities.indexOf(mate), 1)
      expect(read()).toMatch(/^Sealed, and its .+ is gone\. Blast it/)
      met++
    }
    expect(met).toBeGreaterThan(1)
  })

  it('killing the spore node opens the hatch it feeds, as its card says', () => {
    const { w, p } = quietFloor(4, 3)
    const hatch = w.entities.find((e) => e.door?.nodeId !== undefined)!
    const node = w.byId.get(hatch.door!.nodeId!)!
    expect(cardOf(w, node, p).title).toBe('Spore Node')
    expect(cardOf(w, node, p).tagline).toBe('Kill it to open any hatch it grew over')
    expect(cardOf(w, hatch, p).tagline).toMatch(/^Overgrown\. Kill its Spore Node,/)
    expect(hatch.door!.open).toBe(false)
    destroyObject(w, node, p.id)
    wait(w, 1)
    expect(hatch.door!.open).toBe(true)
  })

  it('Rapid Fire and Heavy Rounds change the shove of a swing, as they say, and of no bullet', () => {
    const attack = (itemId: string, mods: { id: string; stacks: number }[]): { hits: number; harm: number; shove: number } => {
      const w = worldFromRows(walledRoom(14, 9))
      const p = visitor(w, 3.5, 4.5)
      p.loadout = { inventory: [{ itemId, qty: 999, mods }], activeSlot: 0 }
      p.combat!.weapon = itemId
      const e = spawnNpc(w, 'brute', 4.7, 4.5)
      e.ai!.dormant = true
      const full = (e.health!.hp = e.health!.max = 1e6)
      let [hits, harm, shove] = [0, 0, 0]
      wait(w, 1)
      for (let t = 0; t < 90; t++) {
        const [vel, hp] = [e.vel.x, e.health!.hp]
        tickWorld(w, new Map([[0, { ...emptyInput(), attack: true, aimX: 1 }]]))
        if (e.health!.hp < hp) {
          if (!hits++) [harm, shove] = [full - e.health!.hp, e.vel.x - vel]
          // Back on its mark: this measures the blow, not the chase.
          Object.assign(e, { pos: { x: 4.7, y: 4.5 }, prevPos: { x: 4.7, y: 4.5 }, vel: { x: 0, y: 0 } })
        }
      }
      return { hits, harm, shove }
    }
    for (const [id, faster, stronger, shoves] of [['rapid', true, false, 'less'], ['heavy', false, true, 'more']] as const) {
      for (const itemId of ['rivetDriver', 'pressureLance']) {
        const [bare, modded] = [attack(itemId, []), attack(itemId, [{ id, stacks: 1 }])]
        const say = `${id} on ${itemId}: ${JSON.stringify([bare, modded])}`
        expect(bare.hits, say).toBeGreaterThan(1)
        expect(modded.hits > bare.hits, say).toBe(faster)
        expect(modded.harm > bare.harm, say).toBe(stronger)
        expect(Math.sign(modded.shove - bare.shove), say).toBe(itemId === 'rivetDriver' ? 0 : shoves === 'less' ? -1 : 1)
      }
      expect(MODS[id].blurb).toMatch(shoves === 'less' ? /^Fires faster — melee hits shove a little less\.$/ : /^Hits harder, a bit slower to fire — melee hits shove more\.$/)
    }
  })

  it('a mod lying about goes by its own name, never by its key', () => {
    for (const [id, mod] of Object.entries(MODS)) {
      const { title } = buildInfoCard({ kind: 'pickup', archetype: `mod.${id}`, pos: { x: 1, y: 1 }, pickup: { itemId: id, qty: 1 } } as Entity, {}, nameFor)
      expect(title).toBe(mod.name)
    }
  })
})
