// Issue #11 headline video: lifesteal lights the hp bar, and lights it more for a
// bigger heal. One player, one Vampiric x2 / Piercing x2 rivet driver, one round
// down each of four lanes:
//   1. a brute in armour (0.35 physical)  -> +1
//   2. a bare crewman                     -> +3
//   3. a crewman frozen solid             -> +17, the frost crack
//   4. three crewmen in a line            -> +9 between them, one swell
// The bar is sampled every frame, so the run also asserts what an eye would see:
// four flashes, in that order of brightness, never two starts inside half a second.
//
//   pnpm run build && pnpm exec vite preview --port 4899 --strictPort &
//   BASE_URL=http://localhost:4899 node e2e/feature-lifesteal-flash.mjs
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { record } from './lib.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const base = JSON.parse(readFileSync(join(__dirname, '../src/game/__fixtures__/pillared-hall.json'), 'utf8'))

const LANES = [3.5, 6.5, 9.5, 12.5]
const W = 20
const H = 16

/** A crewman with no will of his own: he stands there and is shot. */
const dummy = (id, archetype, x, y, hp, extra = {}) => ({
  id, kind: 'npc', archetype,
  pos: { x, y }, prevPos: { x, y }, vel: { x: 0, y: 0 }, intent: { x: 0, y: 0 },
  speed: 0, radius: 0.35, facing: Math.PI,
  health: { hp, max: hp, iframes: 0 },
  status: { stun: 0, sleep: 0, hitFlashUntil: 0, cloakUntil: 0 },
  ...extra,
})

export const bloodTithe = () => {
  const w = JSON.parse(JSON.stringify(base))
  const rows = Array.from({ length: H }, (_, y) =>
    Array.from({ length: W }, (_, x) => (x === 0 || y === 0 || x === W - 1 || y === H - 1 ? '#' : '+')).join(''))
  w.level = { rows, spawn: { x: 3.5, y: LANES[0] }, exit: { x: W - 2, y: H - 2 } }
  const p = w.entities.find((e) => e.playerCtl)
  p.pos = { x: 3.5, y: LANES[0] }
  p.prevPos = { ...p.pos }
  p.health = { hp: 50, max: 120, iframes: 0 }
  p.loadout.inventory[0].mods = [{ id: 'lifesteal', stacks: 2 }, { id: 'pierce', stacks: 2 }]
  w.entities = [
    p,
    dummy(2, 'brute', 8.5, LANES[0], 95, { resist: { physical: 0.35 } }),
    dummy(3, 'mutant', 8.5, LANES[1], 40),
    dummy(4, 'mutant', 8.5, LANES[2], 40, { fx: { frozen: { until: 9999 } } }),
    dummy(5, 'mutant', 7.5, LANES[3], 40),
    dummy(6, 'mutant', 9.5, LANES[3], 40),
    dummy(7, 'mutant', 11.5, LANES[3], 40),
  ]
  w.nextId = 8
  return w
}

/** In-page, before tick 0: log the bar as drawn, once per sim tick. */
const watchBar = () => {
  const seen = (window.__bar = [])
  const sample = () => {
    const w = window.__world
    const box = document.querySelector('#hp')?.parentElement
    if (w && box && seen.at(-1)?.tick !== w.tick) {
      const alpha = /rgba\([^)]*,\s*([\d.]+)\)/.exec(box.style.boxShadow)?.[1]
      seen.push({ tick: w.tick, light: alpha ? Number(alpha) : 0 })
    }
    requestAnimationFrame(sample)
  }
  sample()
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await record({
    name: 'feature-lifesteal-flash',
    params: { mode: 'solo', e2e: '1', world: '@inline', script: 'lifestealFlash', draft: 'off' },
    beforeTicks: async (page) => {
      await page.waitForFunction(() => typeof window.__loadWorld === 'function', { timeout: 20000 })
      await page.evaluate(watchBar)
      await page.evaluate((j) => window.__loadWorld(j), bloodTithe())
    },
    stills: [
      { tick: 36, label: '01-armour' },
      { tick: 110, label: '02-plain' },
      { tick: 184, label: '03-frost-crack' },
      { tick: 262, label: '04-pierce-swell' },
    ],
    readState: () => {
      const flashes = []
      let falling = true
      let prev = 0
      for (const { tick, light } of window.__bar) {
        if (light > prev && falling) {
          flashes.push({ tick, light })
          falling = false
        } else if (light < prev) falling = true
        prev = light
        if (flashes.length) flashes.at(-1).light = Math.max(flashes.at(-1).light, light)
      }
      const p = window.__world.entities.find((e) => e.playerCtl)
      return { tick: window.__world.tick, hp: p.health.hp, flashes, lastLight: prev }
    },
    expect: (s) => {
      const [armour, plain, crack, swell] = s.flashes.map((f) => f.light)
      const gaps = s.flashes.slice(1).map((f, i) => f.tick - s.flashes[i].tick)
      return [
        s.flashes.length !== 4 && `expected 4 flashes, saw ${s.flashes.length}`,
        !(armour < plain && plain < swell && swell < crack) && `brightness out of order: ${[armour, plain, swell, crack]}`,
        gaps.some((g) => g < 15) && `two flashes started ${Math.min(...gaps)} ticks apart`,
        s.lastLight !== 0 && 'the bar never went dark again',
        s.hp !== 80 && `expected 50 + 1 + 3 + 16 + 10 = 80 hp, got ${s.hp}`,
      ].filter(Boolean)
    },
  })
}
