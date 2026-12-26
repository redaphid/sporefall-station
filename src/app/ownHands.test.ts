// They let go of the trigger, counted to a number nobody had told them, and jumped.

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CONSUMABLES, THROWABLES, WEAPONS } from '../game/data/items'
import type { ItemStack } from '../game/entity'
import { MODS } from '../game/data/mods'
import { spawnPlayer } from '../game/player'
import { hasUsable, useHeld } from '../game/systems/inventory'
import { arm, runTicks, walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type InputCmd } from '../game/types'
import { createOwnHands, type OwnBag } from './ownHands'

const cmd = (seq: number, o: Partial<InputCmd> = {}): InputCmd => ({ ...emptyInput(), seq, ...o })
const gun: ItemStack = { itemId: 'rivetDriver', qty: 1 }
const grenade: ItemStack = { itemId: 'grenade', qty: 1 }
const bag = (...inventory: ItemStack[]): OwnBag => ({ inventory, activeSlot: 0, weapon: 'rivetDriver' })

/** Each mod by itself, and lists long enough to make a gun stop and reload. */
const LOADS = [[], ...Object.keys(MODS).map((id) => [id]), ['frost', 'shock'], ['heavy', 'frost', 'shock', 'incendiary'], ['incendiary', 'glassCannon', 'frost', 'rapid', 'shock']]

const SALVE = 'testSalve'
beforeEach(() => void (CONSUMABLES[SALVE] = { id: SALVE, name: 'Test Salve', heal: 5 }))
afterEach(() => void delete CONSUMABLES[SALVE])

describe('what is in the bag', () => {
  it('is of use exactly when the host finds a use for it', () => {
    const things = [gun, ...Object.keys(THROWABLES).map((itemId) => ({ itemId, qty: 1 })), { itemId: SALVE, qty: 1 }, { itemId: 'canister', qty: 1 }, { itemId: 'nobody-knows', qty: 1 }]
    const bags = [[], ...things.map((a) => [a]), ...things.flatMap((a) => things.map((b) => [a, b]))]
    const w = worldFromRows(walledRoom(12, 12))
    const p = spawnPlayer(w, 0, 6, 6)
    const answers = new Set<boolean>()
    for (const inventory of bags) for (let activeSlot = -1; activeSlot <= inventory.length; activeSlot++) {
      p.loadout = { inventory: structuredClone(inventory), activeSlot }
      const foreseen = hasUsable(p.loadout)
      expect(useHeld(w, p), JSON.stringify(p.loadout)).toBe(foreseen)
      answers.add(foreseen)
    }
    expect(answers.size).toBe(2)
  })
})

describe('the throw button, as a friend may count on it', () => {
  it('throws what there is, and is a backflip when there is nothing', () => {
    const hands = createOwnHands()
    expect(hands.press(cmd(1), bag(gun, grenade))).toBe('throw')
    expect(hands.press(cmd(1), bag(gun))).toBe('flip')
    expect(hands.press(cmd(1), { inventory: [], activeSlot: -1, weapon: 'fists' })).toBe('flip')
  })

  it('is anybody’s guess before the host has said what we carry', () => {
    const hands = createOwnHands()
    hands.did(cmd(1, { throwItem: true, attack: true }), undefined)
    expect(hands.press(cmd(99), undefined)).toBe('flip?')
    expect(hands.press(cmd(2), bag(gun))).toBe('flip')
  })

  it('is not counted on until the last thing thrown has let the gun go', () => {
    const hands = createOwnHands()
    for (let seq = 10; seq < 14; seq++) hands.did(cmd(seq, { throwItem: true }), bag(gun, grenade)) // a long press is one throw
    expect(hands.press(cmd(29), bag(gun))).toBe('flip?')
    expect(hands.press(cmd(30), bag(gun))).toBe('flip')
  })

  it('is never promised while the host would say no, with any gun and any mod on it', () => {
    const ids = Object.values(WEAPONS).filter((d) => !d.natural).map((d) => d.id)
    let [sure, asked] = [0, 0]
    for (const weapon of ids) for (const mods of LOADS) {
      const w = worldFromRows(walledRoom(24, 12), { seed: 7 })
      const p = spawnPlayer(w, 0, 6, 6)
      arm(p, weapon)
      const stack = p.loadout!.inventory.find((s) => s.itemId === weapon)!
      stack.mods = mods.map((id) => ({ id, stacks: 1 }))
      p.loadout!.inventory = [stack]
      const hands = createOwnHands()
      for (let seq = 1; seq <= 100; seq++) {
        const now = cmd(seq, { attack: seq > 5 && seq < 40 })
        const mine: OwnBag = { ...p.loadout!, weapon: p.combat!.weapon }
        const promised = hands.press(now, mine) === 'flip'
        if (promised) sure++
        else asked++
        if (promised) expect(p.combat!.cooldown, `${weapon} with ${mods.join()}, input ${seq}`).toBeLessThanOrEqual(0)
        hands.did(now, mine)
        runTicks(w, new Map([[0, now]]), 1)
      }
      expect(hands.press(cmd(400), bag(stack)), `${weapon} with ${mods.join()}`).toBe('flip')
    }
    expect(sure).toBeGreaterThan(asked / 4)
  })
})
