// The Echo, on every glass: it comes in under its own name, the line over the fight says
// why the gun has gone dull before anybody thinks it broken, it warns before it strikes,
// and it says when to shoot.
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] node e2e/the-echo.mjs

import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { OUT as FILMS } from './lib.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(FILMS, 'the-echo')
mkdirSync(OUT, { recursive: true })
let failures = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(got)}`}`)
  if (!ok) failures++
}
const MOMENTS = [
  ['enters', 'IT LEARNS WHAT HITS IT', false],
  ['dull', 'USED TO BULLETS: MAKE IT STRIKE', true],
  ['crouch', null, null],
  ['spent', 'SPENT. IT FORGETS: SHOOT NOW', true],
]
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
for (const [width, height] of [[568, 320], [852, 393], [1280, 720]]) {
  console.log(`${width}x${height}`)
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: height < 600 ? 2 : 1 })
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e)))
  // The sim stands still in the tick `window.__want` names, until it wants another.
  await page.addInitScript(() => {
    const is = {
      enters: (w) => w.mission.bossRevealed,
      dull: (w, b) => b.echo.said === 'physical',
      crouch: (w, b) => b.ai.attack?.phase === 'windup' && w.tick - b.ai.attack.since > 12,
      spent: (w, b) => b.echo.said === 'spent',
    }
    window.__want = 'enters'
    let session
    Object.defineProperty(window, '__sporefall', {
      configurable: true,
      get: () => session,
      set: (s) => {
        session = s
        const orig = s.tick.bind(s)
        s.tick = (...a) => {
          const b = s.world.entities.find((e) => e.echo)
          if (b && window.__got !== window.__want && is[window.__want](s.world, b)) window.__got = window.__want
          return window.__got === window.__want ? undefined : orig(...a)
        }
      },
    })
  })
  await page.goto(`${BASE}/?play=the-echo&demo&e2e=1`, { waitUntil: 'networkidle' })
  for (const [name, words, loud] of MOMENTS) {
    const got = await page
      .evaluate((n) => { window.__want = n }, name)
      .then(() => page.waitForFunction((n) => window.__got === n, name, { timeout: 90000, polling: 20 }))
      .then(() => true, () => false)
    check(got, `it comes to "${name}"`)
    if (!got) break
    await page.waitForTimeout(500)
    await page.screenshot({ path: join(OUT, `${name}-${width}.png`) })
    const bar = await page.evaluate(() => {
      const at = document.querySelector('#bossPhase')
      const r = document.createRange()
      r.selectNodeContents(at)
      const box = r.getBoundingClientRect()
      const style = getComputedStyle(at)
      return { text: at.textContent, hud: at.parentElement.innerText, color: style.color, lines: r.getClientRects().length, in: box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight, size: Math.round(box.height) }
    })
    if (words) check(bar.text === words && bar.lines === 1 && bar.in, `the line reads "${words}", in one row, on the glass`, bar)
    if (loud !== null) check((bar.color === 'rgb(255, 215, 106)') === loud, loud ? 'and loudly' : 'and quietly', bar)
    check(/echo/i.test(bar.hud), 'under its own name', bar)
  }
  check(errs.length === 0, 'no error on the page', errs)
  await page.close()
}
await browser.close()
console.log(failures ? `${failures} failed` : 'all good')
process.exit(failures ? 1 : 0)
