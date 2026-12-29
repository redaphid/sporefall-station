// Odile and Bram have the Alpha down to half its health, and the bar over it has something
// to say. Is there a cloud under it, it heals, and both phones say what to burn. Is there
// none, neither of them sends anybody looking for it. Bram's phone is the small one, and
// goes dark for a moment in the middle of it.
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] node e2e/spores-or-none.mjs

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { check, dial, inPlay, OUT, playAll, room } from './crew.mjs'

const SPENT = 'BROOD SPENT'
const HEALING = 'REGENERATING — BURN THE SPORES'

/** The line under the boss's name, or nothing if there is no bar. */
const line = (page) =>
  page.evaluate(() => {
    const el = document.querySelector('#bossPhase')
    return el?.getClientRects().length ? el.textContent : ''
  })
const boss = (host) =>
  host.evaluate(() => {
    const b = world.entities.find((e) => e.archetype === 'boss')
    return { hp: b.health.hp, max: b.health.max }
  })
const hurt = (host, share) =>
  host.evaluate((share) => {
    const { health } = world.entities.find((e) => e.archetype === 'boss')
    health.hp = Math.round(health.max * share)
  }, share)
/** Both phones come to say `want`, within a moment. */
const bothSay = async (phones, want, when) => {
  for (const [name, page] of Object.entries(phones)) {
    await page.waitForFunction((want) => document.querySelector('#bossPhase')?.textContent === want, want, { timeout: 4000 }).catch(() => {})
    const said = await line(page)
    check(said === want, `${when}: ${name} reads "${want}"`, said)
  }
}
/** The words are whole on the screen, and the picture for whoever judges it. */
const shoot = async (phones, tag) => {
  for (const [name, page] of Object.entries(phones)) {
    const file = `${tag}-${name.toLowerCase()}`
    await page.screenshot({ path: join(OUT, `${file}.png`) })
    const b = await page.locator('[data-role=boss-bar]').boundingBox()
    const { width } = page.viewportSize()
    check(b.x >= 0 && b.x + b.width <= width, `${file}: the bar is on the screen`, JSON.stringify(b))
    await page.screenshot({ path: join(OUT, `${file}-bar.png`), clip: { x: Math.max(0, b.x - 20), y: 0, width: Math.min(width, b.width + 40), height: 90 } })
  }
}

await playAll({
  'the line under its name': async () => {
    const r = await room()
    await r.page.setViewportSize({ width: 568, height: 320 })
    const phones = { Odile: r.host, Bram: r.page }
    const lair = await r.host.evaluate(() => {
      const { w, solid } = world.level
      const crew = world.entities.filter((e) => e.playerCtl)
      const at = crew[0].pos
      const shut = (x, y) => solid[Math.floor(y) * w + Math.floor(x)]
      // Five clear tiles in a row, whichever way they lie.
      const [dx, dy] = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([dx, dy]) => [1, 2, 3, 4, 5].every((n) => !shut(at.x + dx * n, at.y + dy * n))) ?? [0, 0]
      for (const e of crew) e.health.hp = e.health.max = 9000
      for (const e of world.entities) if (e.kind === 'interactable' && !e.door && Math.hypot(e.pos.x - at.x, e.pos.y - at.y) < 7) e.dead = true
      const x = Math.floor(at.x + dx * 5) + 0.5
      const y = Math.floor(at.y + dy * 5) + 0.5
      const b = world.byId.get(JSON.parse(sporefall.verb(`spawn npc boss ${x} ${y}`)).id)
      b.speed = 0 // it stays where the question is
      // Its brood would shove everybody out of the picture, and here only its words count.
      window.hush = setInterval(() => {
        for (const e of world.entities) if (e.archetype === 'sporeling') e.dead = true
      })
      return { x, y, clear: dx !== 0 || dy !== 0 }
    })
    check(lair.clear, 'there is room for it')
    // It has its entrance, and the name card goes.
    await r.page.waitForFunction(() => document.querySelector('#bossPhase')?.getClientRects().length, null, { timeout: 8000 })
    await sleep(3200)
    await bothSay(phones, 'SUMMONING BROOD', 'hale')

    await hurt(r.host, 0.4)
    await bothSay(phones, SPENT, 'half gone, no cloud')
    const before = await boss(r.host)
    await sleep(2500)
    const after = await boss(r.host)
    check(after.hp <= before.hp, 'and it does not heal', `${before.hp} -> ${after.hp}`)
    await shoot(phones, 'spent')

    // A small cloud wells up under it, and stays for as long as the film needs it.
    await r.host.evaluate(({ x, y }) => {
      const s = world.byId.get(JSON.parse(sporefall.verb(`spawn fire spore ${x} ${y}`)).id)
      window.feed = setInterval(() => (s.spore = { fuel: 120 }))
      s.spore = { fuel: 120 }
    }, lair)
    await bothSay(phones, HEALING, 'a cloud under it')
    await hurt(r.host, 0.3)
    const low = await boss(r.host)
    await sleep(2500)
    const up = await boss(r.host)
    check(up.hp > low.hp, 'and it does heal', `${low.hp} -> ${up.hp}`)
    await shoot(phones, 'healing')

    await r.bram.online(r.page)
    await dial(r.page, r.code)
    await inPlay(r.page)
    await hurt(r.host, 0.3)
    await bothSay(phones, HEALING, 'Bram back in the middle of it')

    await r.host.evaluate(({ x, y }) => {
      const f = world.byId.get(JSON.parse(sporefall.verb(`spawn fire fire ${x} ${y}`)).id)
      f.fire = { fuel: 400 }
    }, lair)
    await bothSay(phones, SPENT, 'somebody has burned the spores')
    await shoot(phones, 'burnt')

    await hurt(r.host, 0.1)
    await bothSay(phones, 'ENRAGED', 'near its end')
  },
})
