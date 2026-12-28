/**
 * How healthy the link to the other side is, and what the player is told about
 * it. Pure: the sessions feed in a clock reading and their own counters.
 *
 * A WebSocket can go silent with the socket still open (wifi to cell handoff,
 * a phone walking out of range of the router), and nothing below the game
 * notices for minutes. The online sessions therefore watch for SILENCE: the
 * host streams snapshots at 10 Hz and answers a ping every second, so two
 * seconds without a byte is already unusual and five is a dead link.
 */

import type { LinkMedium, LinkPath } from '../net/types'
import { playerLabel } from '../render/playerIdentity'

export const PING_INTERVAL_MS = 1000
export const DEGRADED_AFTER_MS = 2000
export const STALLED_AFTER_MS = 5000

/** A guest's ticks without a word from the host's game before it is told why: two
 * seconds. Not the same silence as the link's: a phone goes on answering pings
 * with its screen off, and those do not count. */
export const WAITING_AFTER_TICKS = 60

/** What a guest reads while the host's phone is locked, or on a call, or out of
 * reach and not yet known to be. The guest cannot tell which, and does not guess. */
export const HOST_AWAY = 'The host went quiet…'

/** And when it does know: the relay answers, and says that the host's line broke. */
export const HOST_OUT = 'The host dropped out — waiting…'

/** Whoever knocks and gets no answer: the relay has the host on its list, so the code is
 * right, and the phone behind it is asleep or shows another app. */
export const HOST_BUSY = 'The host is away — waiting…'

export type LinkHealth = 'good' | 'degraded' | 'stalled'

export const linkHealth = (silentMs: number): LinkHealth =>
  silentMs >= STALLED_AFTER_MS ? 'stalled' : silentMs >= DEGRADED_AFTER_MS ? 'degraded' : 'good'

export interface LinkStatus {
  health: LinkHealth
  /** Newest measured round trip, or null before the first pong. */
  rttMs: number | null
  /** Direct WebRTC link or the relay, for online transports that know. */
  path?: LinkPath
  /** `reconnecting`: re-establishing the link now. `ended`: it is over. */
  session: 'live' | 'reconnecting' | 'ended'
  /** `reconnecting`, and our own line is fine: it is the host who dropped out. */
  hostOut?: boolean
  /** On a host: whose line the health is, by slot. A host looks for nobody, it
   * is looked for. Several friends silent at once may well be its own line. */
  who?: number | 'several'
}

/** Round trips above this read as laggy even while bytes keep flowing. */
export const LAGGY_RTT_MS = 250

export type ChipTone = 'good' | 'fair' | 'bad'

const PATH_LABEL: Record<LinkPath, string> = { p2p: 'P2P', relay: 'Relay' }

/** The HUD chip for an online session: a tone and a few words. */
export const linkChip = (s: LinkStatus): { tone: ChipTone; text: string } => {
  if (s.session === 'ended') return { tone: 'bad', text: 'Disconnected' }
  if (s.who !== undefined && s.health !== 'good') {
    if (s.who === 'several') return { tone: 'bad', text: 'Weak connection' }
    return { tone: 'bad', text: `${playerLabel(s.who)}${s.health === 'stalled' ? ' went quiet' : ': weak line'}` }
  }
  if (s.session === 'reconnecting' && s.hostOut) return { tone: 'bad', text: 'Waiting for host…' }
  if (s.session === 'reconnecting' || s.health === 'stalled') return { tone: 'bad', text: 'Reconnecting…' }
  if (s.health === 'degraded') return { tone: 'bad', text: 'Weak connection' }
  const via = s.path ? PATH_LABEL[s.path] : null
  if (s.rttMs === null) return { tone: 'fair', text: via ?? 'Online' }
  const ms = Math.round(s.rttMs)
  return { tone: ms > LAGGY_RTT_MS ? 'fair' : 'good', text: via ? `${via} ${ms} ms` : `${ms} ms` }
}

/** Status lines a joining player sees, per medium. Online play never says
 * Bluetooth, and Bluetooth play keeps the advice that fits a radio. */
export const LINK_COPY: Record<LinkMedium, { reconnecting: string; lost: string; unreachable: string }> = {
  bluetooth: {
    reconnecting: 'Bluetooth dropped — reconnecting…',
    lost: 'Bluetooth connection lost',
    unreachable: 'Host never answered — move closer and join again',
  },
  online: {
    reconnecting: 'Connection lost — reconnecting…',
    lost: 'Lost the connection to the host',
    unreachable: 'Host never answered — check the code and your connection',
  },
  local: {
    reconnecting: 'Host tab went quiet — reconnecting…',
    lost: 'Lost the host tab',
    unreachable: 'Host tab never answered — join again',
  },
}
