// Floor two, and the last hatch wants a card. Odile walks over it in a side room; Bram is
// at the other end of the wing, reading lockers. Both other phones are told, once, and
// Odile is not told what is in their own hand.
//
// Then Bram is dead for good, and sees over Odile's shoulder how Odile is doing.
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] node e2e/who-has-the-card.mjs

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { check, OUT, playAll, room } from './crew.mjs'

/** Write down each new thing the news says on this phone. */
const listen = (page) =>
  page.evaluate(() => {
    window.said = []
    const read = () => {
      for (const el of document.querySelectorAll('[data-role=banner],[data-role=toast]')) {
        const line = el.style.opacity === '1' ? el.textContent : ''
        if (line !== (el.was ?? '')) window.said.push(line)
        el.was = line
      }
      requestAnimationFrame(read)
    }
    read()
  })
const cards = async (page) => (await page.evaluate(() => window.said)).filter((l) => /keycard/.test(l))
/** Everybody onto the stairs, and a card from each hand. */
const downstairs = async ({ host, page, third }) => {
  await host.evaluate(() => {
    world.mission.exitUnlocked = true
    const me = window.__sporefall.self
    for (const at of [me.pos, me.prevPos]) [at.x, at.y] = [world.level.exit.x + 0.5, world.level.exit.y + 0.5]
  })
  for (const p of [host, page, third].filter(Boolean)) {
    await p.locator('.draft-card').first().waitFor({ state: 'visible', timeout: 10000 })
    await sleep(700)
    await p.locator('.draft-card').first().tap()
  }
  await host.waitForFunction(() => world.floor === 2 && world.entities.every((e) => !e.playerCtl?.draft), null, { timeout: 10000 })
  await host.evaluate(() => {
    for (const e of world.entities) if (e.ai) e.dead = true
  })
  // The number of the floor is news too.
  await sleep(4000)
}
const bar = (page) =>
  page.evaluate(() => {
    const el = document.querySelector('[data-role=seat-life]')
    if (!el?.getClientRects().length) return null
    const [box, fill] = [el.querySelector('.sf-bar'), el.querySelectorAll('.sf-bar>i')[1]].map((x) => x.getBoundingClientRect())
    return { who: el.querySelector('[data-role=seat-who]').textContent, hp: el.querySelector('.sf-bar>b').textContent, share: fill.width / (box.width - 2) }
  })
const zoom = (page, file, sel) =>
  page.locator(sel).boundingBox().then((b) => page.screenshot({ path: join(OUT, file), clip: { x: Math.max(0, b.x - 12), y: Math.max(0, b.y - 12), width: b.width + 24, height: b.height + 24 } }))

await playAll({
  card: async () => {
    const r = await room({ third: 'Cleo' })
    await downstairs(r)
    const all = [r.host, r.page, r.third]
    for (const p of all) await listen(p)
    const card = await r.host.evaluate(() => {
      const c = world.entities.find((e) => e.pickup?.itemId.startsWith('keycard.'))
      const me = window.__sporefall.self
      for (const at of [me.pos, me.prevPos]) Object.assign(at, c.pos)
      return c.pickup.itemId
    })
    const line = `P1 has the ${card.split('.')[2].replace(/_/g, ' ')} keycard`
    await Promise.all(
      [r.page, r.third].map(async (p, i) => {
        await p.waitForFunction(() => window.said.some((l) => /keycard/.test(l)), null, { timeout: 15000 }).catch(() => {})
        await sleep(500)
        await p.screenshot({ path: join(OUT, `card-p${i + 2}.png`) })
      }),
    )
    await r.host.screenshot({ path: join(OUT, 'card-p1.png') })
    await sleep(5000)
    check((await cards(r.host)).length === 0, 'the one who has it is not told', String(await cards(r.host)))
    for (const [who, p] of [['P2', r.page], ['P3', r.third]]) check(String(await cards(p)) === line, `${who} reads "${line}", once`, String(await cards(p)))
  },
  seat: async () => {
    const r = await room()
    await r.host.evaluate(() => {
      const { health } = window.__sporefall.self
      let left = health.max
      window.hurt = (hp) => (left = hp)
      // Odile mends in a quiet room. Not while we measure.
      setInterval(() => (health.hp = left), 5)
      world.revivesLeft = 0
      world.entities.find((e) => e.playerCtl?.playerId === 1).dead = true
    })
    await r.page.locator('[data-role=seat-life]').waitFor({ state: 'visible', timeout: 15000 })
    for (const hp of [120, 75, 12, 96]) {
      await r.host.evaluate((hp) => window.hurt(hp), hp)
      await sleep(150)
      if (hp === 75) await zoom(r.page, 'seat-life-blow.png', '[data-role=seat-life]')
      await sleep(1200)
      const b = await bar(r.page)
      check(b?.who === 'Watching P1' && Math.abs(b.hp - hp) < 4 && Math.abs(b.share - b.hp / 120) < 0.02, `P1 has ${hp} left, and Bram sees it`, JSON.stringify(b))
      await zoom(r.page, `seat-life-${hp}.png`, '[data-role=seat-life]')
    }
    await r.page.screenshot({ path: join(OUT, 'seat-life.png') })
  },
})
