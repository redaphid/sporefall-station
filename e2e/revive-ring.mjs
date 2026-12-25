// Two friends down in one small room, and one pair of hands.
//
// The player runs to the nearer one, is called away half way through (the ring
// breaks), comes back and finishes. The moment that friend stands, the other
// stops being an emergency and gets up alone. Then the same room again, where
// nobody comes.
//
//   BASE_URL=http://127.0.0.1:4173 node e2e/revive-ring.mjs
//
// Requires a served build (pnpm run build) and ffmpeg on PATH.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { record } from './lib.mjs'

const fixture = join(dirname(fileURLToPath(import.meta.url)), '../src/game/__fixtures__/crew-scene.json')

/** The crew-scene room with the hostiles sent home and the furniture cleared. Each of `crew` is
 * [x, y, ticks left to bleed], or [x, y] for somebody on their feet. */
const scene = (crew) => {
  const w = JSON.parse(readFileSync(fixture, 'utf8'))
  const players = w.entities.filter((e) => e.playerCtl)
  const inTheWay = (e) => e.kind === 'interactable' && Math.hypot(e.pos.x - 37.5, e.pos.y - 30) < 3
  w.entities = w.entities.filter((e) => e.kind !== 'npc' && !inTheWay(e) && !players.slice(crew.length).includes(e))
  w.mode = 'casual'
  crew.forEach(([x, y, bleedTicks], i) => {
    const e = players[i]
    e.pos = { x, y }
    e.prevPos = { x, y }
    if (bleedTicks === undefined) return
    e.playerCtl.downed = { bleedTicks, reviveProgress: 0 }
    e.health.hp = 0
  })
  return w
}

const params = { mode: 'solo', e2e: '1', seed: '7', world: '@inline' }
const load = (world) => async (page) => {
  await page.waitForFunction(() => !!window.__loadWorld)
  await page.evaluate((w) => window.__loadWorld(w), world)
}
/** Hold these keys until this near to (or this far from) the friend by the door.
 * The room's corner stops the player, so a slow machine cannot overshoot. */
const walk = (keys, near, reach) => async (page) => {
  for (const k of keys) await page.keyboard.down(k)
  await page.waitForFunction(([closer, r]) => {
    const [me, friend] = [0, 1].map((slot) => window.__world.entities.find((e) => e.playerCtl?.playerId === slot))
    const d = Math.hypot(me.pos.x - friend.pos.x, me.pos.y - friend.pos.y)
    return closer ? d < r : d > r
  }, [near, reach], { polling: 16 })
  for (const k of keys) await page.keyboard.up(k)
}
const toThem = walk(['KeyD', 'KeyS'], true, 0.95)
const awayAgain = walk(['KeyW'], false, 1.6)
/** Until the friend by the door has had this much help, or none again. */
const helpIs = (test) => (page) =>
  page.waitForFunction((src) => {
    const friend = window.__world.entities.find((e) => e.playerCtl?.playerId === 1)
    if (!friend.playerCtl.downed) throw new Error('they were up before the player could leave')
    return new Function('p', `return ${src}`)(friend.playerCtl.downed.reviveProgress)
  }, test, { polling: 16 })
/** Half a rescue: there, nearly done, and gone again. */
const letThemDown = async (page) => {
  for (const step of [toThem, helpIs('p > 45'), awayAgain, helpIs('p === 0')]) await step(page)
}
const START = [37.5, 28.8]
const BY_THE_DOOR = [38.9, 31.5]
const ACROSS_THE_ROOM = [35.4, 30.3]
const readState = () => window.__world.entities.filter((e) => e.playerCtl).map((e) => ({ slot: e.playerCtl.playerId, down: !!e.playerCtl.downed }))

await record({
  name: 'revive-ring',
  params,
  beforeTicks: load(scene([START, [...BY_THE_DOOR, 700], [...ACROSS_THE_ROOM, 420]])),
  stills: [
    { tick: 30, label: 'both-dying' },
    { tick: 45, label: 'called-away', act: letThemDown },
    { tick: 130, label: 'back-again', act: toThem },
    { tick: 330, label: 'one-up-one-waking' },
    { tick: 520, label: 'everyone-up' },
  ],
  readState,
  expect: (crew) => (crew.length === 3 && crew.every((p) => !p.down) ? [] : [`expected three on their feet, got ${JSON.stringify(crew)}`]),
})

await record({
  name: 'revive-ring-nobody-came',
  params,
  beforeTicks: load(scene([START, [...BY_THE_DOOR, 170], [...ACROSS_THE_ROOM, 420]])),
  stills: [
    { tick: 40, label: 'plenty-of-time' },
    { tick: 130, label: 'no-time' },
    { tick: 240, label: 'gone' },
  ],
  readState,
  expect: (crew) => (crew.length === 2 ? [] : [`expected one friend lost, got ${JSON.stringify(crew)}`]),
})
