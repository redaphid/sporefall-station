import { SITE_ORIGIN } from '../../app/version'
import { workerOrigin } from '../../app/workerOrigin'
import type { PeerId, Transport, TransportEvent } from '../types'
import { Pace } from './pace'
import { CLOSE_BACK_SOON, CLOSE_REJECTED, decodeAddressed, encodeAddressed, MURMUR, MURMUR_BACK, newCaller, parseControl, type WsHostCommand } from './wsWire'

/** The slice of the browser WebSocket API this transport uses — narrowed so tests
 * can inject a fake socket without a DOM. The real `WebSocket` structurally
 * satisfies it. */
export interface WsLike {
  binaryType: string
  readonly readyState: number
  send(data: ArrayBufferView | ArrayBuffer | string): void
  close(code?: number, reason?: string): void
  onopen: ((ev: unknown) => void) | null
  onmessage: ((ev: { data: unknown }) => void) | null
  onclose: ((ev: { code?: number; reason?: string }) => void) | null
  onerror: ((ev: unknown) => void) | null
}

/** WebSocket.OPEN. */
const OPEN = 1

/** Waits before each new try at a line that broke. The last one repeats. */
export const REDIAL_MS: readonly number[] = [250, 500, 1000, 2000, 5000]

/** A dial that has not come through by now is hung up and tried again: a phone
 * between two networks can wait minutes on a call that will never connect. */
const DIAL_MS = 10_000

/** A host whose line broke off gets this long to come back before its room is told
 * they left: time to take a call. It dials again within seconds of having a network; a
 * phone that was switched off never does, and nobody should sit and wait for that. */
export const HOST_AWAY_MS = 60_000

/** A host is told that the code opens nothing once it has not for this long. Most
 * lines are back sooner. */
export const ROOM_SHUT_MS = 2000

/** How often each end murmurs on its line. Networks take down a silent one after
 * some minutes, and a relay that stops murmuring back is not there any more. */
export const MURMUR_MS = 25_000

/**
 * WebSocket transport: dials the RoomDO relay (a Cloudflare Worker Durable
 * Object) and speaks the wire format in wsWire.ts. It mirrors
 * BroadcastChannelTransport's contract exactly — a client sees a single peer
 * named 'host'; a host sees each client by its relay-assigned peer id — so
 * NetHost/NetClientSession are transport-agnostic.
 *
 * `baseUrl` is the relay origin+path WITHOUT the room, e.g. `wss://host/ws`; the
 * room and `?role` are appended on start(). `makeSocket` is injectable for tests.
 *
 * A host whose line breaks dials its own room again, by itself and for as long as it
 * hosts: nobody can do that for it, and an empty lobby would never notice. A client
 * comes back when somebody asks it to (`reconnect`), and gives a host who broke off
 * `HOST_AWAY_MS` before it says that they left.
 */
export class WsTransport implements Transport {
  // A real network link — no BLE MTU. Framing still chunks to this, so keep it
  // comfortably above a full snapshot to avoid needless fragmentation.
  readonly medium = 'online'
  readonly maxPacket = 65536

  private socket: WsLike | null = null
  private handlers = new Set<(e: TransportEvent) => void>()
  private connected = new Set<PeerId>()
  private stopping = false
  /** This client has been in a room with its host before. The relay's 'nohost'
   * then means the host left, not that it has yet to arrive. */
  private metHost = false
  /** Since when the relay has had no host for us, on the wall clock. A host who
   * closed the door is not away, they left. */
  private hostAwaySince: number | null = null
  private hostAwayTimer: ReturnType<typeof setTimeout> | undefined
  /** The minute is up. So many echoes yet, and all that was said before is read. */
  private lastWord = 0
  /** Host: when to say that the room is shut, and whether we have. */
  private shutTimer: ReturnType<typeof setTimeout> | undefined
  private shut = false
  private murmur: ReturnType<typeof setInterval> | undefined
  /** Murmurs of ours since the line last carried anything our way. Counted only on
   * a relay that has answered one: an older one never does. */
  private unanswered: number | null = null
  /** Host: how far behind this line is, who waits for it, and whether the round that
   * is leaving has its murmur coming. */
  private pace = new Pace(() => {})
  private waiting = new Set<() => void>()
  private rounded = false

  constructor(
    readonly role: 'host' | 'client',
    private room: string,
    private baseUrl: string,
    private makeSocket: (url: string) => WsLike = (url) => new WebSocket(url) as unknown as WsLike,
    /** What we call ourselves at the door (wsWire.ts). A host who comes back for its
     * room gives the name it had there. */
    private caller = newCaller(),
  ) {}

  private url(): string {
    const base = this.baseUrl.replace(/\/$/, '')
    return `${base}/${encodeURIComponent(this.room)}?role=${this.role}&caller=${this.caller}`
  }

  async start(): Promise<void> {
    this.stopping = false
    await this.open()
  }

  /** Open the socket and wait for the relay to accept the upgrade (onopen). Peer
   * connections are then announced asynchronously by control frames. */
  private open(limitMs?: number): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const sock = this.makeSocket(this.url())
      sock.binaryType = 'arraybuffer'
      this.socket = sock
      let opened = false
      const limit = limitMs === undefined ? undefined : setTimeout(() => sock.close(), limitMs)
      sock.onopen = () => {
        opened = true
        clearTimeout(limit)
        if (this.socket === sock) this.startMurmur(sock)
        resolve()
      }
      // A socket replaced by reconnect() closes AFTER its successor opened.
      // Its late close or stray frame must not touch the new link.
      const current = (): boolean => this.socket === sock
      sock.onmessage = (ev) => {
        if (current()) this.onMessage(ev.data)
      }
      sock.onclose = (ev) => {
        clearTimeout(limit)
        // A close before onopen means the upgrade itself failed.
        if (!opened) reject(new Error(`can't reach the online server (closed with code ${ev.code ?? '?'})`))
        if (current()) this.onClose(opened, ev.code)
      }
      sock.onerror = () => {
        if (!opened) reject(new Error("can't reach the online server"))
      }
    })
  }

  private onMessage(data: unknown): void {
    if (this.unanswered !== null) this.unanswered = 0
    if (typeof data === 'string') {
      this.onControl(data)
      return
    }
    // Binary: a data frame. Client frames are bare payloads addressed to 'host';
    // host frames are peer-addressed and must be un-wrapped.
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : (data as Uint8Array)
    if (this.role === 'client') {
      if (this.connected.has('host')) this.emit({ type: 'data', peer: 'host', bytes })
      return
    }
    const { id, payload } = decodeAddressed(bytes)
    if (this.connected.has(id)) this.emit({ type: 'data', peer: id, bytes: payload })
  }

  private onControl(text: string): void {
    if (text === MURMUR_BACK) {
      this.unanswered = 0
      this.pace.echo(performance.now())
      if (this.lastWord > 0 && --this.lastWord === 0) this.missHost(true)
      const waiting = [...this.waiting]
      this.waiting.clear()
      for (const again of waiting) again()
      return
    }
    const msg = parseControl(text)
    if (!msg) return
    switch (msg.t) {
      case 'host+':
        if (this.role !== 'client') break
        this.metHost = true
        this.hostAwaySince = null
        this.stopWaiting()
        if (!this.connected.has('host')) {
          this.connected.add('host')
          this.emit({ type: 'peerConnected', peer: 'host' })
        }
        break
      case 'host-':
        // A door closed on purpose ('remote') is a goodbye. A line that broke off is not.
        if (this.role === 'client' && this.connected.delete('host')) this.missHost(msg.reason === 'remote')
        break
      case 'nohost':
        // Back in a room without its host. Before we ever met them, they have yet to come.
        if (this.role === 'client' && this.metHost) this.missHost(msg.left === true)
        break
      case 'peer+':
        if (this.role === 'host' && !this.connected.has(msg.id)) {
          this.connected.add(msg.id)
          this.emit({ type: 'peerConnected', peer: msg.id })
        }
        break
      case 'peer-':
        if (this.role === 'host' && this.connected.delete(msg.id)) {
          this.emit({ type: 'peerDisconnected', peer: msg.id, reason: msg.reason })
        }
        break
    }
  }

  /** The relay is there and the host is not. For good, or until their time is up. */
  private missHost(forGood: boolean): void {
    const since = (this.hostAwaySince ??= Date.now())
    this.stopWaiting()
    const left = HOST_AWAY_MS - (Date.now() - since)
    if (forGood || left <= 0) {
      this.emit({ type: 'peerDisconnected', peer: 'host', reason: 'left' })
      return
    }
    this.hostAwayTimer = setTimeout(() => this.minuteIsUp(), left)
    // Does this relay echo? Better to know by then.
    if (this.unanswered === null) this.pace.murmur(performance.now())
    this.emit({ type: 'peerDisconnected', peer: 'host', reason: 'away' })
  }

  /** A phone that wakes hears its alarms before it opens its post, and the host may
   * have been back since long ago: it says so in there. The relay answers in its turn,
   * so once it has, all of that is read. A line that has died is found out by the
   * murmurs, and an older relay never answers. */
  private minuteIsUp(): void {
    if (this.unanswered === null) return this.missHost(true)
    this.pace.murmur(performance.now())
    this.lastWord = this.pace.waiting
  }

  private stopWaiting(): void {
    clearTimeout(this.hostAwayTimer)
    this.hostAwayTimer = undefined
    this.lastWord = 0
  }

  /** The relay socket dropped: every peer we were routing through it is gone. A
   * caller-initiated stop() reports 'local', a host who turned us away 'remote';
   * anything else is an 'error' drop. */
  private onClose(opened: boolean, code?: number): void {
    const reason = this.stopping ? 'local' : code === CLOSE_REJECTED ? 'remote' : 'error'
    this.socket = null
    clearInterval(this.murmur)
    const lost = [...this.connected]
    this.connected.clear()
    // We were told the host is away. Nobody can tell from here if that still holds: now
    // it is our own line. The next one will.
    if (this.hostAwayTimer !== undefined) lost.push('host')
    this.stopWaiting()
    for (const peer of lost) this.emit({ type: 'peerDisconnected', peer, reason })
    if (!opened || this.stopping) return
    if (this.role === 'host') this.shutTimer = setTimeout(() => this.setShut(true), ROOM_SHUT_MS)
    // A guest who has been told of a host is told of the loss, and calls again as they
    // see fit. One who has not waits for a word that would now never come.
    else if (this.metHost) return
    void this.comeBack()
  }

  private setShut(shut: boolean): void {
    clearTimeout(this.shutTimer)
    if (this.shut === shut) return
    this.shut = shut
    this.emit({ type: 'room', open: !shut })
  }

  /** Dial the room until it answers. A relay that still counts our old line
   * knows us by name and puts that one away. */
  private async comeBack(): Promise<void> {
    for (let i = 0; ; i++) {
      await new Promise((r) => setTimeout(r, REDIAL_MS[Math.min(i, REDIAL_MS.length - 1)]))
      if (this.stopping || this.socket) return
      try {
        await this.open(DIAL_MS)
        this.setShut(false)
        return
      } catch {
        // no network yet: try again
      }
    }
  }

  private startMurmur(sock: WsLike): void {
    clearInterval(this.murmur)
    this.unanswered = null
    this.pace = new Pace(() => sock.send(MURMUR))
    this.waiting.clear()
    // Nothing else is on the line yet: how far is it?
    if (this.role === 'host') this.pace.murmur(performance.now())
    let last = Date.now()
    this.murmur = setInterval(() => {
      const now = Date.now()
      // In a pocket we sleep, and the answer lies unread. That was not the relay's silence.
      const slept = now - last > MURMUR_MS * 1.5
      last = now
      if (this.socket !== sock || sock.readyState !== OPEN) return
      if (slept && this.unanswered !== null) this.unanswered = 0
      // It used to answer. This line is dead, whatever the socket says: leave it.
      if (this.unanswered !== null && ++this.unanswered > 2) {
        this.leaveLine(sock)
        return
      }
      this.pace.murmur(performance.now())
    }, MURMUR_MS)
  }

  /** All the friends on the relay share the host's one line to it, so they wait
   * together, and get the same round when it is clear. */
  mayShow(_peer: PeerId, again: () => void): boolean {
    const sock = this.socket
    if (this.role !== 'host' || sock?.readyState !== OPEN) return true
    if (!this.pace.mayGo(performance.now())) {
      this.waiting.add(again)
      return false
    }
    if (!this.rounded) {
      this.rounded = true
      queueMicrotask(() => {
        this.rounded = false
        if (this.socket === sock && sock.readyState === OPEN) this.pace.murmur(performance.now())
      })
    }
    return true
  }

  /** Give up a line that no longer answers. Its own close may be minutes away, or
   * never come, so it is not waited for. */
  private leaveLine(sock: WsLike): void {
    this.onClose(true)
    try {
      sock.close(CLOSE_BACK_SOON)
    } catch {
      /* already closing */
    }
  }

  async sendPacket(peer: PeerId, bytes: Uint8Array): Promise<void> {
    const sock = this.socket
    if (!sock || sock.readyState !== OPEN) throw new Error('ws not open')
    if (!this.connected.has(peer)) throw new Error(`peer ${peer} not connected`)
    // Client → relay: bare payload (the relay knows it's for the host).
    // Host → relay: prefix the target client's id so the relay can route it.
    sock.send(this.role === 'client' ? bytes : encodeAddressed(peer, bytes))
  }

  /** Ask the relay to close a refused client's socket (see WsHostCommand). */
  async drop(peer: PeerId): Promise<void> {
    if (this.role !== 'host') return
    const sock = this.socket
    if (!sock || sock.readyState !== OPEN) return
    sock.send(JSON.stringify({ t: 'drop', id: peer } satisfies WsHostCommand))
  }

  async reconnect(asNew = false): Promise<void> {
    if (this.role !== 'client') throw new Error('host transports come back by themselves')
    if (asNew) this.caller = newCaller()
    // Our line is fine, it is the host who is missing. They will be announced on it.
    if (this.hostAwayTimer !== undefined && this.socket?.readyState === OPEN) return
    // A fresh socket is a fresh relay connection; the host sees us go and come. Go to
    // come back, that is: a plain close is a goodbye, and the host would let go of a
    // direct link that has nothing wrong with it. Under a new name, that is what it is.
    try {
      if (asNew) this.socket?.close()
      else this.socket?.close(CLOSE_BACK_SOON)
    } catch {
      /* already closing */
    }
    this.connected.clear()
    this.socket = null
    clearInterval(this.murmur)
    this.stopWaiting()
    await this.open(DIAL_MS)
  }

  stepOut(): void {
    this.hangUp(CLOSE_BACK_SOON)
  }

  private hangUp(code: number, why?: string): void {
    this.stopping = true
    clearInterval(this.murmur)
    clearTimeout(this.shutTimer)
    this.stopWaiting()
    try {
      this.socket?.close(code, why)
    } catch {
      /* already closing */
    }
  }

  async stop(): Promise<void> {
    this.hangUp(1000, 'client stop')
    // If the socket never opened / already closed, onClose won't fire — flush now.
    if (this.socket === null && this.connected.size > 0) {
      for (const peer of this.connected) this.emit({ type: 'peerDisconnected', peer, reason: 'local' })
      this.connected.clear()
    }
  }

  on(handler: (e: TransportEvent) => void): () => void {
    this.handlers.add(handler)
    return () => this.handlers.delete(handler)
  }

  peers(): PeerId[] {
    return [...this.connected]
  }

  private emit(e: TransportEvent): void {
    for (const h of this.handlers) h(e)
  }
}

/** Resolve the relay base URL (Worker origin + `/ws`) for the current page.
 * Same-origin when served by the Worker; the site the bundle was built for
 * inside the native shell (see workerOrigin.ts); overridable via `?ws=` (dev
 * pointing at `wrangler dev`) or a `VITE_WS_URL` build-time default. */
export const resolveWsBaseUrl = (search = '', origin = location.origin, siteOrigin = SITE_ORIGIN): string => {
  const override = new URLSearchParams(search).get('ws')
  if (override) return override
  const envUrl = (import.meta.env?.VITE_WS_URL as string | undefined) ?? ''
  if (envUrl) return envUrl.replace(/\/$/, '')
  return `${workerOrigin(origin, siteOrigin).replace(/^http/, 'ws')}/ws`
}
