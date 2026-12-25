// Hot Loads x5 against a body that used to stand between two looks, and a second
// one behind a bulkhead one tile thick. Stationary, so every round of the clip
// flies the same line: cold logic says the near one drops and the far one never
// hears about it. Before rounds flew in hops it was the other way round.
//
//   node e2e/feature-hot-loads.mjs        (server must be up, BASE_URL)
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { record } from './lib.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const base = JSON.parse(readFileSync(join(__dirname, '../src/game/__fixtures__/combat-stage.json'), 'utf8'))

const LANE_Y = 6.5
const NEAR_X = 7.1
const FAR_X = 11.5
const BULKHEAD = 10

/** The lane as text: a room, a bulkhead, a room. `comboFire` walks the player
 * 0.9 tiles east before firing, so the rounds leave from x = 4.5. */
const stage = () => {
  const w = JSON.parse(JSON.stringify(base))
  w.level = {
    rows: Array.from({ length: 13 }, (_, y) =>
      Array.from({ length: 22 }, (_, x) => (y === 0 || y === 12 || x === 0 || x === 21 || x === BULKHEAD ? '#' : '.')).join('')),
    spawn: { x: 3.6, y: LANE_Y },
    exit: { x: 19, y: 2 },
  }
  const [player, near, far] = w.entities
  const at = (e, x) => {
    e.pos = { x, y: LANE_Y }
    e.prevPos = { x, y: LANE_Y }
  }
  at(player, 3.6)
  player.loadout.inventory = [{ itemId: 'rivetDriver', qty: 1, mods: [{ id: 'velocity', stacks: 5 }] }]
  for (const [e, x] of [[near, NEAR_X], [far, FAR_X]]) {
    at(e, x)
    e.ai.home = { x, y: LANE_Y }
    e.facing = Math.PI
    e.health = { hp: 56, max: 56, iframes: 0 }
  }
  w.entities = [player, near, far]
  return w
}

const readState = () => {
  const mutants = window.__world.entities.filter((e) => e.archetype === 'mutant' && !e.dead)
  return { near: mutants.find((e) => e.pos.x < 10)?.health.hp ?? 0, far: mutants.find((e) => e.pos.x > 10)?.health.hp ?? 0 }
}

await record({
  name: process.env.E2E_NAME ?? 'hot-loads',
  params: { mode: 'solo', e2e: '1', world: '@inline', script: 'comboFire', zoom: 2 },
  stills: [{ tick: 60, label: 'firing' }, { tick: 180, label: 'aftermath' }],
  beforeTicks: async (page) => {
    await page.waitForFunction(() => typeof window.__loadWorld === 'function', { timeout: 20000 })
    await page.evaluate((j) => window.__loadWorld(j), stage())
    await page.waitForFunction(() => typeof window.__annotate === 'function', { timeout: 20000 })
    const text = process.env.E2E_LABEL ?? 'Hot Loads x5'
    await page.evaluate((t) => window.__annotate(JSON.stringify({ kind: 'text', text: t, x: 640, y: 672 })), text)
  },
  readState,
  expect: (s) => [
    s.near !== 0 && `the near one is still up on ${s.near} hp`,
    s.far !== 56 && `the far one was shot through the bulkhead (${s.far} hp left)`,
  ].filter(Boolean),
})
