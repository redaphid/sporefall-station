// MUM IS CALLING: a phone goes dark in the middle of a shared run, in two real pages.
//
//   • the host's: the friend reads why the world has stopped, for as long as it has,
//     clear of everything else on six screens, and on the "you're down" screen too;
//     the goal line goes on naming the goal; nothing pressed meanwhile goes off after
//   • the friend's, walking: on the host they stop where they are, or, if the phone
//     went without a word (its battery did), a second later; and when it wakes they
//     stand until a new press, which counts at once
//
// A dark phone here is what it is in a pocket: no frames are drawn, and messages
// still arrive. The two pages talk over tabs, which like Bluetooth never notices.
//
// Run: ./e2e/run-dark-phone.sh   Pictures land in $E2E_OUT/dark-phone/.
// On an older build it shows what it was like (it fails there).

import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const BASE = process.env.BASE_URL ?? 'http://localhost:4989'
const OUT = join(process.env.E2E_OUT ?? 'e2e/output', 'dark-phone')
mkdirSync(OUT, { recursive: true })
const SCREENS = [
  ['phone-740x360', 740, 360],
  ['phone-852x393', 852, 393],
  ['phone-568x320', 568, 320],
  ['tablet-1024x768', 1024, 768],
  ['desktop-1280x720', 1280, 720],
  ['portrait-360x740-turned', 360, 740],
]
const SIGN = /host went quiet/i

let failed = 0
const report = (what, bad) => {
  if (bad.length) failed++
  console[bad.length ? 'error' : 'log'](`  ${bad.length ? 'FAIL' : 'ok'} — ${what}${bad.length ? `: ${bad.slice(0, 4).join('; ')}` : ''}`)
}
const until = async (page, fn, what, ms = 60000) => {
  const from = Date.now()
  while (!(await page.evaluate(fn).catch(() => false))) {
    if (Date.now() - from > ms) throw new Error(`gave up waiting for ${what}`)
    await sleep(100)
  }
}

const browser = await chromium.launch({
  executablePath: process.env.PW_CHROME || process.env.E2E_CHROMIUM || undefined,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'],
})
const ctx = await browser.newContext({ viewport: { width: 740, height: 360 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
await ctx.addInitScript(() => {
  const raf = window.requestAnimationFrame.bind(window)
  let held = []
  let dark = false
  window.requestAnimationFrame = (f) => raf((t) => (dark ? held.push(f) : f(t)))
  Object.defineProperty(document, 'visibilityState', { get: () => (dark ? 'hidden' : 'visible') })
  Object.defineProperty(document, 'hidden', { get: () => dark })
  window.__screen = (on, told = true) => {
    dark = !on
    if (told) document.dispatchEvent(new Event('visibilitychange'))
    if (on) for (const f of held.splice(0)) raf(f)
  }
})
const errs = []
const open = async (who, query) => {
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errs.push(`${who}: ${e}`))
  await page.goto(`${BASE}/?transport=tabs&room=dark-${process.pid}&draft=off&debug&${query}`)
  await page.waitForSelector('[data-role="lobby"]', { timeout: 60000 })
  return page
}
const odile = await open('host', 'mode=host&seed=21&name=Odile')
const bram = await open('friend', 'mode=join&name=Bram')
await until(odile, () => document.querySelectorAll('#players > *').length >= 2, 'the friend in the lobby')
await odile.getByRole('button', { name: 'Start game' }).click()
await until(odile, () => window.world?.tick > 30, 'the run')
await until(bram, () => window.world?.entities?.length > 1, "the friend's first picture")
// A quiet station: whoever moves here, moves by hand.
await odile.evaluate(() => {
  for (const e of world.entities) if (e.ai) e.dead = true
})
const dark = (page, told = true) => page.evaluate((t) => window.__screen(false, t), told)
/** Let the host's world run `n` ticks: two pages share this machine, and it may
 * take them longer than a phone. */
const ticks = async (n) => {
  const from = (await figure()).tick
  while ((await figure()).tick < from + n) await sleep(30)
}
const wake = (page) => page.evaluate(() => window.__screen(true))
/** Where the friend's figure stands on the host. */
const figure = () =>
  odile.evaluate(() => {
    const e = world.entities.find((p) => p.playerCtl?.playerId === 1)
    return { x: e.pos.x, y: e.pos.y, tick: world.tick }
  })
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
/** Print on the friend's screen, with its box as drawn. */
const print = () =>
  bram.evaluate(() =>
    [...document.querySelectorAll('#ui *')]
      .filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim()) && e.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
      .map((e) => {
        const range = document.createRange()
        range.selectNodeContents(e)
        let { left, top, right, bottom } = range.getBoundingClientRect()
        // What has been scrolled out of a panel is not on the screen.
        for (let up = e; up; up = up.parentElement) {
          if (getComputedStyle(up).overflow === 'visible') continue
          const edge = up.getBoundingClientRect()
          ;[left, top, right, bottom] = [Math.max(left, edge.left), Math.max(top, edge.top), Math.min(right, edge.right), Math.min(bottom, edge.bottom)]
        }
        return { text: e.textContent.trim(), left, top, right, bottom, lines: range.getClientRects().length }
      })
      .filter((b) => b.right - b.left > 1 && b.bottom - b.top > 1),
  )
const goalLine = () => bram.evaluate(() => document.querySelector('[data-mission-chip]').textContent.trim())
const meets = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1

/** The sign on this screen: there, whole, and clear of every other word. */
const signClear = async (w, h) => {
  const words = await print()
  const sign = words.find((p) => SIGN.test(p.text))
  if (!sign) return ['no sign']
  const bad = words.filter((p) => p !== sign && !SIGN.test(p.text) && meets(p, sign)).map((p) => `over "${p.text.slice(0, 30)}"`)
  if (sign.left < 0 || sign.top < 0 || sign.right > w || sign.bottom > h) bad.push('off the screen')
  if (sign.lines > 1) bad.push(`${sign.lines} lines, down to the figure's hair`)
  return bad
}
const everyScreen = async (name) => {
  for (const [label, width, height] of SCREENS) {
    await bram.setViewportSize({ width, height })
    await sleep(700)
    report(`${name}, ${label}: the sign is clear of the rest`, await signClear(width, height))
    await bram.screenshot({ path: join(OUT, `${name.replace(/\W+/g, '-')}-${label}.png`) })
  }
  await bram.setViewportSize({ width: 740, height: 360 })
  await sleep(500)
}
const signUp = async () => (await print()).some((p) => SIGN.test(p.text))

console.log("the host's phone")
await sleep(3000)
report('nothing of the sort while both are awake', (await signUp()) ? ['sign up'] : [])
const goal = await goalLine()
await dark(odile)
await sleep(1000)
report('a second in: not yet', (await signUp()) ? ['sign up'] : [])
await sleep(3000)
await everyScreen('dark')
report('the goal line still names the goal', (await goalLine()) === goal ? [] : [`${goal} → ${await goalLine()}`])
const before = await figure()
// Every button a bored friend would try.
for (let i = 0; i < 3; i++) {
  await bram.keyboard.down('d')
  await bram.keyboard.down(' ')
  await sleep(300)
  await bram.keyboard.press('Shift')
  await bram.keyboard.press('q')
  await bram.keyboard.up(' ')
  await bram.keyboard.up('d')
  await sleep(200)
}
await wake(odile)
await ticks(6)
await sleep(700)
report('gone when the host is back', (await signUp()) ? ['sign up'] : [])
await ticks(30)
const after = await figure()
report('the world goes on', after.tick > before.tick ? [] : ['it does not'])
report('nothing pressed meanwhile goes off', apart(before, after) < 0.1 ? [] : [`they moved ${apart(before, after).toFixed(1)} tiles`])

for (const [name, told] of [
  ["the friend's phone", true],
  ["the friend's phone, with no time to say so", false],
]) {
  console.log(name)
  await bram.keyboard.down(told ? 'd' : 'a')
  await ticks(20)
  await dark(bram, told)
  const gone = await figure()
  await ticks(told ? 9 : 36)
  const stopped = await figure()
  await ticks(90)
  const later = await figure()
  await odile.screenshot({ path: join(OUT, `friend-${told ? 'locked' : 'cut-off'}-on-the-host.png`) })
  // At a run, a second is four and a half tiles.
  const far = told ? 1.5 : 5.5
  report(`they stop within ${far} tiles`, apart(gone, stopped) <= far ? [] : [`${apart(gone, stopped).toFixed(1)} tiles`])
  report('and there they stay', apart(stopped, later) < 0.01 ? [] : [`${apart(stopped, later).toFixed(1)} tiles further`])
  if (!told) await bram.keyboard.up('a')
  await wake(bram)
  await ticks(15)
  report('awake: not told to wait for anybody', (await signUp()) ? ['sign up'] : [])
  report('awake: still standing, no old thumb on the stick', apart(await figure(), later) < 0.01 ? [] : ['walking by themselves'])
  if (told) await bram.keyboard.up('d')
  await bram.keyboard.down('s')
  await bram.keyboard.down(told ? 'a' : 'd')
  await ticks(12)
  report('and walk with the first press', apart(await figure(), later) > 0.4 ? [] : ['they do not'])
  await bram.keyboard.up('s')
  await bram.keyboard.up(told ? 'a' : 'd')
  await ticks(6)
}

console.log('down, and then the phone rings')
await odile.evaluate(() => {
  world.entities.find((p) => p.playerCtl?.playerId === 1).playerCtl.downed = { bleedTicks: 900, reviveProgress: 0 }
})
await until(bram, () => /DOWN|DIED/.test(document.querySelector('#headline')?.textContent ?? '') && document.querySelector('#headline').checkVisibility(), 'the fall', 15000).catch((e) => report('they go down', [String(e)]))
await dark(odile)
await sleep(3500)
await everyScreen('down and dark')
await wake(odile)

report('no page errors', errs)
await browser.close()
console.log(failed ? `[dark-phone] ${failed} FAILED` : '[dark-phone] all ok')
process.exit(failed ? 1 : 0)
