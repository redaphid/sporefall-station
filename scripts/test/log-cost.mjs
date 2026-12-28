// What the captain's log costs the phone that keeps it (src/app/captainsLog.ts).
//
// A host with friends, on a real floor with everybody in it, on a CPU slowed down four
// times (the friends' pages are not). For every line written: how big it is, how long the page was busy with
// it, and what the frames around it did. Then the same with the log taken away, since
// a slow page has late frames of its own.
//
//   node scripts/test/log-cost.mjs [--slow 4] [--minutes 2] [--floor 1] [--friends 1]
//
// Needs a build in dist/. Env as in e2e/crew.mjs.

import { setTimeout as sleep } from 'node:timers/promises'

const arg = (name, or) => (process.argv.includes(`--${name}`) ? Number(process.argv[process.argv.indexOf(`--${name}`) + 1]) : or)
const [slow, minutes, floor, friends] = [arg('slow', 4), arg('minutes', 2), arg('floor', 1), arg('friends', 1)]
const { phone, dial, BASE, playAll } = await import('../../e2e/crew.mjs')

/** No graphics chip here: drawing would take the time that a phone has (late-frames.mjs). */
const undrawn = () => {
  for (const call of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'clear', 'clearBufferfv', 'blitFramebuffer'])
    for (const gl of [WebGLRenderingContext, WebGL2RenderingContext]) if (gl.prototype[call]) gl.prototype[call] = () => {}
}

const measure = (kept) => {
  if (!kept) Object.defineProperty(navigator, 'locks', { value: undefined })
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

const part = (a, share) => a.toSorted((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * share))]
const median = (a) => part(a, 0.5)
const round = (n) => Math.round(n * 10) / 10

const play = async (kept) => {
  const odile = await phone('Odile', BASE, undefined, 1, `&floor=${floor}`)
  await odile.ctx.addInitScript(undrawn)
  await odile.ctx.addInitScript(measure, kept)
  const host = await odile.open()
  await host.getByRole('button', { name: 'Host online game' }).tap()
  await host.waitForFunction(() => document.querySelector('#room-code')?.textContent?.length === 4, null, { timeout: 60_000 })
  const code = await host.evaluate(() => document.querySelector('#room-code').textContent)
  for (const [i, name] of ['Bram', 'Cleo', 'Tam'].slice(0, friends).entries()) {
    const friend = await phone(name, BASE, undefined, 1)
    await friend.ctx.addInitScript(undrawn)
    await dial(await friend.open(), code)
    await host.waitForFunction((n) => document.querySelectorAll('#players > *').length === n, i + 2, { timeout: 60_000 })
  }
  await host.getByRole('button', { name: 'Start game' }).tap()
  await host.waitForFunction(() => window.__sporefall?.started, null, { timeout: 60_000 })
  // Down the stairs, as often as it takes. Nobody can be hurt on the way or afterwards.
  for (let at = 1; at <= floor; at++) {
    await host.waitForFunction((at) => world.floor >= at, at, { timeout: 60_000 })
    await host.evaluate((down) => {
      const me = world.entities.find((e) => e.playerCtl?.playerId === 0)
      for (const e of world.entities) if (e.playerCtl) (delete e.playerCtl.draft, (e.health.hp = e.health.max = 1e6))
      if (!down) return
      world.mission.exitUnlocked = true
      const { x, y } = world.level.exit
      Object.assign(me.pos, { x: x + 0.5, y: y + 0.5 })
    }, at < floor)
    await sleep(500)
  }
  const cdp = await host.context().newCDPSession(host)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: slow })
  await sleep(5_000)
  await host.evaluate(() => void ((window.lines.length = 0), (window.gaps.length = 0)))
  await sleep(minutes * 60_000)
  const { lines, gaps, entities } = await host.evaluate(() => ({ lines: window.lines, gaps: window.gaps, entities: world.entities.length }))
  const late = gaps.filter(([, ms]) => ms > 25).length
  console.log(`${kept ? 'with the log' : 'without    '}: ${gaps.length} frames, ${late} late (${round((late / gaps.length) * 100)}%), median ${round(median(gaps.map((g) => g[1])))} ms, one in a hundred over ${round(part(gaps.map((g) => g[1]), 0.99))} ms, longest ${round(Math.max(...gaps.map((g) => g[1])))} ms, ${entities} things on floor ${floor}`)
  if (!lines.length) return
  const around = (later) => lines.map(({ at, ms }) => Math.max(...gaps.filter(([t, gap]) => t >= at + later && t - gap <= at + later + ms + 16).map((g) => g[1]), 0))
  const at = around(0)
  // The same look at a moment when nothing is written: what this page does anyway.
  const idle = [2000, 4000, 6000].flatMap(around).filter((ms) => ms > 0)
  console.log(`  ${lines.length} lines, ${round(median(lines.map((l) => l.kb)))} KB; busy ${round(median(lines.map((l) => l.ms)))} ms (${round(Math.max(...lines.map((l) => l.ms)))} at most); idle time left when it began: ${round(median(lines.map((l) => l.left)))} ms`)
  console.log(`  the frame at each line: median ${round(median(at))} ms, longest ${round(Math.max(...at))} ms; at ${idle.length} moments with nothing to write: median ${round(median(idle))} ms, longest ${round(Math.max(...idle))} ms`)
}

await playAll({ with: () => play(true), without: () => play(false), 'with again': () => play(true), 'without again': () => play(false) })
