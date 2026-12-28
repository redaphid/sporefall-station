/**
 * An in-memory stand-in for the browser's RTCPeerConnection, for tests of
 * RtcTransport and the sessions over it. Two connections pair up through the
 * fake SDP; once both have a remote description, their data channels open on a
 * microtask. The net can refuse to connect (symmetric NAT, client isolation),
 * lose datagrams on unreliable channels, go silent, or close every channel.
 */

type Handler<E> = ((ev: E) => void) | null

let nextId = 1

export class FakeChannel {
  readyState: RTCDataChannelState = 'connecting'
  bufferedAmount = 0
  bufferedAmountLowThreshold = 0
  binaryType = 'arraybuffer'
  onmessage: Handler<{ data: ArrayBuffer }> = null
  onopen: Handler<unknown> = null
  onclose: Handler<unknown> = null
  onbufferedamountlow: Handler<unknown> = null
  peer: FakeChannel | null = null
  /** On a reliable channel: how long whatever it is given stays on this phone. (The far
   * end is slow, or its pocket is dark.) Else it is the whole net's `outMs`. */
  clogMs = 0
  private waiting = new Set<ReturnType<typeof setTimeout>>()
  /** All of it that is not out of the modem yet, counted as waiting or not. */
  private owed = 0
  /** When the last of it is there. */
  private thereAt = 0

  constructor(
    readonly label: string,
    readonly reliable: boolean,
    private net: FakeRtcNet,
  ) {}

  send(data: Uint8Array): void {
    if (this.readyState !== 'open') throw new Error(`channel ${this.label} is ${this.readyState}`)
    const target = this.peer
    if (!target || this.net.silent) return
    if (!this.reliable && this.net.drop(data)) return
    const copy = data.slice().buffer
    this.net.sent[this.reliable ? 'reliable' : 'unreliable']++
    const land = (): void => {
      if (target.readyState === 'open') target.onmessage?.({ data: copy })
    }
    const road = this.net.travels(this, data.length)
    if (road === 'lost') return
    if (!this.reliable) return road.there > 0 ? void setTimeout(land, road.there) : queueMicrotask(land)
    const kept = this.clogMs || this.net.outMs
    const outMs = kept || road.out
    this.thereAt = performance.now() + (kept || road.there)
    if (!outMs) return road.there > 0 ? void setTimeout(land, road.there) : queueMicrotask(land)
    const flying = kept ? 0 : this.net.up.flying
    this.owed += data.length
    this.bufferedAmount = Math.max(0, this.owed - flying)
    const out = setTimeout(() => {
      this.waiting.delete(out)
      const was = this.bufferedAmount
      this.owed -= data.length
      this.bufferedAmount = Math.max(0, this.owed - flying)
      if (kept) land()
      else setTimeout(land, road.there - road.out)
      if (was > this.bufferedAmountLowThreshold && this.bufferedAmount <= this.bufferedAmountLowThreshold) this.onbufferedamountlow?.({})
    }, outMs)
    this.waiting.add(out)
  }

  /** A channel that is closed sees its last words there first. */
  close(): void {
    const ms = this.thereAt - performance.now()
    if (ms <= 0) return this.cut()
    this.readyState = 'closing'
    setTimeout(() => this.cut(), ms + 1)
  }

  /** Whatever has not gone out never will. The far end hears of it, unless nothing
   * gets through. */
  cut(): void {
    for (const out of this.waiting) clearTimeout(out)
    this.waiting.clear()
    for (const ch of [this, this.net.silent ? null : this.peer]) {
      if (!ch || ch.readyState === 'closed') continue
      ch.readyState = 'closed'
      const fire = ch.onclose
      queueMicrotask(() => fire?.({}))
    }
  }
}

export class FakePeerConnection {
  readonly id = nextId++
  localDescription: RTCSessionDescriptionInit | null = null
  connectionState: RTCPeerConnectionState = 'new'
  onicecandidate: Handler<{ candidate: { toJSON: () => RTCIceCandidateInit } | null }> = null
  onconnectionstatechange: Handler<unknown> = null
  ondatachannel: Handler<{ channel: FakeChannel }> = null
  remote: FakePeerConnection | null = null
  channels: FakeChannel[] = []
  candidatesAdded = 0

  constructor(
    private net: FakeRtcNet,
    readonly config: RTCConfiguration,
  ) {
    net.pcs.push(this)
  }

  createDataChannel(label: string, init: RTCDataChannelInit = {}): FakeChannel {
    const ch = new FakeChannel(label, init.ordered !== false && init.maxRetransmits === undefined, this.net)
    this.channels.push(ch)
    return ch
  }

  async createOffer(): Promise<RTCSessionDescriptionInit> {
    return { type: 'offer', sdp: `fake:${this.id}` }
  }

  async createAnswer(): Promise<RTCSessionDescriptionInit> {
    return { type: 'answer', sdp: `fake:${this.id}` }
  }

  async setLocalDescription(d: RTCSessionDescriptionInit): Promise<void> {
    this.localDescription = d
    const c: RTCIceCandidateInit = { candidate: `candidate:${this.id} 1 udp 2130706431 10.0.0.${this.id} 50000 typ host`, sdpMid: '0' }
    queueMicrotask(() => this.onicecandidate?.({ candidate: { toJSON: () => c } }))
  }

  async setRemoteDescription(d: RTCSessionDescriptionInit): Promise<void> {
    const id = Number(String(d.sdp).split(':')[1])
    this.remote = this.net.pcs.find((p) => p.id === id) ?? null
    const other = this.remote
    if (other?.remote !== this) return
    if (this.localDescription?.type === 'offer') this.net.connect(this, other)
    else this.net.connect(other, this)
  }

  async addIceCandidate(): Promise<void> {
    this.candidatesAdded++
  }

  async getStats(): Promise<Map<string, Record<string, unknown>>> {
    return new Map<string, Record<string, unknown>>([
      ['t', { type: 'transport', selectedCandidatePairId: 'p' }],
      ['p', { type: 'candidate-pair', localCandidateId: 'l', remoteCandidateId: 'r', currentRoundTripTime: 0.002 }],
      ['l', { type: 'local-candidate', candidateType: 'host' }],
      ['r', { type: 'remote-candidate', candidateType: 'host' }],
    ])
  }

  setState(s: RTCPeerConnectionState): void {
    if (this.connectionState === s) return
    this.connectionState = s
    this.onconnectionstatechange?.({})
  }

  close(): void {
    this.connectionState = 'closed'
    for (const ch of this.channels) ch.cut()
  }
}

/** SCTP, DTLS, UDP and IP in front of every datagram. */
const HEADERS = 95

export class FakeRtcNet {
  pcs: FakePeerConnection[] = []
  /** ICE never finds a working pair: every peer must fall back to the relay. */
  blocked = false
  /** Every channel goes quiet; nothing closes. */
  silent = false
  /** Fraction of unreliable datagrams lost. Which ones is a hash of their
   * bytes, not a random stream: the order sends interleave in depends on
   * timers, and a test must lose the same messages on a busy machine. */
  lossRate = 0
  /** How long a word on a reliable channel waits in the sender's own buffer. */
  outMs = 0
  sent = { reliable: 0, unreliable: 0 }
  /** The offerer's one line up, for all their channels together: so many kbit/s, so far
   * to the other end, and so many ms may wait in the modem before datagrams are lost.
   * `flying`: so many bytes on a reliable channel a browser has on the road at once, and
   * no longer counts as waiting. It is their queue in the modem all the same. */
  up = { kbit: Infinity, ms: 0, roomMs: Infinity, flying: 0 }
  private free = 0
  /** And behind it each answerer's own line down, by the order they came in: kbit/s. */
  down: number[] = []
  private freeDown: number[] = []
  /** The answerer's channel with this label opens this much later than the
   * rest, so the offerer is up while the answerer is not. */
  slowChannel: { label: string; ms: number } | null = null

  readonly makePeerConnection = (config: RTCConfiguration): RTCPeerConnection =>
    new FakePeerConnection(this, config) as unknown as RTCPeerConnection

  /** In how many ms this is out of the house, and there. */
  travels(from: FakeChannel, bytes: number): { out: number; there: number } | 'lost' {
    const { kbit, ms, roomMs } = this.up
    const now = performance.now()
    const friend = this.pcs.filter((pc) => pc.localDescription?.type === 'offer').findIndex((pc) => pc.channels.includes(from))
    if (friend < 0) return { out: 0, there: ms }
    if (!from.reliable && this.free - now > roomMs) return 'lost'
    if (kbit !== Infinity) this.free = Math.max(this.free, now) + ((bytes + HEADERS) * 8) / kbit
    const out = Math.max(0, this.free - now)
    const down = this.down[friend]
    if (!down) return { out, there: out + ms }
    this.freeDown[friend] = Math.max(this.freeDown[friend] ?? 0, now + out + ms) + ((bytes + HEADERS) * 8) / down
    return { out, there: this.freeDown[friend] - now }
  }

  drop(bytes: Uint8Array): boolean {
    if (this.lossRate <= 0) return false
    let h = 0x811c9dc5
    for (const b of bytes) h = Math.imul(h ^ b, 0x01000193)
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
    h ^= h >>> 13
    return (h >>> 0) / 0x1_0000_0000 < this.lossRate
  }

  connect(offerer: FakePeerConnection, answerer: FakePeerConnection): void {
    if (this.blocked) return
    queueMicrotask(() => {
      if (offerer.connectionState === 'closed' || answerer.connectionState === 'closed') return
      for (const a of offerer.channels) {
        const b = new FakeChannel(a.label, a.reliable, this)
        a.peer = b
        b.peer = a
        answerer.channels.push(b)
        answerer.ondatachannel?.({ channel: b })
      }
      offerer.setState('connected')
      answerer.setState('connected')
      const open = (ch: FakeChannel): void => {
        if (ch.readyState !== 'connecting') return
        ch.readyState = 'open'
        ch.onopen?.({})
      }
      const slow = this.slowChannel
      for (const ch of offerer.channels) open(ch)
      for (const ch of answerer.channels) {
        if (slow && ch.label === slow.label) setTimeout(() => open(ch), slow.ms)
        else open(ch)
      }
    })
  }

  /** Every direct link dies at once: channels close, ICE reports failed. */
  kill(): void {
    for (const pc of this.pcs) {
      if (pc.connectionState === 'closed') continue
      for (const ch of pc.channels) ch.cut()
      pc.setState('failed')
    }
  }
}
