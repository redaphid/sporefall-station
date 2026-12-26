// Bram's phone goes dark in a pocket. Asleep a page runs nothing: no ticks, no
// timers, and the clock leaps when it wakes. With the line still up the run is
// simply there again. With the line gone the phone looks for its host, and no menu
// is left standing over a game that has come back. Away longer than the host waits,
// it says that.
//
// `node e2e/ws-nap.mjs`; env as in crew.mjs. Two of the naps are over a minute.

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { check, crew, expire, OUT, playAll, room, seen } from './crew.mjs'

const words = (page) => page.locator('body').innerText().then((t) => t.replace(/\s+/g, ' '))
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

/** Stop everything on Bram's page, as sleep does. Returns the way to wake it. */
const pocket = async (r, { cut = false } = {}) => {
  await r.page.evaluate(() => {
    const s = window.__sporefall
    const said = s.onPhaseChange
    window.phases = []
    s.onPhaseChange = (p) => {
      window.phases.push(p)
      said?.(p)
    }
  })
  const cdp = await r.bram.ctx.newCDPSession(r.page)
  await cdp.send('Debugger.enable')
  const dark = new Promise((stopped) => cdp.once('Debugger.paused', stopped))
  void r.page
    .evaluate((cut) => {
      window.putBehind(true)
      if (cut) window.cutLines()
      debugger
    }, cut)
    .catch(() => {})
  await dark
  return async () => {
    await cdp.send('Debugger.resume')
    await cdp.send('Debugger.disable')
    await r.page.evaluate(() => window.putBehind(false))
  }
}
/** How long until the run is playing with no menu over it, or null. */
const backIn = async (page, ms) => {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    const ok = await page.evaluate(() => window.__sporefall.phase === 'playing' && window.__sporefall.linkStatus().session === 'live' && !document.querySelector('.sf-pause')?.checkVisibility())
    if (ok) return Date.now() - t0
    await sleep(50)
  }
  return null
}
const phases = (page) => page.evaluate(() => window.phases)

await playAll({
  'a minute in a pocket, line up': async (name) => {
    const r = await room()
    const wake = await pocket(r)
    await sleep(65_000)
    await wake()
    await sleep(1500)
    await r.page.screenshot({ path: join(OUT, 'nap-line-up.png') })
    const went = await phases(r.page)
    check(went.length === 0, `${name}: plays on without a word`, went)
    check((await backIn(r.page, 3000)) !== null, 'no menu over the game', (await words(r.page)).slice(0, 160))
    check(same(await seen(r.page), r.old), 'the same body, scrip and gun')
  },
  'a minute in a pocket, line gone': async (name) => {
    const r = await room()
    const wake = await pocket(r, { cut: true })
    await sleep(65_000)
    await wake()
    const ms = await backIn(r.page, 15_000)
    await r.page.screenshot({ path: join(OUT, 'nap-line-gone.png') })
    const went = await phases(r.page)
    check(ms !== null, `${name}: back in the run, no menu over it`, (await words(r.page)).slice(0, 160))
    check(!went.includes('ended'), `and never told it was lost (${ms} ms)`, went)
    check(same(await seen(r.page), r.old) && (await crew(r.host)).length === 2, 'the same body, scrip and gun')
  },
  'longer than the host waits': async (name) => {
    const r = await room()
    const wake = await pocket(r, { cut: true })
    await sleep(6000)
    await expire(r.host)
    await sleep(500)
    await wake()
    await r.page.waitForFunction(() => window.__sporefall.over, null, { timeout: 20_000 }).catch(() => {})
    await sleep(3000)
    await r.page.screenshot({ path: join(OUT, 'nap-too-long.png') })
    const said = await words(r.page)
    check(/Away too long/.test(said) && /DISCONNECTED/.test(said), `${name}: it says so`, said.slice(0, 200))
    check((await crew(r.host)).length === 1, 'nobody else took the seat')
  },
})
