import { frameMessage } from '../framing/chunkedStream'
import type { PeerId, Transport } from '../types'

/**
 * Reliable messages that may go back-to-back before a waiting snapshot gets a
 * turn.
 *
 * Strict reliable-first priority reads as obviously correct and is a trap once
 * the link is OVERSUBSCRIBED — which an 8-player BLE run always is. At the
 * 20-byte MTU floor a 48-entity snapshot is 25 packets, and the host fans one
 * out per peer every 3 ticks on top of 2Hz StateMsg broadcasts; the reliable
 * lane alone outruns the radio. With strict priority `takeNext` then never
 * reaches the snapshot slot at all: control traffic flows perfectly while every
 * client's world FREEZES — the worst failure mode there is, because the game
 * still looks connected. (Measured: 0 snapshots delivered across 60 ticks of
 * sustained reliable traffic — see netScale.test.ts.)
 *
 * Interleaving costs the reliable lane nothing it is promised: reliable is
 * still never dropped and never reordered *relative to other reliable
 * messages*. A snapshot is merely allowed to slot in between two of them. The
 * burst is wide enough that the Welcome/GameStart/Go handshake (3 messages,
 * queued together before any snapshot exists) still goes out contiguously.
 */
const RELIABLE_BURST = 4

/** Folds a message into the one waiting ahead of it, or null to leave both. */
export type Join = (waiting: Uint8Array, next: Uint8Array) => Uint8Array | null

/**
 * The longest message a join may build. A packet costs the link the same full or
 * half empty, and one tick's events fill about half of one, so a backlog that
 * travels together clears in fewer packets.
 *
 * Why 1000: the crowded hall of earshot.slowLink.test.ts, 20 events a second for
 * 90 s between two tabs (one 244-byte packet in flight, 50 ms each):
 *
 *   batch   worst event delay       snapshots a second
 *   none    776 ticks               2.8
 *   480     53 ticks, still rising  2.3
 *   1000    18 ticks, steady        2.8
 *
 * Twice the events fill the link with bytes alone, and no batch helps. On a
 * phone's Bluetooth (180 bytes; 30 or 15 ms a packet, both guesses that nobody
 * has timed) less waits, so less joins.
 */
export const JOINED_MAX = 1000
/**
 * And never more than this many of the link's own packets, since a waiting
 * snapshot sits out the whole batch. At the 20-byte MTU floor a flat 1000 bytes
 * halved the same hall's snapshots (60 a minute down to 31). Five packets there
 * hold about one tick's events, so little joins and no snapshot waits longer.
 */
const JOINED_PACKETS = 5
/** Less the two bytes frameMessage puts in front. */
const joinedMax = (maxPacket: number): number => Math.min(JOINED_MAX, JOINED_PACKETS * maxPacket - 2)

/**
 * Two-lane send queue per peer:
 * - reliable FIFO: never dropped (events, lobby, control)
 * - snapshot slot (capacity 1): a newer snapshot REPLACES a stale queued one
 * One packet in flight at a time; awaiting the transport's sendPacket paces us
 * to the link's real throughput, so the BLE stack can never be flooded.
 */
export class SendQueue {
  private reliable: Uint8Array[] = []
  private snapshotSlot: Uint8Array | null = null
  private inflight = false
  private snapshotInflight = false
  private stopped = false
  /** The line has no room for the waiting snapshot yet, and says when it has. */
  private held = false
  private readonly again = (): void => {
    this.held = false
    if (this.snapshotSlot !== null && this.wentFast(this.snapshotSlot)) this.snapshotSlot = null
    else if (!this.held) void this.pump()
  }
  /** The goodbye is said, and asks for no room. */
  private last = false
  /** Stale-snapshot replacements in a row — backpressure signal. */
  overwrites = 0

  constructor(
    private transport: Transport,
    private peer: PeerId,
    private onFatal: (err: unknown) => void,
  ) {}

  /** With `join`, the message may ride in the last one waiting instead of
   * behind it. One already being sent is off the queue and never touched. */
  queueReliable(msg: Uint8Array, join?: Join): void {
    const joined = join && this.joinTail(msg, join)
    if (joined) this.reliable[this.reliable.length - 1] = joined
    else this.reliable.push(msg)
    void this.pump()
  }

  /** A goodbye. What waits for a line with no room is not worth waiting for any more: the
   * goodbye goes past it, room or not, and in this very breath, for there may be no other. */
  lastWord(msg: Uint8Array): void {
    this.last = true
    if (this.full) {
      this.reliable.length = 0
      this.snapshotSlot = null
    }
    this.queueReliable(msg)
  }

  private joinTail(msg: Uint8Array, join: Join): Uint8Array | null {
    const tail = this.reliable.at(-1)
    const max = joinedMax(this.transport.maxPacket)
    if (!tail || tail.length >= max || msg.length >= max) return null
    const joined = join(tail, msg)
    return joined && joined.length <= max ? joined : null
  }

  /** Newest-wins state (snapshots, input bundles): a datagram where the
   * transport has an unreliable lane, else the capacity-1 slot. Either way the
   * one still waiting is never sent. */
  queueSnapshot(msg: Uint8Array): void {
    if (this.wentFast(msg)) {
      this.snapshotSlot = null
      return
    }
    if (this.snapshotSlot !== null) this.overwrites++
    else this.overwrites = 0
    this.snapshotSlot = msg
    if (!this.held) void this.pump()
  }

  /** Past whatever waits in the other lane, if there is a fast one and it has room. */
  private wentFast(msg: Uint8Array): boolean {
    const went = !this.stopped && this.transport.sendDatagram?.(this.peer, msg, this.again)
    this.held = went === 'held'
    return went === true
  }

  /** The last snapshot has yet to leave, and the next will take its place. */
  get snapshotWaiting(): boolean {
    return this.snapshotSlot !== null
  }

  /** The last snapshot is still here, all of it or some: the line is slower than
   * they are made. */
  get snapshotUnderway(): boolean {
    return this.snapshotSlot !== null || this.snapshotInflight
  }

  /** A round-trip probe (Ping/Pong): a lost one is only a missing sample, so it
   * rides the unreliable lane where there is one and never waits on a resend. */
  queueProbe(msg: Uint8Array): void {
    if (!this.stopped && this.transport.sendDatagram?.(this.peer, msg) === true) return
    this.queueReliable(msg)
  }

  stop(): void {
    this.stopped = true
    this.reliable.length = 0
    this.snapshotSlot = null
    this.settleFlushed()
  }

  /** Reliable messages sent since the snapshot lane last had a turn. */
  private reliableRun = 0

  private takeNext(): Uint8Array | null {
    this.snapshotInflight = false
    this.full = !this.last && this.transport.hasRoom?.(this.peer, this.onward) === false
    if (this.full) return null
    const due = this.reliable.length === 0 || this.reliableRun >= RELIABLE_BURST
    if (due && this.snapshotSlot !== null && this.mayShow()) {
      const s = this.snapshotSlot
      this.snapshotSlot = null
      this.snapshotInflight = true
      this.reliableRun = 0
      return s
    }
    // News never waits for a picture that has to.
    const news = this.reliable.shift()
    this.reliableRun = news ? this.reliableRun + 1 : 0
    return news ?? null
  }

  private mayShow(): boolean {
    this.held ||= this.transport.mayShow?.(this.peer, this.again) === false
    return !this.held
  }

  /** The line has no room for anything, and says when it has. */
  private full = false
  private readonly onward = (): void => void this.pump()

  private async pump(): Promise<void> {
    if (this.inflight || this.stopped) return
    this.inflight = true
    try {
      for (let msg = this.takeNext(); msg !== null; msg = this.takeNext()) {
        let packets: Uint8Array[]
        try {
          packets = frameMessage(msg, this.transport.maxPacket)
        } catch {
          // An unframeable message (oversized past MAX_MESSAGE_BYTES) must cost
          // only ITSELF. `pump` is started as `void this.pump()`, so a throw
          // escaping here becomes an unhandled promise rejection AND abandons
          // every message still queued behind it — the peer goes quiet with the
          // transport still up, which is the one failure mode this queue exists
          // to prevent. Drop the bad message and keep serving.
          continue
        }
        for (const packet of packets) {
          if (this.stopped) return
          try {
            await this.transport.sendPacket(this.peer, packet)
          } catch {
            // One retry after a beat; a second failure is a dead link.
            await new Promise((r) => setTimeout(r, 50))
            try {
              await this.transport.sendPacket(this.peer, packet)
            } catch (err) {
              this.stop()
              this.onFatal(err)
              return
            }
          }
        }
      }
    } finally {
      this.inflight = false
      this.settleFlushed()
    }
    // A message may have arrived while we were finishing the last packet.
    if (!this.stopped && !this.full && (this.reliable.length > 0 || (this.snapshotSlot !== null && !this.held))) void this.pump()
  }

  private flushWaiters: (() => void)[] = []

  private idle(): boolean {
    return this.stopped || (!this.inflight && this.reliable.length === 0 && (this.snapshotSlot === null || this.held))
  }

  private settleFlushed(): void {
    if (!this.idle()) return
    const waiters = this.flushWaiters
    this.flushWaiters = []
    for (const w of waiters) w()
  }

  /** Resolves once everything queued so far has gone to the transport, but for a
   * snapshot the line has no room for, or the queue stopped. A host leaving on
   * purpose waits on this so its goodbye is on the radio before the transport goes
   * down. */
  flushed(): Promise<void> {
    if (this.idle()) return Promise.resolve()
    return new Promise((resolve) => this.flushWaiters.push(resolve))
  }
}
