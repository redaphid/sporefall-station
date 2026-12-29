// Issue #1, the Mireclaw Alpha: it crouches over a marked lane, tramples down it, then
// lies spent. Stage: `?play=boss-crouch`, the start the owner taps.
//
// The diver is played from inside the page by a bot that acts only on what the screen
// shows, a different way each time the Alpha crouches: stands still (hit once, hard),
// steps off the lane, rolls through on the last beat. In between it stays close
// and shoots. The brood bites all the while, so only a blow of twenty and more is the Alpha's.
//
// Env: BASE_URL (served dist), E2E_OUT.
import { record } from './lib.mjs'

const REACT = 9 // ticks of human between the tell and the step

const play = async (page) => {
  await page.waitForFunction(() => window.__sporefall && window.__world?.entities.some((e) => e.archetype === 'boss'), { timeout: 20000 })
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
        const b = w.entities.find((e) => e.archetype === 'boss')
        if (hp !== undefined && hp - p.health.hp >= 20) log.blows.push({ round: log.windups, hp: hp - p.health.hp })
        hp = p.health.hp
        if (!b) {
          log.dead = true
          return cmd
        }
        const dx = b.pos.x - p.pos.x
        const dy = b.pos.y - p.pos.y
        const d = Math.hypot(dx, dy)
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
        // The first time it only looks. After that it stays close and keeps shooting:
        // the brood bites whoever hangs about, and the Alpha tramples most of it.
        cmd.aimX = dx / d
        cmd.aimY = dy / d
        cmd.attack = log.windups > 1 || a?.phase === 'recover'
        if (log.windups > 1 && d > 2 && !cmd.roll && !cmd.moveX && !cmd.moveY) {
          cmd.moveX = dx / d
          cmd.moveY = dy / d
        }
        return cmd
      },
    }
  }, REACT)
}

const ok = await record({
  name: 'boss-crouch',
  params: { play: 'boss-crouch', e2e: '1', zoom: '1.5' },
  beforeTicks: play,
  stills: [{ tick: Number(process.env.STILL ?? 146), label: 'tell' }, { tick: Number(process.env.UNTIL ?? 980), label: 'end' }],
  readState: () => window.__duel,
  expect: (s) =>
    [
      s.windups < 3 && `only ${s.windups} wind-ups`,
      s.blows.length !== 1 && `took ${s.blows.length} blows: ${JSON.stringify(s.blows)}`,
      s.blows[0]?.round !== 1 && 'the blow it took was not the one it stood still for',
      !s.dead && 'the Alpha is still up',
    ].filter(Boolean),
})
if (!ok) process.exitCode = 1
