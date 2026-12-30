import { npcHp } from '../game/data/npcs'
import { OBJECTS } from '../game/data/objects'
import type { Entity } from '../game/entity'
import { isLowTile, modifierView, tideFlooded, WADE_SPEED } from '../game/floorModifiers'
import { generateLevel } from '../game/levelgen/generate'
import type { Level } from '../game/levelgen/level'
import { isSolidTile } from '../game/levelgen/level'
import { SnapFlags } from '../game/snapshot'
import { stairStep } from '../game/stairs'
import { FLASH_TICKS } from '../game/systems/combat'
import { circleFits, moveAndCollide } from '../game/systems/movement'
import { isRolling, ROLL_SPEED } from '../game/systems/roll'
import { isMovementLocked } from '../game/systems/statusFx'
import { emptyInput, SIM_DT, type InputCmd, type SimEvent, type Vec2 } from '../game/types'
import type { InputSource } from '../input/input'
import { SendQueue } from '../net/channel/sendQueue'
import { createKeeper } from '../net/protocol/kept'
import { createRoster, type RosterMsg } from '../net/protocol/roster'
import { decodeJson, encodeJson } from '../net/framing/codec'
import { StreamReader } from '../net/framing/chunkedStream'
import {
  applyWireEntity,
  decodeSnapshot,
  edgeBits,
  cardsMark,
  encodeInputBundle,
  INPUT_REDUNDANCY,
  KEYCARD_ARCHETYPE,
  type InputRecord,
  NO_CARDS,
  type EventsMsg,
  type GameStartMsg,
  type GoMsg,
  type HelloMsg,
  type HitNews,
  type InventoryMsg,
  type LobbyStateMsg,
  type PingMsg,
  type ByeMsg,
  type PongMsg,
  type StateMsg,
  type WelcomeMsg,
  type WireEntity,
  type WireSnapshot,
} from '../net/protocol/messages'
import { isKnownMsgType, MsgType, PROTOCOL_VERSION, type DropReason, type LinkPath, type Transport } from '../net/types'
import { DEGRADED_AFTER_MS, HOST_AWAY, HOST_BUSY, HOST_OUT, LINK_COPY, linkHealth, PING_INTERVAL_MS, STALLED_AFTER_MS, WAITING_AFTER_TICKS, type LinkStatus } from './linkHealth'
import { callName, HEARD_MOST } from './callName'
import { readReason } from './whyOver'
import { crewNewsLine, NEWS_TICKS, type CrewLineNews } from './crewWatch'
import { createElbows, near, type Seen } from './elbows'
import { ONLINE_WINDOW, within } from './lineUp'
import { createHandRest, FRIEND_REST_TICKS } from './handRest'
import { CARDS_KNOWN } from './knownCards'
import { createNewDealPress } from './newDeal'
import type { KeptPlace } from './keptPlace'
import { AWAY_MS, createNewsBox } from './oldNoise'
import { createOwnHands } from './ownHands'
import { createOwnRoll, type Heading, type RollPress } from './ownRoll'
import type { RenderView, Session } from './session'
import { tumble } from './tumble'

/**
 * Remote entities ease toward the last position a snapshot gave them. Snapshots
 * are 10 Hz against a 30 Hz sim (`SNAPSHOT_INTERVAL_TICKS = 3`), so that target
 * is stale by up to a full interval: the error being chased GROWS for three
 * ticks and collapses when the next snapshot lands. Easing a fixed fraction of
 * a sawtooth error draws a sawtooth SPEED. Measured on a clean link with ZERO
 * packet loss, a teammate walking at a constant 4.50 tiles/s was drawn at
 * 7.16 -> 3.94 -> 2.17 -> 7.16 tiles/s, a 3.3x pulse repeating at 10 Hz for as
 * long as they walked. Packet loss then compounds it: against a target that
 * stopped updating, the entity coasts to a near standstill (0.38 tiles/s) and
 * then darts at 12.44 tiles/s when the next snapshot arrives.
 *
 * So aim at where the entity is GOING, not where it last was: project the target
 * forward along the velocity the last two snapshots imply. That velocity is
 * inferred HERE rather than sent — deliberately. Two bytes per entity on a 10B
 * record takes a typical snapshot from 2 BLE packets to 3, and losing any one
 * fragment loses the whole message, so whole-snapshot loss at 5% packet loss
 * would rise 9.75% -> 14.3%: it would manufacture more of the very gaps it is
 * meant to cover.
 */
const SMOOTH = 0.3 // fraction of the remaining error a remote entity closes per tick
/**
 * Projectiles keep the OLD, tighter, unprojected chase. They fly at 7-9 tiles/s
 * (`data/items.ts`), and bullets at twice that. Projecting them would slide them
 * fast PAST the impact point, on the one entity class whose exact position
 * is about to matter, and they are too short-lived for a two-snapshot velocity
 * estimate to be worth much anyway.
 */
const SMOOTH_PROJECTILE = 0.45
const SNAP_DIST = 2.5
/**
 * Past SNAP_DIST somebody either was moved, or moved while the letters were lost:
 * a roll is 4.8 tiles in 12 ticks. The letter says how long the step took. At a
 * speed something in this station can reach (tiles a tick; the fastest bullet
 * does about 0.7), it went there, and is drawn going. Beyond LEAP_DIST the way
 * would be a sprint, so there they are put, as anyone is who was moved.
 */
const LEAP_SPEED = 0.8
const LEAP_DIST = 6
/**
 * Our own avatar walks by our own guess, for as long as the host's word bears it
 * out. Now and then it does not: shoved, stopped by a body, or steered by a
 * letter that came late. Then the avatar goes on from where the host has it, and
 * only the drawing of it lags behind and catches up in small steps: slowly
 * mid-stride, where the walk hides it, and briskly at a stand.
 */
const CATCH_UP_WALKING = 0.15 // fraction of the lag, per tick
const CATCH_UP_STANDING = 0.3
const CATCH_UP_LEAST = 0.02 // tiles per tick at a stand, so the last of it does not crawl
/** A guess this far out, in tiles, was plainly wrong. */
const MISGUESS = 0.5
/** The wire says where you are to 1/32 of a tile, up or down. */
const WIRE_ROUNDING = 1 / 64
const NUDGES = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const
/** So much of a push of the stick, and the host hears of it at once. */
const SHARP_TURN = 0.3
/** Snapshots looked back over for the quickest letter: half a second's worth. */
const DELAYS_KEPT = 5
/**
 * Ceiling on how far ahead of its last snapshot a target may be projected:
 * 150 ms at 30 Hz. Past this the projection freezes, so a link that stops
 * delivering degrades to "the sprite stands still" — never "the sprite keeps
 * walking off through a wall forever".
 */
const PROJECT_CAP_TICKS = 4.5

/** How often a guest in the best seat says again whom they are watching. */
const ASK_AGAIN_TICKS = 2 * 30

/**
 * Is `tick` strictly newer than `prev` on the u32 wire counter?
 *
 * BLE packet loss desynchronises the framing layer, which resynchronises IN-BAND
 * (`StreamReader.onDesync`) — and that is exactly how a client is handed a
 * DUPLICATED or REORDERED frame. Ordering therefore has to be decided from the
 * payload, not from arrival order.
 *
 * `encodeSnapshot` writes the tick as u32 (`ByteWriter.u32` masks with `>>> 0`),
 * so the counter wraps at 2^32 — ~4.5 years at 30 Hz, but a plain `tick > prev`
 * would wedge a client FOREVER on the far side of that wrap. Serial-number
 * comparison (RFC 1982) instead: newer iff the unsigned forward distance is
 * non-zero and shorter than half the space. Equal ticks are NOT newer, so a
 * verbatim duplicate is rejected too.
 */
export const isNewerTick = (tick: number, prev: number): boolean => {
  const forward = (tick - prev) >>> 0
  return forward !== 0 && forward < 0x8000_0000
}

/**
 * Lift the host's u16 input-ack back into the client's own counter domain.
 *
 * THIS IS A UNIT MISMATCH, not a missing wrap-tolerant comparison — which
 * matters, because the obvious fixes are both wrong.
 *
 * `inputSeq` is an unbounded JS counter (`cmd.seq = ++this.inputSeq`, one per
 * 30 Hz tick, never masked and never reset for the life of the page).
 * `encodeInput` truncates it on the wire (`.u16(cmd.seq & 0xffff)`), the host
 * stores that truncated value, and `snapshot.lastInputSeq` hands it back as a
 * raw u16. So `pendingInputs.filter(p => p.seq > lastAckedSeq)` was comparing
 * a number that counts to infinity against one that counts to 65535.
 *
 * For the first 65536 ticks the two domains happen to coincide and everything
 * works. 65536 / SIM_RATE(30) = **36.4 minutes** of continuous play in one page
 * load, and past that point `lastAckedSeq` restarts near 0 while `p.seq` keeps
 * climbing, so the filter matches EVERYTHING: the backlog pins at its cap of 60
 * and `reconcile` replays 2.0 seconds of movement — roughly 9 tiles — on every
 * snapshot at 10 Hz, permanently, until the page is reloaded.
 *
 * Masking the counter alone would NOT fix it (the ack would still be a bare
 * u16 compared against a masked counter that wraps at a different moment), and
 * a wrap-tolerant `>` would not fix it either (the two operands are in
 * different units; there is no wrap to be tolerant of). The right move is to
 * put the ack back into the counter's units: take the distance from our own
 * counter to the ack THROUGH the u16 window, and subtract it.
 *
 * The masked delta is always in [0, 65535], so the result is never above
 * `inputSeq` — an ack can never claim more than we have sent. And the true gap
 * can never approach 65536 because `pendingInputs` is capped at 60 entries.
 */
export const liftAckedSeq = (inputSeq: number, wireAck: number): number => inputSeq - ((inputSeq - wireAck) & 0xffff)

export type ClientPhase =
  | 'connecting'
  | 'lobby'
  | 'starting'
  | 'playing'
  | 'reconnecting'
  | 'ended'
  | 'rejected'
  /** Gave up on the join handshake: the link is up but the host never answered. */
  | 'unreachable'

const RECONNECT_SPACING_MS = 2000
/** How long to look for a host we have lost in the lobby, or who does not come to the door. */
export const RECONNECT_GIVE_UP_MS = 90_000
/** And in a run: as long as it keeps our place (REJOIN_GRACE_TICKS in netHost.ts). One that
 * has not updated keeps it for the ninety seconds, and says so to whoever comes later. */
export const PLACE_KEPT_MS = 5 * 60_000
/** The most one tick can add to that. Ticks stop while a phone sleeps, and time
 * asleep is not time spent looking. */
const LOOKED_MS = 1000
/** The most one try can add to it: Bluetooth calls for ten seconds, and it was two
 * before the call and one after. More than that, and the phone was asleep. */
const LONGEST_TRY_MS = 13_000
/** What the line gets to say something after we wake, before it counts as dead. */
export const WAKING_MS = 1000

/**
 * JOIN HANDSHAKE RETRANSMISSION.
 *
 * Admission is four messages — Hello up, then Welcome / GameStart / Go down —
 * and NONE of them is acknowledged. Both BLE transports notify with
 * `type: 'withoutResponse'` (bleTransport.ts, webBluetoothTransport.ts), and
 * the "reliable" lane (net/channel/sendQueue.ts) is reliable only in the sense
 * that it never DROPS a queued message: it retries once on a `sendPacket`
 * throw and then kills the link. Nothing on the wire ever says "I got that".
 *
 * So a single lost packet in either direction used to end the join, silently
 * and permanently: the client sat on "Looking for a host…" with the BLE link
 * still healthy, so nothing errored, nothing timed out and nothing retried.
 * Measured against the real sessions (e2e/net-recovery-probes.mts --probe a),
 * 2% packet loss failed ~6% of joins and 10% failed ~25% — and not one of them
 * ever recovered, however long the host kept simulating.
 *
 * The fix is the cheapest one that works: ASK AGAIN. The client re-sends the
 * same Hello on a timer while it is still waiting on a reply, and the host
 * answers a duplicate Hello idempotently (netHost.ts `reanswerAdmission` — no
 * new slot, no second avatar, just the same admission replayed). Retries stop
 * the instant the handshake completes, so a joined client puts ZERO extra
 * bytes on the wire — there is no keepalive here.
 *
 * Bounded on purpose. Retrying forever with nothing on screen is the same
 * silent hang wearing a different hat, so after `HELLO_MAX_ATTEMPTS` the phase
 * goes to `unreachable` and main.ts tells the player, in words, that the host
 * did not answer.
 */
const HELLO_FIRST_RETRY_MS = 1000
const HELLO_RETRY_MS = 2000
/** A name that has not reached the list by then is said once more. */
const NAME_AGAIN_MS = 3000
/** 1 initial Hello + 8 retries ≈ 15s before we admit defeat out loud. */
const HELLO_MAX_ATTEMPTS = 9

/** One second of snapshots from another run, while playing, before the client
 * asks for its admission again. A real "play again" needs only the few that
 * overtake its GameStart. */
const EPOCH_MISSES_BEFORE_HELLO = 10

/** Taps kept for a resend after a path change: about 2 s of tapping. */
const MAX_UNACKED_TAPS = 32

/**
 * Client: predicts its own avatar with the shared movement code,
 * smooths everyone else toward snapshot targets, renders host state.
 */
export class NetClientSession implements Session {
  phase: ClientPhase = 'connecting'
  /** Why the link ended on purpose, if it did: the host said Bye, or we quit.
   * Either way a drop that follows is expected and must not reconnect. */
  private departure: 'host-left' | 'we-left' | null = null
  /** The host said Bye: it left on purpose, the link did not just drop. */
  get hostLeft(): boolean {
    return this.departure === 'host-left'
  }
  rejectReason = ''
  /** No run on this screen any more, whatever ended it. */
  get over(): boolean {
    return this.phase === 'ended' || this.phase === 'rejected'
  }
  slot = -1
  onPhaseChange?: (phase: ClientPhase) => void
  onLobbyChange?: (msg: LobbyStateMsg) => void
  /** Still looking for the host from the lobby, and `lineWords` may have changed. A run
   * reads them with every picture. */
  onLooking?: () => void
  onLevelChange?: (level: Level) => void

  private level!: Level
  private seed = 0
  private runEpoch = 0
  private floor = 1
  private entities = new Map<number, Entity>()
  /** Per remote entity: the newest snapshot position, the one before it, how many
   * of the host's ticks lie between them (`made`: the newest one's), and the
   * client tick it landed on — everything client-side velocity inference needs. */
  private targets = new Map<number, { x: number; y: number; px: number; py: number; t: number; made: number; span: number; line: Readonly<WireEntity> }>()
  private selfId = -1
  private self?: Entity
  /** The body as it was one floor up, until a snapshot from down here has its say. */
  private cameDown?: Entity
  /** We were alive when the line went, and have not heard since. */
  private leftAlive = false
  /** Our tick when we came back and were told that this is no longer so. */
  private missedOwnDeathAt?: number
  /** Where the newest snapshot put us, which prediction then moves on from. */
  private selfAtSnap?: { x: number; y: number }
  private readonly atSnap = (id: number): { x: number; y: number } | undefined => (id === this.selfId ? this.selfAtSnap : this.targets.get(id))
  private queue!: SendQueue
  /** Packet loss can desynchronise the framing while the transport link stays
   * UP, so nothing would ever fire peerDisconnected. The reader detects that
   * itself and resynchronises in-band; these counters surface it. */
  streamDesyncs = 0
  private reader = new StreamReader({
    isValidStart: isKnownMsgType,
    onDesync: (reason) => {
      this.streamDesyncs++
      this.onStreamDesync?.(reason)
    },
  })
  /** Diagnostics hook (the on-screen co-op debug log wires this up). */
  onStreamDesync?: (reason: string) => void
  private tickCount = 0
  /**
   * Wire tick of the newest snapshot APPLIED, or -1 before the first one of a
   * run. Snapshot ticks are u32 on the wire (`encodeSnapshot`), so they are
   * compared with serial arithmetic rather than `>` — see `isNewerTick`.
   *
   * Snapshots ride a LATEST-WINS lane (SendQueue's capacity-1 slot), so one that
   * turns up behind a newer one carries nothing but stale truth: applying it
   * drags every remote entity back to where they used to be, winds `lastAckedSeq`
   * backwards so already-acked inputs get replayed, and — worst — a stale `floor`
   * would re-run `changeFloor`, regenerating the previous level and wiping every
   * entity on the live one. (`changeFloor` is independently guarded against that
   * last one; this guard stops the other two.)
   *
   * Re-baselined to -1 on BOTH `GameStart` and `Go`, which are the only points at
   * which the host's tick counter may legitimately go backwards (a "play again"
   * rebuilds its world at tick 0).
   */
  private lastSnapTick = -1
  /** We were still in the last run when the host began this one. */
  private startedOver = false
  /** The host run epoch of our newest GameStart; snapshots must carry it. */
  private snapEpoch = -1
  /** Who is which player, and what everyone else is holding. */
  private readonly roster = createRoster()
  /** What stands still, as the host has told it once. */
  private readonly keeper = createKeeper()
  /** Snapshots in a row from a run other than ours. */
  private epochMisses = 0
  /** Snapshots that moved our predicted avatar by a visible amount: rubber-banding. */
  predictionCorrections = 0
  /** The exact Hello bytes for this link, kept so a retry re-asks identically. */
  private helloBytes: Uint8Array | null = null
  /** The place this Hello lays claim to, until the host has let us in. */
  private claim: HelloMsg['rejoin']
  /** What the others read beside our number. */
  private called: string | undefined
  /** They said another name while we were not in the lobby. */
  private saidOutside = false
  private nameTimer: ReturnType<typeof setTimeout> | null = null
  private helloAttempts = 0
  private helloTimer: ReturnType<typeof setTimeout> | null = null
  private lastLook?: ReturnType<typeof setTimeout>
  /**
   * A snapshot has landed on this link. It is the only proof a lobby-phase
   * client gets that the host has ALREADY STARTED — i.e. that our GameStart/Go
   * was lost, rather than the host simply not having pressed Start yet. Without
   * it, "still in the lobby" and "silently stranded" look identical and we
   * would either re-ask forever in a healthy lobby or never re-ask at all.
   */
  private sawSnapshot = false
  private inputSeq = 0
  /** The newest records sent, oldest first: each Input message repeats them. */
  private sentRecords: InputRecord[] = []
  /** Records with a pure tap, kept until the host acks past them, so a tap in
   * flight on a link that dies can be sent again on the new path. */
  private sentTaps: InputRecord[] = []
  /** Records per Input message. Tests set 1 to measure without the repeats. */
  inputRedundancy = INPUT_REDUNDANCY
  /** Inputs whose step the host has yet to take, each with the predicted stair
   * lock AFTER it ran — so a reconcile can resume the lock exactly where the last
   * step taken left it. */
  private pendingInputs: { seq: number; cmd: InputCmd; lock: boolean }[] = []
  private readonly ownRoll = createOwnRoll()
  private readonly ownHands = createOwnHands()
  private eyes: readonly Vec2[] = []
  private readonly elbows = createElbows((tx, ty) => this.blocked(tx, ty))
  /** From where our avatar is to where it is drawn. */
  private readonly lag = { x: 0, y: 0 }
  /** How far the host's clock ran ahead of our newest input, at each of the last
   * snapshots. The least of them is a letter that came straight through. A host
   * with a new clock needs no word here: the old ones are soon forgotten. */
  private readonly delays: number[] = []
  /** Predicted stair hysteresis for our own avatar (host twin: Entity.stairLock,
   * both driven by stairs.ts `stairStep`). */
  private stairLock = false
  /** The predicted lock as of the last step the host has taken. */
  private ackedLock = false
  private pendingEdges = { attack: false, interact: false, special: false, roll: false, throwItem: false }
  /** Whom the host was last asked to show us, and when. */
  private asked?: { slot: number; tick: number }
  /** Hotbar slot tapped since the last input packet went out (-1 = none). Latched
   * so a tap between send-ticks isn't dropped — the host applies it as an edge. */
  private pendingHotbar = -1
  /** Mod reorder tapped since the last input packet (undefined = none). Latched
   * like `pendingHotbar` and shipped on the reliable lane. */
  private pendingModSwap?: number
  /** Floor-draft card tapped since the last input packet, shipped reliably. */
  private pendingDraftPick?: number
  /** Whether our button takes a card yet. It is counted here, for only we know when the
   * cards were seen: until then no press of ours leaves for them. An older host counts
   * for itself, from our presses as they reach it. */
  private readonly hands = createHandRest(FRIEND_REST_TICKS)
  /** The mark of the cards in front of us, and every letter bears it. */
  private cards = NO_CARDS
  private readonly newDeal = createNewDealPress()
  /** Mod casting rule the host announced in GameStart (absent = default fold). */
  /** The host's clock: its tick as the newest snapshot gave it, and the local tick
   * count when that landed, to carry it forward from (they arrive every few ticks).
   * No `at`: it stands. Not `lastSnapTick`, which forgets the hour every time we are
   * let in. Undefined until this run has told us the time. */
  private hostClock: { tick: number; at?: number } | undefined
  /** Local tick count when the host's game last sent us anything. Counted in our
   * own ticks: a phone that slept itself has not been kept waiting. */
  private hostSpokeAt = 0
  private lastAckedSeq = 0
  /** Our OWN player's authoritative inventory, streamed by the host on change. */
  private localInv?: InventoryMsg
  private news = createNewsBox()
  /** The tick whose event batch renderView has already handed out. */
  private eventsTick = -1
  /** True while the local input is being read, inside tick(). */
  private sampling = false
  /** The boss this floor's `bossReveal` announced, and its max hp. Snapshots
   * carry only an hp fraction, so this is what turns it into a health bar. Kept
   * here and not on the entity: a boss that leaves our interest radius drops out
   * of the snapshots, and comes back as a brand-new entity. */
  private revealedBoss?: { id: number; maxHp: number }
  /** The lock under our own hands. The snapshots say nothing of it, so it is made
   * from the news, and counted down here. */
  private channel?: NonNullable<Entity['playerCtl']>['channel']
  /** This host's hits say which of them were blows. */
  private blowsTold = false
  private state: StateMsg = nothingSaid(1)

  private rejoinToken = ''
  /** Our Hello asked for the place the phone kept from an earlier visit, and the
   * host has not answered yet. */
  private claiming = false

  /** Clock reading of the newest byte from the host (online link health). */
  private lastHeardAt: number
  private lastTickAt: number
  /** The last we heard of a lost host: it is their line that broke, not ours. */
  private hostOut = false
  /** How long we have stood at their door in this search: the relay has let us in and
   * lists them, and nobody answers. It can take the relay long to notice that a phone
   * is gone, and by then we know already that it is not ours. */
  private knockedMs: number | undefined
  /** This search for a lost host: which one it is, and how long it has gone on. */
  private search = 0
  /** Somebody took our call in this search, or the host will be announced on the line
   * we have. (A transport can list a host whose line is long dead.) */
  private taken = false
  private lookedMs = 0
  /** A run has begun with us in it. Until then a lost line costs us no body, only a
   * chair by the airlock. */
  private boarded = false
  private lastPingAt = Number.NEGATIVE_INFINITY
  private rttMs: number | null = null

  constructor(
    private name: string,
    private localInput: InputSource,
    private transport: Transport,
    private now: () => number = () => performance.now(),
    /** Where this phone keeps its place in the run between visits. */
    private place?: KeptPlace,
  ) {
    this.lastHeardAt = this.lastTickAt = now()
    transport.on((ev) => {
      if (ev.type === 'peerConnected') this.onConnected()
      else if (ev.type === 'peerDisconnected') this.onDisconnected(ev.reason)
      else if (ev.type === 'pathChanged') this.onPathChanged(ev.path)
      else if (ev.type === 'data') {
        this.lastHeardAt = this.now()
        if (!this.hostIsOut()) this.knockedMs &&= 0
        if (ev.datagram) this.onMessage(ev.bytes)
        else {
          let whole = false
          this.reader.push(ev.bytes, (m) => {
            whole = true
            this.onMessage(m)
          })
          // The middle of a long letter: over a slow radio one can take seconds.
          if (!whole) this.hostSpokeAt = this.tickCount
        }
      }
    })
  }

  /** Our direct link to the host died, and what was in flight on it is gone. Taps:
   * the host folds each record once, so sending the unacked ones again is safe. And
   * whoever stood at the door asks again, for a question that nobody has heard is not
   * going to be answered. */
  private onPathChanged(path: LinkPath): void {
    if (path !== 'relay' || !this.queue) return
    if (this.phase === 'reconnecting' || this.awaitingAdmission()) this.sendHello()
    this.sentTaps = this.sentTaps.filter((r) => r.cmd.seq > this.lastAckedSeq)
    if (this.sentTaps.length > 0) this.queue.queueReliable(encodeInputBundle(this.sentTaps))
  }

  private onDisconnected(reason: DropReason = 'error'): void {
    this.reader.reset() // a fresh link starts a fresh byte stream
    if (this.departure || this.phase === 'rejected') return // the end was announced; this drop is its echo
    this.taken = this.hostOut = reason === 'away'
    this.knockedMs = undefined
    // The host is gone for good (the relay saw its socket close without a Bye).
    if (reason === 'left') {
      this.departure = 'host-left'
      this.setPhase('ended')
      return
    }
    // Let in once, on a transport that can call again: keep trying quietly. The
    // host holds our avatar for five minutes, and in the lobby anyone's chair is as good.
    const letIn = this.phase === 'playing' || this.phase === 'lobby' || this.phase === 'starting'
    // Nor has whoever knocked been turned away yet: the host's phone may be asleep, with
    // the knock unread. Hung up on ('remote') is an answer.
    const knocking = this.phase === 'connecting' && this.transport.medium === 'online' && reason !== 'remote'
    if (((letIn && this.rejoinToken) || knocking) && this.transport.reconnect) {
      this.lookForHost()
      return
    }
    if (this.phase !== 'reconnecting') this.setPhase('ended')
  }

  private lookForHost(): void {
    this.leftAlive ||= !!this.self && !this.self.dead
    this.setPhase('reconnecting')
    this.lookedMs = 0
    void this.reconnectLoop(++this.search)
  }

  private patience(): number {
    return this.boarded ? PLACE_KEPT_MS : RECONNECT_GIVE_UP_MS
  }

  /** One search at a time, from the break until we are in again or out of time. On a
   * line that comes and goes two would hang up on each other. */
  private async reconnectLoop(search: number): Promise<void> {
    const looking = (): boolean => this.phase === 'reconnecting' && this.search === search && !this.departure
    let last = this.now()
    for (let attempt = 0; attempt < this.patience() / RECONNECT_SPACING_MS && looking(); attempt++) {
      // A run counts the time by its ticks (watchLink), and a lobby has none.
      if (!this.boarded) {
        const t = this.now()
        this.lookedMs += Math.min(t - last, LONGEST_TRY_MS)
        if (this.lookedMs >= this.patience()) break
        last = t
        this.onLooking?.()
      }
      const knocked = this.knockedMs !== undefined
      await new Promise((r) => setTimeout(r, RECONNECT_SPACING_MS))
      if (!looking()) return
      if (!this.boarded && knocked && this.knockedMs !== undefined) this.knockedMs += RECONNECT_SPACING_MS
      // The line is good and it is the answer that is missing. Hanging up would not bring
      // it any sooner. But what is said over a radio can go unheard.
      if (this.taken && this.transport.peers().length > 0) {
        if (this.transport.medium === 'bluetooth' && this.helloAttempts < HELLO_MAX_ATTEMPTS) this.sendHello()
        continue
      }
      this.taken = true
      try {
        await this.transport.reconnect!()
        // Some transports resolve before the link is confirmed — give the
        // peerConnected event a moment. It sends the rejoin Hello.
        // (The relay says 'nohost' outright when the host left, and the
        // transport reports that as a `left` drop, which ends the run.)
        await new Promise((r) => setTimeout(r, 1000))
      } catch {
        this.taken = false // radio still gone — try again
      }
    }
    if (looking()) this.giveUp()
  }

  /** Nobody came to the door. Whoever goes away from it hangs up first: a host who
   * wakes later would find the knock and let somebody in who has read that it is over.
   * In a run the page is still there, and whoever is let in late is in. */
  private giveUp(): void {
    const unheard = this.phase !== 'reconnecting' || (!this.rejoinToken && this.hostIsOut())
    if (!this.boarded) void this.close().catch(() => {})
    this.setPhase(unheard ? 'unreachable' : 'ended')
  }

  async start(): Promise<void> {
    await this.transport.start()
  }

  /**
   * Give up on a host we have looked for long enough.
   *
   * Online, also ping it, and treat silence as a dead link. A socket can
   * stay open with nothing flowing (a phone switching networks), and the host
   * streams snapshots and Pongs, so STALLED_AFTER_MS of quiet means reconnect.
   * Bluetooth keeps its own drop detection and is left alone.
   */
  private watchLink(): void {
    const t = this.now()
    const sinceTick = t - this.lastTickAt
    this.lastTickAt = t
    if (sinceTick >= AWAY_MS) this.news.back(t)
    // Nothing to watch once the end was announced (Bye, or we quit).
    if (this.departure) return
    if (this.phase === 'reconnecting') {
      this.lookedMs += Math.min(sinceTick, LOOKED_MS)
      if (this.knockedMs !== undefined) this.knockedMs += Math.min(sinceTick, LOOKED_MS)
      if (this.lookedMs >= this.patience()) this.giveUp()
      return
    }
    if (this.transport.medium !== 'online' || this.phase !== 'playing') return
    // Just woken: the silence was ours. What the host said meanwhile is on its way.
    if (sinceTick >= STALLED_AFTER_MS) this.lastHeardAt = Math.max(this.lastHeardAt, t - STALLED_AFTER_MS + WAKING_MS)
    if (this.queue && t - this.lastPingAt >= PING_INTERVAL_MS) {
      this.lastPingAt = t
      const ping: PingMsg = this.rttMs === null ? { t } : { t, rtt: Math.round(this.rttMs) }
      this.queue.queueProbe(encodeJson(MsgType.Ping, ping))
    }
    // On a busy phone their words may lie unread behind our own pictures. So the box is
    // emptied once more before anyone is called gone.
    const gone = (): boolean => this.phase === 'playing' && !this.departure && linkHealth(this.now() - this.lastHeardAt) === 'stalled'
    if (!gone() || !this.rejoinToken || !this.transport.reconnect) return
    this.lastLook ??= setTimeout(() => {
      this.lastLook = undefined
      if (gone()) this.lookForHost()
    })
  }

  /** What the HUD's link chip shows. Health only means something mid-run. */
  linkStatus(): LinkStatus {
    return {
      health: this.phase === 'playing' ? linkHealth(this.now() - this.lastHeardAt) : 'good',
      rttMs: this.rttMs,
      path: this.transport.pathOf?.('host'),
      session: this.phase === 'reconnecting' ? 'reconnecting' : this.over ? 'ended' : 'live',
      ...(this.hostIsOut() ? { hostOut: true } : {}),
    }
  }

  /** What there is to read while we look for the host. */
  lineWords(): string {
    if (!this.hostIsOut()) return LINK_COPY[this.transport.medium].reconnecting
    // Whoever has never seen the host cannot have lost them.
    return this.hostOut || this.rejoinToken ? HOST_OUT : HOST_BUSY
  }

  private hostIsOut(): boolean {
    // Only a relay lets us in without them. Over a radio it is they who took the call.
    return this.hostOut || (this.transport.medium === 'online' && (this.knockedMs ?? 0) >= DEGRADED_AFTER_MS)
  }

  /** Dead for good, and looking over the shoulder of the friend in this slot: from
   * now on the host sends what is round them. For every frame, since a letter can
   * be lost when the line changes hands. `undefined` asks for nothing. */
  watch(slot: number | undefined): void {
    if (slot === undefined || this.phase !== 'playing') {
      this.asked = undefined
      return
    }
    if (this.asked?.slot === slot && this.tickCount - this.asked.tick < ASK_AGAIN_TICKS) return
    this.asked = { slot, tick: this.tickCount }
    this.queue.queueReliable(encodeJson(MsgType.Watch, { slot }))
  }

  /** Tell the host we are going, so that the crew does not wonder about our
   * phone. Our place is held all the same. */
  sayBye(): void {
    this.queue?.lastWord(encodeJson(MsgType.Bye, (this.rejoinToken ? {} : { neverIn: true }) satisfies ByeMsg))
  }

  /** Leave on purpose (Main menu): hang up without the reconnect a drop would
   * start. The host holds our avatar as for any drop. */
  async close(): Promise<void> {
    // A host that already left keeps that verdict: quitting from the HOST LEFT
    // menu must not repaint it as a lost connection on the way out.
    this.departure ??= 'we-left'
    this.sayBye()
    await this.queue?.flushed()
    await this.transport.stop()
  }

  /** The net menu's title for this guest. Leaving on purpose is neutral, never
   * a lost connection. */
  menuTitle(): 'MENU' | 'LEAVING…' | 'HOST LEFT' | 'CONNECTION LOST' | 'DISCONNECTED' {
    if (this.departure === 'host-left' && this.phase === 'ended') return 'HOST LEFT'
    if (this.departure === 'we-left') return 'LEAVING…'
    if (this.phase === 'rejected') return 'DISCONNECTED'
    return this.phase === 'ended' ? 'CONNECTION LOST' : 'MENU'
  }

  private setPhase(phase: ClientPhase): void {
    // Whoever was out is said to be out until this is over one way or the other. At the
    // door again is not yet in.
    if (phase !== 'reconnecting') {
      this.taken = this.hostOut = false
      this.knockedMs = undefined
    }
    // Entering play starts the silence clock afresh; the handshake that got us
    // here is traffic.
    if (phase === 'playing') this.lastHeardAt = this.now()
    if (phase === 'reconnecting') this.stopHostClock()
    this.phase = phase
    // Every phase change is a chance to arm the handshake retry (we just moved
    // into a state that is waiting on the host) or to shut it off for good.
    this.syncHelloRetry()
    this.onPhaseChange?.(phase)
  }

  /**
   * Are we waiting on an admission reply that nothing will ever re-send?
   *
   *  • `connecting` — Hello or Welcome was lost.
   *  • `starting`   — GameStart landed, Go did not. (The commonest failure in
   *                   the loss probe after a lost Hello.)
   *  • `lobby` + a snapshot — the run is demonstrably UNDER WAY and we are not
   *                   in it, so our GameStart/Go went missing. A lobby with no
   *                   snapshots is a healthy client waiting for the host to
   *                   press Start; re-asking there would burn bytes for as long
   *                   as the lobby stays open, so it deliberately does not.
   *
   * `reconnecting` is excluded on purpose: `reconnectLoop` owns the retry for that
   * path (every 2 s for as long as the host keeps our place, then `ended`), and a
   * second state machine racing it would fight over the phase.
   */
  private awaitingAdmission(): boolean {
    if (this.phase === 'connecting' || this.phase === 'starting') return true
    return this.phase === 'lobby' && this.sawSnapshot
  }

  /** Arm the retry iff we are still owed a reply; otherwise make sure it is off. */
  private syncHelloRetry(): void {
    if (!this.awaitingAdmission() || !this.helloBytes) {
      if (this.helloTimer) clearTimeout(this.helloTimer)
      this.helloTimer = null
      return
    }
    if (this.helloTimer) return // already armed; don't restart the clock
    this.helloTimer = setTimeout(
      () => {
        this.helloTimer = null
        if (!this.awaitingAdmission()) return
        if (this.helloAttempts >= HELLO_MAX_ATTEMPTS) {
          // Out of attempts with the link still up. Say so — a join that keeps
          // retrying behind a frozen status line is the bug, not the fix.
          //
          // A relay loses no knock: this one lies unread on a phone that is asleep, or
          // shows the app where its owner is just reading out the code. So we stay at
          // the door as long as anybody who was in before.
          if (this.transport.medium === 'online' && this.transport.reconnect) {
            this.taken = true
            this.knockedMs = DEGRADED_AFTER_MS
            this.lookForHost()
          } else this.giveUp()
          return
        }
        this.sendHello()
      },
      this.helloAttempts <= 1 ? HELLO_FIRST_RETRY_MS : HELLO_RETRY_MS,
    )
  }

  /**
   * Put the Hello on the wire (again). Byte-identical every time: the host
   * treats a duplicate as "say it again", and an identical one can never be
   * mistaken for a second player. Re-framed by the SendQueue each time, so the
   * 20-byte `maxPacket` floor (bleTransport's MTU fallback, where the handshake
   * becomes 4+ packets per message and loss compounds) retries as a whole
   * message, not as whichever fragment went missing.
   */
  private sendHello(): void {
    if (!this.helloBytes || !this.queue) return
    this.helloAttempts++
    this.queue.queueReliable(this.helloBytes)
    this.syncHelloRetry()
  }

  private onConnected(): void {
    this.queue = new SendQueue(this.transport, 'host', () => this.onDisconnected())
    // The host keeps a fresh input state per link, so records repeated from the
    // old link would fire their taps a second time.
    this.sentRecords = []
    this.sentTaps = []
    this.keeper.clear()
    const rejoining = this.phase === 'reconnecting' && this.rejoinToken && this.slot >= 0
    this.knockedMs = 0
    const kept = rejoining ? undefined : this.place?.ticket
    this.claiming = kept !== undefined
    // A fresh link is a fresh handshake: new bytes, attempts back to zero, and
    // no stale "we already saw the run running" from the previous connection.
    this.claim = rejoining ? { slot: this.slot, token: this.rejoinToken, ...(this.boarded ? {} : { orNew: true }) } : kept && { ...kept, orNew: true }
    this.writeHello()
    this.helloAttempts = 0
    this.sawSnapshot = false
    this.sendHello()
  }

  private writeHello(): void {
    this.helloBytes = encodeJson(MsgType.Hello, {
      v: PROTOCOL_VERSION,
      name: this.name.slice(0, HEARD_MOST),
      deck: CARDS_KNOWN,
      ...(this.transport.medium === 'online' ? { keeps: true } : {}),
      ...(this.claim ? { rejoin: this.claim } : {}),
    } satisfies HelloMsg)
  }

  /**
   * What the others are to call this player from now on. Whoever sits in the lobby says
   * Hello once more, and the host takes the name from it; an older host answers and
   * changes nothing. At any other time the next Hello says it.
   *
   * What the list shows is what the host wrote there. A radio may lose the one Hello, so
   * it is said a second time if the old name still stands there, and then let be. The same
   * once we are in again, if it was said at the door: the Hello that let us in may have
   * been on its way by then, with the old one.
   */
  sayName(name: string): void {
    this.name = name
    if (!this.helloBytes) return
    const inLobby = this.phase === 'lobby'
    this.saidOutside = !inLobby
    if (inLobby) this.claim = undefined // it was honoured
    this.writeHello()
    if (!inLobby) return
    const hello = (): void => void (this.helloBytes && this.queue.queueReliable(this.helloBytes))
    hello()
    if (this.nameTimer) clearTimeout(this.nameTimer)
    this.nameTimer = setTimeout(() => {
      if (!this.departure && this.phase === 'lobby' && this.called !== callName(this.name, this.slot)) hello()
    }, NAME_AGAIN_MS)
  }

  /** An older host turns away a claim it cannot honour. Ask again as anyone
   * would. Online it hangs up on us as well, so that takes a new link. */
  private askAsNew(): void {
    if (this.transport.medium !== 'online') {
      this.onConnected()
      return
    }
    this.queue.stop()
    this.reader.reset()
    void this.transport.reconnect?.(true).catch(() => this.setPhase('ended'))
  }

  private onMessage(msg: Uint8Array): void {
    if (this.departure === 'we-left') return // on its way as we hung up
    try {
      this.handleMessage(msg)
    } catch {
      // A truncated/garbage/hostile packet (bad JSON, a snapshot whose declared
      // entity count runs past the buffer) must never take the client down: drop
      // it and keep rendering. Without this, the throw also wedges the StreamReader
      // (its buffer never advances past the bad frame), stalling every later message.
    }
  }

  private handleMessage(msg: Uint8Array): void {
    if (msg[0] !== MsgType.Pong) this.hostSpokeAt = this.tickCount
    switch (msg[0]) {
      case MsgType.Snapshot:
        this.applySnapshot(decodeSnapshot(msg))
        break
      case MsgType.Welcome: {
        const welcome = decodeJson<WelcomeMsg>(msg)
        this.slot = welcome.slot
        this.rejoinToken = welcome.token
        this.place?.keep(welcome)
        this.claiming = false // answered: from here on a no is a no
        // During a rejoin the host follows up with GameStart+Go; stay out of lobby,
        // unless that is where we were.
        //
        // A Welcome can now arrive a SECOND time — the host re-answers a retried
        // Hello idempotently, and our retry can cross its reply in flight. It
        // must never drag a client that is already past the lobby back to the
        // lobby screen: `starting` would lose its GameStart, and `playing` would
        // put a live player back on "waiting for host to start" mid-run. Only
        // ever promote FORWARD out of `connecting`; the other exclusions keep
        // the pre-existing behaviour for every phase that already reached here.
        if ((this.phase !== 'reconnecting' || !this.boarded) && this.phase !== 'starting' && this.phase !== 'playing') this.setPhase('lobby')
        break
      }
      case MsgType.Reject:
        if (this.claiming) {
          this.place?.forget()
          this.askAsNew()
          break
        }
        this.rejectReason = readReason(decodeJson<{ reason?: unknown } | null>(msg)?.reason)
        this.setPhase('rejected')
        break
      case MsgType.Bye:
        // The relay may have reported the host gone first; the end is already
        // shown, so a late Bye changes nothing.
        if (this.phase === 'ended' && this.departure === 'host-left') break
        this.place?.forget()
        this.departure = 'host-left'
        this.setPhase('ended')
        break
      case MsgType.Pong:
        this.rttMs = this.now() - decodeJson<PongMsg>(msg).t
        break
      case MsgType.LobbyState: {
        const lobby = decodeJson<LobbyStateMsg>(msg)
        this.called = lobby.players.find((p) => p.slot === this.slot)?.name
        this.onLobbyChange?.(lobby)
        if (this.saidOutside && this.phase === 'lobby') {
          this.saidOutside = false
          if (this.called !== callName(this.name, this.slot)) this.sayName(this.name)
        }
        break
      }
      case MsgType.GameStart: {
        const start = decodeJson<GameStartMsg>(msg)
        const sameRun = start.seed === this.seed && (start.epoch & 0xff) === this.snapEpoch
        this.snapEpoch = start.epoch & 0xff
        this.seed = start.seed
        if (start.mode) this.state.mode = start.mode
        // A GameStart while we are reconnecting normally replays the run we were
        // ALREADY in (the host repeats it after a ghost reclaim), so the level is
        // already live and snapshots resync the floor. All but one: a host whose page
        // died goes on from their log (captainsLog.ts), and that may have been written
        // upstairs. Nothing else tells us to turn round. But if the SEED changed,
        // the host is running a DIFFERENT run — its app restarted, or it
        // re-seeded while we were off the air. Keeping our old level would leave
        // us walking a map the host is not simulating: we collide with walls that
        // are not there and never reach an exit, with no error anywhere to
        // explain it. Fall through and rebuild from the new seed.
        if (this.phase === 'reconnecting' && sameRun) {
          if (start.floor !== undefined && start.floor < this.floor) {
            this.state = { ...nothingSaid(start.floor), mode: this.state.mode }
            this.standOn(start.floor)
          }
          break
        }
        // The host says the admission again after our link changed path (or a
        // retried Hello). Mid-run, the same run is nothing new: rebuilding would
        // wipe the floor we are standing on.
        if (this.phase === 'playing' && sameRun) {
          this.changeFloor(start.floor ?? 1)
          break
        }
        this.boarded = true
        this.runEpoch++
        if (!sameRun) this.startedOver = this.selfId >= 0 && !this.state.gameOver
        // A lobby start is always floor 1, but a LATE join drops us into a run
        // already in progress. Build the floor the host is actually on, or we
        // render floor 1's map — and the walls we collide against — until the
        // first snapshot happens to arrive and correct us. Absent means an older
        // host that only ever starts from the lobby: floor 1.
        //
        // This is a DIRECT assignment, deliberately not `changeFloor`: that is
        // guarded to move strictly DEEPER, and a new run legitimately restarts at
        // floor 1 after a party reached floor 5. GameStart is the one message
        // that re-baselines the floor in either direction.
        this.floor = start.floor ?? 1
        this.level = generateLevel(this.seed, this.floor)
        // The orders come right behind, but a frame can be drawn before they land,
        // and what the last run had to say (that it was over, say) is not true of
        // this one. Only the floor is known, which keeps the HUD's number honest
        // and lets the clamp in the `State` handler go of the old run's floor 5.
        this.state = { ...nothingSaid(this.floor), mode: this.state.mode }
        // Fresh run (initial start OR a host "play again" after game-over): drop
        // the previous run's entities so nothing stale lingers before snapshots.
        this.entities.clear()
        this.targets.clear()
        this.self = this.cameDown = this.missedOwnDeathAt = undefined
        this.leftAlive = false
        this.roster.clear()
        // ...AND the id we bind `self` by. This used to be the one thing GameStart
        // did NOT reset, and it was load-bearing: `Go` is a SEPARATE message, so a
        // snapshot of the NEW world that lands in between was matched against the
        // PREVIOUS run's entity id. In the new world that id is whatever the
        // generator happened to hand it — measured at 1.6% of seed pairs it is a
        // door — and `self` bound to a non-player made renderView throw, which
        // (before the frame loop was made crash-proof) ended that phone's rendering
        // for the whole session. Unbound until Go says otherwise.
        this.selfId = -1
        this.revealedBoss = undefined
        this.localInv = undefined // fresh run: wait for the host's authoritative inventory
        this.hostClock = undefined
        // "Play again" rebuilds the host's world from scratch (netHost.restart →
        // createWorld), so its tick counter goes back to 0. Re-baseline, or every
        // snapshot of the new run would look older than the last one of the old
        // run and be rejected as a replay — a permanently frozen screen.
        this.lastSnapTick = -1
        this.onLevelChange?.(this.level)
        this.setPhase('starting')
        break
      }
      case MsgType.Go: {
        const go = decodeJson<GoMsg>(msg)
        const selfId = go.entityIds[this.slot] ?? -1
        if (this.phase === 'playing' && selfId === this.selfId) break
        this.selfId = selfId
        // Go is the last message of every admission — fresh start, late join AND
        // ghost rejoin — and each one may hand us a host whose tick counter bears
        // no relation to the previous one's. Deliberately belt-and-braces with the
        // GameStart reset above (Go always follows it, so either alone covers
        // "play again" today): a rejoin takes the `reconnecting` early-break out
        // of GameStart and never reaches that line, and the failure mode this
        // averts is a client frozen on a dead screen for the rest of the run.
        this.lastSnapTick = -1
        this.channel = undefined // whatever became of it, the news of that is lost
        this.setPhase('playing')
        break
      }
      case MsgType.Events: {
        const ev = decodeJson<EventsMsg>(msg)
        for (const e of ev.events as (SimEvent & HitNews)[]) {
          // The host names the Alpha again whenever it lets us (back) in. If we
          // saw it make its entrance, it does not make another.
          if (e.type === 'bossReveal' && e.entityId === this.revealedBoss?.id) continue
          this.news.hear(e, this.now())
          if (e.type === 'hit') this.flash(e)
          this.hearOfLock(e)
          if (e.type === 'floorChange') this.changeFloor(e.floor)
          else if (e.type === 'bossReveal') this.revealedBoss = { id: e.entityId, maxHp: e.maxHp }
        }
        break
      }
      case MsgType.State: {
        const next = decodeJson<StateMsg>(msg)
        this.changeFloor(next.floor) // guarded: only a DEEPER floor rebuilds the level
        // The HUD floor rides this message, and a replayed State would walk the
        // number back under a map we are no longer allowed to regenerate — map
        // says 3, HUD says 2. Never let the displayed floor go backwards; a fresh
        // run resets it above, in GameStart.
        this.state = { ...next, floor: Math.max(next.floor, this.state.floor) }
        for (const e of this.entities.values()) this.dress(e)
        break
      }
      case MsgType.Inventory: {
        const inv = decodeJson<InventoryMsg>(msg)
        // The host only ships us our own, but guard the slot defensively.
        if (inv.slot === this.slot) this.localInv = inv
        break
      }
      case MsgType.Roster:
        this.roster.hear(decodeJson<RosterMsg>(msg))
        for (const e of this.entities.values()) this.dress(e)
        break
    }
  }

  /** The host tick right now: the newest snapshot's tick carried forward by
   * the local ticks since it landed (snapshots come every few ticks). Used only
   * to count down host-tick deadlines on the HUD, such as a weapon recharge. It
   * stops with the host: no clock runs out in a world that stands still.
   * Undefined before the first snapshot of a run. */
  private hostTickEstimate(): number | undefined {
    if (!this.hostClock) return undefined
    const { tick, at = Infinity } = this.hostClock
    const upTo = Math.min(this.tickCount, this.hostSpokeAt + WAITING_AFTER_TICKS)
    return tick + Math.max(0, upTo - at)
  }

  /** Off the line we cannot know what time it is over there, only what it was. That
   * holds until a snapshot says otherwise, which is a moment after we are let in. */
  private stopHostClock(): void {
    const tick = this.hostTickEstimate()
    if (tick !== undefined) this.hostClock = { tick }
  }

  /** The body may be floors behind, with no card over it to say what happened. */
  private ownDeathNews(): CrewLineNews | undefined {
    const at = this.missedOwnDeathAt
    return at !== undefined && this.tickCount - at < NEWS_TICKS ? { n: -1 - at, text: 'You died while you were away' } : undefined
  }

  /** The line is open and the host's game has stopped talking down it. */
  private waiting(): boolean {
    return this.phase === 'playing' && this.tickCount - this.hostSpokeAt > WAITING_AFTER_TICKS
  }

  /**
   * Rebuild the level for a floor the host has moved to. Layout never crosses
   * the wire, so this one number is the whole map — and rebuilding it wipes the
   * entity set, because those entities belong to the floor we are leaving.
   *
   * Inside a run the floor only ever goes UP (`w.floor++`, systems/missions.ts);
   * a new run arrives as GameStart, and so does a host who had to go back to an
   * older page of the log; both say so there. A floor that comes by any other way
   * and is not strictly deeper than the current one can ONLY be a stale or
   * duplicate delivery, and acting on it regenerates a floor the host has already
   * left and vanishes every entity on screen. Ignore it.
   *
   * A genuinely deeper floor still applies — including a multi-floor jump for a
   * client that missed the events entirely, which is how a snapshot self-heals
   * a client onto the right map.
   */
  private changeFloor(floor: number): void {
    if (floor > this.floor) this.standOn(floor)
  }

  private standOn(floor: number): void {
    this.floor = floor
    this.level = generateLevel(this.seed, floor)
    this.entities.clear()
    this.targets.clear()
    // Whoever sat the last floor out steps out of the lift with the rest. Under a host from
    // before that rule the dead stay dead, and only a new run brings them back. Of the living,
    // the first snapshot from down here says whether they still are.
    if (!this.self?.dead || this.state.out?.includes(this.slot)) {
      this.cameDown = this.self ?? this.cameDown
      this.self = undefined
    }
    this.revealedBoss = this.channel = undefined // ids are recycled: the next boss announces itself
    this.stairLock = false
    this.ackedLock = false
    this.onLevelChange?.(this.level)
  }

  private hearOfLock(e: SimEvent): void {
    if (e.type === 'pickStart' && e.byId === this.selfId) {
      this.channel = { kind: 'lockpick', targetId: e.entityId, ticksLeft: e.ticks, total: e.ticks }
    } else if (e.type === 'pickCancel' && e.byId === this.selfId && e.reason !== 'gone') this.channel = undefined
  }

  /** It is done when the door is seen to be open, by whoever's hands, and not when that
   * is heard: the news is faster, and in between there would be a lock to pick again. */
  private workTheLock(channel: NonNullable<typeof this.channel>): void {
    if (!this.entities.get(channel.targetId)?.door?.locked) this.channel = undefined
    else if (channel.ticksLeft > 1 && !this.waiting()) channel.ticksLeft--
  }

  /** The white flash and the flinch start with the blow's own spark and sound.
   * The snapshots say who is flashing too, but a flash is two ticks and they are
   * three apart: a third of the blows fell between them, more on a bad line, and
   * the rest came after the picture had stopped for the hit. */
  private flash({ targetId, blow }: { targetId: number } & HitNews): void {
    if (blow !== true) return // a burn, or an older host: then the snapshots must do
    this.blowsTold = true
    const body = this.entities.get(targetId)
    if (!body) return
    body.status ??= { stun: 0, sleep: 0, hitFlashUntil: 0, cloakUntil: 0 }
    body.status.hitFlashUntil = this.tickCount + FLASH_TICKS
  }

  private dress(e: Entity): void {
    this.roster.dress(e, this.snapEpoch, this.floor, e.id === this.selfId)
    // The snapshots show a hatch that wants a card, and a card. The host says whose.
    const card = this.state.floor === this.floor ? this.state.keycard : undefined
    if (e.door?.sealKind === 'keycard') e.door.keyId = card
    if (e.pickup && e.archetype === KEYCARD_ARCHETYPE) e.pickup.itemId = card ?? 'keycard'
  }

  /** What this body's hp is counted out of, or 0 when that is not ours to know.
   * A player's own copy keeps its count in applyWireEntity. */
  private fullHp({ id, archetype }: WireEntity): number {
    const revealed = this.revealedBoss
    if (archetype === 'boss') return revealed?.id === id ? revealed.maxHp : 0
    return npcHp(archetype, this.floor) ?? OBJECTS[archetype]?.hp ?? 0
  }

  /** Word for word what we read in the book last time, so it has been at rest since then.
   * Three hundred shelves need not be put up again ten times a second. */
  private standsAsItStood(line: Readonly<WireEntity>, tick: number): boolean {
    const t = this.targets.get(line.id)
    if (t?.line !== line) return false
    // What burns or flashes does so until a moment after the last word of it.
    if (line.statuses?.length || (line.flags & (SnapFlags.HitFlash | SnapFlags.Cloaked)) !== 0) return false
    t.made = tick
    return true
  }

  /** Where we look from: where the host has us, and on a slow line that is some way behind
   * where we have walked to since. The dead look from the friend they watch, or from where
   * they last did. */
  private eyesIn(snap: WireSnapshot): readonly Vec2[] {
    const own = snap.entities.find((we) => we.id === this.selfId && we.archetype === 'player')
    const at = own ? [own, this.self?.pos] : [this.asked && [...this.entities.values()].find((e) => e.playerCtl?.playerId === this.asked!.slot)?.pos]
    const now = at.filter((v) => v !== undefined)
    if (now.length) this.eyes = now.map(({ x, y }) => ({ x, y }))
    return this.eyes
  }

  private applySnapshot(snap: WireSnapshot): void {
    // Snapshots are the host SIMULATING, which means the run has started. If we
    // are still sitting in the lobby, our GameStart/Go was lost and no one will
    // send it again unasked — re-open the handshake retry. Set before the
    // staleness guard below: even a replayed snapshot proves the run is live.
    if (!this.sawSnapshot) {
      this.sawSnapshot = true
      this.syncHelloRetry()
    }
    // A replayed snapshot is a time machine: every entity is restored to where it
    // stood seconds ago, and `reconcile` hauls the PREDICTED avatar back with them
    // (measured at 5.56 tiles). `lastInputSeq` is stale too, so it would re-arm
    // inputs the host has long since consumed. Drop anything not strictly newer —
    // duplicates included — and let the next real snapshot self-heal as before.
    // A snapshot from another run than our GameStart's is stale, whatever its
    // tick says: "play again" restarts the host's ticks at 0, so a late one from
    // the old run would look newer than the first of the new run.
    if (snap.epoch !== this.snapEpoch) {
      // A run of them means our GameStart for the host's current run was lost
      // (it was in flight on a link that died). Ask for the admission again.
      if (this.phase === 'playing' && ++this.epochMisses >= EPOCH_MISSES_BEFORE_HELLO && this.helloBytes) {
        this.epochMisses = 0
        this.queue.queueReliable(this.helloBytes)
      }
      return
    }
    this.epochMisses = 0
    if (this.lastSnapTick >= 0 && !isNewerTick(snap.tick, this.lastSnapTick)) return
    this.lastSnapTick = snap.tick
    this.hostClock = { tick: snap.tick, at: this.tickCount }
    this.changeFloor(snap.floor) // guarded: only a DEEPER floor rebuilds the level
    // The wire carries a u16; `pendingInputs` holds unbounded counter values.
    // Lift before comparing, or every input looks unacked after 36 minutes.
    this.lastAckedSeq = liftAckedSeq(this.inputSeq, snap.lastInputSeq)
    const seen = new Set<number>()
    let own: WireEntity | undefined
    // The book has the whole floor. What no screen shows stays in it: every shelf put up
    // costs a little of every frame.
    const eyes = this.eyesIn(snap)
    for (const line of this.keeper.hang(snap, (l) => eyes.some((at) => within(l, at, ONLINE_WINDOW)))) {
      seen.add(line.id)
      if (this.standsAsItStood(line, snap.tick)) continue
      const we = this.blowsTold ? { ...line, flags: line.flags & ~SnapFlags.HitFlash } : line
      let e = this.entities.get(we.id)
      if (e && e.archetype !== we.archetype) {
        // Late in the evening a number passes from a locker to what falls out of it
        // (badges.ts). It is somebody else, and has not come from where the locker stood.
        this.targets.delete(we.id)
        e = undefined
      }
      const isNew = !e
      const tumbling = e?.playerCtl?.roll
      e = applyWireEntity(e, we, this.tickCount)
      this.dress(e)
      if (isNew) {
        e.pos.x = we.x
        e.pos.y = we.y
        e.prevPos.x = we.x
        e.prevPos.y = we.y
        this.entities.set(we.id, e)
      }
      // The wire says how hurt a body is and never out of what: its archetype
      // knows, or for a boss its entrance does, and until then it has no health
      // here at all. The floor of 1 is because the host never sends the dead,
      // while a body on its last hp can round to a 0 byte.
      const max = this.fullHp(we)
      if (max > 0) e.health = { hp: Math.max(1, Math.round(we.hpPct * max)), max, iframes: 0 }
      // Bind by id AND by "is actually a player". The id reset above closes the
      // known hole; this closes the CLASS of them — every consumer of `self`
      // (renderView's HUD merge, stepSelf, reconcile) assumes a playerCtl, so a
      // mismatched id must leave us unbound rather than piloting the scenery.
      if (we.id === this.selfId && e.playerCtl) {
        this.self = e
        own = we
      } else {
        const prev = this.targets.get(we.id)
        if (e.playerCtl) e.playerCtl.roll = tumble(tumbling, we, prev ?? we, this.tickCount)
        this.targets.set(we.id, {
          x: we.x,
          y: we.y,
          // First sighting: previous == current, so the span is 0 and nothing
          // is projected until a SECOND snapshot has measured a velocity.
          px: prev?.x ?? we.x,
          py: prev?.y ?? we.y,
          t: this.tickCount,
          made: snap.tick,
          line,
          // By the host's clock. By ours, two snapshots the line had bunched up
          // showed a walk at three times its pace.
          span: snap.tick - (prev?.made ?? snap.tick),
        })
      }
    }
    for (const id of this.entities.keys()) {
      if (!seen.has(id)) {
        this.entities.delete(id)
        this.targets.delete(id)
      }
    }
    // Last, for our steps go by where everything else is now.
    if (own) this.reconcile(own, snap.tick)
    // Every living player is in every snapshot (netHost.sendSnapshots, pass 1),
    // and the host takes the dead out of the world. So a snapshot without us is
    // the only word we get. Without it we walked on as a ghost.
    // On new stairs the body is still the one from upstairs: the others may have
    // taken them while this phone was off the air, and its player was not with them.
    this.self ??= this.cameDown
    this.cameDown = undefined
    if (this.self && !seen.has(this.self.id)) {
      if (this.leftAlive) this.missedOwnDeathAt = this.tickCount
      this.self.dead = true
    }
    this.leftAlive = false
  }

  /** The newest of our inputs whose step the host has taken by its tick `hostTick`.
   * It takes one a tick, heard or not: while a letter is late it repeats the last.
   * Counting only what it has heard, we took those steps again on top of its own,
   * a different number of them at every snapshot. */
  private stepsTaken(hostTick: number): number {
    this.delays.push(hostTick - this.lastAckedSeq)
    if (this.delays.length > DELAYS_KEPT) this.delays.shift()
    return Math.max(this.lastAckedSeq, hostTick - Math.min(...this.delays))
  }

  /** Rewind to the authoritative position and replay the inputs still to come. */
  private reconcile(we: WireEntity, hostTick: number): void {
    const { pos } = this.self!
    this.selfAtSnap = { x: we.x, y: we.y }
    const taken = this.stepsTaken(hostTick)
    for (const p of this.pendingInputs) if (p.seq <= taken) this.ackedLock = p.lock
    this.pendingInputs = this.pendingInputs.filter((p) => p.seq > taken)
    const drawn = { ...pos }
    const guess = { x: pos.x - this.lag.x, y: pos.y - this.lag.y }
    pos.x = we.x
    pos.y = we.y
    // Replay from the lock as of the last step taken, not the live one: then a
    // snapshot from before a climb re-predicts the climb instead of hauling us
    // back down, and one from after it never climbs twice.
    this.stairLock = this.ackedLock
    this.stepOutOfWall()
    this.elbows.rewind(this.self!)
    this.ownRoll.told(this.lastAckedSeq, (we.flags & SnapFlags.Rolling) !== 0)
    for (const pending of this.pendingInputs) {
      this.stepSelf(pending.cmd, this.ownRoll.at(pending.seq))
      pending.lock = this.stairLock
    }
    this.ownRoll.show(this.self!, this.inputSeq, this.tickCount)
    const off = Math.hypot(pos.x - guess.x, pos.y - guess.y)
    if (off >= MISGUESS) this.predictionCorrections++
    if (off < WIRE_ROUNDING * 3) Object.assign(pos, guess) // as good as its word, and finer
    const far = Math.hypot(pos.x - drawn.x, pos.y - drawn.y) > SNAP_DIST
    this.lag.x = far ? 0 : drawn.x - pos.x
    this.lag.y = far ? 0 : drawn.y - pos.y
    pos.x += this.lag.x
    pos.y += this.lag.y
  }

  /** Whoever touches a wall is rounded into it by the wire, by a hair, and from
   * inside a wall there is no walking along it. */
  private stepOutOfWall(): void {
    const { pos, radius } = this.self!
    const { x, y } = pos
    for (const [i, j] of NUDGES) {
      if (!circleFits(x + i * WIRE_ROUNDING, y + j * WIRE_ROUNDING, radius, this.blocked)) continue
      pos.x = x + i * WIRE_ROUNDING
      pos.y = y + j * WIRE_ROUNDING
      return
    }
  }

  private catchUp(standing: boolean): void {
    const gap = Math.hypot(this.lag.x, this.lag.y)
    if (gap === 0) return
    const left = 1 - (standing ? Math.min(1, Math.max(CATCH_UP_STANDING, CATCH_UP_LEAST / gap)) : CATCH_UP_WALKING)
    this.lag.x *= left
    this.lag.y *= left
  }

  private blocked = (tx: number, ty: number): boolean => {
    if (isSolidTile(this.level, tx, ty)) return true
    for (const e of this.entities.values()) {
      if (e.door && !e.door.open && Math.floor(e.pos.x) === tx && Math.floor(e.pos.y) === ty) return true
    }
    return false
  }

  /** Whether one could go straight from `a` to `b`. */
  private wayIsClear(a: Vec2, b: Vec2): boolean {
    const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * 4)
    for (let i = 1; i < n; i++)
      if (this.blocked(Math.floor(a.x + ((b.x - a.x) * i) / n), Math.floor(a.y + ((b.y - a.y) * i) / n))) return false
    return true
  }

  private canRoll(): boolean {
    const self = this.self
    return !!self && !self.dead && !self.playerCtl?.downed && !self.playerCtl?.draft && !isMovementLocked(self)
  }

  private stepSelf(cmd: InputCmd, roll?: Heading): void {
    const self = this.self
    // A drafting player stands still on the host; predicting a walk would rubber-band.
    if (!self || self.dead || self.playerCtl?.downed || self.playerCtl?.draft) return
    const held = isMovementLocked(self)
    // As the host has it (movementSystem): you look where you aim, wherever your
    // feet are taking you, and a stick let go leaves you looking where you did.
    if (!held && Math.hypot(cmd.aimX, cmd.aimY) > 0.01) self.facing = Math.atan2(cmd.aimY, cmd.aimX)
    if (!roll && held && !isRolling(self, this.tickCount)) return
    const len = Math.hypot(cmd.moveX, cmd.moveY)
    if (len >= 0.01 || roll) this.walkSelf(self, cmd, len, roll)
    this.elbows.step(self, this.entities.values(), this.seen)
  }

  /** Of whoever is within reach of our elbows. Most of a floor is not. */
  private seen = (id: number): Seen | undefined => {
    const t = this.targets.get(id)
    if (!t || !this.self || !near(this.self.pos, t)) return undefined
    const [x, y] = [t.x - t.px, t.y - t.py]
    const walks = t.span > 0 && Math.hypot(x, y) <= SNAP_DIST
    return { at: t, going: walks ? { x: x / t.span, y: y / t.span } : { x: 0, y: 0 } }
  }

  private walkSelf(self: Entity, cmd: InputCmd, len: number, roll?: Heading): void {
    const norm = len > 1 ? 1 / len : 1
    // Class speeds vary ±1; mispredictions get reconciled. Wading in a bog-tide
    // flood is predicted, though: it is a steady 35% cut, not a blip.
    const wading =
      tideFlooded(this.state.modifier, this.hostTickEstimate() ?? 0) &&
      isLowTile(this.level.tiles[Math.floor(self.pos.y) * this.level.w + Math.floor(self.pos.x)])
    const speed = 4.5 * (wading ? WADE_SPEED : 1)
    // A roll steers itself, at its own speed, through water and all.
    const vx = roll ? roll.x * ROLL_SPEED : cmd.moveX * norm * speed
    const vy = roll ? roll.y * ROLL_SPEED : cmd.moveY * norm * speed
    moveAndCollide(self, vx * SIM_DT, vy * SIM_DT, this.blocked)
    const r = stairStep(this.level, self.pos.x, self.pos.y, this.stairLock)
    this.stairLock = r.locked
    if (r.link) {
      self.pos.x = r.x
      self.pos.y = r.y
      self.prevPos.x = r.x
      self.prevPos.y = r.y
    }
  }

  /** Post `cmd` with every press since the last letter. `lastWord`: nothing may
   * follow it for a long while, so it cannot be left to the lane that loses some. */
  private send(queue: SendQueue, cmd: InputCmd, lastWord = false): void {
    const out: InputCmd = { ...cmd, hotbar: this.pendingHotbar }
    delete out.modSwap
    if (this.pendingModSwap !== undefined) out.modSwap = this.pendingModSwap
    delete out.draftPick
    if (this.pendingDraftPick !== undefined) out.draftPick = this.pendingDraftPick
    const record: InputRecord = { cmd: out, edges: edgeBits(this.pendingEdges), cards: this.cards }
    this.sentRecords.push(record)
    if (this.sentRecords.length > this.inputRedundancy) this.sentRecords.shift()
    const hasPureEdge =
      this.pendingEdges.roll ||
      this.pendingEdges.throwItem ||
      this.pendingHotbar >= 0 ||
      this.pendingModSwap !== undefined ||
      this.pendingDraftPick !== undefined
    if (hasPureEdge) {
      this.sentTaps.push(record)
      if (this.sentTaps.length > MAX_UNACKED_TAPS) this.sentTaps.shift()
    }
    if (hasPureEdge || lastWord) queue.queueReliable(encodeInputBundle([record]))
    queue.queueSnapshot(encodeInputBundle(this.sentRecords, this.keeper.heard))
    this.pendingEdges = { attack: false, interact: false, special: false, roll: false, throwItem: false }
    this.pendingHotbar = -1
    this.pendingModSwap = undefined
    this.pendingDraftPick = undefined
  }

  /** This phone's screen is going dark, and no tick will run until it is lit. Say
   * that the thumbs are off the controls while there is time to say it: left to
   * itself the host waits a second to be sure (LET_GO_TICKS), and that is a long
   * way to walk with nobody looking. */
  letGo(): void {
    const facing = this.sentRecords.at(-1)?.cmd
    if (!this.queue || !facing) return
    this.send(this.queue, { ...emptyInput(), seq: ++this.inputSeq, aimX: facing.aimX, aimY: facing.aimY }, true)
  }

  /** The cards the host has put in front of us, told from any other deal. */
  private deal(): string | undefined {
    const hand = this.state.huds[this.slot]?.draft
    return hand && `${this.runEpoch}:${hand.until}:${hand.deals ?? 0}`
  }

  tick(): void {
    this.tickCount++
    this.watchLink()
    if (this.phase !== 'playing') return

    this.sampling = true
    let cmd: InputCmd
    try {
      cmd = this.localInput.sample()
    } finally {
      this.sampling = false
    }
    if (this.channel) this.workTheLock(this.channel)
    // Up the stairs, news of the new cards can be here before we are. Nobody sees them
    // yet, and a hand is not at rest that has nothing in front of it.
    const dealt = this.state.huds[this.slot]?.draft
    const hand = this.self && dealt
    // Everything pressed at a stopped world would reach the host at once when its
    // phone wakes. We stand where we are, and may look about.
    if (this.waiting()) cmd = { ...emptyInput(), aimX: cmd.aimX, aimY: cmd.aimY }
    else {
      const deal = this.deal()
      const rested = this.hands.feel(this.slot, deal, !hand || cmd.attack || cmd.interact)
      cmd = this.newDeal(this.slot, hand?.deals === undefined ? undefined : hand, cmd, hand && deal)
      if (!rested) cmd = { ...cmd, attack: false, interact: false }
    }
    const cards = cardsMark(hand)
    if (cards !== this.cards) {
      this.cards = cards
      this.pendingEdges.attack = this.pendingEdges.interact = false
      this.pendingDraftPick = undefined
    }
    cmd.seq = ++this.inputSeq
    this.pendingEdges.attack ||= cmd.attack
    this.pendingEdges.interact ||= cmd.interact
    this.pendingEdges.special ||= cmd.special
    this.pendingEdges.roll ||= cmd.roll
    this.pendingEdges.throwItem ||= cmd.throwItem
    // Hotbar/Use are taps that can land on a non-send tick — latch them so the
    // next packet still carries the equip/throw instead of dropping it.
    if (cmd.hotbar >= 0) this.pendingHotbar = cmd.hotbar
    if (cmd.modSwap !== undefined) this.pendingModSwap = cmd.modSwap
    if (cmd.draftPick !== undefined) this.pendingDraftPick = cmd.draftPick

    // Each Input message carries this record and the inputRedundancy-1 before
    // it, on the newest-wins lane (unreliable
    // where the link has one): a lost packet's records ride in the next one, and
    // the host folds each record once by seq. Pure taps (roll, throw, hotbar, mod
    // swap, draft pick) have no held state to re-convey them if more packets than
    // that go missing, so their record also goes on the reliable lane.
    // Setting off, turning, stopping and rolling do not wait their turn: told a
    // tick late, the host walks us a step further than we went.
    const last = this.sentRecords[this.sentRecords.length - 1]?.cmd
    const throwPress = this.pendingEdges.throwItem ? this.ownHands.press(cmd, this.localInv) : undefined
    this.ownHands.did(cmd, this.localInv)
    const urgent = cmd.roll || (cmd.throwItem && !last?.throwItem) || Math.hypot(cmd.moveX - (last?.moveX ?? 0), cmd.moveY - (last?.moveY ?? 0)) > SHARP_TURN
    let press: RollPress | undefined
    if ((urgent || this.tickCount % 2 === 0) && this.queue) {
      press = this.pendingEdges.roll ? 'roll' : throwPress === 'throw' ? undefined : throwPress
      this.send(this.queue, cmd)
    }

    // Predict own movement immediately
    for (const e of this.entities.values()) {
      e.prevPos.x = e.pos.x
      e.prevPos.y = e.pos.y
    }
    const roll = this.ownRoll.step(cmd, this.canRoll() ? press : undefined, this.self?.facing ?? 0)
    if (this.self) {
      const { pos } = this.self
      pos.x -= this.lag.x
      pos.y -= this.lag.y
      const { x, y } = pos
      this.stepSelf(cmd, roll)
      this.catchUp(pos.x === x && pos.y === y)
      pos.x += this.lag.x
      pos.y += this.lag.y
      this.ownRoll.show(this.self, cmd.seq, this.tickCount)
    }
    this.pendingInputs.push({ seq: cmd.seq, cmd, lock: this.stairLock })
    if (this.pendingInputs.length > 60) this.pendingInputs.shift()

    // Everyone else eases toward their snapshot target, projected forward along
    // the velocity the last two snapshots imply so it is not a stale one.
    for (const [id, target] of this.targets) {
      const e = this.entities.get(id)
      if (!e || id === this.selfId) continue
      const stepX = target.x - target.px
      const stepY = target.y - target.py
      const { span } = target
      // A step longer than SNAP_DIST was a TELEPORT (respawn, floor change, a
      // host-side shove), not motion. Inferring a velocity from it would fling
      // the sprite across the room at the speed of the teleport.
      const projectable =
        span > 0 && e.kind !== 'projectile' && Math.hypot(stepX, stepY) <= SNAP_DIST
      let tx = target.x
      let ty = target.y
      if (projectable) {
        const ahead = Math.min(Math.max(0, this.tickCount - target.t), PROJECT_CAP_TICKS)
        tx += (stepX / span) * ahead
        ty += (stepY / span) * ahead
      }
      const dx = tx - e.pos.x
      const dy = ty - e.pos.y
      const far = Math.hypot(dx, dy)
      const went = Math.hypot(stepX, stepY) <= span * LEAP_SPEED && far <= LEAP_DIST
      if (far > SNAP_DIST && !(went && this.wayIsClear(e.pos, { x: tx, y: ty }))) {
        e.pos.x = tx
        e.pos.y = ty
        e.prevPos.x = tx
        e.prevPos.y = ty
      } else {
        const k = (e.kind === 'projectile' ? SMOOTH_PROJECTILE : SMOOTH) * Math.min(1, SNAP_DIST / far)
        e.pos.x += dx * k
        e.pos.y += dy * k
      }
      const seen = this.self && !this.self.dead && this.seen(id)
      if (!seen) continue
      const { x, y } = this.elbows.makeRoom(this.self!, e, seen)
      e.pos.x += x
      e.pos.y += y
    }
  }

  peekView(): RenderView {
    return this.viewWith([])
  }

  renderView(): RenderView {
    // One batch per tick, as on a host. Frames outrun ticks, and every consumer
    // of `events` (toasts, sparks, sound) reads a tick's events once, so a batch
    // handed to a second frame of the same tick was never seen by any of them.
    // An input source that calls this mid-tick is not the frame: it gets none.
    if (this.sampling || this.tickCount === this.eventsTick) return this.viewWith([])
    this.eventsTick = this.tickCount
    const { events, missed } = this.news.tell(this.now(), this.selfId)
    return missed.length ? { ...this.viewWith(events), missed } : this.viewWith(events)
  }

  private viewWith(events: SimEvent[]): RenderView {
    const hud = this.state.huds[this.slot]
    // `playerCtl` is CHECKED, not asserted: rendering must never be the thing
    // that throws. It is the last frame of the session if it does.
    if (this.self?.playerCtl && hud) {
      // Surface host-tracked HUD numbers on our local entity for the HUD widget
      this.self.playerCtl.cash = hud.cash
      this.self.playerCtl.abilityCooldown = hud.abilityCd
      if (hud.draft) this.self.playerCtl.draft = hud.draft
      else delete this.self.playerCtl.draft
      this.self.playerCtl.channel = this.channel
      if (this.self.combat) this.self.combat.weapon = hud.weapon
      else this.self.combat = { weapon: hud.weapon, cooldown: 0 }
    }
    // What a teammate has in their pocket, for the card a tap on them opens, and the
    // hand they are still holding, for whoever wonders why they stand there.
    for (const { playerCtl } of this.entities.values()) {
      if (!playerCtl || playerCtl.playerId === this.slot) continue
      const theirs = this.state.huds[playerCtl.playerId]
      playerCtl.cash = theirs?.cash ?? 0
      if (theirs?.draft) playerCtl.draft = theirs.draft
      else delete playerCtl.draft
    }
    // Our OWN player carries the FULL authoritative inventory the host streams us
    // (slots / activeSlot / per-weapon mods / ammo) so weapon switching, item use
    // and mod badges all work as a joiner. Until that first inventory arrives, fall
    // back to the HUD bandage/canister summary so nothing phantom-floods the hotbar.
    if (this.self?.playerCtl) {
      const ld = (this.self.loadout ??= { inventory: [], activeSlot: -1 })
      if (this.localInv) {
        ld.inventory = this.localInv.inventory
        ld.activeSlot = this.localInv.activeSlot
        if (this.self.combat) this.self.combat.weapon = this.localInv.weapon
        else this.self.combat = { weapon: this.localInv.weapon, cooldown: 0 }
      } else if (hud) {
        // `hud.bandages` is NOT read here any more. Bandages were culled, so
        // synthesizing `{ itemId: 'bandage' }` from that count would put an item
        // in the joiner's hotbar that no longer exists in any registry — inert,
        // unusable, and labelled with its raw id because no name lookup resolves
        // it. The count itself stays on the wire (see StateMsg.huds); it is the
        // total carried-item tally, not a bandage tally, and dropping the FIELD
        // would change the shape of a message an older host still sends.
        ld.inventory = hud.canister ? [{ itemId: 'canister', qty: 1 }] : []
      }
    }
    const missionText =
      this.phase === 'reconnecting'
        ? this.lineWords()
        : this.phase === 'ended' && this.departure === 'host-left'
          ? 'The host left the game'
          : this.phase === 'rejected'
            ? this.rejectReason
            : this.phase === 'ended' && this.selfId >= 0
              ? LINK_COPY[this.transport.medium].lost
              : this.state.missionText
    const hour = this.hostTickEstimate()
    return {
      entities: [...this.entities.values()],
      events,
      tick: this.tickCount,
      runEpoch: this.runEpoch,
      level: this.level ?? emptyLevel(),
      floor: this.state.floor,
      missionText,
      ...(this.waiting() ? { waiting: HOST_AWAY } : {}),
      startedOver: this.startedOver,
      crewNews: this.ownDeathNews() ?? crewNewsLine(this.state.crew, this.slot),
      gone: this.state.gone,
      restless: this.hands.restless([[this.slot, this.deal()]]),
      ...(hud?.draft && hud.draft.deals === undefined ? { noNewDeal: true } : {}),
      // Ids are handed out again on the next floor, half a second before the news is.
      sealKeys: this.state.floor === this.floor ? this.state.sealKeys : undefined,
      missionComplete: this.state.missionComplete,
      missionTargetId: this.state.missionTargetId,
      gameOver: this.state.gameOver,
      alert: this.state.alert,
      lockdown: this.state.lockdown,
      bloom: this.state.bloom,
      // The state message trails a floor change by up to half a second, and every
      // floor starts calm: the last floor's alarm says nothing about this one.
      alarm: this.state.floor === this.floor ? this.state.alarm : 0,
      mode: this.state.mode,
      revivesLeft: this.state.revivesLeft,
      out: this.state.out,
      went: this.state.went,
      simTick: hour ?? 0,
      snapshot: { tick: this.lastSnapTick, at: this.atSnap },
      ...(this.state.modifier && hour !== undefined ? { modifier: modifierView(this.state.modifier, hour) } : {}),
      self: this.self,
      fallLeft: this.self?.playerCtl?.downed && typeof hud?.fallEnds === 'number' && hour !== undefined ? hud.fallEnds - hour : undefined,
    }
  }
}

/** What a friend knows of a run before the host has told them anything. */
const nothingSaid = (floor: number): StateMsg => ({ floor, missionText: '', missionComplete: false, gameOver: false, alarm: 0, huds: {} })

let cachedEmpty: Level | null = null
const emptyLevel = (): Level => {
  if (!cachedEmpty) {
    cachedEmpty = {
      w: 1,
      h: 1,
      tiles: new Uint8Array(1),
      solid: new Uint8Array(1),
      buildings: [],
      spawn: { x: 0.5, y: 0.5 },
      exit: { x: 0, y: 0 },
    }
  }
  return cachedEmpty
}
