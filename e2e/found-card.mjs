// Odile steps on something that shines, and reads what it did to her gun.
//
// The unit tests (ui/gunMemory.test.ts, ui/foundIt.test.ts) hold the sums. Here the words
// are looked at where they are read, from the smallest phone up:
//
//   • a gem underfoot: its name, and "14 → 18 dmg ▲ 1.7 → 1.5/s ▼"
//   • the longest of them, behind an element; the way out pointed at all the way round it
//   • a rare one says what it was before it sank, under the first of its kind, and no more
//   • three gems in two seconds: one line, and it is the last one's
//   • a gem that is looked at first (a finger held on it) says the same on its card
//   • two on one sofa: hers in the middle, his over his own health, whole
//
// Run: BASE_URL=http://127.0.0.1:4173 node e2e/found-card.mjs   Pictures land in
// $E2E_OUT/found-card/. ONLY=<part of a label> plays one screen.

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { PADS } from './pads.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(process.env.E2E_OUT ?? new URL('./output', import.meta.url).pathname, 'found-card')
mkdirSync(OUT, { recursive: true })
let failures = 0
const check = (what, got, ok) => {
  const fine = typeof ok === 'function' ? ok(got) : JSON.stringify(got) === JSON.stringify(ok)
  console[fine ? 'log' : 'error'](`  ${fine ? 'ok  ' : 'FAIL'} ${what}: ${JSON.stringify(got)}`)
  if (!fine) failures++
}

const HELPERS = (safe) => {
  for (const [k, v] of Object.entries(safe ?? {})) document.getElementById('stage').style.setProperty(`--sf-safe-${k}`, `${v}px`)
  for (const e of world.entities) if (e.ai || e.pickup) e.dead = true
  window.slot = (n) => world.entities.find((e) => e.playerCtl?.playerId === n)
  window.gun = (n) => slot(n).loadout.inventory.find((i) => i.itemId === slot(n).combat.weapon)
  window.lay = (id, n = 0, dx = 0) => {
    const { x, y } = slot(n).pos
    const lying = JSON.parse(sporefall.verb(`spawn pickup mod.${id} ${x + dx} ${y}`))
    world.entities.find((e) => e.id === lying.id).pickup = { itemId: id, qty: 1 }
    return { x: x + dx, y }
  }
  const inkOf = (el) => {
    if (!el || +getComputedStyle(el).opacity < 0.5 || !el.textContent.trim()) return []
    const range = document.createRange()
    range.selectNodeContents(el)
    return [...range.getClientRects()].filter((r) => r.width > 1).map((r) => ({ l: r.left, t: r.top, r: r.right, b: r.bottom }))
  }
  /** Where a spot in the world is on the glass. A phone held upright has the stage on its side. */
  window.onGlass = (x, y) => {
    const at = __project(x, y)
    return innerWidth < innerHeight ? { x: innerWidth - at.y, y: at.x } : at
  }
  const toast = document.querySelector('[data-role="toast"]')
  window.said = () => (+getComputedStyle(toast).opacity > 0.5 ? toast.firstChild.textContent.replaceAll(/[\u00a0\u2003]/g, ' ') : '')
  /** What it was before it sank: the rare ones, once a run. */
  window.whispered = () => (+getComputedStyle(toast).opacity > 0.5 ? (toast.querySelector('[data-role=essence]')?.textContent ?? '') : '')
  /** What the line lies on, this frame. */
  window.liesOn = () => {
    const lines = inkOf(toast)
    const on = []
    const meets = (a, b) => Math.min(a.r, b.r) - Math.max(a.l, b.l) > 1 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 2
    const [feet, head] = [0, -1].map((up) => onGlass(slot(0).pos.x, slot(0).pos.y + up))
    const her = { l: Math.min(feet.x, head.x) - 6, r: Math.max(feet.x, head.x) + 6, t: Math.min(feet.y, head.y) - 6, b: Math.max(feet.y, head.y) + 6 }
    for (const l of lines) {
      if (l.l < 2 || l.t < 2 || l.r > innerWidth - 2 || l.b > innerHeight - 2) on.push('the edge of the glass')
      if (meets(l, her)) on.push('her')
      for (const e of document.querySelectorAll('[data-hud-box]')) {
        if ('glassEdge' in e.dataset || getComputedStyle(e).visibility === 'hidden') continue
        const r = e.getBoundingClientRect()
        if (r.width && r.height && meets(l, { l: r.left, t: r.top, r: r.right, b: r.bottom })) on.push(e.dataset.role || e.id || e.textContent.trim().slice(0, 14))
      }
      // One that has made up its mind to give way counts as gone: the fade is not the point.
      const marks = [...document.querySelectorAll('[data-mission-marker]')].filter((e) => e.style.display !== 'none' && e.style.opacity !== '0')
      for (const e of marks) for (const b of inkOf(e)) if (meets(l, b)) on.push(`goal ${e.dataset.missionMarker}`)
    }
    return on
  }
}

const phone = { hasTouch: true, isMobile: true, deviceScaleFactor: 2 }
const SCREENS = [
  { label: 'phone-568x320', viewport: { width: 568, height: 320 }, ...phone },
  { label: 'phone-667x375', viewport: { width: 667, height: 375 }, ...phone },
  { label: 'phone-740x360', viewport: { width: 740, height: 360 }, ...phone },
  { label: 'phone-844x390-notch', viewport: { width: 844, height: 390 }, ...phone, safe: { left: 47, right: 47, bottom: 21 } },
  { label: 'upright-360x740', viewport: { width: 360, height: 740 }, ...phone },
  { label: 'desk-1280x720', viewport: { width: 1280, height: 720 } },
  { label: 'sofa-1280x720', viewport: { width: 1280, height: 720 }, sofa: true },
  { label: 'sofa-740x360', viewport: { width: 740, height: 360 }, ...phone, sofa: true },
]
const HEAVY = '14 → 18 dmg ▲ 1.7 → 1.5/s ▼'
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
for (const { label, safe, sofa, ...opts } of SCREENS) {
  if (process.env.ONLY && !label.includes(process.env.ONLY)) continue
  console.log(label)
  const page = await (await browser.newContext(opts)).newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e)))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(PADS)
  await page.goto(`${BASE}/?mode=solo&seed=7&draft=off&debug&e2e=1`)
  await page.waitForFunction(() => window.world?.tick > 25 && document.querySelector('#hp'), null, { timeout: 120000 })
  await page.evaluate(HELPERS, safe)
  let n = 0
  const shot = (name) => page.screenshot({ path: join(OUT, `${label}-${++n}-${name}.png`) })
  const wait = (ms) => page.waitForTimeout(ms)
  await wait(1500)

  if (sofa) {
    await page.evaluate(() => window.plugIn(2))
    for (let i = 0; i < 2; i++)
      for (const on of [true, false]) {
        await page.evaluate(([i, on]) => window.press(i, 0, on), [i, on])
        await wait(400)
      }
    await wait(1500)
    await page.evaluate(() => (gun(1).mods = [{ id: 'frost', stacks: 1 }]))
    await wait(3000)
    const plate = () =>
      page.evaluate(() => {
        const [, what, does] = document.querySelector('[data-role="plate"]').children
        return { what: what.textContent, does: does.textContent.replaceAll(/[\u00a0\u2003]/g, ' '), whole: [what, does].every((e) => e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight) }
      })
    for (const [hers, his, does] of [
      ['heavy', 'heavy', '14 → ~16 dmg ▲ 1.7 → ~1.6/s ▼'],
      ['bounce', 'lifesteal', 'heals you when it hits, every 2nd shot'],
    ]) {
      await page.evaluate(([a, b]) => (lay(a, 0), lay(b, 1)), [hers, his])
      await wait(400)
      await shot(`two-gems-${his}`)
      check(`two gems at once: hers in the middle`, await page.evaluate(() => said()), (t) => t.startsWith('P1 · Got ') && t.includes(hers === 'heavy' ? HEAVY : 'bounces off walls'))
      check('and his over his own health, to the last letter', await plate(), (p) => p.does === does && p.whole)
      check('lying on nothing', await page.evaluate(() => liesOn()), [])
      await wait(3200)
    }
    check('no page errors', errs, [])
    await page.context().close()
    continue
  }

  await page.evaluate(() => lay('heavy'))
  await page.waitForFunction(() => said(), null, { timeout: 5000 }).catch(() => {})
  await shot('heavy')
  check('a gem underfoot', await page.evaluate(() => said()), `Got 🪨 Heavy Rounds: ${HEAVY}`)
  check('lying on nothing', await page.evaluate(() => liesOn()), [])
  await wait(3000)
  check('and it goes again', await page.evaluate(() => said()), '')

  await page.evaluate(() => ((world.mission.complete = true), (gun(0).mods = [{ id: 'frost', stacks: 1 }])))
  await wait(2500)
  const met = []
  const whispers = []
  let read = ''
  for (let i = 0; i < 16; i++) {
    if (i % 3 === 0) {
      // Behind the ice each time, or the third of them says "MAXED".
      await page.evaluate(() => (gun(0).mods = [{ id: 'frost', stacks: 1 }]))
      await wait(150)
      await page.evaluate(() => lay('splinterShot'))
      await wait(350)
      if (i === 0) await shot('the-longest')
      read = await page.evaluate(() => said())
      whispers.push(await page.evaluate(() => whispered()))
    }
    await page.evaluate((r) => (world.level.exit = { x: slot(0).pos.x + Math.cos(r) * 128, y: slot(0).pos.y + Math.sin(r) * 128 }), (i * Math.PI) / 8)
    await wait(200)
    met.push(...(await page.evaluate(() => liesOn())).map((w) => `${w} (${i * 22.5}°)`))
  }
  check('the longest', read, 'Got 🔪 Splinter Shot: shrapnel where it lands, every 2nd shot')
  check('the way out all round it: lying on nothing', met, [])
  check('what it was, under the first of them only', whispers, ['essence of: a sample jar, never sent', '', '', '', '', ''])
  await wait(3000)

  await page.evaluate(() => (gun(0).mods = []))
  await wait(2500)
  const lines = await page.evaluate(async () => {
    const seen = []
    const watch = async (ms) => {
      const start = performance.now()
      while (performance.now() - start < ms) {
        await new Promise(requestAnimationFrame)
        const t = said()
        if (t && t !== seen.at(-1)) seen.push(t)
      }
    }
    for (const id of ['heavy', 'homing', 'heavy']) {
      lay(id)
      await watch(700)
    }
    await watch(3300)
    return { seen, left: said() }
  })
  check('three in two seconds: each takes the place of the last, and nothing is left talking', lines, ({ seen, left }) => seen.length === 3 && seen[0].endsWith(HEAVY) && /chases what it can see$/.test(seen[1]) && /: 18 → \d+ dmg/.test(seen[2]) && left === '')

  // Not stepped on: looked at.
  await page.evaluate(() => (gun(0).mods = [{ id: 'frost', stacks: 1 }]))
  const at = await page.evaluate(() => {
    const p = lay('heavy', 0, -2)
    return onGlass(p.x, p.y)
  })
  await wait(500)
  if (opts.hasTouch) {
    // Held, the card comes up at once; a tap gives its name first.
    const cdp = await page.context().newCDPSession(page)
    const touch = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
    await touch('touchStart', at)
    await wait(900)
    await touch('touchEnd')
  } else await page.mouse.click(at.x, at.y, { button: 'right' })
  await wait(500)
  const card = await page.evaluate(() => [...document.querySelectorAll('#ui *, #stage *')].filter((e) => e.childElementCount === 0 && e.offsetWidth && /^(14\s→\s|On your weapon)/.test(e.textContent)).map((e) => e.textContent.replaceAll(/[\u00a0\u2003]/g, ' ')))
  check('a gem looked at from two steps away', card, (c) => c.some((t) => t.startsWith('14 → ~16 dmg ▲ 1.7 → ~1.6/s ▼')))
  const foot = await page.evaluate(() => {
    const line = document.querySelector('.inspect-card [data-role=essence]')
    const [l, c] = [line, line?.parentElement].map((e) => e?.getBoundingClientRect())
    return { reads: line?.textContent, inside: !!l && l.left >= c.left && l.right <= c.right && l.top >= c.top && l.bottom <= c.bottom && c.top >= 0 && c.bottom <= innerHeight }
  })
  check('at the foot of its card: what it was', foot, { reads: 'essence of: a thruster that fired late', inside: true })
  await shot('looked-at')
  check('no page errors', errs, [])
  await page.context().close()
}
await browser.close()
console.log(failures ? `${failures} FAILED` : 'all good')
process.exit(failures ? 1 : 0)
