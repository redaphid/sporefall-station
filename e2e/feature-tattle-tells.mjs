// The three tells: a settler off to report you, a raid breaking, a hound calling
// its pack. Plays every stage of scripts/test/tattle-tells-world.mts in the real
// build, films it, and asserts on both the sim and the page.
//
//   BASE_URL=http://127.0.0.1:5173 node e2e/feature-tattle-tells.mjs [stage...]
//   E2E_STILLS=only skips the videos, E2E_DPR sets the pixel density
//
// The page's clock is stepped by hand, 1/60 s a frame, instead of recorded live:
// the renderer echoes its previous FRAME, so on a machine drawing 5 fps a live
// recording smears every bright mark by most of a tile, which no phone does.
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { acquireBrowser, BASE, OUT, releaseBrowser } from './lib.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const FFMPEG = process.env.E2E_FFMPEG ?? 'ffmpeg'
const PHONE = { width: 852, height: 393 }

/** Each stage: ticks to film, the ticks to keep as stills, and what must have
 * happened: `sim` = an event the sim raised, `toast` = the line on screen. */
const STAGES = {
  tell: { ticks: 200, stills: [48, 70, 100, 118, 128, 150], sim: 'alerted' },
  cut: { ticks: 90, stills: [24, 40, 46, 48, 51], sim: 'death' },
  bell: { ticks: 130, stills: [34, 38, 44, 52, 60, 80], sim: 'raidRouted', toast: 'Their bell is down. The raid runs!' },
  worn: { ticks: 130, stills: [40, 46, 54, 62, 80], sim: 'raidRouted', toast: 'Too few left. The raid runs!' },
  howl: { ticks: 120, stills: [34, 38, 44, 50, 58, 70], sim: 'packRage' },
  // For the eye alone: every facing under its mark.
  'turn-tell': { ticks: 24, stills: [6, 12, 20] },
  'turn-rout': { ticks: 40, stills: [8, 16, 30] },
  'turn-howl': { ticks: 70, stills: [36, 42, 50, 58] },
  crowd: { ticks: 170, stills: [36, 42, 50, 60, 80, 110], sim: 'packRage' },
}

/** Take over the page's clock; `__film(n)` then draws n frames of 1/60 s. */
const holdClock = () => {
  let t = performance.now()
  let queue = []
  let timers = []
  performance.now = () => t
  window.requestAnimationFrame = (f) => queue.push(f)
  window.setTimeout = (f, ms = 0) => timers.push({ f, at: t + ms })
  window.clearTimeout = (id) => id && timers[id - 1] && (timers[id - 1].f = null)
  window.__film = (n) => {
    for (let i = 0; i < n; i++) {
      t += 1000 / 60
      for (const timer of timers) {
        if (!timer.f || timer.at > t) continue
        const f = timer.f
        timer.f = null
        f()
      }
      const now = queue
      queue = []
      for (const f of now) f(t)
    }
    return window.__world.tick
  }
}

const film = async (stage) => {
  const { ticks, stills, sim, toast } = STAGES[stage]
  const world = JSON.parse(execFileSync('pnpm', ['exec', 'tsx', 'scripts/test/tattle-tells-world.mts', stage], { cwd: root, encoding: 'utf8' }))
  const frames = join(OUT, `tattle-${stage}-frames`)
  rmSync(frames, { recursive: true, force: true })
  mkdirSync(frames, { recursive: true })
  const { browser, shared } = await acquireBrowser()
  const context = await browser.newContext({ viewport: PHONE, deviceScaleFactor: Number(process.env.E2E_DPR ?? 2) })
  const page = await context.newPage()
  const failures = []
  page.on('pageerror', (e) => failures.push(String(e)))
  await page.goto(`${BASE}/?${new URLSearchParams({ mode: 'solo', e2e: '1', world: '@inline', script: 'tattle', draft: 'off' })}`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => typeof window.__loadWorld === 'function', undefined, { timeout: 120000 })
  await page.evaluate((j) => window.__loadWorld(j), world)
  await page.waitForFunction(() => (window.__world?.tick ?? 0) > 0, undefined, { timeout: 120000 })
  await page.evaluate(holdClock)

  const saw = new Set()
  let read = ''
  let wanted = [...stills]
  // One picture a tick: 30 a second, the rate the sim runs at.
  for (let i = 0; ; i++) {
    const s = await page.evaluate(() => ({ tick: window.__film(2), events: window.__world.events.map((e) => e.type), text: document.body.innerText }))
    for (const e of s.events) saw.add(e)
    read += s.text
    const shot = join(frames, `${String(i).padStart(4, '0')}.png`)
    if (process.env.E2E_STILLS !== 'only' || s.tick >= (wanted[0] ?? Infinity)) await page.screenshot({ path: shot })
    if (s.tick >= (wanted[0] ?? Infinity)) execFileSync('cp', [shot, join(OUT, `tattle-${stage}-${String(wanted.shift()).padStart(3, '0')}.png`)])
    if (s.tick >= ticks) break
  }
  if (failures.length || (sim && !saw.has(sim))) console.error(await page.evaluate(() => window.__world.entities.filter((e) => e.ai).map((e) => `${e.archetype}@${e.pos.x.toFixed(1)},${e.pos.y.toFixed(1)} hp${e.health?.hp} ${e.ai.goal}`).join(' ')))
  await context.close()
  if (!shared) await browser.close()

  if (sim && !saw.has(sim)) failures.push(`the sim never raised ${sim}`)
  if (toast && !read.includes(toast)) failures.push(`no toast "${toast}"`)
  if (process.env.E2E_STILLS !== 'only') {
    const mp4 = join(OUT, `tattle-${stage}.mp4`)
    execFileSync(FFMPEG, ['-y', '-framerate', '30', '-i', join(frames, '%04d.png'), '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-movflags', '+faststart', mp4], { stdio: 'ignore' })
    console.log(`[${stage}] ${mp4} (${(statSync(mp4).size / 1024).toFixed(0)} KB)`)
  }
  rmSync(frames, { recursive: true, force: true })
  for (const f of failures) console.error(`[${stage}] FAIL: ${f}`)
  if (failures.length) process.exitCode = 1
  else console.log(`[${stage}] OK`)
}

const asked = process.argv.slice(2)
for (const stage of asked.length ? asked : Object.keys(STAGES)) await film(stage)
await releaseBrowser()
