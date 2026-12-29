// #174 a hovering drone shot down: it spirals, smokes, crashes on its head,
// lies as a wreck and fades (display only). #179 says which way it was hit.
//
// Stage: the open lot of combat-stage, the player at (34, 9). Sleeping drones
// (`warden`, a spore-drone in swampspace) are killed one beat at a time:
//   east      a heavy round east (45 of 60): the long drift
//   plink     the last 14 hp, shot north: a light blow still brings it down
//   wall      a heavy round into a drone a tile short of the block's wall (x 46)
//   burn      fire finishes it: nobody shoved it, it winds down on the spot
//   grenade   three at once, each away from the blast, with a mutant among
//             them that is thrown the old way
//
// 1. `record()`: the live clip. 2. A stepped pass, one tick at a time, shooting
// every tick of each fall and every sixth of the wreck, for
// scripts/test/drone-crash-strip.py (4x nearest sheets).
//
// Env: BASE_URL (served dist), E2E_OUT, CRASH_STEP_OUT (stepped frames dir),
// CRASH_STEPS_ONLY (skip the clip), CRASH_ONLY and CRASH_TOTAL (fewer frames).
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { BASE, OUT, record } from './lib.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const base = JSON.parse(readFileSync(join(__dirname, '../src/game/__fixtures__/combat-stage.json'), 'utf8'))
const STEP_OUT = process.env.CRASH_STEP_OUT ?? join(OUT, 'drone-crash-steps')

const PLAYER = { x: 34, y: 9 }
const VICTIMS = [
  { x: 37, y: 9, hp: 45 },
  { x: 33, y: 5, hp: 14, facing: Math.PI },
  { x: 44.9, y: 6.5, hp: 45, facing: Math.PI },
  { x: 30, y: 9, hp: 2 },
  { x: 38, y: 13, hp: 24 },
  { x: 38.9, y: 13.3, hp: 24, facing: Math.PI },
  { x: 38.3, y: 13.9, hp: 24 },
  { x: 37.4, y: 13.8, hp: 24, max: 40, arch: 'mutant' },
]
const round = (x, y, vx, vy, damage) => ({ x, y, vx, vy, projectile: { damage, ttl: 60 } })
/** [tick, label, projectiles, burning victim id?] */
const SHOTS = [
  [20, 'east', [round(35, 9, 14, 0, 45)]],
  [75, 'plink', [round(33, 7.6, 0, -14, 14)]],
  [130, 'wall', [round(43, 6.5, 14, 0, 45)]],
  [185, 'burn', [], 203],
  [240, 'grenade', [{ x: 36, y: 11, vx: (2.4 / 15) * 30, vy: (2.4 / 15) * 30, projectile: { damage: 0, ttl: 15, onLand: { kind: 'explode', radius: 1.8, damage: 40 }, arc: true } }]],
]
const TOTAL = Number(process.env.CRASH_TOTAL ?? 400)
/** CRASH_ONLY=<label>: shoot that beat's frames alone. */
const only = SHOTS.find(([, label]) => label === process.env.CRASH_ONLY)
const onSheet = (t) => (!only || (t >= only[0] && t <= only[0] + 135)) && SHOTS.some(([t0]) => t >= t0 && (t <= t0 + 60 || (t - t0) % 6 === 0))

const stage = () => {
  const w = JSON.parse(JSON.stringify(base))
  const p = w.entities.find((e) => e.playerCtl)
  const proto = w.entities.find((e) => e.archetype === 'mutant')
  Object.assign(p, { pos: { ...PLAYER }, prevPos: { ...PLAYER }, facing: 0 })
  const cast = VICTIMS.map((v, i) => {
    const m = JSON.parse(JSON.stringify(proto))
    Object.assign(m, { id: 200 + i, archetype: v.arch ?? 'warden', pos: { x: v.x, y: v.y }, prevPos: { x: v.x, y: v.y }, facing: v.facing ?? 0 })
    m.health.hp = v.hp
    m.health.max = v.max ?? 60
    m.status.sleep = 100000 // asleep: they hang where they are put
    m.ai.home = { x: v.x, y: v.y }
    return m
  })
  w.nextId = Math.max(w.nextId, 300)
  w.entities = [p, ...cast]
  return w
}

/** In-page: this beat's rounds, and its fire. */
const shoot = ([, , rounds, burn]) => {
  const w = window.__world
  const ownerId = w.entities.find((x) => x.playerCtl).id
  for (const r of rounds) {
    const id = w.nextId++
    const at = () => ({ x: r.x, y: r.y })
    const e = {
      id, kind: 'projectile', archetype: r.projectile.onLand ? 'grenade' : 'projectile',
      pos: at(), prevPos: at(), vel: { x: r.vx, y: r.vy }, intent: { x: 0, y: 0 }, speed: 0, radius: 0.15,
      facing: Math.atan2(r.vy, r.vx), projectile: { ownerId, ...r.projectile },
    }
    w.entities.push(e)
    w.byId.set(id, e)
  }
  const lit = burn && w.byId.get(burn)
  if (lit) lit.fx = { burning: { until: w.tick + 300 } }
}

const params = { mode: 'solo', e2e: '1', world: '@inline', zoom: process.env.CRASH_ZOOM ?? '1' }
const load = async (page) => {
  await page.waitForFunction(() => typeof window.__loadWorld === 'function', { timeout: 20000 })
  await page.evaluate((j) => window.__loadWorld(j), stage())
}
const readState = () => ({ tick: window.__world.tick, left: window.__world.entities.filter((e) => e.ai && !e.dead).length })

const ok = process.env.CRASH_STEPS_ONLY ? true : await record({
  name: 'drone-crash',
  params,
  beforeTicks: load,
  stills: [...SHOTS.map((s, i) => ({ tick: s[0] - 1, label: `shot-${i}-${s[1]}`, act: (page) => page.evaluate(shoot, s) })), { tick: TOTAL, label: 'end' }],
  readState,
  expect: (s) => [s.left !== 0 && `${s.left} still standing: a round missed`].filter(Boolean),
})

mkdirSync(STEP_OUT, { recursive: true })
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined, headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
const errs = []
page.on('pageerror', (e) => errs.push(String(e)))
await page.goto(`${BASE}/?${new URLSearchParams(params)}`, { waitUntil: 'networkidle' })
await load(page)
await page.waitForFunction(() => window.__sporefall !== undefined, { timeout: 20000 })
// The sim only advances when the driver lets it, one tick at a time.
await page.evaluate(() => {
  const s = window.__sporefall
  const orig = s.tick.bind(s)
  window.__go = 0
  s.tick = () => {
    if (window.__go <= 0) return
    window.__go--
    orig()
  }
})
const frame = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
for (let t = await page.evaluate(() => window.__world.tick); t < TOTAL; ) {
  for (const s of SHOTS) if (s[0] - 1 === t) await page.evaluate(shoot, s)
  await page.evaluate(() => (window.__go = 1))
  await page.waitForFunction((t0) => window.__world.tick > t0, t, { timeout: 10000 })
  t = await page.evaluate(() => window.__world.tick)
  if (!onSheet(t)) continue
  await frame()
  await page.screenshot({ path: join(STEP_OUT, `t${String(t).padStart(4, '0')}.png`) })
}
const final = await page.evaluate(readState)
await browser.close()
console.log(`[drone-crash] stepped frames in ${STEP_OUT}; final ${JSON.stringify(final)}`)
if (TOTAL >= 400 && final.left !== 0) errs.push(`stepped pass: ${final.left} still standing`)
if (!ok) errs.push('the live clip failed its checks')
for (const e of errs) console.error(`[drone-crash] FAIL: ${e}`)
if (errs.length) process.exitCode = 1
