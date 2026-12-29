// Madame Verdier's keyboard says Z where the hand-outs say W, and A where they say Q.
//
// A desktop, the first minute of a solo run, and the browser asked what is on the keys:
//
//   • an English keyboard: W A S D under the player, as ever, and Q throws
//   • a French one: Z Q S D from the first picture on, and A throws
//   • a French one in a browser that does not tell: it says so with the first press
//   • whoever presses the four keys that are shown walks, up, left, down and right
//
//   E2E_CHROMIUM=... [BASE_URL=https://.../betas/<name>] node e2e/letters-on-the-keys.mjs

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { OUT as FILMS } from './lib.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4992'
const OUT = join(FILMS, 'letters-on-the-keys')
mkdirSync(OUT, { recursive: true })
let failed = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}: ${JSON.stringify(got)}`)
  if (!ok) failed++
}

const FRENCH = { KeyW: 'z', KeyA: 'q', KeyS: 's', KeyD: 'd', KeyE: 'e', KeyF: 'f', KeyQ: 'a' }
const ROW = (up, left, drop) => `${up}${left}SDwalk SPACEshoot Froll SHIFTgrenade ${drop}throw Euse`

const proxy = /^https/.test(BASE) && process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME, proxy })
for (const [name, keys, tells] of [['English', undefined, true], ['French', FRENCH, true], ['French and silent', FRENCH, false]]) {
  console.log(name)
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(
    ([keys, tells]) => {
      const answer = tells ? () => Promise.resolve(new Map(Object.entries(keys ?? {}))) : undefined
      Object.defineProperty(navigator, 'keyboard', { configurable: true, value: answer && { getLayoutMap: answer } })
      window.hold = (code, down) => window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code, key: keys?.[code] ?? code.slice(-1).toLowerCase(), bubbles: true }))
    },
    [keys, tells],
  )
  await page.goto(`${BASE}/?mode=solo&seed=7&draft=off&debug&e2e=1`)
  await page.waitForFunction(() => window.world?.tick > 20, null, { timeout: 90000 })
  await page.evaluate(() => {
    for (const e of world.entities) if (e.ai) e.dead = true
  })
  const caps = page.locator('[data-first-key="walk"]')
  await caps.waitFor({ timeout: 20000 })
  const known = keys && tells
  const shown = await caps.textContent()
  check(shown === (known ? 'ZQSDwalk' : 'WASDwalk'), 'the first steps', shown)
  await page.screenshot({ path: join(OUT, `${name.replaceAll(' ', '-')}-first.png`) })
  // On open floor, so that nothing stands in the way of a step.
  await page.evaluate(() => {
    const { level } = world
    const bare = (x, y) => [-2, -1, 0, 1, 2].every((a) => [-2, -1, 0, 1, 2].every((b) => !level.solid[(y + b) * level.w + x + a]))
    for (let y = 3; y < level.h - 3; y++) for (let x = 3; x < level.w - 3; x++) if (bare(x, y)) return sporefall.verb(`teleport ${world.entities.find((e) => e.playerCtl).id} ${x + 0.5} ${y + 0.5}`)
  })
  const went = []
  for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD']) {
    const at = () => page.evaluate(() => ({ ...world.entities.find((e) => e.playerCtl).pos }))
    const from = await at()
    await page.evaluate((code) => hold(code, true), code)
    await page.waitForTimeout(250)
    await page.evaluate((code) => hold(code, false), code)
    const to = await at()
    const [dx, dy] = [to.x - from.x, to.y - from.y]
    went.push(Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : dy < 0 ? 'up' : 'down')
  }
  check(went.join() === 'up,left,down,right', 'the four keys walk', went)
  await page.keyboard.press('Escape')
  const row = page.locator('[data-role="pause-keys"]')
  await row.waitFor({ timeout: 10000 })
  const said = (await row.textContent()).trim()
  check(said === (keys ? ROW('Z', 'Q', 'A') : ROW('W', 'A', 'Q')), 'the row on the pause card', said)
  await page.screenshot({ path: join(OUT, `${name.replaceAll(' ', '-')}-pause.png`) })
  check(errors.length === 0, 'no page errors', errors)
  await page.close()
}
await browser.close()
console.log(failed ? `\n${failed} FAILED` : '\nall pass')
process.exit(failed ? 1 : 0)
