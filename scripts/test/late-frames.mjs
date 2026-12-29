// How many frames come late, and how late, because of OUR code.
//
//   node scripts/test/late-frames.mjs <url> [<url to compare>] [--slow 4] [--seconds 14]
//                                     [--rounds 5] [--play quickdraw] [--settled]
//
// Give it two builds (`vite build --outDir a`, any static server) and it plays them
// in turn, so a machine that is slow for a minute is slow for both.
//
// A machine with no graphics chip draws in software and copies every picture back:
// forty milliseconds a frame that no phone will ever spend, on top of the ones you
// came to see. So the drawing calls are left out here, and the page runs at an
// honest sixty a second. What this cannot see is a frame that is late because of
// the graphics chip.
//
// It starts at the first tick, with the processor already slowed: the first seconds
// are the worst. `--settled` lets the game run for twelve seconds first.
//
// E2E_CHROMIUM: a browser already on the box, where playwright's own is not.

import { chromium } from 'playwright'

const args = process.argv.slice(2)
const flag = (name, otherwise) => {
  const at = args.indexOf(`--${name}`)
  return at < 0 ? otherwise : args[at + 1]
}
const urls = args.filter((a) => a.startsWith('http'))
const [slow, seconds, rounds, play] = [+flag('slow', 4), +flag('seconds', 14), +flag('rounds', 5), flag('play', 'quickdraw')]
const settled = args.includes('--settled')
if (urls.length === 0) {
  console.error('usage: late-frames.mjs <url> [<url to compare>] [--slow 4] [--seconds 14] [--rounds 5] [--play quickdraw] [--settled]')
  process.exit(1)
}

/** A frame that missed its turn: at sixty a second they are 16.7 ms apart. */
const LATE = 25

const film = async (url) => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
  try {
    const page = await (await browser.newContext({ viewport: { width: 852, height: 393 }, hasTouch: true, isMobile: true })).newPage()
    const cdp = await page.context().newCDPSession(page)
    await page.addInitScript(() => {
      for (const call of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'clear', 'clearBufferfv', 'blitFramebuffer'])
        for (const gl of [WebGLRenderingContext, WebGL2RenderingContext]) if (gl.prototype[call]) gl.prototype[call] = () => {}
      const raf = window.requestAnimationFrame.bind(window)
      let ours = 0
      window.requestAnimationFrame = (f) =>
        raf((t) => {
          const from = performance.now()
          f(t)
          ours += performance.now() - from
        })
      window.__frames = []
      let last = 0
      const tick = (t) => {
        window.__frames.push([t - last, ours])
        ours = 0
        last = t
        raf(tick)
      }
      raf(tick)
    })
    await page.goto(`${url.replace(/\/$/, '')}/?play=${play}&debug&e2e=1`, { waitUntil: 'commit' })
    if (!settled) await cdp.send('Emulation.setCPUThrottlingRate', { rate: slow })
    await page.waitForFunction(() => window.world?.tick > 5, null, { timeout: 90_000 })
    // Nobody dies in the middle of a measurement.
    await page.evaluate(() => {
      const me = window.world.entities.find((e) => e.playerCtl)
      me.health.hp = me.health.max = 1e6
    })
    if (settled) {
      await page.waitForTimeout(12_000)
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: slow })
      await page.waitForTimeout(1500)
    }
    await page.evaluate(() => (window.__frames.length = 0))
    await page.waitForTimeout(seconds * 1000)
    return (await page.evaluate(() => window.__frames)).slice(1)
  } finally {
    await browser.close()
  }
}

const at = (values, share) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * share))]

const runs = urls.map(() => [])
for (let round = 0; round < rounds; round++) {
  const order = urls.map((_, i) => i)
  for (const i of round % 2 ? order.reverse() : order) runs[i].push(await film(urls[i]))
}
console.log(`?play=${play}, processor slowed ${slow} times, ${rounds} x ${seconds} s ${settled ? 'once it had settled' : 'from the first tick'}`)
urls.forEach((url, i) => {
  const all = runs[i].flat()
  const [gaps, ours] = [all.map((f) => f[0]), all.map((f) => f[1])]
  const late = runs[i].map((run) => run.filter((f) => f[0] > LATE).length)
  console.log(`\n${url}`)
  console.log(`  late frames       ${((100 * gaps.filter((g) => g > LATE).length) / gaps.length).toFixed(1)}%   by run: ${late.join(' ')}`)
  console.log(`  longest, by run   ${runs[i].map((run) => Math.max(...run.map((f) => f[0])).toFixed(0)).join(' ')} ms`)
  console.log(`  frame             middle ${at(gaps, 0.5).toFixed(0)}   95th ${at(gaps, 0.95).toFixed(0)}   99th ${at(gaps, 0.99).toFixed(0)} ms`)
  console.log(`  our code in it    middle ${at(ours, 0.5).toFixed(1)}   95th ${at(ours, 0.95).toFixed(1)}   99th ${at(ours, 0.99).toFixed(1)} ms`)
})
