// TODAY'S STATION, from the menu to the last screen, on the sizes a hand can hold.
//
// Per screen: the button is all there, says the day and the best floor, and nothing of
// the menu needs a scroll to be pressed; a phone with a kept run is asked first; the sign
// over the first floor fits; the last screen says how far, in full.
// And a second phone, in another part of the world, gets the very same walls.
//
// Run: BASE_URL=http://localhost:<port> node e2e/todays-station.mjs
// Screenshots land in $E2E_OUT/todays-station/.

import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(process.env.E2E_OUT ?? 'e2e/output', 'todays-station')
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

/** The menu's buttons: what each says, and whether it is whole and on the glass. */
const buttons = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-role="start-menu"] .sf-start__btn')].map((b) => {
      const r = b.getBoundingClientRect()
      const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)
      return {
        says: b.textContent.trim(),
        whole: r.left >= -0.5 && r.top >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5 && b.scrollWidth <= b.clientWidth + 1 && b.scrollHeight <= b.clientHeight + 1,
        hit: b.contains(hit),
        small: Math.min(b.offsetWidth, b.offsetHeight) < 44,
      }
    }),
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
const walls = []

for (const { label, ...opts } of SCREENS) {
  console.log(`\n${label}`)
  const context = await browser.newContext(opts)
  const page = await context.newPage()
  page.on('pageerror', (e) => check(`${label}: no error`, false, String(e)))
  // A phone with a past, on its smallest day: the menu has every line it can have.
  await page.addInitScript(() => {
    localStorage.getItem('sporefall.deepest') ?? localStorage.setItem('sporefall.deepest', '{"v":1,"floor":12}')
    localStorage.getItem('sporefall.today') ?? localStorage.setItem('sporefall.today', JSON.stringify({ v: 1, day: new Date().toISOString().slice(0, 10), floor: 12 }))
  })
  const menu = async () => {
    await page.goto(`${BASE}/`, { waitUntil: 'load' })
    await page.waitForSelector('[data-role="start-menu"]', { timeout: 60000 })
    await page.waitForTimeout(300)
  }
  const whole = async (what) => {
    const all = await buttons(page)
    const bad = all.filter((b) => !b.whole || !b.hit || b.small)
    check(`${label}, ${what}: ${all.length} buttons, each whole and in reach`, all.length >= 7 && bad.length === 0, JSON.stringify(bad))
    await page.screenshot({ path: join(OUT, `${label}-${what}.png`) })
    return all
  }
  await menu()
  const all = await whole('menu')
  const day = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })
  check(`${label}: the button says the day and the best`, all[1]?.says.replace(/\s+/g, ' ') === `Today's station ${day}. Your best: floor 12`, all[1]?.says)

  await press(page, "Today's station")
  await page.waitForFunction(() => window.world?.tick > 1, null, { timeout: 60000 })
  walls.push(await floorOf(page))
  // The opening hand lies over the sign: it is read when the hand is down.
  await page.evaluate(() => (world.entities.find((e) => e.playerCtl).playerCtl.draft = undefined))
  await page.waitForFunction(() => /TODAY'S STATION/.test(document.querySelector('#ui').textContent), null, { timeout: 20000 }).catch(() => {})
  await page.waitForTimeout(250)
  const sign = await shown(page, "TODAY'S STATION")
  check(`${label}: the sign over the first floor is whole`, sign === 'whole', sign)
  await page.screenshot({ path: join(OUT, `${label}-sign.png`) })

  // Gone from the page and back: the run is kept, and is asked about.
  await page.waitForTimeout(2500)
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await page.evaluate(() => sessionStorage.clear())
  await page.addInitScript(() => sessionStorage.clear())
  await menu()
  const kept = await whole('kept-run')
  check(`${label}: the kept run goes by its name`, /^Back to today's station/.test(kept[0].says), kept[0].says)
  await press(page, "Today's station")
  const asked = await whole('asks-first')
  check(`${label}: and asks before it goes`, /Your kept run goes\. Press again$/.test(asked[1].says), asked[1].says)
  await press(page, "Today's station")
  await page.waitForFunction(() => window.world?.tick > 30, null, { timeout: 60000 })
  await page.evaluate(() => {
    const me = world.entities.find((e) => e.playerCtl)
    me.playerCtl.draft = undefined
    me.health.hp = 0
    me.dead = true
    world.gameOver = true
  })
  await page.waitForTimeout(1500)
  const end = await shown(page, 'your best: floor 12')
  check(`${label}: the last screen says how far, in full`, end === 'whole', end)
  await page.screenshot({ path: join(OUT, `${label}-over.png`) })
  await context.close()
}
// Somebody on the other side of the line, on another phone.
{
  const context = await browser.newContext({ timezoneId: 'Pacific/Kiritimati', viewport: { width: 1280, height: 720 } })
  const page = await context.newPage()
  await page.goto(`${BASE}/`, { waitUntil: 'load' })
  await page.waitForSelector('[data-role="start-menu"]')
  await press(page, "Today's station")
  await page.waitForFunction(() => window.world?.tick > 1, null, { timeout: 60000 })
  walls.push(await floorOf(page))
  await context.close()
}
check(`the same walls on all ${walls.length} of them`, new Set(walls).size === 1 && walls[0].length > 500, [...new Set(walls)].map((w) => w.slice(0, 40)).join(' | '))
await browser.close()
if (failures.length) {
  console.error(`\n${failures.length} failure(s)`)
  process.exit(1)
}
console.log('\nall pass')
