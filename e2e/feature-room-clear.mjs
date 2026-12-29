// #175 room clear: with nothing hostile in view for two seconds the gun twirls
// to the hip, and the body turns through the facings in between instead of
// flipping. Company, a shot, a hit or an aim puts it back in the hand (display
// only, src/render/roomClear.ts).
//
// Stage: combat-stage's walled block, the player in its west room at (49, 8.5),
// the inner door shut, a mutant in the east room behind it. The night:
//   0      gun out, nothing about
//   ~61    it goes to the hip
//   90     about-faces, a quarter, an eighth, and a run with a turn in it
//   230    the door opens on the mutant: gun out, then five shots
//   then   two quiet seconds, and away again
//
// Two passes over the same deterministic run:
//   1. `record()`: the live video (the clip).
//   2. A stepped pass: one tick per screenshot, for the zoom sheet, joined into
//      room-clear-ticks.mp4. A turn lasts six ticks and a slow machine drops
//      that many between two frames of the live clip.
//
// Env: BASE_URL (served dist or dev server), E2E_OUT, ROOM_STEP_OUT, and
// ROOM_FLAG_OFF=1 for the same night with the feature off (the "before").
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { BASE, OUT, record } from './lib.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const base = JSON.parse(readFileSync(join(__dirname, '../src/game/__fixtures__/combat-stage.json'), 'utf8'))
const STEP_OUT = process.env.ROOM_STEP_OUT ?? join(OUT, 'room-clear-steps')
const TOTAL = 460
const DOOR = 230
/** The ticks the stepped pass films. */
const FILM = [40, 420]

const body = (from, id, x, y, over = {}) => ({ ...JSON.parse(JSON.stringify(from)), id, pos: { x, y }, prevPos: { x, y }, ...over })
export const stage = () => {
  const w = JSON.parse(JSON.stringify(base))
  const p = body(w.entities.find((e) => e.playerCtl), 68, 49, 8.5)
  const m = body(w.entities.find((e) => e.archetype === 'mutant'), 69, 55.5, 9.5, { facing: Math.PI })
  m.ai.dormant = true // until the door opens on it
  const door = {
    id: 70, kind: 'door', archetype: 'door', pos: { x: 53.5, y: 9.5 }, prevPos: { x: 53.5, y: 9.5 }, vel: { x: 0, y: 0 },
    intent: { x: 0, y: 0 }, speed: 0, radius: 0.5, facing: 0, door: { open: false, locked: false, lockLevel: 0 },
  }
  w.entities = [p, m, door]
  w.nextId = 71
  return w
}

const params = { mode: 'solo', e2e: '1', world: '@inline', draft: 'off', zoom: '3' }

/** Runs in the page: the night's inputs and the one stagehand, by world tick. */
const direct = ([total, door]) => {
  const move = (x, y) => ({ moveX: x, moveY: y, aimX: x, aimY: y })
  // [from, to): taps turn him on the spot, holds walk him.
  const plan = [
    [90, 91, move(-1, 0)], // e to w
    [104, 105, move(1, 0)], // and back
    [118, 119, move(0, 1)], // a quarter
    [130, 131, move(1, 1)], // an eighth
    [142, 143, move(-1, -1)], // about, corner to corner
    [156, 172, move(1, 0)], // a run
    [172, 190, move(-1, 0)], // that thinks better of it
    [190, 200, move(1, 0)],
  ]
  const s = window.__sporefall
  const cmd = (t) => {
    const idle = { seq: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0, attack: false, interact: false, special: false, hotbar: -1, throwItem: false, roll: false }
    const m = window.__world.byId.get(69)
    if (t >= door + 14 && m && !m.dead) {
      const p = window.__world.byId.get(68)
      return { ...idle, attack: true, aimX: m.pos.x - p.pos.x, aimY: m.pos.y - p.pos.y }
    }
    const beat = plan.find(([a, b]) => t >= a && t < b)
    return { ...idle, ...beat?.[2] }
  }
  s.localInput = { sample: () => cmd(window.__world.tick) }
  const orig = s.tick.bind(s)
  s.tick = () => {
    if (window.__go !== undefined && window.__go-- <= 0) return
    const w = window.__world
    if (w.tick === door) {
      w.byId.get(70).door.open = true
      w.byId.get(69).ai.dormant = false
    }
    orig()
  }
  window.__scriptTicks = total
}

const load = async (page) => {
  await page.waitForFunction(() => typeof window.__loadWorld === 'function', null, { timeout: 120000 })
  await page.evaluate((j) => window.__loadWorld(j), stage())
  await page.waitForFunction(() => window.__sporefall !== undefined, null, { timeout: 120000 })
  await page.evaluate(direct, [TOTAL, DOOR])
}
const readState = () => {
  const w = window.__world
  const p = w.byId.get(68)
  return { tick: w.tick, x: +p.pos.x.toFixed(2), y: +p.pos.y.toFixed(2), hp: p.health.hp, mutant: w.byId.get(69)?.health.hp ?? 0 }
}

const ok = await record({
  name: 'room-clear',
  params,
  beforeTicks: load,
  stills: [
    { tick: 30, label: 'gun-out' },
    { tick: 85, label: 'at-the-hip' },
    { tick: DOOR + 8, label: 'company' },
    { tick: TOTAL - 10, label: 'quiet-again' },
  ],
  readState,
  expect: (s) => [s.mutant > 0 && `the mutant lived, on ${s.mutant} hp`, s.hp <= 0 && 'the player died'].filter(Boolean),
})

mkdirSync(STEP_OUT, { recursive: true })
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined, headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 720 } })
const errs = []
page.on('pageerror', (e) => errs.push(String(e)))
await page.addInitScript((off) => {
  window.__go = 0
  if (off) localStorage.setItem('sporefall.settings', JSON.stringify({ flags: { skidStop: false } }))
}, process.env.ROOM_FLAG_OFF === '1')
await page.goto(`${BASE}/?${new URLSearchParams({ ...params, zoom: '4' })}`)
await load(page)
const forward = (to) =>
  page.evaluate(
    (t) =>
      new Promise((done) => {
        window.__go = t - window.__world.tick
        const look = () => requestAnimationFrame(window.__world.tick >= t ? () => done() : look)
        look()
      }),
    to,
  )
const feet = {} // where he stands in each frame, for cropping
for (let t = FILM[0]; t <= FILM[1]; t++) {
  await forward(t)
  feet[t] = await page.evaluate(() => {
    const p = window.__world.byId.get(68)
    const at = window.__renderedProject(p.pos.x, p.pos.y + 0.5)
    return [Math.round(at.x), Math.round(at.y)]
  })
  await page.screenshot({ path: join(STEP_OUT, `t${String(t).padStart(4, '0')}.png`) })
}
writeFileSync(join(STEP_OUT, 'feet.json'), JSON.stringify(feet))
await browser.close()
console.log(`[room-clear] stepped frames in ${STEP_OUT}`)
const film = join(OUT, 'room-clear-ticks.mp4')
const mux = spawnSync('ffmpeg', ['-y', '-v', 'error', '-framerate', '30', '-start_number', String(FILM[0]), '-i', join(STEP_OUT, 't%04d.png'), '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', film])
console.log(mux.status === 0 ? `[room-clear] ${film}` : '[room-clear] no ffmpeg: stepped frames only')
for (const e of errs) console.error(`[room-clear] FAIL: ${e}`)
if (errs.length || !ok) process.exitCode = 1
