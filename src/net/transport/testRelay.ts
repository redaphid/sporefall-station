import { admit, CLOSE_REPLACED, type Conn, planClose, planFrame, planOpen } from '../../worker/roomRelay'
import type { WsLike } from './wsTransport'
import { CALLER_RE, goodbyeOrBroken, MURMUR, MURMUR_BACK } from './wsWire'

// In-memory relay harness: fake sockets wired through the SAME pure planner the
// Durable Object uses (roomRelay.ts). This exercises the full WsTransport <-> relay
// loop deterministically, no workerd. The real DO adapter is covered by e2e.

const CONNECTING = 0
export const OPEN = 1
export const CLOSED = 3

export class FakeSocket implements WsLike {
  binaryType = 'blob'
  readyState = CONNECTING
  onopen: ((ev: unknown) => void) | null = null
  onmessage: ((ev: { data: unknown }) => void) | null = null
  onclose: ((ev: { code?: number; reason?: string }) => void) | null = null
  onerror: ((ev: unknown) => void) | null = null
  constructor(
    readonly url: string,
    private hub: Hub,
  ) {}
  send(data: ArrayBufferView | ArrayBuffer | string): void {
    this.hub.onSend(this, data)
  }
  close(code?: number, reason?: string): void {
    if (this.readyState === CLOSED) return
    this.readyState = CLOSED
    this.hub.onClose(this, code)
    this.onclose?.({ code, reason })
  }
  /** Gone, with the relay none the wiser. */
  fall(code = 1006): void {
    if (this.readyState === CLOSED) return
    this.readyState = CLOSED
    this.onclose?.({ code })
  }
}

export class Hub {
  private conns = new Map<FakeSocket, Conn>()
  private seq = 0
  private hostLeft = false
  /** Callers by name, in the order they first dialled. The real relay takes a digest,
   * which outlives it just the same. */
  private callers: string[] = []
  /** Nobody gets through at the moment, or nobody in that role. */
  down: boolean | 'host' | 'client' = false
  /** Lines stay open and carry nothing, in either direction. */
  deaf = false
  /** A bad road for guests: how long a dial takes, and every word to them after it. */
  slow = { dialMs: 0, wordMs: 0 }
  /** The host's line: what it carries, how far the relay is each way, and until when
   * it carries nothing at all. */
  up = { kbit: Infinity, ms: 0, backMs: 0, stuckUntil: 0 }
  private upFreeAt = 0
  /** Every dial so far, for tests that count them. */
  dials: string[] = []

  /** One-way delay of every relayed frame, in ms. 0 delivers on a microtask.
   * Frames stay in order, as on one TCP connection.
   * `old`: a relay from before callers had names. */
  constructor(
    readonly latencyMs = 0,
    public old = false,
  ) {}

  /** The makeSocket factory handed to each transport. Parses ?role, registers the
   * connection, then (async, like a real upgrade) opens it and fans out planOpen. */
  connect = (url: string): WsLike => {
    const sock = new FakeSocket(url, this)
    this.dials.push(url)
    const query = new URL(url).searchParams
    const role = query.get('role') === 'host' ? 'host' : 'client'
    const said = query.get('caller') ?? ''
    const caller = !this.old && CALLER_RE.test(said) ? said : undefined
    const conn: Conn = { conn: `k${++this.seq}`, role, clientId: role === 'client' ? this.peerIdOf(caller) : undefined, caller }
    const later = (then: () => void, ms: number): void => void (role === 'client' && ms > 0 ? setTimeout(then, ms) : queueMicrotask(then))
    later(() => {
      if (sock.readyState === CLOSED) return
      const admission = this.down === true || this.down === role ? { ok: false as const } : admit(this.state(), role, caller)
      if (!admission.ok) {
        sock.fall()
        return
      }
      if (admission.instead) {
        const before = this.find(admission.instead)!
        this.conns.delete(before)
        queueMicrotask(() => before.fall(CLOSE_REPLACED))
      }
      this.conns.set(sock, conn)
      sock.readyState = OPEN
      sock.onopen?.({})
      if (role === 'host') this.hostLeft = false
      this.dispatch(planOpen(this.state(), conn.conn, { instead: !!admission.instead, hostLeft: this.hostLeft && !this.old }))
    }, this.slow.dialMs)
    return sock
  }

  private peerIdOf(caller?: string): string {
    if (caller === undefined) return `c-${this.seq}`
    if (!this.callers.includes(caller)) this.callers.push(caller)
    return `c-n${this.callers.indexOf(caller) + 1}`
  }

  /** Break every line of that role, with no close frame: a phone that lost its
   * network. The relay notices, unless it is to go on counting them (`unseen`). With
   * `code` 1001 the browser hangs up for a page that has died. */
  breakLines(role: 'host' | 'client', { unseen = false, code = 1006 } = {}): void {
    for (const [sock, conn] of [...this.conns]) {
      if (conn.role !== role) continue
      if (!unseen) this.onClose(sock, code)
      sock.fall()
    }
  }

  /** The relay itself goes down, with every line on it and all it knew. */
  restart(): void {
    const lost = [...this.conns.keys()]
    this.conns.clear()
    this.hostLeft = false
    for (const sock of lost) sock.fall()
  }

  /** Lines the relay counts, by role. */
  count(role: 'host' | 'client'): number {
    return this.state().filter((c) => c.role === role).length
  }

  private state(): Conn[] {
    return [...this.conns.values()]
  }

  private find(connId: string): FakeSocket | undefined {
    for (const [sock, c] of this.conns) if (c.conn === connId) return sock
    return undefined
  }

  onSend(sock: FakeSocket, data: ArrayBufferView | ArrayBuffer | string): void {
    const { kbit, ms, stuckUntil } = this.up
    if (this.conns.get(sock)?.role !== 'host' || (kbit === Infinity && ms === 0 && this.upFreeAt === 0)) return this.hear(sock, data)
    // The socket takes it at once, whatever it is. That is the trouble with sockets.
    const words = typeof data === 'string' ? data : data instanceof ArrayBuffer ? data.slice(0) : bufferOf(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
    const now = performance.now()
    this.upFreeAt = Math.max(this.upFreeAt, now, stuckUntil) + ((typeof words === 'string' ? words.length : words.byteLength) * 8) / kbit
    setTimeout(() => this.hear(sock, words), this.upFreeAt + ms - now)
  }

  private hear(sock: FakeSocket, data: ArrayBufferView | ArrayBuffer | string): void {
    const conn = this.conns.get(sock)
    if (!conn || this.deaf) return
    if (data === MURMUR) {
      if (!this.old) this.deliver(sock, MURMUR_BACK)
      return
    }
    const frame =
      typeof data === 'string'
        ? data
        : data instanceof ArrayBuffer
          ? new Uint8Array(data)
          : new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    this.dispatch(planFrame(this.state(), conn.conn, frame))
  }

  onClose(sock: FakeSocket, code = 1005): void {
    const conn = this.conns.get(sock)
    if (!conn || this.deaf) return
    const reason = goodbyeOrBroken(code, code !== 1006)
    if (conn.role === 'host') this.hostLeft = reason === 'remote'
    const actions = planClose(this.state(), conn.conn, reason)
    this.conns.delete(sock)
    this.dispatch(actions)
  }

  private dispatch(actions: ReturnType<typeof planFrame>): void {
    for (const a of actions) {
      const target = this.find(a.conn)
      if (a.kind === 'close') {
        if (target) this.inTurn(target, () => target.close(a.code, a.reason))
        continue
      }
      if (!target || target.readyState !== OPEN || this.deaf) continue
      this.deliver(target, a.data instanceof Uint8Array ? bufferOf(a.data) : JSON.stringify(a.data))
    }
  }

  private deliver(target: FakeSocket, data: ArrayBuffer | string): void {
    this.inTurn(target, () => {
      if (target.readyState === OPEN) target.onmessage?.({ data })
    })
  }

  /** Words and the hang-up after them go down one line, and neither passes the other. */
  private inTurn(target: FakeSocket, land: () => void): void {
    const ms = this.latencyMs + (this.conns.get(target)?.role === 'client' ? this.slow.wordMs : this.up.backMs)
    if (ms > 0) setTimeout(land, ms)
    else queueMicrotask(land)
  }
}

/** Copy into a standalone ArrayBuffer (what a real arraybuffer-typed socket yields). */
const bufferOf = (u: Uint8Array): ArrayBuffer => u.slice().buffer
