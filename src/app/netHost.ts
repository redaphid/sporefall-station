import { spawnPlayer } from '../game/player'
import { startCalm } from '../game/systems/calm'
import { dealOpeningDraft, dealOpeningHand } from '../game/systems/draft'
import { playerSpawnPoint } from '../game/spawnPlacement'
import { populateWorld } from '../game/populate'
import { setupFloor } from '../game/systems/missions'
import { lockdownView } from '../game/systems/alarm'
import { blackoutInForce } from '../game/systems/complexDirector'
import { revealInForce } from '../game/systems/mireclaw'
import { tethersInForce } from '../game/systems/tether'
import { createWorld, stationAlerted, takeAway, tickWorld, type RunMode, type World } from '../game/world'
import type { Entity } from '../game/entity'
import { floorCard, sealKeys } from '../game/sealKeys'
import { layDownCards, outSlots } from '../game/out'
import { farewell } from '../game/went'
import type { EntityId, InputCmd, Vec2 } from '../game/types'
import type { InputSource } from '../input/input'
import { SendQueue, type Join } from '../net/channel/sendQueue'
import { decodeJson, encodeJson } from '../net/framing/codec'
import { frameMessage, StreamReader } from '../net/framing/chunkedStream'
import { MAX_DATAGRAM } from '../net/transport/rtcTransport'
import {
  encodeSnapshot,
  cardsMark,
  readInput,
  joinEvents,
  toWireEntity,
  wireEvents,
  wireLine,
  type GameStartMsg,
  type GoMsg,
  type HelloMsg,
  type InventoryMsg,
  type LobbyPlayer,
  type PingMsg,
  type ByeMsg,
  type PongMsg,
  type StateMsg,
  type WatchMsg,
  type WireEntity,
} from '../net/protocol/messages'
import {
  isKnownMsgType,
  MAX_PLAYERS,
  MsgType,
  PROTOCOL_VERSION,
  SNAPSHOT_INTERVAL_TICKS,
  type LinkMedium,
  type LinkPath,
  type PeerId,
  type Transport,
} from '../net/types'
import { createKeptDesk, GONE } from '../net/protocol/kept'
import { createRosterDesk } from '../net/protocol/roster'
import { createBadges, type Badges } from './badges'
import { callName } from './callName'
import type { HostedRun, Seat } from './captainsLog'
import { createHandRest, handsUp } from './handRest'
import { createNewDealPress } from './newDeal'
import { CARDS_BEFORE, dealKnown } from './knownCards'
import { hostKnows } from './hostKnows'
import { bloomView, missionText } from './missionText'
import type { RenderView, Session } from './session'
import { createCrewWatch, crewNewsLine, QUIET_TICKS, type CrewLine } from './crewWatch'
import { foldInputRecord, newInputState, takeTickInput, type InputState } from './inputGate'
import { isStill, lineUp, ONLINE_WINDOW } from './lineUp'
import { linkHealth, type LinkStatus } from './linkHealth'
import { worldView } from './worldView'

const STATE_INTERVAL_TICKS = 15 // 2Hz

/** How the run stands is mostly as it stood half a second ago, and then it is told only
 * this many times slower: a word can be lost with a line, and a friend who hears nothing
 * for two seconds (`WAITING_AFTER_TICKS`) thinks the host has gone quiet. */
const STATE_REPEAT = 3

/**
 * Hard ceiling on entities in ONE snapshot. Bounds the packet: 10B header +
 * 10B/entity = 490B, which is 25 packets at the 20-byte BLE MTU floor and 3 at
 * 244B. The wire count is a u8, so this can never exceed 255.
 */
export const SNAPSHOT_ENTITY_CAP = 48

/** The same over the internet, which would carry any number. But a direct line has
 * one datagram for it (`MAX_DATAGRAM`), extras included, and a longer word waits its
 * turn behind the news. */
export const ONLINE_ENTITY_CAP = 96

/** How much of the world round their body a friend is sent: tiles to each side, tiles
 * up and down, and how many things at the most. A phone shows 12 by 6, or 23 by 11
 * once it is zoomed out, and a laptop 23 by 14. Whoever stands just below that still
 * has their head in it. */
const windowOver = (medium: LinkMedium): { x: number; y: number; cap: number; letter: number } =>
  medium === 'online'
    ? { ...ONLINE_WINDOW, cap: ONLINE_ENTITY_CAP, letter: MAX_DATAGRAM }
    : { x: 14, y: 14, cap: SNAPSHOT_ENTITY_CAP, letter: Infinity }

const MAX_SLOT = MAX_PLAYERS - 1

/** More things than this struck out in one picture, and the friend begins a new book. */
const GONE_MOST = 200

/** The tick on which this fall is over, up or out, if nobody comes. While somebody
 * does, the clock stands and there is no such tick (interaction.ts `bleedAndRevive`). */
const fallEnds = (ctl: Entity['playerCtl'], tick: number): number | undefined =>
  ctl?.downed && ctl.downed.reviveProgress === 0 ? tick + ctl.downed.bleedTicks : undefined

interface PeerState extends InputState {
  peer: PeerId
  slot: number
  name: string
  token: string
  queue: SendQueue
  reader: StreamReader
  /** Signature of the last inventory we shipped this peer — send only on change. */
  lastInvSig: string
  /** How the run stood when this peer was last told, and how often it has stood the same since. */
  lastState?: string
  sameState: number
  /** The hand of cards this peer was last shown: which one, and the card lit. */
  lastHand: string
  /** The tick this peer, on the floor, was last told their fall ends on. */
  lastFall?: number
  /** Bodies that struck or fired since the last snapshot to leave for this peer. */
  strikers: Set<Entity>
  /** The ids in the last snapshot written for this peer. */
  told: ReadonlySet<number>
  /** What this peer knows of who is who and who holds what. */
  roster: ReturnType<typeof createRosterDesk>
  /** And what of the furniture, if they keep a book of it (kept.ts). */
  kept?: ReturnType<typeof createKeptDesk>
  /** How many cards their phone knows. */
  deck: number
  entityId?: number
  /** Clock reading of this peer's newest byte. */
  lastHeardAt: number
  /** The round trip this client last reported in its Ping. */
  rttMs: number | null
  /** They said goodbye. */
  left?: boolean
  /** And that they had never heard us say come in. */
  neverIn?: boolean
  /** Dead for good, and this friend's slot is whose shoulder they look over. */
  watching?: number
  /** Where their eyes last were, and when. */
  eyes?: Vec2 & { floor: number; tick: number }
  /** The last snapshot had its strikers in it, and they need not be told again once
   * it has left. */
  blowsTold?: boolean
  /** Watchers only: snapshots given up in a row for the living. */
  stoodAside: number
}

/** A dropped mid-game player who may still rejoin. */
interface Ghost extends Seat {
  expiresAtTick: number
  /** The tick their phone last spoke. */
  heardAtTick: number
  /** Nobody has moved in this body yet: whom it was given to. The relay calls a phone
   * by the same name on its next line. */
  unmoved?: PeerId
}

/** How long a friend's place and body are kept: a call from home, or a change of trains. */
export const REJOIN_GRACE_TICKS = 5 * 60 * 30

/** In the crew, and nowhere to be seen: the run began while their phone was away. */
const NO_BODY = -1

/** The dead go on seeing the place where they fell this long, or the enemies would
 * be gone from it in the moment that it matters who they were. A guest asks for a
 * friend sooner than this (seat.ts), and one with nobody to ask for needs no more. */
const LAST_LOOK_TICKS = 5 * 30

/** With a living player's last snapshot still on its way out over the one radio they all
 * share, a watcher gets one in this many. Not none: their seat would be a photograph. */
const WATCHERS_SHARE = 5

/** A phone in play talks many times a second. One this quiet has been put down,
 * closed, or left in a tab behind the one asking. */
const PUT_DOWN_MS = 1_500

/** Told to the screen a player has left for another. */
export const ELSEWHERE = "You're playing on another screen"

/**
 * Authoritative host: runs the sim, accepts joins pre-start,
 * fans out per-peer snapshots, applies remote inputs.
 */
export class NetHostSession implements Session {
  world: World
  /** Client->host framing desyncs recovered in-band (see chunkedStream.ts). */
  streamDesyncs = 0
  self!: Entity
  readonly peersBySlot = new Map<number, PeerState>()
  private peers = new Map<PeerId, PeerState>()
  private ghosts = new Map<number, Ghost>()
  private readonly crewWatch = createCrewWatch()
  private inputs = new Map<number, InputCmd>()
  private readonly hands = createHandRest()
  private readonly newDeal = createNewDealPress()
  started = false
  private runEpoch = 0
  private badges = this.newBadges()
  /** Books of the furniture this host has begun (kept.ts): no two links get the same. */
  private booksBegun = 0
  /** Every body's `combat.cooldown` as of the last tick. By body, not by id:
   * the next run hands those out again. */
  private readonly cooldowns = new WeakMap<Entity, number>()
  /** Bodies that struck or fired since the last snapshots were made. */
  private readonly strikers = new Set<Entity>()
  onLobbyChange?: (players: LobbyPlayer[]) => void
  /** Our line to the relay is down: whoever is here plays on over direct links, but the
   * code lets nobody in until it is back. */
  roomShut = false
  onRoomShut?: (shut: boolean) => void
  /** Fires just before each tick with the slot → command map it will run,
   * remote players included, so a state-share ring can record it. */
  onTickInputs?: (inputs: Map<number, InputCmd>) => void
  /** Test/telemetry counter: how many per-client Inventory messages we've sent. */
  debugInventorySends = 0

  constructor(
    /** Mutable so "New map" (restart(seed)) can re-seed the run in place; the
     * next GameStart broadcasts the new seed to every still-connected peer. */
    public seed: number,
    private hostName: string,
    private localInput: InputSource,
    private transport: Transport,
    /** Difficulty rules for the run — `casual` keeps death forgiving (kid mode). */
    private mode: RunMode = 'normal',
    private now: () => number = () => performance.now(),
    /** Floor 1 of a run. An authored world (one not built from its seed) is
     * played as given; a seeded one is populated at Start. */
    private makeWorld: (seed: number, mode: RunMode) => World = (seed, mode) => createWorld(seed, 1, mode),
    /** Open the run on a card pick (draft.ts `dealOpeningDraft`). */
    private opening = false,
  ) {
    this.world = this.freshWorld()
    transport.on((ev) => {
      if (ev.type === 'peerConnected') this.onPeerConnected(ev.peer)
      else if (ev.type === 'peerDisconnected') this.onPeerLost(ev.peer)
      else if (ev.type === 'data') this.onData(ev.peer, ev.bytes, ev.datagram === true)
      else if (ev.type === 'pathChanged') this.onPathChanged(ev.peer, ev.path)
      else if (ev.type === 'room') this.onRoomShut?.((this.roomShut = !ev.open))
    })
  }

  async start(): Promise<void> {
    await this.transport.start()
  }

  /** Tell everybody that the host is going. Over Bluetooth nothing else does: a host
   * who takes its service down leaves the line itself standing, and the guests on it
   * wait for a game that nobody holds any more. */
  sayBye(): void {
    const bye = encodeJson(MsgType.Bye, {})
    for (const p of this.peers.values()) p.queue.lastWord(bye)
  }

  /** Leave on purpose (Main menu): tell every peer the host left, let that
   * reach the radio, then hang up. Peers end their run instead of waiting on a
   * reconnect that can never come. */
  async close(): Promise<void> {
    const peers = [...this.peers.values()]
    this.sayBye()
    await Promise.all(peers.map((p) => p.queue.flushed()))
    for (const p of peers) p.queue.stop()
    await this.transport.stop()
  }

  /** The host's link chip: its worst admitted player. Online clients ping once a
   * second and the host streams to them, so a quiet peer is a struggling one. */
  linkStatus(): LinkStatus {
    let silent = 0
    let who: number | undefined
    let struggling = 0
    let rtt: number | null = null
    let path: LinkPath | undefined
    for (const p of this.peers.values()) {
      // Nor is a friend in the lobby quiet: there is nothing to say there.
      if (p.slot < 0 || p.entityId === undefined) continue
      const since = this.now() - p.lastHeardAt
      if (linkHealth(since) !== 'good') struggling++
      if (since > silent) [silent, who] = [since, p.slot]
      if (p.rttMs !== null) rtt = Math.max(rtt ?? 0, p.rttMs)
      // Anyone on the relay makes the chip say Relay: they set the pace.
      const via = this.transport.pathOf?.(p.peer)
      if (via && path !== 'relay') path = via
    }
    return { health: this.started ? linkHealth(silent) : 'good', rttMs: rtt, path, session: 'live', who: struggling > 1 ? 'several' : who }
  }

  lobbyPlayers(): LobbyPlayer[] {
    const players: LobbyPlayer[] = [{ slot: 0, name: callName(this.hostName, 0) }]
    // Only admitted peers belong in the lobby; a peer that has connected but not
    // yet completed a valid Hello still carries slot -1 and must not be listed
    // (nor shipped in GameStart's player list).
    for (const p of this.peers.values()) {
      if (p.slot >= 0) players.push({ slot: p.slot, name: p.name })
    }
    players.sort((a, b) => a.slot - b.slot)
    return players
  }

  private tellLobby(): void {
    const players = this.lobbyPlayers()
    this.onLobbyChange?.(players)
    this.broadcastJson(MsgType.LobbyState, { players })
  }

  /** The host's own name, said while everybody waits. */
  sayName(name: string): void {
    const was = callName(this.hostName, 0)
    this.hostName = name
    if (callName(name, 0) !== was) this.tellLobby()
  }

  /**
   * The one place `GameStart` is built. Three sites send it — the lobby Start,
   * a ghost rejoin and a fresh late join — and they must agree, because `floor`
   * is read at SEND time. A late joiner's client builds its level from
   * `seed`+`floor` alone, so a stale or missing floor here is the joiner staring
   * at the wrong map.
   */
  private gameStartMsg(): GameStartMsg {
    return {
      seed: this.seed,
      epoch: this.runEpoch & 0xff,
      players: this.lobbyPlayers(),
      mode: this.world.mode,
      floor: this.world.floor,
    }
  }

  /** One peer into the run already going: the floor, its body, and what was said
   * before it came and still holds. Events are told once, as they happen; a
   * guest that missed `bossReveal` would fight the Alpha with no health bar. */
  private letIn(p: PeerState, entityId: number): void {
    const go: GoMsg = { startTick: this.world.tick, entityIds: { [p.slot]: this.badges.of(entityId) } }
    p.queue.queueReliable(encodeJson(MsgType.GameStart, this.gameStartMsg()))
    p.queue.queueReliable(encodeJson(MsgType.Go, go))
    this.tellState(p)
    const events = [revealInForce(this.world), blackoutInForce(this.world), ...tethersInForce(this.world)].filter((ev) => ev !== undefined)
    if (events.length > 0) p.queue.queueReliable(encodeJson(MsgType.Events, { tick: this.world.tick, events: this.badges.news(events) }))
  }

  /** A body for somebody who comes when the run is already going. The same
   * collision-checked placement as the lobby start (beginGame), and the same
   * function of (level, slot): they land where that slot would have landed had
   * they been there from the beginning. */
  private land(slot: number): number {
    const at = playerSpawnPoint(this.world.level, slot)
    const avatar = spawnPlayer(this.world, slot, at.x, at.y)
    if (this.opening) dealOpeningHand(this.world, avatar)
    return avatar.id
  }

  /** What friends call the bodies here. For one run: the next begins to count anew. */
  private newBadges(): Badges {
    const seats = (): Iterable<EntityId> => [this.self.id, ...[...this.peers.values(), ...this.ghosts.values()].map((p) => p.entityId)].filter((id) => id !== undefined)
    return createBadges((id) => this.world.byId.has(id), seats)
  }

  private freshWorld(): World {
    return this.makeWorld(this.seed, this.mode)
  }

  /** Host presses Start: build the world, spawn everyone, tell clients. */
  beginGame(): void {
    if (this.started) return
    this.started = true
    if (this.world.levelChecksumFromSeed !== undefined) {
      populateWorld(this.world)
      setupFloor(this.world)
    }
    const hostAt = playerSpawnPoint(this.world.level, 0)
    this.self = spawnPlayer(this.world, 0, hostAt.x, hostAt.y)
    const entityIds: Record<number, number> = { 0: this.badges.of(this.self.id) }
    for (const p of this.peers.values()) {
      // A peer whose link is up but whose Hello has not landed yet still carries
      // slot -1. Spawning it would put a PHANTOM avatar (playerId -1) in the
      // world: absent from the lobby, driven by nobody, shipped in every
      // snapshot — and, because nothing can ever down it, it permanently blocks
      // missionSystem's run-over check, so a co-op wipe never ends the run. It
      // also strands a zombie body once the real Hello finally arrives and takes
      // a proper slot. Admitted peers only; the late-join path spawns the rest.
      if (p.slot < 0) continue
      // A COLLISION-CHECKED spot, not a blind offset: the old `spawn.x + slot * 0.6`
      // put 18.6% of slots inside a solid tile, and a body that starts in a wall can
      // never step out of it (see game/spawnPlacement.ts). `playerSpawnPoint` is a
      // pure function of (level, slot), so the late-join branch below re-derives the
      // SAME point for the same slot and no client can disagree about it.
      const at = playerSpawnPoint(this.world.level, p.slot)
      const e = spawnPlayer(this.world, p.slot, at.x, at.y)
      p.entityId = e.id
      entityIds[p.slot] = this.badges.of(e.id)
    }
    if (this.opening) {
      dealOpeningDraft(this.world)
      startCalm(this.world)
    }
    const start: GameStartMsg = this.gameStartMsg()
    const go: GoMsg = { startTick: this.world.tick, entityIds }
    this.broadcastJson(MsgType.GameStart, start)
    this.broadcastJson(MsgType.Go, go)
    for (const p of this.peers.values()) if (p.slot >= 0) this.tellState(p)
  }

  /** The run as it stands, for the captain's log. Nothing in the lobby, and nothing
   * once it is over. */
  onPaper(): HostedRun | undefined {
    if (!this.started || this.world.gameOver) return undefined
    const crew: Seat[] = [...this.ghosts.values()].map(({ slot, name, token, entityId, left }) => ({ slot, name, token, entityId, left }))
    for (const { slot, name, token, entityId, left } of this.peers.values()) {
      if (slot >= 0 && entityId !== undefined) crew.push({ slot, name, token, entityId, left })
    }
    const { world, seed, runEpoch: epoch, self } = this
    return { world, seed, epoch, crew, ...(world.byId.has(self.id) ? {} : { fallen: self }) }
  }

  /** Go on with a run from the log, in place of Start. The crew's seats are empty and
   * theirs, with all the time from now that anybody gets who drops out. */
  takeUp({ world, seed, epoch, crew, fallen }: HostedRun): void {
    this.started = true
    this.world = world
    this.seed = seed
    this.runEpoch = epoch
    this.self = world.entities.find((e) => e.playerCtl?.playerId === 0) ?? fallen!
    for (const seat of crew) this.keepSeat(seat, world.tick)
  }

  /**
   * Play again after a game-over WITHOUT dropping the transport. Rebuild the
   * world from the seed and re-run beginGame, so every still-connected peer just
   * receives a fresh GameStart/Go over the existing BLE link and resumes — no
   * reconnect, no re-pairing, no app restart. Game state and connection state are
   * kept separate: this resets the former and leaves the latter untouched.
   */
  restart(seed?: number): void {
    if (seed !== undefined) this.seed = seed >>> 0
    this.runEpoch++
    const { tick } = this.world
    this.world = this.freshWorld()
    this.badges = this.newBadges()
    this.keepSeats(this.world.tick - tick)
    this.crewWatch.reset()
    // Force a fresh inventory push after respawn: the new loadout must reach every
    // client even if it happens to hash-match the pre-restart one.
    for (const p of this.peers.values()) p.lastInvSig = ''
    this.started = false
    this.beginGame()
  }

  /** A new run waits for whoever was off the line when it began, for what is left
   * of their time: a phone can blink just as somebody presses "Run it back". Their
   * body went with the old run, and nobody stands about for them in this one.
   * Whoever said goodbye did it to that run, and comes to this one as anyone would. */
  private keepSeats(ticks: number): void {
    for (const ghost of this.ghosts.values()) {
      if (ghost.left) this.ghosts.delete(ghost.slot)
      ghost.entityId = NO_BODY
      ghost.expiresAtTick += ticks
      ghost.heardAtTick += ticks
    }
  }

  tick(): void {
    if (!this.started) return
    for (const p of this.peers.values()) dealKnown(this.world.seed, this.world.byId.get(p.entityId ?? NO_BODY)?.playerCtl?.draft, p.deck)
    this.inputs.clear()
    this.inputs.set(0, this.newDeal(0, this.self?.playerCtl?.draft, this.localInput.sample()))
    for (const p of this.peers.values()) {
      const hand = this.world.byId.get(p.entityId ?? NO_BODY)?.playerCtl?.draft
      this.inputs.set(p.slot, takeTickInput(p, hand && cardsMark(hand)))
    }
    this.hands.calm(this.world, this.inputs)
    this.onTickInputs?.(this.inputs)
    tickWorld(this.world, this.inputs)
    // Whoever sat out the last floor is back in a new body with the old number.
    this.self = this.world.byId.get(this.self.id) ?? this.self
    for (const ghost of this.ghosts.values()) this.layStill(ghost)
    this.expireGhosts()
    this.crewWatch.look(this.world.tick, this.crewLines(), this.world.floor > 1)

    if (this.world.events.length > 0) {
      this.broadcastJson(MsgType.Events, { tick: this.world.tick, events: this.badges.news(wireEvents(this.world.events, hostKnows(this.world))) }, joinEvents)
    }
    this.watchBlows()
    if (this.world.tick % SNAPSHOT_INTERVAL_TICKS === 0) this.sendSnapshots()
    if (this.world.tick % STATE_INTERVAL_TICKS === 0) this.tellStates()
    this.tellAtOnce()
    this.sendInventories()
  }

  /**
   * Ship each client its OWN player's full inventory over the RELIABLE channel,
   * but ONLY when it changed since we last sent it. Teammates stay summarized in
   * `StateMsg.huds`; this is exclusively the local player's authoritative slots,
   * so a joiner can switch weapons, use items, see mods and read ammo counts.
   * Change-gating (a cheap signature compare) keeps this off the every-tick path
   * and off the snapshot path — a firefight sends one small reliable packet per
   * ammo/slot/mod change, not one per tick.
   */
  private sendInventories(): void {
    for (const p of this.peers.values()) {
      if (p.slot < 0 || p.entityId === undefined) continue
      const avatar = this.world.byId.get(p.entityId)
      const ld = avatar?.loadout
      if (!avatar?.playerCtl || !ld) continue
      const msg: InventoryMsg = {
        slot: p.slot,
        inventory: ld.inventory,
        activeSlot: ld.activeSlot,
        weapon: avatar.combat?.weapon ?? 'fists',
      }
      const sig = JSON.stringify([msg.inventory, msg.activeSlot, msg.weapon])
      if (sig === p.lastInvSig) continue
      p.lastInvSig = sig
      p.queue.queueReliable(encodeJson(MsgType.Inventory, msg))
      this.debugInventorySends++
    }
  }

  /** Every friend in the run, on the line or waited for. One who loaded the page
   * again after the end waits in the lobby, and has not left. */
  private crewLines(): CrewLine[] {
    const lines: CrewLine[] = [...this.ghosts.values()].map((g) => ({ slot: g.slot, quiet: this.world.tick - g.heardAtTick, left: g.left }))
    for (const p of this.peers.values()) {
      if (p.slot < 0) continue
      const waiting = p.entityId === undefined
      lines.push({ slot: p.slot, quiet: waiting ? 0 : p.quietTicks, left: p.left, waiting })
    }
    return lines
  }

  /** The friends who said goodbye, for a view or a message: no field if none. A page
   * that is only being loaded again says it too, and is back before this counts. */
  private gone(): { gone?: number[] } {
    const gone = this.crewLines().filter((l) => l.left && l.quiet >= QUIET_TICKS).map((l) => l.slot)
    return gone.length ? { gone } : {}
  }

  /** Note who struck or fired this tick. The sign is the one the host's own
   * renderer goes by (render/animTracker.ts): a cooldown that ROSE. */
  private watchBlows(): void {
    for (const e of this.world.entities) {
      if (!e.combat) continue
      if (e.combat.cooldown > (this.cooldowns.get(e) ?? Infinity)) this.strikers.add(e)
      this.cooldowns.set(e, e.combat.cooldown)
    }
  }

  /**
   * Per-peer interest set, in two passes.
   *
   * PASS 1 — every live player, unconditionally. The cap is a BANDWIDTH guard,
   * never a visibility rule. `netClient.applySnapshot` prunes any entity a
   * snapshot omits, so an avatar squeezed out by the cap is *deleted* on that
   * client: the player's own sprite and their whole team blink out, prediction
   * stops being reconciled, and they rubber-band when it returns. The old
   * single-pass loop capped in `world.entities` order, and `beginGame` runs
   * `populateWorld` BEFORE `spawnPlayer`, so avatars live at the very END of
   * that array — on a real floor (50–94 props inside one 14-tile window on
   * every seed sampled) the cap was reached before the loop ever saw a player,
   * and snapshots carried ZERO of the 8.
   *
   * The mission's target goes with them: a guest's objective arrow points at the
   * body it has, and at nothing when it has none. Only the arrow gives away where
   * it is, as on the host.
   *
   * PASS 2 — spend what is left of the budget on the CLOSEST entities in the
   * window (`lineUp`).
   *
   * Array order is spawn order, so it favoured whatever the level generator made
   * first: a mutant standing on your toes could be dropped in favour of a table
   * thirteen tiles away. Nearest-first with an id tiebreak is deterministic and
   * stable tick to tick, which also stops the selection churning (sprites
   * popping in and out) while the party stands still.
   */
  private sendSnapshots(): void {
    const lines = new Map<Entity, string>()
    const lineOf = (e: Entity): string => {
      const line = lines.get(e) ?? wireLine(this.toldAs(e))
      lines.set(e, line)
      return line
    }
    const inRun = [...this.peers.values()].filter((p) => p.entityId !== undefined)
    const living = inRun.filter((p) => this.world.byId.has(p.entityId!))
    // Online a full line is one friend's own, or it goes round by turns (`Pace`): a watcher
    // who waited there gave the living next to nothing, and lost half of what they saw.
    const short = this.transport.medium === 'bluetooth' && living.some((p) => p.queue.snapshotUnderway)
    // The living first: there may be one radio for all of them.
    for (const p of [...living, ...inRun.filter((q) => !living.includes(q))]) {
      const eyes = this.eyesOf(p)
      if (p.blowsTold && !p.queue.snapshotWaiting) {
        p.strikers.clear()
        p.blowsTold = false
      }
      for (const e of this.strikers) p.strikers.add(e)
      if (short && !living.includes(p) && p.stoodAside < WATCHERS_SHARE - 1) {
        p.stoodAside++
        continue
      }
      p.stoodAside = 0
      const { bytes, bodies } = this.picture(p, eyes, lineOf)
      p.told = new Set(bodies.map((e) => e.id))
      const news = p.roster.news(this.runEpoch, this.world.floor, bodies, this.badges.of)
      if (news) p.queue.queueReliable(encodeJson(MsgType.Roster, news))
      // A snapshot that never left takes its news with it, unless the one that
      // replaces it says it again.
      p.blowsTold = true
      p.queue.queueSnapshot(bytes)
    }
    this.strikers.clear()
  }

  /** A body as every friend is told of it. */
  private toldAs(e: Entity): WireEntity {
    const line = toWireEntity(e, this.world.tick, this.world.byId)
    line.id = this.badges.of(e.id)
    return line
  }

  /** The next snapshot for this friend, and the bodies in it. `lineOf`: as the wire has them. */
  private picture(p: PeerState, eyes: Vec2 | undefined, lineOf: (e: Entity) => string): { bytes: Uint8Array; bodies: Entity[] } {
    const { x, y, cap, letter } = windowOver(this.transport.medium)
    const kept = p.kept?.closed ? undefined : p.kept
    kept?.open(this.runEpoch, this.world.floor)
    /** It goes in their book. What lashes out is told as it happens. */
    const booked = (e: Entity): boolean => kept !== undefined && isStill(e) && !p.strikers.has(e)
    const crew: Entity[] = []
    const about: Entity[] = []
    // The book goes by badges, as all that is on the line. Only `p.told` never leaves us.
    const { of } = this.badges
    /** They may have it otherwise than it is: it is told, or it is struck out. */
    const amiss = new Set<number>(kept?.ids())
    for (const e of this.world.entities) {
      if (e.dead) continue
      if (e.playerCtl !== undefined || e.id === this.world.mission.targetEntityId) {
        if (crew.length < cap) crew.push(e)
        continue
      }
      const word = booked(e) ? kept!.asks(of(e.id), lineOf(e)) : 'may'
      if (word !== 'must') amiss.delete(of(e.id))
      if (word !== 'known') about.push(e)
    }
    for (const id of amiss) if (kept!.asks(id, GONE) === 'known') amiss.delete(id)
    const near = eyes ? lineUp(about, eyes, { x, y }, p.told, cap - crew.length) : []
    for (;;) {
      const moving = [...crew, ...near.filter((e) => !booked(e))]
      const still = near.filter(booked)
      const bodies = [...moving, ...still]
      const told = new Set(still.map((e) => of(e.id)))
      const gone = [...amiss].filter((id) => !told.has(id))
      if (gone.length > GONE_MOST) {
        // The whole hall has come down. It is quicker to begin a new book.
        kept!.anew()
        return this.picture(p, eyes, lineOf)
      }
      const bytes = encodeSnapshot({
        tick: this.world.tick,
        epoch: this.runEpoch,
        floor: this.world.floor,
        alarm: this.world.alarm,
        lastInputSeq: p.lastInputSeq,
        entities: bodies.map((e) => ({ ...this.toldAs(e), ...(p.strikers.has(e) ? { struck: true as const } : {}) })),
        ...(kept && { kept: { book: kept.book, from: moving.length, gone } }),
      })
      if (bytes.length <= letter || near.length === 0) {
        kept?.wrote(this.world.tick, new Map([...gone.map((id) => [id, GONE] as const), ...still.map((e) => [of(e.id), lineOf(e)] as const)]))
        return { bytes, bodies }
      }
      // Everybody burning, aiming and shooting at once: the farthest stay out of it.
      near.length = Math.max(0, near.length - Math.ceil((bytes.length - letter) / (bytes.length / bodies.length)))
    }
  }

  /** Where to send this peer the world from. The living look out of their own body
   * and nowhere else: no asking round a corner. The dead have none, so it is the
   * friend they watch, and for a while the last place they looked at: where they
   * fell, or where that friend did. */
  private eyesOf(p: PeerState): Vec2 | undefined {
    const { byId, entities, floor, tick } = this.world
    const own = byId.get(p.entityId!)
    if (own) p.watching = undefined
    const at = own ?? entities.find((e) => e.playerCtl && !e.dead && e.playerCtl.playerId === p.watching)
    if (at) p.eyes = { x: at.pos.x, y: at.pos.y, floor, tick }
    return p.eyes?.floor === floor && tick - p.eyes.tick < LAST_LOOK_TICKS ? p.eyes : undefined
  }

  /** A player choosing a card by stick watches the highlight, and half a second
   * is too long to wonder whether the push took. Nor should anybody who has just
   * fallen, or been let go of, look for their seconds. Tell that peer at once. That
   * help has come they can see: it stands over them. And whoever has just died for good is
   * told at once that it is for this floor. */
  private tellAtOnce(): void {
    for (const p of this.peers.values()) {
      const ctl = p.entityId === undefined ? undefined : this.world.byId.get(p.entityId)?.playerCtl
      const hand = ctl?.draft
      const sitsOut = !ctl && this.world.satOut?.some((o) => o.id === p.entityId)
      const now = hand ? `${hand.until}:${hand.deals ?? 0}:${hand.cursor}` : sitsOut ? 'out' : ''
      const ends = fallEnds(ctl, this.world.tick)
      if (now === p.lastHand && (ends === undefined || ends === p.lastFall)) continue
      p.lastHand = now
      p.lastFall = ends
      this.tellState(p)
    }
  }

  private tellStates(): void {
    const state = this.stateMsg()
    const said = JSON.stringify(state)
    for (const p of this.peers.values()) {
      if (p.slot < 0 || (said === p.lastState && ++p.sameState < STATE_REPEAT)) continue
      this.tellState(p, state)
    }
  }

  /** How the run stands, to one of them. */
  private tellState(p: PeerState, state = this.stateMsg()): void {
    p.lastState = JSON.stringify(state)
    p.sameState = 0
    p.queue.queueReliable(encodeJson(MsgType.State, state))
  }

  private stateMsg(): StateMsg {
    const huds: StateMsg['huds'] = {}
    for (const e of this.world.entities) {
      if (!e.playerCtl) continue
      const ends = fallEnds(e.playerCtl, this.world.tick)
      huds[e.playerCtl.playerId] = {
        cash: e.playerCtl.cash,
        weapon: e.combat?.weapon ?? 'fists',
        abilityCd: e.playerCtl.abilityCooldown,
        bandages: (e.loadout?.inventory ?? []).filter((s) => s.itemId !== 'canister').reduce((n, s) => n + s.qty, 0),
        canister: (e.loadout?.inventory ?? []).some((s) => s.itemId === 'canister'),
        ...(e.playerCtl.draft ? { draft: { deals: 0, ...e.playerCtl.draft } } : {}),
        ...(ends === undefined ? {} : { fallEnds: ends }),
      }
    }
    const goal = this.world.mission.targetEntityId
    return {
      floor: this.world.floor,
      missionText: missionText(this.world.mission),
      sealKeys: sealKeys(this.world.entities, this.badges.of),
      keycard: floorCard(this.world.entities),
      missionComplete: this.world.mission.complete,
      missionTargetId: goal === undefined ? undefined : this.badges.of(goal),
      gameOver: this.world.gameOver,
      alarm: this.world.alarm,
      alert: stationAlerted(this.world),
      lockdown: lockdownView(this.world),
      bloom: bloomView(this.world.mission, this.world.tick),
      mode: this.world.mode,
      revivesLeft: this.world.revivesLeft,
      ...(this.world.modifier ? { modifier: { ...this.world.modifier } } : {}),
      ...this.sitOut(),
      ...farewell(this.world),
      ...(this.crewWatch.news ? { crew: this.crewWatch.news } : {}),
      ...this.gone(),
      huds,
    }
  }

  /** Who is out for this floor, for a message: worth a word as soon as somebody lies on
   * the floor, for that is what may become of them. */
  private sitOut(): { out?: number[] } {
    const out = outSlots(this.world)
    return out.length || this.world.entities.some((e) => e.playerCtl?.downed) ? { out } : {}
  }

  peekView(): RenderView {
    return this.renderView()
  }

  renderView(): RenderView {
    return {
      ...worldView(this.world),
      runEpoch: this.runEpoch,
      crewNews: crewNewsLine(this.crewWatch.news, 0),
      ...this.gone(),
      restless: this.hands.restless(handsUp(this.world)),
      self: this.self,
    }
  }

  private onPeerConnected(peer: PeerId): void {
    // Slot assigned on HELLO; until then just track the queue/reader.
    const state: PeerState = {
      ...newInputState(),
      peer,
      slot: -1,
      name: '',
      token: '',
      queue: new SendQueue(this.transport, peer, () => this.onPeerLost(peer)),
      reader: new StreamReader({
        isValidStart: isKnownMsgType,
        onDesync: () => this.streamDesyncs++,
      }),
      lastInvSig: '',
      sameState: 0,
      stoodAside: 0,
      lastHand: '',
      strikers: new Set(),
      told: new Set(),
      deck: CARDS_BEFORE,
      roster: createRosterDesk(),
      lastHeardAt: this.now(),
      rttMs: null,
    }
    this.peers.set(peer, state)
  }

  private onPeerLost(peer: PeerId): void {
    const p = this.peers.get(peer)
    if (!p) return
    p.queue.stop()
    this.park(p)
    this.tellLobby()
  }

  /** This line is done. Mid-run its player keeps the seat and the body a while. */
  private park(p: PeerState): void {
    this.peers.delete(p.peer)
    if (p.slot >= 0) this.peersBySlot.delete(p.slot)
    // Mid-game drop: park the avatar (stunned, and left alone: see layStill) and
    // remember the slot so the same player can rejoin within the grace window.
    if (this.started && p.slot >= 0 && p.entityId !== undefined) {
      const { slot, name, token, entityId, left } = p
      // They had gone before we read that they had come: nobody lives in this one.
      if (p.neverIn) {
        takeAway(this.world, entityId)
        return
      }
      // Dead, and they said goodbye to that. If they knock again it is as somebody new.
      if (left && !this.world.byId.has(entityId)) takeAway(this.world, entityId)
      this.keepSeat({ slot, name, token, entityId, left }, this.world.tick - p.quietTicks, p.hasInput || this.transport.medium !== 'online' ? undefined : p.peer)
    }
  }

  private keepSeat(seat: Seat, heardAtTick: number, unmoved?: PeerId): void {
    const ghost = { ...seat, heardAtTick, expiresAtTick: this.world.tick + REJOIN_GRACE_TICKS, unmoved }
    this.ghosts.set(seat.slot, ghost)
    this.layStill(ghost)
  }

  /** Nobody is in this body for as long as its place is kept, and nothing hunts it. */
  private layStill({ entityId, expiresAtTick }: Ghost): void {
    const avatar = this.world.byId.get(entityId)
    if (avatar?.status) avatar.status.stun = expiresAtTick - this.world.tick
    if (avatar?.playerCtl) avatar.playerCtl.asleep ??= this.world.tick
  }

  /** Bleed out ghosts whose grace window expired. */
  private expireGhosts(): void {
    for (const [slot, ghost] of this.ghosts) {
      if (this.world.tick < ghost.expiresAtTick) continue
      this.ghosts.delete(slot)
      // The crew cannot wait for them any more, and the door still wants its card.
      const body = this.world.byId.get(ghost.entityId)
      if (body && !body.dead) layDownCards(this.world, body)
      takeAway(this.world, ghost.entityId)
    }
  }

  /** Give `p` the body its ticket names, or say why not. */
  private comeBack(p: PeerState, { slot, token, orNew }: NonNullable<HelloMsg['rejoin']>): string | undefined {
    // The line they left by can look open for a while after the phone has gone.
    // While it still talks, whoever is on it keeps the place.
    const before = this.peersBySlot.get(slot)
    if (before && before.token === token) {
      if (this.now() - before.lastHeardAt < PUT_DOWN_MS) return ELSEWHERE
      this.refuse(before, ELSEWHERE)
      this.park(before)
    }
    const ghost = this.ghosts.get(slot)
    if (!ghost || ghost.token !== token) return 'Away too long. Join again to start fresh'
    this.ghosts.delete(slot)
    // They may have no body to come back to: they were dead for good before the
    // line dropped, or were down and nobody came.
    // The seat is theirs all the same. Their phone finds itself missing from the
    // next snapshot, says so, and lets them watch the others. An app that was
    // closed in between has nothing to say it with, and starts as somebody new.
    const parked = this.world.byId.get(ghost.entityId)
    const newRun = ghost.entityId === NO_BODY
    if (orNew && !newRun && (!parked || parked.dead)) {
      takeAway(this.world, ghost.entityId) // they begin anew, and two of them would step out on the next floor
      return 'You died while away. Join again to start fresh'
    }
    p.slot = slot
    p.name = ghost.name
    p.token = token
    // The run they come to may be over as well by now. Then they see how it ended.
    p.entityId = newRun && !this.world.gameOver ? this.land(slot) : ghost.entityId
    this.peersBySlot.set(slot, p)
    if (parked?.status) parked.status.stun = 0
    p.queue.queueReliable(encodeJson(MsgType.Welcome, { slot, token }))
    this.letIn(p, p.entityId)
    this.tellLobby()
    return undefined
  }

  private onData(peer: PeerId, bytes: Uint8Array, datagram: boolean): void {
    const p = this.peers.get(peer)
    if (!p) return
    p.lastHeardAt = this.now()
    if (datagram) this.onMessage(peer, p, bytes)
    else p.reader.push(bytes, (msg) => this.onMessage(peer, p, msg))
  }

  /** The peer's direct link died, and reliable messages in flight on it are
   * gone: a "play again" GameStart/Go among them would leave the guest refusing
   * every snapshot of the new run. Say the admission again (it is idempotent,
   * and resends the inventory too); State repeats on its own. */
  private onPathChanged(peer: PeerId, path: LinkPath): void {
    const p = this.peers.get(peer)
    if (p && p.slot >= 0 && path === 'relay') this.reanswerAdmission(p)
  }

  private onMessage(_peer: PeerId, p: PeerState, msg: Uint8Array): void {
    try {
      this.handleMessage(p, msg)
    } catch {
      // A malformed or hostile packet (bad JSON, truncated binary, garbage type)
      // must never take the host down: drop it and keep serving other peers.
    }
  }

  /** Tell a peer no, then hang up on it where the transport can, so a refused
   * player does not keep holding a seat on the relay. */
  private refuse(p: PeerState, reason: string): void {
    const no = encodeJson(MsgType.Reject, { reason })
    p.queue.queueReliable(no)
    const transport = this.transport
    if (transport.drop) void p.queue.flushed().then(() => transport.drop?.(p.peer, frameMessage(no, transport.maxPacket)[0]))
  }

  private handleMessage(p: PeerState, msg: Uint8Array): void {
    const type = msg[0]
    if (type === MsgType.Ping) {
      const ping = decodeJson<PingMsg>(msg)
      if (typeof ping.rtt === 'number' && Number.isFinite(ping.rtt)) p.rttMs = ping.rtt
      const pong: PongMsg = { t: ping.t }
      p.queue.queueProbe(encodeJson(MsgType.Pong, pong))
      return
    }
    if (type === MsgType.Bye) {
      p.left = true
      p.neverIn = decodeJson<ByeMsg | null>(msg)?.neverIn === true
      return
    }
    if (type === MsgType.Watch) {
      p.watching = decodeJson<WatchMsg>(msg).slot // nobody's slot shows them nobody (eyesOf)
      return
    }
    if (type === MsgType.Input) {
      const { records, heard } = readInput(msg)
      for (const rec of records) foldInputRecord(p, rec)
      if (heard) p.kept?.heard(heard)
      return
    }
    if (type === MsgType.Hello) {
      const hello = decodeJson<HelloMsg>(msg)
      if (hello.v !== PROTOCOL_VERSION) {
        this.refuse(p, 'version mismatch — update the game')
        return
      }
      p.deck = hello.deck ?? CARDS_BEFORE
      if (hello.keeps) p.kept ??= createKeptDesk(this.booksBegun++)

      // Duplicate Hello from a peer we've already admitted. Never RE-PROCESS it:
      // that would reassign the slot, leak a stale peersBySlot entry, and —
      // mid-game — spawn a second avatar for the same connection.
      //
      // This deliberately covers a Hello that carries a `rejoin` block too. A
      // GENUINE rejoin always arrives on a NEW link, and a new link means a new
      // PeerState at slot -1 (onPeerLost deletes the old one), so an admitted
      // peer asking to rejoin is never the legitimate case. Letting it through —
      // as `!hello.rejoin` used to — meant any rejoin field walked past this
      // guard: pre-start it re-slotted a peer and orphaned its old peersBySlot
      // entry (a seat that can never be issued again), and mid-game a live
      // player holding a leaked token could seize someone else's ghost, ending
      // up in two slots at once with its own avatar abandoned in the world.
      //
      // It used to be dropped on the floor, though, and THAT was the other half
      // of the silent-join-hang: nothing on this link is acknowledged, so a
      // client whose Welcome/GameStart/Go went missing asks again — and got
      // nothing back, forever. Re-answer instead, idempotently.
      if (p.slot >= 0) {
        // What it may change is their name, for as long as they have no body: in the
        // lobby, and in there again after a lost run.
        const name = callName(hello.name, p.slot)
        if (p.entityId === undefined && name !== p.name) {
          p.name = name
          this.tellLobby()
        }
        this.reanswerAdmission(p)
        return
      }

      // The same phone knocks once more, and in the body we gave it nobody has moved: it
      // never heard that it was let in. Our own was asleep, and reads both knocks now.
      // A ticket that has to be right is still looked at for itself.
      const theirs = [...this.ghosts.values()].find((g) => g.unmoved === p.peer)
      const asAnyone = !hello.rejoin || !!hello.rejoin.orNew
      const claim = theirs && asAnyone ? { slot: theirs.slot, token: theirs.token, orNew: true } : hello.rejoin

      // Mid-game rejoin: reclaim the ghost slot if the token matches.
      if (this.started && claim) {
        const refusal = this.comeBack(p, claim)
        if (!refusal) return
        if (!claim.orNew) {
          this.refuse(p, refusal)
          return
        }
      }

      // Fresh late-join: the run is already going but a slot is open. Spawn a
      // brand-new avatar into the live world (not a ghost reclaim) and hand the
      // client Welcome+GameStart+Go so it drops straight into the running floor.
      //
      // `started` alone is the wrong gate: it stays true after the party wipes
      // (only restart() clears it), so a friend who walks up after a game-over
      // used to be spawned into a dead world and handed a corpse to pilot. Gate
      // on the run being LIVE. When it isn't, fall through to the lobby path
      // below — they get a slot and a Welcome and simply wait, and the host's
      // "play again" (restart → beginGame) spawns them with everyone else.
      // A ghost REJOIN is deliberately left alone above: that player's avatar is
      // already in the finished world and they should see the same ending.
      if (this.started && !this.world.gameOver) {
        const used = new Set([0, ...[...this.peers.values()].map((q) => q.slot), ...this.ghosts.keys()])
        let slot = 1
        while (used.has(slot)) slot++
        if (slot > MAX_SLOT) {
          this.refuse(p, 'lobby full')
          return
        }
        p.slot = slot
        p.name = callName(hello.name, slot)
        p.token = Math.random().toString(36).slice(2, 12)
        p.entityId = this.land(slot)
        this.peersBySlot.set(slot, p)
        p.queue.queueReliable(encodeJson(MsgType.Welcome, { slot, token: p.token }))
        this.letIn(p, p.entityId)
        this.tellLobby()
        return
      }

      // Back in the lobby on a new line, while the old one still looks open here. It
      // is one friend, and gets one chair: two would be two bodies at the start.
      const before = !this.started && hello.rejoin && this.peersBySlot.get(hello.rejoin.slot)
      if (before && before.token === hello.rejoin!.token) {
        this.refuse(before, ELSEWHERE)
        this.park(before)
      }

      // Lobby admission — pre-start, and also where a post-game-over joiner waits
      // for "play again". Ghosts count as taken: after a wipe the world can still
      // hold dropped players' reserved slots, and handing one out twice would put
      // two peers on one avatar.
      const used = new Set([0, ...[...this.peers.values()].map((q) => q.slot), ...this.ghosts.keys()])
      const free = Array.from({ length: MAX_SLOT }, (_, i) => i + 1).filter((s) => !used.has(s))
      // Whoever sat here before gets the same chair, if it is still free, and with it
      // the colour their friends know them by.
      const slot = free.find((s) => s === hello.rejoin?.slot) ?? free[0]
      if (slot === undefined) {
        this.refuse(p, 'lobby full')
        return
      }
      p.slot = slot
      p.name = callName(hello.name, slot)
      p.token = Math.random().toString(36).slice(2, 12)
      this.peersBySlot.set(slot, p)
      p.queue.queueReliable(encodeJson(MsgType.Welcome, { slot, token: p.token }))
      this.tellLobby()
    }
  }

  private broadcastJson(type: number, payload: unknown, join?: Join): void {
    const bytes = encodeJson(type, payload)
    for (const p of this.peers.values()) {
      if (p.slot >= 0) p.queue.queueReliable(bytes, join)
    }
  }

  /**
   * Say the admission again, for a peer that already has a slot.
   *
   * The whole join handshake — Hello up, Welcome/GameStart/Go down — rides
   * unacknowledged BLE notifications (`type: 'withoutResponse'` in both
   * transports), and the SendQueue's "reliable" lane only promises not to DROP
   * a queued message; it cannot know whether the radio delivered it. So the
   * only evidence the host will ever get that its reply was lost is the client
   * asking a second time, and the only useful response is to answer again.
   *
   * Idempotent BY CONSTRUCTION: every value here is read back out of state we
   * already hold (`p.slot`, `p.token`, `p.entityId`). No slot is allocated, no
   * avatar is spawned, no ghost is reclaimed — so an arbitrary number of
   * duplicate Hellos costs a few bytes each and changes nothing else. That is
   * also why this is WIRE-COMPATIBLE and needs no PROTOCOL_VERSION bump: the
   * message types, their fields and their meanings are exactly the ones an
   * unpatched client already parses. An old client simply never asks twice.
   */
  private reanswerAdmission(p: PeerState): void {
    p.queue.queueReliable(encodeJson(MsgType.Welcome, { slot: p.slot, token: p.token }))
    p.queue.queueReliable(encodeJson(MsgType.LobbyState, { players: this.lobbyPlayers() }))
    // Pre-start lobby peers have no avatar yet; `beginGame` will send them the
    // GameStart/Go. A peer WITH an entityId is in the run and needs both, or it
    // sits on "Surfacing the colony…" watching snapshots it can't join.
    if (this.started && p.entityId !== undefined) this.letIn(p, p.entityId)
    // Whatever else got lost, assume the inventory push did too. It is sent only
    // on CHANGE (`lastInvSig`), so without this the re-admitted client would
    // show an empty hotbar until its loadout happened to change — and a client
    // that re-runs GameStart clears `localInv` on the way through.
    p.lastInvSig = ''
    p.roster.forget()
  }
}
