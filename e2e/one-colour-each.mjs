/**
 * Eight people, one colour each, everywhere they are shown: the lobby's list, the
 * cards, the arrows at the edge and the rings at their feet. Reads the colours
 * off the page and fails if a friend's arrow, card or name is in anybody else's,
 * or in the goal's gold. The lobby holds eight real pages; for the arrows and the
 * rings seven stand-ins are put on the floor, since eight worlds at once is more
 * than one machine will draw.
 *
 *   BASE_URL=http://127.0.0.1:4173 node e2e/one-colour-each.mjs
 *
 * TAG names the pictures (default "now"). E2E_CHROMIUM or PW_CHROME: a browser
 * already on the box.
 */
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import { BASE, OUT } from './lib.mjs'

const TAG = process.env.TAG ?? 'now'
const ROOM = `colours-${process.pid}`
const browser = await chromium.launch({
  executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
})
const context = await browser.newContext({ viewport: { width: 740, height: 360 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
let failed = 0
const check = (ok, what, got = '') => {
  if (!ok) failed++
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : ` (${got})`}`)
}
const open = async (query) => {
  const page = await context.newPage()
  page.on('pageerror', (e) => check(false, 'no page errors', e))
  await page.goto(`${BASE}/?transport=tabs&room=${ROOM}&${query}`, { waitUntil: 'load' })
  return page
}
const shot = (page, name) => page.screenshot({ path: join(OUT, `colours-${TAG}-${name}.png`) })
const hex = (css) => `#${(css.match(/\d+/g) ?? []).slice(0, 3).map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`

const host = await open('mode=host&debug&seed=424242&name=Odile')
await host.getByRole('button', { name: 'Start game' }).waitFor()
const guests = []
for (const name of ['Bram', 'Cleo', 'Dov', 'Esk', 'Fenn', 'Gale', 'Hode']) {
  guests.push(await open(`mode=join&name=${name}`))
  await host.waitForFunction((n) => document.querySelectorAll('#players > div').length > n, guests.length, { timeout: 60_000 })
}
await sleep(300)
await shot(host, 'lobby')
const lobby = (await host.locator('#players > div').evaluateAll((rows) => rows.map((r) => getComputedStyle(r.querySelector('b') ?? r).color))).map(hex)
check(new Set(lobby).size === 8, 'eight names, eight colours', lobby)

for (const g of guests.splice(2)) await g.close()
await host.waitForFunction(() => document.querySelectorAll('#players > div').length === 3, null, { timeout: 60_000 })
await host.getByRole('button', { name: 'Start game' }).tap()
const cards = {}
const frames = []
for (const [who, page] of [['P1', host], ['P2', guests[0]], ['P3', guests[1]]]) {
  await page.waitForFunction(() => document.querySelector('.draft-card span'), null, { timeout: 60_000 })
  await sleep(300)
  await shot(page, `cards-${who}`)
  const [chip, name, outline] = await page.evaluate(() => {
    const chip = [...document.querySelectorAll('.draft-card span')].find((s) => /^P\d$/.test(s.textContent))
    return [getComputedStyle(chip).backgroundColor, chip.textContent, getComputedStyle(chip.closest('.draft-card')).outlineColor]
  })
  cards[name] = [hex(chip)]
  frames.push(hex(outline))
}
for (const g of guests) await g.close()
await host.locator('.draft-card').first().tap()
await host.waitForFunction(() => !document.querySelector('.draft-card'), null, { timeout: 60_000 })

/** Seven stand-ins, set down by `where(slot, me)`, everything that bites gone. */
const crew = (where) =>
  host.evaluate((src) => {
    const w = window.world
    const at = new Function(`return ${src}`)()
    const me = w.entities.find((e) => e.playerCtl?.playerId === 0)
    for (const e of [...w.entities]) if (e.ai || (e.playerCtl && e !== me)) window.sporefall.verb(`kill ${e.id}`)
    w.entities = w.entities.filter((e) => !e.playerCtl || e === me)
    me.health.hp = me.health.max
    for (let slot = 1; slot < 8; slot++) {
      const e = structuredClone(me)
      e.id = 9000 + slot
      e.playerCtl.playerId = slot
      Object.assign(e.pos, at(slot, me.pos))
      e.prevPos = { ...e.pos }
      w.entities.push(e)
      w.byId.set(e.id, e)
    }
  }, where.toString())
const arrows = {}
let goal = ''
await crew((slot, me) => ({ x: me.x + 26 * Math.cos((slot * Math.PI) / 4), y: me.y + 26 * Math.sin((slot * Math.PI) / 4) }))
await sleep(700)
await shot(host, 'arrows')
for (const [text, colour] of await host.evaluate(() =>
  [...document.querySelectorAll('div')].filter((e) => !e.children.length && /^(P\d|🎯).* · ?\d*|^🎯 \d+m/.test(e.textContent) && e.getClientRects().length).map((e) => [e.textContent, getComputedStyle(e).color]),
)) {
  if (text.startsWith('🎯')) goal = hex(colour)
  else arrows[text.slice(0, 2)] = hex(colour)
}
check(Object.keys(arrows).length >= 3, 'friends far off have arrows', JSON.stringify(arrows))
check(/^#/.test(goal) && !Object.values(arrows).includes(goal), 'the goal’s arrow is nobody’s', `${goal} ${JSON.stringify(arrows)}`)
for (const [who, colour] of Object.entries(arrows)) check(colour === lobby[who[1] - 1], `${who}: the arrow is the colour the lobby gave`, `${colour}, ${lobby[who[1] - 1]}`)
for (const [who, both] of Object.entries(cards)) check(both.every((c) => c === lobby[who[1] - 1]), `${who}: so is the tag on the cards`, `${both}, ${lobby[who[1] - 1]}`)
check(new Set(frames).size === 1, 'each at their own screen: one frame for all, the menu’s', frames)

for (const [floor, x, y] of [['water', 9.5, 53.5], ['wood', 8.5, 49.1]]) {
  await host.evaluate(([x, y]) => window.sporefall.verb(`teleport ${window.world.entities.find((e) => e.playerCtl?.playerId === 0).id} ${x} ${y}`), [x, y])
  await crew((slot, me) => ({ x: me.x + (slot < 4 ? slot - 4 : slot - 3) * 0.8, y: me.y }))
  await sleep(900)
  await shot(host, `rings-${floor}`)
}
await browser.close()
console.log(failed ? `${failed} FAILED` : 'one colour each')
process.exit(failed ? 1 : 0)
