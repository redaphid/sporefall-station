// Pure builder for the tap/long-press inspect card — a friendly, per-kind
// readout of an entity (name/kind, hp, faction & stance, AI behavior + goal in
// plain words, door lock + pick time, item/weapon/mod stats, prop flavor,
// mission-target context). Kept DOM-free so the overlay just renders the card
// and tests assert on it exhaustively. Reads live entity fields plus the data
// tables for human-facing names; unknown/modded kinds fall back to enumerating
// the components actually present (the schema-reflection ethos) — never blank.

import type { RenderView } from '../app/session'
import type { ActivityKind, ActivityPhase, AiState, Entity, ItemStack } from '../game/entity'
import { NPCS } from '../game/data/npcs'
import { OBJECTS } from '../game/data/objects'
import { CONSUMABLES, THROWABLES, WEAPONS, itemClass, itemName } from '../game/data/items'
import { MODS, modSays } from '../game/data/mods'
import type { SealKeys } from '../game/sealKeys'
import { BEHAVIORS, DEFAULT_BEHAVIOR } from '../game/systems/behaviors'
import { dispositionToward, initialPlayerHate, determineRel } from '../game/systems/relationships'
import { weaponStack } from '../game/systems/inventory'
import { hasKeycard, pickTicks } from '../game/systems/interaction'
import { draftCards, draftLoadout } from '../game/systems/draft'
import { SIM_RATE } from '../game/types'
import { indoorArtKey, isIndoorLevel } from '../render/indoorSkin'
import { essenceLine } from './essence'
import { cardDoes, selfModVerdict } from './loadoutModel'
import { sealHintText, sealOf } from './sealHintModel'

export interface InfoRow {
  label: string
  value: string
}

/** The full info card the overlay renders (chip = title+glyph+tagline subset). */
export interface InfoCard {
  /** Themed display name (see `nameFor` below). */
  title: string
  /** Entity kind, the friendly type line under the title. */
  kind: string
  archetype: string
  /** Renderer art key for the sprite thumbnail (door open/closed aware). */
  artKey: string
  /** Emoji stand-in when no texture thumbnail is available. */
  glyph: string
  /** One plain-words line: what it's doing / what it does. */
  tagline?: string
  /** Health bar data (drawn as a bar, not a row). */
  hp?: { hp: number; max: number }
  rows: InfoRow[]
  /** What it was before it sank: the foot of a mod's card. */
  essence?: string
  /** Present when this entity is the live mission target — the card offers the
   * mission panel's camera-focus action for it. */
  mission?: { targetId: number }
  /** The entity died/despawned — the card shows this briefly, then closes. */
  destroyed?: boolean
}

/** The slice of view state the builder needs beyond the entity itself. */
export interface InfoCardCtx {
  /** Local player's entity id — NPC stance ("Hostile") is toward THIS player. */
  selfId?: number
  /** Is everyone on this station an enemy on sight (World.hostile)? Absent = yes,
   * as on every floor the station builds; only a crafted world says no. */
  hostile?: boolean
  /** Current mission target entity id (RenderView.missionTargetId). */
  missionTargetId?: number
  /** Local player: a mod pickup says what it would do on THIS player's weapon. */
  self?: Entity
  /** Where the cards to sealed hatches went (RenderView.sealKeys). */
  sealKeys?: SealKeys
  /** On a station deck, where some things are another make (indoorSkin.ts): a
   * hatch, where there is a wooden door outside. */
  indoor?: boolean
}

/** The type line under the title, for the kinds whose sim name is engine talk. */
export const KIND_LABEL: Record<string, string> = { npc: 'NPC', interactable: 'Object', fire: 'Hazard' }

/** What the frame knows that a card needs. */
export const cardCtx = (view: Pick<RenderView, 'self' | 'missionTargetId' | 'hostile' | 'sealKeys' | 'level'>): InfoCardCtx => ({
  selfId: view.self?.id,
  self: view.self,
  missionTargetId: view.missionTargetId,
  hostile: view.hostile,
  sealKeys: view.sealKeys,
  indoor: isIndoorLevel(view.level),
})

/** Title-case an archetype key like `door.wood` → `Door Wood`. */
const pretty = (s: string): string =>
  s
    .split(/[._-]/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ')

/**
 * Lore names for the four sim FACTION ids (`entity.Faction`, the disposition
 * matrix, the BLE snapshot). The ids are terse; this is the player-facing half.
 * Wording is taken from the shipped manifest so the card agrees with the name
 * plates: `Rootcult Acolyte`, `Spore Warden`, `Settler`.
 */
const FACTION_LABEL: Record<string, string> = {
  civ: 'Settlers',
  warden: 'Spore Wardens',
  rootcult: 'Rootcult',
  neutral: 'Unaligned',
}

/** One row per weapon mod on a stack: "❄️ Cryo Rounds" → "×N". Empty for a
 * vanilla / absent stack, so an unmodded gun shows just the Weapon row. */
const modRows = (e: Entity, stack: ItemStack | undefined): InfoRow[] =>
  (stack?.mods ?? [])
    .filter((m) => MODS[m.id] && m.stacks > 0)
    .map((m) => {
      const v = selfModVerdict(e, m.id)
      return { label: `${MODS[m.id].icon} ${MODS[m.id].name}`, value: `×${m.stacks}${v && v.kind !== 'live' ? ` · ${v.reason}` : ''}` }
    })

// ---------------------------------------------------------------------------
// AI state → plain words. Goal codes come from goals.ts/behaviors.ts; the
// mode is the coarse fallback for AIs that predate goal arbitration.

const GOAL_PHRASE: Record<string, string> = {
  battle: 'Fighting',
  pursue: 'Hunting a target',
  flee: 'Running away',
  investigate: 'Investigating a disturbance',
  wander: 'Wandering around',
  search: 'Sweeping the area for a lost target',
  alert: 'Running to warn a guard',
  scavenge: 'Collecting loot',
}

const MODE_PHRASE: Record<string, string> = {
  idle: 'Standing around',
  wander: 'Wandering around',
  patrol: 'Walking a beat',
  aggro: 'Attacking',
  flee: 'Running away',
  seek: 'Heading somewhere',
  sleep: 'Asleep',
  perform: 'Busy at something',
}

/** A settler at an activity, by kind and how far along the claim is. */
const ACTIVITY_PHRASE: Record<ActivityKind, Record<ActivityPhase, string>> = {
  cards: { going: 'Heading to a card game', seated: 'Waiting for a card game', playing: 'Playing cards' },
  tinker: { going: 'Heading to a workbench', seated: 'Tinkering at a bench', playing: 'Tinkering at a bench' },
  rest: { going: 'Heading to a bunk', seated: 'Resting', playing: 'Resting' },
}

/** The NPC's current activity in plain words, e.g.
 * "Patrolling · heading to waypoint 3". Exported for exhaustive testing. */
export const aiPhrase = (ai: AiState): string => {
  if (ai.dormant) return 'Lying dormant'
  if (ai.activity) return ACTIVITY_PHRASE[ai.activity.kind][ai.activity.phase]
  if (ai.goal === 'patrol') return `Patrolling · heading to waypoint ${(ai.patrolIndex ?? 0) + 1}`
  if (ai.goal) return GOAL_PHRASE[ai.goal] ?? pretty(ai.goal)
  if (ai.mode === 'idle' && ai.guard) return 'Standing guard'
  return MODE_PHRASE[ai.mode] ?? pretty(ai.mode)
}

/** Will this kind come at a player who has done nothing? On a `hostile` station
 * (World.hostile, every floor the game builds) all of them will. On a peaceful
 * one it goes by faction, and a predator hunts players whatever its faction. */
const comesForPlayers = (archetype: string, hostile: boolean): boolean =>
  hostile ||
  NPCS[archetype]?.behavior === 'predator' ||
  determineRel(initialPlayerHate(NPCS[archetype]?.faction ?? 'neutral')) === 'Hostile'

/** Innate temperament, human-phrased, as the player will meet it.
 *
 * `NpcDef.hostility` is flavour that the AI never reads, so it only speaks when
 * the station is peaceful and the creature would leave you be. Held to what each
 * kind then does by honestCards.test.ts. */
const naturePhrase = (archetype: string, hostile: boolean): string | undefined => {
  const def = NPCS[archetype]
  if (!def) return undefined
  if (def.behavior === 'mender') return 'Heals, never fights'
  if (def.dormant) return 'Dormant till disturbed'
  if (def.behavior === 'predator') return 'Preys on the wounded'
  if (comesForPlayers(archetype, hostile)) return def.behavior === 'hive' ? 'Attacks up close' : 'Attacks on sight'
  if (def.wakeOn?.includes('power-cut')) return 'Inert — hostile after a power cut'
  if (def.hostility !== 'never') return 'Attacks troublemakers'
  return def.retaliates ? 'Peaceful — hits back' : 'Peaceful'
}

// ---------------------------------------------------------------------------
// Reflection fallback: fields every entity carries (never worth a row) vs the
// optional components that make an unknown entity legible.

const BASE_KEYS = new Set([
  'id', 'kind', 'archetype', 'pos', 'prevPos', 'vel', 'intent', 'speed', 'radius', 'facing', 'dead', 'selected',
])

/** Compact one-line summary of a component's value for the fallback card. */
const summarize = (v: unknown): string => {
  if (v === true) return 'Yes'
  if (v === false) return 'No'
  if (typeof v === 'number') return String(Math.round(v * 100) / 100)
  if (typeof v === 'string') return v
  if (Array.isArray(v)) return `${v.length} entries`
  if (typeof v === 'object' && v !== null) {
    const parts = Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => typeof x === 'number' || typeof x === 'string' || typeof x === 'boolean')
      .slice(0, 3)
      .map(([k, x]) => `${k} ${String(x)}`)
    return parts.length > 0 ? parts.join(' · ') : `${Object.keys(v).length} fields`
  }
  return String(v)
}

/** Enumerate the notable components an unfamiliar entity carries — the card is
 * never blank, even for modded kinds this UI has never heard of. */
const reflectionRows = (e: Entity): InfoRow[] => {
  const rows: InfoRow[] = [{ label: 'At', value: `${Math.round(e.pos.x)}, ${Math.round(e.pos.y)}` }]
  for (const [k, v] of Object.entries(e)) {
    if (BASE_KEYS.has(k) || v === undefined) continue
    rows.push({ label: pretty(k), value: summarize(v) })
  }
  return rows
}

/** How a throwable's landing effect reads to a player. */
const areaPhrase = (t: (typeof THROWABLES)[string]): string => {
  const a = t.onLand
  if (a.kind === 'fire') return 'Starts a fire where it lands'
  if (a.kind === 'explode') return `Explodes where it lands (${a.damage} damage)`
  return `Inflicts ${pretty(a.status)} where it lands`
}

/** What a keycard is for. It is cut for one hatch, and named after the room behind it. */
const opensPhrase = (itemId: string): string => {
  const room = itemName(itemId).replace(/ ?keycard$/i, '')
  return room ? `Opens the sealed hatch to the ${room.charAt(0).toLowerCase()}${room.slice(1)}` : 'Opens a sealed hatch'
}

/** What a furnishing is good for, or what it will do to you. */
const propPhrase = (obj: (typeof OBJECTS)[string], used: boolean): string => {
  if (obj.hackable) return `${used ? 'The power is already cut' : "Use it or shoot it to cut this wing's power"}${obj.explode ? '. Explosive' : ''}`
  if (obj.explode) return 'Explosive — keep your distance'
  if (obj.id === 'sporeNode') return 'Kill it to open any hatch it grew over'
  if (obj.loot) return `Smash it for ${obj.loot.map((id) => (id === 'cash' ? 'scrip' : `a ${itemName(id).toLowerCase()}`)).join(' or ')}`
  return obj.flammable ? 'Flammable' : 'Nothing inside. It can be smashed'
}

/** What a press of Use does here, or nothing when it would be refused. */
const pressPhrase = (e: Entity, self: Entity | undefined): string | undefined => {
  if (!e.interact || e.used) return undefined
  if (e.door) {
    if (e.door.open) return 'Close'
    const seal = sealOf(e)
    if (seal && !(seal === 'keycard' && self && hasKeycard(self, e.door.keyId))) return undefined
    return !e.door.locked ? 'Open' : seal ? 'Unlock' : 'Pick lock'
  }
  return OBJECTS[e.archetype]?.hackable ? 'Cut power' : pretty(e.interact.verb)
}

/**
 * Build the friendly info card for an entity. Only rows that apply are emitted,
 * so a plain prop shows a short card and a rich NPC a fuller one; an entity no
 * section recognizes falls back to component reflection. Never throws — every
 * lookup is defensive.
 *
 * `nameFor` maps an archetype to its display name — the overlay passes the
 * theme-aware resolver (a `warden` can read "Bog Warden" in a swamp theme; same
 * sim entity, themed presentation). Defaults to plain title-casing so the
 * builder stays pure and theme-free for tests.
 */
export const buildInfoCard = (e: Entity, ctx: InfoCardCtx = {}, nameFor: (archetype: string) => string = pretty): InfoCard => {
  const rows: InfoRow[] = []
  const card: InfoCard = {
    title: e.pickup ? (MODS[e.pickup.itemId]?.name ?? itemName(e.pickup.itemId)) : nameFor(indoorArtKey(e.archetype, ctx.indoor ?? false)),
    kind: e.kind,
    archetype: e.archetype,
    artKey: e.door ? (e.door.open ? 'door.open' : e.door.locked ? 'door.locked' : 'door') : e.archetype,
    glyph: GLYPHS[e.kind] ?? '❓',
    rows,
  }

  if (e.health) card.hp = { hp: Math.max(0, Math.round(e.health.hp)), max: e.health.max }

  if (e.dead) {
    card.destroyed = true
    card.tagline = 'Destroyed'
    return card
  }

  if (ctx.missionTargetId !== undefined && e.id === ctx.missionTargetId) card.mission = { targetId: e.id }

  // A guest is told what kind of creature it is, and never what it is thinking.
  const def = e.kind === 'npc' ? NPCS[e.archetype] : undefined
  if (e.ai || def) {
    const faction = e.ai?.faction ?? def?.faction ?? 'neutral'
    rows.push({ label: 'Faction', value: FACTION_LABEL[faction] ?? pretty(faction) })
  }
  const hostile = ctx.hostile ?? true
  const temper = naturePhrase(e.archetype, hostile)
  if (e.ai) {
    // A thing with roots may want to wander. It does not get to.
    const rooted = def?.speed === 0 && !e.ai.dormant && e.ai.mode !== 'aggro'
    card.tagline = rooted ? 'Rooted to the spot' : aiPhrase(e.ai)
    // "Will it come after ME?" If its kind would not, what this one has since
    // come to think of the local player.
    const opinion = ctx.selfId !== undefined ? dispositionToward(e, ctx.selfId) : determineRel(initialPlayerHate(e.ai.faction))
    rows.push({ label: 'Toward you', value: comesForPlayers(e.archetype, hostile) ? 'Hostile' : opinion })
  } else if (def && comesForPlayers(e.archetype, hostile)) rows.push({ label: 'Toward you', value: 'Hostile' }) // its whole kind is
  if (temper) rows.push({ label: 'Nature', value: temper })
  if (e.ai) {
    // Which pluggable brain is running (non-default only — 'basic' is implied).
    if (e.ai.behavior && e.ai.behavior !== DEFAULT_BEHAVIOR && BEHAVIORS[e.ai.behavior])
      rows.push({ label: 'Brain', value: pretty(e.ai.behavior) })
  }

  if (e.playerCtl) {
    rows.push({ label: 'Player', value: `P${e.playerCtl.playerId + 1}` })
    if (e.playerCtl.downed) card.tagline = 'Downed — needs a revive'
    if (e.playerCtl.cash > 0) rows.push({ label: 'Scrip', value: `${e.playerCtl.cash}` })
  }

  if (e.door) {
    // A seal comes with a lock that nobody can pick: the card says what opens it.
    const seal = sealOf(e)
    const shut = seal === 'overgrown' ? 'Overgrown' : seal ? 'Sealed' : e.door.locked ? `Locked (L${e.door.lockLevel})` : 'Closed'
    rows.push({ label: 'Door', value: e.door.open ? 'Open' : shut })
    if (seal) {
      const carded = seal === 'keycard' && ctx.self && hasKeycard(ctx.self, e.door.keyId)
      card.tagline = carded ? 'Sealed. Your keycard opens it' : sealHintText(seal, nameFor, e.door.keyId, ctx.sealKeys?.[e.id])
    } else if (!e.door.open && e.door.locked)
      rows.push({ label: 'Pick time', value: `${(pickTicks(e.door.lockLevel) / SIM_RATE).toFixed(1)}s` })
    card.tagline ??= e.door.open ? 'Walk on through' : e.door.locked ? 'Locked — Use starts the pick (stand still), or blast it open' : 'Closed — opens on use'
  }

  // Anyone who can hold a weapon — an NPC via `combat.weapon`, a player via the
  // equipped slot — gets a Weapon line so you can see what's pointed at you. Bare
  // fists (or a missing weapon) read as "Unarmed" rather than the "Fists" item
  // name or a blank. Mods on the equipped gun are surfaced for whoever carries
  // them (weaponStack is empty for NPCs, whose weapons are vanilla today), so an
  // NPC's build would be as legible as a player's (#41/#51).
  if (e.combat) {
    const wid = e.combat.weapon
    rows.push({ label: 'Weapon', value: wid && wid !== 'fists' ? itemName(wid) : 'Unarmed' })
    for (const r of modRows(e, weaponStack(e))) rows.push(r)
  }

  if (e.pickup) {
    const mod = MODS[e.pickup.itemId]
    const wpn = WEAPONS[e.pickup.itemId]
    const thr = THROWABLES[e.pickup.itemId]
    const con = CONSUMABLES[e.pickup.itemId]
    if (mod) {
      // A world weapon-mod pickup reads like "❄️ Cryo Rounds — freezes… (mod)".
      rows.push({ label: 'Mod', value: `${mod.icon} ${mod.name}` })
      rows.push({ label: 'Rarity', value: pretty(mod.rarity) })
      const gun = draftLoadout(ctx.self)
      const v = gun && gun.weapon.id !== 'fists' ? draftCards([mod.id], gun)[0].verdict : undefined
      // The row folds and ends flush right: there the gap must not hang on behind.
      const does = v?.kind === 'live' ? cardDoes(gun!, mod.id)?.replace('\u2003', ' ') : v?.reason
      if (does) rows.push({ label: 'On your weapon', value: does })
      card.essence = essenceLine(mod)
      card.tagline = modSays(mod)
    } else {
      rows.push({ label: 'Item', value: `${itemName(e.pickup.itemId)}${e.pickup.qty > 1 ? ` ×${e.pickup.qty}` : ''}` })
      if (wpn) {
        rows.push({ label: 'Damage', value: String(wpn.damage) })
        rows.push({ label: 'Range', value: `${wpn.range} tiles` })
        card.tagline = wpn.kind === 'ranged' ? 'Firearm — aim to shoot' : 'Melee weapon — swing it'
      } else if (thr) {
        card.tagline = areaPhrase(thr)
      } else if (con?.heal) {
        rows.push({ label: 'Heal', value: String(con.heal) })
        card.tagline = 'Use it to patch up'
      } else if (e.pickup.itemId === 'cash') {
        card.tagline = 'Money — grab it'
      } else if (e.pickup.itemId === 'canister') {
        card.tagline = 'The specimen canister — this is what you came for'
      } else if (itemClass(e.pickup.itemId) === 'key') {
        card.tagline = opensPhrase(e.pickup.itemId)
      }
    }
  }

  // Interactive / destructible world object (crate, barrel, vending, …).
  const obj = OBJECTS[e.archetype]
  if (obj) {
    if (obj.use) rows.push({ label: 'Dispenses', value: obj.use.gives === 'cash' ? `${obj.use.amount ?? 0} scrip` : itemName(obj.use.gives) })
    if (e.used) rows.push({ label: 'State', value: 'Already used' })
    card.tagline ??= propPhrase(obj, e.used === true)
  }

  // Told by kind and name, not by `e.fire`: a guest is sent the flames and never
  // how long they have left. A cloud of spores is the same kind of thing.
  if (e.kind === 'fire') card.tagline = e.archetype === 'spore' ? 'Choking spores — stay clear' : 'Burning — stay clear'
  if (e.fire) rows.push({ label: 'Fuel', value: String(e.fire.fuel) })

  if (e.projectile) {
    rows.push({ label: 'Damage', value: String(e.projectile.damage) })
    card.tagline ??= 'Incoming fire'
  }

  const press = pressPhrase(e, ctx.self)
  if (press) rows.push({ label: 'Interact', value: press })

  // Nothing recognized this entity → reflection fallback (modded/unknown kinds
  // still get a useful card, never a blank one).
  if (rows.length === 0 && !card.tagline) {
    card.tagline = 'Unknown object'
    rows.push(...reflectionRows(e))
  }

  return card
}

const GLYPHS: Record<string, string> = {
  player: '🙂',
  npc: '👤',
  pickup: '🎁',
  door: '🚪',
  interactable: '📦',
  fire: '🔥',
  projectile: '💨',
}
