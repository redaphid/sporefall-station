// Odile runs onto the stairs still shooting, and so does Bram behind them. The cards come
// up on both phones, and neither thumb has noticed yet. No card is taken by a press that
// was meant for the fight; once a thumb has been still for a moment, the next press is an
// answer. And a finger on a card is one at any time. The ring round the card says which it
// is: faint while a button takes nothing, lit from the moment it does.
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] node e2e/hand-rest.mjs

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { check, OUT, playAll, room } from './crew.mjs'

/** What the host has of both: whether they are still choosing, and how many mods they carry. */
const hands = (host) =>
  host.evaluate(() =>
    world.entities
      .filter((e) => e.playerCtl)
      .sort((a, b) => a.playerCtl.playerId - b.playerCtl.playerId)
      .map((e) => ({ choosing: !!e.playerCtl.draft, mods: e.loadout.inventory.flatMap((i) => i.mods ?? []).reduce((n, m) => n + m.stacks, 0) })),
  )
const say = (x) => JSON.stringify(x)
/** Eight times a second, until told to stop. */
const hammer = (page, key) => {
  let on = true
  const done = (async () => {
    while (on) {
      await page.keyboard.down(key)
      await sleep(60)
      await page.keyboard.up(key)
      await sleep(65)
    }
  })()
  return () => {
    on = false
    return done
  }
}
/** The longest a page has gone without a press, ms, as its own clock has it. */
const noteRests = (page) =>
  page.evaluate(() => {
    let last = 0
    window.longestRest = 0
    window.addEventListener('keydown', (e) => {
      if (last) window.longestRest = Math.max(window.longestRest, e.timeStamp - last)
      last = e.timeStamp
    }, true)
  })
const stairs = (host) =>
  host.evaluate(() => {
    world.mission.exitUnlocked = true
    const me = window.__sporefall.self
    for (const at of [me.pos, me.prevPos]) [at.x, at.y] = [world.level.exit.x + 0.5, world.level.exit.y + 0.5]
  })
/** How solid the ring round the card is that a button would take, 0 to 1, and whether the
 * card itself is as bright as ever. */
const ring = (page) =>
  page.evaluate(() => {
    const card = [...document.querySelectorAll('.draft-card')].find((c) => c.style.outline && !/none/.test(c.style.outline))
    if (!card) return
    const { outlineColor, opacity } = getComputedStyle(card)
    return { solid: Number(outlineColor.match(/rgba\(.*, ([\d.]+)\)/)?.[1] ?? 1), card: Number(opacity) }
  })
const cards = (page) => page.locator('.draft-card').first().waitFor({ state: 'visible', timeout: 5000 })

const hammered = async (_, again = 3) => {
  const r = await room({ scale: 1 })
  const before = await hands(r.host)
  await Promise.all([noteRests(r.host), noteRests(r.page)])
  const stop = [hammer(r.host, 'j'), hammer(r.page, 'e')]
  await sleep(1000)
  await stairs(r.host)
  await sleep(3200)
  let now = await hands(r.host)
  const rest = Math.max(...(await Promise.all([r.host, r.page].map((p) => p.evaluate(() => window.longestRest)))))
  if (rest > 400 && again > 0) {
    console.log(`  this machine let go for ${Math.round(rest)} ms, which is a thumb at rest: once more`)
    await Promise.all(stop.map((s) => s()))
    for (const page of [r.host, r.page]) await page.context().close()
    return hammered(_, again - 1)
  }
  check(now.every((p, i) => p.choosing && p.mods === before[i].mods), 'three seconds of hammering, and both are still choosing', say({ before, now }))
  check((await r.host.locator('.draft-card').count()) >= 3 && (await r.page.locator('.draft-card').count()) >= 3, 'both see their cards')
  let rings = await Promise.all([ring(r.host), ring(r.page)])
  check(rings.every((x) => x?.solid > 0.1 && x.solid < 0.5 && x.card === 1), 'the ring is faint on both, and the cards are as bright as ever', say(rings))
  await Promise.all(stop.map((s) => s()))
  await r.host.screenshot({ path: join(OUT, 'hand-rest-host.png') })
  await r.page.screenshot({ path: join(OUT, 'hand-rest-friend.png') })
  await sleep(1000)
  now = await hands(r.host)
  check(now.every((p) => p.choosing), 'they stop to read, and that takes nothing either', say(now))
  rings = await Promise.all([ring(r.host), ring(r.page)])
  check(rings.every((x) => x?.solid === 1 && x.card === 1), 'and now it is lit on both', say(rings))
  await r.host.keyboard.press('j', { delay: 80 })
  await r.page.keyboard.press('e', { delay: 80 })
  await sleep(700)
  now = await hands(r.host)
  check(now.every((p, i) => !p.choosing && p.mods === before[i].mods + 1), 'then one press, one card', say({ before, now }))
}

await playAll({
  hammered,
  // A lit ring is a promise: whoever presses in the very frame it lights up gets the card.
  lit: async () => {
    const r = await room()
    const before = await hands(r.host)
    await Promise.all([r.host.keyboard.down('j'), r.page.keyboard.down('j')])
    await stairs(r.host)
    await Promise.all([cards(r.host), cards(r.page)])
    await sleep(1500)
    await Promise.all([r.host, r.page].map((p, i) => p.screenshot({ path: join(OUT, `hand-rest-faint-p${i + 1}.png`) })))
    const quick = (page, code) =>
      page.evaluate(
        (code) =>
          new Promise((done) => {
            const began = performance.now()
            let ticks = 0
            const look = () => {
              const card = [...document.querySelectorAll('.draft-card')].find((c) => c.style.outline && !/none/.test(c.style.outline))
              ticks++
              if (!card || !/translateY\(-/.test(card.style.transform)) return requestAnimationFrame(look)
              window.dispatchEvent(new KeyboardEvent('keydown', { code, key: code.slice(-1).toLowerCase(), bubbles: true }))
              setTimeout(() => window.dispatchEvent(new KeyboardEvent('keyup', { code, key: code.slice(-1).toLowerCase(), bubbles: true })), 80)
              done({ after: Math.round(performance.now() - began), frames: ticks })
            }
            look()
          }),
        code,
      )
    const both = Promise.all([quick(r.host, 'KeyJ'), quick(r.page, 'KeyE')])
    await Promise.all([r.host.keyboard.up('j'), r.page.keyboard.up('j')])
    const when = await both
    await sleep(700)
    const now = await hands(r.host)
    check(now.every((p, i) => !p.choosing && p.mods === before[i].mods + 1), 'a press in the very frame it lights up takes the card, on both', say({ when, now }))
  },
  still: async () => {
    const r = await room()
    await stairs(r.host)
    await Promise.all([cards(r.host), cards(r.page)])
    await sleep(1200)
    await Promise.all([r.host, r.page].map((p, i) => p.screenshot({ path: join(OUT, `hand-rest-lit-p${i + 1}.png`) })))
    const rings = await Promise.all([ring(r.host), ring(r.page)])
    check(rings.every((x) => x?.solid === 1), 'to a thumb that was still it lights up by itself', say(rings))
  },
  tapped: async () => {
    const r = await room({ scale: 1 })
    const before = await hands(r.host)
    const stop = hammer(r.host, 'j')
    await sleep(500)
    await stairs(r.host)
    await cards(r.host)
    await cards(r.page)
    await r.host.locator('.draft-card').nth(1).tap()
    await r.page.locator('.draft-card').nth(2).tap()
    await sleep(700)
    const now = await hands(r.host)
    await stop()
    check(now.every((p, i) => !p.choosing && p.mods === before[i].mods + 1), 'a finger on a card is an answer at once, with the other thumb still at it', say({ before, now }))
  },
})
