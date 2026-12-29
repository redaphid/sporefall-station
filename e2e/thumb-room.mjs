// ROOM FOR A THUMB. The parts of the screen that are only small on a small phone:
//   • a hand of cards, every mod there is: the cards, the title and the countdown
//     (which takes a card for you) are all on screen, the title clear of the
//     pause button
//   • the card of the mission's boss, the longest there is: on screen, its ✕ and
//     its locate button a thumb wide, and a finger on the ✕ closes it
//   • the two buttons in the corner: a thumb that lands a little beside one still
//     gets it, and never the other
//   • the settings: every row a thumb tall, and a finger gets down to Close, whole
//   • the slider in them: a finger along it slides it, and one that scrolls past it
//     scrolls, and leaves it where it was
//
// Run: ./e2e/run-thumb-room.sh   (own port + own-server verification)
// Screenshots land in $E2E_OUT/thumb-room/.

import { chromium } from 'playwright'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const BASE = process.env.BASE_URL ?? 'http://localhost:4984'
const OUT = join(process.env.E2E_OUT ?? 'e2e/output', 'thumb-room')
mkdirSync(OUT, { recursive: true })

const phone = { hasTouch: true, isMobile: true, deviceScaleFactor: 2 }
const SCREENS = [
  { label: 'phone-568x320', viewport: { width: 568, height: 320 }, ...phone },
  { label: 'phone-640x360', viewport: { width: 640, height: 360 }, ...phone },
  { label: 'phone-667x375', viewport: { width: 667, height: 375 }, ...phone },
  { label: 'phone-844x390-notch', viewport: { width: 844, height: 390 }, ...phone, safe: { left: 47, right: 47, bottom: 21 } },
  { label: 'portrait-360x740-turned', viewport: { width: 360, height: 740 }, ...phone },
  { label: 'desktop-1280x720', viewport: { width: 1280, height: 720 }, hasTouch: true, deviceScaleFactor: 2 },
]
const only = process.env.ONLY
const THUMB = 44
/** Every mod the game has, off its own list. */
const MODS = readFileSync(new URL('../src/game/data/mods.ts', import.meta.url), 'utf8')
  .split('export const MODS')[1].split('\n}')[0].match(/^  \w+(?=: \{)/gm).map((id) => id.trim())

let failures = 0
const report = (what, bad) => {
  if (bad.length) failures++
  console[bad.length ? 'error' : 'log'](`  ${bad.length ? 'FAIL' : 'ok'} — ${what}${bad.length ? `: ${[...new Set(bad)].join('; ')}` : ''}`)
}

/** What is wrong with the hand on the table. Runs in the page. */
const handFaults = () => {
  const root = document.querySelector('.draft-screen')
  const leaf = (start) => [...root.querySelectorAll('div')].find((d) => d.children.length === 0 && d.textContent.startsWith(start))
  const parts = { title: leaf('FLOOR CLEARED'), countdown: leaf('auto-takes'), hint: leaf('Tap a card') ?? leaf('◀') }
  root.querySelectorAll('.draft-card').forEach((c) => (parts[c.dataset.modId] = c))
  const pause = document.querySelector('[data-role="pause-button"]').getBoundingClientRect()
  // The words, not the box: a title's box is as wide as its row.
  const rect = (e) => {
    const range = document.createRange()
    range.selectNodeContents(e)
    return (e.classList.contains('draft-card') ? e : range).getBoundingClientRect()
  }
  const bad = []
  for (const [name, e] of Object.entries(parts)) {
    if (!e) {
      bad.push(`no ${name}`)
      continue
    }
    const r = rect(e)
    if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) bad.push(`${name} runs off the screen`)
  }
  const t = parts.title && rect(parts.title)
  if (t && Math.min(t.right, pause.right) - Math.max(t.left, pause.left) > 1 && Math.min(t.bottom, pause.bottom) - Math.max(t.top, pause.top) > 1)
    bad.push('the pause button lies on the title')
  return bad
}

/** The info card and its two buttons, as they lie on the glass. */
const cardNow = () => {
  const card = document.querySelector('.inspect-card')
  const rect = (e) => (e ? (({ left, top, right, bottom, width, height }) => ({ left, top, right, bottom, width, height }))(e.getBoundingClientRect()) : null)
  return { up: card.style.display !== 'none', card: rect(card), close: rect(card.querySelector('[data-inspect-close]')), locate: rect(card.querySelector('[data-inspect-mission]')) }
}
/** How far a finger may stray from the middle of a button and still get it. */
const reachOf = (selector) => {
  const button = document.querySelector(selector)
  const r = button.getBoundingClientRect()
  const [x, y] = [(r.left + r.right) / 2, (r.top + r.bottom) / 2]
  const run = (dx, dy) => {
    let n = 0
    while (document.elementFromPoint(x + dx * (n + 1), y + dy * (n + 1))?.closest('button') === button) n++
    return n
  }
  return { wide: run(-1, 0) + run(1, 0) + 1, tall: run(0, -1) + run(0, 1) + 1 }
}

/** The settings as they lie on the glass, and the rows too low for a thumb. */
const settingsNow = () => {
  const close = document.querySelector('[data-role="settings-close"]')
  const panel = close.parentElement
  const turned = innerHeight > innerWidth
  const inside = (r) => r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight
  const row = (e) => (e.type === 'checkbox' ? e.closest('label') : e)
  const low = [...panel.querySelectorAll('button, select, input')].map((e) => [e, row(e).getBoundingClientRect()]).filter(([, r]) => Math.min(r.width, r.height) < 43.5)
  const p = panel.getBoundingClientRect()
  const c = close.getBoundingClientRect()
  return {
    open: panel.style.display !== 'none', turned, whole: inside(p), closeWhole: inside(c) && Math.min(p.bottom - c.bottom, c.left - p.left) > 4,
    middle: [(p.left + p.right) / 2, (p.top + p.bottom) / 2], close: [(c.left + c.right) / 2, (c.top + c.bottom) / 2],
    low: low.length ? [`${low.length} rows are too low, the first ${low[0][1].width | 0}x${low[0][1].height | 0}`] : [],
  }
}

/** The slider in the settings, brought to the middle of them: where it is, what it says. */
const sliderNow = () => {
  const slider = document.querySelector('.sf-settings input[type=range]')
  slider.scrollIntoView({ block: 'center' })
  const r = slider.getBoundingClientRect()
  return { at: [(r.left + r.right) / 2, (r.top + r.bottom) / 2], value: Number(slider.value), scrolled: document.querySelector('.sf-settings').scrollTop }
}
const sliderAfter = () => {
  const slider = document.querySelector('.sf-settings input[type=range]')
  return { value: Number(slider.value), scrolled: document.querySelector('.sf-settings').scrollTop }
}

/** One finger, 90 px up for whoever holds the phone, or to the left: when the stage is
 * turned, up is across the glass, and left is up it. */
const swipe = async (cdp, [x, y], turned, way = 'up') => {
  const [dx, dy] = way === 'up' ? (turned ? [9, 0] : [0, -9]) : turned ? [0, -9] : [-9, 0]
  const to = (k) => [{ x: x + dx * k, y: y + dy * k }]
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: to(0) })
  for (let k = 1; k <= 10; k++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: to(k) })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

const middle = (r) => [(r.left + r.right) / 2, (r.top + r.bottom) / 2]

const browser = await chromium.launch({ headless: true, executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
for (const { label, safe, ...opts } of SCREENS) {
  if (only && !label.includes(only)) continue
  console.log(`\n${label}`)
  const context = await browser.newContext(opts)
  const page = await context.newPage()
  page.on('pageerror', (e) => report(`${label}: no page errors`, [String(e)]))
  await page.goto(`${BASE}/?mode=solo&seed=424242&debug&e2e=1&draft=off`, { waitUntil: 'load' })
  await page.waitForFunction(() => window.world?.tick > 5, null, { timeout: 60000 })
  if (safe) await page.evaluate((s) => {
    for (const [side, px] of Object.entries(s)) document.querySelector('#ui').style.setProperty(`--sf-safe-${side}`, `${px}px`)
  }, safe)
  await page.evaluate(() => {
    window.me = () => world.entities.find((e) => e.playerCtl)
    for (const e of world.entities) if (e.ai) sporefall.verb(`kill ${e.id}`)
  })

  const tap = (at) => page.touchscreen.tap(...at)
  const corner = []
  for (const name of ['Pause', 'Settings']) {
    const { wide, tall } = await page.evaluate(reachOf, `[aria-label="${name}"]`)
    if (Math.min(wide, tall) < THUMB) corner.push(`${name} takes a finger in ${wide}x${tall}`)
  }
  report(`${label}, the two buttons in the corner`, corner)

  await tap(await page.evaluate(() => {
    const r = document.querySelector('[aria-label="Settings"]').getBoundingClientRect()
    return [(r.left + r.right) / 2, (r.top + r.bottom) / 2]
  }))
  await page.waitForTimeout(300)
  await page.screenshot({ path: join(OUT, `${label}-settings.png`) })
  let set = await page.evaluate(settingsNow)
  const wrong = [...(set.open ? [] : ['a tap does not open them']), ...(set.whole ? [] : ['they run off the screen']), ...(opts.isMobile ? set.low : [])]
  const cdp = await context.newCDPSession(page)
  if (opts.isMobile) {
    // Not from the middle, where the finger lands: that is where a tap would put it.
    await page.evaluate(() => {
      const slider = document.querySelector('.sf-settings input[type=range]')
      slider.value = '0.9'
      slider.dispatchEvent(new Event('input'))
    })
    let was = await page.evaluate(sliderNow)
    await swipe(cdp, was.at, set.turned)
    await page.waitForTimeout(500)
    let is = await page.evaluate(sliderAfter)
    if (is.scrolled < was.scrolled + 40) wrong.push('a finger that starts on the slider does not scroll them')
    if (is.value !== was.value) wrong.push(`a finger that scrolls past the slider moves it from ${was.value} to ${is.value}`)
    was = await page.evaluate(sliderNow)
    await swipe(cdp, was.at, set.turned, 'left')
    await page.waitForTimeout(300)
    is = await page.evaluate(sliderAfter)
    if (is.value > 0.3) wrong.push(`a finger along the slider leaves it at ${is.value}`)
    if (Math.abs(is.scrolled - was.scrolled) > 2) wrong.push('a finger along the slider scrolls them')
  }
  for (let i = 0; i < 30 && !set.closeWhole; i++) {
    await swipe(cdp, set.middle, set.turned)
    await page.waitForTimeout(60)
    set = await page.evaluate(settingsNow)
  }
  await page.waitForTimeout(500) // let the last swipe coast to a stop
  set = await page.evaluate(settingsNow)
  await page.screenshot({ path: join(OUT, `${label}-settings-end.png`) })
  if (!set.closeWhole) wrong.push('a finger never gets to the whole of Close')
  await tap(set.close)
  await page.waitForTimeout(300)
  if ((await page.evaluate(settingsNow)).open) wrong.push('Close does not close them')
  report(`${label}, the settings`, wrong)

  // Every mod there is, three to a hand, spread so that long words meet long words by chance.
  const bad = []
  for (let i = 0; i < MODS.length; i++) {
    const offer = [0, 5, 9].map((k) => MODS[(i + k) % MODS.length])
    await page.evaluate((o) => (window.me().playerCtl.draft = { offer: o, cursor: 0, until: world.tick + 600, held: 7 }), offer)
    await page.waitForFunction((o) => [...document.querySelectorAll('.draft-card')].map((c) => c.dataset.modId).join() === o, offer.join(), { timeout: 20000 })
    const faults = await page.evaluate(handFaults)
    if (faults.length && !bad.length) await page.screenshot({ path: join(OUT, `${label}-hand-fault.png`) })
    bad.push(...faults)
  }
  await page.screenshot({ path: join(OUT, `${label}-hand.png`) })
  report(`${label}, ${MODS.length} hands of cards`, bad)
  await page.evaluate(() => delete window.me().playerCtl.draft)

  await page.evaluate(() => {
    const p = window.me()
    p.health.iframes = 1e6
    sporefall.verb(`spawn npc boss ${p.pos.x + 2} ${p.pos.y}`)
    const b = world.entities.findLast((e) => e.archetype === 'boss')
    b.status = { stun: 1e6, sleep: 0, hitFlashUntil: 0, cloakUntil: 0 }
    Object.assign(world.mission, { kind: 'assassinate', targetEntityId: b.id, bossRevealed: true })
  })
  await page.waitForTimeout(4500) // the entrance card has its moment first
  await tap(await page.evaluate(() => {
    const b = world.entities.findLast((e) => e.archetype === 'boss')
    const r = document.querySelector('#stage').getBoundingClientRect()
    const { x, y } = window.__project(b.pos.x, b.pos.y)
    return innerHeight > innerWidth ? [r.right - y, r.top + x] : [x, y]
  }))
  await page.waitForTimeout(500)
  await tap(middle((await page.evaluate(cardNow)).card)) // the chip opens into the whole card
  await page.waitForTimeout(500)
  const c = await page.evaluate(cardNow)
  await page.screenshot({ path: join(OUT, `${label}-card.png`) })
  const { width, height } = opts.viewport
  const small = (name, r) => (!r ? [`no ${name}`] : Math.min(r.width, r.height) < THUMB - 0.5 ? [`${name} is ${Math.round(r.width)}x${Math.round(r.height)}`] : [])
  const off = c.card.left < 0 || c.card.top < 0 || c.card.right > width || c.card.bottom > height
  const faults = [...(off ? ['the card runs off the screen'] : []), ...small('close', c.close), ...small('locate', c.locate)]
  if (c.close) {
    // Not the mark itself but the edge of its button, where a thumb in a hurry lands.
    await tap([c.close.left + 5, c.close.bottom - 5])
    await page.waitForTimeout(400)
    if ((await page.evaluate(cardNow)).up) faults.push('a tap beside the mark does not close the card')
  }
  report(`${label}, the boss's card`, faults)
  await context.close()
}
await browser.close()

if (failures) {
  console.error(`\n[thumb-room] FAIL (${failures})`)
  process.exit(1)
}
console.log('\n[thumb-room] PASS')
