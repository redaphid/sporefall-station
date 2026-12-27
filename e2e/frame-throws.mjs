// Something in the frame breaks, again and again. The banner says so, and behind it the
// game goes on being drawn: the world still moves when it is the health bar that is
// broken, and when it is the drawing itself, the last good picture stays, also on a
// phone that is turned in that moment. Mended, everything runs again.
//
//   E2E_CHROMIUM=... [BASE_URL=http://...] node e2e/frame-throws.mjs

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'

const BASE = process.env.BASE_URL ?? 'http://localhost:4987'
const OUT = process.env.E2E_OUT ?? 'e2e/output'
mkdirSync(OUT, { recursive: true })
let failed = 0
const check = (ok, what, got = '') => {
  if (!ok) failed++
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : ` (${got})`}`)
}

const browser = await chromium.launch({
  executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const page = await (await browser.newContext({ viewport: { width: 740, height: 360 }, hasTouch: true, isMobile: true })).newPage()
const eye = await (await browser.newContext()).newPage()
/** What is on the glass, without the words over it: the picture, and how much of it is
 * anything but one flat colour. */
const glass = async (name) => {
  await page.addStyleTag({ content: '#ui{visibility:hidden!important}' }).then((s) => s.evaluate((e) => (e.id = 'hush')))
  const shot = await page.screenshot({ path: name && join(OUT, `throws-${name}-bare.png`) })
  await page.evaluate(() => document.getElementById('hush').remove())
  if (name) await page.screenshot({ path: join(OUT, `throws-${name}.png`) })
  const right = await eye.evaluate(async (b64) => {
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
    const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height }).getContext('2d')
    c.drawImage(img, 0, 0)
    const colours = (x, w) => {
      const { data } = c.getImageData(x, 0, w, img.height)
      const seen = new Set()
      for (let i = 0; i < data.length; i += 4) seen.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2])
      return seen.size
    }
    return [colours(0, img.width >> 1), colours(img.width >> 1, img.width >> 1)]
  }, shot.toString('base64'))
  return { shot, colours: Math.min(...right) }
}
const banner = () => page.evaluate(() => document.body.innerText.match(/Display error.*/)?.[0] ?? '')
/** Walk, and see whether the world goes by. */
const walk = async (key) => {
  const before = await glass()
  await page.keyboard.down(key)
  await sleep(1000)
  const after = await glass()
  await page.keyboard.up(key)
  return !before.shot.equals(after.shot)
}

await page.goto(`${BASE}/?mode=solo&seed=3&draft=off&e2e&debug`)
await page.waitForFunction(() => window.world?.tick > 30, null, { timeout: 60000 })
await page.evaluate(() => {
  for (const e of world.entities) if (e.ai) e.dead = true
  const s = window.__sporefall
  const look = s.renderView.bind(s)
  window.broken = ''
  s.renderView = () => {
    const v = look()
    const nowhere = { id: -1, kind: 'npc', archetype: 'nobody', get pos() { throw new Error('the picture broke') } }
    return window.broken === 'picture' ? { ...v, entities: [...v.entities, nowhere] } : v
  }
  const hud = document.querySelector('#hp').closest('#ui > *')
  const style = hud.style
  Object.defineProperty(hud, 'style', { get: () => { if (window.broken === 'hud') throw new Error('the health bar broke'); return style } })
})
await sleep(500)
check((await walk('d')) && (await banner()) === '', 'to begin with, the world goes by and nothing is broken')

await page.evaluate(() => (window.broken = 'hud'))
await sleep(500)
check((await banner()).includes('the health bar broke'), 'the health bar breaks, and the banner says so', await banner())
check(await walk('a'), 'the health bar is broken, and the world still goes by')
await glass('hud')

await page.evaluate(() => (window.broken = 'picture'))
await sleep(500)
check((await banner()).includes('the picture broke'), 'the drawing breaks, and the banner says so', await banner())
let { colours } = await glass('picture')
check(colours > 200, 'the drawing is broken, and the last good picture stays', `${colours} colours`)
await page.setViewportSize({ width: 915, height: 412 })
await sleep(700)
;({ colours } = await glass('turned'))
check(colours > 200, 'the glass changes size in the middle of it, and there is a picture from side to side', `${colours} colours`)

await page.evaluate(() => (window.broken = ''))
await sleep(500)
check(await walk('d'), 'mended, the world goes by again')
check(/x\d+/.test(await banner()), 'and the banner stays, with its count', await banner())

console.log(failed ? `${failed} FAILED` : 'all pass')
await browser.close()
process.exit(failed ? 1 : 0)
