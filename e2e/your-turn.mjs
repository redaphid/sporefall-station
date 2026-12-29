// YOUR TURN: the button on the last screen, the link in a friend's hand, and who won.
//
// Per screen: the last screen with all four buttons, whole and in reach, the longest line
// it can have over them; the link it copies; that link on another phone, where the menu
// offers it in full; the same walls behind it; and the last screen says who won. Then a
// link that is thirty-one days old, and one that somebody wrote themselves.
//
// Run: BASE_URL=http://localhost:<port> node e2e/your-turn.mjs
// Screenshots land in $E2E_OUT/your-turn/.

import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(process.env.E2E_OUT ?? 'e2e/output', 'your-turn')
mkdirSync(OUT, { recursive: true })

const phone = { hasTouch: true, isMobile: true, deviceScaleFactor: 2 }
const SCREENS = [
  { label: '568x320', viewport: { width: 568, height: 320 }, ...phone },
  { label: '740x360', viewport: { width: 740, height: 360 }, ...phone },
  { label: '852x393', viewport: { width: 852, height: 393 }, ...phone },
  { label: '360x740-turned', viewport: { width: 360, height: 740 }, ...phone },
  { label: '1280x720', viewport: { width: 1280, height: 720 } },
]
const failures = []
const check = (what, ok, more = '') => {
  if (!ok) failures.push(what)
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok' : 'FAIL'} — ${what}${ok ? '' : `: ${more}`}`)
}

const browser = await chromium.launch({ headless: true, executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME })

/** The buttons: what each says, and whether it is whole and on the glass. */
const buttons = (page, q = '[data-role="start-menu"] .sf-start__btn') =>
  page.evaluate((q) =>
    [...document.querySelectorAll(q)].filter((b) => b.offsetWidth).map((b) => {
      const r = b.getBoundingClientRect()
      const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)
      return {
        says: b.textContent.trim(),
        whole: r.left >= -0.5 && r.top >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5 && b.scrollWidth <= b.clientWidth + 1 && b.scrollHeight <= b.clientHeight + 1,
        hit: b.contains(hit),
        small: Math.min(b.offsetWidth, b.offsetHeight) < 44,
      }
    }), q,
  )
const press = (page, starts) => page.evaluate((t) => [...document.querySelectorAll('[data-role="start-menu"] .sf-start__btn')].find((b) => b.textContent.startsWith(t)).click(), starts)
/** Words in sight, and all of them on the glass. */
const shown = (page, words) =>
  page.evaluate((w) => {
    const el = [...document.querySelectorAll('#ui *')].findLast((e) => e.textContent.includes(w) && e.children.length === 0 && e.getClientRects().length > 0 && getComputedStyle(e).opacity !== '0')
    if (!el) return 'not there'
    const range = document.createRange()
    range.selectNodeContents(el)
    const r = range.getBoundingClientRect()
    return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight ? 'whole' : `${Math.round(r.left)},${Math.round(r.top)} to ${Math.round(r.right)},${Math.round(r.bottom)}`
  }, words)
const floorOf = (page) => page.evaluate(() => JSON.stringify([world.seed, world.level.w ?? world.level.width, [...(world.level.tiles ?? [])].join('').slice(0, 20000)]))
const LONG = '1-1z141z3-12-n-'
const last = (days) => Math.floor(Date.now() / 86_400_000 + days).toString(36)
const playing = (page) => page.waitForFunction(() => window.world?.tick > 5, null, { timeout: 60000 })
const over = async (page, floor) => {
  await page.evaluate((floor) => {
    const me = world.entities.find((e) => e.playerCtl)
    me.playerCtl.draft = undefined
    me.playerCtl.cash = 2879
    me.health.hp = 0
    me.dead = true
    world.floor = floor
    world.gameOver = true
  }, floor)
  await page.waitForTimeout(1500)
}

for (const { label, ...opts } of SCREENS) {
  console.log(`\n${label}`)
  const phoneOf = async () => {
    const context = await browser.newContext({ ...opts, permissions: ['clipboard-read', 'clipboard-write'] })
    const page = await context.newPage()
    page.on('pageerror', (e) => check(`${label}: no error`, false, String(e)))
    await page.addInitScript(() => {
      // No sheet here: it is copied. Another phone than the film's has one.
      Object.defineProperty(navigator, 'share', { configurable: true, value: undefined })
      localStorage.getItem('sporefall.deepest') ?? localStorage.setItem('sporefall.deepest', '{"v":1,"floor":12}')
    })
    return { context, page }
  }
  const menu = async (page, path) => {
    await page.goto(`${BASE}/${path}`, { waitUntil: 'load' })
    await page.waitForSelector('[data-role="start-menu"]', { timeout: 60000 })
    await page.waitForTimeout(300)
  }
  const whole = async (page, what, n, q) => {
    const all = await buttons(page, q)
    const bad = all.filter((b) => !b.whole || !b.hit || (b.small && !q))
    check(`${label}, ${what}: ${all.length} buttons, each whole and in reach`, all.length === n && bad.length === 0, JSON.stringify(bad.length ? bad : all))
    await page.screenshot({ path: join(OUT, `${label}-${what}.png`) })
    return all
  }
  const ROW = '#btnRow button'

  // Odile, who fell on floor 4.
  const odile = await phoneOf()
  await menu(odile.page, '')
  await press(odile.page, 'Solo run')
  await playing(odile.page)
  const walls = await floorOf(odile.page)
  await over(odile.page, 4)
  await whole(odile.page, 'over', 4, ROW)
  await odile.page.locator('[data-role=gameover-pass]').click()
  await odile.page.waitForFunction(() => document.querySelector('[data-role=gameover-pass]').textContent === 'Link copied', null, { timeout: 5000 })
  await whole(odile.page, 'copied', 4, ROW)
  const words = await odile.page.evaluate(() => navigator.clipboard.readText())
  const url = words.split(' ').at(-1)
  check(`${label}: the link says the station, the floor, the rules and the day, and no more`, /\?turn=1-[0-9a-z]{1,7}-4-n-[0-9a-z]{3}$/.test(url), words)
  await odile.context.close()

  // Bram, who has it in the mail.
  const bram = await phoneOf()
  await menu(bram.page, new URL(url).search)
  const all = await whole(bram.page, 'menu', 7)
  check(`${label}: the menu offers it`, all[0].says.replace(/\s+/g, ' ') === 'Your turn Same map, same first cards. Beat floor 4', all[0].says)
  await press(bram.page, 'Your turn')
  await playing(bram.page)
  check(`${label}: the same walls`, (await floorOf(bram.page)) === walls && walls.length > 500)
  await over(bram.page, 5)
  const won = await shown(bram.page, 'you beat floor 4')
  check(`${label}: the last screen says who won, in full`, won === 'whole', won)
  await whole(bram.page, 'won', 4, ROW)
  await bram.context.close()

  const third = await phoneOf()
  await menu(third.page, `?turn=${LONG}${last(-1)}`)
  check(`${label}: thirty-one days: it says so`, (await shown(third.page, 'That turn is over')) === 'whole', await shown(third.page, 'That turn is over'))
  await whole(third.page, 'too-late', 7)
  await menu(third.page, `?turn=${LONG}zzzz%22%3E%3Cimg%20src=x%3E`)
  check(`${label}: a made-up one: it says so`, (await shown(third.page, 'That link is broken')) === 'whole', await shown(third.page, 'That link is broken'))
  await menu(third.page, `?turn=${LONG}${last(30)}`)
  await press(third.page, 'Your turn')
  await playing(third.page)
  await over(third.page, 11)
  const lost = await shown(third.page, 'your friend got to floor 12')
  check(`${label}: and who did not, with the longest line there is`, lost === 'whole', lost)
  await whole(third.page, 'lost', 4, ROW)
  await third.context.close()
}
await browser.close()
if (failures.length) {
  console.error(`\n${failures.length} failure(s)`)
  process.exit(1)
}
console.log('\nall pass')
