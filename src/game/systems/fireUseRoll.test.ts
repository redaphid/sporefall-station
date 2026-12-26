// Feature: FIRE and USE are SEPARATE buttons; the dodge-roll fallback lives on
// the USE button ONLY.
//  FIRE (attack): ALWAYS fires the one permanent weapon. It never diverts to a
//    held item. That divert rule existed only while weapons shared the hotbar
//    and you could cycle back to your gun; with a permanent, unselectable weapon
//    there is nothing to cycle back to, so it would leave a player holding a
//    grenade unable to ever shoot again.
//  USE (throwItem): use the held/active usable item; nothing usable → dodge-roll.
// Tests set state exactly, run the REAL systems (combatSystem / tickWorld), and
// assert — adversarial cases included (cooldown gating, full-HP waste, co-op).

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Entity, ItemStack } from '../entity'
import { spawnPlayer } from '../player'
import { deserializeWorld, serializeWorld } from '../serialize'
import { emptyInput, type InputCmd } from '../types'
import { tickWorld, type World } from '../world'
import { combatSystem } from './combat'
import { CONSUMABLES, WEAPONS } from '../data/items'
import { ROLL_COOLDOWN, ROLL_TICKS } from './roll'
import { arm, expectWorldEqual, frozenWorld, runTicks } from '../testkit'

// The item cull emptied the CONSUMABLE class outright (bandage/medkit/burger/
// adrenaline were all of it), but this file tests BUTTON ARBITRATION -- FIRE vs
// USE vs the dodge-roll fallback -- and several of those rules are only
// observable with a consumable in hand: "USE heals and does NOT roll" cannot be
// shown with a grenade, which throws. The consumable machinery is deliberately
// retained (see data/items.ts), so the suite registers one test consumable for
// the duration of each test and removes it again. Nothing escapes the file, and
// the day a real consumable is added these are the tests that already prove the
// pipeline works. Cases needing only SOME held item use the grenade, which ships.
const STIM = 'testStim'
beforeEach(() => {
  CONSUMABLES[STIM] = { id: STIM, name: 'Test Stim', heal: 30 }
})
afterEach(() => {
  delete CONSUMABLES[STIM]
})

/** A one-slot input map with `attack` (the fire button) pressed. */
const fire = (extra: Partial<InputCmd> = {}): Map<number, InputCmd> =>
  new Map([[0, { ...emptyInput(), attack: true, ...extra }]])

/** A one-slot input map with `throwItem` (the use button) pressed. */
const use = (extra: Partial<InputCmd> = {}): Map<number, InputCmd> =>
  new Map([[0, { ...emptyInput(), throwItem: true, ...extra }]])

/** A player on the guaranteed-open spawn tile, facing +x. */
const player = (w: World, id = 0): Entity => {
  const s = w.level.spawn
  const p = spawnPlayer(w, id, s.x, s.y)
  p.facing = 0
  return p
}

const projectiles = (w: World): Entity[] => w.entities.filter((e) => e.kind === 'projectile' && !e.dead)
const bullets = (w: World): Entity[] => projectiles(w).filter((e) => e.archetype === 'projectile')

describe('fire button — FIRE ALWAYS fires the permanent weapon', () => {
  let w: World
  let p: Entity
  beforeEach(() => {
    w = frozenWorld(1, 1)
    p = player(w)
    p.health = { hp: 50, max: 120, iframes: 0 }
  })

  it('fire with a CONSUMABLE HELD → the gun fires; the item is untouched', () => {
    p.loadout!.inventory.push({ itemId: STIM, qty: 1 })
    p.loadout!.activeSlot = 1
    combatSystem(w, fire())
    expect(bullets(w)).toHaveLength(1) // the gun fired
    expect(p.health!.hp).toBe(50) // no heal
    expect(p.loadout!.inventory.find((s) => s.itemId === STIM)!.qty).toBe(1) // not spent
    expect(p.loadout!.activeSlot).toBe(1) // still held
    expect(p.playerCtl!.roll).toBeUndefined()
  })

  it('fire with a throwable HELD → the gun fires; nothing is lobbed', () => {
    // THE SOFT-LOCK GUARD. Under the old arbitration a held grenade made FIRE
    // throw instead of shoot, and with an unselectable weapon there was no way
    // back — the player could never shoot again for the rest of the run.
    p.loadout!.inventory.push({ itemId: 'grenade', qty: 2 })
    p.loadout!.activeSlot = 1
    combatSystem(w, fire())
    expect(bullets(w)).toHaveLength(1)
    expect(projectiles(w).filter((e) => e.archetype === 'grenade')).toHaveLength(0)
    expect(p.loadout!.inventory.find((s) => s.itemId === 'grenade')!.qty).toBe(2)
  })

  it('firing stays possible forever while an item is held (no dead end)', () => {
    p.loadout!.inventory.push({ itemId: 'grenade', qty: 5 })
    p.loadout!.activeSlot = 1
    for (let i = 0; i < 5; i++) {
      p.combat!.cooldown = 0
      combatSystem(w, fire())
    }
    expect(bullets(w)).toHaveLength(5)
  })
})

describe('use button — the held item is what the USE button spends', () => {
  let w: World
  let p: Entity
  beforeEach(() => {
    w = frozenWorld(1, 1)
    p = player(w)
    p.health = { hp: 50, max: 120, iframes: 0 }
  })

  it('use with a consumable held → heals, consumes it, spawns NO bullet', () => {
    p.loadout!.inventory.push({ itemId: STIM, qty: 1 })
    p.loadout!.activeSlot = 1
    combatSystem(w, use())
    expect(p.health!.hp).toBe(80) // 50 + 30 heal
    expect(p.loadout!.inventory.some((s) => s.itemId === STIM)).toBe(false) // consumed
    expect(p.loadout!.activeSlot).toBe(-1)
    expect(projectiles(w)).toHaveLength(0) // no shot
    expect(p.playerCtl!.roll).toBeUndefined() // used an item, did NOT roll
  })

  it('a stacked consumable decrements by one and keeps the slot', () => {
    p.loadout!.inventory.push({ itemId: STIM, qty: 3 })
    p.loadout!.activeSlot = 1
    combatSystem(w, use())
    expect(p.loadout!.inventory.find((s) => s.itemId === STIM)!.qty).toBe(2)
    expect(p.health!.hp).toBe(80)
  })

  it('use with a throwable held → lobs it (a throwable projectile), no gun bullet', () => {
    p.loadout!.inventory.push({ itemId: 'grenade', qty: 2 })
    p.loadout!.activeSlot = 1
    combatSystem(w, use())
    const thrown = projectiles(w).filter((e) => e.archetype === 'grenade')
    expect(thrown).toHaveLength(1) // the grenade is airborne
    expect(bullets(w)).toHaveLength(0) // the gun did NOT also fire
    expect(p.loadout!.inventory.find((s) => s.itemId === 'grenade')!.qty).toBe(1)
    expect(p.playerCtl!.roll).toBeUndefined()
  })

  it('adversarial: using a consumable at FULL HP still consumes it', () => {
    p.health = { hp: 120, max: 120, iframes: 0 }
    p.loadout!.inventory.push({ itemId: STIM, qty: 1 })
    p.loadout!.activeSlot = 1
    combatSystem(w, use())
    expect(p.health!.hp).toBe(120)
    expect(p.loadout!.inventory.some((s) => s.itemId === STIM)).toBe(false) // still spent
    expect(projectiles(w)).toHaveLength(0)
    expect(p.playerCtl!.roll).toBeUndefined()
  })
})

describe('fire button — a weapon in hand fires as before', () => {
  let w: World
  let p: Entity
  beforeEach(() => {
    w = frozenWorld(1, 1)
    p = player(w)
  })

  it('active gun → a bullet spawns, nothing is spent, no roll', () => {
    combatSystem(w, fire())
    expect(bullets(w)).toHaveLength(1)
    // There is no ammo: firing costs nothing, so the slot count never moves. The
    // stack exists to give weapon-mods a home, not to count rounds.
    expect(p.loadout!.inventory[0].qty).toBe(1)
    expect(p.playerCtl!.roll).toBeUndefined()
  })

  it('active melee weapon → swings (sets cooldown), never rolls even with no target', () => {
    p.combat!.weapon = 'pressureLance'
    p.loadout!.inventory = [{ itemId: 'pressureLance', qty: 16 }]
    p.loadout!.activeSlot = 0
    combatSystem(w, fire())
    expect(p.combat!.cooldown).toBeGreaterThan(0) // a swing happened
    expect(p.playerCtl!.roll).toBeUndefined()
    expect(projectiles(w)).toHaveLength(0)
  })

  it('bare fists (empty hands, no slot) PUNCH — they do NOT roll', () => {
    // Fists are a real attack, so unarmed FIRE swings. FIRE never rolls at all —
    // the dodge-roll fallback is on the USE button (see the use-button suites).
    p.combat!.weapon = 'fists'
    p.loadout!.inventory = []
    p.loadout!.activeSlot = -1
    combatSystem(w, fire())
    expect(p.combat!.cooldown).toBeGreaterThan(0) // fists cooldown → it swung
    expect(p.playerCtl!.roll).toBeUndefined()
  })
})

describe('fire button — nothing to fire is a DRY no-op, never a roll', () => {
  let w: World
  let p: Entity
  beforeEach(() => {
    w = frozenWorld(1, 1)
    p = player(w)
  })

  it('an out-of-ammo gun → fire clicks: no roll (the fallback is not on FIRE)', () => {
    p.loadout!.inventory = [{ itemId: 'rivetDriver', qty: 0 }] // a zero count is meaningless now
    p.loadout!.activeSlot = 0
    combatSystem(w, fire({ moveX: 1 }))
    // The load-bearing guarantee: FIRE never backflips.
    expect(p.playerCtl!.roll).toBeUndefined()
    // A gun can never read as empty — qty is not ammo — so it fires regardless.
    expect(projectiles(w)).toHaveLength(1)
  })

  it('holding fire NEVER rolls across a full roll cycle', () => {
    p.loadout!.inventory = [{ itemId: 'rivetDriver', qty: 0 }]
    p.loadout!.activeSlot = 0
    let rollStarts = 0
    const span = ROLL_TICKS + ROLL_COOLDOWN + 5
    for (let t = 0; t < span; t++) {
      const before = w.events.length
      tickWorld(w, fire({ moveX: 1 }))
      rollStarts += w.events.slice(before).filter((ev) => ev.type === 'roll').length
    }
    expect(rollStarts).toBe(0) // FIRE never rolls
    // And it keeps firing: a zero slot count is not an empty magazine.
    expect(bullets(w).length).toBeGreaterThan(0)
  })
})

describe('use button — nothing usable → dodge-roll (the backflip)', () => {
  let w: World
  let p: Entity
  beforeEach(() => {
    w = frozenWorld(1, 1)
    p = player(w)
  })

  it('empty hands (no usable item) → USE rolls, along the move vector', () => {
    p.loadout!.inventory = [] // nothing to use
    p.loadout!.activeSlot = -1
    combatSystem(w, use({ moveX: 1 }))
    const roll = p.playerCtl!.roll
    expect(roll).toBeDefined()
    expect(roll!.untilTick).toBe(w.tick + ROLL_TICKS)
    expect(roll!.dirX).toBeCloseTo(1, 6)
    expect(projectiles(w)).toHaveLength(0)
  })

  it('an out-of-ammo gun active (not a usable item) → USE rolls', () => {
    p.loadout!.inventory = [{ itemId: 'rivetDriver', qty: 0 }]
    p.loadout!.activeSlot = 0
    combatSystem(w, use({ moveX: 1 }))
    expect(p.playerCtl!.roll).toBeDefined()
    expect(projectiles(w)).toHaveLength(0)
  })

  it('the roll direction falls back to facing when the stick is centred', () => {
    p.loadout!.inventory = []
    p.loadout!.activeSlot = -1
    p.facing = Math.PI / 2 // down
    combatSystem(w, use()) // no move input
    const roll = p.playerCtl!.roll!
    expect(roll.dirX).toBeCloseTo(0, 6)
    expect(roll.dirY).toBeCloseTo(1, 6)
  })

  it('edge case: USE with a usable item HELD always uses it, never rolls', () => {
    p.health = { hp: 50, max: 120, iframes: 0 }
    p.loadout!.inventory = [{ itemId: STIM, qty: 1 }]
    p.loadout!.activeSlot = 0
    combatSystem(w, use({ moveX: 1 })) // moving AND a usable item in hand
    expect(p.health!.hp).toBe(80) // healed
    expect(p.playerCtl!.roll).toBeUndefined() // used the item, did NOT roll
    expect(p.loadout!.inventory).toHaveLength(0)
  })

  it('adversarial: a re-press mid-roll does NOT re-roll (anti-chain gate holds)', () => {
    p.loadout!.inventory = []
    p.loadout!.activeSlot = -1
    combatSystem(w, use({ moveX: 1 }))
    const first = { ...p.playerCtl!.roll! }
    w.tick += Math.floor(ROLL_TICKS / 2) // still mid-roll window
    combatSystem(w, use({ moveX: 0, moveY: 1 })) // mash use again
    expect(p.playerCtl!.roll).toEqual(first) // unchanged — no second roll
  })

  it('adversarial: a re-press during the post-roll COOLDOWN does not re-roll', () => {
    p.loadout!.inventory = []
    p.loadout!.activeSlot = -1
    combatSystem(w, use({ moveX: 1 }))
    const first = { ...p.playerCtl!.roll! }
    w.tick = first.cooldownUntilTick - 1 // window over, still cooling down
    combatSystem(w, use({ moveX: 0, moveY: 1 }))
    expect(p.playerCtl!.roll).toEqual(first) // still gated by cooldown
  })
})

describe('use→roll fallback — integration through the full tick pipeline', () => {
  it('holding use with empty hands rolls, waits out the cooldown, then rolls again', () => {
    const w = frozenWorld(1, 1)
    const p = player(w)
    p.loadout!.inventory = []
    p.loadout!.activeSlot = -1
    // Hold use for a full roll+cooldown cycle plus a couple ticks. Real pipeline:
    // rollSystem clears the spent roll at cooldownUntilTick, then combatSystem
    // re-rolls the SAME tick — so exactly two roll starts, no chain-lock between.
    let rollStarts = 0
    const span = ROLL_TICKS + ROLL_COOLDOWN + 2
    for (let t = 0; t < span; t++) {
      const before = w.events.length
      tickWorld(w, use({ moveX: 1 }))
      rollStarts += w.events.slice(before).filter((ev) => ev.type === 'roll').length
    }
    expect(rollStarts).toBe(2)
    expect(bullets(w)).toHaveLength(0)
    expect(p.dead).toBeFalsy()
  })
})

// Nobody lets go of the trigger to reach for a grenade. For a long while nobody who
// held on got to throw one either: 58 presses in 60 went nowhere.
describe('use button — with FIRE held down', () => {
  /** What a throw has always cost, in ticks: to the next throw, and to the gun. */
  const PRICE = 20
  const GUNS = Object.values(WEAPONS).filter((d) => !d.natural)

  /** Hold FIRE from the first tick, and press USE on the ticks in `presses`.
   * Returns the ticks on which the weapon went off and those on which one left the bag. */
  const hold = (w: World, p: Entity, ticks: number, presses: (t: number) => boolean) => {
    const bag = (): number => p.loadout!.inventory.reduce((n, s) => n + (s.itemId === 'grenade' || s.itemId === STIM ? s.qty : 0), 0)
    const shots: number[] = []
    const spent: number[] = []
    for (let t = 0; t < ticks; t++) {
      const [had, waiting] = [bag(), p.combat!.cooldown]
      runTicks(w, fire({ throwItem: presses(t), aimX: 1 }), 1)
      if (bag() < had) spent.push(t)
      else if (p.combat!.cooldown > waiting) shots.push(t)
    }
    return { shots, spent }
  }
  const soldier = (weapon: string, grenades = 0): { w: World; p: Entity } => {
    const w = frozenWorld(1, 1)
    const p = player(w)
    arm(p, weapon)
    p.loadout!.inventory = p.loadout!.inventory.filter((s) => s.itemId === weapon)
    if (grenades > 0) p.loadout!.inventory.push({ itemId: 'grenade', qty: grenades })
    return { w, p }
  }

  it.each(GUNS)('$id: every press throws, whichever tick it falls on, and costs the gun the same', ({ id, cooldownTicks }) => {
    for (let after = 0; after < cooldownTicks; after++) {
      const { w, p } = soldier(id, 3)
      const press = 2 * cooldownTicks + after
      const { shots, spent } = hold(w, p, 6 * cooldownTicks + PRICE, (t) => t === press)
      expect(spent, `${after} ticks after a shot`).toEqual([press])
      const next = shots.findIndex((t) => t > press)
      expect(shots[next] - shots[next - 1], `${after} ticks after a shot`).toBe(cooldownTicks + PRICE)
      const quiet = shots.slice(1).map((t, i) => t - shots[i])
      expect(quiet.filter((gap) => gap !== cooldownTicks)).toHaveLength(1)
    }
  })

  it('leaning on both buttons throws one every twenty ticks and fires nothing, until the bag is empty', () => {
    const { w, p } = soldier('rivetDriver', 4)
    const { shots, spent } = hold(w, p, 200, (t) => t <= 3 * PRICE)
    expect(spent).toEqual([0, 1, 2, 3].map((n) => n * PRICE))
    expect(shots[0]).toBe(4 * PRICE) // and then the gun speaks up again
    expect(shots.length).toBeGreaterThan(3)
  })

  it('a gun that reloads after a run of shots gets no shorter reload out of a throw', () => {
    const { w, p } = soldier('rivetDriver', 3)
    const wand = (): ItemStack['mods'] => ['frost', 'incendiary', 'shock'].map((id) => ({ id, stacks: 1 }))
    p.loadout!.inventory[0].mods = wand()
    const shots = hold(w, p, 300, () => false).shots
    expect(new Set(shots.slice(1).map((t, i) => t - shots[i])).size).toBeGreaterThan(1) // it does stop to reload
    for (let press = 0; press < 120; press += 7) {
      const again = soldier('rivetDriver', 3)
      again.p.loadout!.inventory[0].mods = wand()
      const thrown = hold(again.w, again.p, 300, (t) => t === press)
      expect(thrown.spent).toEqual([press])
      expect(thrown.shots).toEqual([...shots.filter((t) => t < press), ...shots.filter((t) => t >= press).map((t) => t + PRICE)].filter((t) => t < 300))
    }
  })

  it('medicine goes down the same way: one dose a press, and the gun waits while you swallow', () => {
    for (let after = 0; after < WEAPONS.rivetDriver.cooldownTicks; after++) {
      const { w, p } = soldier('rivetDriver')
      p.loadout!.inventory.push({ itemId: STIM, qty: 2 })
      p.loadout!.activeSlot = 1
      const press = 36 + after
      hold(w, p, press, () => false)
      p.health = { hp: 40, max: 120, iframes: 0 }
      const { shots, spent } = hold(w, p, 60, (t) => t === 0)
      expect(spent, `${after} ticks after a shot`).toEqual([0])
      expect(p.health.hp).toBeGreaterThanOrEqual(70)
      expect(p.loadout!.inventory[1]).toEqual({ itemId: STIM, qty: 1 })
      expect(shots[0], `${after} ticks after a shot`).toBe((WEAPONS.rivetDriver.cooldownTicks - after) % WEAPONS.rivetDriver.cooldownTicks + PRICE)
    }
  })

  it('an empty bag neither tumbles you out of your aim nor costs you a shot', () => {
    const plain = soldier('rivetDriver')
    const mashing = soldier('rivetDriver')
    const { shots } = hold(plain.w, plain.p, 90, () => false)
    expect(hold(mashing.w, mashing.p, 90, (t) => t % 18 !== 0).shots).toEqual(shots)
    expect(mashing.p.playerCtl!.roll).toBeUndefined()
    expectWorldEqual(mashing.w, plain.w)
  })

  it('hands that are full, frozen or not your own throw nothing', () => {
    const cases: Record<string, (w: World, p: Entity) => void> = {
      'mid-roll': (w, p) => (p.playerCtl!.roll = { untilTick: w.tick + 9, cooldownUntilTick: w.tick + 30, dirX: 1, dirY: 0 }),
      stunned: (_w, p) => (p.status = { stun: 9, sleep: 0, hitFlashUntil: 0, cloakUntil: 0 }),
      asleep: (_w, p) => (p.status = { stun: 0, sleep: 9, hitFlashUntil: 0, cloakUntil: 0 }),
      down: (_w, p) => (p.playerCtl!.downed = { bleedTicks: 300, reviveProgress: 0 }),
    }
    for (const [name, befall] of Object.entries(cases)) {
      const { w, p } = soldier('rivetDriver', 2)
      p.combat!.cooldown = 5
      befall(w, p)
      combatSystem(w, fire({ throwItem: true }))
      expect(p.loadout!.inventory.find((s) => s.itemId === 'grenade')!.qty, name).toBe(2)
      expect(p.playerCtl!.throwReadyTick, name).toBeUndefined()
    }
  })

  it('a save made between two throws goes on as if nothing had happened, and the wait leaves no trace', () => {
    const { w } = soldier('rivetDriver', 5)
    expect(JSON.stringify(serializeWorld(w))).not.toContain('throwReadyTick')
    runTicks(w, fire({ throwItem: true, aimX: 1 }), 47)
    const copy = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))))
    for (const each of [w, copy]) runTicks(each, fire({ throwItem: true, aimX: 1 }), 31)
    expectWorldEqual(copy, w)
    runTicks(w, fire({ aimX: 1 }), PRICE + 1)
    expect(JSON.stringify(serializeWorld(w))).not.toContain('throwReadyTick')
  })

  it('one throwing does not hold up the other', () => {
    const { w, p } = soldier('rivetDriver', 2)
    const other = spawnPlayer(w, 1, p.pos.x + 2, p.pos.y)
    other.loadout!.inventory.push({ itemId: 'grenade', qty: 2 })
    const both = (a: boolean, b: boolean): Map<number, InputCmd> =>
      new Map([a, b].map((throwItem, slot) => [slot, { ...emptyInput(), attack: true, throwItem }]))
    const left = (): number[] => [p, other].map((e) => e.loadout!.inventory.find((s) => s.itemId === 'grenade')?.qty ?? 0)
    runTicks(w, both(true, false), 1)
    runTicks(w, both(true, true), 1)
    expect(left()).toEqual([1, 1])
  })
})

describe('fire button — co-op resolves per player independently', () => {
  it('one player heals off a consumable while the other fires a gun, same tick', () => {
    const w = frozenWorld(1, 1)
    const s = w.level.spawn
    const healer = spawnPlayer(w, 0, s.x, s.y)
    healer.facing = 0
    healer.health = { hp: 40, max: 120, iframes: 0 }
    healer.loadout!.inventory.push({ itemId: STIM, qty: 1 })
    healer.loadout!.activeSlot = 1

    const gunner = spawnPlayer(w, 1, s.x + 2, s.y)
    gunner.facing = 0
    // gunner keeps the default pistol loadout

    // The healer presses USE, the gunner presses FIRE, in the same tick: each
    // player's buttons resolve against their own loadout only.
    combatSystem(
      w,
      new Map([
        [0, { ...emptyInput(), throwItem: true }],
        [1, { ...emptyInput(), attack: true }],
      ]),
    )

    expect(healer.health!.hp).toBe(70) // 40 + 30
    expect(healer.loadout!.inventory.some((s2) => s2.itemId === STIM)).toBe(false)
    const gunnerBullets = bullets(w).filter((b) => b.projectile!.ownerId === gunner.id)
    expect(gunnerBullets).toHaveLength(1)
    expect(bullets(w).filter((b) => b.projectile!.ownerId === healer.id)).toHaveLength(0)
  })

  it('co-op USE: one player rolls (empty hands) while the other uses an item, same tick', () => {
    const w = frozenWorld(1, 1)
    const s = w.level.spawn
    const roller = spawnPlayer(w, 0, s.x, s.y)
    roller.facing = 0
    roller.loadout!.inventory = [] // nothing usable → rolls
    roller.loadout!.activeSlot = -1

    const healer = spawnPlayer(w, 1, s.x + 2, s.y)
    healer.facing = 0
    healer.health = { hp: 40, max: 120, iframes: 0 }
    healer.loadout!.inventory = [{ itemId: STIM, qty: 1 }]
    healer.loadout!.activeSlot = 0

    combatSystem(
      w,
      new Map([
        [0, { ...emptyInput(), throwItem: true, moveX: 1 }],
        [1, { ...emptyInput(), throwItem: true }],
      ]),
    )

    expect(roller.playerCtl!.roll).toBeDefined() // empty-handed use → backflip
    expect(healer.playerCtl!.roll).toBeUndefined() // used the item instead
    expect(healer.health!.hp).toBe(70)
  })
})

describe('use→roll fallback — determinism / serialization', () => {
  it('a use-triggered roll round-trips and replays byte-identically', () => {
    const w = frozenWorld(9, 1)
    const p = player(w)
    p.loadout!.inventory = []
    p.loadout!.activeSlot = -1
    tickWorld(w, use({ moveX: 1 })) // use with empty hands → roll begins
    const json = serializeWorld(w)
    const a = deserializeWorld(json)
    const b = deserializeWorld(json)
    for (let i = 0; i < ROLL_TICKS + ROLL_COOLDOWN + 5; i++) {
      tickWorld(a, new Map([[0, emptyInput()]]))
      tickWorld(b, new Map([[0, emptyInput()]]))
    }
    expect(serializeWorld(a)).toEqual(serializeWorld(b))
  })
})
