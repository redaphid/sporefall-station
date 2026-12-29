import { describe, expect, it } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { addItem } from '../game/systems/inventory'
import { runTicks, walledRoom, worldFromRows } from '../game/testkit'
import { computeTouchLabels } from './touchLabels'

const player = (abilityCooldown = 0): Entity => {
  const p = makeEntity('player', 'player', 0, 0)
  p.combat = { weapon: 'rivetDriver', cooldown: 0 }
  p.playerCtl = {
    playerId: 0,
    abilityCooldown,
    cash: 0,
    misdeedUntilTick: 0,
  }
  p.loadout = { inventory: [], activeSlot: -1 }
  return p
}

const view = (self: Entity | undefined, entities: Entity[] = []): RenderView =>
  ({ entities, self } as unknown as RenderView)

const door = (open: boolean, locked = false): Entity => {
  const e = makeEntity('door', 'door.wood', 0.5, 0)
  e.interact = { verb: 'open', range: 1.3 }
  e.door = { open, locked, lockLevel: 1 }
  return e
}

describe('computeTouchLabels', () => {
  it('falls back to bare labels with no self', () => {
    expect(computeTouchLabels(view(undefined))).toEqual({
      atk: 'ATK',
      use: 'USE',
      useEnabled: false,
      spc: 'SPC',
      spcEnabled: false,
      thrw: 'THROW',
      throwEnabled: false,
    })
  })

  it('ATK shows the equipped weapon name', () => {
    expect(computeTouchLabels(view(player())).atk).toBe('Rivet Driver')
    const bare = player()
    bare.combat = undefined
    expect(computeTouchLabels(view(bare)).atk).toBe('Fists')
  })

  it('USE is disabled and generic when nothing is in range', () => {
    const labels = computeTouchLabels(view(player()))
    expect(labels.use).toBe('USE')
    expect(labels.useEnabled).toBe(false)
  })

  it('USE reads Open/Close/Pick lock from the nearest door', () => {
    expect(computeTouchLabels(view(player(), [door(false)])).use).toBe('Open')
    expect(computeTouchLabels(view(player(), [door(true)])).use).toBe('Close')
    expect(computeTouchLabels(view(player(), [door(false, true)])).use).toBe('Pick lock')
    expect(computeTouchLabels(view(player(), [door(false)])).useEnabled).toBe(true)
  })

  it('USE says what a usable object gives', () => {
    const vending = makeEntity('interactable', 'vending', 0.5, 0)
    vending.interact = { verb: 'use', range: 1.3 }
    expect(computeTouchLabels(view(player(), [vending])).use).toBe('Take 10 scrip')
  })

  it('ignores interactables out of range', () => {
    const far = door(false)
    far.pos = { x: 5, y: 0 }
    expect(computeTouchLabels(view(player(), [far])).useEnabled).toBe(false)
  })

  // Two buttons lob grenades. One of them is counted.
  it('THROW counts down as they fly, and rests when the last one has; the other one stays as it was', () => {
    const w = worldFromRows(walledRoom(20, 12), { hostile: false })
    const me = spawnPlayer(w, 0, 4.5, 5.5)
    const says = () => {
      const { thrw, throwEnabled, spc } = computeTouchLabels(view(me))
      return [thrw, throwEnabled, spc]
    }
    expect(says()).toEqual(['THROW', false, 'Grenade'])
    addItem(me.loadout!.inventory, 'grenade', 2)
    expect(says()).toEqual(['THROW ×2', true, 'Grenade'])
    const seen: unknown[] = []
    for (let i = 0; i < 90; i++) {
      runTicks(w, new Map([[0, { throwItem: i % 30 === 0, aimX: 1 }]]), 1)
      if (says().join() !== seen.at(-1)) seen.push(says().join())
    }
    expect(seen).toEqual(['THROW ×1,true,Grenade', 'THROW,false,Grenade'])
  })

  it('SPC shows the class ability and cooldown state', () => {
    const ready = computeTouchLabels(view(player(0)))
    expect(ready.spc).toBe('Grenade')
    expect(ready.spcEnabled).toBe(true)

    const cooling = computeTouchLabels(view(player(90)))
    expect(cooling.spc).toBe('Grenade 3s')
    expect(cooling.spcEnabled).toBe(false)
  })
})

describe('USE while lockpicking', () => {
  it('shows Picking… for the whole channel, then returns to the target verb', () => {
    const self = player()
    self.playerCtl!.channel = { kind: 'lockpick', targetId: 7, ticksLeft: 30, total: 60 }
    const d = door(false, true)
    const labels = computeTouchLabels(view(self, [self, d]))
    expect(labels.use).toBe('Picking…')
    expect(labels.useEnabled).toBe(true)
    self.playerCtl!.channel = undefined
    expect(computeTouchLabels(view(self, [self, d])).use).toBe('Pick lock')
  })

  it('ADVERSARIAL: Picking… wins even if the nearest interactable changed mid-channel', () => {
    const self = player()
    self.playerCtl!.channel = { kind: 'lockpick', targetId: 7, ticksLeft: 5, total: 60 }
    const other = door(false, false) // an unlocked door crept closer
    expect(computeTouchLabels(view(self, [self, other])).use).toBe('Picking…')
  })
})
