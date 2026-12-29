import { isAsleep } from '../asleep'
import { PLAYER_START_WEAPON, SPECIAL_COOLDOWN_TICKS, starterLoadout } from '../player'
import { CONSUMABLES, itemClass } from '../data/items'
import { isModId } from '../data/mods'
import { OBJECTS } from '../data/objects'
import { SPAWN_GRACE_TICKS, type Entity } from '../entity'
import type { InputCmd } from '../types'
import { type World } from '../world'
import { addItem, applyModPickup } from './inventory'
import { circleOverlapsTile } from './movement'
import { useObject } from './objects'
import { fireAt } from './fire'
import { vlen } from '../simMath'

export const INTERACT_RANGE = 1.3
/** How far over something jammed against a shut door you can lean to work it: with
 * a bunk in between, standing at ease puts you 1.65 from the door. */
const LEAN_RANGE = 1.7
/** How far a channeling picker may drift from the door before the pick drops. Past
 * LEAN_RANGE, so that nothing you can begin is out of reach before it is done. */
const PICK_BREAK_RANGE = 1.75
/** Two bodies this near to touching count as touching. */
const LEAN_SLACK = 0.12
/** Deliberate stick input past this magnitude cancels a pick channel. */
const PICK_MOVE_DEADZONE = 0.25
/** Per-tick displacement past this cancels a pick — real knockback/teleport,
 * NOT the sub-0.05 nudges pushApart deals when an NPC brushes past. */
const PICK_DRIFT_CANCEL = 0.15

/**
 * Pick-channel length per lock level, in ticks (30 = 1s). EVERY lock is
 * pickable by the default player — there are no class perks anymore, so the
 * lock level buys TIME EXPOSED, never a dead end. Tuned so a bunker's three
 * serial doors (floor 3+, L2) cost ~10.5s of channeling total.
 *   L1 (floor 1-2 mission doors)  2.0s
 *   L2 (floor 3+ mission doors)   3.5s
 *   L3 (reserved for set-pieces)  5.0s
 * Out-of-range levels clamp into the table: a mis-set lockLevel can never
 * produce an unpickable door.
 */
export const PICK_TICKS_BY_LEVEL: readonly number[] = [60, 60, 105, 150]
export const pickTicks = (lockLevel: number): number =>
  PICK_TICKS_BY_LEVEL[Math.max(1, Math.min(PICK_TICKS_BY_LEVEL.length - 1, Math.floor(lockLevel)))]

export const REVIVE_TICKS = 90 // 3s of teammate proximity
/** Fraction of max HP a revived player comes back with — a low, exposed start. */
const REVIVE_HP_FRACTION = 0.3

/** How much a burning cell erodes an overgrown hatch's growth, and how often. */
const GROWTH_EROSION = 1
const GROWTH_EROSION_INTERVAL = 6

/** Un-overgrow a hatch (fire ate the bog, or its Spore Node died): it becomes a
 * plain open, passable doorway. One place does the mutation + event. */
const clearOvergrowth = (w: World, d: Entity, via: 'fire' | 'node' | 'breach'): void => {
  const door = d.door!
  door.overgrown = false
  door.growthHp = 0
  door.locked = false
  door.open = true
  w.events.push({ type: 'sealOpen', entityId: d.id, via })
}

/**
 * Reconcile every hatch's SEAL against the world each tick — the systemic half
 * of the door mechanic, independent of any player pressing E:
 *  - an OVERGROWN hatch clears when its linked Spore Node dies, or when fire
 *    (a cell fire or a lingering `burning` status) erodes its `growthHp` to 0;
 *  - a POWER biolock auto-unseals while its wing's grid is cut (World.powerCut),
 *    and re-seals if power is restored — so cutting power really is a key.
 * Runs before player interaction so a just-cut wing is openable this same tick.
 */
export const sealSystem = (w: World): void => {
  for (const d of w.entities) {
    if (!d.door || d.dead) continue
    const door = d.door
    if (door.overgrown) {
      // The Spore Node feeding this growth died → the seal rots away.
      if (door.nodeId !== undefined) {
        const node = w.byId.get(door.nodeId)
        if (!node || node.dead) {
          clearOvergrowth(w, d, 'node')
          continue
        }
      }
      // Fire erodes the bog: a cell fire on the hatch, or a `burning` status
      // caught earlier, gnaws `growthHp` down on a timer until it gives way.
      const burning = fireAt(w, Math.floor(d.pos.x), Math.floor(d.pos.y)) || d.fx?.burning !== undefined
      if (burning && w.tick % GROWTH_EROSION_INTERVAL === 0) {
        door.growthHp = (door.growthHp ?? 0) - GROWTH_EROSION
        if (door.growthHp <= 0) clearOvergrowth(w, d, 'fire')
      }
      continue
    }
    // Power biolock tracks its wing's grid: unseal on cut, re-seal on restore.
    if (door.sealKind === 'power' && door.wing) {
      const cut = w.powerCut[door.wing] === true
      if (cut && door.locked) {
        door.locked = false
        w.events.push({ type: 'sealOpen', entityId: d.id, via: 'power' })
      } else if (!cut && !door.locked && !door.open) {
        door.locked = true // power restored while shut → the seal re-engages
      }
    }
  }
}

export const interactionSystem = (w: World, inputs: Map<number, InputCmd>): void => {
  sealSystem(w)
  for (const p of w.entities) {
    if (!p.playerCtl || p.dead) continue
    if (p.playerCtl.downed) {
      bleedAndRevive(w, p)
      continue
    }
    autoPickup(w, p)
    const cmd = inputs.get(p.playerCtl.playerId)
    runChannel(w, p, cmd)
    if (cmd?.interact) handleInteract(w, p)
  }
}

const autoPickup = (w: World, p: Entity): void => {
  for (const e of w.entities) {
    if (!e.pickup || e.dead) continue
    const dx = e.pos.x - p.pos.x
    const dy = e.pos.y - p.pos.y
    const rr = e.radius + p.radius
    if (dx * dx + dy * dy >= rr * rr) continue
    // A weapon-mod pickup mods the grabber's own equipped gun (per-player, so co-op
    // stays consistent with every other pickup). No moddable weapon in hand → leave
    // it on the ground to grab after finding a gun, rather than wasting the mod.
    if (isModId(e.pickup.itemId)) {
      const res = applyModPickup(p, e.pickup.itemId)
      if (res) {
        e.dead = true
        w.events.push({ type: 'modPickup', entityId: e.id, byId: p.id, modId: res.modId, weapon: res.weapon, maxed: res.maxed })
      }
      continue
    }
    if (collect(p, e)) {
      e.dead = true
      w.events.push({ type: 'pickup', entityId: e.id, byId: p.id, itemId: e.pickup.itemId })
    }
  }
}

/**
 * The first live BODY whose circle overlaps this door's tile, or undefined if the
 * doorway is clear. "Body" is the same notion movement's pushApart uses for a
 * mover — a live, non-projectile entity with health that isn't static furniture —
 * i.e. exactly the players and NPCs that walk under their own steam and would be
 * entombed by a closing door. The door itself has no `health`, so it never counts
 * as its own occupant. Iterates in array order, so the choice is deterministic.
 */
export const doorwayOccupant = (w: Pick<World, 'entities'>, d: Entity): Entity | undefined => {
  const tx = Math.floor(d.pos.x)
  const ty = Math.floor(d.pos.y)
  for (const e of w.entities) {
    if (e.dead || e.projectile || !e.health || e.kind === 'interactable') continue
    if (e.id === d.id) continue
    if (circleOverlapsTile(e.pos.x, e.pos.y, e.radius, tx, ty)) return e
  }
  return undefined
}

const handleInteract = (w: World, p: Entity): void => {
  const target = nearestInteractable(w.entities, p)
  if (!target) return
  if (OBJECTS[target.archetype]?.use || OBJECTS[target.archetype]?.hackable) {
    useObject(w, p, target)
    return
  }
  if (target.door) {
    const door = target.door
    // An OVERGROWN hatch answers to no hand on the panel — burn it, kill its
    // Spore Node, or breach it. A press just names what it needs.
    if (door.overgrown) {
      w.events.push({ type: 'sealDenied', entityId: target.id, byId: p.id, sealKind: 'overgrown' })
      return
    }
    if (!door.locked) {
      // A door must never SHUT on a body standing in the doorway. movementSystem
      // treats a closed door's tile as fully solid and moveAndCollide only ever
      // commits a position whose whole circle fits, so a body caught inside that
      // tile fails the fit test in every direction — permanently immobile, with no
      // input able to free it (one press of E while stood in your own doorway was
      // enough to brick a character). Refuse the close and say why, exactly like a
      // real door that won't shut on someone in the way. Opening is always allowed.
      const blocker = door.open ? doorwayOccupant(w, target) : undefined
      if (blocker) {
        w.events.push({ type: 'doorBlocked', entityId: target.id, byId: blocker.id })
        return
      }
      door.open = !door.open
      w.events.push({ type: 'doorToggle', entityId: target.id, open: door.open })
      return
    }
    // KEYCARD biolock: the right card in hand pops it instantly (no stand-still
    // channel) — access is a sub-objective (go get the card), not a time-tax.
    if (door.sealKind === 'keycard') {
      if (hasKeycard(p, door.keyId)) {
        door.locked = false
        door.open = true
        w.events.push({ type: 'sealOpen', entityId: target.id, via: 'keycard' })
      } else {
        w.events.push({ type: 'sealDenied', entityId: target.id, byId: p.id, sealKind: 'keycard' })
      }
      return
    }
    // POWER biolock: only a cut wing (auto-unsealed by sealSystem into the
    // !locked branch above) or a breach opens it. A bare press can't.
    if (door.sealKind === 'power') {
      w.events.push({ type: 'sealDenied', entityId: target.id, byId: p.id, sealKind: 'power' })
      return
    }
    // Mundane lock (`sealKind:'pick'` or a plain locked door): the slow channel.
    if (!p.playerCtl!.channel) {
      const total = pickTicks(door.lockLevel)
      p.playerCtl!.channel = { kind: 'lockpick', targetId: target.id, ticksLeft: total, total }
      w.events.push({ type: 'pickStart', entityId: target.id, byId: p.id, ticks: total })
    }
  }
}

/** Does this player hold the keycard a biolock demands? A seal with an explicit
 * `keyId` wants that exact card; a keyless seal accepts any wing keycard. */
export const hasKeycard = (p: Entity, keyId: string | undefined): boolean =>
  (p.loadout?.inventory ?? []).some((s) =>
    keyId !== undefined ? s.itemId === keyId : s.itemId === 'keycard' || s.itemId.startsWith('keycard.'),
  )

/**
 * Advance a lockpick channel. Picking is DETERMINISTIC: hold your ground for
 * the full channel and the lock opens, every time — no botch roll. The cost is
 * exposure (you stand still, in the open, for the lock level's worth of
 * seconds). The channel drops only for legible reasons, each one evented so
 * the UI can say WHY: deliberate movement / real knockback (`moved`), taking a
 * hit (`hurt`, via applyDamage), or the door no longer being locked (`gone`).
 * A brushing NPC's pushApart nudge does NOT cancel — see PICK_DRIFT_CANCEL.
 */
const runChannel = (w: World, p: Entity, cmd: InputCmd | undefined): void => {
  const ctl = p.playerCtl!
  const channel = ctl.channel
  if (!channel) return
  const cancel = (reason: 'moved' | 'hurt' | 'gone'): void => {
    ctl.channel = undefined
    w.events.push({ type: 'pickCancel', entityId: channel.targetId, byId: p.id, reason })
  }
  const door = w.byId.get(channel.targetId)
  if (!door?.door || !door.door.locked) return cancel('gone')
  // Walking off (stick input), being blasted away, or ending up out of reach.
  if (cmd && vlen(cmd.moveX, cmd.moveY) > PICK_MOVE_DEADZONE) return cancel('moved')
  if (vlen(p.pos.x - p.prevPos.x, p.pos.y - p.prevPos.y) > PICK_DRIFT_CANCEL) return cancel('moved')
  if (vlen(p.pos.x - door.pos.x, p.pos.y - door.pos.y) > PICK_BREAK_RANGE) return cancel('moved')
  if (--channel.ticksLeft > 0) return
  ctl.channel = undefined
  door.door.locked = false
  door.door.open = true
  w.events.push({ type: 'doorToggle', entityId: door.id, open: true })
}

const bleedAndRevive = (w: World, p: Entity): void => {
  const downed = p.playerCtl!.downed!
  // Whoever dozes off with a friend half on their feet lets nobody drop: a line that
  // hiccups for a second is no reason to begin again.
  const helper = w.entities.find(
    (e) =>
      e !== p &&
      e.playerCtl &&
      !e.playerCtl.downed &&
      (!isAsleep(e) || downed.reviveProgress > 0) &&
      !e.dead &&
      vlen(e.pos.x - p.pos.x, e.pos.y - p.pos.y) < INTERACT_RANGE,
  )
  if (helper) {
    // Teammate revive: a standing ally hauls them up — the co-op window is kept.
    downed.reviveProgress += 1
    if (downed.reviveProgress >= REVIVE_TICKS) recover(w, p)
  } else {
    downed.reviveProgress = 0
    // Bleed-out: the downed timer is a real recovery delay, not instant death.
    if (--downed.bleedTicks <= 0) {
      // Self-revive only if nobody else could have rescued you (solo, or the last
      // one still in trouble while teammates stand). If another player is also
      // down/dead the party is failing — you bleed out for real, so a co-op wipe
      // can end the run instead of everyone popping back up forever.
      if (canSelfRecover(w, p)) recover(w, p)
      else p.dead = true
    }
  }
}

/** Can this downed player pull themselves up? Yes only when every OTHER player
 * is upright (or there are none at all — solo). */
const canSelfRecover = (w: World, p: Entity): boolean =>
  w.entities.every((e) => e === p || !e.playerCtl || (!e.playerCtl.downed && !e.dead))

/** Bring a downed player back up. In `normal` this costs a shared revive and a
 * comeback penalty (drop cash + non-key items, ability put on full cooldown);
 * `casual` just stands them up. Both paths (teammate + self) route through here
 * so the penalty lands exactly once per recovery.
 *
 * The comeback RE-GRANTS the starter loadout rather than leaving the player
 * empty-handed: stripping the inventory but keeping the old `combat.weapon`
 * left a PHANTOM weapon (a `combat.weapon` with no backing slot) that silently
 * ate every subsequent mod pickup. A revived player comes back with a real,
 * slotted, moddable starter gun and a `combat.weapon` that matches it. */
const recover = (w: World, p: Entity): void => {
  const ctl = p.playerCtl!
  ctl.downed = undefined
  p.health!.hp = Math.max(1, Math.floor(p.health!.max * REVIVE_HP_FRACTION))
  // Getting up next to whoever downed you must not be a second death: without
  // grace the attacker re-downs a 30%-hp player in ~1-2 s, which in `casual`
  // loops forever. The spawn grace (3 s) is long enough to react and run clear.
  p.health!.iframes = Math.max(p.health!.iframes, SPAWN_GRACE_TICKS)
  if (w.mode !== 'normal') return
  w.revivesLeft = Math.max(0, w.revivesLeft - 1)
  ctl.cash = 0
  const ld = (p.loadout ??= { inventory: [], activeSlot: -1 })
  const keys = ld.inventory.filter((s) => itemClass(s.itemId) === 'key')
  const { inventory, activeSlot } = starterLoadout(PLAYER_START_WEAPON)
  // Starter weapon (if any) takes the front slots; keys ride along after it so
  // the starter's activeSlot index stays valid.
  ld.inventory = [...inventory, ...keys]
  ld.activeSlot = activeSlot
  if (p.combat) p.combat.weapon = activeSlot >= 0 ? inventory[activeSlot].itemId : 'fists'
  ctl.abilityCooldown = SPECIAL_COOLDOWN_TICKS
}

/** Would a press on `e` come to nothing? A machine with nothing left to give, or
 * an open door that can't shut because `p` is standing in it. */
const noUseTo = (e: Entity, p: Entity): boolean =>
  e.used === true ||
  (e.door?.open === true && circleOverlapsTile(p.pos.x, p.pos.y, p.radius, Math.floor(e.pos.x), Math.floor(e.pos.y)))

/** Is something jammed between `p` and this shut door, close enough to lean over?
 * It can go no further, and it holds `p` back a little past arm's length. */
const jammedBefore = (entities: readonly Entity[], p: Entity, door: Entity): boolean => {
  const dx = door.pos.x - p.pos.x
  const dy = door.pos.y - p.pos.y
  const dist = vlen(dx, dy)
  return entities.some((e) => {
    if (e.kind !== 'interactable' || e.dead) return false
    const ex = e.pos.x - p.pos.x
    const ey = e.pos.y - p.pos.y
    const gap = vlen(ex, ey)
    return (
      gap <= p.radius + e.radius + LEAN_SLACK && // right up against you
      ex * dx + ey * dy > 0.8 * gap * dist && // on the way to the door
      vlen(e.pos.x - door.pos.x, e.pos.y - door.pos.y) <= door.radius + e.radius + LEAN_SLACK // and against it
    )
  })
}

/** Does a press by `p` carry as far as `e`? */
const withinReach = (entities: readonly Entity[], p: Entity, e: Entity, dist: number): boolean =>
  dist <= (e.interact!.range ?? INTERACT_RANGE) ||
  (dist <= LEAN_RANGE && e.door?.open === false && jammedBefore(entities, p, e))

/** What a press of Use reaches: the nearest thing in range. One that can't answer
 * comes last however near it stands: a spent generator must not speak for the hatch
 * it has just unlocked, nor a doorway for the generator beyond it. */
export const nearestInteractable = (entities: readonly Entity[], p: Entity): Entity | null => {
  let best: Entity | null = null
  let bestDist = Infinity
  let bestIdle = true
  for (const e of entities) {
    if (!e.interact || e.dead) continue
    const dist = vlen(e.pos.x - p.pos.x, e.pos.y - p.pos.y)
    if (!withinReach(entities, p, e, dist)) continue
    const idle = noUseTo(e, p)
    if (idle === bestIdle ? dist < bestDist : bestIdle) {
      best = e
      bestDist = dist
      bestIdle = idle
    }
  }
  return best
}

const collect = (player: Entity, item: Entity): boolean => {
  const { itemId, qty } = item.pickup!
  const ctl = player.playerCtl!
  const c = itemClass(itemId)
  if (c === 'cash') {
    ctl.cash += qty
    return true
  }
  const ld = (player.loadout ??= { inventory: [], activeSlot: -1 })
  if (c === 'key') {
    ld.inventory.push({ itemId, qty: 1 }) // mission item, ignores slot limit
    return true
  }
  if (c === 'consumable') {
    // Auto-heal if hurt, else stash.
    const heal = CONSUMABLES[itemId].heal ?? 0
    if (player.health && player.health.hp < player.health.max) {
      player.health.hp = Math.min(player.health.max, player.health.hp + heal)
      return true
    }
    return addItem(ld.inventory, itemId, qty)
  }
  // THE one-weapon rule, enforced at the door: a player carries exactly one
  // permanent weapon, so a weapon can never enter their inventory. Nothing in
  // level gen or on a corpse puts one on the floor any more, so this is defence
  // in depth — refuse it and leave it lying there rather than silently eating it.
  if (c === 'melee' || c === 'ranged') return false
  // Throwables take a slot.
  return addItem(ld.inventory, itemId, qty)
}
