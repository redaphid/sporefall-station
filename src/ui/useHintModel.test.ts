// The Use hint against the real sim. Every claim is settled the way a player
// would settle it: read the tag, press the button, and see which thing in the
// room answered.

import { describe, expect, it } from 'vitest'
import type { RenderView } from '../app/session'
import { computeTouchLabels } from '../input/touchLabels'
import { createPickTracker } from '../render/pickModel'
import { keycardId } from '../game/data/items'
import { makeEntity, type Entity } from '../game/entity'
import { populateWorld, spawnNpc } from '../game/populate'
import { spawnPlayer } from '../game/player'
import { deserializeWorld, serializeWorld } from '../game/serialize'
import { nearestInteractable } from '../game/systems/interaction'
import { applyDamage } from '../game/systems/combat'
import { setupFloor } from '../game/systems/missions'
import { spawnObject } from '../game/systems/objects'
import { expectWorldEqual, runTicks, walledRoom, worldFromRows } from '../game/testkit'
import type { InputCmd } from '../game/types'
import { addEntity, createWorld, isBlocked, type World } from '../game/world'
import { createUseHint, useIntent, type UseHint } from './useHintModel'

const PRESS = { interact: true }
const IDLE = new Map<number, Partial<InputCmd>>()

type Door = NonNullable<Entity['door']>
const door = (w: World, tx: number, ty: number, d: Partial<Door> = {}): Entity => {
  const e = makeEntity('door', 'door', tx + 0.5, ty + 0.5, 0.5)
  e.door = { open: false, locked: false, lockLevel: 0, ...d }
  e.interact = { verb: 'open', range: 1.3 }
  return addEntity(w, e)
}
const CARD = keycardId('wing1', 'essence lab')
const SEALS = {
  keycard: { locked: true, sealKind: 'keycard', keyId: CARD, wing: 'wing1' },
  power: { locked: true, sealKind: 'power', wing: 'wing1' },
  overgrown: { locked: true, overgrown: true, growthHp: 12 },
} as const satisfies Record<string, Partial<Door>>

const generator = (w: World, tx: number, ty: number, wing?: string): Entity => {
  const g = spawnObject(w, 'generator', tx, ty)
  if (wing) g.wing = wing
  return g
}

const room = (): World => worldFromRows(walledRoom(12, 9), { floor: 3, hostile: false })
const viewOf = (w: World, slot = 0): RenderView => ({
  entities: w.entities,
  events: w.events,
  tick: w.tick,
  runEpoch: 1,
  level: w.level,
  floor: w.floor,
  missionText: '',
  missionComplete: false,
  gameOver: w.gameOver,
  self: w.entities.find((e) => e.playerCtl?.playerId === slot),
})
const at = (e: Entity, x: number, y: number): Entity => {
  e.pos = { x, y }
  e.prevPos = { x, y }
  return e
}

/** What one press did, named the way the tag names it, and the thing it did it
 * to. A press that no system answers comes back as silence. */
const press = (w: World): { id?: number; said: string } => {
  const p = w.entities.find((e) => e.playerCtl)!
  const cash = p.playerCtl!.cash
  runTicks(w, new Map([[0, PRESS]]), 1)
  for (const ev of w.events) {
    if (ev.type === 'doorToggle') return { id: ev.entityId, said: ev.open ? 'Open' : 'Close' }
    if (ev.type === 'doorBlocked') return { id: ev.entityId, said: 'Blocked' }
    if (ev.type === 'pickStart') return { id: ev.entityId, said: 'Pick lock' }
    if (ev.type === 'sealOpen') return { id: ev.entityId, said: 'Unlock' }
    if (ev.type === 'sealDenied') return { id: ev.entityId, said: { keycard: 'Needs keycard', power: 'Needs power cut', overgrown: 'Overgrown' }[ev.sealKind] }
    if (ev.type === 'powerCut') continue // the `use` right after it names the machine
    if (ev.type === 'use') return { id: ev.entityId, said: p.playerCtl!.cash > cash ? `Take ${p.playerCtl!.cash - cash} scrip` : 'Cut power' }
  }
  return { said: 'silence' }
}
/** The words that own up to a press nothing answers. */
const SILENT = ['Empty', 'Already cut', 'Not wired']

const twin = (w: World): World => deserializeWorld(serializeWorld(w))

/** Read the hint, press, and hold one against the other. */
const holdToItsWord = (w: World, where: string): void => {
  const hint = useIntent(viewOf(w))
  const idle = runTicks(twin(w), IDLE, 1)
  const did = press(w)
  if (!hint) {
    expect(did.said, where).toBe('silence')
    expectWorldEqual(w, idle)
    return
  }
  if (did.said === 'silence') {
    expect(SILENT, where).toContain(hint.label)
    expectWorldEqual(w, idle)
  } else {
    expect({ id: hint.target.id, said: hint.label }, where).toEqual(did)
  }
  expect(hint.kind, where).toBe(/^(Open|Close|Unlock|Pick lock|Take|Cut power)/.test(hint.label) ? 'does' : 'refuses')
}

/** The hint after the player has stood still for `ticks`. */
const settle = (w: World, hint: UseHint, ticks = 30, slot = 0) => {
  let out = hint.update(viewOf(w, slot))
  for (let i = 0; i < ticks; i++) {
    runTicks(w, IDLE, 1)
    out = hint.update(viewOf(w, slot))
  }
  return out
}

describe('the tag names the one thing Use acts on', () => {
  const PAIRS: Record<string, (w: World) => void> = {
    'a door and a dispenser': (w) => void (door(w, 5, 4), spawnObject(w, 'vending', 7, 4)),
    'a locked door beside an open one': (w) => void (door(w, 5, 4, { locked: true, lockLevel: 2 }), door(w, 7, 4, { open: true })),
    'a sealed hatch beside a dispenser': (w) => void (door(w, 5, 4, SEALS.keycard), spawnObject(w, 'vending', 7, 4)),
    'an overgrown hatch beside a generator': (w) => void (door(w, 5, 4, SEALS.overgrown), generator(w, 7, 4, 'wing1')),
    'a power hatch beside an empty dispenser': (w) => void (door(w, 5, 4, SEALS.power), (spawnObject(w, 'vending', 7, 4).used = true)),
    'two dispensers, one of them empty': (w) => void (spawnObject(w, 'vending', 5, 4), (spawnObject(w, 'vending', 7, 4).used = true)),
  }
  it.each(Object.entries(PAIRS))('%s, from 200 places to stand', (_name, furnish) => {
    let named = 0
    const seen = new Set<number>()
    for (let i = 0; i < 25; i++) {
      for (let j = 0; j < 8; j++) {
        const w = room()
        furnish(w)
        spawnPlayer(w, 0, 4 + i * 0.2, 3.1 + j * 0.4)
        runTicks(w, IDLE, 5) // props nudge a body out of themselves first
        const hint = useIntent(viewOf(w))
        if (hint) {
          named++
          seen.add(hint.target.id)
        }
        holdToItsWord(w, `from ${4 + i * 0.2},${(3.1 + j * 0.4).toFixed(1)}`)
      }
    }
    expect(named).toBeGreaterThan(60)
    expect(seen.size).toBe(2)
  })

  it.each([
    ['the door was built first', true],
    ['the dispenser was built first', false],
  ])('a dead heat goes to whichever the sim breaks it for: %s', (_name, doorFirst) => {
    const w = room()
    if (doorFirst) door(w, 5, 4)
    spawnObject(w, 'vending', 7, 4)
    if (!doorFirst) door(w, 5, 4)
    const p = spawnPlayer(w, 0, 6.5, 4.5)
    const [a, b] = w.entities.filter((e) => e.interact)
    expect(Math.hypot(a.pos.x - p.pos.x, a.pos.y - p.pos.y)).toBe(Math.hypot(b.pos.x - p.pos.x, b.pos.y - p.pos.y))
    expect(useIntent(viewOf(w))?.label).toBe(doorFirst ? 'Open' : 'Take 10 scrip')
    holdToItsWord(w, 'dead centre')
  })

  it('on a real floor, everything that offers Use does what it says', () => {
    const said = new Map<string, number>()
    for (const seed of [3, 7, 11, 19, 42, 1204]) {
      for (const floor of [1, 2, 3, 5, 6]) {
        const w = createWorld(seed, floor, 'casual', false)
        populateWorld(w)
        setupFloor(w)
        w.entities = w.entities.filter((e) => e.kind !== 'npc')
        w.byId = new Map(w.entities.map((e) => [e.id, e]))
        const p = spawnPlayer(w, 0, 1, 1)
        for (const thing of w.entities.filter((e) => e.interact)) {
          for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
            const [x, y] = [thing.pos.x + dx, thing.pos.y + dy]
            if (isBlocked(w, Math.floor(x), Math.floor(y))) continue
            at(p, x, y)
            runTicks(w, IDLE, 1)
            const hint = useIntent(viewOf(w))!
            said.set(hint.label, (said.get(hint.label) ?? 0) + 1)
            const { door: was } = structuredClone(hint.target)
            const did = press(w)
            expect({ id: hint.target.id, said: hint.label }, `seed ${seed} floor ${floor}: ${thing.archetype}#${thing.id} from ${x},${y}`).toEqual(did)
            // Put it back for the next pair of hands.
            hint.target.used = false
            if (was) hint.target.door = was
            w.powerCut = {}
            delete p.playerCtl!.channel
          }
        }
      }
    }
    for (const label of ['Open', 'Pick lock', 'Take 10 scrip', 'Needs keycard', 'Needs power cut', 'Overgrown', 'Cut power']) {
      expect(said.get(label) ?? 0, `${label} never came up in ${JSON.stringify([...said])}`).toBeGreaterThan(0)
    }
  }, 60_000)
})

describe('when Use would do nothing, the tag says why', () => {
  const alone = (furnish: (w: World) => unknown): World => {
    const w = room()
    furnish(w)
    spawnPlayer(w, 0, 6.5, 5.5)
    return w
  }
  it.each([
    ['a sold-out dispenser', (w: World) => (spawnObject(w, 'vending', 6, 4).used = true), 'Empty'],
    ['a generator already hacked', (w: World) => (generator(w, 6, 4, 'wing1').used = true), 'Already cut'],
    ['a generator nobody plugged in', (w: World) => generator(w, 6, 4), 'Not wired'],
    ['a keycard hatch', (w: World) => door(w, 6, 4, SEALS.keycard), 'Needs keycard'],
    ['a power hatch', (w: World) => door(w, 6, 4, SEALS.power), 'Needs power cut'],
    ['an overgrown hatch', (w: World) => door(w, 6, 4, SEALS.overgrown), 'Overgrown'],
    ['growth on a hatch nobody locked', (w: World) => door(w, 6, 4, { overgrown: true }), 'Overgrown'],
    ['a door with somebody in it', (w: World) => (door(w, 6, 4, { open: true }), spawnPlayer(w, 1, 6.5, 4.5)), 'Blocked'],
  ])('%s: %s', (_name, furnish, label) => {
    const w = alone(furnish)
    const hint = createUseHint()
    expect(settle(w, hint).tag).toMatchObject({ text: label, acts: false })
    holdToItsWord(w, label)
  })

  it('the player who takes the last of it is told so, once the machine has paid', () => {
    const w = alone((w) => spawnObject(w, 'vending', 6, 4))
    const hint = createUseHint()
    expect(settle(w, hint).tag).toMatchObject({ text: 'Take 10 scrip', acts: true })
    press(w)
    expect(hint.update(viewOf(w)).tag, 'the old promise goes the moment it is kept').toBeUndefined()
    expect(settle(w, hint).tag).toMatchObject({ text: 'Empty', acts: false })
  })

  it('the right card in hand turns the refusal into an offer, and the wrong one does not', () => {
    for (const [card, label] of [[CARD, 'Unlock'], [keycardId('wing9', 'cryo bay'), 'Needs keycard']] as const) {
      const w = alone((w) => door(w, 6, 4, SEALS.keycard))
      w.entities.find((e) => e.playerCtl)!.loadout!.inventory.push({ itemId: card, qty: 1 })
      expect(useIntent(viewOf(w))?.label).toBe(label)
      holdToItsWord(w, card)
    }
  })

  it('cutting the wing turns the hatch next to it into a door', () => {
    const w = alone((w) => (door(w, 6, 4, SEALS.power), generator(w, 9, 6, 'wing1')))
    const p = w.entities.find((e) => e.playerCtl)!
    expect(useIntent(viewOf(w))?.label).toBe('Needs power cut')
    at(p, 9.5, 5.6)
    expect(useIntent(viewOf(w))?.label).toBe('Cut power')
    press(w)
    runTicks(w, IDLE, 1)
    at(p, 6.5, 5.5)
    expect(useIntent(viewOf(w))?.label).toBe('Open')
    holdToItsWord(w, 'after the cut')
  })
})

describe('the touch button and the tag read from one page', () => {
  it('say the same thing about everything, and the locked door keeps its own fuller sign', () => {
    const things: ((w: World) => unknown)[] = [
      (w) => door(w, 6, 4),
      (w) => door(w, 6, 4, { open: true }),
      (w) => door(w, 6, 4, { locked: true, lockLevel: 2 }),
      ...Object.values(SEALS).map((s) => (w: World) => door(w, 6, 4, s)),
      (w) => spawnObject(w, 'vending', 6, 4),
      (w) => (spawnObject(w, 'vending', 6, 4).used = true),
      (w) => generator(w, 6, 4, 'wing1'),
    ]
    for (const furnish of things) {
      const w = room()
      furnish(w)
      spawnPlayer(w, 0, 6.5, 5.6)
      const hint = createUseHint()
      const { tag, intent } = settle(w, hint)
      const button = computeTouchLabels(viewOf(w), intent).use
      const pick = createPickTracker().update(viewOf(w)).prompt
      expect([tag, pick].filter(Boolean), `${button}: one sign, never two`).toHaveLength(1)
      if (tag) expect(button).toBe(tag.text)
      else expect([button, pick!.text]).toEqual(['Pick lock', 'Pick lock · 3.5s'])
    }
  })
})

describe('nobody is prompted who cannot, or should not, be pressing', () => {
  const byTheDoor = () => {
    const w = room()
    door(w, 6, 4)
    const p = spawnPlayer(w, 0, 6.5, 5.5)
    const hint = createUseHint()
    expect(settle(w, hint).tag?.text).toBe('Open')
    return { w, p, hint }
  }
  it.each<[string, (p: Entity, w: World) => void]>([
    ['downed', (p) => (p.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 })],
    ['stunned', (p) => (p.status = { stun: 30, sleep: 0, hitFlashUntil: 0, cloakUntil: 0 })],
    ['frozen stiff', (p, w) => (p.fx = { frozen: { until: w.tick + 60 } })],
    ['mid-pick', (p) => (p.playerCtl!.channel = { kind: 'lockpick', targetId: 1, ticksLeft: 60, total: 60 })],
    ['dead', (p) => (p.dead = true)],
    ['choosing a card between floors', (p, w) => (p.playerCtl!.draft = { offer: ['choke'], cursor: 0, until: w.tick + 300, held: 0 })],
    ['at the end of the run', (_p, w) => (w.gameOver = true)],
  ])('%s', (_name, strike) => {
    const { w, p, hint } = byTheDoor()
    strike(p, w)
    expect(hint.update(viewOf(w)).tag).toBeUndefined()
  })

  it('in a menu, and it waits a beat after the menu shuts', () => {
    const { w, hint } = byTheDoor()
    expect(hint.update(viewOf(w), true).tag).toBeUndefined()
    expect(hint.update(viewOf(w)).tag).toBeUndefined()
    expect(settle(w, hint).tag?.text).toBe('Open')
  })

  it('with nobody home: no self, no room, no crash', () => {
    const hint = createUseHint()
    expect(hint.update({ ...viewOf(room()), self: undefined })).toEqual({ intent: undefined, tag: undefined })
  })

  it('on the next floor, where the same ids mean other things', () => {
    const { w, hint } = byTheDoor()
    const next = room()
    next.tick = w.tick + 1
    spawnObject(next, 'crate', 6, 4)
    spawnPlayer(next, 0, 6.5, 5.6)
    expect(hint.update(viewOf(next)).tag).toBeUndefined()
  })

  it('with their hands on a friend: the rescue has its own mark', () => {
    const { w, p, hint } = byTheDoor()
    const friend = spawnPlayer(w, 1, 7.4, 5.6)
    friend.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 }
    expect(hint.update(viewOf(w)).tag).toBeUndefined()
    expect(hint.update(viewOf(w)).intent?.label, 'the button still knows').toBe('Open')
    runTicks(w, IDLE, 1)
    expect(friend.playerCtl!.downed.reviveProgress, 'the sim agrees that is a rescue').toBe(1)
    at(friend, 9, 5.6)
    runTicks(w, IDLE, 1)
    expect(friend.playerCtl!.downed.reviveProgress).toBe(0)
    expect(settle(w, hint).tag).toMatchObject({ text: 'Open', fallen: [{ x: 9, y: 5.6 }] })
    at(friend, p.pos.x + 20, 5.6)
    expect(hint.update(viewOf(w)).tag?.fallen).toEqual([])
  })

  it('while blows are landing nearby, and it comes back when the room goes quiet', () => {
    const { w, p, hint } = byTheDoor()
    const mutant = spawnNpc(w, 'mutant', 8.5, 5.5)
    mutant.status = { stun: 9999, sleep: 0, hitFlashUntil: 0, cloakUntil: 0 }
    mutant.health = { hp: 500, max: 500, iframes: 0 }
    applyDamage(w, mutant, 5, p.pos.x, p.pos.y, 0, p.id)
    expect(hint.update(viewOf(w)).tag).toBeUndefined()
    expect(settle(w, hint, 30).tag).toBeUndefined()
    expect(settle(w, hint, 30).tag?.text).toBe('Open')
  })

  it('but shooting up the furniture is not a fight', () => {
    const { w, p, hint } = byTheDoor()
    const crate = spawnObject(w, 'crate', 9, 5)
    applyDamage(w, crate, 5, p.pos.x, p.pos.y, 0, p.id)
    expect(w.events.some((e) => e.type === 'hit')).toBe(true)
    expect(hint.update(viewOf(w)).tag?.text).toBe('Open')
  })
})

describe('quiet in a crowded room', () => {
  /** Twenty things in a room, a third of them usable, wall to wall. */
  const storeroom = (): World => {
    const w = worldFromRows(walledRoom(16, 8), { floor: 3, hostile: false })
    const kinds = ['vending', 'crate', 'desk', 'vending', 'shelf', 'tv', 'plant', 'vending', 'locker', 'bench']
    kinds.forEach((k, i) => spawnObject(w, k, 2 + i, 2))
    kinds.forEach((k, i) => spawnObject(w, k, 3 + i, 5))
    return w
  }

  it('shows one tag wherever the player stops, and it is the thing nearest the hand', () => {
    for (let x = 2; x < 13; x += 0.37) {
      const w = storeroom()
      const p = spawnPlayer(w, 0, x, 4)
      const { tag } = settle(w, createUseHint())
      expect(tag?.id).toBe(nearestInteractable(w.entities, p)?.id)
    }
  })

  it('says nothing to somebody walking past, and never blinks', () => {
    const w = storeroom()
    const p = spawnPlayer(w, 0, 1.6, 4)
    const hint = createUseHint()
    const shown: string[] = []
    while (p.pos.x < 14) {
      runTicks(w, new Map([[0, { moveX: 1 }]]), 1)
      shown.push(hint.update(viewOf(w)).tag?.text ?? '')
    }
    expect(shown.length).toBeGreaterThan(60)
    expect(shown.filter(Boolean)).toEqual([])
  })

  it('walks through an open doorway without a word, and only offers to close it to somebody who lingers', () => {
    const w = room()
    door(w, 6, 4, { open: true })
    const p = spawnPlayer(w, 0, 3, 4.5)
    const hint = createUseHint()
    const shown: string[] = []
    while (p.pos.x < 10) {
      runTicks(w, new Map([[0, { moveX: 1 }]]), 1)
      shown.push(hint.update(viewOf(w)).tag?.text ?? '')
    }
    expect(shown.filter(Boolean)).toEqual([])
    at(p, 7.6, 4.5)
    expect(settle(w, hint, 10).tag).toBeUndefined()
    expect(settle(w, hint, 20).tag?.text).toBe('Close')
  })

  it('nor does the button under the thumb, which only says so to whoever has stopped, tag or no tag', () => {
    const w = room()
    const d = door(w, 6, 4)
    const p = spawnPlayer(w, 0, 3, 4.5)
    const hint = createUseHint()
    const said: string[] = []
    let struck: Entity | undefined
    const reads = (cmd: Partial<InputCmd> = {}, n = 1): string => {
      for (let i = 0; i < n; i++) {
        runTicks(w, new Map([[0, cmd]]), 1)
        if (struck) applyDamage(w, struck, 1, p.pos.x, p.pos.y, 0, p.id)
        const { use, useEnabled } = computeTouchLabels(viewOf(w), hint.update(viewOf(w)).intent)
        const now = useEnabled ? use : '-'
        if (said.at(-1) !== now) said.push(now)
      }
      return said.at(-1)!
    }
    // Up to the door, open it, and on: a word where there is a choice, and then the way.
    while (reads({ moveX: 1 }) !== 'Open' || p.pos.x < 5.2);
    reads(PRESS)
    while (p.pos.x < 10) reads({ moveX: 1 })
    expect(said).toEqual(['-', 'Open', 'USE', '-'])
    // A press in passing does what it always did.
    said.length = 0
    at(p, 7.6, 4.5)
    reads({ moveX: 0.6, ...PRESS })
    expect(d.door!.open).toBe(false)
    expect(said).toEqual(['Open'])
    reads(PRESS)
    // Who stops beside it is told, in the middle of a fight too.
    const mutant = spawnNpc(w, 'mutant', 9.5, 6.5)
    mutant.status = { stun: 9999, sleep: 0, hitFlashUntil: 0, cloakUntil: 0 }
    mutant.health = { hp: 500, max: 500, iframes: 0 }
    said.length = 0
    struck = mutant
    reads({}, 25)
    struck = undefined
    expect(hint.update(viewOf(w)).tag, 'the world keeps quiet').toBeUndefined()
    expect(said).toEqual(['USE', 'Close'])
    // Off again, through it and past: not another word.
    said.length = 0
    while (p.pos.x > 5) reads({ moveX: -1 })
    expect(said.filter((t) => t !== '-')).toEqual(['USE'])
    // And whoever stops right in it hears why it will not shut.
    at(p, 6.5, 4.5)
    expect(reads({}, 25)).toBe('Blocked')
  })

  it('a door by the same number on the next floor starts from nothing', () => {
    const hint = createUseHint()
    const by = (): World => {
      const w = room()
      door(w, 6, 4, { open: true })
      spawnPlayer(w, 0, 7.6, 4.5)
      return w
    }
    expect(settle(by(), hint, 30).intent?.passing).toBeUndefined()
    const next = by()
    expect(hint.update(viewOf(next)).intent?.passing).toBe(true)
    // The clock of a new run starts over as well.
    next.tick = 0
    expect(hint.update(viewOf(next)).intent?.passing).toBe(true)
  })

  it('jostled back and forth across the halfway line, it goes quiet instead of flickering', () => {
    const w = room()
    spawnObject(w, 'vending', 5, 4)
    door(w, 7, 4)
    const p = spawnPlayer(w, 0, 6.5, 4.5)
    const hint = createUseHint()
    let was = settle(w, hint).tag?.text
    let changes = 0
    for (let i = 0; i < 120; i++) {
      runTicks(w, IDLE, 1)
      at(p, 6.5 + (i % 4 < 2 ? 0.02 : -0.02), 4.5)
      const { tag } = hint.update(viewOf(w))
      if (tag) expect(tag.id).toBe(nearestInteractable(w.entities, p)!.id)
      if (tag?.text !== was) changes++
      was = tag?.text
    }
    expect(changes).toBeLessThanOrEqual(1)
  })

  it('stays put while the player shuffles about in front of one thing', () => {
    const w = room()
    door(w, 6, 4)
    const p = spawnPlayer(w, 0, 6.2, 5.5)
    const hint = createUseHint()
    const first = settle(w, hint).tag!
    for (let i = 0; i < 90; i++) {
      runTicks(w, new Map([[0, { moveX: i % 8 < 4 ? 1 : -1 }]]), 1)
      expect(hint.update(viewOf(w)).tag, `tick ${i}, player at ${p.pos.x}`).toMatchObject({ id: first.id, x: first.x, y: first.y, text: 'Open', below: false })
    }
  })

  it('fades in once and does not start over on a second frame of the same tick', () => {
    const w = room()
    door(w, 6, 4)
    spawnPlayer(w, 0, 6.5, 5.5)
    const hint = createUseHint()
    const alphas: number[] = []
    for (let i = 0; i < 20; i++) {
      runTicks(w, IDLE, 1)
      const a = hint.update(viewOf(w)).tag?.alpha ?? 0
      expect(hint.update(viewOf(w)).tag?.alpha ?? 0).toBe(a)
      alphas.push(a)
    }
    expect(alphas).toEqual([...alphas].sort((a, b) => a - b))
    expect(alphas.at(-1)).toBe(1)
  })

  it('hangs below the thing when the player stands north of it, so it never sits on their head', () => {
    const w = room()
    door(w, 6, 4)
    const p = spawnPlayer(w, 0, 6.5, 3.5)
    const hint = createUseHint()
    expect(settle(w, hint).tag?.below).toBe(true)
    at(p, 6.5, 5.5)
    expect(settle(w, hint).tag?.below).toBe(false)
  })
})

describe('the sim cannot tell the hint is watching', () => {
  it('two runs, one read every frame and one never, end byte for byte alike', () => {
    const run = (watch: boolean): World => {
      const w = room()
      door(w, 5, 4, { locked: true, lockLevel: 1 })
      spawnObject(w, 'vending', 7, 4)
      spawnNpc(w, 'mutant', 9.5, 6.5)
      spawnPlayer(w, 0, 6.5, 5.5)
      const hint = createUseHint()
      for (let i = 0; i < 200; i++) {
        if (watch) hint.update(viewOf(w))
        runTicks(w, new Map([[0, { moveX: Math.sin(i / 9), moveY: Math.cos(i / 7), interact: i % 13 === 0, attack: i % 5 === 0 }]]), 1)
      }
      return w
    }
    expectWorldEqual(run(true), run(false))
  })
})
