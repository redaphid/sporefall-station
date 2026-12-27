// The gate gives, the station unseals, and on the same breath you go down. YOU'RE
// DOWN has the middle of the screen for half a minute; the doors can say theirs below.
//
//   • news that is up when you fall leaves the title, and is read below the buttons
//   • news that comes while you lie there is told there from the start
//   • back on your feet it has the middle again
//   • on every frame: no news across the title, its line, the card or the buttons
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] [ONLY=<screen>] node e2e/news-below-the-fallen.mjs

import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { OUT as FILMS } from './lib.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(FILMS, 'news-below-the-fallen')
mkdirSync(OUT, { recursive: true })
let failures = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(got)}`}`)
  if (!ok) failures++
}

const HELPERS = () => {
  const me = () => world.entities.find((e) => e.playerCtl)
  window.fall = () => ((me().health.hp = 0), (me().playerCtl.downed = { bleedTicks: 900, reviveProgress: 0 }))
  window.rise = () => ((me().health.hp = me().health.max), (me().playerCtl.downed = undefined))
  // Said by the floor itself on its next tick: the event, without its cause.
  const next = []
  world.events = new Proxy([...world.events], {
    set: (all, k, v) => ((all[k] = v), k === 'length' && v === 0 && next.splice(0).forEach((e) => all.push(e)), true),
  })
  window.floorSays = (e) => next.push(e)
  const box = (e) => {
    const r = e.getBoundingClientRect()
    return { l: r.left, t: r.top, r: r.right, b: r.bottom }
  }
  const words = (e) => {
    const range = document.createRange()
    range.selectNodeContents(e)
    return box(range)
  }
  const over = (a, b) => a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1
  /** What can be read of the news now, and what it lies across. */
  window.look = () => {
    const title = document.querySelector('#headline')
    const down = !!title.offsetParent
    const parts = down ? [['title', words(title)], ['line', words(document.querySelector('#stats'))], ['card', box(document.querySelector('#loadoutHost > :nth-child(2)'))], ['buttons', box(document.querySelector('#btnRow'))]] : []
    return ['banner', 'toast'].flatMap((role) => {
      const el = [...document.querySelectorAll('[data-role]')].find((e) => e.dataset.role === role)
      const seen = +getComputedStyle(el).opacity
      if (seen < 0.1 || !el.textContent) return []
      const b = words(el)
      return [{ role, said: el.textContent, seen, down, across: parts.filter(([, p]) => over(b, p)).map(([n]) => n), off: b.l < 0 || b.t < 0 || b.r > innerWidth || b.b > innerHeight }]
    })
  }
  /** Every painted frame for `ms`, the ones in which the old words fade too. */
  window.watch = (ms) =>
    new Promise((done) => {
      const all = []
      const from = performance.now()
      const frame = () => {
        for (const x of window.look()) all.push({ ...x, at: Math.round(performance.now() - from) })
        if (performance.now() - from < ms) requestAnimationFrame(frame)
        else done(all)
      }
      requestAnimationFrame(frame)
    })
}
const DOORS = { type: 'doorsReleased', count: 3, x: 1, y: 1 }
const NEWS = [DOORS, { type: 'alarmRaised', level: 2, cause: 'attack' }, { type: 'lockdown' }, { type: 'stationAlert', doorsOpened: 9, hunters: 3 }, { type: 'missionComplete' }]

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const screen = async (name, width, height, touch = true) => {
  if (process.env.ONLY && process.env.ONLY !== name) return
  console.log(`${name} ${width}x${height}`)
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: touch, isMobile: touch })
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e)))
  await page.goto(`${BASE}/?mode=solo&debug&e2e=1&draft=off&seed=3`)
  await page.waitForFunction(() => window.world?.tick > 90, null, { timeout: 90000 })
  await page.evaluate(HELPERS)
  await page.waitForFunction(() => window.look().length === 0, null, { timeout: 20000 })
  const bad = (seen) => seen.filter((x) => x.off || (x.down && x.across.length)).map(({ at, role, said, across, off }) => ({ at, role, said, across, off }))
  const once = (rows) => [...new Map(rows.map((x) => [`${x.role}${x.across}${x.off}`, x])).values()]

  // Doors, and half a second later the deck.
  await page.evaluate((e) => window.floorSays(e), DOORS)
  await page.waitForFunction(() => window.look()[0]?.seen > 0.9, null, { timeout: 5000 })
  const standing = await page.evaluate(() => window.look())
  check(standing[0]?.role === 'banner', 'on your feet it is said in the middle', standing)
  const falling = page.evaluate(() => (window.fall(), window.watch(1500)))
  await page.waitForTimeout(700)
  await page.screenshot({ path: join(OUT, `${name}-fall.png`) })
  const seen = await falling
  check(once(bad(seen)).length === 0, 'you fall: from the first frame nothing lies across the title, its line, the card or the buttons', once(bad(seen)))
  const below = seen.filter((x) => x.down && x.role === 'toast' && x.seen > 0.9)
  check(below.length > 0 && below.every((x) => /3 DOORS OPENED/.test(x.said)), 'and the doors can be read below', [...new Set(seen.map((x) => `${x.role}: ${x.said}`))])
  await page.waitForTimeout(1600)

  // The rest of it, to somebody who is lying there.
  const lying = []
  const unread = []
  for (const e of NEWS) {
    await page.evaluate((x) => window.floorSays(x), e)
    const rows = await page.evaluate(() => window.watch(900))
    lying.push(...bad(rows))
    if (!rows.some((x) => x.role === 'toast' && x.seen > 0.9)) unread.push(e.type)
    if (e.type === 'stationAlert') await page.screenshot({ path: join(OUT, `${name}-lying.png`) })
    await page.waitForTimeout(2000)
  }
  check(once(lying).length === 0, 'you lie there: no news lies across it either, or runs off the glass', once(lying))
  check(unread.length === 0, 'and all of it can be read below', unread)

  await page.evaluate(() => window.rise())
  await page.waitForFunction(() => !document.querySelector('#headline').offsetParent, null, { timeout: 5000 })
  await page.evaluate((e) => window.floorSays(e), DOORS)
  await page.waitForTimeout(700)
  const after = await page.evaluate(() => window.look())
  check(after.some((x) => x.role === 'banner'), 'up again: in the middle, as ever', after)
  check(errs.length === 0, 'the page threw nothing', errs)
  await ctx.close()
}

await screen('least', 568, 320)
await screen('small', 667, 375)
await screen('phone', 740, 360)
await screen('long', 844, 390)
await screen('large', 932, 430)
await screen('upright', 360, 740)
await screen('tv', 1280, 720, false)
await browser.close()
console.log(failures ? `${failures} FAILED` : 'all passed')
process.exit(failures ? 1 : 0)
