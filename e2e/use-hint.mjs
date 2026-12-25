// "Which of these does E touch?" One lap of a cluttered storeroom, asking.
//
// The player opens the door the tag offers, empties the dispenser and is told it
// is empty, is turned away from the vault, finds the generator that feeds it,
// cuts the power and walks in. Every press is on the thing the tag names, and
// the tag is quiet while they walk.
//
//   BASE_URL=http://127.0.0.1:4173 node e2e/use-hint.mjs
//
// Requires a served build (pnpm run build) and ffmpeg on PATH.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { record, releaseBrowser } from './lib.mjs'

const fixture = join(dirname(fileURLToPath(import.meta.url)), '../src/game/__fixtures__/blackout-run.json')

const ROWS = [
  '##########################',
  '##########%%%%%%%%%%%%%%%#',
  '##########%%%%%%%%%%%%%%%#',
  '##########%%%%%%%%%%%%%%%#',
  '#........###############+#',
  '#........#...............#',
  '#........+...............#',
  '#........#...............#',
  '#........#...............#',
  '#........#...............#',
  '##########################',
]
/** What the storeroom keeps against its walls: things to look at, not to use. */
const CLUTTER = {
  desk: [[10, 5], [15, 5]],
  crate: [[11, 9], [12, 5], [16, 9], [1, 5]],
  shelf: [[14, 9], [18, 5], [20, 5], [4, 9]],
  locker: [[20, 9], [21, 9]],
  bench: [[23, 9], [2, 9]],
  plant: [[10, 9], [7, 5]],
  barrel: [[17, 5], [6, 9]],
}

const scene = () => {
  const w = JSON.parse(readFileSync(fixture, 'utf8'))
  const [player, machine, hatch] = ['player', 'generator', 'door'].map((a) => w.entities.find((e) => e.archetype === a))
  let id = 1
  const put = (like, tx, ty, over = {}) => {
    const at = { x: tx + 0.5, y: ty + 0.5 }
    return { ...structuredClone(like), id: id++, pos: { ...at }, prevPos: { ...at }, ...over }
  }
  const prop = ({ interact: _use, wing: _wing, ...e }) => e
  w.entities = [
    put(player, 3, 6),
    put(hatch, 9, 6, { door: { open: false, locked: false, lockLevel: 0 } }),
    put({ ...prop(machine), interact: machine.interact }, 13, 9, { archetype: 'vending', health: { hp: 40, max: 40, iframes: 0 } }),
    put(hatch, 24, 4),
    put(machine, 18, 9),
    ...Object.entries(CLUTTER).flatMap(([archetype, spots]) => spots.map(([x, y]) => put(prop(machine), x, y, { archetype }))),
  ]
  delete w.modifier
  return { ...w, nextId: id, events: [], level: { rows: ROWS, spawn: { x: 3.5, y: 6.5 }, exit: { x: 23, y: 2 } } }
}

/** Hold `key` until the player's `axis` reaches `to`, or a wall stops them. The
 * page lets go by itself: a slow machine draws a few frames a second, and a tile
 * goes by while a message crosses to it. The route turns only against walls. */
const go = (page, key, axis, to = Infinity) =>
  page.evaluate(
    ([code, along, goal]) =>
      new Promise((arrived) => {
        const me = window.__world.entities.find((e) => e.playerCtl)
        const send = (type) => window.dispatchEvent(new KeyboardEvent(type, { code }))
        const forward = code === 'KeyD' || code === 'KeyS'
        let [last, still] = [NaN, 0]
        const step = () => {
          const at = me.pos[along]
          still = at === last ? still + 1 : 0
          last = at
          if (still < 6 && (forward ? at < goal : at > goal)) return requestAnimationFrame(step)
          send('keyup')
          arrived()
        }
        send('keydown')
        requestAnimationFrame(step)
      }),
    [key, axis, to === Infinity && (key === 'KeyA' || key === 'KeyW') ? -99 : Math.min(to, 99)],
  )
const look = (page, ticks) => page.evaluate(() => window.__world.tick).then((t) => page.waitForFunction(`window.__world.tick >= ${t + ticks}`, null, { polling: 16 }))
const use = async (page) => {
  await page.keyboard.press('KeyE')
  await look(page, 12)
}
/** Walk there, and stand long enough to read the tag. */
const walk = (...legs) => async (page) => {
  for (const leg of legs) await (typeof leg === 'function' ? leg(page) : go(page, ...leg))
  await look(page, 36)
}

await record({
  name: 'use-hint',
  params: { mode: 'solo', e2e: '1', seed: '7', zoom: '1.5', world: '@inline' },
  beforeTicks: async (page) => {
    await page.waitForFunction(() => !!window.__loadWorld)
    await page.evaluate((w) => window.__loadWorld(w), scene())
  },
  stills: [
    { tick: 20, label: 'open', act: walk(['KeyD', 'x']) },
    { tick: 20, label: 'take', act: walk(use, ['KeyD', 'x', 13.2], ['KeyS', 'y']) },
    { tick: 20, label: 'empty', act: walk(use) },
    { tick: 20, label: 'needs-power-cut', act: walk(['KeyW', 'y', 7], ['KeyD', 'x'], ['KeyW', 'y']) },
    { tick: 20, label: 'cut-power', act: walk(use, ['KeyS', 'y', 7], ['KeyA', 'x', 18.8], ['KeyS', 'y']) },
    { tick: 20, label: 'open-at-last', act: walk(use, ['KeyW', 'y', 7], ['KeyD', 'x'], ['KeyW', 'y']) },
    { tick: 20, label: 'inside', act: walk(use, ['KeyW', 'y', 2.6]) },
  ],
  readState: () => {
    const { entities } = window.__world
    const p = entities.find((e) => e.playerCtl)
    return { y: p.pos.y, cash: p.playerCtl.cash, open: entities.filter((e) => e.door?.open).length }
  },
  expect: (s) => (s.y < 4 && s.cash === 10 && s.open === 2 ? [] : [`expected both doors open, 10 scrip and the player in the vault, got ${JSON.stringify(s)}`]),
})

await releaseBrowser()
