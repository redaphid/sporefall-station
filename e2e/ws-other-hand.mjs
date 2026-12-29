// Bram is at the television tonight, with a controller, over the net. His gun is full, and
// the fifth mod is "stowed". The row of icons under his life wants a finger. The menu,
// which pauses nothing here, has the same row.
//
//   • the find says where: "stowed: swap it in the menu"
//   • Start, up to the row, one icon lifted, another lit, A: the station has it at once,
//     the row shows it, and nothing else his hands do gets out of the menu
//   • the row and the buttons stand on the glass, clear of each other, on five screens
//   • with a host who still has the build from before it (OLD_URL)
//
// `node e2e/ws-other-hand.mjs`; env as in crew.mjs, and OLD_URL (an older build).

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { check, OUT, playAll, room } from './crew.mjs'

const [A, B, START, UP, RIGHT] = [0, 1, 9, 12, 15]
const PAD = () => {
  window.held = new Set()
  const button = (_, i) => ({ pressed: held.has(i), touched: held.has(i), value: held.has(i) ? 1 : 0 })
  navigator.getGamepads = () => [{ id: 'Couch pad (STANDARD GAMEPAD)', index: 0, connected: true, mapping: 'standard', timestamp: performance.now(), axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, button) }, null, null, null]
}
const press = async (page, ...buttons) => {
  for (const b of buttons) {
    await page.evaluate((b) => held.add(b), b)
    await sleep(130)
    await page.evaluate(() => held.clear())
    await sleep(170)
  }
}
const lit = (page) => page.evaluate(() => document.activeElement?.dataset?.i ?? null)
const walkTo = async (page, i) => {
  if ((await lit(page)) === null) await press(page, UP)
  for (let n = 0; n < 8 && (await lit(page)) !== String(i); n++) await press(page, RIGHT)
}
/** What Bram's gun holds, where the station is. */
const gun = (host) =>
  host.evaluate(() => {
    const { inventory, activeSlot } = world.entities.find((e) => e.playerCtl?.playerId === 1).loadout
    return inventory[activeSlot].mods.map((m) => m.id).join(' ')
  })
const load = (host, ids) =>
  host.evaluate((ids) => {
    const { inventory, activeSlot } = world.entities.find((e) => e.playerCtl?.playerId === 1).loadout
    inventory[activeSlot].mods = ids.map((id) => ({ id, stacks: 1 }))
  }, ids)
const menuUp = (page) => page.evaluate(() => !!document.querySelector('.sf-pause')?.checkVisibility())
const swapped = (host, want) => host.waitForFunction((want) => {
  const { inventory, activeSlot } = world.entities.find((e) => e.playerCtl?.playerId === 1).loadout
  return inventory[activeSlot].mods.map((m) => m.id).join(' ') === want
}, want, { timeout: 5000 }).then(() => true, () => false)

const evening = async (name, opts = {}) => {
  const r = await room({ plug: PAD, ...opts })
  const { host, page } = r
  await press(page, RIGHT) // the controller is what he plays with
  await load(host, ['heavy', 'rapid', 'velocity', 'pierce'])
  await sleep(500)
  await host.evaluate(() => {
    const bram = world.entities.find((e) => e.playerCtl?.playerId === 1)
    const find = world.entities.find((e) => e.pickup && e.archetype.startsWith('mod.') && !e.dead)
    find.archetype = 'mod.frost'
    find.pickup = { itemId: 'frost', qty: 1 }
    for (const q of [find.pos, find.prevPos]) if (q) Object.assign(q, bram.pos)
  })
  const told = await page.waitForFunction(() => /stowed/.test(document.querySelector('[data-role=toast]').textContent) && document.querySelector('[data-role=toast]').textContent, null, { timeout: 8000 }).then((h) => h.jsonValue(), () => 'nothing')
  check(told.endsWith('stowed: swap it in the menu'), `${name}: the find says where`, told)
  await page.screenshot({ path: join(OUT, `other-hand-${name}-find.png`) })
  await press(page, START)
  await sleep(900)
  check(await menuUp(page), 'Start opens the menu')
  return r
}

await playAll({
  'the other hand': async () => {
    const { host, page } = await evening('new')
    const rows = await page.evaluate(() => document.querySelectorAll('.sf-pause__strip button[data-i]').length)
    check(rows === 5, 'with the row of icons', rows)
    for (const [width, height] of [[1280, 720], [852, 393], [667, 375], [568, 320], [740, 360]]) {
      await page.setViewportSize({ width, height })
      await sleep(600)
      const bad = await page.evaluate(() => {
        const boxes = [...document.querySelectorAll('.sf-pause__strip, .sf-pause__title, .sf-pause__row button, .sf-pause__room, .sf-pause__card')].filter((e) => e.checkVisibility()).map((e) => [e.className.split(' ').at(-1), e.getBoundingClientRect()])
        const out = boxes.filter(([, r]) => r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5).map(([n]) => `${n} off the glass`)
        for (const [i, [n, a]] of boxes.entries()) for (const [m, b] of boxes.slice(i + 1)) if (a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1) out.push(`${n} over ${m}`)
        return boxes.some(([n]) => n === 'sf-pause__strip') ? out : ['no row']
      })
      check(bad.length === 0, `${width}x${height}: the row, the card and the buttons each have their place`, bad.join(', '))
      await page.screenshot({ path: join(OUT, `other-hand-${width}.png`) })
    }
    const at = () => host.evaluate(() => ({ ...world.entities.find((e) => e.playerCtl?.playerId === 1).pos }))
    const stood = await at()
    await walkTo(page, 4)
    await press(page, A)
    await page.screenshot({ path: join(OUT, 'other-hand-lifted.png') })
    await press(page, RIGHT, A)
    check(await swapped(host, 'frost rapid velocity pierce heavy'), 'one lifted, one lit, A: the station has it', await gun(host))
    await sleep(500)
    check(await menuUp(page), 'and the menu is still up')
    const first = await page.evaluate(() => document.querySelector('.sf-pause__strip button[data-i="0"]').title)
    check(/Cryo/.test(first), 'where the row shows it', first)
    await page.screenshot({ path: join(OUT, 'other-hand-done.png') })
    const now = await at()
    check(Math.hypot(now.x - stood.x, now.y - stood.y) < 0.01, 'and he has not moved')
    await press(page, B)
    await sleep(400)
    check(!(await menuUp(page)) && (await gun(host)) === 'frost rapid velocity pierce heavy', 'the menu is closed, and it is as he left it', await gun(host))
  },
  ...(process.env.OLD_URL
    ? {
        'an older host': async () => {
          const { host, page } = await evening('old', { hostSite: process.env.OLD_URL })
          await walkTo(page, 4)
          await press(page, A, RIGHT, A)
          check(await swapped(host, 'frost rapid velocity pierce heavy'), 'a host with the build from before makes the swap too', await gun(host))
        },
      }
    : {}),
})
