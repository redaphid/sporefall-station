// ROOM FOR A THUMB. The parts of the screen that are only small on a small phone:
//   • a hand of cards, every mod there is: the cards, the title and the countdown
//     (which takes a card for you) are all on screen, the title clear of the
//     pause button
//   • the card of the mission's boss, the longest there is: on screen, its ✕ and
//     its locate button a thumb wide, and a finger on the ✕ closes it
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
  const parts = { title: leaf('FLOOR CLEARED'), countdown: leaf('auto-takes'), hint: leaf('◀') }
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
const middle = (r) => [(r.left + r.right) / 2, (r.top + r.bottom) / 2]

const browser = await chromium.launch({ headless: true, executablePath: process.env.E2E_CHROMIUM })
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
  const tap = (at) => page.touchscreen.tap(...at)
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
