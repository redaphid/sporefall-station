// A WebSocket proxy between the game and the relay under `wrangler dev`, for
// making the bad networks online play has to survive. Point a page at it with
// `?ws=ws://localhost:<port>/ws`. Faults apply per role (`host` / `client`, read
// from the relay URL's ?role):
//
//   freeze(role, true)  hold every frame in both directions with the socket left
//                       OPEN, and hold new upgrades too: a phone switching from
//                       wifi to cell. freeze(role, false) releases it all in order.
//   kill(role)          terminate the sockets with no close frame: a host whose
//                       network vanished mid-run.
//   strand(role)        the same on the page's side alone: the relay goes on counting a
//                       line that nobody holds.
//   shut(role, true)    kill(role), and nobody of that role gets through until
//                       shut(role, false). With `unseen`, strand(role): the phone went into
//                       a lift, and the relay has not noticed.
//   hush(ms)            a road that takes a line down after so long without a frame
//                       from the relay. What the page says does not count: seen on the
//                       live site from behind a proxy (12-27).
//   delay(ms, jitter)   one-way latency on every frame, order preserved.
//   thin(role, kbit)    what that role's pages say goes up a line that carries no more
//                       than this. What does not fit waits here, and the page's socket
//                       knows nothing of it: a phone's modem does the same.
//
// `knock(path)` is the relay's answer to a dial, as an HTTP status (101: let in);
// `count(role)`, the frames that role's pages have sent; `path(role)`, where it last
// dialled.
//
// `upstream` is the relay's port under `wrangler dev`, or the origin of a deployed one
// (`wss://…`). A listen port of 0 takes a free one: see `port`.

import http from 'node:http'
import net from 'node:net'
import tls from 'node:tls'
import { WebSocket, WebSocketServer } from 'ws'

/** Where the way out is a proxy (HTTPS_PROXY), `ws` has to be shown it. */
const tunnel = (origin) => {
  const out = process.env.HTTPS_PROXY
  if (!out || !origin.startsWith('wss:')) return undefined
  const { hostname } = new URL(origin)
  return (_options, done) => {
    const proxy = new URL(out)
    const socket = net.connect(Number(proxy.port), proxy.hostname)
    socket.once('error', done)
    socket.write(`CONNECT ${hostname}:443 HTTP/1.1\r\nHost: ${hostname}:443\r\n\r\n`)
    socket.once('data', (answer) => {
      if (!/^HTTP\/1\.\d 200/.test(String(answer))) return done(new Error(String(answer).split('\r\n')[0]))
      socket.off('error', done)
      const secure = tls.connect({ socket, servername: hostname, ALPNProtocols: ['http/1.1'] })
      // Hanging up must reach the far end as a line that broke, not as a goodbye.
      secure.once('close', () => socket.destroy())
      done(null, secure)
    })
    return undefined
  }
}

const roleOf = (url) => new URL(url, 'http://x').searchParams.get('role') ?? 'client'

export const startFaultProxy = (listenPort, upstream) =>
  new Promise((resolve) => {
    const origin = typeof upstream === 'number' ? `ws://127.0.0.1:${upstream}` : upstream
    const createConnection = tunnel(origin)
    const away = new Set()
    const sent = { host: 0, client: 0 }
    const dialled = {}
    let hushMs = 0
    const frozen = new Set()
    const live = new Set()
    const parkedUpgrades = []
    let delayMs = 0
    let jitterMs = 0
    const carries = {}

    const ordered = (role) => {
      let last = 0
      let free = 0
      // Two timers due in the same millisecond may ring in either order. A road has one.
      const line = []
      return (fn, bytes = 0) => {
        free = Math.max(free, Date.now()) + (bytes * 8) / (carries[role] ?? Infinity)
        const at = Math.max(last, free + delayMs + Math.random() * jitterMs)
        last = at
        line.push(fn)
        setTimeout(() => line.shift()(), Math.max(0, at - Date.now()))
      }
    }

    const server = http.createServer((_req, res) => res.end('fault proxy'))
    const wss = new WebSocketServer({
      server,
      // A frozen network cannot complete a handshake either.
      verifyClient: (info, done) => {
        if (away.has(roleOf(info.req.url))) done(false, 503)
        else if (frozen.has(roleOf(info.req.url))) parkedUpgrades.push({ role: roleOf(info.req.url), done })
        else done(true)
      },
    })
    wss.on('connection', (down, req) => {
      const role = roleOf(req.url)
      dialled[role] = req.url.split('?')[0]
      const up = new WebSocket(`${origin}${req.url}`, { createConnection })
      const held = []
      const pending = []
      const toUp = ordered(role)
      const toDown = ordered()
      const pair = {
        role,
        down,
        up,
        last: Date.now(),
        stranded: false,
        flush: () => {
          for (const fn of held.splice(0)) fn()
        },
      }
      live.add(pair)
      const sendUp = (data, binary) => {
        if (up.readyState === WebSocket.OPEN) up.send(data, { binary })
        else if (up.readyState === WebSocket.CONNECTING) pending.push([data, binary])
      }
      const sendDown = (data, binary) => down.readyState === WebSocket.OPEN && down.send(data, { binary })
      up.on('open', () => {
        for (const [d, b] of pending.splice(0)) up.send(d, { binary: b })
      })
      down.on('message', (data, binary) => {
        sent[role]++
        if (frozen.has(role)) held.push(() => sendUp(data, binary))
        else toUp(() => sendUp(data, binary), data.length)
      })
      up.on('message', (data, binary) => {
        pair.last = Date.now()
        if (frozen.has(role)) held.push(() => sendDown(data, binary))
        else toDown(() => sendDown(data, binary))
      })
      const end = () => {
        if (pair.stranded && up.readyState !== WebSocket.CLOSED) return
        live.delete(pair)
        down.terminate()
        up.terminate()
      }
      for (const [s, other, road] of [[up, down, toDown], [down, up, toUp]]) {
        s.on('error', end)
        // A goodbye is passed on as one, behind all that was said before it. 1006: there
        // was none, the line broke.
        s.on('close', (code, reason) => {
          if (code === 1006 || other.readyState !== WebSocket.OPEN || frozen.has(role)) return end()
          road(() => {
            live.delete(pair)
            if (code === 1005) other.close()
            else other.close(code, reason)
          })
        })
      }
      up.on('unexpected-response', end)
    })

    const silence = setInterval(() => {
      for (const p of [...live]) if (hushMs && Date.now() - p.last >= hushMs) p.down.terminate()
    }, 250)

    const api = {
      strand: (role) => {
        for (const p of [...live]) {
          if (p.role !== role || p.stranded) continue
          p.stranded = true
          p.down.terminate()
        }
      },
      shut: (role, on, { unseen = false } = {}) => {
        if (on) {
          away.add(role)
          api[unseen ? 'strand' : 'kill'](role)
        } else away.delete(role)
      },
      hush: (ms) => {
        hushMs = ms
      },
      count: (role) => sent[role],
      path: (role) => dialled[role],
      knock: (path) =>
        new Promise((done) => {
          const ws = new WebSocket(`${origin}${path}`, { createConnection })
          ws.on('unexpected-response', (_req, res) => (done(res.statusCode), ws.terminate()))
          ws.on('open', () => (done(101), ws.terminate()))
          ws.on('error', () => done(0))
        }),
      freeze: (role, on) => {
        if (on) {
          frozen.add(role)
          return
        }
        frozen.delete(role)
        for (const p of live) if (p.role === role) p.flush()
        for (const u of parkedUpgrades.splice(0)) u.done(true)
      },
      kill: (role) => {
        for (const p of [...live]) {
          if (p.role !== role) continue
          p.down.terminate()
          p.up.terminate()
        }
      },
      delay: (ms, jitter = 0) => {
        delayMs = ms
        jitterMs = jitter
      },
      thin: (role, kbit) => {
        carries[role] = kbit
      },
      close: () =>
        new Promise((done) => {
          clearInterval(silence)
          for (const p of live) {
            p.down.terminate()
            if (p.stranded) p.up.terminate()
          }
          wss.close()
          server.close(() => done())
        }),
    }
    server.listen(listenPort, () => resolve(Object.assign(api, { port: server.address().port })))
  })
