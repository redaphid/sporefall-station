import type { Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { dealOpeningDraft, dealOpeningHand } from '../game/systems/draft'
import { startBosses } from '../game/systems/bosses'
import { startCalm } from '../game/systems/calm'
import { playerSpawnPoint } from '../game/spawnPlacement'
import { comeIn, setAside } from '../game/aside'
import { outSlots } from '../game/out'
import { startRun } from '../game/runStart'
import { tickWorld, type RunMode, type World } from '../game/world'
import type { InputCmd } from '../game/types'
import type { InputSource } from '../input/input'
import type { CoopSample } from '../input/gamepadCoop'
import { mergeCmd } from '../input/mergeCmd'
import { createSpentPresses, createStartIsFree } from '../input/spentPresses'
import { createHandRest } from './handRest'
import { createNewDealPress } from './newDeal'
import type { RenderView, Session } from './session'
import { worldView } from './worldView'

/** Local co-op provider: one sample() of every joined pad's player input. */
export interface CoopSource {
  sample(): CoopSample
}

// Slot 0 (the first pad) shares player 0 with the keyboard so the camera target
// stays under the primary human; extra pads become players 1, 2, 3. WHERE those
// extra pads land is `playerSpawnPoint` (game/spawnPlacement.ts) — the fixed
// `slot * 1.5` offset this used to apply landed 26.3% of local co-op players
// inside a solid tile, entombed for the rest of the run.

/**
 * Authoritative sim driver. Solo play is a HostSession with no remote peers;
 * M5 plugs remote InputCmds into `remoteInputs` and broadcasts snapshots.
 */
export class HostSession implements Session {
  world!: World
  self!: Entity
  private runEpoch = 0
  private inputs = new Map<number, InputCmd>()
  private readonly hands = createHandRest()
  private readonly newDeal = createNewDealPress()
  private readonly spend = createSpentPresses()
  private readonly startIsFree = createStartIsFree()
  /** M5: net layer deposits latest per-player commands here. */
  readonly remoteInputs = new Map<number, InputCmd>()

  private joined = new Set<number>()
  /** Seats of a saved run that nobody has taken again yet. */
  private absent = new Set<number>()
  private authored?: () => World
  private stopped = false
  /** Whose controller stopped the run, while it is stopped by one. */
  pausedBy?: number
  get isPaused(): boolean {
    return this.stopped
  }
  set isPaused(stopped: boolean) {
    this.stopped = stopped
    this.pausedBy = undefined
  }
  /** Debug harness hook: sees the composed slot→command map right before it is
   * fed to `tickWorld` — the ground-truth input for record/replay. */
  onTickInputs?: (inputs: Map<number, InputCmd>) => void

  constructor(
    private seed: number,
    private localInput: InputSource,
    private coop?: CoopSource,
    /** Difficulty rules for the run — `casual` keeps death forgiving (kid mode). */
    private mode: RunMode = 'normal',
    /** Open the run on a card pick (draft.ts `dealOpeningDraft`). Off for scripted,
     * scenario and loaded-world runs, which start from the state they name. */
    private opening = false,
  ) {
    this.buildRun()
  }

  /** Generate floor 1 from the seed and spawn the local player. Used at start
   * and by restart() — a fresh run from default state. */
  private buildRun(): void {
    this.runEpoch++
    const authored = this.authored?.()
    const { world, self } = authored
      ? { world: authored, self: authored.entities.find((e) => e.playerCtl)! }
      : startRun(this.seed, this.mode)
    this.world = world
    this.self = self
    if (this.opening && !authored) {
      dealOpeningDraft(this.world)
      startCalm(this.world)
      startBosses(this.world)
    }
  }

  /** Play an authored world (a test scenario) in place of the seeded run, now and
   * on every "Run it back". A new seed leaves it for an ordinary run. */
  playAuthored(build: () => World): void {
    this.authored = build
    this.restart()
  }

  /** Play again from a game-over: rebuild the run in place. (Solo has no
   * transport; everybody who holds a controller lands with the next tick.) A `seed`
   * argument starts a FRESH run from a new seed ("New Seed"); omitted replays the
   * current seed. */
  restart(seed?: number): void {
    if (seed !== undefined) {
      this.seed = seed >>> 0
      this.authored = undefined
    }
    this.joined.clear()
    this.absent.clear()
    this.buildRun()
    this.isPaused = false
  }

  /** Pick a saved run up again. Whoever is out of it has no body in the save, and
   * the first hand on a controller or the keys is always player one's. So those who are
   * left move up, in the order they sat in; else whoever opens it steers an empty seat.
   * Those who sit this floor out (game/out.ts) come after them.
   *
   * Everybody but player one is set aside (game/aside.ts) until a controller asks for
   * them: a body that nobody holds would only stand there and be eaten. */
  resume(saved: World): void {
    const bySeat = (a: Entity, b: Entity): number => a.playerCtl!.playerId - b.playerCtl!.playerId
    const crew = [...saved.entities.filter((e) => e.playerCtl).sort(bySeat), ...(saved.aside ?? []).sort(bySeat)]
    for (const [seat, e] of crew.entries()) e.playerCtl!.playerId = seat
    saved.satOut?.sort((a, b) => a.playerId - b.playerId).forEach((o, i) => (o.playerId = crew.length + i))
    this.world = saved
    this.seed = saved.seed // "Run it back" is this station again, not the one the new page would have had
    this.self = crew.length > 0 ? crew[0] : this.self
    this.joined.clear()
    this.absent = new Set([...crew.keys(), ...outSlots(saved)].filter((slot) => slot > 0))
    this.setAbsentAside()
  }

  /** Also after every tick, for the lift lets those out as well whom nobody holds. */
  private setAbsentAside(): void {
    if (this.absent.size === 0 || this.world.gameOver) return
    for (const e of this.world.entities) if (e.playerCtl && this.absent.has(e.playerCtl.playerId)) setAside(this.world, e, this.self)
  }

  /** The current run's seed — the app layer reads it to choose a DIFFERENT one
   * for "New Seed". */
  get currentSeed(): number {
    return this.seed
  }

  /** Whoever has sat down beside the first player in this run. One whose controller has
   * gone dark still sits there. */
  get beside(): readonly number[] {
    return [...this.joined]
  }

  private spawnJoined(slot: number): void {
    if (slot === 0) return // player 0 already exists (self)
    if (this.joined.has(slot)) return
    this.joined.add(slot)
    this.absent.delete(slot)
    if (comeIn(this.world, slot, this.world.entities.find((e) => e.playerCtl && !e.dead) ?? this.self)) return
    // A saved run comes back with everybody who was in it, or will be on the next floor.
    if (this.world.entities.some((e) => e.playerCtl?.playerId === slot) || outSlots(this.world).includes(slot)) return
    const at = playerSpawnPoint(this.world.level, slot)
    const joiner = spawnPlayer(this.world, slot, at.x, at.y)
    if (this.opening && !this.authored) dealOpeningHand(this.world, joiner)
  }

  tick(): void {
    this.inputs.clear()
    // Start is heard before anything is asked of the first player: what waits for a live
    // command (modSwapQueue.ts) must not go out on the one that Start throws away.
    const sample = this.coop?.sample()
    if (this.startIsFree(this.world.gameOver) && sample && sample.pauses.length > 0) {
      this.isPaused = !this.isPaused
      if (this.isPaused) this.pausedBy = sample.pauses[0]
    }
    this.inputs.set(0, this.localInput.sample())
    if (sample) {
      // A controller joins once and keeps its place, while runs end and others begin:
      // whoever plays and has had nobody in this one yet gets somebody. Not in one that is
      // over: nobody wakes up in it, and the last screen has said who was there. They are
      // in the next one.
      if (!this.world.gameOver) for (const slot of [...sample.joins, ...sample.inputs.keys()]) this.spawnJoined(slot)
      for (const [slot, cmd] of sample.inputs) {
        const existing = this.inputs.get(slot)
        this.inputs.set(slot, existing ? mergeCmd(existing, cmd) : cmd)
      }
    }
    // A menu, or the last screen: what closes either is not the first thing done after it.
    const menu = this.isPaused || this.world.gameOver
    for (const [slot, cmd] of this.inputs) this.inputs.set(slot, this.spend(slot, cmd, menu))
    if (this.isPaused) return
    for (const { playerCtl } of this.world.entities) {
      const cmd = playerCtl && this.inputs.get(playerCtl.playerId)
      if (cmd) this.inputs.set(playerCtl.playerId, this.newDeal(playerCtl.playerId, playerCtl.draft, cmd))
    }
    for (const [playerId, cmd] of this.remoteInputs) this.inputs.set(playerId, cmd)
    this.hands.calm(this.world, this.inputs)
    this.onTickInputs?.(this.inputs)
    tickWorld(this.world, this.inputs)
    // Whoever sat out the last floor is back in a new body with the old number.
    this.self = this.world.byId.get(this.self.id) ?? this.self
    this.setAbsentAside()
  }

  peekView(): RenderView {
    return this.renderView()
  }

  renderView(): RenderView {
    return { ...worldView(this.world), runEpoch: this.runEpoch, restless: this.hands.restless(), self: this.self }
  }
}
