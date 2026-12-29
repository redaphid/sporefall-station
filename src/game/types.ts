export const SIM_RATE = 30
export const SIM_DT = 1 / SIM_RATE
export const LEVEL_W = 64
export const LEVEL_H = 64

export type EntityId = number

export interface Vec2 {
  x: number
  y: number
}

export interface InputCmd {
  seq: number
  moveX: number // -1..1
  moveY: number // -1..1
  attack: boolean
  interact: boolean
  special: boolean
  aimX: number
  aimY: number
  /** Hotbar slot to equip this tick, or -1 for none. */
  hotbar: number
  /** Throw the active/nearest throwable this tick. */
  throwItem: boolean
  /** Dodge-roll this tick (edge-triggered): a burst + i-frames in the move dir. */
  roll: boolean
  /** Swap two entries of the wielded weapon's mod list this tick, packed
   * `(a << 8) | b` (systems/modSequence packModSwap). Edge-triggered and
   * OPTIONAL: absent on every input that does not ask. */
  modSwap?: number
  /** Floor draft: take card N of this player's hand this tick (a tap or click on
   * the card). Optional and edge-triggered like `modSwap`; pad and keyboard
   * players steer the hand with move + attack/interact instead. From `NEW_DEAL` up
   * it takes no card: it pays scrip for three others (systems/draft.ts). */
  draftPick?: number
  /** Host only, never on the wire: this player's phone has fallen silent (asleep.ts). */
  away?: true
}

export const emptyInput = (): InputCmd => ({
  seq: 0,
  moveX: 0,
  moveY: 0,
  attack: false,
  interact: false,
  special: false,
  aimX: 1,
  aimY: 0,
  hotbar: -1,
  throwItem: false,
  roll: false,
})

/** The visual kinds an annotation can take. `label`/`pin` mark a point or entity;
 * `arrow`/`circle` are free shapes; `text` is a screen-space banner. */
export type AnnotationKind = 'text' | 'label' | 'pin' | 'arrow' | 'circle'

/**
 * Inert presentation data drawn OVER the world by the render overlay — never read
 * or mutated by any sim system, so determinism is untouched. It rides along in
 * world state (serializes/replays) so an agent (or a tutorial, or a game event)
 * can point things out to the player.
 *
 * The headline, most ergonomic form is ENTITY-ANCHORED: give a `targetId` and let
 * the engine position the mark over that entity's LIVE sprite each frame (no x/y).
 * Free-floating `x`/`y` marks exist for points with no entity. `ttlTick` (an
 * ABSOLUTE tick) auto-expires the mark once `w.tick` passes it.
 */
export interface Annotation {
  id: number | string
  kind: AnnotationKind
  text?: string
  /** Free-floating world (label/pin/arrow/circle) or screen (text banner) x. */
  x?: number
  y?: number
  /** Entity to anchor to — the engine reads its live pos and places the mark. */
  targetId?: EntityId
  /** For `arrow`: the world point it points FROM (defaults near the target/point). */
  x2?: number
  y2?: number
  /** For `circle`: world radius in tiles (default 1). */
  radius?: number
  /** CSS colour string; the overlay picks a default when absent. */
  color?: string
  /** Absolute tick at/after which the overlay stops drawing it. */
  ttlTick?: number
}

/** What a hit on a player says besides (systems/blame.ts). */
export interface Blame {
  /** Who dealt it: an archetype, or for harm nobody is swinging, the status
   * that did it (data/elements.ts). Absent when there is nobody left to name. */
  by?: string
  /** The dealer's id when the dealer is a player: you, or a friend. With a
   * status in `by`, the friend who put it on you. */
  byPlayer?: EntityId
  /** The hp it really took, when that is less than the blow: you only had so
   * much left to give. */
  took?: number
}

export type SimEvent =
  /** On a player, a hit also says who dealt it. Those recorded before players
   * asked do not. `ice`: the body stood frozen, and this knocked it out of
   * the ice alive. */
  | ({ type: 'hit'; x: number; y: number; targetId: EntityId; amount: number; ice?: true } & Blame)
  /** `dir` and `force`: the killing blow's shove (systems/deathBlow.ts). `dir`
   * is its heading in 1/BLOW_DIRS turns, absent when nothing shoved the body;
   * `force` is 0..100, the blow as a percentage of the body's max hp. Both are
   * absent on events recorded before deaths carried them. */
  | { type: 'death'; x: number; y: number; entityId: EntityId; dir?: number; force?: number }
  | { type: 'doorToggle'; entityId: EntityId; open: boolean }
  /** A close was refused because `byId`'s body is standing in the doorway — a shut
   * door's tile is solid, so closing it there would entomb them permanently. */
  | { type: 'doorBlocked'; entityId: EntityId; byId: EntityId }
  /** `byId` began picking `entityId`'s lock: `ticks` is the full channel length
   * so any UI (host or net client) can draw a progress ring from this alone. */
  | { type: 'pickStart'; entityId: EntityId; byId: EntityId; ticks: number }
  /** A pick channel ended early — `moved` (deliberate stick input / knockback),
   * `hurt` (took a hit), or `gone` (door opened/unlocked by other means). */
  | { type: 'pickCancel'; entityId: EntityId; byId: EntityId; reason: 'moved' | 'hurt' | 'gone' }
  /** An explosion blew a door open (locked or not) — the loud breach path. */
  | { type: 'doorBreach'; entityId: EntityId; x: number; y: number }
  /** A sealed/overgrown hatch was cleared. `via` records HOW: a `keycard` in
   * hand, a `power` cut to its wing, `fire` eroding the growth, the linked
   * `node` dying, or a `breach` (grenade — loud, and it ruptures a spore-sac). */
  | { type: 'sealOpen'; entityId: EntityId; via: 'keycard' | 'power' | 'fire' | 'node' | 'breach' }
  /** A player tried to open a sealed hatch with no means (no keycard, powered
   * wing, or unremoved growth) — the UI can say WHAT it needs. */
  | { type: 'sealDenied'; entityId: EntityId; byId: EntityId; sealKind: 'keycard' | 'power' | 'overgrown' }
  /** A generator/Cryo Terminal was hacked, cutting power to `wing` (World.powerCut). */
  | { type: 'powerCut'; wing: string; byId: EntityId }
  /** A `contain` mission's Spore Node bloomed (soft-fail): the room floods with
   * spores. Not a loss — just harder. */
  | { type: 'bloom'; x: number; y: number; entityId: EntityId }
  | { type: 'pickup'; entityId: EntityId; byId: EntityId; itemId: string }
  /** A world weapon-mod pickup was grabbed: `modId` applied to `byId`'s equipped
   * `weapon`. `maxed` = the mod was already at its stack cap (grab was a no-op). */
  | { type: 'modPickup'; entityId: EntityId; byId: EntityId; modId: string; weapon: string; maxed: boolean }
  /** A dying NPC dropped its carried `itemId` weapon as a grabbable pickup
   * (`entityId`) at `x,y`. `fromId` is the corpse it fell from. Rolled from the
   * world RNG at the kill site — a pure function of seed + inputs. */
  | { type: 'weaponDrop'; entityId: EntityId; fromId: EntityId; itemId: string; x: number; y: number }
  /** `element`: the element mod id the blast applies to every body it damages.
   * Absent on a plain blast. The renderer tints the blast from it. */
  | { type: 'explosion'; x: number; y: number; radius: number; element?: string }
  | { type: 'shatter'; x: number; y: number; entityId: EntityId }
  /** `fromId`: the body it came from, where it did not come from the blow itself. Told
   * once for every body it reaches, so that the way it took can be drawn. */
  | ({ type: 'shock'; x: number; y: number; targetId: EntityId; fromId?: EntityId; amount?: number } & Blame)
  | { type: 'use'; entityId: EntityId; byId: EntityId }
  /** The mission's objective gateway (`door.objectiveGate`) was breached/unlocked
   * by the player — a point-of-no-return that turned the whole floor hostile
   * (alarm maxed, every non-allied NPC aggros the party). Fires once per floor. */
  | { type: 'bossDoorBreached'; entityId: EntityId; x: number; y: number }
  /** THE ENTRANCE. A live player has laid eyes on the Mireclaw Alpha for the
   * first time this floor: the UI throws its name card and pins the boss health
   * bar, and the boss's phase machinery starts running. Fires once per floor
   * (latched on `mission.bossRevealed`). */
  | { type: 'bossReveal'; entityId: EntityId; x: number; y: number; maxHp: number }
  /** The gateway breach unsealed the whole floor: every other door popped open.
   * One event for the whole release (not one per door) — x/y is the gate. */
  | { type: 'doorsReleased'; count: number; x: number; y: number }
  | { type: 'missionComplete'; description: string }
  /** STATION ALERT: the floor's objective was met and the station escalated —
   * every door unsealed and popped open (`doorsOpened`), and every NPC on the
   * floor is now hunting `focusId` (the intruder who took the prize). Fires once
   * per floor, on the same tick as `missionComplete`. This is the loud one: the
   * klaxon, the banner and the alarm wash all hang off it. */
  | { type: 'stationAlert'; focusId: EntityId; doorsOpened: number; hunters: number }
  /** The crew is on the next floor. `bySlot`: the player who stood in the exit and
   * took everybody along. A jump that nobody walked (a scenario's) names no one. */
  | { type: 'floorChange'; floor: number; bySlot?: number }
  /** A player took `modId` from their floor-draft hand onto `weapon` (`none` if
   * they had no gun to hold it). `timedOut` = the hand ran out of time and took
   * the card under the cursor. */
  | { type: 'draftPick'; byId: EntityId; modId: string; weapon: string; maxed: boolean; timedOut: boolean }
  /** #86 — the crew/wardens noticed enough gunfire (or an attack on a player) to
   * raise `w.alarm` to `level`. */
  | { type: 'alarmRaised'; level: number; cause: 'gunfire' | 'attack' }
  /** `w.alarm` rose to `level` over something `byId` did: `wardens` of them were near
   * enough when a settler or one of their own got hurt (`sight`: and at least one had a
   * clear view of it, for a wall stops none of them), or a sealed hatch was forced. Its own
   * type and not two more causes above: a phone a version behind reads any cause it
   * has never heard of as "the crew saw the attack". */
  | { type: 'alarmBlame'; level: number; cause: 'warden'; byId: EntityId; wardens: number; sight: boolean }
  | { type: 'alarmBlame'; level: number; cause: 'hatch'; byId: EntityId }
  /** #86 — the alarm hit the lockdown level: the Launch Bay is sealed. */
  | { type: 'lockdown' }
  /** #86 — the lockdown's seal cycle ran out: the Launch Bay is open. */
  | { type: 'lockdownLifted' }
  /** A body took the stairs: it now stands on the landing of storey `z`. */
  | { type: 'storeyChange'; entityId: EntityId; z: number; x: number; y: number }
  /** Player `by`'s round marked body `a` for `ticks`, or with `b` tied the two: what one
   * loses the other feels (systems/tether.ts). It takes the place of `by`'s last one. It
   * ends sooner when one falls or they part, and nobody says so. */
  | { type: 'tether'; by: EntityId; a: EntityId; b?: EntityId; ticks: number }
  | { type: 'noise'; x: number; y: number }
  | { type: 'runOver'; floor: number }
  | { type: 'roll'; x: number; y: number; entityId: EntityId }
  /** An enemy committed to a blow and is winding up (systems/attackPhases.ts). */
  | { type: 'windup'; entityId: EntityId; x: number; y: number }
  /** `entityId`'s burning status was smothered, by the start of a roll or by
   * water (which always puts it right out). `remainingTicks` is the burn left
   * AFTER the douse — 0 = fully extinguished. */
  | { type: 'burnDoused'; x: number; y: number; entityId: EntityId; remainingTicks: number }
  /** Fire landed on a wet body: it boiled the water off instead of lighting it, so
   * `entityId` is now dry and the next flame will catch. At most one per body per
   * STEAM_GAP_TICKS (statusFx.ts). */
  | { type: 'steam'; x: number; y: number; entityId: EntityId }
  /** An NPC's AI adopted a new goal worth noting (aggro/flee/alert/search/…) —
   * `prev` is the goal it left, `targetId` who/what the new goal concerns. */
  | { type: 'aiGoal'; entityId: EntityId; goal: string; prev: string; targetId?: EntityId }
  /** An activity at site `entityId` (a card table, bench, bunk) began or ended
   * for the NPCs in `seats`. `why` says how an end came about. */
  | {
      type: 'activity'
      entityId: EntityId
      kind: 'cards' | 'tinker' | 'rest'
      phase: 'start' | 'end'
      seats: EntityId[]
      why?: 'done' | 'broken' | 'timeout'
    }
  /** A frightened NPC reached a guard and reported its scarer: the guard
   * (`entityId`) now hunts `targetId`, tipped off by `byId`. */
  | { type: 'alerted'; entityId: EntityId; byId: EntityId; targetId: EntityId }
  /** #68 A dormant entity woke — `by` names the stimulus kind that tripped it
   * (noise/proximity/damage/power-cut/spore/fire). */
  | { type: 'woke'; entityId: EntityId; by: string }
  /** A barricader plugged a chokepoint: destructible `barricade` object
   * `entityId` now stands beside a doorway at x,y, built by `byId`. */
  | { type: 'barricade'; entityId: EntityId; byId: EntityId; x: number; y: number }
  /** Complex director (floors 3+): a vent grate at x,y burst and `count`
   * sporelings crawled out hunting `targetId`. */
  | { type: 'ventSwarm'; x: number; y: number; count: number; targetId: EntityId }
  /** Complex director: a player stepped into crew quarters `building` and its
   * `count` dormant sleepers rose at once (room centre x,y). */
  | { type: 'ambush'; building: number; count: number; x: number; y: number }
  /** Complex director: wing `wing` (tile rect x,y,w,h) lost power until tick
   * `until`. The rect rides along so a renderer needs no level lookup. */
  | { type: 'lightsOut'; wing: number; until: number; x: number; y: number; w: number; h: number }
  /** Complex director: the dark wing's power came back. */
  | { type: 'lightsOn'; wing: number }
  // ── Group layer (systems/groups.ts) ──
  /** A tide arrived: raid `groupId` of `count` members, running `strategy`,
   * mustered at x,y and hunting `targetId`. */
  | { type: 'raidArrive'; groupId: number; strategy: string; x: number; y: number; count: number; targetId: EntityId }
  /** Group `groupId` moved from phase `prev` to `phase` (staging→attack, …). */
  | { type: 'groupPhase'; groupId: number; phase: string; prev: string }
  /** A raid's nerve broke (`leader` fell, or `casualties` passed the line):
   * its `count` survivors rout from around x,y. */
  | { type: 'raidRouted'; groupId: number; reason: 'leader' | 'casualties'; x: number; y: number; count: number }
  /** A routed raider slipped out of sight and popped back into the swamp — no drop. */
  | { type: 'dissolve'; entityId: EntityId; x: number; y: number }
  /** A medic (`byId`) patched `entityId` for `amount` hp. */
  | { type: 'heal'; entityId: EntityId; byId: EntityId; amount: number }
  /** Player `entityId`'s lifesteal put `amount` hp on their bar this tick: hp
   * really gained, summed over the tick's rounds, never a clamped or zero heal
   * and never regen or a revive. */
  | { type: 'lifesteal'; entityId: EntityId; amount: number }
  /** A siege gun lobbed `shell` from x,y; it comes down at tx,ty in `ticks`. */
  | { type: 'lob'; entityId: EntityId; shell: EntityId; x: number; y: number; tx: number; ty: number; ticks: number }
  /** A sapper planted a charge on door `doorId` (at x,y) that blows in `fuse` ticks. */
  | { type: 'sapperCharge'; entityId: EntityId; doorId: EntityId; x: number; y: number; fuse: number }
  /** A hound pack spotted `targetId` and began to encircle it. */
  | { type: 'packHunt'; groupId: number; targetId: EntityId; count: number }
  /** A floor modifier took hold on floor entry (floorModifiers.ts). */
  | { type: 'floorModifier'; kind: 'bogTide' | 'brownout' | 'hunted' }
  /** Bog tide turned: `rising` = the low ground is flooding now. */
  | { type: 'tide'; rising: boolean }
  /** A tracker pack landed on a `hunted` floor, already on `targetId`'s scent. */
  | { type: 'huntersArrive'; groupId: number; x: number; y: number; count: number; targetId: EntityId }
  /** A pack's ring closed (or timed out) on `targetId` — now it goes in. */
  | { type: 'packClose'; groupId: number; targetId: EntityId; closed: boolean }
  /** A pack went MANHUNTER on `targetId` (someone hurt one of them, or a howl carried). */
  | { type: 'packRage'; groupId: number; targetId: EntityId; x: number; y: number; count: number }
  /** A hive spire (`byId`) budded sporeling `entityId`. */
  | { type: 'hiveSpawn'; entityId: EntityId; byId: EntityId }
  /** A hive spire (`byId`) rooted a NEW spire `entityId` at x,y — the infestation spreads. */
  | { type: 'hiveSpread'; entityId: EntityId; byId: EntityId; x: number; y: number }
