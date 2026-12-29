// Left Ctrl rolls and W walks up. To a browser the two together mean "shut this tab".
//
// In full screen the game borrows W, and that is that. In an ordinary window the tab goes
// and the page never hears why, so the browser is made to ask, and only then: not for a
// tab shut by hand, not on a pause card, not for the game's own ways out. A page cannot
// press a browser's own keys here, so a tab is shut the way Ctrl and W would shut it.
//
//   alone:   E2E_CHROMIUM=... BASE_URL=http://127.0.0.1:4173 node e2e/roll-is-not-a-shortcut.mjs
//   friends: E2E_CHROMIUM=... FRIENDS=1 node e2e/roll-is-not-a-shortcut.mjs   (its own relay, crew.mjs)

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'

const until = async (what, ms = 8000) => {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if (await what()) return true
    await sleep(50)
  }
  return false
}
/** Shut the tab as the browser would. What it asked, if it did, stands for `wait` ms. */
const shut = async (page, answer = 'stay', wait = 0) => {
  let asked = null
  let done
  const over = new Promise((r) => (done = r))
  const hear = async (d) => {
    asked = d.type()
    if (typeof wait === 'function') await wait()
    else await sleep(wait)
    await (answer === 'leave' ? d.accept() : d.dismiss())
    done()
  }
  page.on('dialog', hear)
  page.once('close', done)
  await page.close({ runBeforeUnload: true })
  await Promise.race([over, sleep(5000 + (typeof wait === 'number' ? wait : 30_000))])
  page.off('dialog', hear)
  await sleep(200)
  return { asked, shut: page.isClosed() }
}

if (process.env.FRIENDS) await friends()
else await alone()

async function alone() {
  const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
  const OUT = join(process.env.E2E_OUT ?? new URL('./output', import.meta.url).pathname, 'roll-is-not-a-shortcut')
  mkdirSync(OUT, { recursive: true })
  let failures = 0
  const check = (ok, what, got) => {
    console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(got)}`}`)
    if (!ok) failures++
  }
  const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME })
  /** A run in an ordinary window, somebody at the keys, nobody after them. */
  const run = async () => {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(String(e)))
    await page.addInitScript(() => {
      window.loans = []
      Object.defineProperty(navigator, 'keyboard', {
        configurable: true,
        value: { lock: (keys) => (loans.push(keys.join()), Promise.resolve()), unlock: () => void loans.push('back') },
      })
    })
    await page.goto(`${BASE}/?mode=solo&seed=22&scenario=armed&floor=3&draft=off&e2e=1`)
    await page.waitForFunction(() => window.world?.tick > 30, null, { timeout: 60_000 })
    await page.evaluate(() => {
      for (const e of world.entities) if (e.ai) e.dead = true
    })
    await page.mouse.click(640, 200)
    return { page, errors }
  }
  const me = (page) => page.evaluate(() => ({ tick: world.tick, ...world.entities.find((e) => e.playerCtl).pos }))
  const card = (page) => page.evaluate(() => !!document.querySelector('[data-role="pause-menu"]')?.offsetParent)

  const scenes = {
    'up the corridor, in a hurry': async () => {
      const { page, errors } = await run()
      await page.keyboard.down('ControlLeft')
      const r = await shut(page, 'stay', 700)
      check(r.asked === 'beforeunload' && !r.shut, 'the browser asks, and "Stay" stays', r)
      await page.keyboard.up('ControlLeft').catch(() => {})
      const a = await me(page)
      await sleep(900)
      const b = await me(page)
      check(b.tick > a.tick + 10, 'the run goes on', [a, b])
      check(Math.hypot(b.x - a.x, b.y - a.y) < 0.1, 'and nobody walks off by themselves', [a, b])
      await page.screenshot({ path: join(OUT, 'stayed.png') })
      check(errors.length === 0, 'the page threw nothing', errors)
      const again = await shut(page)
      check(!again.asked && again.shut, 'then the tab is shut by hand, and goes without a word', again)
    },
    'by hand': async () => {
      const { page } = await run()
      await page.keyboard.down('KeyW')
      const r = await shut(page)
      check(!r.asked && r.shut, 'walking, no Ctrl: not a word', r)
    },
    'Ctrl came up somewhere else': async () => {
      const { page } = await run()
      await page.keyboard.down('ControlLeft')
      await page.evaluate(() => window.dispatchEvent(new Event('blur')))
      const r = await shut(page)
      check(!r.asked && r.shut, 'the window lost the keys, and does not ask an hour later', r)
    },
    'on the pause card': async () => {
      const { page } = await run()
      check(await until(async () => (await page.evaluate(() => loans.join(' '))) === 'KeyW'), 'W is borrowed while the run is played', await page.evaluate(() => loans))
      await page.keyboard.press('Escape')
      await until(() => card(page))
      check(await until(async () => (await page.evaluate(() => loans.join(' '))) === 'KeyW back'), 'and handed back for the card', await page.evaluate(() => loans))
      await sleep(900)
      await page.keyboard.press('Escape')
      await until(async () => !(await card(page)))
      check(await until(async () => (await page.evaluate(() => loans.join(' '))) === 'KeyW back KeyW'), 'and borrowed again after it', await page.evaluate(() => loans))
      await sleep(900)
      await page.keyboard.press('Escape')
      await until(() => card(page))
      await page.keyboard.down('ControlLeft')
      const r = await shut(page)
      check(!r.asked && r.shut, 'Ctrl on the card: the tab goes', r)
    },
    'the game`s own ways out': async () => {
      for (const [role, press] of [['pause-refresh', 2], ['pause-main-menu', 2]]) {
        const { page } = await run()
        let asked = null
        page.on('dialog', (d) => ((asked = d.type()), d.accept()))
        await page.keyboard.press('Escape')
        await until(() => card(page))
        await sleep(900)
        await page.evaluate(() => void (window.old = true))
        await page.keyboard.down('ControlLeft')
        for (let i = 0; i < press; i++) {
          await page.locator(`[data-role="${role}"]`).click()
          await sleep(600)
        }
        const gone = await until(() => page.evaluate(() => !window.old).catch(() => false), 20_000)
        check(gone && !asked, `${role}: gone, and nobody asked`, { gone, asked })
        await page.close()
      }
    },
  }
  for (const [name, play] of Object.entries(scenes)) {
    if (process.env.ONLY && !name.includes(process.env.ONLY)) continue
    console.log(name)
    await play().catch((e) => check(false, name, String(e).slice(0, 400)))
  }
  await browser.close()
  console.log(failures ? `${failures} failed` : 'all passed')
  process.exit(failures ? 1 : 0)
}

/** Odile hosts, and it is Odile who rolls up the corridor. */
async function friends() {
  const { check, crew, OUT, playAll, room, seen } = await import('./crew.mjs')
  /** What can be read on it now: a line that has faded out is still in the page. */
  const words = (page) =>
    page.evaluate(() => {
      const seen = (e) => !e || (getComputedStyle(e).opacity !== '0' && seen(e.parentElement))
      return [...document.querySelectorAll('body *')].filter((e) => !e.children.length && e.offsetParent && seen(e)).map((e) => e.textContent.trim()).filter(Boolean).join(' · ')
    })
  const listen = (page) =>
    page.evaluate(() => {
      const s = window.__sporefall
      const said = s.onPhaseChange
      window.phases = []
      s.onPhaseChange = (p) => (window.phases.push(p), said?.(p))
    })
  const tick = (page) => page.evaluate(() => window.__sporefall.peekView().snapshot.tick)
  await playAll({
    'the host stays': async () => {
      const r = await room({})
      const before = await crew(r.host)
      await listen(r.page)
      await r.host.keyboard.down('ControlLeft')
      const read = []
      const q = await shut(r.host, 'stay', async () => {
        for (let i = 0; i < 14; i++) {
          await sleep(500)
          read.push((/The host [^·]*|[^·]*Connection[^·]*/.exec(await words(r.page)) ?? ['-'])[0].trim())
          if (i === 11) await r.page.screenshot({ path: join(OUT, 'roll-friend-waits.png') })
        }
      })
      console.log(`       what Bram reads, every half second: ${JSON.stringify(read)}`)
      check(q.asked === 'beforeunload' && !q.shut, 'the question stood for seven seconds, and Odile stayed', JSON.stringify(q))
      check(await until(async () => !/quiet|dropped out|Connection/i.test(await words(r.page))), 'Bram`s screen is clear again', (await words(r.page)).slice(0, 200))
      check(!(await r.page.evaluate(() => window.phases)).includes('ended'), 'and never said that the host had left', JSON.stringify(await r.page.evaluate(() => window.phases)))
      const t0 = await tick(r.page)
      await sleep(1500)
      check((await tick(r.page)) > t0 + 10, 'the station goes on for Bram', t0)
      check(JSON.stringify((await crew(r.host)).map((e) => e.id)) === JSON.stringify(before.map((e) => e.id)), 'in the body they had', JSON.stringify([before, await crew(r.host)]))
      check(JSON.stringify(await seen(r.page)) === JSON.stringify(r.old), 'with what they carried', JSON.stringify([r.old, await seen(r.page)]))
    },
    'the host leaves': async () => {
      const r = await room({})
      const site = new URL(r.host.url()).origin
      const ctx = r.host.context()
      await r.host.keyboard.down('ControlLeft')
      const q = await shut(r.host, 'leave')
      check(q.asked === 'beforeunload' && q.shut, 'asked, and gone', JSON.stringify(q))
      const page = await ctx.newPage()
      await page.goto(site)
      await page.locator('[data-role="start-menu"] button').first().waitFor({ timeout: 60_000 })
      const first = await page.evaluate(() => document.querySelector('[data-role="start-menu"] button').textContent)
      check(first === `Back to your game Room ${r.code}, floor 1, with Bram`, 'the log was written: the way back is first on the menu', first)
    },
  })
}
