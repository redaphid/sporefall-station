// Odile and Bram are on the second floor when Cleo finds the room code. Somebody new
// walks beside them from then on, and nobody had said who.
//
//   • three pages of one browser: Odile hosts, Bram is with her from the first floor,
//     Cleo comes on the second
//   • on the first floor, where they all arrive together, nobody reads a word
//   • Cleo comes while the two of them still choose a card: not a word is said under the cards
//   • with the cards down, Odile and Bram read "P3 joined the run" once, "P3" in the colour of
//     Cleo's ring, off Cleo and off whoever reads it, and Cleo reads nothing about Cleo
//   • Cleo reads which floor it is: nobody took the stairs with Cleo
//
//   E2E_CHROMIUM=... [BASE_URL=https://.../betas/<name>] node e2e/friend-joins-later.mjs

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'

const BASE = process.env.BASE_URL ?? 'http://localhost:4992'
const OUT = join(process.env.E2E_OUT ?? 'e2e/output', 'friend-joins-later')
mkdirSync(OUT, { recursive: true })
let failed = 0
const check = (ok, what, got) => {
  if (!ok) failed++
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}${got === undefined ? '' : `: ${JSON.stringify(got)}`}`)
}
/** Write down every line about the crew from now on, and how it stands. */
const LISTEN = (slot) => {
  Object.assign(window, { heard: [], slot })
  window.floors = []
  const read = () => {
    for (const role of ['banner', 'toast']) {
      const el = document.querySelector(`[data-role="${role}"]`)
      const text = el?.style.opacity === '1' ? el.textContent : ''
      if (/^FLOOR/.test(text) && floors.at(-1) !== text) floors.push(text)
      if (!/\bP\d|friends/.test(text) || heard.at(-1)?.text === text) continue
      const r = el.getBoundingClientRect()
      // Where the bodies were really drawn, on the page as it lies: a phone held upright
      // shows it on its side.
      const upright = innerHeight > innerWidth
      const words = upright ? [r.top, innerWidth - r.right, r.bottom, innerWidth - r.left] : [r.left, r.top, r.right, r.bottom]
      const { slot } = window
      const across = [slot, ...[...text.matchAll(/P(\d+)/g)].map((m) => m[1] - 1)].filter((s) => {
        const e = world.entities.find((e) => e.playerCtl?.playerId === s)
        const at = e && __renderedProject(e.pos.x, e.pos.y)
        return !at || (at.x + 14 > words[0] && at.x - 14 < words[2] && at.y + 14 > words[1] && at.y - 40 < words[3])
      })
      heard.push({
        text,
        role,
        names: [...el.querySelectorAll('span')].map((s) => `${s.textContent} ${getComputedStyle(s).color}`),
        inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
        across: across.map((s) => `P${s + 1}`),
      })
    }
    requestAnimationFrame(read)
  }
  read()
}

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME })
// On map 3 the second floor begins at the upper edge of the deck, where the camera stops and
// nobody stands in the middle of the glass; on map 1 it does not.
for (const [width, height, seed] of [[852, 393, 1], [852, 393, 3], [568, 320, 1], [568, 320, 3], [390, 844, 3]]) {
  console.log(`${width}x${height}, map ${seed}`)
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
  const errors = []
  const come = async (name, mode) => {
    const page = await context.newPage()
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(`${BASE}/?transport=tabs&room=airlock&mode=${mode}&name=${name}&debug&e2e=1&draft=off&seed=${seed}`)
    return page
  }
  const up = (page) => page.waitForFunction(() => window.world?.tick > 20 && world.entities.some((e) => e.playerCtl), null, { timeout: 90000 })
  const heard = (page) => page.evaluate(() => window.heard)
  const [odile, bram] = [await come('Odile', 'host'), await come('Bram', 'join')]
  await odile.waitForFunction(() => document.querySelectorAll('#players > div').length >= 2, null, { timeout: 60000 })
  await odile.getByRole('button', { name: /start game/i }).tap()
  await Promise.all([up(odile), up(bram)])
  await odile.evaluate(() => {
    for (const e of world.entities) if (e.ai) e.dead = true
  })
  await Promise.all([odile.evaluate(LISTEN, 0), bram.evaluate(LISTEN, 1)])
  await odile.waitForTimeout(4000)
  check((await heard(odile)).length + (await heard(bram)).length === 0, 'the first floor: they came together, and nobody reads a word')
  await odile.evaluate(() => {
    Object.assign(world.mission, { complete: true, exitUnlocked: true, lockdownTick: -1e6 })
    for (const e of world.entities) if (e.playerCtl) for (const q of [e.pos, e.prevPos]) if (q) Object.assign(q, { x: world.level.exit.x + 0.5, y: world.level.exit.y + 0.5 })
  })
  await odile.waitForFunction(() => world.floor === 2, null, { timeout: 20000 })
  await odile.evaluate(() => {
    for (const e of world.entities) if (e.ai) e.dead = true
  })
  const cards = (page) => page.locator('.draft-card')
  for (const page of [odile, bram]) await cards(page).first().waitFor({ timeout: 20000 })
  const cleo = await come('Cleo', 'join')
  await cleo.evaluate(LISTEN, 2)
  await up(cleo)
  const where = await cleo.waitForFunction(() => floors[0], null, { timeout: 10000 }).then((h) => h.jsonValue(), () => 'nothing')
  await cleo.screenshot({ path: join(OUT, `${width}-Cleo.png`) })
  check(where === 'FLOOR 2', 'Cleo reads which floor it is', where)
  await odile.waitForTimeout(2500)
  check((await heard(odile)).length + (await heard(bram)).length === 0 && (await cards(odile).count()) > 0, 'Cleo is there, and nobody is told so underneath their cards')
  // One press lights a card, and one on the card that is lit takes it.
  for (const page of [odile, bram])
    for (let i = 0; i < 4 && (await cards(page).count()) > 0; i++) {
      await cards(page).first().tap({ timeout: 3000 }).catch(() => {})
      await page.waitForTimeout(500)
    }
  for (const [who, page] of [['Odile', odile], ['Bram', bram]]) {
    const came = await page.waitForFunction(() => heard.some((h) => h.text === 'P3 joined the run'), null, { timeout: 60000 }).then(() => true, () => false)
    if (who === 'Bram') await page.waitForTimeout(300)
    await page.screenshot({ path: join(OUT, `${width}-${seed}-${who}.png`) })
    const [line] = await heard(page)
    check(came && line.role === 'banner' && line.inside && line.across.length === 0, `${who} reads who it is, inside the glass, and not across P3 nor across their own body`, line)
    check(line?.names.join() === 'P3 rgb(206, 114, 233)', 'in the colour of the ring', line?.names)
  }
  await odile.waitForTimeout(8000)
  check((await heard(odile)).length === 1 && (await heard(bram)).length === 1, 'once each', [await heard(odile), await heard(bram)].map((l) => l.map((h) => h.text)))
  check((await heard(cleo)).length === 0, 'Cleo reads nothing about Cleo', (await heard(cleo)).map((h) => h.text))
  check(errors.length === 0, 'no page errors', errors)
  await context.close()
}
await browser.close()
console.log(failed ? `\n${failed} FAILED` : '\nall pass')
process.exit(failed ? 1 : 0)
