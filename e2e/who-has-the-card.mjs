// Floor two, and the last hatch wants a card. Odile walks over it in a side room; Bram is
// at the other end of the wing, reading lockers. Both other phones are told, once, and
// Odile is not told what is in their own hand.
//
// Before that, they both walk up to the hatch and hold a finger on the card: which room's
// card is it? Two phones, one answer.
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
    // Not the one they came for: with that one gone every hatch springs open. It stays and
    // thinks of nothing, or it would shove whoever comes for the card that lies at its feet.
    for (const e of world.entities) {
      if (!e.ai) continue
      if (e.id === world.mission.targetEntityId) delete e.ai
      else e.dead = true
    }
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

/** Stand slot `slot` on the open side of whatever `pick` finds, `gap` tiles from its middle.
 * Says which way it now lies. */
const standBy = (host, slot, pick, gap) =>
  host.evaluate(
    ([slot, pick, gap]) => {
      const { w, solid } = world.level
      const { pos } = world.entities.find(new Function('e', `return ${pick}`))
      const shut = (x, y) => solid[Math.floor(y) * w + Math.floor(x)]
      const [dx, dy] = [[-1, 0], [1, 0], [0, 1], [0, -1]].find(([dx, dy]) => [1, 2].every((n) => !shut(pos.x + dx * n, pos.y + dy * n)))
      const me = world.entities.find((e) => e.playerCtl?.playerId === slot)
      for (const at of [me.pos, me.prevPos]) Object.assign(at, { x: pos.x + dx * gap, y: pos.y + dy * gap })
      return { dx, dy }
    },
    [slot, pick, gap],
  )
/** Feel along the line from the player to what lies two tiles off, till a card opens. */
const touch = async (page, { dx, dy }) => {
  const read = () => page.evaluate(() => document.querySelector('.inspect-card')?.innerText.replace(/\s+/g, ' ').trim() ?? '')
  for (const px of [72, 64, 80, 56, 88, 96, 48, 104]) {
    for (const off of [0, 12, -12]) {
      await page.touchscreen.tap(370 - dx * px + dy * off, 180 - dy * px + dx * off)
      await sleep(250)
      if (!/keycard/i.test(await read())) continue
      const b = await page.locator('.inspect-card').boundingBox()
      await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2)
      await sleep(400)
      return read()
    }
  }
  return 'no card opened'
}

await playAll({
  hatch: async () => {
    const r = await room()
    await downstairs(r)
    const phones = [r.host, r.page]
    for (const p of phones) await listen(p)
    const name = await r.host.evaluate(() => world.entities.find((e) => e.door?.sealKind === 'keycard').door.keyId.split('.')[2].replace(/_/g, ' '))
    const says = `Sealed. Find the ${name} keycard, or blast it with your Grenade special`
    for (const [slot, p] of phones.entries()) {
      await standBy(r.host, slot, "e.door?.sealKind === 'keycard'", 0.85)
      await p.waitForFunction(() => window.said.some((l) => /^Sealed/.test(l)), null, { timeout: 8000 }).catch(() => {})
      await sleep(300)
      await p.screenshot({ path: join(OUT, `hatch-p${slot + 1}.png`) })
      const said = (await p.evaluate(() => window.said)).filter((l) => /^Sealed/.test(l))
      check(String(said) === says, `P${slot + 1} at the hatch reads "${says}"`, String(said))
      // Out of the doorway, for the next one.
      await standBy(r.host, slot, "e.door?.sealKind === 'keycard'", 2.4)
    }
    await sleep(3000)
    const read = []
    for (const [slot, p] of phones.entries()) {
      const way = await standBy(r.host, slot, "e.pickup?.itemId.startsWith('keycard.')", 2)
      await sleep(1500)
      read.push(await touch(p, way))
      await p.screenshot({ path: join(OUT, `hatch-card-p${slot + 1}.png`) })
      if (slot === 0) await standBy(r.host, slot, "e.door?.sealKind === 'keycard'", 2.4)
    }
    const title = `${name[0].toUpperCase()}${name.slice(1)} keycard`
    check(read[0].includes(title) && read[0].includes(`Opens the sealed hatch to the ${name}`), `P1 holds a finger on it: "${title}"`, read[0])
    check(read[1] === read[0], 'and P2 reads the very same', read[1])
  },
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
