// Issue #1, the pilot: the Carapace Brute commits to its blow. It winds up over a
// marked lane, surges down it, then stands spent.
//
// Stage: the `arena-brute` scenario, one brute against one diver with the stock
// Rivet Driver. The diver is played from inside the page by a bot that acts only
// on what the screen shows, a different way each time the brute winds up:
//   1. stands still                       -> hit, once, for a heavy blow
//   2. steps off the lane                 -> it goes past
//   3. rolls through it on the last beat  -> it goes past
// and shoots only while the brute is spent. From round 4 on it alternates the
// two dodges and keeps firing until the brute drops.
//
// Env: BASE_URL (served dist), E2E_OUT.
import { record } from './lib.mjs'

const REACT = 9 // ticks of human between the tell and the step

const play = async (page) => {
  await page.waitForFunction(() => window.__sporefall && window.__world?.entities.some((e) => e.archetype === 'brute'), { timeout: 20000 })
  await page.evaluate((react) => {
    const log = { windups: 0, blows: [], dead: false }
    window.__duel = log
    let since = -1
    let hp
    let nextShot = 0
    window.__sporefall.localInput = {
      sample: () => {
        const cmd = { seq: 0, moveX: 0, moveY: 0, aimX: 0, aimY: 0, attack: false, interact: false, special: false, throwItem: false, roll: false }
        const w = window.__world
        const p = w.entities.find((e) => e.playerCtl)
        const b = w.entities.find((e) => e.archetype === 'brute')
        if (hp !== undefined && p.health.hp < hp) log.blows.push({ round: log.windups, hp: hp - p.health.hp })
        hp = p.health.hp
        if (!b) {
          log.dead = true
          return cmd
        }
        const dx = b.pos.x - p.pos.x
        const dy = b.pos.y - p.pos.y
        const d = Math.hypot(dx, dy)
        cmd.aimX = dx / d
        cmd.aimY = dy / d
        const a = b.ai.attack
        if (a?.phase === 'windup' && a.since !== since) {
          since = a.since
          log.windups++
        }
        const way = log.windups === 1 ? 'stand' : log.windups % 2 === 0 ? 'step' : 'roll'
        const fx = Math.cos(b.facing)
        const fy = Math.sin(b.facing)
        const side = -dx * -fy + -dy * fx >= 0 ? 1 : -1
        if (way === 'step' && ((a?.phase === 'windup' && w.tick >= a.since + react) || a?.phase === 'active')) {
          cmd.moveX = -fy * side
          cmd.moveY = fx * side
        }
        if (way === 'roll' && a?.phase === 'windup' && w.tick >= a.until - 2) {
          cmd.roll = true
          cmd.moveX = dx / d
          cmd.moveY = dy / d
        }
        // Before round 4 it shoots only a spent brute; then it finishes the job.
        cmd.attack = log.windups > 3 || (log.windups > 1 && a?.phase === 'recover')
        if (log.windups > 3 && !a && d > 5) {
          cmd.moveX = dx / d
          cmd.moveY = dy / d
        }
        return cmd
      },
    }
  }, REACT)
}

const ok = await record({
  name: 'brute-windup',
  params: { mode: 'solo', e2e: '1', draft: 'off', seed: process.env.SEED ?? '7', scenario: 'arena-brute', zoom: '2' },
  beforeTicks: play,
  stills: [{ tick: Number(process.env.STILL ?? 42), label: 'tell' }, { tick: Number(process.env.UNTIL ?? 560), label: 'end' }],
  readState: () => window.__duel,
  expect: (s) =>
    [
      s.windups < 3 && `only ${s.windups} wind-ups`,
      s.blows.length !== 1 && `took ${s.blows.length} blows: ${JSON.stringify(s.blows)}`,
      s.blows[0]?.round !== 1 && 'the blow it took was not the one it stood still for',
      !s.dead && 'the brute is still up',
    ].filter(Boolean),
})
if (!ok) process.exitCode = 1
