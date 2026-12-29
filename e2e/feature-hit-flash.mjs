// THE HIT FLASH: whoever is struck flashes as itself (exact world state, real
// pixi build).
//
// Okoro stands on the open lot and holds the trigger; a mutant, the boss, a
// brute, two hounds and a drone come at him from the east. Bodies are hit while
// walking and mid-swing, he is hit back, and some die still lit.
//
// Two passes over the same deterministic run:
//   1. `record()`: the live clip.
//   2. A stepped pass: one screenshot per sim tick, because a flash lasts three
//      ticks and a live still would miss most of them.
//
// Env: BASE_URL (a served build), E2E_OUT, FLASH_STEP_OUT (stepped frames dir).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { acquireBrowser, BASE, OUT, record, releaseBrowser } from './lib.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const base = JSON.parse(readFileSync(join(__dirname, '../src/game/__fixtures__/combat-stage.json'), 'utf8'))
const STEP_OUT = process.env.FLASH_STEP_OUT ?? join(OUT, 'hit-flash-steps')
const TOTAL = 192 // the comboFire script

const CAST = [
  ['mutant', 35, 9],
  ['warden', 36.5, 8.9],
  // The brute before the boss: behind it, no round ever reached the brute.
  ['brute', 38, 9],
  ['gloamhound', 37.5, 6.5],
  ['boss', 40, 9.4],
  ['gloamhound', 39, 11.5],
]
const params = { mode: 'solo', e2e: '1', world: '@inline', script: 'comboFire', draft: 'off', zoom: '2' }

const stage = () => {
  const w = JSON.parse(JSON.stringify(base))
  const p = w.entities.find((e) => e.playerCtl)
  p.pos = { x: 31, y: 9 }
  p.prevPos = { ...p.pos }
  p.health = { hp: 900, max: 900, iframes: 0 }
  w.entities = [p]
  return w
}

/** Load the stage, and spawn the cast on the first tick through the real
 * spawner, so both passes start from the same world. */
const load = (page, stepped) => async () => {
  await page.waitForFunction(() => typeof window.__loadWorld === 'function', { timeout: 20000 })
  await page.evaluate(
    ([world, cast, stepped]) => {
      window.__go = 0
      window.__hits = []
      let session
      Object.defineProperty(window, '__sporefall', {
        configurable: true,
        get: () => session,
        set: (s) => {
          session = s
          const tick = s.tick.bind(s)
          let spawned = false
          s.tick = () => {
            if (stepped && window.__go <= 0) return
            window.__go--
            if (!spawned) for (const [who, x, y] of cast) window.__verb(`spawn npc ${who} ${x} ${y}`)
            spawned = true
            tick()
            const w = window.__world
            for (const e of w.entities) if (e.status?.hitFlashUntil === w.tick + 2) window.__hits.push([w.tick, e.archetype, e.id])
          }
        },
      })
      window.__loadWorld(world)
    },
    [stage(), CAST, stepped],
  )
}

const readState = () => ({
  tick: window.__world.tick,
  struck: window.__hits.reduce((n, [, who]) => ({ ...n, [who]: (n[who] ?? 0) + 1 }), {}),
  dead: window.__world.entities.filter((e) => e.dead).length,
})
const expect = ({ struck }) =>
  ['player', ...new Set(CAST.map(([who]) => who))].filter((who) => !struck[who]).map((who) => `nobody hit the ${who}`)

await record({
  name: 'hit-flash',
  params,
  beforeTicks: (page) => load(page, false)(),
  stills: [{ tick: TOTAL, label: 'end' }],
  readState,
  expect,
})

mkdirSync(STEP_OUT, { recursive: true })
const { browser, shared } = await acquireBrowser()
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
const errs = []
page.on('pageerror', (e) => errs.push(String(e)))
await page.goto(`${BASE}/?${new URLSearchParams(params)}`, { waitUntil: 'networkidle' })
await load(page, true)()
await page.waitForFunction(() => window.__world !== undefined, { timeout: 20000 })
for (let t = await page.evaluate(() => window.__world.tick); t < TOTAL; ) {
  await page.evaluate(() => (window.__go = 1))
  await page.waitForFunction((was) => window.__world.tick > was, t, { timeout: 10000 })
  t = await page.evaluate(() => window.__world.tick)
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  await page.screenshot({ path: join(STEP_OUT, `t${String(t).padStart(4, '0')}.png`) })
}
const state = await page.evaluate(readState)
writeFileSync(join(STEP_OUT, 'hits.json'), JSON.stringify(await page.evaluate(() => window.__hits)))
await page.close()
if (!shared) await browser.close()
await releaseBrowser()
console.log(`[hit-flash] stepped frames in ${STEP_OUT}: ${JSON.stringify(state)}`)
for (const f of [...expect(state), ...errs]) {
  console.error(`[hit-flash] FAIL: ${f}`)
  process.exitCode = 1
}
