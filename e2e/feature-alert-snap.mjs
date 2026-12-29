// #177 the double take: a creature that notices you stretches up with a "!",
// drops into a crouch and settles (display only).
//
// Stage: combat-stage with its buildings levelled, a player in the middle who
// cannot die, and creatures all round, so each is seen from another side.
//   asleep  the player fires one shot at the floor and everybody wakes: caught
//           standing, they freeze for a beat first.
//   beat    guards walk their rounds towards the player until they see him:
//           caught walking, they never break stride.
//
// Two passes over each:
//   1. `record()`: the live video.
//   2. A stepped pass on a hand-cranked clock, one sim tick per screenshot, with
//      every body's position beside it (steps.json), for the zoom sheets.
//
// Env: BASE_URL, E2E_OUT; ALERT_CAST (kinds, comma separated), ALERT_VIEW
// (width x height x pixel ratio x zoom of the stepped pass), ALERT_ONLY
// (video|steps).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { BASE, OUT, record } from './lib.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const base = JSON.parse(readFileSync(join(__dirname, '../src/game/__fixtures__/combat-stage.json'), 'utf8'))
const YOU = { x: 32.5, y: 32.5 }
const SHOT = 50
const ONLY = process.env.ALERT_ONLY
const CAST = (process.env.ALERT_CAST ?? 'mutant,warden,lurker,sporeling,brute,pod,gloamhound,drowner').split(',')
const [VW, VH, DPR, ZOOM] = (process.env.ALERT_VIEW ?? '1280x720x1x2').split('x').map(Number)

const stage = () => {
  const w = JSON.parse(JSON.stringify(base))
  w.level.rows = w.level.rows.map((r) => r.replace(/[#.]/g, ','))
  w.level.buildings = []
  w.hostile = true
  const p = w.entities.find((e) => e.playerCtl)
  p.pos = { ...YOU }
  p.prevPos = { ...YOU }
  p.facing = Math.PI / 2
  p.health = { hp: 1e6, max: 1e6, iframes: 0 }
  w.entities = [p]
  return w
}

/** One creature per compass point, starting in the east, clockwise. */
const ring = (kinds, radius) =>
  kinds.map((kind, i) => {
    const a = (i / kinds.length) * 2 * Math.PI
    return { kind, a, x: YOU.x + Math.cos(a) * radius, y: YOU.y + Math.sin(a) * radius * 0.8 }
  })
const asleep = (kinds) => ring(kinds, 4.5).map((c) => ({ ...c, patch: { facing: c.a, ai: { dormant: true, wakeOn: ['noise'] } } }))
/** These lie in wait, and have no rounds to walk. */
const AMBUSHERS = ['lurker', 'pod']
const beat = (kinds) =>
  ring(kinds.filter((k) => !AMBUSHERS.includes(k)), 9).map((c) => ({
    ...c,
    patch: { ai: { behavior: 'patrol', sightRange: 6, params: { waypoints: [{ x: YOU.x, y: YOU.y }, { x: c.x, y: c.y }] } } },
  }))

const params = { mode: 'solo', e2e: '1', debug: '1', world: '@inline', zoom: String(ZOOM) }
const ignoreConsole = /WebSocket|ERR_CONNECTION/
// Not on animation frames, which the stepped pass holds back.
const POLL = { timeout: 20000, polling: 50 }
const load = (cast) => async (page) => {
  await page.waitForFunction(() => typeof window.__loadWorld === 'function', undefined, POLL)
  await page.evaluate((j) => window.__loadWorld(j), stage())
  await page.waitForFunction(() => window.__verb !== undefined && window.__world !== undefined, undefined, POLL)
  await page.evaluate((cast) => {
    for (const c of cast) {
      const e = JSON.parse(window.__verb(`spawn npc ${c.kind} ${c.x} ${c.y}`))
      window.__verb(`set ${e.id} ${JSON.stringify(c.patch)}`)
    }
  }, cast)
}
const readState = () => ({
  tick: window.__world.tick,
  bodies: window.__world.entities.filter((e) => e.ai).map((e) => ({ id: e.id, kind: e.archetype, x: e.pos.x, y: e.pos.y, awake: !e.ai.dormant })),
})
const shoot = (page) => page.keyboard.press('Space')

const scenes = [
  { name: 'alert-snap-asleep', cast: asleep(CAST), shot: true, from: SHOT - 2, to: SHOT + 22 },
  { name: 'alert-snap-beat', cast: beat(CAST), shot: false, from: 30, to: 62 },
]

let ok = true
if (ONLY !== 'steps') {
  for (const s of scenes) {
    const stills = [{ tick: SHOT, label: 'before', act: s.shot ? shoot : undefined }, { tick: 180, label: 'after' }]
    const expect = (end) => [end.bodies.length > 0 && end.bodies.some((b) => !b.awake) && 'somebody slept through it'].filter(Boolean)
    ok = (await record({ name: s.name, params, ignoreConsole, beforeTicks: load(s.cast), stills, readState, expect })) && ok
  }
}

if (ONLY !== 'video') {
  const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined, headless: true })
  for (const s of scenes) {
    const dir = join(OUT, `${s.name}-steps`)
    mkdirSync(dir, { recursive: true })
    const page = await browser.newPage({ viewport: { width: VW, height: VH }, deviceScaleFactor: DPR })
    const errs = []
    page.on('pageerror', (e) => errs.push(String(e)))
    // The hand crank: once turned over, frames run only when __advance is called.
    await page.addInitScript(() => {
      const raf = window.requestAnimationFrame.bind(window)
      const now = performance.now.bind(performance)
      let queue = []
      let clock
      window.requestAnimationFrame = (cb) => (clock === undefined ? raf(cb) : queue.push(cb))
      performance.now = () => clock ?? now()
      window.__crank = () => (clock = now())
      window.__advance = (ms) => {
        clock += ms
        const due = queue
        queue = []
        for (const cb of due) cb(clock)
      }
    })
    await page.goto(`${BASE}/?${new URLSearchParams(params)}`, { waitUntil: 'networkidle' })
    await page.evaluate(() => window.__crank())
    await page.waitForTimeout(100)
    await load(s.cast)(page)
    const steps = []
    for (let t = 1; t <= s.to; t++) {
      if (s.shot && t === SHOT) await shoot(page)
      // To just past the tick, then half a tick on: the middle of its picture.
      await page.evaluate(() => {
        const t0 = window.__world.tick
        for (let i = 0; i < 60 && window.__world.tick === t0; i++) window.__advance(1)
        window.__advance(15)
      })
      if (t < s.from) continue // the camera is still finding the player
      const at = await page.evaluate(readState)
      steps.push(at)
      await page.screenshot({ path: join(dir, `t${String(at.tick).padStart(3, '0')}.png`) })
    }
    writeFileSync(join(dir, 'steps.json'), JSON.stringify({ you: YOU, zoom: ZOOM * DPR, width: VW * DPR, height: VH * DPR, steps }))
    await page.close()
    console.log(`[${s.name}] ${steps.length} stepped frames in ${dir}`)
    if (errs.length > 0) {
      console.error(`[${s.name}] FAIL: page errors: ${errs.join(' | ')}`)
      ok = false
    }
  }
  await browser.close()
}
process.exitCode = ok ? 0 : 1
