// The last run is over. So is its last explosion.
//
// Bram throws his grenade at his own feet, laughs, pauses, and runs it back. The deck is
// new, the clock says nought, and where the grenade went off the floor boils, for as long
// as the run before had lasted: the wave was waiting for a tick that was minutes away.
//
//   • blast, Pause, Run it back: the same patch of floor as somebody sees who has only
//     just opened the page
//   • New Seed: the first picture has them in the middle, and does not slide there
//
//   E2E_CHROMIUM=... [BASE_URL=...] [NO_FAIL=1 to film an old build] node e2e/last-run-behind.mjs

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { BASE, OUT } from './lib.mjs'

mkdirSync(OUT, { recursive: true })
const SIZE = { width: 852, height: 393 }
const browser = await chromium.launch({ headless: true, executablePath: process.env.PW_CHROME || process.env.E2E_CHROMIUM || undefined })
let failed = 0
const check = (ok, what, got) => {
  if (!ok) failed++
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what} (${got})`)
}

const open = async () => {
  const page = await browser.newPage({ viewport: SIZE })
  page.on('pageerror', (e) => check(false, 'no page errors', e))
  await page.clock.install()
  await page.goto(`${BASE}/?${new URLSearchParams({ debug: '', mode: 'solo', draft: 'off', seed: '3', e2e: '1' })}`)
  await page.waitForFunction(() => window.world?.tick > 3 && window.__project, null, { timeout: 240_000 })
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 20_000)
  return page
}
const frame = (page) => page.clock.runFor(17)
const until = async (page, tick) => {
  while ((await page.evaluate(() => window.world.tick)) < tick) await frame(page)
}
/** Nobody else on the deck, and they stand where they came in. */
const alone = (page) => page.evaluate(() => void world.entities.forEach((e) => e.ai && (e.dead = true)))
const spot = (page) =>
  page.evaluate(() => {
    const { x, y } = world.entities.find((e) => e.playerCtl).pos
    const at = __project(x + 2.5, y)
    return { x: at.x, y: at.y }
  })
const patch = async (page, name) => {
  const { x, y } = await spot(page)
  const clip = { x: Math.max(0, Math.round(x) - 110), y: Math.max(0, Math.round(y) - 100), width: 220, height: 200 }
  return (await page.screenshot({ clip, path: join(OUT, `${name}.png`) })).toString('base64')
}
/** The share of the picture that is plainly another colour. */
const apart = (page, a, b) =>
  page.evaluate(async (two) => {
    const [p, q] = await Promise.all(
      two.map(async (b64) => {
        const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
        const ctx = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height }).getContext('2d')
        ctx.drawImage(img, 0, 0)
        return ctx.getImageData(0, 0, img.width, img.height).data
      }),
    )
    let n = 0
    for (let i = 0; i < p.length; i += 4) if (Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]) > 60) n++
    return n / (p.length / 4)
  }, [a, b])
const twice = async (page, role) => {
  for (let i = 0; i < 2; i++) {
    await page.evaluate((r) => document.querySelector(`[data-role=${r}]`).click(), role)
    for (let f = 0; f < 45; f++) await frame(page)
  }
}

{
  const fresh = await open()
  await alone(fresh)
  await until(fresh, 120)
  const clean = await patch(fresh, 'left-0-fresh')
  await fresh.close()

  const page = await open()
  await alone(page)
  await until(page, 900)
  await page.evaluate(() => {
    const { x, y } = world.entities.find((e) => e.playerCtl).pos
    const at = { x: x + 2.5, y }
    world.entities.find((e) => e.playerCtl).health.hp = 1e6
    const e = { id: world.nextId++, kind: 'projectile', archetype: 'grenade', pos: { ...at }, prevPos: { ...at }, vel: { x: 0, y: 0 }, facing: 0, radius: 0.15, projectile: { ownerId: 0, damage: 0, ttl: 3, arc: true, explode: { radius: 2.2, damage: 1 } } }
    world.entities.push(e)
    world.byId.set(e.id, e)
  })
  await until(page, 910)
  await patch(page, 'left-1-blast')
  await page.keyboard.press('Escape')
  for (let f = 0; f < 45; f++) await frame(page)
  await twice(page, 'pause-run-it-back')
  await alone(page)
  await until(page, 120)
  const after = await patch(page, 'left-2-run-it-back')
  await page.screenshot({ path: join(OUT, 'left-2-whole.png') })
  const share = await apart(page, clean, after)
  check(share < 0.05, 'Run it back: the floor where the blast was is the floor of a fresh page', `${(share * 100).toFixed(1)}% of it differs`)
  await until(page, 400)
  await patch(page, 'left-3-later')
  await page.close()
}
{
  const page = await open()
  await alone(page)
  await page.evaluate(() => {
    const me = world.entities.find((e) => e.playerCtl)
    for (const at of [me.pos, me.prevPos]) Object.assign(at, { x: world.level.exit.x + 0.5, y: world.level.exit.y + 0.5 })
    world.mission.complete = world.mission.exitUnlocked = false
  })
  for (let f = 0; f < 90; f++) await frame(page)
  await page.keyboard.press('Escape')
  for (let f = 0; f < 45; f++) await frame(page)
  await page.evaluate(() => void (window.was = world.seed ?? world.level))
  const off = []
  await page.evaluate(() => document.querySelector('[data-role=pause-new-seed]').click())
  for (let f = 0; f < 45; f++) await frame(page)
  const before = await page.evaluate(() => world.level.w * 1e6 + world.entities.length)
  await page.evaluate(() => document.querySelector('[data-role=pause-new-seed]').click())
  for (let f = 0; f < 60; f++) {
    await frame(page)
    off.push(
      await page.evaluate(() => {
        const { x, y } = world.entities.find((e) => e.playerCtl).pos
        const at = __project(x, y)
        return world.tick < 100 ? Math.hypot(at.x - innerWidth / 2, at.y - innerHeight / 2) / 32 : undefined
      }),
    )
  }
  const seen = off.filter((d) => d !== undefined)
  await page.screenshot({ path: join(OUT, 'left-4-new-seed.png') })
  // The camera stops at the edge of the deck, so not the middle: where it is going to stay.
  const slid = Math.max(...seen.slice(1).map((d) => Math.abs(d - seen.at(-1))))
  check(seen.length > 20 && slid < 0.5, 'New Seed: the first picture is where it stays', `slid ${slid.toFixed(1)} tiles, ${seen.length} frames, ${before}`)
  await page.close()
}
await browser.close()
console.log(failed ? `${failed} failed` : 'all pass')
process.exit(failed && !process.env.NO_FAIL ? 1 : 0)
