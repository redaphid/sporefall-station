// Wire format spoken between a WsTransport and the RoomDO relay (Cloudflare
// Durable Object). Two disjoint frame kinds share one socket:
//
//   • CONTROL frames — WebSocket TEXT frames carrying JSON (WsControl). Lobby /
//     membership churn: who joined, who left. Low volume, human-legible.
//   • DATA frames — WebSocket BINARY frames carrying the existing net protocol
//     bytes verbatim (snapshots/inputs/lobby, see src/net/protocol). The relay
//     never inspects these; it only ROUTES them.
//
// Addressing asymmetry (mirrors BLE/BroadcastChannel's 'host' sentinel): a
// CLIENT socket only ever talks to the host, so its binary frames are the bare
// payload. The HOST socket talks to many clients, so its binary frames are
// ADDRESSED — a short peer-id header in front of the payload — telling the relay
// which client a packet is for (host→client) or which client it came from
// (client→host). This module is pure (no DOM, no Workers globals) so both ends
// and the tests share exactly one framing.

import { ByteReader, ByteWriter } from '../framing/codec'

/** Why a peer link dropped — mirrors TransportEvent's `reason`. */
export type DropReason = 'remote' | 'local' | 'error'

/**
 * Control messages, sent as JSON text frames. Prefixed variants are directional:
 * a host socket receives peer±; a client socket receives host±.
 */
export type WsControl =
  | { t: 'peer+'; id: string } //         relay→host: a client joined (its peer id)
  | { t: 'peer-'; id: string; reason: DropReason } // relay→host: that client left
  | { t: 'host+' } //                     relay→client: the host is present
  | { t: 'host-'; reason: DropReason } //  relay→client: the host went away. 'remote' closed the door, 'error' broke off
  | { t: 'nohost'; left?: true } //       relay→client, on open: this room has no host. `left`: the last one closed the door

/** Host → relay, as a text frame: close this client's socket. The host sends
 * it after a Reject (version mismatch, full lobby) has gone out, so a refused
 * player does not hold a relay seat. */
export type WsHostCommand = { t: 'drop'; id: string }

export const parseHostCommand = (text: string): WsHostCommand | null => {
  try {
    const m = JSON.parse(text) as WsHostCommand
    return m && m.t === 'drop' && typeof m.id === 'string' ? m : null
  } catch {
    return null
  }
}

/** A control frame is any text frame; parse it back to a WsControl (or null). */
export const parseControl = (text: string): WsControl | null => {
  try {
    const m = JSON.parse(text) as WsControl
    if (m && (m.t === 'peer+' || m.t === 'peer-' || m.t === 'host+' || m.t === 'host-' || m.t === 'nohost')) return m
    return null
  } catch {
    return null
  }
}

/**
 * Who is dialling: 128 random bits a transport makes up once, keeps to itself and
 * says on every dial, so that the relay can tell a caller who comes back from a
 * stranger. It opens a seat the relay still counts as taken, so it goes no further:
 * the relay forgets it with the line it came on, and what the host hears of a client
 * is a digest (`peerIdOf`). A build that does not say it is named at the door, as before.
 */
export const CALLER_RE = /^[0-9a-f]{32}$/

export const newCaller = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')

/** A line nobody speaks on is taken down along the way sooner or later, and a game
 * on direct links has nothing to say on this one. So each end murmurs, and the relay
 * murmurs back without waking up. An older relay takes no notice. */
export const MURMUR = 'ping'
export const MURMUR_BACK = 'pong'

const enc = new TextEncoder()
const dec = new TextDecoder()

/** WS close code for a client the host refused (it sent a `drop`). */
export const CLOSE_REJECTED = 4003
/** WS close code from a caller who hangs up only to dial again: the line is dead, or
 * has nothing to say. */
export const CLOSE_BACK_SOON = 4005
/** What a browser sends for a page that is no more. A page of ours that leaves says so
 * itself, with a code of its own: this one crashed, or the phone needed the room. */
const CLOSE_GOING_AWAY = 1001

/** Any other close frame is a goodbye, and no frame at all is a line that broke. */
export const goodbyeOrBroken = (code: number, wasClean: boolean): 'remote' | 'error' =>
  wasClean && code !== CLOSE_BACK_SOON && code !== CLOSE_GOING_AWAY ? 'remote' : 'error'

/** Longest peer id the 1-byte length header can carry. */
export const MAX_PEER_ID_LEN = 255

/**
 * Host-side binary frame: [idLen:u8][id utf8][payload…]. `id` is the client peer
 * the payload is addressed to (host→relay) or came from (relay→host).
 */
export const encodeAddressed = (id: string, payload: Uint8Array): Uint8Array => {
  const idBytes = enc.encode(id)
  if (idBytes.length === 0 || idBytes.length > MAX_PEER_ID_LEN) {
    throw new RangeError(`peer id must be 1..${MAX_PEER_ID_LEN} bytes, got ${idBytes.length}`)
  }
  return new ByteWriter(1 + idBytes.length + payload.length).u8(idBytes.length).bytes(idBytes).bytes(payload).finish()
}

/** Inverse of {@link encodeAddressed}. `payload` is a detached copy. */
export const decodeAddressed = (frame: Uint8Array): { id: string; payload: Uint8Array } => {
  const r = new ByteReader(frame)
  const n = r.u8()
  const id = dec.decode(r.bytes(n))
  return { id, payload: frame.slice(1 + n) }
}
