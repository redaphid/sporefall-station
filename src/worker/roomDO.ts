// The multiplayer relay as a Durable Object — one instance per room. It is a THIN
// adapter over the pure planner in roomRelay.ts: on every socket event it rebuilds
// the room snapshot from its live sockets, asks the planner what to do, and
// dispatches. No membership state is held between calls, so the WebSocket
// Hibernation API works with zero persistence — a hibernated instance wakes,
// re-reads its sockets, and is immediately correct.
//
// Each socket carries its identity in `serializeAttachment` (survives hibernation)
// so the snapshot is always reconstructable. Role is chosen by the client via the
// `?role=host|client` query on connect (see wsTransport.ts / index.ts).

import { DurableObject } from 'cloudflare:workers'
import type { Env } from './env'
import { type Action, admit, CLOSE_REPLACED, type Conn, planClose, planFrame, planOpen } from './roomRelay'
import { CALLER_RE, CLOSE_BACK_SOON, MURMUR, MURMUR_BACK, type DropReason, type WsControl } from '../net/transport/wsWire'

/** The id the host knows a client by: the same on every line that client dials, and
 * of no use to anyone who would like to dial as them. */
const peerIdOf = async (caller: string): Promise<string> => {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(caller)))
  return `c-${Array.from(digest.subarray(0, 8), (b) => b.toString(16).padStart(2, '0')).join('')}`
}

/** What we stash on each socket via serializeAttachment. */
interface Attachment {
  connId: string
  role: 'host' | 'client'
  /** Present iff role === 'client'. */
  clientId?: string
  /** What it called itself at the door, if it did (wsWire.ts). */
  caller?: string
}

export class RoomDO extends DurableObject {
  /** The last host closed the door behind them. Only a hint, for whoever looks in
   * during the next seconds: it is gone when the room falls asleep. */
  private hostLeft = false

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(MURMUR, MURMUR_BACK))
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('expected websocket', { status: 426 })
    }
    const query = new URL(request.url).searchParams
    const role = query.get('role')
    if (role !== 'host' && role !== 'client') {
      return new Response('missing/invalid ?role (host|client)', { status: 400 })
    }

    // One host and at most MAX_ROOM_CLIENTS clients per room. Refuse at the HTTP
    // layer, BEFORE upgrading: closing a hibernation socket synchronously
    // mid-upgrade drops the close code (the client just sees an abnormal 1006),
    // so a clean 409 is the reliable signal. Membership is exactly the
    // currently-accepted sockets.
    const said = query.get('caller') ?? ''
    const caller = CALLER_RE.test(said) ? said : undefined
    const connId = crypto.randomUUID()
    // The host's addressable id for this client. Prefixed + shortened so it's
    // legible in logs but still unique per client.
    const clientId = role === 'host' ? undefined : caller ? await peerIdOf(caller) : `c-${connId.slice(0, 8)}`
    // From here to acceptWebSocket nothing may wait: two callers would both be let in.
    const admission = admit(this.snapshot(), role, caller)
    if (!admission.ok) return new Response(admission.reason, { status: admission.status })
    if (admission.instead) this.putAway(admission.instead)

    const attachment: Attachment = { connId, role, clientId, caller }

    const { 0: client, 1: server } = new WebSocketPair()
    server.serializeAttachment(attachment)
    // Hibernation API: the runtime, not an addEventListener, delivers events to
    // webSocketMessage/webSocketClose/webSocketError below.
    this.ctx.acceptWebSocket(server, [role])

    // The new socket is now part of getWebSockets(); introduce it to the room.
    if (role === 'host') this.hostLeft = false
    this.dispatch(planOpen(this.snapshot(), connId, { instead: !!admission.instead, hostLeft: this.hostLeft }))
    return new Response(null, { status: 101, webSocket: client })
  }

  async webSocketMessage(ws: WebSocket, message: ArrayBuffer | string): Promise<void> {
    // Binary DATA frames are routed; the only text a transport sends is a host's
    // `drop` command. planFrame also closes any sender of an oversized frame.
    const att = ws.deserializeAttachment() as Attachment | null
    if (!att) return
    this.dispatch(planFrame(this.snapshot(), att.connId, typeof message === 'string' ? message : new Uint8Array(message)))
  }

  async webSocketClose(ws: WebSocket, code: number, _reason: string, wasClean: boolean): Promise<void> {
    this.onGone(ws, wasClean && code !== CLOSE_BACK_SOON ? 'remote' : 'error')
    try {
      ws.close()
    } catch {
      /* already closing */
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    this.onGone(ws, 'error')
  }

  /** A line whose caller is already here on a new one. With its name gone it is out
   * of every count, however long it takes to close: nobody may be there to answer. */
  private putAway(connId: string): void {
    for (const ws of this.ctx.getWebSockets()) {
      if ((ws.deserializeAttachment() as Attachment | null)?.connId !== connId) continue
      ws.serializeAttachment(null)
      try {
        ws.close(CLOSE_REPLACED, 'back on a new line')
      } catch {
        /* already closing */
      }
    }
  }

  /** A socket departed (clean close or error): notify the rest of the room. */
  private onGone(ws: WebSocket, reason: DropReason): void {
    const att = ws.deserializeAttachment() as Attachment | null
    if (!att) return
    if (att.role === 'host') this.hostLeft = reason === 'remote'
    // The closing socket may or may not still appear in getWebSockets(); planClose
    // needs it present in the snapshot to read its role/clientId, so ensure it is.
    const state = this.snapshot()
    if (!state.some((c) => c.conn === att.connId)) {
      state.push({ conn: att.connId, role: att.role, clientId: att.clientId, caller: att.caller })
    }
    this.dispatch(planClose(state, att.connId, reason))
  }

  /** Current room membership, rebuilt from the live sockets' attachments. */
  private snapshot(): Conn[] {
    const out: Conn[] = []
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as Attachment | null
      if (att) out.push({ conn: att.connId, role: att.role, clientId: att.clientId, caller: att.caller })
    }
    return out
  }

  /** Map a planner action's `conn` back to a live socket and carry it out. */
  private dispatch(actions: Action[]): void {
    if (actions.length === 0) return
    const byConn = new Map<string, WebSocket>()
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as Attachment | null
      if (att) byConn.set(att.connId, ws)
    }
    for (const a of actions) {
      const ws = byConn.get(a.conn)
      if (!ws) continue
      try {
        if (a.kind === 'close') ws.close(a.code, a.reason)
        else if (a.data instanceof Uint8Array) ws.send(a.data)
        else ws.send(JSON.stringify(a.data satisfies WsControl))
      } catch {
        /* socket races a close — drop */
      }
    }
  }
}
