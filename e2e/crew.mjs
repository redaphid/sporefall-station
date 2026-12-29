// Odile hosts, Bram joins by the code: the setup shared by the films about losing
// each other and coming back. Real pages over the real relay: `wrangler dev` over
// a built dist/, or the relay of a deployed site.
//
// Env: BASE_URL (a deployed site), WS_E2E_PORT (8787), E2E_OUT, E2E_CHROMIUM or
// PW_CHROME, ONLY (part of a case's name), FRIEND_SITE (where the friends have their page
// from: another build, as in the minutes after a deploy).

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import { startWrangler } from './ws-lib.mjs'

const PORT = Number(process.env.WS_E2E_PORT ?? 8787)
export const BASE = (process.env.BASE_URL ?? `http://localhost:${PORT}`).replace(/\/$/, '')
export const OUT = process.env.E2E_OUT ?? 'e2e/output'
mkdirSync(OUT, { recursive: true })

let failed = 0
export const check = (ok, what, got = '') => {
  if (!ok) failed++
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : ` (${got})`}`)
}

let relay = process.env.BASE_URL ? null : await startWrangler(PORT)
/** The relay under `wrangler dev`, to be shut down and started again. */
export const exchange = relay && {
  stop: () => relay.stop(),
  start: async () => {
    relay = await startWrangler(PORT)
  },
}
/** From here on every page finds the relay down this road (ws-fault-proxy.mjs). */
export const via = (url) => {
  road = url
}
let road
const browser = await chromium.launch({
  executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
})
const SIZE = { width: 740, height: 360 }
const errs = []
const open = []

/** One phone: its pages share storage and locks. `scale` 1 draws a quarter of the dots:
 * where there is no GPU, drawing them all leaves a page that is also being hammered on
 * no time for its line. */
export const phone = async (name, site = BASE, film, scale = 2, query = '') => {
  const ctx = await browser.newContext({
    viewport: SIZE,
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: scale,
    ...(film ? { recordVideo: { dir: join(OUT, `come-back-${film}`), size: SIZE } } : {}),
  })
  // Headless pages are all "visible" at once, so a tab is put behind by hand.
  open.push(ctx)
  // LEFT=1: whoever holds it is left-handed.
  if (process.env.LEFT) await ctx.addInitScript(() => localStorage.setItem('sporefall.settings', '{"leftHanded":true}'))
  await ctx.addInitScript(() => {
    let behind = false
    Object.defineProperty(document, 'visibilityState', { get: () => (behind ? 'hidden' : 'visible') })
    Object.defineProperty(document, 'hidden', { get: () => behind })
    window.putBehind = (b) => {
      behind = b
      document.dispatchEvent(new Event('visibilitychange'))
    }
    // Every line this page has out, so a film can cut them all.
    const lines = []
    for (const kind of ['WebSocket', 'RTCPeerConnection']) {
      const Line = window[kind]
      window[kind] = class extends Line {
        constructor(...a) {
          super(...a)
          lines.push([kind, this])
        }
      }
    }
    window.cutLines = (only) => {
      for (const [kind, line] of lines.splice(0)) {
        if (!only || kind === only) line.close()
        else lines.push([kind, line])
      }
    }
  })
  const line = site === BASE && !road ? '' : `&ws=${encodeURIComponent(road ?? `${BASE.replace(/^http/, 'ws')}/ws`)}`
  /** To the online screen. Also after Main menu, which drops the address's `?e2e`. */
  const online = async (page) => {
    await page.goto(`${site}/?name=${name}&e2e&seed=3${line}${query}`)
    await page.getByRole('button', { name: /Play online/ }).tap()
    return page
  }
  return {
    ctx,
    online,
    open: async () => {
      const page = await ctx.newPage()
      page.on('pageerror', (e) => errs.push(`${name}: ${e}`))
      return online(page)
    },
  }
}
export const dial = async (page, code) => {
  await page.locator('[data-role="online-code"]').fill(code)
  await page.getByRole('button', { name: 'Join', exact: true }).tap()
}
export const inPlay = (page) => page.waitForFunction(() => window.__sporefall?.phase === 'playing' && window.__sporefall.peekView().self, null, { timeout: 60000 })

/** A room with Odile hosting and Bram in it, on a quiet floor, Bram with things to
 * lose. `third` names one more to stand by; `plug` runs first on each page of Bram's;
 * `query` goes on both their addresses; `udp` is a road of udp-road.mjs, for the link
 * between them. */
export const room = async ({ hostSite, friendSite = process.env.FRIEND_SITE, film, third, plug, scale, query, udp } = {}) => {
  const odile = await phone('Odile', hostSite, film && `${film}-host`, scale, query)
  await udp?.lead(odile, 'host')
  const host = await odile.open()
  await host.getByRole('button', { name: 'Host online game' }).tap()
  await host.waitForFunction(() => document.querySelector('#room-code')?.textContent?.length === 4, null, { timeout: 60000 })
  const code = await host.evaluate(() => document.querySelector('#room-code').textContent)
  const bram = await phone('Bram', friendSite, film && `${film}-friend`, scale, query)
  if (plug) await bram.ctx.addInitScript(plug)
  await udp?.lead(bram, 'Bram')
  const page = await bram.open()
  await dial(page, code)
  const aboard = (n) => host.waitForFunction((n) => document.querySelectorAll('#players > *').length === n, n, { timeout: 60000 })
  await aboard(2)
  const standby = third && (await (await phone(third, friendSite)).open())
  if (standby) {
    await dial(standby, code)
    await aboard(3)
  }
  await host.getByRole('button', { name: 'Start game' }).tap()
  await inPlay(page)
  if (standby) await inPlay(standby)
  await host.evaluate(() => {
    // The hour is late: whatever is aboard has seen them long ago (systems/calm.ts).
    delete world.calm
    for (const e of world.entities) {
      if (e.ai) e.dead = true
      if (!e.playerCtl) continue
      delete e.playerCtl.draft
      e.playerCtl.cash = 100 + e.playerCtl.playerId
      sporefall.verb(`addMod ${e.id} rapid`)
    }
  })
  await sleep(1200)
  return { host, code, bram, page, third: standby, old: await seen(page) }
}
/** Who this screen says it is, and what it says they carry. */
export const seen = (page) =>
  page.evaluate(() => {
    const s = window.__sporefall?.peekView().self
    return s ? { id: s.id, scrip: s.playerCtl.cash, mods: (s.loadout.inventory[0]?.mods ?? []).length } : null
  })
export const crew = (host) => host.evaluate(() => world.entities.filter((e) => e.playerCtl && !e.dead).map((e) => ({ id: e.id, scrip: e.playerCtl.cash, stun: e.status?.stun ?? 0 })))
export const settled = async (page) => {
  await inPlay(page)
  await sleep(1200)
  return seen(page)
}
/** Stop everything on Bram's page, as sleep does. Returns the way to wake it. */
export const pocket = async (r, { cut = false } = {}) => {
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
/** The whole app stands still, as in a real pocket: not only the page's script but the
 * process that takes in its post, so on waking it is anybody's guess which is heard
 * first, an alarm or a letter. Returns the way to wake it. */
export const suspend = async (page) => {
  await page.evaluate(() => window.putBehind(true))
  const cdp = await browser.newBrowserCDPSession()
  const { processInfo } = await cdp.send('SystemInfo.getProcessInfo')
  await cdp.detach()
  // Which of them is this page's? The one it cannot answer without.
  for (const { id } of processInfo.filter((p) => p.type === 'renderer')) {
    process.kill(id, 'SIGSTOP')
    if ((await Promise.race([page.evaluate(() => 'awake').catch(() => 'awake'), sleep(700).then(() => 'gone')])) === 'gone')
      return async () => {
        process.kill(id, 'SIGCONT')
        await page.evaluate(() => window.putBehind(false))
      }
    process.kill(id, 'SIGCONT')
  }
  throw new Error('no process belongs to this page')
}
/** The host's five minutes, gone by. */
export const expire = (host) => host.evaluate(() => void (world.tick += 9100))

/** Play each case on a crew of its own, then say how it went. */
export const playAll = async (cases) => {
  // A slip in the name must not end in "all pass": nobody was on.
  if (process.env.ONLY && !Object.keys(cases).some((name) => name.includes(process.env.ONLY))) check(false, 'no such scene', process.env.ONLY)
  for (const [name, play] of Object.entries(cases)) {
    if (process.env.ONLY && !name.includes(process.env.ONLY)) continue
    try {
      await play(name)
    } catch (e) {
      check(false, name, String(e).slice(0, 600))
      for (const [i, page] of open.flatMap((c) => c.pages()).entries()) await page.screenshot({ path: join(OUT, `come-back-fail-${i}.png`) }).catch(() => {})
    }
    for (const ctx of open.splice(0)) await ctx.close().catch(() => {})
  }
  check(errs.length === 0, 'no page errors', errs.join(' | '))
  await browser.close()
  await relay?.stop()
  console.log(failed ? `${failed} failed` : 'all pass')
  process.exit(failed ? 1 : 0)
}
