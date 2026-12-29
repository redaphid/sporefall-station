// A thin road for the direct links. Two pages that play over WebRTC talk past every proxy
// of ws-fault-proxy.mjs, for they talk over UDP. This one stands between them: the host
// is told that each friend lives at a port of ours, and the friends are told nothing (they
// answer whoever knocks, as behind any router).
//
//   thin(kbit)   what the host says goes up one line for all the friends, and it carries
//                no more than this. What does not fit waits, as in a phone's modem.
//   narrow(who, kbit)   and behind it one friend's own line, which is nobody else's affair.
//   room(ms)     as much as this may wait there; what comes on top is lost.
//   delay(ms)    one way, both ways.
//   mute(on)     nothing gets through any more, either way, and neither end is told.
//
// `lost` and `carried` count the host's packets, `behind()` is how many ms of them wait.

import { createSocket } from 'node:dgram'
import { networkInterfaces } from 'node:os'

/** Browsers offer no loopback address, so the road runs by this machine's own. */
const HERE = Object.values(networkInterfaces()).flat().find((a) => a.family === 'IPv4' && !a.internal)?.address
/** IP and UDP in front of every packet. */
const HEADERS = 28

export const startUdpRoad = () => {
  let kbit = Infinity
  let roomMs = 2000
  let delayMs = 0
  let free = 0
  let open = true
  let mute = false
  const gates = new Map()
  /** Whose port that is, and the lines that are thinner than the host's. */
  const whose = new Map()
  const lines = new Map()
  const road = { lost: 0, carried: 0 }

  /** Our port that leads to theirs. */
  const gate = (port) => {
    if (!gates.has(port)) {
      const socket = createSocket('udp4')
      let host
      socket.on('message', (packet, from) => {
        if (mute) return
        if (from.port === port) {
          if (host) setTimeout(() => open && socket.send(packet, host.port, host.address), delayMs)
          return
        }
        host = from
        const now = Date.now()
        if (free - now > roomMs) return void road.lost++
        road.carried++
        const bits = (packet.length + HEADERS) * 8
        free = Math.max(free, now) + bits / kbit
        let there = free
        const own = lines.get(whose.get(port))
        if (own) {
          if (own.free - now > roomMs) return void road.lost++
          there = own.free = Math.max(own.free, free) + bits / own.kbit
        }
        setTimeout(() => open && socket.send(packet, port, HERE), there - now + delayMs)
      })
      gates.set(
        port,
        new Promise((ready) => socket.bind(0, HERE, () => ready(socket.address().port))).then((at) => ({ at, socket })),
      )
    }
    return gates.get(port).then((g) => g.at)
  }

  return Object.assign(road, {
    thin: (k) => (kbit = k),
    narrow: (who, k) => void lines.set(who, { kbit: k, free: 0 }),
    room: (ms) => (roomMs = ms),
    delay: (ms) => (delayMs = ms),
    mute: (on) => (mute = on),
    behind: () => Math.max(0, free - Date.now()),
    /** Before the page of a `phone` (crew.mjs) is opened. The host's `role` is 'host', a friend's their name. */
    lead: async ({ ctx }, role) => {
      await ctx.exposeFunction('gateTo', gate)
      await ctx.exposeFunction('livesAt', (port) => void whose.set(port, role))
      await ctx.addInitScript(
        ([role, here]) => {
          const Line = window.RTCPeerConnection
          window.RTCPeerConnection = class extends Line {
            constructor(...a) {
              super(...a)
              this.addEventListener('icecandidate', (e) => e.candidate?.port && window.livesAt(e.candidate.port))
            }
            setRemoteDescription(d) {
              return super.setRemoteDescription({ type: d.type, sdp: d.sdp.replace(/^a=candidate.*\r\n/gm, '') })
            }
            async addIceCandidate(c) {
              const word = c?.candidate?.split(' ')
              if (role !== 'host' || word?.[2]?.toLowerCase() !== 'udp' || word[7] !== 'host') return
              word[4] = here
              word[5] = String(await window.gateTo(Number(word[5])))
              return super.addIceCandidate({ ...c, candidate: word.join(' ') })
            }
          }
        },
        [role, HERE],
      )
    },
    close: async () => {
      open = false
      for (const g of gates.values()) (await g).socket.close()
    },
  })
}
