// Odile hosts from a boat with one bar, and three friends are on the relay too. What
// the host's phone has to show is more than its line carries. The friends are to see fewer
// pictures of the room then, and not older and older ones.
//
// Four phones over the real relay, Odile's upload held at so many kbit/s (thin() in
// ws-fault-proxy.mjs). For a minute: how old is the newest picture on each friend's phone,
// at any moment of it, and how many come in a second? Then the host's phone sleeps for half a minute, with the
// relay's echoes unread in it; and an evening with Bram on a direct line and two on the relay.
// The last three: all three friends on a direct line, and Odile's upload thin again
// (udp-road.mjs, on this machine, wherever the page itself comes from).
//
// Env: see crew.mjs.

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { BASE, check, dial, inPlay, OUT, phone, playAll, via } from './crew.mjs'
import { startUdpRoad } from './udp-road.mjs'
import { startFaultProxy } from './ws-fault-proxy.mjs'

const FLOOR = 4
const MINUTE = Number(process.env.SECONDS ?? 60)
const TICK_MS = 1000 / 30

/** `direct` have a line of their own to Odile, past the road: a thin one is not theirs. */
const party = async (road, direct = [], udp) => {
  via(`ws://localhost:${road.port}/ws`)
  const open = async (name) => {
    const p = await phone(name, BASE, undefined, 1, direct.includes(name) ? '' : '&p2p=0')
    await udp?.lead(p, name === 'Odile' ? 'host' : name)
    return p.open()
  }
  const host = await open('Odile')
  await host.getByRole('button', { name: 'Host online game' }).tap()
  await host.waitForFunction(() => document.querySelector('#room-code')?.textContent?.length === 4, null, { timeout: 60_000 })
  const code = await host.evaluate(() => document.querySelector('#room-code').textContent)
  const friends = []
  for (const name of ['Bram', 'Cleo', 'Tam']) {
    friends.push(await open(name))
    await dial(friends.at(-1), code)
    await host.waitForFunction((n) => document.querySelectorAll('#players > *').length === n, friends.length + 1, { timeout: 60_000 })
  }
  via(undefined)
  await host.getByRole('button', { name: 'Start game' }).tap()
  for (const f of friends) await inPlay(f)
  // None of the four dies of it, and none is asked to choose a card.
  await host.evaluate(() =>
    setInterval(() => {
      for (const e of world.entities) {
        if (!e.playerCtl) continue
        e.health.hp = e.health.max
        delete e.playerCtl.draft
      }
    }, 30),
  )
  for (let floor = 2; floor <= FLOOR; floor++) {
    await host.evaluate(() => {
      world.mission.complete = world.mission.exitUnlocked = true
      const me = world.entities.find((e) => e.playerCtl?.playerId === 0)
      Object.assign(me.pos, { x: world.level.exit.x + 0.5, y: world.level.exit.y + 0.5 })
    })
    await host.waitForFunction((n) => world.floor === n, floor, { timeout: 60_000 })
    await sleep(1000)
  }
  // All four into the liveliest room there is, and when it has gone quiet into the next.
  await host.evaluate(() => {
    const visit = () => {
      const folk = world.entities.filter((e) => e.kind === 'npc' && !e.dead)
      const lively = (a) => folk.filter((e) => Math.hypot(e.pos.x - a.pos.x, e.pos.y - a.pos.y) < 8).length
      const best = folk.sort((a, b) => lively(b) - lively(a))[0]
      let i = 0
      for (const e of world.entities) if (e.playerCtl) Object.assign(e.pos, { x: best.pos.x + 0.6 * (i++ % 2), y: best.pos.y })
    }
    visit()
    setInterval(visit, 7000)
  })
  await sleep(3000)
  return { host, friends }
}

/** On every friend's phone, over so many seconds: the age of the newest picture in ms
 * (middle and worst), and pictures a second. */
const look = async ({ host, friends }, seconds) => {
  const age = friends.map(() => [])
  const had = friends.map(() => new Set())
  const until = Date.now() + seconds * 1000
  while (Date.now() < until) {
    const [now, ...ticks] = await Promise.all([host.evaluate(() => world.tick), ...friends.map((f) => f.evaluate(() => window.__sporefall.lastSnapTick))])
    ticks.forEach((t, i) => {
      if (t < 0) return // let in again this moment, and shown nothing yet
      age[i].push((now - t) * TICK_MS)
      had[i].add(t)
    })
    await sleep(20)
  }
  return age.map((a, i) => ({ middle: a.sort((x, y) => x - y)[a.length >> 1], worst: a.at(-1), perSecond: had[i].size / seconds }))
}
const say = (l) => l.map((f) => `${(f.middle / 1000).toFixed(1)} s (${(f.worst / 1000).toFixed(1)}), ${f.perSecond.toFixed(1)}/s`).join(' | ')

const roadTo = async (awayMs) => {
  const road = await startFaultProxy(0, new URL(BASE).origin.replace(/^http/, 'ws'))
  road.delay(awayMs / 2)
  return road
}

/** Odile leaves the room. Do they see it? */
const pictures = async (r, name) => {
  await r.host.evaluate(() => {
    const me = world.entities.find((e) => e.playerCtl?.playerId === 0)
    me.playerCtl.cash = 777
    me.pos.y += 2
  })
  await sleep(1500)
  await Promise.all([r.host, ...r.friends].map((p, i) => p.screenshot({ path: join(OUT, `thin-line-${name}-${['host', 'bram', 'cleo', 'tam'][i]}.png`) })))
}

/** Odile's line at so many kbit/s, the relay so far away, for a minute. */
const evening = async (kbit, awayMs) => {
  const road = await roadTo(awayMs)
  const r = await party(road)
  const well = await look(r, 10)
  console.log(`       with room on the line: ${say(well)}`)
  road.thin('host', kbit)
  const late = await look(r, MINUTE)
  console.log(`       a minute at ${kbit} kbit/s: ${say(late)}`)
  await pictures(r, `${kbit}-${awayMs}`)
  await road.close()
  // Four pages on one machine: ten a second is more than they may manage.
  return { late, share: Math.min(...late.map((f, i) => f.perSecond / well[i].perSecond)) }
}

/** Odile's phone in a pocket: nothing runs on that page and nothing it is sent is read. */
const pocket = async (host, ms) => {
  const cdp = await host.context().newCDPSession(host)
  await cdp.send('Debugger.enable')
  await cdp.send('Debugger.pause')
  await sleep(ms)
  await cdp.send('Debugger.resume')
  await cdp.detach()
}

/** "Main menu", when there is a great deal to tell and the line takes next to nothing any
 * more. (What there is to tell is a stand-in: letters of no kind, which nobody opens.) */
const goesHome = async (r, udp) => {
  udp.thin(2)
  await r.host.evaluate(() => {
    for (const { queue } of window.__sporefall.peersBySlot.values()) for (let i = 0; i < 300; i++) queue.queueReliable(new Uint8Array(600))
  })
  await sleep(500)
  const pressed = Date.now()
  const told = Promise.all(
    r.friends.map(async (f) => {
      const title = () => document.querySelector('[data-role="pause-title"]')?.textContent === 'HOST LEFT'
      return (await f.waitForFunction(title, null, { timeout: 20_000 }).then(() => true, () => false)) ? Date.now() - pressed : Infinity
    }),
  )
  const home = await r.host.evaluate(async () => {
    const now = performance.now()
    await Promise.race([window.__sporefall.close(), new Promise((f) => setTimeout(f, 15_000))])
    return Math.round(performance.now() - now)
  })
  console.log(`       the host goes home: ${home} ms, and the friends read it after ${(await told).join(', ')} ms`)
  check(home < 900, 'the host is home within a second, whatever the line still owes', String(home))
  check((await told).every((ms) => ms < 2000), 'and nobody wonders where they went', (await told).join())
}

const straight = (kbit, oldest, most, least) => async (name) => {
  console.log(`     ${name}`)
  const road = await roadTo(60)
  const udp = startUdpRoad()
  udp.delay(30)
  const r = await party(road, ['Odile', 'Bram', 'Cleo', 'Tam'], udp)
  await sleep(3000)
  const paths = () => Promise.all(r.friends.map((f) => f.evaluate(() => sporefall.session().link?.path)))
  check((await paths()).join() === 'p2p,p2p,p2p', 'all three have a direct line', (await paths()).join())
  const well = await look(r, 10)
  console.log(`       with room on the line: ${say(well)}`)
  udp.thin(kbit)
  const late = await look(r, MINUTE)
  console.log(`       a minute at ${kbit} kbit/s: ${say(late)} (${Math.round(udp.behind())} ms in the modem)`)
  check(late.every((f) => f.middle < oldest), `nobody looks at a room older than ${oldest / 1000} s`, say(late))
  check(late.every((f) => f.worst < most), `and never at one older than ${most / 1000} s`, say(late))
  check(late.every((f, i) => f.perSecond >= least * well[i].perSecond), `and at least ${least * 100} in a hundred pictures of it come through`, say(late))
  check((await paths()).join() === 'p2p,p2p,p2p', 'and all three still have it', (await paths()).join())
  await pictures(r, `straight-${kbit}`)
  await goesHome(r, udp)
  await Promise.all([road.close(), udp.close()])
}

const others = {
  // Cleo's own line is fine, and so is Odile's.
  "Cleo is out for good and watches, and Bram's line gets thin": async (name) => {
    console.log(`     ${name}`)
    const road = await roadTo(60)
    const udp = startUdpRoad()
    udp.delay(30)
    const r = await party(road, ['Odile', 'Bram', 'Cleo', 'Tam'], udp)
    await r.host.evaluate(() => (world.entities.find((e) => e.playerCtl?.playerId === 2).dead = true))
    await sleep(6000) // three by her own body, and then with whoever is nearest
    const paths = () => Promise.all(r.friends.map((f) => f.evaluate(() => sporefall.session().link?.path)))
    check((await paths()).join() === 'p2p,p2p,p2p', 'all three have a direct line', (await paths()).join())
    const watching = await r.friends[1].evaluate(() => document.body.innerText.match(/Watching \S+/i)?.[0])
    check(!!watching, `she sits with a friend (${watching})`)
    const well = await look(r, 15)
    console.log(`       every line with room: ${say(well)}`)
    udp.narrow('Bram', 30) // fifty was thin once; the pictures have grown smaller since
    await sleep(5000)
    const late = await look(r, 30)
    console.log(`       Bram's at 30 kbit/s: ${say(late)}`)
    const [bram, cleo, tam] = late.map((f, i) => f.perSecond / well[i].perSecond)
    check(bram < 0.7, 'Bram sees fewer pictures', say(late))
    check(tam > 0.85, 'Tam, who is up, sees as many as before', say(late))
    check(cleo > 0.85, 'and so does Cleo', say(late))
    await pictures(r, 'watching')
    await Promise.all([road.close(), udp.close()])
  },
  'the host sleeps for half a minute': async (name) => {
    console.log(`     ${name}`)
    const road = await roadTo(60)
    const r = await party(road)
    road.thin('host', 300)
    await sleep(5000)
    const before = await look(r, 10)
    console.log(`       before it: ${say(before)}`)
    await pocket(r.host, 30_000)
    const woke = Date.now()
    const second = await look(r, 2)
    console.log(`       the first two seconds: ${say(second)}`)
    const after = await look(r, 10)
    console.log(`       and the ten after them: ${say(after)} (${((Date.now() - woke) / 1000).toFixed(0)} s awake)`)
    await road.close()
    check(after.every((f) => f.middle < 500), 'two seconds after waking nobody looks at an old room', say(after))
    check(after.every((f, i) => f.perSecond > 0.85 * before[i].perSecond), 'and every picture comes through again', say(after))
  },
  'one on a direct line, two on the relay, at 180 kbit': async (name) => {
    console.log(`     ${name}`)
    const road = await roadTo(60)
    const r = await party(road, ['Odile', 'Bram'])
    const paths = await Promise.all(r.friends.map((f) => f.evaluate(() => sporefall.session().link?.path)))
    check(paths.join() === 'p2p,relay,relay', 'Bram has a direct line, Cleo and Tam have none', paths.join())
    const well = await look(r, 10)
    console.log(`       with room on the line: ${say(well)}`)
    road.thin('host', 180)
    const late = await look(r, MINUTE)
    console.log(`       a minute at 180 kbit/s: ${say(late)}`)
    await road.close()
    check(late[0].perSecond > 0.85 * well[0].perSecond && late[0].middle < 300, 'Bram gets every picture, and at once', say(late))
    check(late.slice(1).every((f) => f.middle < 800), 'the two on the relay look at a room no older than 0.8 s', say(late))
  },
}

await playAll({
  ...Object.fromEntries(
    [
      [100, 60, 15, 1.5],
      [180, 60, 40, 0.8],
      [300, 60, 85, 0.5],
      [300, 300, 85, 0.6],
    ].map(([kbit, awayMs, percent, oldest]) => [
      `at ${kbit} kbit, ${awayMs} ms away`,
      async (name) => {
        console.log(`     ${name}`)
        const { late, share } = await evening(kbit, awayMs)
        check(late.every((f) => f.middle < oldest * 1000), `nobody looks at a room older than ${oldest} s`, say(late))
        check(share > percent / 100, `and at least ${percent} in a hundred pictures of it come through`, say(late))
      },
    ]),
  ),
  ...others,
  'straight, 100 kbit': straight(100, 3000, 8000, 0.08),
  'straight, 180 kbit': straight(180, 1000, 2000, 0.3),
  'straight, 300 kbit': straight(300, 500, 1200, 0.7),
})
