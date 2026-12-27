// End-to-end proof of the REAL Cloudflare Worker relay: boots `wrangler dev`
// (workerd, local) and drives raw WebSocket peers against the actual RoomDO
// Durable Object — exercising src/worker/{index,roomDO,roomRelay}.ts over real
// sockets, not a mock. Asserts the full host/client routing contract:
//   • membership control frames (host+/peer+ on join, host-/peer- on leave)
//   • client→host and host→client binary routing with correct addressing
//   • per-client isolation (a host frame reaches only the addressed client)
//   • second-host rejection (close 4001)
//
// Run: node e2e/ws-relay.mjs   (or ./e2e/run-ws.sh, which builds dist first)
//
// The relay treats DATA frames as opaque bytes; this test mirrors the tiny
// addressing header from src/net/transport/wsWire.ts inline (host frames are
// [idLen:u8][id utf8][payload]) so it stays a dependency-free node script.

import { setTimeout as sleep } from 'node:timers/promises'
import { WebSocket } from 'ws'
import { startWrangler } from './ws-lib.mjs'

const PORT = Number(process.env.WS_E2E_PORT ?? 8787)
const BASE = `ws://localhost:${PORT}`
const ROOM = 'e2e-relay'

const enc = new TextEncoder()
const dec = new TextDecoder()
const encodeAddressed = (id, payload) => {
  const idb = enc.encode(id)
  const out = new Uint8Array(1 + idb.length + payload.length)
  out[0] = idb.length
  out.set(idb, 1)
  out.set(payload, 1 + idb.length)
  return out
}
const decodeAddressed = (buf) => {
  const u = new Uint8Array(buf)
  const n = u[0]
  return { id: dec.decode(u.subarray(1, 1 + n)), payload: u.subarray(1 + n) }
}

const failures = []
const check = (cond, msg) => {
  if (cond) console.log(`  ok  ${msg}`)
  else {
    console.error(`  FAIL ${msg}`)
    failures.push(msg)
  }
}

/** Open a peer socket and collect control (text) + data (binary) frames. */
const openPeer = (role, room = ROOM, caller) => {
  const ws = new WebSocket(`${BASE}/ws/${room}?role=${role}${caller ? `&caller=${caller}` : ''}`)
  ws.binaryType = 'arraybuffer'
  const controls = []
  const data = []
  const texts = []
  const waiters = []
  const notify = () => waiters.splice(0).forEach((w) => w())
  ws.on('message', (raw, isBinary) => {
    if (isBinary) data.push(new Uint8Array(raw))
    else {
      texts.push(raw.toString())
      try {
        controls.push(JSON.parse(raw.toString()))
      } catch {
        /* ignore */
      }
    }
    notify()
  })
  const closed = { code: null }
  const errored = { msg: null }
  ws.on('close', (code) => {
    closed.code = code
    notify()
  })
  ws.on('error', (e) => {
    errored.msg = String(e?.message ?? e)
    notify()
  })
  const open = new Promise((res, rej) => {
    ws.on('open', res)
    ws.on('error', rej)
  })
  /** Wait until `pred()` holds or `ms` elapses. */
  const until = async (pred, ms = 3000) => {
    const deadline = Date.now() + ms
    while (!pred() && Date.now() < deadline) {
      await new Promise((r) => {
        waiters.push(r)
        setTimeout(r, 100)
      })
    }
    return pred()
  }
  return { ws, controls, data, texts, closed, errored, open, until }
}

const main = async () => {
  console.log('[ws-relay] starting wrangler dev…')
  const wrangler = await startWrangler(PORT)
  try {
    // Host joins the empty room, then a client joins.
    const host = openPeer('host')
    await host.open
    const client = openPeer('client')
    await client.open

    // Host learns of the client; client learns the host is present.
    console.log('[ws-relay] membership')
    await host.until(() => host.controls.some((c) => c.t === 'peer+'))
    const joined = host.controls.find((c) => c.t === 'peer+')
    check(!!joined, 'host receives peer+ when a client joins')
    const clientId = joined?.id
    await client.until(() => client.controls.some((c) => c.t === 'host+'))
    check(
      client.controls.some((c) => c.t === 'host+'),
      'client receives host+ when the host is present',
    )

    // client -> host: relay re-addresses the payload with the client's id.
    console.log('[ws-relay] routing')
    client.ws.send(Buffer.from([11, 22, 33]), { binary: true })
    await host.until(() => host.data.length > 0)
    check(host.data.length === 1, 'host receives exactly one client data frame')
    const got = host.data[0] && decodeAddressed(host.data[0])
    check(got && got.id === clientId, 'client frame arrives addressed with the sender id')
    check(got && [...got.payload].join(',') === '11,22,33', 'client payload arrives intact')

    // host -> client: relay strips the address, delivers the bare payload.
    host.ws.send(Buffer.from(encodeAddressed(clientId, new Uint8Array([44, 55]))), { binary: true })
    await client.until(() => client.data.length > 0)
    check(client.data.length === 1 && [...client.data[0]].join(',') === '44,55', 'host payload arrives at the client, bare')

    // Isolation: a second client must not receive the first client's mail.
    console.log('[ws-relay] isolation')
    const client2 = openPeer('client')
    await client2.open
    await host.until(() => host.controls.filter((c) => c.t === 'peer+').length === 2)
    const id2 = host.controls.filter((c) => c.t === 'peer+')[1]?.id
    check(!!id2 && id2 !== clientId, 'host receives a distinct peer+ id for the second client')
    host.ws.send(Buffer.from(encodeAddressed(id2, new Uint8Array([99]))), { binary: true })
    await client2.until(() => client2.data.length > 0)
    check(client2.data.length === 1 && client2.data[0][0] === 99, 'second client receives its own frame')
    check(client.data.length === 1, 'first client did NOT receive the second client’s frame')

    // A second host is rejected at the HTTP layer (409) — the upgrade never
    // completes, so the peer sees a connection error/close rather than joining.
    console.log('[ws-relay] second-host rejection')
    const host2 = openPeer('host')
    try {
      await host2.open
    } catch {
      /* expected: the 409 aborts the upgrade */
    }
    const rejected = await host2.until(() => host2.errored.msg !== null || host2.closed.code !== null)
    console.log(`    (second-host rejection: error=${host2.errored.msg}, close=${host2.closed.code})`)
    check(rejected, 'a second host fails to connect (409, never joins the room)')
    check(
      host2.controls.every((c) => c.t !== 'host+'),
      'the rejected host never receives a host+/join confirmation',
    )

    // Departure: closing a client notifies the host.
    console.log('[ws-relay] departure')
    client.ws.close()
    await host.until(() => host.controls.some((c) => c.t === 'peer-' && c.id === clientId))
    check(
      host.controls.some((c) => c.t === 'peer-' && c.id === clientId),
      'host receives peer- when a client leaves',
    )

    host.ws.close()
    client2.ws.close()

    // Boundary hardening, against the real Durable Object.
    console.log('[ws-relay] hardening')
    const badRoom = await fetch(`http://localhost:${PORT}/ws/${encodeURIComponent('my room')}`)
    check(badRoom.status === 400, `a malformed room name is refused with 400 (${badRoom.status})`)

    const capRoom = `cap-${process.pid}`
    const capHost = openPeer('host', capRoom)
    await capHost.open
    const seated = []
    for (let i = 0; i < 8; i++) {
      const c = openPeer('client', capRoom)
      await c.open
      seated.push(c)
    }
    const ninth = openPeer('client', capRoom)
    await ninth.open.catch(() => {})
    const ninthRefused = await ninth.until(() => ninth.errored.msg !== null || ninth.closed.code !== null)
    check(ninthRefused && /409/.test(ninth.errored.msg ?? ''), `a ninth client is refused with 409 (${ninth.errored.msg})`)

    await capHost.until(() => capHost.controls.filter((c) => c.t === 'peer+').length === 8)
    const dropId = capHost.controls.find((c) => c.t === 'peer+').id
    capHost.ws.send(JSON.stringify({ t: 'drop', id: dropId }))
    const dropped = seated[0]
    // workerd under `wrangler dev` takes a few seconds to finish this close.
    await dropped.until(() => dropped.closed.code !== null, 15000)
    check(dropped.closed.code === 4003, `a client the host refused is closed by the relay (code ${dropped.closed.code})`)
    check(seated.slice(1).every((c) => c.closed.code === null), 'every other client stays connected')

    // Lines that fall. A caller says a name of its own making on every dial, and with it
    // gets back the seat the relay still counts as taken.
    console.log('[ws-relay] coming back')
    const name = (c) => c.repeat(32)
    const night = `night-${process.pid}`
    const odile = openPeer('host', night, name('a'))
    await odile.open
    const tam = openPeer('client', night, name('b'))
    await tam.open
    await odile.until(() => odile.controls.some((c) => c.t === 'peer+'))
    const tamId = odile.controls.find((c) => c.t === 'peer+').id
    check(!JSON.stringify([odile.texts, tam.texts]).includes(name('b')), `the name goes no further than the relay (the host reads ${tamId})`)

    tam.ws.send('ping')
    odile.ws.send('ping')
    await tam.until(() => tam.texts.includes('pong'))
    await odile.until(() => odile.texts.includes('pong'))
    check(tam.texts.includes('pong') && odile.texts.includes('pong'), 'a murmur is murmured back to, on both sides')
    check(odile.data.length === 0 && odile.controls.length === 1, 'and nobody else hears it')

    for (const [who, caller] of [['nobody in particular', undefined], ['somebody else', name('c')], ['the guest', name('b')]]) {
      const rival = openPeer('host', night, caller)
      await rival.open.catch(() => {})
      await rival.until(() => rival.errored.msg !== null)
      check(/409/.test(rival.errored.msg ?? ''), `the room is taken for ${who} (${rival.errored.msg})`)
    }
    check(odile.closed.code === null, 'and its host has noticed nothing')

    const odile2 = openPeer('host', night, name('a'))
    await odile2.open
    await tam.until(() => tam.controls.filter((c) => c.t === 'host+').length === 2)
    check(JSON.stringify(tam.controls.map((c) => c.t + (c.reason ?? ''))) === '["host+","host-error","host+"]', `the host itself gets in while the old line still stands (${JSON.stringify(tam.controls)})`)
    await odile2.until(() => odile2.controls.length > 0)
    check(odile2.controls[0]?.id === tamId, 'and finds the guest there under the same id')
    await odile.until(() => odile.closed.code !== null, 15000)
    check(odile.closed.code === 4004, `the old line is put away (code ${odile.closed.code})`)
    await sleep(300)
    check(tam.controls.length === 3, 'and nobody mourns it')

    const tam2 = openPeer('client', night, name('b'))
    await tam2.open
    await odile2.until(() => odile2.controls.length === 3)
    check(JSON.stringify(odile2.controls.slice(1)) === JSON.stringify([{ t: 'peer-', id: tamId, reason: 'error' }, { t: 'peer+', id: tamId }]), `so does the guest (${JSON.stringify(odile2.controls)})`)

    console.log('[ws-relay] broke off, or closed the door')
    odile2.ws.terminate()
    await tam2.until(() => tam2.controls.some((c) => c.t === 'host-'))
    check(tam2.controls.at(-1)?.reason === 'error', `a host whose line breaks broke off (${JSON.stringify(tam2.controls.at(-1))})`)
    const early = openPeer('client', night)
    await early.open
    await early.until(() => early.controls.length > 0)
    check(JSON.stringify(early.controls[0]) === '{"t":"nohost"}', 'whoever asks next hears only that there is none')
    const odile3 = openPeer('host', night, name('a'))
    await odile3.open
    await tam2.until(() => tam2.controls.at(-1)?.t === 'host+')
    odile3.ws.close(4005)
    await tam2.until(() => tam2.controls.at(-1)?.t === 'host-')
    check(tam2.controls.at(-1)?.reason === 'error', 'one who hangs up on a dead line says so (4005)')
    const odile4 = openPeer('host', night, name('a'))
    await odile4.open
    await tam2.until(() => tam2.controls.at(-1)?.t === 'host+')
    odile4.ws.close(1000)
    await tam2.until(() => tam2.controls.at(-1)?.t === 'host-')
    check(tam2.controls.at(-1)?.reason === 'remote', 'one who closes the door has closed it')
    const late = openPeer('client', night)
    await late.open
    await late.until(() => late.controls.length > 0)
    check(JSON.stringify(late.controls[0]) === '{"t":"nohost","left":true}', 'and whoever asks next hears that')

    const bigSender = seated[1]
    bigSender.ws.send(new Uint8Array(65536 + 257))
    await bigSender.until(() => bigSender.closed.code !== null)
    check(bigSender.closed.code === 1009, `a frame over the limit closes its sender with 1009 (${bigSender.closed.code})`)
    const fine = seated[2]
    fine.ws.send(new Uint8Array(65536))
    await capHost.until(() => capHost.data.length > 0)
    check(capHost.data.some((d) => d.length >= 65536), 'a 64 KiB frame still reaches the host')

    capHost.ws.close()
    for (const c of seated) c.ws.close()
  } finally {
    await wrangler.stop()
  }

  if (failures.length) {
    console.error(`\n[ws-relay] ${failures.length} FAILURE(S)`)
    process.exit(1)
  }
  console.log('\n[ws-relay] OK — all relay asserts passed')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
