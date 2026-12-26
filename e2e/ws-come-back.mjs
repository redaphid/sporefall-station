// Bram gets off the bus and on again. A friend who closes the game mid-run and
// joins again by the code gets their own body back, with everything on it: by
// the menu, by a closed page, in a new tab over the old one. Two windows side by
// side stay two players, and a place given up is a new body, as for anyone.
//
// Real pages, the real relay, real Web Locks and storage. `node e2e/ws-come-back.mjs`
// boots `wrangler dev` over a built dist/. Env:
//   BASE_URL   play a deployed site instead (it brings its own relay)
//   OLD_URL    an older build's pages, played with this one both ways round
//   WS_E2E_PORT (8787), E2E_OUT, E2E_CHROMIUM or PW_CHROME

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import { startWrangler } from './ws-lib.mjs'

const PORT = Number(process.env.WS_E2E_PORT ?? 8787)
const BASE = (process.env.BASE_URL ?? `http://localhost:${PORT}`).replace(/\/$/, '')
const OLD = process.env.OLD_URL?.replace(/\/$/, '')
const OUT = process.env.E2E_OUT ?? 'e2e/output'
mkdirSync(OUT, { recursive: true })

let failed = 0
const check = (ok, what, got = '') => {
  if (!ok) failed++
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : ` (${got})`}`)
}

const relay = process.env.BASE_URL ? null : await startWrangler(PORT)
const browser = await chromium.launch({
  executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
})
const SIZE = { width: 740, height: 360 }
const errs = []
const open = []

/** One phone: its pages share storage and locks. */
const phone = async (name, site = BASE, film) => {
  const ctx = await browser.newContext({
    viewport: SIZE,
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
    ...(film ? { recordVideo: { dir: join(OUT, `come-back-${film}`), size: SIZE } } : {}),
  })
  // Headless pages are all "visible" at once, so a tab is put behind by hand.
  open.push(ctx)
  await ctx.addInitScript(() => {
    let behind = false
    Object.defineProperty(document, 'visibilityState', { get: () => (behind ? 'hidden' : 'visible') })
    Object.defineProperty(document, 'hidden', { get: () => behind })
    window.putBehind = (b) => {
      behind = b
      document.dispatchEvent(new Event('visibilitychange'))
    }
  })
  const line = site === BASE ? '' : `&ws=${encodeURIComponent(`${BASE.replace(/^http/, 'ws')}/ws`)}`
  /** To the online screen. Also after Main menu, which drops the address's `?e2e`. */
  const online = async (page) => {
    await page.goto(`${site}/?name=${name}&e2e&seed=3${line}`)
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
const dial = async (page, code) => {
  await page.locator('[data-role="online-code"]').fill(code)
  await page.getByRole('button', { name: 'Join', exact: true }).tap()
}
const inPlay = (page) => page.waitForFunction(() => window.__sporefall?.phase === 'playing' && window.__sporefall.peekView().self, null, { timeout: 60000 })

/** A room with Odile hosting and Bram in it, on a quiet floor, Bram with things to lose. */
const room = async ({ hostSite, friendSite, film } = {}) => {
  const odile = await phone('Odile', hostSite, film && `${film}-host`)
  const host = await odile.open()
  await host.getByRole('button', { name: 'Host online game' }).tap()
  await host.waitForFunction(() => document.querySelector('#room-code')?.textContent?.length === 4, null, { timeout: 60000 })
  const code = await host.evaluate(() => document.querySelector('#room-code').textContent)
  const bram = await phone('Bram', friendSite, film && `${film}-friend`)
  const page = await bram.open()
  await dial(page, code)
  await host.waitForFunction(() => document.querySelectorAll('#players > *').length === 2, null, { timeout: 60000 })
  await host.getByRole('button', { name: 'Start game' }).tap()
  await inPlay(page)
  await host.evaluate(() => {
    for (const e of world.entities) {
      if (e.ai) e.dead = true
      if (!e.playerCtl) continue
      delete e.playerCtl.draft
      e.playerCtl.cash = 100 + e.playerCtl.playerId
      sporefall.verb(`addMod ${e.id} rapid`)
    }
  })
  await sleep(1200)
  return { host, code, bram, page, old: await seen(page) }
}
/** Who this screen says it is, and what it says they carry. */
const seen = (page) =>
  page.evaluate(() => {
    const s = window.__sporefall?.peekView().self
    return s ? { id: s.id, scrip: s.playerCtl.cash, mods: (s.loadout.inventory[0]?.mods ?? []).length } : null
  })
const crew = (host) => host.evaluate(() => world.entities.filter((e) => e.playerCtl && !e.dead).map((e) => ({ id: e.id, scrip: e.playerCtl.cash, stun: e.status?.stun ?? 0 })))
const settled = async (page) => {
  await inPlay(page)
  await sleep(1200)
  return seen(page)
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const leaveByMenu = async (page) => {
  await page.locator('[data-role="pause-button"]').tap()
  await page.getByRole('button', { name: 'Main menu' }).tap()
  await page.getByRole('button', { name: /Press again/ }).tap()
  await page.locator('[data-role="start-menu"]').waitFor({ timeout: 20000 })
}
const expire = (host) => host.evaluate(() => void (world.tick += 2800))

const cases = {
  'left by the menu, back by the code': async (name) => {
    const r = await room({ film: 'menu' })
    await leaveByMenu(r.page)
    await sleep(3000)
    await r.host.screenshot({ path: join(OUT, 'come-back-away.png') })
    await r.bram.online(r.page)
    await dial(r.page, r.code)
    const now = await settled(r.page)
    await r.host.screenshot({ path: join(OUT, 'come-back-host.png') })
    await r.page.screenshot({ path: join(OUT, 'come-back-friend.png') })
    check(same(now, r.old), `${name}: the same body, scrip and gun`, JSON.stringify([r.old, now]))
    const all = await crew(r.host)
    check(all.length === 2 && all.every((c) => !c.stun), 'one Bram, awake', JSON.stringify(all))
    const { x } = await r.page.evaluate(() => window.__sporefall.peekView().self.pos)
    await r.page.keyboard.down('d')
    await sleep(700)
    await r.page.keyboard.up('d')
    await sleep(500)
    const walked = (await r.host.evaluate((id) => world.byId.get(id).pos.x, now.id)) - x
    check(Math.abs(walked) > 0.5, 'and Bram answers the stick', walked)
  },
  'the page closed, a new one opened': async (name) => {
    const r = await room()
    await r.page.close()
    await sleep(2000)
    const page = await r.bram.open()
    await dial(page, r.code)
    check(same(await settled(page), r.old), `${name}: the same body, scrip and gun`)
    check((await crew(r.host)).length === 2, 'one Bram')
  },
  'a new tab over the old one': async (name) => {
    const r = await room()
    const cdp = await r.bram.ctx.newCDPSession(r.page)
    await r.page.evaluate(() => window.putBehind(true))
    await cdp.send('Debugger.enable')
    await cdp.send('Debugger.pause')
    const page = await r.bram.open()
    await dial(page, r.code)
    check(same(await settled(page), r.old), `${name}: the same body, scrip and gun`)
    check((await crew(r.host)).length === 2, 'one Bram')
    await page.evaluate(() => window.putBehind(true))
    await cdp.send('Debugger.resume')
    await cdp.send('Debugger.disable')
    await r.page.evaluate(() => window.putBehind(false))
    await sleep(8000)
    const said = await r.page.locator('body').innerText()
    await r.page.screenshot({ path: join(OUT, 'come-back-old-tab.png') })
    check(/playing on another screen/.test(said) && /DISCONNECTED/.test(said), 'the old tab says where Bram is', said.replace(/\s+/g, ' ').slice(0, 200))
    check(same(await seen(page), r.old) && (await crew(r.host)).length === 2, 'and does not fight for the place')
  },
  'two windows side by side': async (name) => {
    const r = await room()
    const beside = await r.bram.open()
    await dial(beside, r.code)
    const two = await settled(beside)
    check(two.id !== r.old.id && two.scrip === 0, `${name}: two players`, JSON.stringify(two))
    check(same(await seen(r.page), r.old) && (await crew(r.host)).length === 3, 'the first one untouched')
  },
  'the place given up': async (name) => {
    const r = await room()
    await leaveByMenu(r.page)
    await expire(r.host)
    await sleep(500)
    await r.bram.online(r.page)
    await dial(r.page, r.code)
    const now = await settled(r.page)
    check(now.id !== r.old.id && now.scrip === 0, `${name}: in as anyone else`, JSON.stringify(now))
    check((await crew(r.host)).length === 2, 'one Bram')
  },
  ...(OLD
    ? {
        'an older host': async (name) => {
          const r = await room({ hostSite: OLD })
          const again = async () => {
            await leaveByMenu(r.page)
            await sleep(1000)
          }
          await again()
          await r.bram.online(r.page)
          await dial(r.page, r.code)
          check(same(await settled(r.page), r.old), `${name}: the same body, scrip and gun`)
          await again()
          await expire(r.host)
          await sleep(500)
          await r.bram.online(r.page)
          await dial(r.page, r.code)
          const now = await settled(r.page)
          check(now.id !== r.old.id && now.scrip === 0 && (await crew(r.host)).length === 2, 'place given up: in as anyone else', JSON.stringify(now))
        },
        'an older friend': async (name) => {
          const r = await room({ friendSite: OLD })
          await leaveByMenu(r.page)
          await sleep(1000)
          await r.bram.online(r.page)
          await dial(r.page, r.code)
          const now = await settled(r.page)
          check(now.id !== r.old.id, `${name}: plays on in a new body, as before`, JSON.stringify(now))
        },
      }
    : {}),
}

for (const [name, play] of Object.entries(cases)) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) continue
  try {
    await play(name)
  } catch (e) {
    check(false, name, String(e).slice(0, 300))
    for (const [i, page] of open.flatMap((c) => c.pages()).entries()) await page.screenshot({ path: join(OUT, `come-back-fail-${i}.png`) }).catch(() => {})
  }
  for (const ctx of open.splice(0)) await ctx.close().catch(() => {})
}
check(errs.length === 0, 'no page errors', errs.join(' | '))
await browser.close()
await relay?.stop()
console.log(failed ? `${failed} failed` : 'all pass')
process.exit(failed ? 1 : 0)
