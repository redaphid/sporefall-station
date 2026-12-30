// The Alpha is down to two fifths, and the page goes. Nobody makes an entrance twice: the
// name card does not come again, and until 30-12 neither did the bar. So whoever came back
// fought on without a word about how much of it was left.
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] node e2e/boss-bar-comes-back.mjs

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { BASE, check, inPlay, OUT, phone, playAll, room } from './crew.mjs'

const CARD = () => [...document.querySelectorAll('div')].some((d) => d.textContent === 'APEX PREDATOR' && +getComputedStyle(d.parentElement).opacity > 0.05)
const LOOK = () => {
  const shown = (q) => {
    const el = document.querySelector(q)
    return el?.getClientRects().length ? el.textContent : ''
  }
  const b = window.world?.entities.find((e) => e.archetype === 'boss')
  return {
    name: shown('#bossName'),
    line: shown('#bossPhase'),
    width: parseFloat(document.querySelector('#bossHp')?.style.width) || 0,
    left: b && (100 * b.health.hp) / b.health.max,
  }
}
const barUp = (page) => page.waitForFunction(() => document.querySelector('#bossPhase')?.getClientRects().length, null, { timeout: 6000 }).catch(() => {})
/** Two fifths of an Alpha, standing five steps off, and nobody about who could end it early. */
const lair = (page) =>
  page.evaluate(() => {
    const { w, h, solid } = world.level
    const crew = world.entities.filter((e) => e.playerCtl)
    const at = crew[0].pos
    const shut = (x, y) => x < 1 || y < 1 || x >= w - 1 || y >= h - 1 || solid[Math.floor(y) * w + Math.floor(x)]
    const [dx, dy] = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([dx, dy]) => [1, 2, 3, 4].every((n) => !shut(at.x + dx * n, at.y + dy * n))) ?? [0, 0]
    for (const e of crew) {
      delete e.playerCtl.draft // the first hand of cards holds the station's breath
      e.health.hp = e.health.max = 9000
    }
    const spot = { x: Math.floor(at.x + dx * 4) + 0.5, y: Math.floor(at.y + dy * 4) + 0.5 }
    // A page with the debugger open can call one in; on any other, somebody has to play it.
    const debug = new URLSearchParams(location.search).has('e2e')
    const it = debug ? world.byId.get(JSON.parse(sporefall.verb(`spawn npc boss ${spot.x} ${spot.y}`)).id) : world.entities.find((e) => e.ai && !e.dead)
    for (const e of world.entities) if (e !== it && !e.playerCtl && !e.door && Math.hypot(e.pos.x - at.x, e.pos.y - at.y) < 7) e.dead = true
    Object.assign(it, { archetype: 'boss', speed: 0, health: { hp: 160, max: 400, iframes: 0 } })
    it.ai.behavior = 'mireclaw'
    for (const p of [it.pos, it.prevPos]) Object.assign(p, spot)
    return dx !== 0 || dy !== 0
  })
const reads = async (page, who, tag, card) => {
  await barUp(page)
  const is = await page.evaluate(LOOK)
  check(is.name !== '' && is.line === 'BROOD SPENT', `${who}: the bar is up, with its name and its line`, JSON.stringify(is))
  check(Math.abs(is.width - is.left) < 3, `${who}: and says how much is left of it`, JSON.stringify(is))
  // It fades in: whoever looks in its very first frame sees nothing yet.
  if (card) check(await page.waitForFunction(CARD, null, { timeout: 2000 }).then(() => true, () => false), `${who}: the name card is up`)
  if (card === false) check(!(await page.evaluate(CARD)), `${who}: no second entrance`)
  await page.screenshot({ path: join(OUT, `${tag}.png`) })
}

await playAll({
  'alone, the page reloaded': async () => {
    const { ctx } = await phone('Odile', undefined, undefined, 2)
    const page = await ctx.newPage()
    await page.goto(`${BASE}/`)
    await page.getByRole('button', { name: 'Solo run' }).tap()
    await page.waitForFunction(() => window.world?.tick > 5, null, { timeout: 60000 })
    check(await lair(page), 'there is room for it')
    await reads(page, 'the first time', 'solo-before', true)
    await sleep(3000)
    await page.reload()
    await page.waitForFunction(() => window.world?.tick > 5, null, { timeout: 60000 })
    await sleep(400)
    await page.getByRole('button', { name: 'Resume' }).tap()
    await sleep(500)
    await reads(page, 'back again', 'solo-after', false)
  },
  "the host's page reloaded": async () => {
    const r = await room()
    check(await lair(r.host), 'there is room for it')
    await reads(r.host, 'Odile, who hosts', 'host-before')
    await reads(r.page, 'Bram', 'friend-before')
    await sleep(3000)
    await r.host.reload()
    await r.host.getByRole('button', { name: /Back to your game/ }).tap()
    await r.host.waitForFunction(() => window.__sporefall?.started, null, { timeout: 30000 })
    await inPlay(r.page)
    await sleep(4000)
    await reads(r.host, 'Odile, back again', 'host-after', false)
    await reads(r.page, 'Bram, who waited', 'friend-after')
  },
})
