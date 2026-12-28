// Bram is in the lobby with his boots on when the lift doors close on his signal.
// His page says that it is calling again, and then that it is back, and when Odile
// presses Start he goes with the others. If she starts without him he is let in late.
// And when it is Odile who is in the lift, his page does not send him to look at his wifi.
//
// Two real pages over the real relay. `node e2e/ws-lobby-line.mjs`; env as in crew.mjs.

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { BASE, check, dial, OUT, phone, playAll, via } from './crew.mjs'
import { startFaultProxy } from './ws-fault-proxy.mjs'

const road = await startFaultProxy(0, new URL(BASE).origin.replace(/^http/, 'ws'))
via(`ws://localhost:${road.port}/ws`)

const lobby = async (query) => {
  const host = await (await phone('Odile', undefined, undefined, 2, query)).open()
  await host.getByRole('button', { name: 'Host online game' }).tap()
  await host.waitForFunction(() => document.querySelector('#room-code')?.textContent?.length === 4, null, { timeout: 60000 })
  const code = await host.evaluate(() => document.querySelector('#room-code').textContent)
  const bram = await (await phone('Bram', undefined, undefined, 2, query)).open()
  await dial(bram, code)
  await aboard(host, 2)
  await sleep(500)
  return { host, bram }
}
const aboard = (page, n) => page.waitForFunction((n) => document.querySelectorAll('#players > *').length === n, n, { timeout: 30000 }).then(() => true, () => false)
/** What this page says from now on, each line once. */
const listen = (page) =>
  page.evaluate(() => {
    window.said = []
    const look = () => {
      const now = document.querySelector('#status')?.textContent
      if (now && now !== window.said.at(-1)) window.said.push(now)
    }
    look()
    setInterval(look, 30)
  })
const said = (page) => page.evaluate(() => window.said.join(' > '))
const buttons = (page) => page.evaluate(() => [...document.querySelectorAll('#actions button')].filter((b) => b.checkVisibility()).map((b) => b.textContent).join())
const shoot = (r, name) => Promise.all(['host', 'bram'].map((who) => r[who].screenshot({ path: join(OUT, `lobby-line-${name}-${who}.png`) })))
const playing = (page) => page.waitForFunction(() => (window.__sporefall?.phase ?? 'playing') === 'playing' && window.world?.tick > 30, null, { timeout: 30000 }).then(() => true, () => false)
const crew = (host) => host.evaluate(() => world.entities.filter((e) => e.playerCtl && !e.dead).map((e) => e.playerCtl.playerId).join())

await playAll({
  'a blink in the lobby': async () => {
    const r = await lobby()
    await shoot(r, 'before')
    await listen(r.bram)
    const way = await buttons(r.bram)
    await r.bram.evaluate(() => window.cutLines())
    await sleep(900)
    await shoot(r, 'away')
    check((await buttons(r.bram)) === way, 'while it calls, the page is still the lobby, with the same way out', await buttons(r.bram))
    await sleep(4500)
    await shoot(r, 'back')
    check((await said(r.bram)) === 'Connected — waiting for host to start > Connection lost — reconnecting… > Connected — waiting for host to start', 'he reads what is going on, start to end', await said(r.bram))
    check(await aboard(r.host, 2), 'and Odile has two on her list')
    check(await aboard(r.bram, 2), 'as he has')
    await r.host.getByRole('button', { name: 'Start game' }).tap()
    check((await playing(r.bram)) && (await playing(r.host)), 'Start takes them both')
    check((await crew(r.host)) === '0,1', 'one body each', await crew(r.host))
    await sleep(800)
    await shoot(r, 'run')
  },
  'the start comes in the middle of it': async () => {
    const r = await lobby()
    await listen(r.bram)
    await r.bram.evaluate(() => window.cutLines())
    await aboard(r.host, 1)
    await r.host.getByRole('button', { name: 'Start game' }).tap()
    check(await playing(r.host), 'Odile goes ahead')
    check(await playing(r.bram), 'and he is let in as soon as he is back', await said(r.bram))
    check((await crew(r.host)) === '0,1', 'one body each', await crew(r.host))
    await shoot(r, 'late')
  },
  "the host's line breaks": async () => {
    const r = await lobby('&p2p=0')
    await listen(r.bram)
    road.shut('host', true)
    // The relay on the live site hears of a cut line only after ten seconds or so.
    await r.bram.waitForFunction(() => /dropped out/.test(document.querySelector('#status')?.textContent), null, { timeout: 30_000 }).catch(() => {})
    await sleep(3_000)
    await shoot(r, 'host-out')
    check((await said(r.bram)) === 'Connected — waiting for host to start > The host dropped out — waiting…', 'he reads that it is the host who is out, and nothing about his own line', await said(r.bram))
    check(/Back to menu/.test(await buttons(r.bram)), 'and he can leave', await buttons(r.bram))
    road.shut('host', false)
    await r.bram.waitForFunction(() => /^Connected/.test(document.querySelector('#status')?.textContent), null, { timeout: 30_000 }).catch(() => {})
    await sleep(1_000)
    check((await said(r.bram)) === 'Connected — waiting for host to start > The host dropped out — waiting… > Connected — waiting for host to start', 'one line until she is back, and then the old one', await said(r.bram))
    check((await aboard(r.host, 2)) && (await aboard(r.bram, 2)), 'two on both lists')
    await r.host.getByRole('button', { name: 'Start game' }).tap()
    check((await playing(r.bram)) && (await playing(r.host)), 'and Start takes them both')
  },
  // The relay goes on counting a phone that is at the bottom of the sea, so Bram is let in
  // when he calls again, and then nobody says anything.
  'his line blinks, and the host has gone without a sound': async () => {
    const r = await lobby('&p2p=0')
    await listen(r.bram)
    road.shut('host', true, { unseen: true })
    await r.bram.evaluate(() => window.cutLines())
    const t0 = Date.now()
    await sleep(60_000)
    const story = 'Connected — waiting for host to start > Connection lost — reconnecting… > The host dropped out — waiting…'
    check((await said(r.bram)) === story, 'his own line first, then who is missing, and after a minute still that', await said(r.bram))
    await shoot(r, 'nobody-answers')
    await r.bram.waitForFunction(() => /^Lost the connection/.test(document.querySelector('#status')?.textContent), null, { timeout: 60_000 }).catch(() => {})
    const s = (Date.now() - t0) / 1000
    await sleep(200) // the listener looks every 30 ms
    check((await said(r.bram)) === `${story} > Lost the connection to the host` && s > 85 && s < 105, `after ${s.toFixed(0)} s he is told that it is over`, await said(r.bram))
    check(/Back to menu/.test(await buttons(r.bram)), 'with a way back', await buttons(r.bram))
    await shoot(r, 'told')
    road.shut('host', false)
  },
  // Tam has signed the visitors' book across both pages.
  'a name without end': async () => {
    const host = await (await phone('Odile')).open()
    await host.getByRole('button', { name: 'Host online game' }).tap()
    await host.waitForFunction(() => document.querySelector('#room-code')?.textContent?.length === 4, null, { timeout: 60000 })
    const code = await host.evaluate(() => document.querySelector('#room-code').textContent)
    const bram = await (await phone('Bram')).open()
    await dial(bram, code)
    const tams = await phone('Tam')
    await tams.ctx.addInitScript(() => {
      const u = new URL(location.href)
      u.searchParams.set('name', 'W'.repeat(16_300))
      history.replaceState(null, '', u)
    })
    const tam = await tams.open()
    await dial(tam, code)
    check(await aboard(bram, 3), 'three on the list of the friend who was there before')
    const row = (page) =>
      page.evaluate(() => {
        const last = document.querySelector('#players').lastElementChild
        const { left, right, height } = last.getBoundingClientRect()
        return { text: last.textContent, fits: left >= 0 && right <= innerWidth && height < 60 && document.documentElement.scrollWidth <= innerWidth }
      })
    for (const [width, height] of [[320, 568], [568, 320], [844, 390]]) {
      await bram.setViewportSize({ width, height })
      await sleep(400)
      const { text, fits } = await row(bram)
      check(text === `P3 · ${'W'.repeat(24)}` && fits, `${width}x${height}: twenty-four of the widest letters, on one line`, JSON.stringify({ text, fits }))
      await bram.screenshot({ path: join(OUT, `lobby-line-name-${width}.png`) })
    }
    await host.getByRole('button', { name: 'Start game' }).tap()
    check((await playing(host)) && (await playing(bram)) && (await playing(tam)), 'and Start takes all three')
    check((await crew(host)) === '0,1,2', 'one body each', await crew(host))
  },
  'the host goes home': async () => {
    const r = await lobby()
    await listen(r.bram)
    await r.host.close()
    await sleep(2500)
    check(/Host left/.test(await said(r.bram)) && !/reconnecting/.test(await said(r.bram)), 'that is told at once, and nobody calls an empty room', await said(r.bram))
  },
})
