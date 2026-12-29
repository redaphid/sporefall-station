// Bram's sister writes, and he answers. The station does not wait for him: his phone draws
// nothing meanwhile and hears everything. What does it say when he looks up?
//
// `node e2e/look-away.mjs`; env as in crew.mjs.

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { check, OUT, playAll, room, suspend } from './crew.mjs'

const AWAY_S = 20
const shot = (page, name) => page.screenshot({ path: join(OUT, `look-away-${name}.png`) })

/** A page in front of which there is another: no picture is asked of it, the post comes. */
const curtain = () => {
  const ask = window.requestAnimationFrame.bind(window)
  let waiting
  window.requestAnimationFrame = (turn) => (waiting ? waiting.push(turn) : ask(turn))
  window.lookAway = () => {
    waiting = []
    window.putBehind(true)
  }
  window.lookUp = () => {
    const turns = waiting
    waiting = undefined
    window.putBehind(false)
    for (const turn of turns) ask(turn)
  }
}

const LOUD = ['hit', 'death', 'explosion', 'shatter', 'shock', 'doorBreach', 'ventSwarm', 'ambush']
/** On Bram's page: what each picture was told, how far it shook, and what the screen said. */
const listen = (page) =>
  page.evaluate((LOUD) => {
    const log = (window.__told = [])
    const s = window.__sporefall
    const look = s.renderView.bind(s)
    s.renderView = () => {
      const view = look()
      const loud = view.events.filter((ev) => LOUD.includes(ev.type)).length
      log.push({ at: performance.now(), loud, all: view.events.length, kinds: [...new Set(view.events.map((ev) => ev.type))] })
      return view
    }
  }, LOUD)
/** From the moment he looks up, for `ms`. */
const heard = (page, since, ms) =>
  page.evaluate(
    ([since, ms]) => {
      const log = window.__told.filter((t) => t.at >= since && t.at < since + ms)
      return { most: Math.max(0, ...log.map((t) => t.loud)), loud: log.reduce((n, t) => n + t.loud, 0), kinds: [...new Set(log.flatMap((t) => t.kinds))], pictures: log.length }
    },
    [since, ms],
  )

/** Mutants by the dozen, a bowshot from Bram, and Odile's gun and grenades for them.
 * Nobody in this room can lose, but it is loud. */
const brawl = async (host, seconds) => {
  const until = Date.now() + seconds * 1000
  while (Date.now() < until) {
    await host.evaluate(() => {
      world.hostile = true
      const bram = world.entities.find((e) => e.playerCtl?.playerId === 1)
      for (const e of world.entities) {
        if (e.playerCtl && e.health) e.health = { hp: 90, max: 100, iframes: 0 }
        if (e.archetype === 'mutant' && e.health.hp > 12) e.health.hp = 12
      }
      const up = world.entities.filter((e) => e.archetype === 'mutant' && !e.dead).length
      for (let i = up; i < 5; i++) sporefall.verb(`spawn npc mutant ${(bram.pos.x + 2 + (i % 2)).toFixed(1)} ${(bram.pos.y - 1 + 0.6 * i).toFixed(1)}`)
    })
    await host.keyboard.press('Space', { delay: 500 })
    await host.keyboard.press('KeyL', { delay: 60 })
    await sleep(200)
  }
}
const start = async (film) => {
  const r = await room({ plug: curtain, film })
  await listen(r.page)
  await brawl(r.host, 4)
  return r
}
const now = (page) => page.evaluate(() => performance.now())

await playAll({
  'he looks at another app': async (name) => {
    const r = await start('app')
    const usual = await heard(r.page, 0, Infinity)
    await r.page.evaluate(() => window.lookAway())
    const [, since] = [await brawl(r.host, AWAY_S), await now(r.page)]
    // Somebody finds a card while he writes. That he will want to know.
    await r.host.evaluate(() => {
      const odile = world.entities.find((e) => e.playerCtl?.playerId === 0)
      world.hostile = false
      for (const e of world.entities) if (e.ai) e.dead = true
      const { id } = JSON.parse(sporefall.verb(`spawn pickup keycard ${odile.pos.x + 0.3} ${odile.pos.y}`))
      world.entities.find((e) => e.id === id).pickup = { itemId: 'keycard.cryo', qty: 1 }
    })
    await sleep(2500)
    await r.page.evaluate(() => window.lookUp())
    await sleep(60)
    await shot(r.page, 'app-first')
    // While it stands there, and not while it fades.
    const line = () => [...document.querySelectorAll('div')].some((d) => /^P1 has the .*keycard$/.test(d.textContent) && getComputedStyle(d).opacity > 0.95)
    const stood = await r.page.waitForFunction(line, null, { timeout: 4000 }).then(() => true, () => false)
    await shot(r.page, 'app-second')
    await sleep(1000)
    const got = await heard(r.page, since, 3500)
    console.log('       before he looked away', JSON.stringify(usual))
    console.log('       when he looks up     ', JSON.stringify(got))
    check(got.pictures > 0 && got.loud <= usual.most, `${name}: what is over makes no noise`, `${got.loud} bangs, ${got.most} in one picture`)
    check(stood, 'and that Odile has a card he is told', got.kinds.join(' '))
    const again = await now(r.page)
    await brawl(r.host, 3)
    const { loud } = await heard(r.page, again, Infinity)
    check(loud > 0, 'and what happens from then on is loud again', `${loud} bangs`)
  },
  'something gets him while he writes': async (name) => {
    const r = await room({ plug: curtain, film: 'fallen' })
    await listen(r.page)
    await sleep(500)
    await r.page.evaluate(() => window.lookAway())
    const since = await now(r.page)
    await r.host.evaluate(() => {
      world.hostile = true
      const bram = world.entities.find((e) => e.playerCtl?.playerId === 1)
      // One blow will do, and it is on its way: a moment later the station knows that his phone
      // is asleep, and nothing hunts him any more (src/game/asleep.ts).
      bram.health = { hp: 20, max: 100, iframes: 0 }
      // Odile is at the lift already, and gets nobody up from there.
      Object.assign(world.entities.find((e) => e.playerCtl?.playerId === 0).pos, { x: world.level.exit.x + 0.5, y: world.level.exit.y + 2.5 })
      sporefall.verb(`spawn npc brute ${bram.pos.x + 1.2} ${bram.pos.y}`)
    })
    await r.host.waitForFunction(() => world.entities.find((e) => e.playerCtl?.playerId === 1)?.playerCtl.downed, null, { timeout: 60000 })
    // It has done its worst, and goes.
    await r.host.evaluate(() => {
      for (const e of world.entities) if (e.ai) e.dead = true
    })
    await sleep(1500)
    await r.page.evaluate(() => window.lookUp())
    await sleep(900)
    await shot(r.page, 'fallen')
    const got = await heard(r.page, since, Infinity)
    check(got.pictures > 0 && got.loud === 0, `${name}: he finds himself on the floor, and nobody hits him again for it`, `${got.loud} bangs`)
    const card = await r.page.evaluate(() => document.querySelector('[data-what-got-you]')?.innerText ?? document.body.innerText)
    check(/WHAT GOT YOU/i.test(card) && /brute/i.test(card), 'and the card says who it was', card.replace(/\s+/g, ' ').slice(0, 300))
  },
  'his phone falls asleep': async (name) => {
    const r = await start('sleep')
    const usual = await heard(r.page, 0, Infinity)
    const wake = await suspend(r.page)
    await brawl(r.host, AWAY_S)
    await r.host.evaluate(() => {
      world.hostile = false
      for (const e of world.entities) if (e.ai) e.dead = true
    })
    await sleep(1500)
    await wake()
    const since = await now(r.page)
    await sleep(100)
    await shot(r.page, 'sleep-first')
    await sleep(3000)
    const got = await heard(r.page, since - 500, 3500)
    const by = await r.page.evaluate((since) => window.__told.filter((t) => t.at > since - 500 && t.all).slice(0, 12).map((t) => [Math.round(t.at - since), t.loud, t.all]), since)
    console.log('       before he looked away', JSON.stringify(usual))
    console.log('       when it wakes        ', JSON.stringify(got), JSON.stringify(by))
    check(got.pictures > 0 && got.loud <= usual.most, `${name}: what is over makes no noise`, `${got.loud} bangs, ${got.most} in one picture`)
  },
})
