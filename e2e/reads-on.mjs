// The gun card in the pause goes on below the edge of a phone.
//
//   • as long as there is more, its foot says so: an arrow to a finger, and to a controller
//     the name of the stick that turns the page
//   • the right stick reads down to the last line and back; there the foot is gone
//   • nothing on the card is wider or taller for it, and the menu's own cursor stays put
//   • the next pause begins at the gun again, and in the game that stick only aims
//   • on a television all of the card is there, and no foot
//
//   E2E_CHROMIUM=... [BASE_URL=http://127.0.0.1:4173] [ONLY="least phone"] node e2e/reads-on.mjs

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(process.env.E2E_OUT ?? new URL('./output', import.meta.url).pathname, 'reads-on')
mkdirSync(OUT, { recursive: true })
let failures = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(got)}`}`)
  if (!ok) failures++
}

const PAGE = () => {
  let pad = null
  const button = (on) => ({ pressed: on, touched: on, value: on ? 1 : 0 })
  navigator.getGamepads = () => [pad, null, null, null]
  window.pads = {
    in: () => {
      pad = { id: 'odile (STANDARD GAMEPAD)', index: 0, mapping: 'standard', connected: true, timestamp: 1, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => button(false)) }
      window.dispatchEvent(Object.assign(new Event('gamepadconnected'), { gamepad: pad }))
    },
    press: (b, on) => (pad.buttons[b] = button(on)),
    aim: (y) => (pad.axes[3] = y),
  }
  window.me = () => world.entities.find((e) => e.playerCtl)
  /** A gun that has a lot to say, and nobody about who would interrupt it. */
  window.arm = () => {
    for (const e of world.entities) if (e.ai) e.dead = true
    const p = me()
    p.loadout = { inventory: [{ itemId: 'scatterFunnel', qty: 9, mods: ['heavy', 'frost', 'homing', 'shock'].map((id, i) => ({ id, stacks: 1 + (i % 2) })) }], activeSlot: 0 }
    p.combat.weapon = 'scatterFunnel'
  }
  window.card = () => {
    const c = document.querySelector('.sf-pause__card')
    const foot = c.querySelector('[data-role="read-on"]')
    const up = !!foot && foot.style.display !== 'none' && c.offsetParent !== null
    const box = (e) => e.getBoundingClientRect()
    const inside = (a, b) => a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5
    const lines = [...c.querySelectorAll('.sf-gun-more span')].filter((e) => e.textContent.trim())
    return {
      open: c.offsetParent !== null,
      at: Math.round(c.scrollTop),
      below: c.scrollHeight - c.clientHeight - Math.round(c.scrollTop),
      wide: c.scrollWidth - c.clientWidth,
      says: up ? foot.textContent : null,
      whole: !up || inside(box(foot.firstChild), box(c)),
      last: inside(box(lines.at(-1)), box(c)) ? lines.at(-1).textContent.trim() : null,
      cursor: document.activeElement?.textContent,
      paused: document.querySelector('.sf-pause')?.style.display !== 'none',
    }
  }
}

const SCREENS = [
  ['least phone', { width: 568, height: 320, touch: true }],
  ['phone', { width: 852, height: 393, touch: true }],
  ['long phone', { width: 932, height: 430, touch: true }],
  ['upright phone', { width: 360, height: 740, touch: true }],
  ['television', { width: 1920, height: 1080 }],
]
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME, ...(/^https:/.test(BASE) && process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY } } : {}) })

for (const [name, { width, height, touch = false }] of SCREENS) {
  if (process.env.ONLY && process.env.ONLY !== name) continue
  console.log(name)
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1 })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.addInitScript(PAGE)
  await page.goto(`${BASE}/?mode=solo&seed=7&scenario=armed&floor=3&draft=off`)
  await page.waitForFunction(() => window.world?.tick > 40, null, { timeout: 90000 })
  await page.evaluate(() => arm())
  const seen = () => page.evaluate(() => new Promise((ok) => { let n = 6; const f = () => (--n ? requestAnimationFrame(f) : ok(card())); requestAnimationFrame(f) }))
  const shot = (what) => page.screenshot({ path: join(OUT, `${name.replaceAll(' ', '-')}-${what}.png`) })
  const tap = async (b) => {
    await page.evaluate((k) => pads.press(k, true), b)
    await seen()
    await page.evaluate((k) => pads.press(k, false), b)
    await seen()
  }
  const START = 9
  const B = 1

  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  const finger = await seen()
  await shot('finger')
  await page.keyboard.press('Escape')
  await seen()
  await page.evaluate(() => pads.in())
  await tap(0)
  await tap(START)
  await page.waitForTimeout(300)
  const top = await seen()
  await shot('top')
  if (!touch) {
    check(top.open && top.below <= 1 && top.says === null && top.last !== null, 'all of the card is there, and it says nothing of more', top)
  } else {
    check(finger.says === '▼' && finger.whole, 'to a finger the foot is an arrow', finger)
    check(top.says === 'right stick ▼' && top.whole && top.at === 0 && top.last === null, 'to a controller it names the stick', top)
    await page.evaluate(() => pads.aim(1))
    await page.waitForFunction(() => card().says === null, null, { timeout: 8000 }).catch(() => {})
    await page.evaluate(() => pads.aim(0))
    const end = await seen()
    await shot('end')
    check(end.last !== null && end.below <= 4 && end.says === null, `the stick reads down to the last line, "${end.last}"`, end)
    check(end.cursor === top.cursor && end.paused, `the menu's cursor stayed on "${top.cursor}"`, end)
    await page.evaluate(() => pads.aim(-1))
    await page.waitForFunction(() => card().at === 0, null, { timeout: 8000 }).catch(() => {})
    await page.evaluate(() => pads.aim(0))
    const back = await seen()
    check(back.at === 0 && back.says === top.says, 'and back up to the gun', back)
    await page.evaluate(() => pads.aim(1))
    await page.waitForFunction(() => card().says === null, null, { timeout: 8000 }).catch(() => {})
    await page.evaluate(() => pads.aim(0))
    await tap(B)
    const t0 = await page.evaluate(() => [world.tick, world.entities.filter((e) => e.projectile).length])
    await page.evaluate(() => pads.aim(1))
    await page.waitForFunction((t) => world.tick > t + 15, t0[0], { timeout: 20000 })
    const game = await page.evaluate(() => ({ shots: world.entities.filter((e) => e.projectile).length, aims: Math.round((me().facing * 180) / Math.PI) }))
    await page.evaluate(() => pads.aim(0))
    check(game.shots === 0 && game.aims === 90, 'in the game that stick aims, and nothing went off', game)
    await tap(START)
    const again = await seen()
    check(again.paused && again.at === 0 && again.says === top.says, 'the next pause begins at the gun', again)
  }
  check([finger, top].every((c) => c.wide <= 0), 'nothing is wider than the card', [finger.wide, top.wide])
  check(errors.length === 0, 'no errors', errors)
  await context.close()
}
await browser.close()
console.log(failures ? `${failures} FAILED` : 'all good')
process.exit(failures ? 1 : 0)
