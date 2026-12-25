// #147 — FIRE ON A WET BODY: the steam puff (exact world state, real pixi build).
//
//   • steam-then-burn : the player puts one incendiary round into a soaked
//                       mutant. It steams dry and does NOT catch. The second
//                       round lights it.
//   • steam-tide      : the bog tide comes in over a burning crew and puts each
//                       of them out with one puff. Okoro, who is standing in a
//                       burning cell, boils: soaked by the tide and dried by the
//                       fire on every tick, puffing only every 15.
//
// The tick math is asserted off the event log, so a hiss-storm fails the run.
// Env: BASE_URL (a served dist), E2E_OUT.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { recordFeature } from './record-feature.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const base = JSON.parse(readFileSync(join(__dirname, '../src/game/__fixtures__/tide-and-thunder.json'), 'utf8'))
const TIDE_PERIOD = 750
const TIDE_FLOOD = 300
const STEAM_GAP = 15

/** The tide-and-thunder causeway with the hounds cleared off it, the player on
 * the boardwalk holding an incendiary rivet driver, and `cast` for company. */
export const causeway = ({ at, facing = 0, cast = [], fires = [], floodAt }) => {
  const w = JSON.parse(JSON.stringify(base))
  const p = w.entities.find((e) => e.playerCtl)
  const body = w.entities.find((e) => e.archetype === 'gloamhound')
  p.pos = { ...at }
  p.prevPos = { ...at }
  p.facing = facing
  p.loadout.inventory[0].mods = [{ id: 'incendiary', stacks: 1 }]
  let id = 100
  const mutant = ({ x, y, fx, speed = 0, hp = 200, archetype = 'mutant' }) => ({
    ...JSON.parse(JSON.stringify(body)),
    id: id++, archetype, pos: { x, y }, prevPos: { x, y }, facing: Math.PI, speed,
    health: { hp, max: hp, iframes: 0 }, loadout: undefined, combat: undefined, group: undefined, resist: undefined,
    ai: { mode: 'idle', thinkAt: 0, home: { x, y }, guard: true },
    ...(fx ? { fx } : {}),
  })
  const fire = ({ x, y }) => ({
    id: id++, kind: 'fire', archetype: 'fire', pos: { x, y }, prevPos: { x, y }, vel: { x: 0, y: 0 }, intent: { x: 0, y: 0 }, facing: 0, radius: 0.4, speed: 0,
    fire: { fuel: 360 },
  })
  w.entities = [p, ...cast.map(mutant), ...fires.map(fire)]
  w.nextId = id
  w.groups = undefined
  w.modifier = floodAt === undefined ? undefined : { kind: 'bogTide', since: floodAt - (TIDE_PERIOD - TIDE_FLOOD) }
  return JSON.parse(JSON.stringify(w))
}

const readState = () => {
  const ev = window.sporefall.events()
  const w = window.__world
  return {
    tick: w.tick,
    steam: ev.filter((e) => e.type === 'steam').map((e) => [e.tick, e.entityId]),
    doused: ev.filter((e) => e.type === 'burnDoused').map((e) => [e.tick, e.entityId]),
    burning: w.entities.filter((e) => e.fx?.burning).map((e) => e.id),
    wet: w.entities.filter((e) => e.fx?.wet).map((e) => e.id),
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let ok = true

  ok =
    (await recordFeature({
      name: 'steam-then-burn',
      world: causeway({ at: { x: 19.5, y: 19.5 }, cast: [{ x: 23.5, y: 19.5, fx: { wet: { until: 9999 } } }] }),
      script: 'steamThenBurn',
      params: { zoom: 3, draft: 'off' },
      stills: [
        { tick: 20, label: '01-soaked' },
        { tick: 42, label: '02-pssssh' },
        { tick: 80, label: '03-dry-and-unlit' },
        { tick: 125, label: '04-now-it-burns' },
      ],
      readState,
      expect: (s) => [
        s.steam.length !== 1 && `one round on a wet body should puff once, got ${JSON.stringify(s.steam)}`,
        !s.burning.includes(100) && 'the second round should have lit the dry body',
        s.doused.length > 0 && 'nothing here was doused',
      ],
    })) && ok

  ok =
    (await recordFeature({
      name: 'steam-tide',
      world: causeway({
        at: { x: 22.5, y: 20.5 },
        facing: Math.PI / 2,
        floodAt: 60,
        cast: [
          { x: 22.5, y: 21.8 }, // Okoro, in the fire
          ...[19.5, 21, 24, 25.5].map((x) => ({ x, y: 21.8, fx: { burning: { until: 9999 } } })),
        ],
        fires: [{ x: 22.5, y: 21.5 }],
      }),
      script: 'steamTide',
      params: { zoom: 3, draft: 'off' },
      stills: [
        { tick: 40, label: '01-crew-ablaze' },
        { tick: 66, label: '02-tide-in' },
        { tick: 100, label: '03-okoro-boils' },
        { tick: 160, label: '04-still-boiling' },
      ],
      readState,
      expect: (s) => {
        const okoro = s.steam.filter(([, id]) => id === 100).map(([t]) => t)
        const early = okoro.slice(1).filter((t, i) => t - okoro[i] < STEAM_GAP)
        return [
          okoro.length < 5 && `Okoro should still be boiling, got ${JSON.stringify(okoro)}`,
          early.length > 0 && `hiss-storm: puffs closer than ${STEAM_GAP} ticks at ${JSON.stringify(early)}`,
          [101, 102, 103, 104].some((id) => s.doused.filter(([, e]) => e === id).length !== 1) &&
            `each of the crew should be doused exactly once, got ${JSON.stringify(s.doused)}`,
          s.burning.length > 0 && `nobody burns in the flood, got ${JSON.stringify(s.burning)}`,
        ]
      },
    })) && ok

  if (!ok) process.exitCode = 1
}
