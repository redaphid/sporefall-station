import { Container, Graphics, Matrix, Sprite, type Texture } from 'pixi.js'
import type { AttackState, Entity, Fx } from '../game/entity'
import { attackPattern, blowReach, shownAttack } from '../game/systems/attackPhases'
import { ROLL_TICKS } from '../game/systems/roll'
import { SIM_RATE, SIM_DT } from '../game/types'
import { isSolidTile, type Level } from '../game/levelgen/level'
import { isObject } from '../game/systems/objects'
import { NPCS } from '../game/data/npcs'
import { burnPulse, charFootPx, cycleFrame, depthKey, entityMoving, facingDir, type Dir } from './anim'
import {
  animFrame,
  effectiveClips,
  hurtStart,
  MEASURED_STATES,
  onceEnd,
  resolveClip,
  sceneContinuous,
  stowsWeapon,
  STATE_TICKS,
  type AnimStateName,
  type ResolvedAnim,
} from './animState'
import { eventStarts, isWeaponUp, trackAnim, type AnimMemory } from './animTracker'
import type { TickEvents } from '../app/eventLog'
import { BLOW_DIRS } from '../game/systems/deathBlow'
import { headHeight, noticesIn, snapLag, type Startled } from './alertSnap'
import { composeMotion, IDENTITY_POSE, locomotionFor, MOTION, toppleSide, type MotionPose } from './motion'
import {
  deriveThrow,
  poseAt,
  restLift,
  simulateBody,
  slamAt,
  SLAM,
  stopAtWall,
  TUMBLE,
  type BodyTrack,
  type DeathFacts,
  type IsSolid,
  type Throw,
} from './displayBody'
import { chipsOf, ICE } from './iceBreak'
import { IceView, score, type Scored } from './iceBreakView'
import { tellsBlow, throwFromBlow, type DeathReport } from './blowThrow'
import { crashEnd, crashFromBlow, crashInPlace, crumple, isCrash, simulateCrash, type CrashTrack } from './droneCrash'
import { CrashView, wreckScale } from './droneCrashView'
import { burstBlocks, dustBlocks, FAN, squashMatrix, type Block } from './slamFx'
import { ellipseSupport, extentOf, holdClear, hullSupport, placeLying, scaledSupport, type Lie, type Support } from './keepClear'
import { drawSkidDust, skidDust } from './skidDust'
import { BlastLayer } from './blast'
import { Kiln } from './kiln'
import { SporeLayer } from './sporeCloud'
import { FIRE_LOOK, FireLayer } from './phosphorFire'
import { stowShift, tuckIn, turned } from './holster'
import { drawnFacing, drewAt, holstered, observeClear, stowPose, type ClearMemory } from './roomClear'
import { ThreatField, type Sight } from './threats'
import { IncomingLayer } from './incoming'
import { drawLane, kickDust, windupLane } from './windupFx'
import { isBehind, observeWallHit, shovesIn, wallHitBlocks, type Drawn, type WallHit, type WallMemory } from './wallHit'
import {
  ARCHETYPE_SCALE,
  CHAR_PX,
  ROTATES_WITH_FACING,
  TILE_PX,
  WALL_MOUNT_NUDGE,
  type ArtRegistry,
  type CharSet,
  type DirPose,
  type FistBox,
  type HeldWeaponArt,
  type HeldWeaponView,
} from './art'
import { DIR_FALLBACK, WEAPON_VIEW_FALLBACK, type Dir5, type WeaponView } from './theme'
import { indoorArtKey } from './indoorSkin'
import { weaponStack } from '../game/systems/inventory'
import { hasHeldWeapon, isMeleeWeapon } from './weaponArt'
import { HAND_RIG, heldPose, isAiming, recoilKick } from './weaponPose'
import { composeWeaponSkin } from './weaponSkin'

/** Held-weapon idle loop cadence (sim ticks per frame). */
export const WEAPON_IDLE_TPF = 6

/** Draw order of mod attachment layers, bottom to top: what hangs under the
 * barrel first, what wraps it next, what sits on top, the muzzle piece last.
 * A mod not listed draws after these, in id order. */
export const MOD_LAYER_ORDER: readonly string[] = [
  'explosive', 'detonator', 'bulk', 'rapid', 'heavy', 'frost', 'velocity', 'shock', 'homing', 'incendiary', 'choke',
]

/** The attachment layers a view draws for these mods, bottom to top. */
export const modLayers = (layers: Readonly<Record<string, readonly unknown[]>> | undefined, mods: readonly { id: string; stacks: number }[] | undefined): string[] => {
  if (!layers || !mods) return []
  const rank = (id: string): number => {
    const i = MOD_LAYER_ORDER.indexOf(id)
    return i < 0 ? MOD_LAYER_ORDER.length : i
  }
  return [...new Set(mods.filter((m) => m.stacks > 0 && (layers[m.id]?.length ?? 0) > 0).map((m) => m.id))].sort(
    (a, b) => rank(a) - rank(b) || a.localeCompare(b),
  )
}

/** Z offsets around the body: the depth key is world y in TILES, so these must
 * stay far below any gap between two bodies. */
const Z_BEHIND = -0.001
const Z_FRONT = 0.001
const Z_CAP = 0.002

/** The drawn view a weapon shows for a wanted view: the view itself, else the
 * nearest one the pack draws (theme.WEAPON_VIEW_FALLBACK). */
export const resolveWeaponView = (art: HeldWeaponArt, view: WeaponView): HeldWeaponView | undefined => {
  for (const v of WEAPON_VIEW_FALLBACK[view]) {
    const got = art[v]
    if (got) return got
  }
  return undefined
}

/** Where the weapon hand is in a body frame, in logical units from the feet
 * anchor (the top-left corner of the grip pixel), plus the frame's pixel size.
 * A measured fist when the frame has one, else the per-facing rig. */
export const handInFrame = (
  fist: FistBox | undefined,
  dir: Dir,
  frame: { width: number; height: number; resolution: number },
): { hx: number; hy: number; unit: number } => {
  const unit = 1 / (frame.resolution || 1)
  if (fist) return { hx: fist.gx - frame.width / 2, hy: fist.gy - frame.height, unit }
  const rig = HAND_RIG[dir]
  const hs = CHAR_PX / 48
  // Snap the rig onto the frame's pixel grid.
  const snap = (v: number): number => Math.round(v / unit) * unit
  return { hx: snap(rig.hx * hs), hy: snap(rig.hy * hs), unit }
}

const elementTint = (fx: Fx | undefined): number => {
  if (!fx) return 0xffffff
  if (fx.frozen) return 0x8fd4ff
  if (fx.electrified) return 0xfff27a
  if (fx.burning) return 0xff7a2a
  if (fx.wet) return 0x7aa8ff
  return 0xffffff
}

interface View {
  sprite: Sprite
  archetype: string
  seen: boolean
  flashing: boolean
  /** The last time a steady picture let this body turn white: from when, until when. */
  white?: readonly [number, number]
  /** The pack's own frame on the sprite, under the white of a hit flash. */
  frame?: Texture
  /** While it is frozen: the cracks it will break along. */
  scored?: Scored
  /** The last tick it was seen in ice. */
  iced?: number
  /** Key of the texture currently shown (state/dir/frame), to skip redundant writes. */
  texKey: string
  /** Render-derived one-shot starts (attack, draw, fidget …): animTracker.ts. */
  anim: AnimMemory
  /** A player's weapon and turn once the room is clear (roomClear.ts). */
  clear?: ClearMemory
  /** Last drawn facing/feet position — a death ghost freezes these. */
  facing: number
  flip: boolean
  footX: number
  footY: number
  /** Tiles from where the sim had it to where it was drawn (alertSnap.ts snapLag). */
  lag: { x: number; y: number }
  /** Held-weapon sprite (melee/ranged), pinned to the hand and swung on attack.
   * Absent for bare fists / non-characters. A separate sibling sprite (not a
   * child of the body) so it keeps its own grip anchor and mirror-free rotation. */
  weapon?: Sprite
  /** Additive glow halo behind a MOD-lit weapon (absent when unmodded). */
  weaponGlow?: Sprite
  /** The wielder's own fist redrawn over the weapon's grip (art.fistCap). */
  weaponCap?: Sprite
  /** The pack's essence-accent layer, coloured by the weapon's mods. */
  weaponAccent?: Sprite
  /** Generated mod attachments over the weapon, in MOD_LAYER_ORDER. */
  weaponMods?: Sprite[]
  /** What a death tumble needs from the last sighting (tumble on only). */
  last?: { x: number; y: number; vx: number; vy: number; maxHp: number; tumbles: boolean }
  /** The dust a skid or a committed blow kicked up, while it is in the air
   * (skidDust.ts, windupFx.ts). */
  dust?: Graphics
  /** The lane a wind-up marks on the floor (windupFx.ts). */
  lane?: Graphics
  /** The walls it is up against, and the last one it was thrown at (wallHit.ts). */
  wall?: WallMemory
  /** The burst off that wall, while it is in the air, and the body as it was
   * drawn when it got there. */
  thud?: Graphics
  met?: { hit: WallHit; drawn: Drawn }
}

/** A projectile at its latest sighting, kept a while after it vanished: the
 * round that killed a body is gone by the time the body is. */
interface SeenRound {
  x: number
  y: number
  vx: number
  vy: number
  tick: number
  ownerId: number
  damage: number
}

/** Depth of a mark painted on the floor: under every standing thing. */
const FLOOR_MARK_Z = -1
/** Depth of what is up in the air: over every standing thing. */
const SKY_Z = 1e6

/** Ticks a vanished round stays in memory. */
const ROUND_MEMORY_TICKS = 30
/** How often a second a steady picture lets one body turn white. */
const CALM_WHITES = 3

/** A character that just died: the entity is swept from the snapshot the same
 * tick, so the renderer keeps its last sprite as a short-lived ghost playing
 * the death state (frames if the theme ships them + procedural topple/fade). */
interface Ghost {
  sprite: Sprite
  artKey: string
  start: number
  facing: number
  flip: boolean
  id: number
  texKey: string
  /** The thrown body's track, when the kill tumbles it (displayBody.ts). */
  body?: BodyTrack
  /** Its blob on the floor while it flies (thrown bodies only). */
  shadow?: Graphics
  /** A hovering body's crash, in place of the shadow (droneCrash.ts). */
  crash?: CrashView
  /** What is left of a body that broke as ice, in place of all the rest (iceBreak.ts). */
  ice?: IceView
  /** The slam's impact burst and dust puff (bodies that slammed only). */
  fx?: Graphics
  /** Where it stood when it died, world px (the feet). */
  footX: number
  footY: number
  /** Where the lying body goes, clear of the walls (keepClear.ts), and which
   * way a topple falls to get there: worked out on its first drawn frame. */
  lie?: Lie & { fall: 1 | -1 }
  /** The floor around a body that fits nowhere: it is clipped to it. */
  floor?: Graphics
}

/** A `death` event and the tick it was logged on. */
type LoggedDeath = DeathReport & { tick: number }

/** The body's last logged death up to `tick`, if the log has one. */
const deathOf = (eventLog: readonly TickEvents[], id: number, tick: number): LoggedDeath | undefined => {
  let death: LoggedDeath | undefined
  for (const { tick: t, events } of eventLog) {
    if (t > tick) continue
    for (const ev of events) if (ev.type === 'death' && ev.entityId === id) death = { ...ev, tick: t }
  }
  return death
}

/** Did it go to pieces, as ice? */
const brokeAsIce = (eventLog: readonly TickEvents[], id: number, tick: number): boolean =>
  eventLog.some((t) => t.tick <= tick && t.events.some((ev) => ev.type === 'shatter' && ev.entityId === id))

/** The thrown body's floor shadow: a dark blob that stays on the floor while
 * the hop lifts the sprite, so a hop up or down the screen reads as a hop. */
const SHADOW = { alpha: 0.35, rx: 7, ry: 3 } as const

/** So long after the ice was last seen the news of the blow may still be on its way. */
const COAT_NEWS = 9
/** That many coats at once lie about in pieces. */
const MAX_COATS = 12

/** How many frozen bodies are scored along their cracks in one frame. */
const CUTS_A_FRAME = 3

/** Ghost cap — a massacre never accumulates unbounded sprites (mobile-cheap). */
const MAX_GHOSTS = 24
/** So far past `Sight.view` (tiles), which itself ends a tile past the screen, a body is
 * drawn all the same: the largest is three tall, and neither what it holds or kicks up
 * nor the lane of a blow it winds up goes farther. */
const NEAR_SIGHT = 4

/** Flame flicker cadence, in sim ticks per frame. */
const FIRE_TPF = 4

/** Does this pose have a usable idle (legacy frame or idle clip)? */
const hasIdle = (pose: DirPose | undefined): boolean =>
  pose !== undefined && (pose.idle !== undefined || (pose.clips?.idle?.length ?? 0) > 0)

/** First pose in the facing's DIR_FALLBACK chain that has an idle, so a
 * partial file set (e.g. a 3-direction theme) still covers all five drawn
 * facings by borrowing a neighbor. */
const poseFor = (set: CharSet, dir: Dir5): DirPose | undefined => {
  for (const d of DIR_FALLBACK[dir]) {
    const pose = set[d]
    if (hasIdle(pose)) return pose
  }
  return undefined
}

/** How many frames of its OWN the facing's pose has for a state
 * (`char.<name>.<dir>-<state>-<n>`; borrowed stand-ins do not count). */
const ownFrames = (set: CharSet | undefined, dir: Dir5, state: AnimStateName): number =>
  set ? (poseFor(set, dir)?.clips?.[state]?.length ?? 0) : 0

/** Does the pack draw this state itself (2+ frames)? Then the frames carry the
 * motion and motion.ts drops its procedural twin (MotionInput.drawn). The
 * legacy idle/step pair is not a drawn loop: the procedural cycle exists for
 * exactly that art. */
const drawsState = (set: CharSet | undefined, dir: Dir5, state: AnimStateName): boolean =>
  ownFrames(set, dir, state) > 1

/** Length in ticks (frames × tpf) of the facing's own clip for each measured
 * state (animState.MEASURED_STATES); a state the pack does not draw is left
 * out: a drawn-only state then never plays, and attack/hurt/death keep their
 * fixed window. */
const clipTicksFor = (art: ArtRegistry, set: CharSet | undefined, dir: Dir5): Partial<Record<AnimStateName, number>> => {
  const out: Partial<Record<AnimStateName, number>> = {}
  for (const s of MEASURED_STATES) {
    const n = ownFrames(set, dir, s)
    if (n > 0) out[s] = n * Math.max(1, Math.floor(art.animTpf(s)))
  }
  return out
}

/** Pick the texture a CHARACTER shows for a resolved animation state: state
 * clip (with per-state fallback chains) → legacy idle/step synthesis →
 * non-directional entity art. Returns the change-detection key alongside. */
const pickCharTexture = (
  art: ArtRegistry,
  artKey: string,
  dir: Dir5,
  id: number,
  anim: ResolvedAnim,
  tick: number,
): { texture: Texture; key: string } => {
  const set = art.characterSet(artKey)
  const pose = set ? poseFor(set, dir) : undefined
  if (pose) {
    const clips = effectiveClips<Texture>({ idle: pose.idle, step: pose.step }, pose.clips)
    const rc = resolveClip(clips, anim.state)
    if (rc) {
      // A body that freezes does it on the idle frame it was showing.
      if (anim.state === 'alert' && rc.source === 'idle') {
        const frame = animFrame('idle', clips.idle!.length, anim.start, 0, art.animTpf('idle'), id)
        return { texture: clips.idle![frame], key: `idle:idle:${dir}:${frame}` }
      }
      const frame = animFrame(anim.state, rc.frames.length, tick, anim.start, art.animTpf(anim.state), id)
      return { texture: rc.frames[frame], key: `${anim.state}:${rc.source}:${dir}:${frame}` }
    }
  }
  return { texture: art.entity(artKey), key: `flat:${artKey}` }
}

/** Pick which texture a view should show this frame, folding in fire flicker,
 * directional facing, and the animation state machine. A hit flash is the white
 * copy of whatever this picks. */
const pickTexture = (
  art: ArtRegistry,
  e: Entity,
  /** The facing to draw: `e.facing`, or one a turn is passing through. */
  look: number,
  artKey: string,
  tick: number,
  anim: ResolvedAnim,
): { texture: Texture; key: string; flip: boolean } => {
  if (e.kind === 'fire') {
    const flames = art.flameFrames()
    if (flames.length > 0) {
      const frame = cycleFrame(tick, flames.length, FIRE_TPF)
      return { texture: flames[frame], key: `fire:${frame}`, flip: false }
    }
    return { texture: art.entity(artKey), key: 'fire:flat', flip: false }
  }

  // Directional character: 8-way heading rendered from 5 drawn directions
  // (s/se/e/ne/n; west half mirrored) + the resolved animation state.
  if (art.isCharacterSprite(artKey)) {
    const { dir, flip } = facingDir(look)
    const picked = pickCharTexture(art, artKey, dir, e.id, anim, tick)
    return { ...picked, flip }
  }

  // Single-sprite walker with an optional step frame (legacy unit.* path).
  const step = art.walkStep(artKey)
  if (step && anim.state === 'walk') {
    const frame = animFrame('walk', 2, tick, 0, art.animTpf('walk'), e.id)
    return { texture: frame === 0 ? art.entity(artKey) : step, key: `walk:${frame}`, flip: false }
  }
  return { texture: art.entity(artKey), key: 'flat', flip: false }
}

const isBurning = (e: Entity): boolean => e.fx !== undefined && e.fx.burning !== undefined

/** Element tints read status at a glance: frozen ice-blue, electrified shock-yellow,
 * wet a cool slick, asleep/stunned dim lavender; burning glows ember-orange and PULSES.
 * Hit-flash wins over them all. */
const tintOf = (e: Entity, t: number): number => {
  if (isBurning(e)) return burnPulse(t) > 0.5 ? 0xff9a3a : 0xff5a1a
  const drowsy = e.status !== undefined && (e.status.sleep > 0 || e.status.stun > 0)
  return drowsy && !e.fx ? 0xb9a8e0 : elementTint(e.fx)
}

/** Pool of entity sprites keyed by entity id, diffed against the sim each frame. */
export class EntityViews {
  readonly root = new Container()
  private views = new Map<number, View>()
  private ghosts: Ghost[] = []
  /** The ice off those who were too tough to break with it. */
  private coats: { ice: IceView; start: number }[] = []
  private readonly spores = new SporeLayer(this.root)
  private readonly fires = new FireLayer(this.root)
  /** What has just gone off: the renderer says so (`spawn`), and holds it (`hold`). */
  readonly blasts = new BlastLayer(this.root)
  private readonly kiln = new Kiln()
  /** Siege shells, over the walls and everybody's heads. */
  private readonly incoming = new IncomingLayer(
    this.root,
    { shell: () => this.art.entity('grenade'), white: (frame) => this.art.whites.of(frame) },
    { floor: FLOOR_MARK_Z, sky: SKY_Z },
  )
  private readonly tumble: boolean
  private readonly slam: boolean
  private readonly wallHits: boolean
  private indoor = false
  private solid: IsSolid = () => false
  /** Shut doors stop a body as walls do: which tiles, as of which tick. */
  private shut = { tick: -1, tiles: new Set<string>() }
  private readonly stops: IsSolid = (tx, ty) => this.solid(tx, ty) || this.shut.tiles.has(`${tx},${ty}`)
  private level?: Level
  private rounds = new Map<number, SeenRound>()

  /** Skid to a stop (animTracker.observeSkid): the lean and the dust (the held
   * weapon follows the body's transform, lean included). Off = the motion this
   * renderer drew before skids existed, exactly (the action-anims golden trace
   * pins it). */
  private skid: boolean
  /** The double take on noticing a player (alertSnap.ts). Off = as before it. */
  private alert: boolean

  /** Holster the weapon and turn through the facings when nothing threatens
   * (roomClear.ts). Off = weapon always in the hand, facings snap. */
  private roomClear: boolean
  private steady = false
  /** Whose hide turned the blow (plates.ts): nobody's, until told. */
  shrugs: (e: Entity) => boolean = () => false
  private readonly threats = new ThreatField()
  private sight?: Sight

  /** `tumble`: a kill throws the body (displayBody.ts); off, the ghost
   * topples where it stood, as it always did. `slam`: a thrown body that hits
   * a wall hard slams, crumples and slumps (#173); off, it stops at the wall.
   * `wallHits`: so does a living one, on its feet (wallHit.ts). */
  constructor(
    private art: ArtRegistry,
    opts: { tumble?: boolean; slam?: boolean; skid?: boolean; alert?: boolean; roomClear?: boolean; wallHits?: boolean } = {},
  ) {
    this.root.sortableChildren = true
    this.tumble = opts.tumble ?? false
    this.slam = opts.slam ?? false
    this.skid = opts.skid ?? true
    this.alert = opts.alert ?? false
    this.roomClear = opts.roomClear ?? false
    this.wallHits = opts.wallHits ?? false
  }

  /** Switch the skid on or off live (the `skidStop` feature flag). */
  setSkid(on: boolean): void {
    this.skid = on
  }

  /** Switch the double take on or off live (the `alertSnap` feature flag). */
  setAlert(on: boolean): void {
    this.alert = on
  }

  /** Every living body that has done a double take, and where its mark goes. One
   * winding up a blow has the more urgent warning to give, and wears no mark. */
  startled(): Startled[] {
    const out: Startled[] = []
    for (const [id, v] of this.views) {
      const { snap, seen, blow } = v.anim
      if (!this.alert || snap === undefined || seen === undefined || blow?.phase === 'windup') continue
      // The mark is pushed up by the stretch and does not duck with the crouch.
      const size = Math.max(ARCHETYPE_SCALE[v.archetype] ?? 1, v.sprite.scale.y)
      const tall = headHeight(this.art.artKind(v.archetype)) * CHAR_PX * size
      const head = { x: v.sprite.position.x / TILE_PX, y: (v.sprite.position.y - tall) / TILE_PX }
      out.push({ id, at: snap.at, x: seen.x, y: seen.y, head })
    }
    return out
  }

  /** The top of a body's head (tiles), as big as it is drawn and where it is drawn, but
   * without the bob of its walk: what hangs over it should not nod. Undefined for whatever
   * has no head, and for whoever has left. */
  headOf(id: number): { x: number; y: number } | undefined {
    const v = this.views.get(id)
    if (!v || !this.art.isCharacterSprite(v.archetype)) return undefined
    const tall = headHeight(this.art.artKind(v.archetype)) * CHAR_PX * (ARCHETYPE_SCALE[v.archetype] ?? 1)
    return { x: v.footX / TILE_PX, y: (v.footY - tall) / TILE_PX }
  }

  setRoomClear(on: boolean): void {
    this.roomClear = on
  }

  /** A steady picture (app/steady.ts): nobody turns white more than `CALM_WHITES` times
   * a second, however fast the gun. The spark, the sound and the bar still tell. */
  setSteady(on: boolean): void {
    this.steady = on
  }

  /** Struck, and white until `until` if it is up to the blow: may it be? */
  private whiteNow(view: View, tick: number, until: number): boolean {
    const [from, to] = view.white ?? [-Infinity, 0]
    if (tick >= from && tick < from + SIM_RATE / CALM_WHITES) return tick < to
    view.white = [tick, until]
    return true
  }

  /** What the player's screen shows, for who counts as company (threats.ts). */
  setSight(sight: Sight): void {
    this.sight = sight
  }

  /** Is a body in the picture, or so near it that an arm, a head or a mark of it is?
   * Whoever has not been told what the screen shows draws them all. */
  private inSight({ footX, footY }: View): boolean {
    const v = this.sight?.view
    const m = NEAR_SIGHT * TILE_PX
    return !v || !(footX < v.x - m || footX > v.x + v.w + m || footY < v.y - m || footY > v.y + v.h + m)
  }

  /** The level a thrown body must stay out of the walls of. Another level
   * object is another world (a floor change, a loaded save, a replay seek),
   * even on the same floor at a later tick: the next update is a scene cut. */
  setLevel(level: Level): void {
    if (level !== this.level) this.prevTick = -1
    this.level = level
    this.solid = (tx, ty) => isSolidTile(level, tx, ty)
  }

  /** Draw the indoor prop art (indoorSkin.INDOOR_PROP_ART): set per level. */
  setIndoor(indoor: boolean): void {
    this.indoor = indoor
  }

  /** Drop every pooled sprite so the next update() rebuilds them against the
   * (possibly hot-swapped) art registry — used on runtime theme change. */
  refresh(): void {
    for (const view of this.views.values()) {
      this.hideWeapon(view)
      this.dropFx(view)
      this.root.removeChild(view.sprite)
      view.sprite.destroy()
    }
    this.views.clear()
    this.clearGhosts()
  }

  private clearGhosts(): void {
    for (const g of this.ghosts) this.freeGhost(g)
    this.ghosts.length = 0
    for (const c of this.coats) c.ice.destroy()
    this.coats.length = 0
  }

  private freeGhost(g: Ghost): void {
    this.root.removeChild(g.sprite)
    g.sprite.mask = null
    g.sprite.destroy()
    g.shadow?.destroy()
    g.crash?.destroy()
    g.ice?.destroy()
    g.fx?.destroy()
    g.floor?.destroy()
  }

  private expireGhost(i: number): void {
    this.freeGhost(this.ghosts[i])
    this.ghosts.splice(i, 1)
  }

  /**
   * Convert a vanished character view into a death ghost. Corpses are swept
   * from the snapshot the SAME tick they die, so death is DERIVED from observed
   * change: a character that was here last frame and is gone now, in the same
   * world, died. The event log says on which tick, when it has the event. Scene
   * cuts (floor switch, loaded world, tick regression) destroy views normally:
   * no ghost burst on a new level.
   */
  private toGhost(view: View, id: number, tick: number, entities: readonly Entity[], eventLog: readonly TickEvents[]): void {
    view.sprite.visible = true // it may be thrown into the picture
    // Reset any mid-roll anchor/rotation so the fall pivots on the feet.
    view.sprite.anchor.set(0.5, 1)
    view.sprite.position.set(view.footX, view.footY)
    view.sprite.rotation = 0
    view.sprite.scale.set(view.flip ? -1 : 1, 1)
    const death = deathOf(eventLog, id, tick)
    if (brokeAsIce(eventLog, id, tick) && this.toIce(view, id, death, tick)) return
    const thrown = this.tumble && view.last?.tumbles ? this.throwBody(view, id, death, tick, entities, eventLog) : undefined
    // The death plays from the tick it happened on. After a frame so long that
    // it would be over, or nearly, it starts later: a thrown body is seen
    // lying, a topple from a third of the way through, never gone.
    const start = thrown
      ? Math.max(thrown.start, tick - thrown.body.settle)
      : Math.max(death?.tick ?? tick, tick - STATE_TICKS.death / 3)
    const crash = thrown && isCrash(thrown.body) ? new CrashView(this.root, thrown.body) : undefined
    let shadow: Graphics | undefined
    if (thrown && !crash) {
      shadow = new Graphics().ellipse(0, 0, SHADOW.rx, SHADOW.ry).fill({ color: 0x000000 })
      this.root.addChild(shadow)
    }
    let fx: Graphics | undefined
    if (thrown?.body.slam) {
      fx = new Graphics()
      this.root.addChild(fx)
    }
    this.ghosts.push({
      sprite: view.sprite,
      artKey: view.archetype,
      start,
      facing: view.facing,
      flip: view.flip,
      id,
      texKey: view.texKey,
      body: thrown?.body,
      shadow,
      fx,
      footX: view.footX,
      footY: view.footY,
      crash,
    })
    if (this.ghosts.length > MAX_GHOSTS) this.expireGhost(0)
  }

  /** Its cracks, for the frame it is in: those it has, or new ones. */
  private scoreIt(id: number, view: View): Scored | undefined {
    const frame = view.frame ?? view.sprite.texture
    if (view.scored?.frame === frame && view.scored.flip === view.flip) return view.scored
    const pixels = this.art.bodyPixels(frame)
    return (view.scored = pixels && score(id, frame, pixels, view.flip))
  }

  /** It was frozen, and is not any more: did a blow do that, or the warmth? Only a blow
   * leaves chips, and whoever stood in the ice goes on. */
  private crackCoat(view: View, e: Entity, tick: number, eventLog: readonly TickEvents[]): void {
    if (e.fx?.frozen) {
      view.iced = tick
      return
    }
    const since = view.iced
    if (since === undefined) return
    const blow = eventLog.find((t) => t.tick > since && t.tick <= tick && t.events.some((ev) => ev.type === 'hit' && ev.targetId === e.id))
    if (blow || tick - since > COAT_NEWS) view.iced = undefined
    const cut = blow && this.scoreIt(e.id, view)
    if (!cut) return
    const body = { id: e.id, x: view.footX / TILE_PX, y: (view.footY - charFootPx(0, TILE_PX)) / TILE_PX, scale: ARCHETYPE_SCALE[view.archetype] ?? 1, blow: { force: 0 }, still: this.steady }
    // It does not stand there cracked first: it is moving already.
    this.coats.push({ ice: new IceView(this.root, { ...cut, pieces: chipsOf(cut.pieces) }, body, this.solid), start: Math.max(blow.tick, tick - 1) - ICE.cracked })
    if (this.coats.length > MAX_COATS) this.coats.shift()!.ice.destroy()
  }

  /** It was frozen, and the blow broke it: pieces, where its picture can be read. */
  private toIce(view: View, id: number, death: LoggedDeath | undefined, tick: number): boolean {
    const cut = this.scoreIt(id, view)
    if (!cut) return false
    const at = death ?? { tick, x: view.footX / TILE_PX, y: (view.footY - charFootPx(0, TILE_PX)) / TILE_PX }
    const turn = death?.dir === undefined ? undefined : (death.dir / BLOW_DIRS) * Math.PI * 2
    const ice = new IceView(
      this.root,
      cut,
      {
        id,
        x: at.x,
        y: at.y,
        scale: ARCHETYPE_SCALE[view.archetype] ?? 1,
        blow: { force: (death?.force ?? 0) / 100, ...(turn !== undefined && { dx: Math.cos(turn), dy: Math.sin(turn) }) },
        still: this.steady,
      },
      this.solid,
    )
    view.sprite.visible = false
    this.ghosts.push({ sprite: view.sprite, artKey: view.archetype, start: Math.max(at.tick, tick - ICE.cracked), facing: view.facing, flip: view.flip, id, texKey: view.texKey, footX: view.footX, footY: view.footY, ice })
    if (this.ghosts.length > MAX_GHOSTS) this.expireGhost(0)
    return true
  }

  /** Throw a body that just died: read its death off the event log (the tick
   * and place it died, the damage that tick, any blast) and the rest off what
   * was on screen, and integrate the tumble once. */
  private throwBody(
    view: View,
    id: number,
    death: LoggedDeath | undefined,
    tick: number,
    entities: readonly Entity[],
    eventLog: readonly TickEvents[],
  ): { start: number; body: BodyTrack } | undefined {
    const last = view.last!
    const hovers = locomotionFor(this.art.artKind(view.archetype)) === 'hover'
    // A body killed while its display trailed the sim falls from where it was seen.
    const seen = (th: Throw): Throw => {
      const [x, y] = [th.x + view.lag.x, th.y + view.lag.y]
      return this.solid(Math.floor(x), Math.floor(y)) ? th : { ...th, x, y }
    }
    const fly = (th: Throw): BodyTrack => simulateBody(seen(th), this.solid, stopAtWall, { slam: this.slam })
    if (death && tellsBlow(death)) {
      if (hovers) return { start: death.tick, body: simulateCrash(seen(crashFromBlow(id, death)), this.solid) }
      const told = throwFromBlow(id, death)
      return told && { start: death.tick, body: fly(told) }
    }
    // No death event (a client whose events lag its snapshots): the last
    // sighting, now.
    const at = death ?? { tick, x: last.x, y: last.y }
    let killDamage = 0
    const explosions: DeathFacts['explosions'][number][] = []
    for (const { tick: t, events } of eventLog) {
      if (t !== at.tick) continue
      for (const ev of events) {
        if (ev.type === 'hit' && ev.targetId === id) killDamage += ev.amount
        if (ev.type === 'explosion') explosions.push(ev)
      }
    }
    const projectiles: DeathFacts['projectiles'][number][] = []
    for (const r of this.rounds.values()) {
      if (r.tick <= at.tick) projectiles.push({ ...r, ticksBefore: at.tick - r.tick })
    }
    const hostiles = entities
      .filter((e) => !e.dead && e.id !== id && (e.playerCtl !== undefined || e.ai?.targetId === id))
      .map((e) => e.pos)
    const th = deriveThrow({
      id,
      x: at.x,
      y: at.y,
      facing: view.facing,
      vel: { x: last.vx, y: last.vy },
      maxHp: last.maxHp,
      killDamage,
      explosions,
      projectiles,
      hostiles,
    })
    if (hovers) return { start: at.tick, body: simulateCrash(seen(th ?? crashInPlace(id, at.x, at.y)), this.solid) }
    return th && { start: at.tick, body: fly(th) }
  }

  private prevTick = -1
  private prevFloor = -1

  /** `eventLog` is the RenderView's (app/eventLog.ts): the events of every
   * tick since the last update start one-shots (animTracker.EVENT_STARTS),
   * however many ticks this frame ran or a hitstop skipped. */
  update(entities: readonly Entity[], alpha: number, tick: number, floor = 0, eventLog: readonly TickEvents[] = []): void {
    for (const view of this.views.values()) view.seen = false
    this.art.whites.sweep()
    const t = tick + alpha // continuous view-time for smooth procedural juice
    // Ticks not yet read: everything since the last update on this floor; on
    // the first update, a floor change or a rewind, this tick's alone.
    const since = this.prevFloor === floor && this.prevTick >= 0 && tick >= this.prevTick ? this.prevTick : tick - 1
    const fromEvents = eventStarts(eventLog, since, tick)
    const noticed = this.alert ? noticesIn(eventLog, since, tick, entities) : undefined
    const shoves = this.wallHits ? shovesIn(eventLog, since, tick) : undefined

    const cut = !sceneContinuous(this.prevTick, this.prevFloor, tick, floor)
    if (this.roomClear) this.threats.observe(entities, tick, cut ? -1 : this.prevTick, eventLog, this.level, this.sight)

    if (this.wallHits && this.shut.tick !== tick) {
      this.shut.tick = tick
      this.shut.tiles.clear()
      for (const d of entities) if (d.door?.open === false && !d.dead) this.shut.tiles.add(`${Math.floor(d.pos.x)},${Math.floor(d.pos.y)}`)
    }

    if (this.tumble) this.seeRounds(entities, tick)
    this.incoming.update(entities, eventLog, tick, t, cut)
    for (const e of entities) {
      if (e.dead) continue
      // Bullets ('projectile' archetype) draw in the procedural BulletLayer,
      // composed from their weapon-mod provenance. Grenades/thrown items keep
      // their entity sprite here.
      if (e.kind === 'projectile' && e.archetype === 'projectile') continue
      if (this.incoming.holds(e.id)) continue
      if (e.archetype === 'spore') continue // a cloud has no body: sporeCloud.ts
      if (e.kind === 'fire' && FIRE_LOOK === 'licks') continue // nor has a fire: phosphorFire.ts
      // Doors render differently open vs closed vs LOCKED (padlock art) —
      // treat state as part of identity so unlocking swaps the sprite.
      const artKey = indoorArtKey(
        e.door ? (e.door.open ? 'door.open' : e.door.locked ? 'door.locked' : 'door') : e.archetype,
        this.indoor,
      )
      let view = this.views.get(e.id)
      if (!view || view.archetype !== artKey) {
        if (view) {
          this.hideWeapon(view)
          this.dropFx(view)
          this.root.removeChild(view.sprite)
          view.sprite.destroy()
        }
        const sprite = new Sprite(this.art.entity(artKey))
        // Characters anchor bottom-centre at their FEET (they stand 48px tall on
        // 32px tiles and overlap the tile behind them); everything else stays
        // centre-anchored on its tile.
        if (this.art.isCharacterSprite(artKey)) sprite.anchor.set(0.5, 1)
        else sprite.anchor.set(0.5)
        this.root.addChild(sprite)
        view = {
          sprite,
          archetype: artKey,
          seen: true,
          flashing: false,
          texKey: '',
          anim: {},
          facing: e.facing,
          flip: false,
          footX: 0,
          footY: 0,
          lag: { x: 0, y: 0 },
        }
        this.views.set(e.id, view)
      }
      view.seen = true
      if (cut) {
        view.anim = {} // a second run gives the same ids to other bodies
        view.iced = undefined
      }

      const character = this.art.isCharacterSprite(artKey)
      const moving = entityMoving(e, SIM_DT)
      const roll = e.playerCtl?.roll
      const rolling = roll !== undefined && tick < roll.untilTick
      const charSet = character ? this.art.characterSet(artKey) : undefined
      const facing = facingDir(e.facing).dir

      // --- Layer 1: resolve the animation state (animState.ANIM_PRIORITY)
      // from the one-shot starts the tracker derives off observed change.
      // Death never appears here — corpses are swept the same tick and
      // continue as ghosts (toGhost).
      const anim: ResolvedAnim = character
        ? trackAnim(view.anim, e, tick, clipTicksFor(this.art, charSet, facing), fromEvents.get(e.id), noticed?.get(e.id))
        : { state: moving ? 'walk' : 'idle', start: 0 }

      view.clear =
        this.roomClear && character && e.playerCtl ? observeClear(cut ? undefined : view.clear, e, tick, anim, this.threats) : undefined
      if (view.clear) view.anim.drawStart = drewAt(view.clear)
      const look = view.clear ? drawnFacing(view.clear, e, tick) : e.facing
      const attack = character ? shownAttack(e) : undefined
      if (this.wallHits && character)
        view.wall = observeWallHit(cut ? undefined : view.wall, e, tick, this.stops, attack !== undefined && attack.phase !== 'recover', hurtStart(e.status?.hitFlashUntil), shoves?.get(e.id))
      const snap = this.alert ? view.anim.snap : undefined
      const x = e.prevPos.x + (e.pos.x - e.prevPos.x) * alpha
      const y = e.prevPos.y + (e.pos.y - e.prevPos.y) * alpha

      // Where it is, and all that has to be known of it when it comes into the picture
      // or falls: that is kept of every body. The rest is drawn for those in sight.
      const lag = snapLag(snap, x, y, t)
      view.facing = e.facing
      // Characters stand on their feet (charFootPx); everything else centres on
      // its position.
      const footX = x * TILE_PX
      const footY = character ? charFootPx(y, TILE_PX) : y * TILE_PX
      view.footX = footX + lag.x * TILE_PX
      view.footY = footY + lag.y * TILE_PX
      view.lag = lag
      // y-sort: grounded entities stack by world y (feet), flames float above
      // whatever they're consuming.
      view.sprite.zIndex = depthKey(e.kind, y)
      if (this.tumble) {
        view.last = {
          x: e.pos.x,
          y: e.pos.y,
          vx: e.vel.x,
          vy: e.vel.y,
          maxHp: e.health?.max ?? 0,
          // Rooted spires and props do not fly; players go down, not flying.
          // By kind: a client's entities carry no `hive`.
          tumbles: character && NPCS[e.archetype]?.speed !== 0 && !isObject(e) && e.playerCtl === undefined,
        }
      }
      const near = this.inSight(view)
      if (view.sprite.visible !== near) view.sprite.visible = near
      if (!near) {
        view.flip = character && facingDir(look).flip
        view.sprite.tint = tintOf(e, t)
        view.sprite.position.set(view.footX, view.footY) // for the mark over a head (startled)
        this.hideWeapon(view)
        this.dropFx(view)
        continue
      }

      if (character) this.crackCoat(view, e, tick, eventLog)
      const flashing = e.status !== undefined && e.status.hitFlashUntil > tick && !this.shrugs(e) && (!this.steady || this.whiteNow(view, tick, e.status.hitFlashUntil))
      view.flashing = flashing
      const shown = anim.under ?? anim
      const { texture, key, flip } = pickTexture(this.art, e, look, artKey, tick, shown)
      const texKey = flashing ? `white:${key}` : key
      if (texKey !== view.texKey || flashing) {
        view.frame = texture
        view.sprite.texture = flashing ? this.art.whites.of(texture) : texture
        view.texKey = texKey
      }

      // --- Layer 2: procedural motion offsets (lean/bob/lunge/flinch/squash),
      // composed around the feet anchor. The roll tumble is whole-body and
      // keeps its dedicated branch below.
      const style = locomotionFor(this.art.artKind(artKey))
      const skid = this.skid && character ? view.anim.skid : undefined
      const blow = character ? view.anim.blow : undefined
      const met = this.metWall(view, ARCHETYPE_SCALE[e.archetype] ?? 1)
      const motion: MotionPose =
        character && !rolling
          ? composeMotion({
              state: anim.state,
              start: anim.start,
              tick,
              t,
              id: e.id,
              facing: e.facing,
              vx: e.vel.x,
              moving,
              rollUntil: roll?.untilTick,
              style,
              drawn: drawsState(charSet, facing, anim.state),
              skid,
              snap,
              ...(met ? { wall: met.hit, half: met.drawn.half } : {}),
              ...(attack ? { end: attack.until, blow: true, hitAt: hurtStart(e.status?.hitFlashUntil) } : {}),
            })
          : IDENTITY_POSE

      // Downed players faded hard; cloaked players shimmer translucent
      const cloaked = e.status !== undefined && e.status.cloakUntil > tick
      view.sprite.alpha = (e.playerCtl?.downed ? 0.45 : cloaked ? 0.55 : 1) * motion.alpha
      const burning = isBurning(e)
      view.sprite.tint = flashing ? 0xffffff : tintOf(e, t)
      // A furnishing that stands against a wall is drawn nudged INTO that wall
      // (which lies at `facing + π`), so a rank of shelving kisses the wall
      // instead of hovering a half-tile out in the room. Presentation only — the
      // entity itself never leaves its tile, so collision, tile ownership and
      // every reachability guarantee are untouched.
      const mountX = e.mount === 'wall' ? -Math.cos(e.facing) * WALL_MOUNT_NUDGE * TILE_PX : 0
      const mountY = e.mount === 'wall' ? -Math.sin(e.facing) * WALL_MOUNT_NUDGE * TILE_PX : 0
      view.sprite.position.set(footX + motion.dx + mountX + lag.x * TILE_PX, footY + motion.dy + mountY + lag.y * TILE_PX)
      // Per-archetype BULK multiplies the animation pulse: the Mireclaw Alpha
      // draws at 1.5x so it can never be mistaken for the mutant whose sprite it
      // still borrows (art.ARCHETYPE_SCALE).
      const scale =
        (e.kind === 'fire' ? 1 + Math.sin(t * 0.9) * 0.08 : burning ? 1 + burnPulse(t) * 0.08 : 1) *
        (ARCHETYPE_SCALE[e.archetype] ?? 1)
      // Billboarded characters flip to mirror the west-half facings (directional
      // sets draw s/se/e/ne/n); top-down blobs rotate to their heading;
      // pickups/doors/fire stay upright.
      if (character) {
        view.flip = flip
        if (rolling && roll !== undefined) {
          // Dodge-roll: spin the billboard a full tumble over the roll window and
          // squash it a touch — the whole-body "roll THROUGH it" read. Pivot at
          // the body centre (not the feet anchor) so the tumble stays in place.
          const p = Math.min(1, Math.max(0, (t - (roll.untilTick - ROLL_TICKS)) / ROLL_TICKS))
          const dir = roll.dirX < 0 || flip ? -1 : 1
          view.sprite.anchor.set(0.5, 0.5)
          view.sprite.position.y -= view.sprite.texture.height / 2
          view.sprite.rotation = dir * p * Math.PI * 2
          const squash = 1 - Math.sin(p * Math.PI) * 0.25
          view.sprite.scale.set((flip ? -scale : scale) * squash, scale * squash)
        } else {
          view.sprite.anchor.set(0.5, 1)
          view.sprite.rotation = motion.rot
          view.sprite.scale.set((flip ? -scale : scale) * motion.sx, scale * motion.sy)
        }
      } else {
        // Top-down blobs rotate to their heading; pickups/doors/fire stay
        // upright. Furnishings turn ONLY when their art is elongated top-down
        // art that reads correctly turned (art.ROTATES_WITH_FACING) — a vending
        // machine or a TV keeps its feet on the floor whichever wall it backs.
        const upright =
          e.kind === 'pickup' ||
          e.kind === 'door' ||
          e.kind === 'fire' ||
          (e.kind === 'interactable' && !ROTATES_WITH_FACING.has(e.archetype))
        view.sprite.rotation = upright ? 0 : e.facing
        view.sprite.scale.set(scale)
      }
      // The skid's dust, kicked forward from where the feet stopped: in front of
      // the body, or behind it when the run went up-screen (away from us).
      // A committed blow throws its dust the other way, back off the hind feet.
      const kick = blow ? { puffs: kickDust(blow, e.id, t), y: blow.y, behind: blow.dirY >= 0 } : undefined
      const slide = skid ? { puffs: skidDust(skid, e.id, t, style), y: skid.y, behind: skid.dirY < 0 } : undefined
      const dust = kick?.puffs.length ? kick : slide
      if (dust?.puffs.length) {
        view.dust ??= this.root.addChild(new Graphics())
        drawSkidDust(view.dust, dust.puffs)
        view.dust.zIndex = depthKey(e.kind, dust.y) + (dust.behind ? -0.01 : 0.01)
      } else this.drop(view, 'dust')
      this.updateLane(view, e, attack, entities, t)
      this.updateThud(view, e.id, tick)

      // --- Layer 3: the held weapon — a hand-anchored sprite that swings on
      // attack (melee) or recoils (ranged) and re-tints from its mods. Rolling
      // is a whole-body tumble, so the weapon is stowed for its duration, and
      // a state whose clip draws the weapon (draw, aim, aimwalk) stows it too.
      if (character && !rolling && !stowsWeapon(shown.state)) this.updateWeapon(view, e, look, shown, t, tick)
      else this.hideWeapon(view)
    }

    // A few of the frozen a frame, so that none is left to do on the tick of the blow.
    let cuts = 0
    for (const e of entities) {
      const view = e.fx?.frozen && !e.playerCtl ? this.views.get(e.id) : undefined
      if (!view || !this.art.isCharacterSprite(view.archetype)) continue
      const had = view.scored
      if (this.scoreIt(e.id, view) !== had && ++cuts >= CUTS_A_FRAME) break
    }

    // Scene continuity: same world, same floor, tick moving forward, however
    // slow the frame. A floor switch, a restart or a loaded world is a scene
    // CUT — vanished views are dropped, never ghosted, and ghosts cleared.
    const continuous = sceneContinuous(this.prevTick, this.prevFloor, tick, floor)
    if (!continuous && this.prevFloor !== -1) this.clearGhosts()
    this.prevTick = tick
    this.prevFloor = floor

    for (const [id, view] of this.views) {
      if (!view.seen) {
        this.views.delete(id)
        this.hideWeapon(view) // a corpse drops its weapon; the ghost is body-only
        this.dropFx(view)
        if (continuous && this.art.isCharacterSprite(view.archetype)) {
          this.toGhost(view, id, tick, entities, eventLog) // died this tick — the sprite lives on briefly
        } else {
          this.root.removeChild(view.sprite)
          view.sprite.destroy()
        }
      }
    }

    this.updateGhosts(tick, t)
    this.coats = this.coats.filter((c) => {
      if (t - c.start < ICE.ends) return (c.ice.draw(t - c.start), true)
      return (c.ice.destroy(), false)
    })
    this.spores.update(entities, tick, alpha, cut)
    this.fires.update(entities, tick, alpha, cut)
    this.blasts.update(tick, cut)
    this.kiln.tend([this.fires.book, this.spores.book, ...this.blasts.books])
  }

  /** Attach/update the wielder's held weapon: pack art only, one drawing per
   * view (weaponPose picks it from the facing, the aim state and the attack
   * window), blitted UNSCALED with its grip pixel on the fist the body frame
   * draws, and the body's own fist redrawn over the grip. Every input is a
   * sim-derived signal, so the frame is deterministic and replay-stable. */
  private updateWeapon(view: View, e: Entity, look: number, anim: ResolvedAnim, t: number, tick: number): void {
    const weaponId = e.combat?.weapon
    const art = weaponId !== undefined && hasHeldWeapon(weaponId) ? this.art.heldWeapon(weaponId) : undefined
    if (weaponId === undefined || !art || (view.clear && holstered(view.clear, tick))) {
      this.hideWeapon(view)
      return
    }
    const { dir, flip } = facingDir(look)
    const ranged = !isMeleeWeapon(weaponId)
    const p = anim.state === 'attack' ? (t - anim.start) / STATE_TICKS.attack : undefined
    const attacking = p !== undefined && p >= 0 && p < 1
    const stepX = e.pos.x - e.prevPos.x
    const stepY = e.pos.y - e.prevPos.y
    const moving = Math.hypot(stepX, stepY) > 1e-4
    const aiming = isAiming({
      engaged: isWeaponUp(e),
      ticksSinceAttack: view.anim.attackStart === undefined ? undefined : tick - view.anim.attackStart,
      // Twin-stick: walking one way while facing another (> 60° apart).
      strafing: e.playerCtl !== undefined && moving && Math.cos(Math.atan2(stepY, stepX) - e.facing) < 0.5,
    })
    // A melee weapon whose pack draws the swing plays it in place; without
    // drawn swing frames it steps through the per-sector drawings instead.
    const rest = heldPose({ dir, flip, ranged, aiming })
    const drawnSwing = (resolveWeaponView(art, rest.view)?.attack.length ?? 0) > 0
    const held = !ranged && attacking && !drawnSwing ? heldPose({ dir, flip, ranged, aiming, progress: p }) : rest
    const stow = view.clear && stowPose(view.clear, held, flip, tick)
    const pose = stow ?? held
    const clip = resolveWeaponView(art, pose.view)
    if (!clip) {
      this.hideWeapon(view)
      return
    }
    const frame =
      attacking && clip.attack.length > 0
        ? clip.attack[Math.min(clip.attack.length - 1, Math.floor(p * clip.attack.length))]
        : clip.idle[cycleFrame(tick, clip.idle.length, WEAPON_IDLE_TPF)]

    if (!view.weapon) {
      view.weapon = new Sprite(frame)
      this.root.addChild(view.weapon)
    }
    const weapon = view.weapon
    // A hit lights up the whole figure, gun and all: the body's own hand, and the
    // weapon's accent, are lost in the same white.
    weapon.texture = view.flashing ? this.art.whites.of(frame) : frame
    const res = frame.source.resolution || 1
    weapon.anchor.set(clip.grip[0] / frame.source.pixelWidth, clip.grip[1] / frame.source.pixelHeight)

    // The fist: measured on this body frame, else the per-facing rig.
    const body = view.sprite
    const bodyFrame = view.frame ?? body.texture
    const fist = this.art.fistOf(bodyFrame)
    const hand = handInFrame(fist, dir, {
      width: body.texture.orig.width,
      height: body.texture.orig.height,
      resolution: body.texture.source.resolution,
    })
    // The grip pixel's corner, in the body's local (unmirrored) frame: the body
    // mirror moves the hand pixel to [-hx-unit, -hx); a mirrored weapon's grip
    // pixel spans [P-unit, P), so its anchor sits one pixel to the right.
    const unit = hand.unit
    const lx = (flip ? -hand.hx - unit : hand.hx) + (pose.mirror ? unit : 0)
    const ly = hand.hy
    // Recoil: a whole-pixel punch back along the facing.
    const kick = ranged ? recoilKick(p) : 0
    const snap = (v: number): number => Math.round(v / unit) * unit
    const kx = snap(Math.cos(e.facing) * kick * (CHAR_PX / 48))
    const ky = snap(Math.sin(e.facing) * kick * (CHAR_PX / 48))
    // Follow the body's own transform (lean, squash) but keep the weapon on the
    // body's pixel grid: the offset from the feet is snapped to whole pixels.
    const sx = Math.abs(body.scale.x)
    const sy = body.scale.y
    const c = Math.cos(body.rotation)
    const s = Math.sin(body.rotation)
    // Between hand and hip the drawing turns by quarters about its grip pixel.
    const muzzleX = (clip.muzzle[0] - clip.grip[0]) / res
    const muzzle = turned(pose.mirror ? -muzzleX : muzzleX, (clip.muzzle[1] - clip.grip[1]) / res, stow?.turns ?? 0)
    const [gx, gy] = stow ? stowShift(stow, tuckIn(dir, lx + muzzle[0]), 1 / unit) : [0, 0]
    const ox = snap(c * sx * lx - s * sy * ly) + kx + gx * unit
    const oy = snap(s * sx * lx + c * sy * ly) + ky + gy * unit
    weapon.position.set(body.position.x + ox, body.position.y + oy)
    weapon.rotation = stow ? (stow.turns * Math.PI) / 2 : 0
    weapon.scale.set(pose.mirror ? -1 : 1, 1)
    const mods = weaponStack(e)?.mods
    const skin = composeWeaponSkin(mods)
    // A pack that draws the essence accent as its own layer gets that layer
    // coloured instead of the whole sprite tinted (a tint muddies pixel art).
    const accented = (clip.glow?.length ?? 0) > 0
    weapon.tint = accented || view.flashing ? 0xffffff : skin.tint
    weapon.alpha = body.alpha
    weapon.zIndex = body.zIndex + (pose.behind ? Z_BEHIND : Z_FRONT)

    // The hand closes over the grip: the body's own fist pixels, drawn again
    // above the weapon with the body's exact transform.
    if (pose.cap && fist && !view.flashing) {
      if (!view.weaponCap) {
        view.weaponCap = new Sprite()
        this.root.addChild(view.weaponCap)
      }
      const cap = view.weaponCap
      cap.texture = this.art.fistCap(bodyFrame, fist)
      cap.anchor.copyFrom(body.anchor)
      cap.position.copyFrom(body.position)
      cap.scale.copyFrom(body.scale)
      cap.rotation = body.rotation
      cap.tint = body.tint
      cap.alpha = body.alpha
      cap.zIndex = body.zIndex + Z_CAP
    } else this.dropCap(view)

    this.updateWeaponLayers(view, clip, weapon, mods, skin.power > 0 ? skin.glowColor : undefined, tick, attacking)

    if (skin.glow > 0) {
      if (!view.weaponGlow) {
        const glow = new Sprite(this.art.bulletGlow())
        glow.anchor.set(0.5)
        glow.blendMode = 'add'
        this.root.addChild(glow)
        view.weaponGlow = glow
      }
      const glow = view.weaponGlow
      glow.position.set(weapon.position.x + muzzle[0], weapon.position.y + muzzle[1])
      glow.tint = skin.glowColor
      glow.alpha = skin.glow * body.alpha
      glow.scale.set(0.5 * skin.scale)
      glow.zIndex = weapon.zIndex - 0.0005
    } else if (view.weaponGlow) {
      this.root.removeChild(view.weaponGlow)
      view.weaponGlow.destroy()
      view.weaponGlow = undefined
    }
  }

  /** The view's mod attachments, then its essence accent, over the weapon on
   * the same grip anchor (every frame of a view shares one canvas). */
  private updateWeaponLayers(
    view: View,
    clip: HeldWeaponView,
    weapon: Sprite,
    mods: readonly { id: string; stacks: number }[] | undefined,
    accent: number | undefined,
    tick: number,
    attacking: boolean,
  ): void {
    const place = (sp: Sprite, tex: Texture, z: number): void => {
      sp.texture = view.flashing ? this.art.whites.of(tex) : tex
      sp.anchor.copyFrom(weapon.anchor)
      sp.position.copyFrom(weapon.position)
      sp.scale.copyFrom(weapon.scale)
      sp.rotation = weapon.rotation
      sp.alpha = weapon.alpha
      sp.zIndex = weapon.zIndex + z
    }
    const ids = modLayers(clip.mods, mods)
    const pool = (view.weaponMods ??= [])
    while (pool.length > ids.length) {
      const sp = pool.pop()!
      this.root.removeChild(sp)
      sp.destroy()
    }
    ids.forEach((id, i) => {
      if (!pool[i]) {
        pool[i] = new Sprite()
        this.root.addChild(pool[i])
      }
      const frames = clip.mods![id]
      place(pool[i], frames[cycleFrame(tick, frames.length, WEAPON_IDLE_TPF)], 0.0001 * (i + 1))
    })
    if (accent !== undefined && !view.flashing && clip.glow && clip.glow.length > 0) {
      if (!view.weaponAccent) {
        view.weaponAccent = new Sprite()
        this.root.addChild(view.weaponAccent)
      }
      const sp = view.weaponAccent
      place(sp, clip.glow[cycleFrame(tick, clip.glow.length, WEAPON_IDLE_TPF)], 0.0001 * (ids.length + 1))
      sp.tint = accent
      // Charged look: a slow breath at rest, full on the shot.
      sp.alpha = weapon.alpha * (attacking ? 1 : 0.7 + 0.3 * Math.sin(tick * 0.2))
    } else this.dropAccent(view)
  }

  private dropAccent(view: View): void {
    if (view.weaponAccent) {
      this.root.removeChild(view.weaponAccent)
      view.weaponAccent.destroy()
      view.weaponAccent = undefined
    }
  }

  private dropCap(view: View): void {
    if (view.weaponCap) {
      this.root.removeChild(view.weaponCap)
      view.weaponCap.destroy()
      view.weaponCap = undefined
    }
  }

  /** Remember every round on screen at its latest sighting; forget the ones
   * gone a while. */
  private seeRounds(entities: readonly Entity[], tick: number): void {
    for (const e of entities) {
      if (e.kind !== 'projectile' || e.dead || !e.projectile) continue
      const p = e.projectile
      this.rounds.set(e.id, { x: e.pos.x, y: e.pos.y, vx: e.vel.x, vy: e.vel.y, tick, ownerId: p.ownerId, damage: p.damage })
    }
    for (const [id, r] of this.rounds) if (tick - r.tick > ROUND_MEMORY_TICKS || r.tick > tick) this.rounds.delete(id)
  }

  /** Mark the lane of a blow that is winding up, on the floor under everything
   * that stands, as far as the first wall or shut door. */
  private updateLane(view: View, e: Entity, attack: AttackState | undefined, entities: readonly Entity[], t: number): void {
    const p = attackPattern(e)
    const blow = view.anim.blow
    if (!p || !blow || attack?.phase !== 'windup') {
      this.drop(view, 'lane')
      return
    }
    const shut = (tx: number, ty: number): boolean =>
      entities.some((d) => d.door?.open === false && Math.floor(d.pos.x) === tx && Math.floor(d.pos.y) === ty)
    view.lane ??= this.root.addChild(new Graphics())
    view.lane.zIndex = FLOOR_MARK_Z
    drawLane(view.lane, windupLane(blow, e.facing, blowReach(e, p), p.lane, t, (tx, ty) => this.solid(tx, ty) || shut(tx, ty)))
  }

  /** The wall this body has been thrown at, and its measure as it got there: the
   * edge on the wall must not shift with every frame of a stagger. */
  private metWall(view: View, bulk: number): View['met'] {
    const hit = view.wall?.hit
    if (!hit) return (view.met = undefined)
    if (view.met?.hit.at === hit.at) return (view.met = { ...view.met, hit })
    const frame = view.frame ?? view.sprite.texture
    const reach = this.reachOf(frame)
    const half = hit.nx !== 0 ? reach(0, view.flip, -hit.nx, 0) : Math.max(reach(0, view.flip, 1, 0), reach(0, view.flip, -1, 0))
    return (view.met = { hit, drawn: { half: half * bulk, tall: (frame.height / 2 + reach(0, view.flip, 0, -1)) * bulk } })
  }

  /** The burst off the wall a living body was thrown at. */
  private updateThud(view: View, id: number, tick: number): void {
    const blocks = view.met ? wallHitBlocks(view.met.hit, tick, id, view.met.drawn) : []
    if (!blocks.length) {
      this.drop(view, 'thud')
      return
    }
    view.thud ??= this.root.addChild(new Graphics())
    view.thud.clear()
    for (const b of blocks) view.thud.rect(b.x, b.y, b.w, b.h).fill({ color: b.color, alpha: b.alpha })
    view.thud.zIndex = view.sprite.zIndex + (view.met && isBehind(view.met.hit) ? -0.01 : 0.01)
  }

  /** Drop a view's effect graphics. Idempotent. */
  private dropFx(view: View): void {
    this.drop(view, 'dust')
    this.drop(view, 'lane')
    this.drop(view, 'thud')
  }

  private drop(view: View, k: 'dust' | 'lane' | 'thud'): void {
    const g = view[k]
    if (!g) return
    this.root.removeChild(g)
    g.destroy()
    view[k] = undefined
  }

  /** Drop a view's weapon/cap/glow sprites (bare fists, non-characters, rolling,
   * or on view teardown). Idempotent. */
  private hideWeapon(view: View): void {
    if (view.weapon) {
      this.root.removeChild(view.weapon)
      view.weapon.destroy()
      view.weapon = undefined
    }
    this.dropCap(view)
    this.dropAccent(view)
    for (const sp of view.weaponMods ?? []) {
      this.root.removeChild(sp)
      sp.destroy()
    }
    view.weaponMods = undefined
    if (view.weaponGlow) {
      this.root.removeChild(view.weaponGlow)
      view.weaponGlow.destroy()
      view.weaponGlow = undefined
    }
  }

  /** The slam over a thrown ghost already posed by its track. It keeps the
   * body out of the wall it hit: a body lying on its side is longer than its
   * footprint, so against a side wall or the back of a south wall it is held
   * off the face by its own reach. Then the squash: against a side wall or a
   * south wall's edge the wall-side edge stays on the face while the far side
   * comes in; face-on to a north wall it splats about its middle. Then the impact burst and the
   * dust puff on `g.fx`. */
  private slamGhost(g: Ghost, body: BodyTrack, ticks: number, rot: number, reach: Support): void {
    const sl = body.slam!
    const s = g.sprite
    const h = s.texture.height
    /** The body's own extent along the normal from its centre, toward the wall. */
    const toWall = (r: number, nx: number, ny: number): number => reach(r, g.flip, -nx, -ny)
    s.skew.set(0, 0)
    let x = s.position.x
    let y = s.position.y
    if (sl.faceX !== undefined) {
      const lim = sl.faceX * TILE_PX + Math.sign(sl.nx) * toWall(rot, Math.sign(sl.nx), 0)
      if (Math.sign(sl.nx) * (x - lim) < 0) x = lim
    }
    if (sl.faceY !== undefined && sl.ny < 0) {
      // The back of a south wall is drawn flat, as its top edge: a body in
      // the air above it would hit nothing on screen. Over the last ticks
      // of the flight it comes down onto that edge and stays on it.
      const edge = sl.faceY * TILE_PX - toWall(rot, 0, -1)
      const u = Math.min(1, Math.max(0, (ticks - sl.tick + SLAM.onto) / SLAM.onto))
      if (edge > y) y += (edge - y) * u * u * (3 - 2 * u)
      y = Math.min(y, edge)
    }
    const sq = slamAt(body, ticks)
    if (sq && sq.q !== 0) {
      const m = squashMatrix(rot, g.flip, sq.q, sq.nx, sq.ny)
      // A side wall or the back of a south wall: the edge on the face stays.
      const pressed = sl.faceX !== undefined || sl.ny < 0
      const press = pressed ? sq.q * toWall(rot, sq.nx, sq.ny) : 0
      s.setFromMatrix(new Matrix(m.a, m.b, m.c, m.d, x - sq.nx * press, y - sq.ny * press))
    } else s.position.set(x, y)

    const blocks: Block[] = []
    const since = ticks - sl.tick
    if (since >= 0 && since < SLAM.burstTicks) {
      // In profile, on the face at the body's middle; face-on or from
      // behind, a ring over the middle of the splat.
      const midY =
        sl.faceY !== undefined && sl.ny < 0
          ? sl.faceY * TILE_PX - toWall(sl.rot, 0, -1)
          : charFootPx(sl.y, TILE_PX) - restLift(sl.rot, h) - sl.z * TILE_PX
      const profile = sl.faceX !== undefined
      const cx = profile ? sl.faceX! * TILE_PX : sl.x * TILE_PX
      blocks.push(...burstBlocks(since, body.throw.seed, cx, midY, sl.nx, sl.ny, profile ? FAN.profile : FAN.ring))
    }
    if (sl.z > 0) {
      // Under the body as drawn: the back of a south wall holds it off its
      // feet line.
      const floor = Math.min(charFootPx(sl.y, TILE_PX), sl.faceY !== undefined && sl.ny < 0 ? sl.faceY * TILE_PX : Infinity)
      blocks.push(...dustBlocks(ticks - sl.down, body.throw.seed, x, floor))
    }
    const fx = g.fx!
    fx.clear()
    for (const b of blocks) fx.rect(b.x, b.y, b.w, b.h).fill({ color: b.color, alpha: b.alpha })
    fx.visible = blocks.length > 0
    fx.zIndex = s.zIndex + 0.01
  }

  /** The drawn body's reach: its frame's measured hull, else an ellipse. */
  private reachOf(texture: Texture): Support {
    const hull = this.art.bodyHull(texture)
    return hull ? hullSupport(hull) : ellipseSupport(texture.width, texture.height)
  }

  /** Where this ghost will lie, clear of the walls. A thrown body falls the way
   * it was thrown. A topple pivots on its feet, so it lands a body's length to
   * one side: it falls the other way when that side leaves it more room. */
  private lieOf(g: Ghost, reach: Support, restRot: number): Lie & { fall: 1 | -1 } {
    const h = g.sprite.texture.height
    const at = (rot: number): Lie => {
      const ext = extentOf(reach, rot, g.flip)
      if (!g.body) return placeLying(this.solid, g.footX + (Math.sin(rot) * h) / 2, g.footY - (Math.cos(rot) * h) / 2, ext, TILE_PX)
      const end = g.body.poses[g.body.poses.length - 1]
      return placeLying(this.solid, end.x * TILE_PX, charFootPx(end.y, TILE_PX) - restLift(rot, h), ext, TILE_PX)
    }
    const lie = at(restRot)
    if (g.body || (lie.fits && lie.dx === 0 && lie.dy === 0)) return { ...lie, fall: 1 }
    const other = at(-restRot)
    const worse = (l: Lie): number => (l.fits ? 0 : 1000) + Math.hypot(l.dx, l.dy)
    return worse(other) + 1 < worse(lie) ? { ...other, fall: -1 } : { ...lie, fall: 1 }
  }

  /** A drone's crash, brought clear of the walls as it comes down: the wreck
   * lies on its head and buckled wide, further out than its track's footprint.
   * Its smoke, sparks and litter move with it. Once down it stays clear, last
   * bounce included. */
  private crashGhost(g: Ghost, view: CrashView, c: CrashTrack, ticks: number, drawn: boolean, reach: Support): void {
    if (drawn) {
      view.draw(g.sprite, g.flip, false, ticks)
      return
    }
    const buckled = (flat: number): Support => {
      const { sx, sy } = wreckScale(flat)
      return scaledSupport(reach, sx, sy)
    }
    if (!g.lie) {
      const end = c.poses[c.poses.length - 1]
      const flat = crumple(c, c.settle)
      const y = charFootPx(end.y, TILE_PX) - restLift(end.rot, g.sprite.texture.height) * wreckScale(flat).sy
      g.lie = { ...placeLying(this.solid, end.x * TILE_PX, y, extentOf(buckled(flat), end.rot, g.flip), TILE_PX), fall: 1 }
    }
    const lie = g.lie
    const down = Math.min(1, Math.max(0, ticks / c.crash))
    view.draw(g.sprite, g.flip, true, ticks, {
      hold: (x, y, rot, air) => holdClear(lie, x, y, extentOf(buckled(crumple(c, ticks)), rot, g.flip), down, down === 1 ? 0 : air),
      south: lie.s,
    })
    if (!lie.fits) this.clipToFloor(g, down === 1)
  }

  /** Clip a body that fits nowhere (a one-tile doorway) to the floor around it
   * once it lies down: the jamb hides what would be drawn over it. */
  private clipToFloor(g: Ghost, on: boolean): void {
    if (!on) {
      g.sprite.mask = null
      return
    }
    if (!g.floor) {
      const cx = Math.floor(g.sprite.position.x / TILE_PX)
      const cy = Math.floor(g.sprite.position.y / TILE_PX)
      const floor = new Graphics()
      for (let ty = cy - 2; ty <= cy + 2; ty++) {
        for (let tx = cx - 2; tx <= cx + 2; tx++) if (!this.solid(tx, ty)) floor.rect(tx * TILE_PX, ty * TILE_PX, TILE_PX, TILE_PX)
      }
      g.floor = floor.fill(0xffffff)
      this.root.addChild(floor)
    }
    g.sprite.mask = g.floor
  }

  /** Advance death ghosts: play the death clip (theme frames or the held last
   * pose) under the procedural topple/fade, then free the sprite. A ghost lasts
   * the death window: its drawn clip, or STATE_TICKS.death without one. */
  private updateGhosts(tick: number, t: number): void {
    for (let i = this.ghosts.length - 1; i >= 0; i--) {
      const g = this.ghosts[i]
      if (g.ice) {
        if (tick >= g.start + ICE.ends) this.expireGhost(i)
        else g.ice.draw(t - g.start)
        continue
      }
      const { dir } = facingDir(g.facing)
      const set = this.art.characterSet(g.artKey)
      const end = g.body
        ? g.start + (isCrash(g.body) ? crashEnd(g.body) : g.body.settle + TUMBLE.hold + STATE_TICKS.death)
        : onceEnd('death', g.start, { tick, moving: false, clipTicks: clipTicksFor(this.art, set, dir) })!
      if (tick >= end) {
        this.expireGhost(i)
        continue
      }
      const drawn = drawsState(set, dir, 'death')
      const pose = set ? poseFor(set, dir) : undefined
      if (pose) {
        const clips = effectiveClips<Texture>({ idle: pose.idle, step: pose.step }, pose.clips)
        const rc = resolveClip(clips, 'death')
        if (rc) {
          const frame = animFrame('death', rc.frames.length, tick, g.start, this.art.animTpf('death'), g.id)
          const key = `ghost:${rc.source}:${dir}:${frame}`
          if (key !== g.texKey) {
            g.sprite.texture = rc.frames[frame]
            g.texKey = key
          }
        }
      }
      const reach = this.reachOf(g.sprite.texture)
      if (g.crash && g.body && isCrash(g.body)) {
        this.crashGhost(g, g.crash, g.body, t - g.start, drawn, reach)
        continue
      }
      const motion = composeMotion({
        state: 'death',
        start: g.start,
        end,
        tick,
        t,
        id: g.id,
        facing: g.facing,
        vx: 0,
        moving: false,
        drawn,
      })
      if (g.body) {
        // Thrown: spin about the body's middle, which sits half the body's
        // height (standing) to half its thickness (lying) above the floor
        // point, plus the hop. A drawn death clip carries its own fall, so it
        // keeps the flight but not the spin.
        const p = poseAt(g.body, t - g.start)
        const rot = drawn ? 0 : p.rot
        g.sprite.anchor.set(0.5, 0.5)
        const track = { x: p.x * TILE_PX, y: charFootPx(p.y, TILE_PX) - restLift(rot, g.sprite.texture.height) - p.z * TILE_PX }
        if (!drawn) g.lie ??= this.lieOf(g, reach, g.body.poses[g.body.poses.length - 1].rot)
        const lying = Math.min(1, Math.abs(rot) / (Math.PI / 2))
        const at = g.lie ? holdClear(g.lie, track.x, track.y, extentOf(reach, rot, g.flip), lying, p.z * TILE_PX) : track
        g.sprite.position.set(at.x, at.y)
        g.sprite.rotation = rot
        g.sprite.alpha = motion.alpha
        g.sprite.scale.set(g.flip ? -1 : 1, 1)
        g.sprite.zIndex = depthKey('npc', p.y)
        if (g.fx) this.slamGhost(g, g.body, t - g.start, rot, reach)
        if (g.lie && !g.lie.fits) this.clipToFloor(g, lying === 1 && p.z === 0)
        if (g.shadow) {
          // On the floor under the body, fading out once it has landed.
          const since = t - g.start - g.body.landed
          const fade = since <= 0 ? 1 : Math.max(0, 1 - since / TUMBLE.rollTicks)
          // It follows the body off a wall, and stays off a south wall itself.
          g.shadow.position.set(g.sprite.position.x, Math.min(charFootPx(p.y, TILE_PX) + (at.y - track.y), g.lie?.s ?? Infinity) - SHADOW.ry)
          g.shadow.scale.set(1 + 0.6 * Math.abs(Math.sin(rot)) - 0.25 * Math.min(1, p.z), 1)
          g.shadow.alpha = SHADOW.alpha * fade * motion.alpha
          g.shadow.visible = g.shadow.alpha > 0
          g.shadow.zIndex = g.sprite.zIndex - 0.01
        }
        continue
      }
      let rot = motion.rot
      if (!drawn) {
        g.lie ??= this.lieOf(g, reach, toppleSide(g.id) * MOTION.deathFall.rot)
        rot *= g.lie.fall
        const half = g.sprite.texture.height / 2
        const x = g.footX + Math.sin(rot) * half
        const y = g.footY - Math.cos(rot) * half
        // Clear of the walls two thirds of the way down: a topple fades as it
        // falls, so its last third is barely seen.
        const lying = Math.min(1, (1.5 * Math.abs(rot)) / MOTION.deathFall.rot)
        const at = holdClear(g.lie, x, y, extentOf(reach, rot, g.flip), lying, 0)
        g.sprite.position.set(g.footX + (at.x - x), g.footY + (at.y - y))
        if (!g.lie.fits) this.clipToFloor(g, lying === 1)
      }
      g.sprite.rotation = rot
      g.sprite.alpha = motion.alpha
      g.sprite.scale.set((g.flip ? -1 : 1) * motion.sx, motion.sy)
    }
  }
}
