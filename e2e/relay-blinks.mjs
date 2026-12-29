// The night ferry. Odile hosts, Bram plays, Cleo is still looking for the right deck.
// The relay is on the mainland, and the mainland has troubles of its own: lines fall,
// lines are counted that nobody holds, the whole exchange goes dark for three seconds.
// Whoever plays over a direct link should never know. Whoever does not should be told
// what is so, and be back in the same body when it is over.
//
// `node e2e/relay-blinks.mjs`; env as in crew.mjs. TEA=1 adds the room that nobody
// speaks in for six minutes, on a road that takes a line down after five without a
// word from the relay.
// WALKS: how often Bram changes networks, with nobody's phone busy: the count for a real evening.
// LEAVES: how many goodbyes to count. OLD_SITE: a site serving an older build, for the evening after an update.

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { BASE, check, crew, dial, exchange, OUT, phone, playAll, room, seen, settled, via } from './crew.mjs'
import { startUdpRoad } from './udp-road.mjs'
import { startFaultProxy } from './ws-fault-proxy.mjs'

// A preview is a page under a path of its own, and calls the same relay as everybody.
const road = await startFaultProxy(0, new URL(BASE).origin.replace(/^http/, 'ws'))
via(`ws://localhost:${road.port}/ws`)

const words = (page) => page.locator('body').innerText().then((t) => t.replace(/\s+/g, ' '))
const chip = (page) => page.evaluate(() => document.querySelector('[data-role="link-chip"]')?.textContent ?? '')
const link = (page) => page.evaluate(() => window.__sporefall.linkStatus())
const shot = (page, name) => page.screenshot({ path: join(OUT, `blink-${name}.png`) })

/** What Bram's page lived through from now on: its phases, and the longest time without
 * a picture of the world from the host. (Not `simTick`: that runs on by itself.) */
const watch = (page) =>
  page.evaluate(() => {
    const s = window.__sporefall
    const said = s.onPhaseChange
    window.log = { phases: [], stood: 0, chips: [] }
    s.onPhaseChange = (p) => (window.log.phases.push(p), said?.(p))
    let tick = -1
    let since = performance.now()
    clearInterval(window.logTimer)
    window.logTimer = setInterval(() => {
      const now = s.peekView().snapshot.tick
      // Read the clock before it is set again, or every short wait counts as none.
      window.log.stood = Math.max(window.log.stood, performance.now() - since)
      if (now !== tick) [tick, since] = [now, performance.now()]
      const chip = document.querySelector('[data-role="link-chip"]')?.textContent ?? ''
      const kind = chip.replace(/[\d.]+ ms/, '').trim()
      if (window.log.chips.at(-1) !== kind) window.log.chips.push(kind)
    }, 50)
  })
const lived = (page) => page.evaluate(() => window.log)
/** Once Bram knows that it is the host, no other story until the game goes on. */
const oneStory = async (page) => {
  const { chips } = await lived(page)
  const after = chips.slice(chips.indexOf('Waiting for host…') + 1)
  check(chips.includes('Waiting for host…') && !after.some((c) => /Reconnecting|Waiting/.test(c)), 'and told that once, up to the moment it goes on', JSON.stringify(chips))
}
const direct = (page) => page.waitForFunction(() => window.__sporefall.linkStatus().path === 'p2p', null, { timeout: 20_000 })
const until = async (what, ms = 20_000) => {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if (await what()) return Date.now() - t0
    await sleep(50)
  }
  return null
}
const playing = (page) => page.evaluate(() => window.__sporefall?.phase === 'playing' && !!window.__sporefall.peekView().self)

/** Bram thinks he is in, and Odile's phone thinks so too: she has him on a line, and he
 * sees her world go by. One without the other is a ghost. */
const together = async (r) => {
  const tick = () => r.page.evaluate(() => window.__sporefall.peekView().snapshot.tick)
  if (!(await playing(r.page)) || !(await r.host.evaluate(() => window.__sporefall.peersBySlot.has(1)))) return false
  const before = await tick()
  await sleep(250)
  return (await tick()) > before
}

/** Cleo turns up with the code. Is there a game behind it? */
const cleoComes = async (code) => {
  const cleo = await (await phone('Cleo')).open()
  await dial(cleo, code)
  const ms = await until(() => playing(cleo), 15_000)
  return { cleo, ms }
}
const undisturbed = async (page, name, ms) => {
  await sleep(ms)
  const { phases, stood, chips } = await lived(page)
  check(phases.length === 0 && (await playing(page)), `${name}: Bram plays on and is told nothing`, `${phases} | ${(await words(page)).slice(0, 120)}`)
  check(stood >= 45 && stood < 700, `the host's pictures kept coming (${Math.round(stood)} ms at the most between two)`, `${Math.round(stood)} ms`)
  check(chips.every((c) => c === 'P2P' || c === ''), 'the chip has nothing to say either', chips.join(' > '))
}
/** The direct link dies later on. Now the relay is needed. */
const thenOnTheRelay = async (page) => {
  await page.evaluate(() => window.cutLines('RTCPeerConnection'))
  const ms = await until(async () => (await link(page)).path === 'relay', 6_000)
  await sleep(1500)
  check(ms !== null && (await playing(page)) && (await link(page)).health === 'good', 'and when the direct link goes, the relay has them both', JSON.stringify(await link(page)))
}

const cases = {
  "in the run: the host's line breaks": async (name) => {
    const r = await room()
    await direct(r.page)
    await watch(r.page)
    road.kill('host')
    await undisturbed(r.page, name, 6_000)
    await shot(r.page, 'host-line')
    const { ms } = await cleoComes(r.code)
    check(ms !== null, `Cleo types the code and is in (${ms} ms)`)
    await thenOnTheRelay(r.page)
  },
  "in the run: the friend's line breaks": async (name) => {
    const r = await room()
    await direct(r.page)
    await watch(r.page)
    road.kill('client')
    await undisturbed(r.page, name, 6_000)
    await thenOnTheRelay(r.page)
    check((await crew(r.host)).length === 2, 'two in the crew, not three')
  },
  'in the run: the relay counts a host line that nobody holds': async (name) => {
    const r = await room()
    await direct(r.page)
    await watch(r.page)
    road.strand('host')
    await undisturbed(r.page, name, 6_000)
    const asHost = (query) => road.knock(`${road.path('host')}?role=host${query}`)
    check((await asHost('')) === 409, 'the room is taken for whoever asks')
    check((await asHost(`&caller=${'0'.repeat(32)}`)) === 409, 'whatever they call themselves')
    const { ms } = await cleoComes(r.code)
    check(ms !== null, `Cleo types the code and is in (${ms} ms)`)
  },
  'in the run: the relay is started again': async (name) => {
    if (!exchange) return
    const r = await room()
    await direct(r.page)
    await watch(r.page)
    await exchange.stop()
    await sleep(3_000)
    await exchange.start()
    await undisturbed(r.page, name, 9_000)
    const { ms } = await cleoComes(r.code)
    check(ms !== null, `Cleo types the code and is in (${ms} ms)`)
    await thenOnTheRelay(r.page)
  },
  // Bram walks out of the wifi. Both his lines are dead, and nobody has told anybody. He
  // dials again after two seconds, and two seconds is also what Odile's phone gives a
  // direct link that says nothing. "By the relay, then", it says to a line that has just
  // been hung up, and the next one takes that for its own. Mostly it is quicker than he
  // is, and says it to nobody; here it is busy for that second, as phones are.
  "the friend's phone changes networks": async (name) => {
    const udp = startUdpRoad()
    const times = Number(process.env.WALKS ?? 4)
    const r = await room({ udp, film: 'networks' })
    road.delay(process.env.WALKS ? 40 : 200)
    const waits = []
    for (let i = 1; i <= times; i++) {
      await direct(r.page)
      await sleep(1_000)
      // All of it in one moment, by the one clock that pages and film share.
      const at = Date.now() + 700
      await r.page.evaluate((at) => void setTimeout(() => window.cutLines('RTCPeerConnection'), at - Date.now()), at)
      if (!process.env.WALKS)
        await r.host.evaluate((at) => {
          setTimeout(() => {
            while (Date.now() < at + 2_800);
          }, at + 1_900 - Date.now())
        }, at)
      await sleep(at - Date.now() - 15)
      udp.mute(true)
      road.strand('client')
      const out = await until(async () => !(await playing(r.page)), 6_000)
      if (out === null) check(false, `${name}, time ${i}: Bram is out`, await chip(r.page))
      udp.mute(false)
      await sleep(1_000)
      if (i === 1) await shot(r.page, 'networks')
      const back = (await until(() => together(r), 12_000)) !== null
      waits.push(back ? ((Date.now() - at) / 1000).toFixed(1) : null)
      if (back) continue
      await shot(r.page, `networks-ghost-${i}`)
      const healed = await until(() => together(r), process.env.WALKS ? 1_000 : 100_000)
      console.log(`       time ${i}: ${healed === null ? 'never back' : `back after ${((Date.now() - at) / 1000).toFixed(1)} s`}. Bram reads "${await chip(r.page)}", phase ${await r.page.evaluate(() => window.__sporefall.phase)}`)
      if (healed === null) break
    }
    road.delay(0)
    check(waits.length === times && !waits.includes(null), `${name}: back each time, and his host knows it (after ${waits.join(', ')} s)`, JSON.stringify(waits))
    check(JSON.stringify(await seen(r.page)) === JSON.stringify(r.old), 'in the same body, with scrip and gun', JSON.stringify([r.old, await seen(r.page)]))
    await direct(r.page)
    await r.host.evaluate(() => (world.entities.find((e) => e.playerCtl?.playerId === 1).playerCtl.cash = 777))
    check((await until(async () => (await seen(r.page))?.scrip === 777, 8_000)) !== null, 'and what is his is still told him, by the new direct link', JSON.stringify(await seen(r.page)))
    await shot(r.page, 'networks-after')
    await udp.close()
  },
  'no direct link: the host is out for a while': async (name) => {
    const r = await room({ query: '&p2p=0' })
    await watch(r.page)
    road.shut('host', true)
    // A relay behind a proxy hears of it ten seconds later than one next door.
    const told = await until(async () => (await chip(r.page)) === 'Waiting for host…', 14_000)
    await sleep(500)
    await shot(r.page, 'host-out')
    check(told !== null, `${name}: Bram reads whose line it is (after ${told} ms)`, await chip(r.page))
    check(/The host dropped out/.test(await words(r.page)), 'and what is being done about it', (await words(r.page)).slice(0, 200))
    await r.host.getByRole('button', { name: '☰' }).tap().catch(() => r.host.keyboard.press('Escape'))
    await sleep(300)
    await shot(r.host, 'host-menu')
    check(/no connection/.test(await words(r.host)), "the host's menu says the code opens nothing", (await words(r.host)).slice(0, 200))
    await sleep(2_000)
    road.shut('host', false)
    const ms = await until(() => playing(r.page))
    const now = await settled(r.page)
    check(ms !== null && JSON.stringify(now) === JSON.stringify(r.old), `back ${ms} ms after the host, same body, scrip and gun`, JSON.stringify([r.old, now]))
    check(!(await lived(r.page)).phases.includes('ended'), 'and never told that the host had left', (await lived(r.page)).phases)
    await oneStory(r.page)
    await sleep(500)
    check(!/no connection/.test(await words(r.host)), 'the code is good again', (await words(r.host)).slice(0, 200))
  },
  'no direct link: the host walks into a lift, and the relay sees nobody go': async (name) => {
    const r = await room({ query: '&p2p=0' })
    await watch(r.page)
    road.shut('host', true, { unseen: true })
    const told = await until(async () => (await chip(r.page)) === 'Waiting for host…', 14_000)
    await sleep(3_000)
    await shot(r.page, 'host-in-the-lift')
    check(told !== null, `${name}: Bram reads whose line it is (after ${told} ms)`, await chip(r.page))
    check(/The host dropped out/.test(await words(r.page)), 'and what is being done about it', (await words(r.page)).slice(0, 200))
    road.shut('host', false)
    const ms = await until(() => playing(r.page))
    const now = await settled(r.page)
    check(ms !== null && JSON.stringify(now) === JSON.stringify(r.old), `the doors open: back ${ms} ms later, same body, scrip and gun`, JSON.stringify([r.old, now]))
    check(!(await lived(r.page)).phases.includes('ended'), 'and never told that the host had left', (await lived(r.page)).phases)
    await oneStory(r.page)
  },
  "the friend's line breaks and the host goes home": async (name) => {
    for (const query of ['', '&p2p=0']) {
      const r = await room({ query })
      if (!query) await direct(r.page)
      road.shut('client', true)
      await r.host.evaluate(() => window.__sporefall.close()) // "Main menu", not a page that may come back
      await sleep(700)
      road.shut('client', false)
      const ms = await until(async () => /HOST LEFT/.test(await words(r.page)), 100_000)
      await shot(r.page, `gone-home${query ? '-relay' : ''}`)
      check(ms !== null && ms < 12_000, `${name}: Bram knows after ${ms === null ? 'never' : (ms / 1000).toFixed(1) + ' s'}${query ? ' (relay only)' : ''}`, (await words(r.page)).slice(0, 160))
    }
  },
  // The goodbye comes over the direct link, "they are gone" over the relay, and a busy
  // host reads both in one go, in any order. Once in thirty or forty times it is the
  // wrong one, so here it is staged: this host reads the direct link a tenth of a second
  // late. LEAVES=30 for a count instead, with a host who is merely busy.
  'a friend leaves, and the host hears it from the relay first': async (name) => {
    const r = await room({})
    const count = Number(process.env.LEAVES ?? 0)
    const heard = () => r.host.evaluate(() => !!window.__sporefall.crewLines().find((l) => l.slot === 1)?.left)
    const waits = []
    for (let i = 0; i < (count || 4); i++) {
      if (!count) {
        // On the channels of the next link. This one ends as it began.
        await r.host.evaluate(() => {
          if (window.lagging) return
          window.lagging = true
          for (const on of ['onmessage', 'onclose']) {
            const plain = Object.getOwnPropertyDescriptor(RTCDataChannel.prototype, on)
            Object.defineProperty(RTCDataChannel.prototype, on, {
              ...plain,
              set(hear) {
                plain.set.call(this, hear && ((e) => setTimeout(() => hear.call(this, e), 100)))
              },
            })
          }
        })
        await r.page.reload()
        await r.bram.online(r.page)
        await dial(r.page, r.code)
        await settled(r.page)
      }
      await direct(r.page)
      await sleep(500)
      if (count)
        await r.host.evaluate(() =>
          setTimeout(() => {
            const till = performance.now() + 600
            while (performance.now() < till);
          }, 30),
        )
      await r.page.evaluate(() => void window.__sporefall.close())
      waits.push(await until(heard, 6_000))
      if (count && i < count - 1) {
        await r.page.close()
        r.page = await r.bram.open()
        await dial(r.page, r.code)
        await settled(r.page)
      }
    }
    const lost = waits.filter((w) => w === null).length
    check(lost === 0, `${name}: ${waits.length - lost} goodbyes of ${waits.length} are heard all the same`, JSON.stringify(waits))
  },
  "in the lobby: the host's line breaks": async (name) => {
    const odile = await phone('Odile')
    const host = await odile.open()
    await host.getByRole('button', { name: 'Host online game' }).tap()
    await host.waitForFunction(() => document.querySelector('#room-code')?.textContent?.length === 4, null, { timeout: 60_000 })
    const code = await host.evaluate(() => document.querySelector('#room-code').textContent)
    const status = () => host.evaluate(() => document.querySelector('#status').textContent)
    const before = await status()
    road.kill('host')
    await sleep(1_500)
    check((await status()) === before, `${name}: a blink is not worth a word`, await status())
    const bram = await (await phone('Bram')).open()
    await dial(bram, code)
    check((await until(() => host.evaluate(() => document.querySelectorAll('#players > *').length === 2), 15_000)) !== null, 'and Bram gets in with the code', (await words(bram)).slice(0, 160))
    await bram.close()
    road.shut('host', true)
    await sleep(3_000)
    await shot(host, 'lobby-shut')
    check(/No connection/.test(await status()), 'three seconds without a line are', await status())
    const at = () => host.getByRole('button', { name: 'Start game' }).boundingBox().then((b) => Math.round(b.y))
    const shutAt = await at()
    road.shut('host', false)
    const ms = await until(async () => (await status()) === before, 12_000)
    await shot(host, 'lobby-open')
    check(ms !== null, `the word goes when the room is back (${ms} ms)`, await status())
    check((await at()) === shutAt, 'and Start has not moved under the thumb', `${shutAt} > ${await at()}`)
  },
  'six minutes of tea': async (name) => {
    if (!process.env.TEA) return
    road.hush(300_000)
    const odile = await phone('Odile')
    const host = await odile.open()
    await host.getByRole('button', { name: 'Host online game' }).tap()
    await host.waitForFunction(() => document.querySelector('#room-code')?.textContent?.length === 4, null, { timeout: 60_000 })
    const code = await host.evaluate(() => document.querySelector('#room-code').textContent)
    const from = road.count('host')
    await sleep(360_000)
    const said = road.count('host') - from
    const bram = await (await phone('Bram')).open()
    await dial(bram, code)
    check((await until(() => host.evaluate(() => document.querySelectorAll('#players > *').length === 2), 15_000)) !== null, `${name}: the code still works`, (await words(bram)).slice(0, 160))
    check(said >= 12 && said <= 15, `for ${said} murmurs of the host's`)
    road.hush(0)
  },
}

// The evening after an update: one page is from before it, or the relay is.
if (process.env.OLD_SITE)
  for (const [who, sites] of [
    ['an old host', { hostSite: process.env.OLD_SITE }],
    ['an old friend', { friendSite: process.env.OLD_SITE }],
  ])
    cases[`${who}, everybody else new`] = async (name) => {
      const r = await room(sites)
      await direct(r.page)
      await sleep(1_000)
      road.kill('client')
      const ms = await until(() => playing(r.page), 12_000)
      await sleep(6_000)
      check(ms !== null && (await playing(r.page)), `${name}: Bram's line breaks, and Bram is in the run`, (await words(r.page)).slice(0, 160))
      check(JSON.stringify(await seen(r.page)) === JSON.stringify(r.old), 'in the same body', JSON.stringify(await seen(r.page)))
      const { ms: third } = await cleoComes(r.code)
      check(third !== null, `Cleo gets in too (${third} ms)`)
    }

await playAll(cases)
