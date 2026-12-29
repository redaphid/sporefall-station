// How dangerous is an enemy with and without its committed blow (NpcDef.attack)?
// Runs the same duels both ways through the real tickWorld and prints what each
// kind of player takes, how long it lasts and how fast the enemy dies.
//
//   npx tsx scripts/test/windup-probe.ts [seeds]
//
// WHO=boss: another enemy than the brute. ROW='{"windup":20,...}': try a row.
// GUN=overload,heavy: cards on the rivet driver, as a later floor finds it.

import { NPCS } from '../../src/game/data/npcs'
import type { Entity } from '../../src/game/entity'
import { levelFromJson } from '../../src/game/levelgen/levelText'
import { spawnPlayer } from '../../src/game/player'
import { spawnNpc } from '../../src/game/populate'
import { weaponStack } from '../../src/game/systems/inventory'
import { mulberry32 } from '../../src/game/rng'
import { emptyInput, SIM_RATE, type InputCmd } from '../../src/game/types'
import { tickWorld, worldFromState, type World } from '../../src/game/world'

const WHO = process.env.WHO ?? 'brute'
const GUN = process.env.GUN?.split(',')
const SEEDS = Number(process.argv[2] ?? 12)
const LIMIT = 30 * 60
/** Ticks between the brute committing and this player doing something about it
 * (300 ms). The last table finds how late it may be. */
let REACTION = 9

const room = (w: number, h: number): string[] =>
  Array.from({ length: h }, (_, y) =>
    Array.from({ length: w }, (_, x) => (x === 0 || y === 0 || x === w - 1 || y === h - 1 ? '#' : x === 2 && y === 2 ? '@' : '.')).join(''),
  )

interface Ctx {
  w: World
  p: Entity
  b: Entity
  dice: { next(): number }
  mem: Record<string, number>
}
type Bot = (c: Ctx) => Partial<InputCmd>

const aimAt = ({ p, b }: Ctx): { aimX: number; aimY: number; dist: number } => {
  const dx = b.pos.x - p.pos.x
  const dy = b.pos.y - p.pos.y
  const d = Math.hypot(dx, dy) || 1
  return { aimX: dx / d, aimY: dy / d, dist: d }
}
/** Which way is off the brute's line, and into the open. */
const sidestep = ({ p, b }: Ctx): { moveX: number; moveY: number } => {
  const fx = Math.cos(b.facing)
  const fy = Math.sin(b.facing)
  const side = (p.pos.x - b.pos.x) * -fy + (p.pos.y - b.pos.y) * fx >= 0 ? 1 : -1
  return { moveX: -fy * side, moveY: fx * side }
}

const BOTS: Record<string, Bot> = {
  'stands still': () => ({}),
  'stands and shoots': (c) => ({ ...aimAt(c), attack: true }),
  // Changes its mind every 10-30 ticks, never looks at the brute, stays close.
  'mills about shooting': (c) => {
    const { p, b, mem, dice, w } = c
    if (w.tick >= (mem.until ?? 0)) {
      mem.until = w.tick + 10 + Math.floor(dice.next() * 20)
      mem.a = dice.next() * Math.PI * 2
      mem.go = dice.next() < 0.7 ? 1 : 0
    }
    const near = Math.hypot(p.pos.x - b.pos.x, p.pos.y - b.pos.y) < 4
    const { aimX, aimY } = aimAt(c)
    return { aimX, aimY, attack: true, moveX: near ? Math.cos(mem.a) * mem.go : aimX, moveY: near ? Math.sin(mem.a) * mem.go : aimY }
  },
  // Fights in arm's reach. Reacts to a wind-up by stepping off its line; with
  // no wind-up to see, rolls whenever the brute is on top of it.
  'careful, steps aside': (c) => {
    const { aimX, aimY, dist } = aimAt(c)
    const a = c.b.ai?.attack
    if (a?.phase === 'windup' && c.w.tick >= a.since + REACTION) return { aimX, aimY, attack: true, ...sidestep(c) }
    if (a?.phase === 'active') return { aimX, aimY, attack: true, ...sidestep(c) }
    if (NPCS[WHO].attack === undefined && dist < 1.9) return { roll: true, ...sidestep(c) }
    return { aimX, aimY, attack: true, moveX: dist > 2 ? aimX : 0, moveY: dist > 2 ? aimY : 0 }
  },
  // Rolls through the blow instead, on the last ticks of the wind-up.
  'careful, rolls through': (c) => {
    const { aimX, aimY, dist } = aimAt(c)
    const a = c.b.ai?.attack
    if (a?.phase === 'windup' && c.w.tick >= a.until - 3) return { aimX, aimY, roll: true, moveX: aimX, moveY: aimY }
    if (NPCS[WHO].attack === undefined && dist < 1.9) return { roll: true, moveX: aimX, moveY: aimY }
    return { aimX, aimY, attack: true, moveX: dist > 2 ? aimX : 0, moveY: dist > 2 ? aimY : 0 }
  },
}

interface Run {
  /** Player hp lost per second while the fight lasted. */
  dps: number
  /** Seconds to 120 hp lost, or undefined if it never happened. */
  down?: number
  /** Seconds to the brute's death, or undefined. */
  kill?: number
  /** Hp lost by the time the brute died (or the limit). */
  lost: number
  blows: number
}

const duel = (bot: Bot, seed: number): Run => {
  const w = worldFromState({ level: levelFromJson({ rows: room(24, 18) }), seed, floor: 1, hostile: true })
  const dice = mulberry32(seed * 7919 + 1)
  const p = spawnPlayer(w, 0, 8.5 + dice.next(), 8.5 + dice.next())
  p.health = { hp: 100_000, max: 100_000, iframes: 0 }
  if (GUN) weaponStack(p)!.mods = GUN.map((id) => ({ id, stacks: 1 }))
  const b = spawnNpc(w, WHO, 14.5 + dice.next() * 2, 7.5 + dice.next() * 3)
  const c: Ctx = { w, p, b, dice, mem: {} }
  let blows = 0
  let down: number | undefined
  let t = 0
  for (; t < LIMIT && !b.dead; t++) {
    const hp = p.health.hp
    tickWorld(w, new Map([[0, { ...emptyInput(), ...bot(c) }]]))
    if (p.health.hp < hp) blows++
    if (down === undefined && 100_000 - p.health.hp >= 120) down = (t + 1) / 30
  }
  const lost = 100_000 - p.health.hp
  return { dps: lost / (t / 30), down, kill: b.dead ? t / 30 : undefined, lost, blows }
}

const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / (xs.length || 1)
const col = (xs: (number | undefined)[]): string => {
  const hit = xs.filter((x) => x !== undefined)
  return hit.length === 0 ? 'never' : `${mean(hit).toFixed(1)}s${hit.length < xs.length ? ` (${hit.length}/${xs.length})` : ''}`
}

const table = (label: string): void => {
  console.log(`\n${label}: ${SEEDS} seeds, 60 s limit`)
  console.log(`${'player'.padEnd(24)} ${'dmg/s'.padStart(6)} ${'to down'.padStart(15)} ${`${WHO} dies`.padStart(15)} ${'hp lost'.padStart(8)} ${'blows'.padStart(6)}`)
  for (const [name, bot] of Object.entries(BOTS)) {
    const runs = Array.from({ length: SEEDS }, (_, i) => duel(bot, 100 + i))
    console.log(
      `${name.padEnd(24)} ${mean(runs.map((r) => r.dps)).toFixed(1).padStart(6)} ${col(runs.map((r) => r.down)).padStart(15)} ${col(runs.map((r) => r.kill)).padStart(15)} ${mean(runs.map((r) => r.lost)).toFixed(0).padStart(8)} ${mean(runs.map((r) => r.blows)).toFixed(1).padStart(6)}`,
    )
  }
}

const pattern = process.env.ROW ? JSON.parse(process.env.ROW) : NPCS[WHO].attack
delete NPCS[WHO].attack
table('BEFORE (swings on cooldown)')
NPCS[WHO].attack = pattern
table(`AFTER ${JSON.stringify(pattern)}`)

let latest = -1
for (REACTION = 0; REACTION < 40; REACTION++) {
  if (Array.from({ length: SEEDS }, (_, i) => duel(BOTS['careful, steps aside'], 100 + i)).some((r) => r.blows > 0)) break
  latest = REACTION
}
console.log(`\nStepping aside works if it starts within ${latest} ticks (${Math.round((latest * 1000) / SIM_RATE)} ms) of the tell, a roll any time before tick ${pattern?.windup} (${Math.round(((pattern?.windup ?? 0) * 1000) / SIM_RATE)} ms).`)
