import type { TickEvents } from './eventLog'
import type { CrewLineNews } from './crewWatch'
import type { LinkStatus } from './linkHealth'
import type { Entity } from '../game/entity'
import type { ModifierView } from '../game/floorModifiers'
import type { Level } from '../game/levelgen/level'
import type { SealKeys } from '../game/sealKeys'
import type { Annotation, SimEvent, Vec2 } from '../game/types'
import type { LightsOut } from '../game/systems/complexDirector'
import type { Went } from '../game/went'
import type { RunMode } from '../game/world'

/** What the render layer consumes each frame. */
export interface RenderView {
  entities: readonly Entity[]
  /** The events of the newest tick only (a client: of everything drained since
   * the last frame). A frame can run several ticks: see `eventLog`. */
  events: readonly SimEvent[]
  /** What was done to `self` while this page was out of sight (oldNoise.ts). For the log
   * alone: nobody makes a noise about it any more. */
  missed?: readonly SimEvent[]
  /** Every recent tick's events, oldest first (eventLog.ts). A consumer that
   * must not miss a one-tick event on a frame that ran several ticks, or while
   * hitstop froze it, reads every entry after the last tick it saw. main.ts
   * fills it; absent when a caller drives the renderer without one. */
  eventLog?: readonly TickEvents[]
  tick: number
  level: Level
  floor: number
  /** Is everyone here an enemy on sight (World.hostile)? Absent = yes: every
   * floor the station builds is, and a client's floor is always one of those. */
  hostile?: boolean
  missionText: string
  /** Sealed hatches whose card is no longer lying about to be found, by door id.
   * Absent when there are none, and on clients of an older host. */
  sealKeys?: SealKeys
  missionComplete: boolean
  /** The mission's target entity id (steal item / assassinate boss) so the UI
   * can hyperlink the objective to it. Absent for `reach` missions and on
   * clients running an older host. */
  missionTargetId?: number
  gameOver: boolean
  /** STATION ALERT — this floor's objective is done and the escape run is on.
   * Drives the persistent pulsing alert wash (render/juice.ts `alertWash`), as
   * opposed to the one-shot klaxon/banner that ride the `stationAlert` event.
   * Optional so a session that doesn't surface it simply reads calm. */
  alert?: boolean
  /** #86 LOCKDOWN — the alarm sealed the Launch Bay. `{}` while it waits on the
   * objective; `secondsLeft` once the post-objective seal is counting down.
   * Absent = no lockdown. */
  lockdown?: { secondsLeft?: number }
  /** The Spore Node this floor is about has this long before it blooms. Absent on
   * every other floor, and once it has bloomed or died. */
  bloom?: { secondsLeft: number }
  /** The station alarm, 0 to 3 (systems/alarm.ts). On a client it is whatever the
   * host sent, so read it through `alarmLevel` (ui/alarmModel.ts). */
  alarm?: number
  /** The wing that is dark, or undefined when none is. Absent on a client, which was told
   * when the lights went out (render/complexLook.ts). */
  blackout?: LightsOut
  /** The boss who has made an entrance on this floor and is still about. A page that
   * opens on a fight already under way was not there for it, and its bar has to come up
   * all the same. Absent on a client, which the host tells again (netHost.letIn). */
  bossMet?: number
  /** Difficulty rules in force (host truth; clients mirror it from the host). */
  mode?: RunMode
  /** Party-shared comebacks left this run (only meaningful in `normal`). */
  revivesLeft?: number
  /** The HOST's sim tick the view reflects. Equal to `tick` on a host; on a
   * client it is the newest snapshot's tick (the client's own `tick` is a local
   * frame counter). Compared against host-tick deadlines such as a weapon's
   * `rechargeUntil`. Optional: absent means `tick`. */
  simTick?: number
  /** Guests only: the newest snapshot as the host sent it, before this device
   * smooths and predicts over it. A model that has to estimate host state counts
   * from its `tick` and measures from its positions (render/reviveRing.ts).
   * `tick` is -1 until one lands. Absent on a host, whose view is the truth. */
  snapshot?: { readonly tick: number; at(id: number): { x: number; y: number } | undefined }
  /** Which run this view belongs to. Changes each time the session starts a
   * fresh run (restart / New map on a host, a non-rejoin GameStart on a
   * client) and at no other time: not on a floor change, a rejoin, or a late
   * snapshot. A new run recycles entity ids, so per-run UI state such as the
   * boss latch keys on this, never on a drop in the tick. */
  runEpoch: number
  /** The entity this device's player controls (camera target, HUD). */
  self?: Entity
  /** Guests only: `self` is down, and has this many ticks left of it. A host reads
   * that off the body. Absent while a friend is at it, or when nobody has said. */
  fallLeft?: number
  /** Why the world stands still, on a guest whose host has stopped sending it.
   * Absent while it moves. */
  waiting?: string
  /** Guests only: the host began this run with the last one still going. */
  startedOver?: boolean
  /** Dead for good, and looking over a friend's shoulder (app/seat.ts): the camera is
   * theirs, and nothing else is. `self` is still the one who fell. */
  watching?: Watched
  /** `self` is down or dead, and this friend, who plays on the same screen, is not: the
   * picture is theirs (app/sofa.ts). The camera goes with them, and no card covers
   * what they are in the middle of. */
  standIn?: Entity
  /** Whose hand of cards is up while their button takes nothing yet (app/handRest.ts),
   * by slot. On a friend's phone that is themselves, as counted there. Absent = nobody. */
  restless?: readonly number[]
  /** Guests only: cards are up, and the host is of a build that sells no others. */
  noNewDeal?: true
  /** Who else plays on this very screen, by slot. Absent when nobody does. */
  sofa?: readonly number[]
  /** Friends who said goodbye, by slot, for as long as their body stands about. Not
   * the ones who only went quiet: they may be back. Absent when there are none. */
  gone?: readonly number[]
  /** A friend's phone went quiet, came back or left, while it is news. */
  crewNews?: CrewLineNews
  /** Whoever died for good on this floor and comes back on the next, by slot (game/out.ts).
   * Empty when nobody did. Absent on clients of an older host, where the dead stay dead. */
  out?: readonly number[]
  /** Who fell in this run, by kind, once it is over (game/went.ts). Absent before that,
   * and where nobody counted from the first tick. */
  went?: Went
  /** This floor's modifier as the HUD and renderer show it. Absent = clean floor. */
  modifier?: ModifierView
  /** Inert on-screen annotations to draw over the scene (see game/types.ts).
   * Empty/omitted on sessions that don't surface them (clients mirror host state). */
  annotations?: readonly Annotation[]
}

/** The friend a dead player watches. For a moment after that friend has fallen too, or
 * between two floors, `pos` is the last place they were seen. */
export interface Watched {
  slot: number
  /** The friend after this one, by slot, if there is another. */
  other?: number
  /** They play on this very screen, with a controller that must press no button of ours. */
  beside?: boolean
  pos: Vec2
  prevPos: Vec2
}

/** Where this screen looks from. Not whose health, hands or controls it has: those
 * are `self`'s, dead or alive. */
export const eyesOf = (view: Pick<RenderView, 'self' | 'watching' | 'standIn'>): Pick<Entity, 'pos' | 'prevPos'> | undefined =>
  view.watching ?? view.standIn ?? view.self

/**
 * The solo/host/client seam. HostSession runs the authoritative sim
 * (solo = host with no remote peers); ClientSession (M5) syncs from the net.
 */
export interface Session {
  /** Advance one fixed sim step. */
  tick(): void
  /** The frame's view. On a client it TAKES the events queued for this frame, so
   * only the frame loop may call it. Everyone else reads `peekView`. */
  renderView(): RenderView
  /** The same view for anyone who is not the frame (aim, menus, inspection).
   * Takes nothing; on a client its `events` are always empty. */
  peekView(): RenderView
  /** Local co-op pause (host-only); other sessions leave it undefined. */
  isPaused?: boolean
  /**
   * Reset to a fresh run in place, WITHOUT touching the transport — the BLE
   * connection and joined peers survive, so co-op can play again after a
   * game-over with no reconnect or app restart. Authoritative sessions
   * (solo/host) implement it; a client leaves it undefined and waits for the
   * host's restart to arrive over the existing link.
   *
   * `seed` (optional) starts the fresh run from a NEW seed — the "New map"
   * action, which yields a different level rather than replaying the same one.
   * Omitted → the run rebuilds from the current seed (plain "play again").
   */
  restart?(seed?: number): void
  /** Leave the net session on purpose (Main menu). A host tells its peers it
   * left; a client hangs up. Solo has nothing to close and leaves it undefined. */
  close?(): Promise<void>
  /** Guests only: every frame, the friend a dead player is watching, by slot. The
   * host sends them what is round that friend. A host has the whole floor. */
  watch?(slot: number | undefined): void
  /** The screen is going dark, and the game with it. A client tells the host that
   * nobody is holding the controls; elsewhere the world stops too, and nobody is
   * left to tell. */
  letGo?(): void
  /** Net sessions: the health of the link, for the online HUD chip. */
  linkStatus?(): LinkStatus
}
