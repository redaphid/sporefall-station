// The between-floor mod DRAFT (ROUNDS-style "pick 1 of N cards"). The offer is a
// PURE, deterministic function of (seed, floor): every peer computes the same
// hand with no netcode, from a dedicated RNG stream forked off the seed — so it
// never perturbs the sim stream, yet replays byte-identically. Co-op-friendly:
// one shared hand per floor, everyone drafts together (no loser-shaming for kids).

import { MODS, modMaxStacks, stackMod, type ModDef, type ModRarity } from '../data/mods'
import { WEAPONS, type WeaponDef } from '../data/items'
import { SPAWN_GRACE_TICKS, type DraftHand, type Entity, type ItemStack, type WeaponMod } from '../entity'
import { hashLabel, mulberry32, type Rng } from '../rng'
import { powInt } from '../simMath'
import { emptyInput, SIM_RATE, type InputCmd } from '../types'
import type { World } from '../world'
import { applyModPickup, weaponStack } from './inventory'
import { makesRoom, modVerdict, STOWED_VERDICT, withPick, type ModVerdict } from './modEffect'
import { resolveWeapon } from './resolveWeapon'

/** Rarity weights for the weighted draw (ROUNDS gates power by rarity tier). */
const RARITY_WEIGHT: Record<ModRarity, number> = { common: 6, rare: 3, legendary: 1 }

/** How many hands hold a card that only comes in hands: as many as hold any one rare. */
const HANDS_ONLY_CHANCE = 1 / 7

export interface DraftCard {
  id: string
  name: string
  blurb: string
  /** How it can hurt whoever takes it, and how much (ModDef.warn). */
  warn?: string
  icon: string
  rarity: ModRarity
  /** What the pick would do on the drafting player's weapon. */
  verdict?: ModVerdict
}

/** Draw `count` DISTINCT mod ids from the registry, weighted by rarity, without
 * replacement — a pure function of the supplied RNG stream position. `but`: cards
 * that are not in the box this time. */
export const draftOffer = (rng: Rng, count = 3, but: readonly string[] = []): string[] => {
  const remaining: ModDef[] = Object.values(MODS).filter((m) => !but.includes(m.id) && !m.handsOnly)
  const chosen: string[] = []
  while (chosen.length < count && remaining.length > 0) {
    const total = remaining.reduce((s, m) => s + RARITY_WEIGHT[m.rarity], 0)
    let r = rng.next() * total
    let idx = 0
    for (; idx < remaining.length - 1; idx++) {
      r -= RARITY_WEIGHT[remaining[idx].rarity]
      if (r <= 0) break
    }
    chosen.push(remaining[idx].id)
    remaining.splice(idx, 1)
  }
  // Dealt last, in the last place, with the throw after all the others: every other card of every hand
  // is the one it was, and a guest whose build does not know the card sees the first two
  // where they are, instead of taking one for the other.
  for (const { id } of Object.values(MODS).filter((m) => m.handsOnly && !but.includes(m.id))) {
    if (chosen.length < count) chosen.push(id)
    else if (count > 0 && rng.next() < HANDS_ONLY_CHANCE) chosen[count - 1] = id
  }
  return chosen
}

/** Draw ONE mod id, weighted by rarity, from the supplied RNG stream — the
 * single-card analogue of `draftOffer`, shared by the world mod-pickup placement
 * (populate.ts) so scattered pickups follow the same common/rare/legendary odds
 * as the draft. Pure in the RNG: same stream position → same id. */
export const weightedModId = (rng: Rng): string => {
  const all = Object.values(MODS).filter((m) => !m.handsOnly)
  const total = all.reduce((s, m) => s + RARITY_WEIGHT[m.rarity], 0)
  let r = rng.next() * total
  for (let i = 0; i < all.length - 1; i++) {
    r -= RARITY_WEIGHT[all[i].rarity]
    if (r <= 0) return all[i].id
  }
  return all[all.length - 1].id
}

/** The deterministic hand offered on clearing `floor` for a run `seed`. Uses a
 * dedicated `draft:<floor>` fork so it is reproducible and independent of the
 * sim RNG — identical on host and every client. */
export const floorDraftOffer = (seed: number, floor: number, count = 3): string[] =>
  draftOffer(mulberry32(hashLabel(seed >>> 0, `draft:${floor}`)), count)

/** The weapon a draft pick would land on. */
export interface DraftLoadout {
  weapon: WeaponDef
  mods: readonly WeaponMod[]
  /** A whole bar of the player's health, where it is known. */
  health?: number
}

/** The gun this player would build on: what the cards are judged by, on the screen
 * and at the deal. */
export const draftLoadout = (e: Entity | undefined): DraftLoadout | undefined => {
  const weapon = e?.combat && WEAPONS[e.combat.weapon]
  return weapon && { weapon, mods: weaponStack(e)?.mods ?? [], health: e.health?.max }
}

/** What picking `id` would do to `loadout`'s weapon. A mod already at its stack
 * cap is a no-op pick (applyDraftPick clamps it). */
const draftVerdict = (loadout: DraftLoadout, id: string): ModVerdict => {
  const held = loadout.mods.find((m) => m.id === id)
  if (held && held.stacks >= modMaxStacks(id)) return { kind: 'inert', reason: 'already maxed' }
  // A second copy of one that lies in the bag comes out of it, where a dud makes room.
  return makesRoom(loadout.weapon, loadout.mods, id) ? { kind: 'live' } : modVerdict(loadout.weapon, loadout.mods, id)
}

/** What a mod with a blast in it takes from the one holding it, as a share of their
 * health: with the pick on the gun, and all of its kind that are there already. */
const ownHarm = (d: ModDef, { weapon, mods, health }: DraftLoadout): string | undefined => {
  const stacks = (mods.find((m) => m.id === d.id)?.stacks ?? 0) + 1
  const { behavior, triggers } = resolveWeapon(weapon, [{ id: d.id, stacks }])
  const blast = behavior.explodeDamage + triggers.reduce((sum, t) => sum + (t.explode?.damage ?? 0), 0)
  return blast > 0 && health ? `Up close you lose ${Math.min(100, Math.round((blast / health) * 100))}% health` : d.warn
}

/** Presentation data for a set of offered mod ids (kid-readable blurbs/icons),
 * each with what it would do on `loadout` when one is given. */
export const draftCards = (ids: readonly string[], loadout?: DraftLoadout): DraftCard[] =>
  ids
    .filter((id) => MODS[id])
    .map((id) => {
      const d = MODS[id]
      const card: DraftCard = { id: d.id, name: d.name, blurb: d.blurb, icon: d.icon, rarity: d.rarity }
      if (loadout) card.verdict = draftVerdict(loadout, id)
      // What does nothing on your weapon does nothing to you. A stowed one can be swapped in.
      const v = card.verdict
      const idle = v !== undefined && v.kind !== 'live' && v.reason !== STOWED_VERDICT.reason
      if (d.warn && !idle) card.warn = loadout ? ownHarm(d, loadout) : d.warn
      return card
    })

/** How gladly somebody who never looked up would have a card. A stowed one can be
 * swapped in; one that only makes the gun worse is left lying before a dud is. */
const worth = (v: ModVerdict): number => (v.kind === 'live' ? 3 : v.kind === 'penalty' ? 0 : v.reason === STOWED_VERDICT.reason ? 2 : 1)

/** Where the cursor lies when a hand is dealt: on the first card that does
 * something for this player, for the hand takes the card under it when time runs
 * out, or a friend takes the stairs. The cards and their order are everybody's. */
const firstGood = (e: Entity, offer: readonly string[]): number => {
  const loadout = draftLoadout(e)
  if (!loadout) return 0
  const worths = offer.map((id) => worth(draftVerdict(loadout, id)))
  return worths.indexOf(Math.max(...worths))
}

/** Append a picked mod onto a weapon's stack, stacking an existing one up to its
 * cap; on a full gun a dud makes room for one that works (`withPick`). Mutates the
 * stack and returns its mod list. The single write path of the hand and the gems on
 * the floor. */
export const applyDraftPick = (stack: ItemStack, modId: string, stacks = 1): WeaponMod[] => {
  if (!MODS[modId]) throw new Error(`unknown mod: ${modId}`)
  const weapon = WEAPONS[stack.itemId] as WeaponDef | undefined
  if (!weapon) return stackMod((stack.mods ??= []), modId, stacks)
  stack.mods ??= []
  for (let i = 0; i < Math.min(stacks, modMaxStacks(modId)); i++) stack.mods = withPick(weapon, stack.mods, modId)
  return stack.mods
}

/** How long a hand stays open before it takes the card under the cursor. The
 * sim never pauses for a draft, so this bounds how long one player can stand
 * out of the fight (or a dropped client's avatar can stand in it). */
export const DRAFT_TICKS = 20 * SIM_RATE

const PREV = 1
const NEXT = 2
const CONFIRM = 4
const STICK = 0.5

const intents = (cmd: InputCmd): number =>
  (cmd.moveX <= -STICK || cmd.moveY <= -STICK ? PREV : 0) |
  (cmd.moveX >= STICK || cmd.moveY >= STICK ? NEXT : 0) |
  (cmd.attack || cmd.interact ? CONFIRM : 0)

const takeCard = (w: World, e: Entity, index: number, timedOut: boolean): void => {
  const modId = e.playerCtl!.draft!.offer[index]
  delete e.playerCtl!.draft
  const res = applyModPickup(e, modId)
  // The drafter stood still while the fight went on; give them the landing grace again.
  if (e.health) e.health.iframes = Math.max(e.health.iframes, SPAWN_GRACE_TICKS)
  w.events.push({ type: 'draftPick', byId: e.id, modId, weapon: res?.weapon ?? 'none', maxed: res?.maxed ?? false, timedOut })
}

/** Deal the hand for the floor just cleared to every live player. Called when
 * a player takes the exit; everyone gets the same cards and picks on their own. */
export const dealFloorDraft = (w: World, clearedFloor: number): void => {
  const offer = floorDraftOffer(w.seed, clearedFloor)
  if (offer.length === 0) return
  for (const e of w.entities) {
    if (!e.playerCtl || e.dead) continue
    // A teammate took the exit before this player chose: keep what they were pointing at.
    if (e.playerCtl.draft) takeCard(w, e, e.playerCtl.draft.cursor, true)
    e.playerCtl.draft = { offer: [...offer], cursor: firstGood(e, offer), until: w.tick + DRAFT_TICKS, held: PREV | NEXT | CONFIRM }
  }
}

/** The `draft:<floor>` stream the opening hand draws from. Floor exits deal the
 * floor just cleared (1 and up), so stream 0 belongs to the opening alone. */
export const OPENING_DRAFT_STREAM = 0

/** Deal the opening hand to one player: the same cards as everyone else's
 * opening, closing at the shared deadline `DRAFT_TICKS`. Only on floor 1 and
 * only before that deadline, so a player who joins once the opening is over
 * lands with no hand. A player already holding a hand keeps it untouched.
 * Returns whether a hand was dealt. Reads no `w.rng`. */
export const dealOpeningHand = (w: World, e: Entity): boolean => {
  if (w.floor !== 1 || w.tick >= DRAFT_TICKS) return false
  if (!e.playerCtl || e.dead || e.playerCtl.draft) return false
  const offer = floorDraftOffer(w.seed, OPENING_DRAFT_STREAM)
  if (offer.length === 0) return false
  e.playerCtl.draft = { offer, cursor: firstGood(e, offer), until: DRAFT_TICKS, held: PREV | NEXT | CONFIRM, opening: true }
  return true
}

/** Open a run with a choice: deal the opening hand to every live player at the
 * landing of floor 1. Only at tick 0, so a repeat call once the run is under
 * way cannot hand a player who already chose a second card. The run's session
 * calls this once its players are spawned; a scenario or a loaded world does
 * not, so neither opens on a hand. */
export const dealOpeningDraft = (w: World): void => {
  if (w.tick !== 0) return
  for (const e of w.entities) dealOpeningHand(w, e)
}

/** What the first new deal of a hand costs, in scrip. Each further one in the same
 * hand costs twice the last: 60, 120, 240. The next floor starts at 60 again. */
export const NEW_DEAL_SCRIP = 60
/** A new deal leaves at least this long to read it, and never gives the whole clock back. */
export const NEW_DEAL_READ_TICKS = 8 * SIM_RATE
/** A `draftPick` from here up is no card but "another three": `NEW_DEAL` plus how many
 * new deals the hand in front of the player has had. So a second tap on the same button,
 * or one that comes late from a friend's phone, does not pay for a second deal. A host
 * that knows nothing of it looks for card 224, finds none, and leaves the hand alone. */
export const NEW_DEAL = 0xe0
const MOST_DEALS = 0xfe - NEW_DEAL

export const newDealPick = (hand: Pick<DraftHand, 'deals'>): number => NEW_DEAL + (hand.deals ?? 0)
export const newDealPrice = (hand: Pick<DraftHand, 'deals'>): number => NEW_DEAL_SCRIP * powInt(2, hand.deals ?? 0)

/** Another three cards, out of the player's own pocket: none of the three they give
 * back, and the same three for everybody who asks at the same point. A stream of its
 * own, so no other dice in the station hear of it. */
const dealAgain = (w: World, e: Entity): void => {
  const ctl = e.playerCtl!
  const hand = ctl.draft!
  const price = newDealPrice(hand)
  const deals = (hand.deals ?? 0) + 1
  // Whoever is on the floor does not see the cards, let alone the price.
  if (ctl.downed || !(ctl.cash >= price) || deals > MOST_DEALS) return
  const from = hand.opening ? OPENING_DRAFT_STREAM : w.floor - 1
  const offer = draftOffer(mulberry32(hashLabel(w.seed >>> 0, `draft:${from}:deal:${deals}`)), hand.offer.length, hand.offer)
  if (offer.length === 0) return
  ctl.cash -= price
  const until = Math.max(hand.until, w.tick + NEW_DEAL_READ_TICKS)
  ctl.draft = { ...hand, offer, cursor: firstGood(e, offer), until, held: PREV | NEXT | CONFIRM, deals }
}

/**
 * Run every open hand for one tick and return the inputs the rest of the sim
 * should see. A drafting player's command steers the hand (move = cursor,
 * attack/interact = take, `draftPick` = take that card or pay for others) and is replaced by a
 * neutral one, so the drafter stands still and cannot fire; they are also
 * invulnerable until they pick. Everyone else plays on: nobody waits.
 */
export const draftSystem = (w: World, inputs: Map<number, InputCmd>): Map<number, InputCmd> => {
  let out = inputs
  for (const e of w.entities) {
    const hand = e.playerCtl?.draft
    if (!hand || e.dead) continue
    const n = hand.offer.length
    if (n === 0) {
      delete e.playerCtl!.draft
      continue
    }
    if (!(hand.cursor >= 0 && hand.cursor < n)) hand.cursor = 0
    const cmd = inputs.get(e.playerCtl!.playerId)
    const now = cmd ? intents(cmd) : 0
    const pressed = now & ~hand.held
    hand.held = now
    if (pressed & PREV) hand.cursor = (hand.cursor + n - 1) % n
    if (pressed & NEXT) hand.cursor = (hand.cursor + 1) % n
    const direct = cmd?.draftPick
    if (direct !== undefined && Number.isInteger(direct) && direct >= 0 && direct < n) takeCard(w, e, direct, false)
    else if (direct === newDealPick(hand)) dealAgain(w, e)
    else if (pressed & CONFIRM) takeCard(w, e, hand.cursor, false)
    else if (w.tick >= hand.until) takeCard(w, e, hand.cursor, true)
    else if (e.health) e.health.iframes = Math.max(e.health.iframes, 2)
    if (out === inputs) out = new Map(inputs)
    out.set(e.playerCtl!.playerId, { ...emptyInput(), seq: cmd?.seq ?? 0, aimX: 0, aimY: 0 })
  }
  return out
}
