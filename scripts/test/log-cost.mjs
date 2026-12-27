// What the captain's log costs the phone that keeps it (src/app/captainsLog.ts).
//
// A host with one friend, on a real floor with everybody in it, on a CPU slowed down
// four times. For every line written: how big it is, how long the page was busy with
// it, and what the frames around it did. Then the same with the log taken away, since
// a slow page has late frames of its own.
//
//   node scripts/test/log-cost.mjs [--slow 4] [--minutes 2] [--floor 1]
//
// Needs a build in dist/. Env as in e2e/crew.mjs.

import { setTimeout as sleep } from 'node:timers/promises'

const arg = (name, or) => (process.argv.includes(`--${name}`) ? Number(process.argv[process.argv.indexOf(`--${name}`) + 1]) : or)
const [slow, minutes, floor] = [arg('slow', 4), arg('minutes', 2), arg('floor', 1)]
const { phone, dial, BASE, playAll } = await import('../../e2e/crew.mjs')

const measure = (kept) => {
  if (!kept) Object.defineProperty(navigator, 'locks', { value: undefined })
  // No graphics chip here: drawing would take the time that a phone has (late-frames.mjs).
  for (const call of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'clear', 'clearBufferfv', 'blitFramebuffer'])
    for (const gl of [WebGLRenderingContext, WebGL2RenderingContext]) if (gl.prototype[call]) gl.prototype[call] = () => {}
  window.lines = []
  window.gaps = []
  let bytes = 0
  const set = Storage.prototype.setItem
  Storage.prototype.setItem = function (k, v) {
    if (k.startsWith('sporefall.hosting')) bytes = v.length
    return set.call(this, k, v)
  }
  const idle = window.requestIdleCallback
  window.requestIdleCallback = (then, opts) =>
    idle((d) => {
      const left = d.timeRemaining()
      const t0 = performance.now()
      bytes = 0
      then(d)
      if (bytes) window.lines.push({ at: t0, ms: performance.now() - t0, kb: bytes / 1024, left })
    }, opts)
  let last
  const frame = (t) => {
    if (last !== undefined) window.gaps.push([t, t - last])
    last = t
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
}

const median = (a) => a.toSorted((x, y) => x - y)[Math.floor(a.length / 2)]
const round = (n) => Math.round(n * 10) / 10

const play = async (kept) => {
  const odile = await phone('Odile', BASE, undefined, 1, `&floor=${floor}`)
  await odile.ctx.addInitScript(measure, kept)
  const host = await odile.open()
  await host.getByRole('button', { name: 'Host online game' }).tap()
  await host.waitForFunction(() => document.querySelector('#room-code')?.textContent?.length === 4, null, { timeout: 60_000 })
  const bram = await (await phone('Bram', BASE, undefined, 1)).open()
  await dial(bram, await host.evaluate(() => document.querySelector('#room-code').textContent))
  await host.waitForFunction(() => document.querySelectorAll('#players > *').length === 2, null, { timeout: 60_000 })
  await host.getByRole('button', { name: 'Start game' }).tap()
  await host.waitForFunction(() => window.__sporefall?.started, null, { timeout: 60_000 })
  await host.evaluate(() => {
    for (const e of world.entities) if (e.playerCtl) delete e.playerCtl.draft
  })
  const cdp = await host.context().newCDPSession(host)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: slow })
  await sleep(5_000)
  await host.evaluate(() => void ((window.lines.length = 0), (window.gaps.length = 0)))
  await sleep(minutes * 60_000)
  const { lines, gaps, entities } = await host.evaluate(() => ({ lines: window.lines, gaps: window.gaps, entities: world.entities.length }))
  const late = gaps.filter(([, ms]) => ms > 25).length
  console.log(`${kept ? 'with the log' : 'without    '}: ${gaps.length} frames, ${late} late (${round((late / gaps.length) * 100)}%), median ${round(median(gaps.map((g) => g[1])))} ms, ${entities} things on floor ${floor}`)
  if (!lines.length) return
  const at = lines.map(({ at, ms }) => Math.max(...gaps.filter(([t, gap]) => t >= at && t - gap <= at + ms + 16).map((g) => g[1]), 0))
  console.log(`  ${lines.length} lines, ${round(median(lines.map((l) => l.kb)))} KB; busy ${round(median(lines.map((l) => l.ms)))} ms (${round(Math.max(...lines.map((l) => l.ms)))} at most); idle time left when it began: ${round(median(lines.map((l) => l.left)))} ms`)
  console.log(`  the frame at each line: median ${round(median(at))} ms, longest ${round(Math.max(...at))} ms`)
}

await playAll({ with: () => play(true), without: () => play(false), 'with again': () => play(true), 'without again': () => play(false) })
