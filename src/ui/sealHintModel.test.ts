// The sealed-door hint, driven by the real sim on an authored corridor: the
// player presses or walks into a sealed hatch, and the toast names what opens
// it, at most once per cooldown.

import { describe, expect, it } from 'vitest'
import { keycardId } from '../game/data/items'
import { OBJECTS } from '../game/data/objects'
import { makeEntity, type Entity } from '../game/entity'
import { levelFromJson } from '../game/levelgen/levelText'
import { spawnPlayer } from '../game/player'
import { spawnObject } from '../game/systems/objects'
import { sealKeys } from '../game/sealKeys'
import { runTicks } from '../game/testkit'
import type { InputCmd } from '../game/types'
import { addEntity, worldFromState, type World } from '../game/world'
import { hotbarSlots } from './hotbarModel'
import { createSealHint, SEAL_HINT_COOLDOWN_TICKS, type SealHint } from './sealHintModel'

// A corridor with a hatch at (6,1), and what opens it at the far end. The player
// starts on the tile before the hatch.
const ROWS = ['##########', '#.@......#', '##########']
const DOOR_X = 6

type Seal = { sealKind: 'keycard' | 'power'; overgrown?: never } | { overgrown: true; sealKind?: never } | { plain: true }

const LAB_CARD = keycardId('wing1', 'essence lab')

const corridor = (seal: Seal, keyId = LAB_CARD): { w: World; p: Entity; door: Entity } => {
  const w = worldFromState({ level: levelFromJson({ rows: ROWS }), floor: 3 })
  const door = makeEntity('door', 'door', DOOR_X + 0.5, 1.5, 0.5)
  door.door = { open: false, locked: true, lockLevel: 2 }
  if ('sealKind' in seal && seal.sealKind) {
    door.door.sealKind = seal.sealKind
    door.door.keyId = keyId
    door.door.wing = 'wing1'
  }
  if ('overgrown' in seal) door.door.overgrown = true
  door.interact = { verb: 'open', range: 1.3 }
  addEntity(w, door)
  const p = spawnPlayer(w, 0, 5.5, 1.5)
  if (door.door.sealKind === 'keycard') leave(w, keyId, 8.5)
  if (door.door.sealKind === 'power') spawnObject(w, 'generator', 8, 1).wing = 'wing1'
  return { w, p, door }
}

/** A card on the floor, where the station's builder or a careless hand left it. */
const leave = (w: World, itemId: string, x: number): Entity => {
  const card = makeEntity('pickup', `pickup.${itemId}`, x, 1.5, 0.3)
  card.pickup = { itemId, qty: 1 }
  return addEntity(w, card)
}

const nameOf = (archetype: string): string => OBJECTS[archetype]?.name ?? archetype

/** Run one tick of `cmd` and return the toast the hint shows for it. */
const step = (w: World, p: Entity, hint: SealHint, cmd: Partial<InputCmd>, slot = 0): string | undefined => {
  runTicks(w, new Map([[slot, cmd]]), 1)
  return hint.update({ tick: w.tick, events: w.events, self: p, entities: w.entities, sealKeys: sealKeys(w.entities) })
}

const press = { interact: true }
const idle = {}

describe('sealed-door hint on a press', () => {
  it.each([
    [{ sealKind: 'keycard' } as const, 'Sealed. Find the essence lab keycard, or blast it with your Grenade special'],
    [{ sealKind: 'power' } as const, 'Sealed. Hack or shoot the Generator, or blast the hatch with your Grenade special'],
    [{ overgrown: true } as const, 'Overgrown. Kill its Spore Node, or blast it with your Grenade special'],
  ])('%o names what opens it', (seal, text) => {
    const { w, p } = corridor(seal)
    const hint = createSealHint(nameOf)
    expect(step(w, p, hint, press)).toBe(text)
    expect(w.events.some((e) => e.type === 'sealDenied'), 'the sim really denied the press').toBe(true)
  })

  it('shows once per cooldown however often the player presses', () => {
    const { w, p } = corridor({ sealKind: 'keycard' })
    const hint = createSealHint(nameOf)
    const shown: number[] = []
    for (let t = 0; t < SEAL_HINT_COOLDOWN_TICKS * 2 + 10; t++) {
      if (step(w, p, hint, t % 2 === 0 ? press : idle)) shown.push(w.tick)
    }
    expect(shown).toEqual([1, 1 + SEAL_HINT_COOLDOWN_TICKS, 1 + 2 * SEAL_HINT_COOLDOWN_TICKS])
  })

  it('speaks at once in a new run, whose ticks start over', () => {
    const hint = createSealHint(nameOf)
    const old = corridor({ sealKind: 'power' })
    old.w.tick = 5000
    expect(step(old.w, old.p, hint, press)).toBeDefined()
    const fresh = corridor({ sealKind: 'power' })
    expect(step(fresh.w, fresh.p, hint, press)).toBeDefined()
  })

  it("stays quiet for another player's press", () => {
    const { w, p } = corridor({ sealKind: 'keycard' })
    p.pos.x = p.prevPos.x = 2.5
    const other = spawnPlayer(w, 1, 5.5, 1.5)
    const hint = createSealHint(nameOf)
    expect(step(w, p, hint, press, 1)).toBeUndefined()
    expect(w.events.some((e) => e.type === 'sealDenied' && e.byId === other.id)).toBe(true)
  })

  it('stays quiet for a plain lock, which a press starts picking', () => {
    const { w, p } = corridor({ plain: true })
    const hint = createSealHint(nameOf)
    expect(step(w, p, hint, press)).toBeUndefined()
    expect(w.events.some((e) => e.type === 'pickStart')).toBe(true)
  })

  it('reads one frame per tick: a second frame of the same tick shows nothing new', () => {
    const { w, p } = corridor({ sealKind: 'power' })
    const hint = createSealHint(nameOf)
    expect(step(w, p, hint, press)).toBeDefined()
    expect(hint.update({ tick: w.tick, events: w.events, self: p, entities: w.entities })).toBeUndefined()
  })
})

describe('sealed-door hint on walking into the door', () => {
  const walk = { moveX: 1 }

  it('shows once on contact, not on every frame of leaning on it', () => {
    const { w, p } = corridor({ overgrown: true })
    const hint = createSealHint(nameOf)
    const shown: string[] = []
    for (let t = 0; t < SEAL_HINT_COOLDOWN_TICKS * 3; t++) {
      const text = step(w, p, hint, walk)
      if (text) shown.push(text)
    }
    expect(p.pos.x, 'the shut hatch stopped the walk').toBeLessThan(DOOR_X)
    expect(shown).toEqual(['Overgrown. Kill its Spore Node, or blast it with your Grenade special'])
  })

  it('shows again after the player steps away and comes back, once the cooldown is up', () => {
    const { w, p } = corridor({ sealKind: 'power' })
    const hint = createSealHint(nameOf)
    let shown = 0
    for (let t = 0; t < 40; t++) if (step(w, p, hint, walk)) shown++
    for (let t = 0; t < SEAL_HINT_COOLDOWN_TICKS; t++) if (step(w, p, hint, { moveX: -1 })) shown++
    for (let t = 0; t < 80; t++) if (step(w, p, hint, walk)) shown++
    expect(shown).toBe(2)
  })

  it('stays quiet while the player holds the right keycard, and the press opens it', () => {
    const { w, p, door } = corridor({ sealKind: 'keycard' })
    p.loadout!.inventory.push({ itemId: LAB_CARD, qty: 1 })
    const hint = createSealHint(nameOf)
    for (let t = 0; t < 40; t++) expect(step(w, p, hint, walk)).toBeUndefined()
    expect(step(w, p, hint, press)).toBeUndefined()
    expect(door.door!.open).toBe(true)
  })

  it("still hints when the keycard held is another wing's, even one whose building shares the name", () => {
    const { w, p } = corridor({ sealKind: 'keycard' })
    p.loadout!.inventory.push({ itemId: keycardId('wing2', 'essence lab'), qty: 1 })
    const hint = createSealHint(nameOf)
    let text: string | undefined
    for (let t = 0; t < 40 && !text; t++) text = step(w, p, hint, walk)
    expect(text).toBe('Sealed. Find the essence lab keycard, or blast it with your Grenade special')
  })

  it('stays quiet against a plain locked door', () => {
    const { w, p } = corridor({ plain: true })
    const hint = createSealHint(nameOf)
    for (let t = 0; t < 60; t++) expect(step(w, p, hint, walk)).toBeUndefined()
    expect(p.pos.x).toBeLessThan(DOOR_X)
  })
})

describe('the toast and the hotbar name the same keycard', () => {
  /** Drop `keyId` as a floor pickup one tile behind the player and walk back onto it. */
  const pickUp = (w: World, p: Entity, keyId: string): void => {
    const card = makeEntity('pickup', `pickup.${keyId}`, p.pos.x - 1, p.pos.y, 0.3)
    card.pickup = { itemId: keyId, qty: 1 }
    addEntity(w, card)
    for (let t = 0; t < 30 && !card.dead; t++) runTicks(w, new Map([[0, { moveX: -1 }]]), 1)
    expect(card.dead, 'the real pickup system collected the card').toBe(true)
  }

  const hotbarLabel = (p: Entity, keyId: string): string | undefined =>
    hotbarSlots(p.loadout!.inventory, p.loadout!.activeSlot).find((s) => s.itemId === keyId)?.label

  it.each([
    [keycardId('wing14', 'essence lab'), 'essence lab keycard', 'Essence lab keycard'],
    [keycardId('wing3', 'med-bay'), 'med-bay keycard', 'Med-bay keycard'],
    [keycardId('wing5', 'essence lab 2'), 'essence lab 2 keycard', 'Essence lab 2 keycard'],
    ['keycard.wing0', 'wing 0 keycard', 'Wing 0 keycard'],
  ])('%s: the toast says "find the %s", the hotbar "%s"', (keyId, onToast, name) => {
    const { w, p, door } = corridor({ sealKind: 'keycard' }, keyId)
    const hint = createSealHint(nameOf)
    expect(step(w, p, hint, press)).toBe(`Sealed. Find the ${onToast}, or blast it with your Grenade special`)
    pickUp(w, p, keyId)
    expect(hotbarLabel(p, keyId)).toBe(name)
    expect(hotbarSlots(p.loadout!.inventory, -1).map((s) => `${s.label} ${s.qty}`)).toEqual([`${name} 1`])
    for (let t = 0; t < 30; t++) runTicks(w, new Map([[0, { moveX: 1 }]]), 1)
    runTicks(w, new Map([[0, press]]), 1)
    expect(door.door!.open, 'the card the hotbar names opens the door the toast named').toBe(true)
  })

  it('says "the keycard" when the door does not name its key, as on a joiner', () => {
    const { w, p, door } = corridor({ sealKind: 'keycard' })
    delete door.door!.keyId
    const hint = createSealHint(nameOf)
    expect(step(w, p, hint, press)).toBe('Sealed. Find the keycard, or blast it with your Grenade special')
  })
})

// Nobody should search a floor for a card that is in a friend's pocket.
describe('the card is not where the hint used to send you', () => {
  const GONE = 'Sealed, and its essence lab keycard is gone. Blast it with your Grenade special'
  const HELD = 'Sealed. A teammate has the essence lab keycard, or blast it with your Grenade special'
  const FIND = 'Sealed. Find the essence lab keycard, or blast it with your Grenade special'
  const asked = (w: World, p: Entity): string | undefined => step(w, p, createSealHint(nameOf), press)
  /** The hatch, and a teammate who got to the card first. */
  const beaten = () => {
    const c = corridor({ sealKind: 'keycard' })
    const mate = spawnPlayer(c.w, 1, 1.5, 1.5)
    mate.loadout!.inventory.push({ itemId: LAB_CARD, qty: 1 })
    c.w.entities.find((e) => e.pickup)!.dead = true
    return { ...c, mate }
  }

  it("a teammate has it, down or not, and the teammate's own press just opens the hatch", () => {
    const { w, p, door, mate } = beaten()
    expect(asked(w, p)).toBe(HELD)
    mate.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 }
    expect(asked(w, p)).toBe(HELD)
    delete mate.playerCtl!.downed
    mate.pos.x = 5.4
    expect(step(w, mate, createSealHint(nameOf), press, 1)).toBeUndefined()
    expect(door.door!.open).toBe(true)
  })

  it('they died for good with it: it lies where they fell, and opens the hatch for whoever picks it up', () => {
    const { w, p, door, mate } = beaten()
    mate.dead = true
    expect(asked(w, p)).toBe(FIND)
    const [card] = w.entities.filter((e) => e.pickup)
    expect([card.pickup!.itemId, card.pos]).toEqual([LAB_CARD, mate.pos])
    p.pos = { ...card.pos }
    runTicks(w, new Map(), 2)
    p.pos = { x: door.pos.x - 1, y: door.pos.y }
    runTicks(w, new Map([[0, press]]), 1)
    expect(door.door!.open).toBe(true)
  })

  it('it is nowhere any more, and the blast that is left does open the hatch', () => {
    const { w, p, door, mate } = beaten()
    mate.loadout!.inventory = []
    expect(asked(w, p)).toBe(GONE)
    expect(w.entities.some((e) => e.pickup), 'the station did not hand it back').toBe(false)
    p.health!.max = p.health!.hp = 1e6
    for (let t = 0; t < 120 && !door.dead && !door.door!.open; t++) runTicks(w, new Map([[0, { special: t === 0, aimX: 1 }]]), 1)
    expect(door.dead || door.door!.open).toBe(true)
  })

  it('some other card changes nothing, in a pocket or on the floor', () => {
    const other = keycardId('wing2', 'essence lab')
    const { w, p } = corridor({ sealKind: 'keycard' })
    spawnPlayer(w, 1, 1.5, 1.5).loadout!.inventory.push({ itemId: other, qty: 1 })
    expect(asked(w, p)).toBe(FIND)
    const lost = beaten()
    lost.mate.loadout!.inventory = []
    leave(lost.w, other, 8.5)
    expect(asked(lost.w, lost.p)).toBe(GONE)
  })

  it('a host too old to say where it went leaves the old words standing', () => {
    const { w, p, mate } = beaten()
    mate.dead = true
    runTicks(w, new Map([[0, press]]), 1)
    expect(createSealHint(nameOf).update({ tick: w.tick, events: w.events, self: p, entities: w.entities })).toBe(FIND)
  })
})

describe('sealKeys: the list the host sends round', () => {
  const { w, door } = corridor({ sealKind: 'keycard' })
  const [card] = w.entities.filter((e) => e.pickup)
  const holder = { ...spawnPlayer(w, 1, 1.5, 1.5), loadout: { inventory: [{ itemId: LAB_CARD, qty: 1 }], activeSlot: 0 } }
  const sealed = (over: Partial<NonNullable<Entity['door']>> = {}): Entity => ({ ...door, door: { ...door.door!, ...over } })

  it.each<[string, Entity[], object | undefined]>([
    ['the card on the floor', [sealed(), card], undefined],
    ['the card picked up and not swept away yet', [sealed(), { ...card, dead: true }], { [door.id]: 'gone' }],
    ['a holder', [sealed(), holder], { [door.id]: 'held' }],
    ['a holder dead and not swept away yet', [sealed(), { ...holder, dead: true }], { [door.id]: 'gone' }],
    ['a hatch opened with it and shut again', [sealed({ locked: false }), holder], undefined],
    ['growth over the lock, which is the thing to deal with', [sealed({ overgrown: true })], undefined],
    ['a power hatch, whose generator opens it even in pieces', [sealed({ sealKind: 'power', wing: 'wing1' })], undefined],
    ['a plain lock', [sealed({ sealKind: 'pick' })], undefined],
    ['a hatch that takes any card, with one about', [sealed({ keyId: undefined }), card], undefined],
    ['a hatch that takes any card, with none', [sealed({ keyId: undefined })], { [door.id]: 'gone' }],
    ['an empty floor', [], undefined],
  ])('%s', (_what, entities, keys) => {
    expect(sealKeys(entities)).toEqual(keys)
  })
})

describe('two at one hatch, on one screen', () => {
  const evening = (seal: Seal) => {
    const c = corridor(seal)
    const mate = spawnPlayer(c.w, 1, 3.5, 1.5)
    const hint = createSealHint(nameOf)
    const both = (cmds: Record<number, Partial<InputCmd>> = {}): string | undefined => {
      runTicks(c.w, new Map(Object.entries(cmds).map(([slot, cmd]) => [Number(slot), cmd])), 1)
      return hint.update({ tick: c.w.tick, events: c.w.events, self: c.p, sofa: [1], entities: c.w.entities, sealKeys: sealKeys(c.w.entities) })
    }
    return { ...c, mate, both }
  }
  const go = (e: Entity, x: number): void => void (e.pos.x = e.prevPos.x = x)

  it('says whose press it was', () => {
    const { p, mate, both } = evening({ sealKind: 'keycard' })
    go(p, 2.5)
    go(mate, 5.5)
    expect(both({ 1: { interact: true } })).toMatch(/^P2 · Sealed\. Find the .*keycard/)
    for (let t = 0; t < SEAL_HINT_COOLDOWN_TICKS; t++) expect(both()).toBeUndefined()
    go(mate, 2.5)
    go(p, 5.5)
    expect(both({ 0: { interact: true } })).toMatch(/^P1 · Sealed/)
  })

  const overgrown = (w: World): void => {
    const other = makeEntity('door', 'door', 2.5, 1.5, 0.5)
    other.door = { open: false, locked: true, lockLevel: 2, overgrown: true }
    other.interact = { verb: 'open', range: 1.3 }
    addEntity(w, other)
  }

  it('what one has just been told the other has read', () => {
    const { p, mate, both } = evening({ sealKind: 'power' })
    go(p, 5.5)
    expect(both({ 0: { interact: true } })).toMatch(/^P1 · Sealed\. Hack/)
    go(p, 4.5)
    go(mate, 5.5)
    for (let t = 0; t < 10; t++) expect(both({ 1: { interact: true } })).toBeUndefined()
  })

  it('another hatch wants something else, and that is said at once', () => {
    const { w, p, mate, both } = evening({ sealKind: 'power' })
    overgrown(w)
    go(p, 5.5)
    expect(both({ 0: { interact: true } })).toMatch(/^P1 · Sealed\. Hack/)
    go(mate, 3.6)
    expect(both({ 1: { interact: true } })).toMatch(/^P2 · Overgrown/)
  })

  it('and once that has been long enough ago it is said again', () => {
    const { p, mate, both } = evening({ sealKind: 'power' })
    go(p, 5.5)
    expect(both({ 0: { interact: true } })).toMatch(/^P1/)
    go(p, 3)
    go(mate, 5.3)
    for (let t = 0; t < SEAL_HINT_COOLDOWN_TICKS - 1; t++) expect(both()).toBeUndefined()
    expect(both({ 1: { interact: true } })).toMatch(/^P2/)
  })
})
