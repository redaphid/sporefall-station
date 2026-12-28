// The button that closes the menu must not also choose a card. In real pages, with a
// scripted controller each:
//   • on one sofa: the station stops, and A on Resume, B, and Start each bring it back
//     with all the cards still up; the next A takes one
//   • with a friend on another phone: the menu lies over a game that goes on, and the
//     same three close it and take nothing
//   • whatever else lies over the game and is closed by a press: "Run it back" in the menu
//     and on the last screen, the settings with the keyboard, a thumb on the glass that
//     stays where a card or SHOOT comes to lie
//
//   [BASE_URL=http://127.0.0.1:4173] node e2e/pause-takes-no-card.mjs
// Screenshots land in $E2E_OUT/pause-takes-no-card/ (default e2e/output).

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'

const BASE = (process.env.BASE_URL ?? 'http://127.0.0.1:4173').replace(/\/$/, '')
const OUT = join(process.env.E2E_OUT ?? 'e2e/output', 'pause-takes-no-card')
mkdirSync(OUT, { recursive: true })
const [A, B, START] = [0, 1, 9]
let failures = 0
const check = (ok, what, saw) => {
  if (!ok) failures++
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}: ${JSON.stringify(saw)}`)
}

const PADS = () => {
  const held = [new Set(), new Set()]
  let there = 0
  window.pads = { plug: (n) => void (there = n), down: (i, b) => void held[i].add(b), up: (i, b) => void held[i].delete(b) }
  const pad = (i) => ({
    index: i,
    id: `Scripted pad ${i} (STANDARD GAMEPAD Vendor: 045e Product: 028e)`,
    connected: true,
    mapping: 'standard',
    timestamp: performance.now(),
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, (_, b) => ({ pressed: held[i].has(b), touched: held[i].has(b), value: held[i].has(b) ? 1 : 0 })),
  })
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [0, 1, 2, 3].map((i) => (i < there ? pad(i) : null)) })
  window.menu = () => {
    const el = document.querySelector('[data-role="pause-menu"]')?.firstElementChild
    return !!el && el.offsetParent !== null
  }
  window.hands = () => world.entities.filter((e) => e.playerCtl).map((e) => e.playerCtl.draft?.offer.length ?? 0)
}

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME, ...(/^https:/.test(BASE) && process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY } } : {}) })
/** Until the page has looked a few times more: on a slow machine a press can come and go between two looks. */
const seen = (page) => page.evaluate(() => new Promise((done) => {
  let left = 5
  const look = () => (left-- ? requestAnimationFrame(look) : done())
  look()
}))
const tap = async (page, i, b, hold = 150) => {
  await page.evaluate(([i, b]) => pads.down(i, b), [i, b])
  await page.waitForTimeout(hold)
  await seen(page)
  await page.evaluate(([i, b]) => pads.up(i, b), [i, b])
  await seen(page)
  await page.waitForTimeout(150)
}
const saw = (page) => page.evaluate(() => ({ menu: menu(), hands: hands(), tick: world.tick }))
/** Up with the menu, and away again with `b`, held a good while. */
const upAndAway = async (page, who, b) => {
  await tap(page, who, START)
  await page.waitForFunction(() => menu(), null, { timeout: 4000 }).catch(() => {})
  await page.waitForTimeout(700)
  const up = await saw(page)
  await tap(page, who, b, 500)
  await page.waitForTimeout(300)
  return { up, after: await saw(page) }
}
const closers = [['A on Resume', A], ['B', B], ['Start', START]]

console.log('on one sofa')
for (const [name, b] of closers) {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.addInitScript(PADS)
  await page.goto(`${BASE}/?mode=solo&seed=7`)
  await page.waitForFunction(() => window.world?.tick > 20, null, { timeout: 60000 })
  await page.evaluate(() => pads.plug(2))
  for (const i of [0, 1]) await tap(page, i, A)
  await page.waitForFunction(() => hands().length === 2, null, { timeout: 4000 }).catch(() => {})
  await page.waitForTimeout(900)
  const { up, after } = await upAndAway(page, 1, b)
  check(up.menu && up.hands.join() === '3,3' && !after.menu && after.tick > up.tick && after.hands.join() === '3,3', `${name}: the station goes on, and nobody has picked`, { up, after })
  await page.screenshot({ path: join(OUT, `sofa-${name.split(' ')[0].toLowerCase()}.png`) })
  await tap(page, 1, A)
  check((await saw(page)).hands.join() === '3,0', 'and the next A takes a card, for the one who pressed it', (await saw(page)).hands)
  check(!errors.length, 'no errors', errors)
  await page.context().close()
}

console.log('with a friend on another phone')
{
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } })
  const [host, friend] = [await context.newPage(), await context.newPage()]
  for (const p of [host, friend]) await p.addInitScript(PADS)
  await host.goto(`${BASE}/?transport=tabs&mode=host&name=Odile`)
  await host.getByRole('button', { name: 'Start game' }).waitFor()
  await friend.goto(`${BASE}/?transport=tabs&mode=join&name=Bram`)
  await host.waitForFunction(() => document.querySelectorAll('#players > *').length === 2, null, { timeout: 30000 })
  await host.waitForTimeout(2000)
  await host.getByRole('button', { name: 'Start game' }).click()
  for (const p of [host, friend]) await p.waitForFunction(() => window.world?.tick > 20, null, { timeout: 60000 })
  // Twenty seconds and a hand chooses for itself. Here it waits.
  await host.evaluate(() => {
    for (const e of world.entities) if (e.playerCtl?.draft) e.playerCtl.draft.until = 1e6
  })
  for (const [who, page, me] of [['the host', host, 0], ['the friend', friend, 1]]) {
    await page.bringToFront()
    await page.evaluate(() => pads.plug(1))
    await tap(page, 0, A)
    await page.waitForTimeout(900)
    for (const [name, b] of closers) {
      const { up, after } = await upAndAway(page, 0, b)
      check(up.menu && !after.menu && after.tick > up.tick && up.hands[me] === 3 && after.hands[me] === 3, `${who}, ${name}: the menu is gone and the cards are not`, { up, after })
    }
    await page.screenshot({ path: join(OUT, `${who.replace(' ', '-')}.png`) })
    await tap(page, 0, A)
    await page.waitForFunction((me) => !hands()[me], me, { timeout: 4000 }).catch(() => {}) // a friend's choice goes there and back
    const { hands } = await saw(page)
    check(hands[me] === 0, `${who}: and the next A takes one`, hands)
  }
  await context.close()
}

/** A run by itself at `query`, and how many shots player one has fired in it. */
const alone = async (query, { touch = false, width = 1280, height = 720, left = false } = {}) => {
  const page = await (await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch })).newPage()
  if (left) await page.addInitScript(() => localStorage.setItem('sporefall.settings', '{"leftHanded":true}'))
  await page.addInitScript(PADS)
  await page.goto(`${BASE}/?mode=solo&seed=7${query}`)
  await page.waitForFunction(() => window.world?.tick > 30, null, { timeout: 60000 })
  await page.waitForTimeout(800)
  await page.evaluate(() => {
    const fired = new Set()
    window.fired = () => fired.size
    setInterval(() => {
      const me = world.entities.find((e) => e.playerCtl)
      for (const e of world.entities) if (e.projectile && e.projectile.ownerId === me?.id) fired.add(e.id)
    }, 5)
  })
  return page
}
const did = (page) => page.evaluate(() => ({ menu: menu(), settings: getComputedStyle(document.querySelector('.sf-settings')).display !== 'none', cards: hands()[0] ?? null, shots: fired(), tick: world.tick }))
const GUN = '&scenario=armed&floor=3&draft=off'

console.log('Run it back')
for (const where of ['in the menu', 'on the last screen']) {
  const page = await alone('')
  await page.evaluate(() => pads.plug(1))
  await tap(page, 0, A)
  if (where === 'in the menu') {
    await tap(page, 0, START)
    await page.waitForTimeout(500)
    await page.getByRole('button', { name: 'Run it back' }).last().focus()
    await page.waitForTimeout(200)
    await tap(page, 0, A) // it asks once more
    await page.waitForTimeout(300)
  } else {
    await page.evaluate(() => {
      const me = world.entities.find((e) => e.playerCtl)
      world.revivesLeft = 0
      Object.assign(me, { dead: true, health: { ...me.health, hp: 0 } })
    })
    await page.waitForTimeout(2500)
  }
  const { tick } = await did(page)
  await page.evaluate(() => (window.last = world))
  await page.evaluate((b) => pads.down(0, b), A)
  await page.waitForTimeout(2500)
  const after = await did(page)
  check(!after.menu && after.cards === 3 && after.shots === 0 && (await page.evaluate(() => world !== last)), `${where}, A held for two seconds: a new run with all its cards`, { tick, after })
  await page.context().close()
}

console.log('the settings, with the keyboard')
for (const [name, query, cards] of [['cards up', '', 3], ['gun in hand', GUN, 0]]) {
  const page = await alone(query)
  await page.click('button[aria-label="Settings"]')
  await page.focus('[data-role="settings-close"]')
  const open = await did(page)
  await page.keyboard.press('Space', { delay: 250 })
  await page.waitForTimeout(400)
  const shut = await did(page)
  check(open.settings && !shut.settings && shut.shots === 0 && shut.cards === cards, `${name}: Space on Close closes them, and that is all`, shut)
  for (let i = 0; i < 2; i++) await page.click('button[aria-label="Settings"]')
  await page.keyboard.press('Space', { delay: 250 })
  await page.waitForTimeout(400)
  const after = await did(page)
  check(!after.settings && (cards ? after.cards === 0 : after.shots > 0), `${name}: opened and shut with the mouse, the next Space is the game's`, after)
  await page.context().close()
}

console.log('a thumb on the glass')
for (const [name, query, cards, left] of [['cards up', '', 3], ['gun in hand', GUN, 0], ['cards up, left-handed', '', 3, true], ['gun in hand, left-handed', GUN, 0, true]]) {
  const page = await alone(query, { touch: true, width: 852, height: 393, left })
  const cdp = await page.context().newCDPSession(page)
  const touch = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
  const middle = async (role, name) => {
    const b = await page.getByRole(role, { name }).boundingBox()
    return { x: b.x + b.width / 2, y: b.y + b.height / 2, id: 1 }
  }
  const pause = await middle('button', 'Pause')
  await touch('touchStart', pause)
  await touch('touchEnd')
  await page.waitForTimeout(500)
  const resume = await middle('button', 'Resume')
  const other = { x: left ? 84 : 768, y: 300, id: 2 }
  await touch('touchStart', resume)
  await page.waitForTimeout(500)
  const on = await did(page)
  await touch('touchEnd')
  await page.waitForTimeout(500)
  const off = await did(page)
  check(on.menu && !off.menu && off.shots === 0 && off.cards === cards, `${name}: Resume waits for the thumb to go, and nothing is left under it`, { on, off })
  // The other thumb already lies where SHOOT will be, and the first one closes the menu.
  await touch('touchStart', pause)
  await touch('touchEnd')
  await page.waitForTimeout(500)
  await touch('touchStart', other)
  await page.waitForTimeout(200)
  await page.getByRole('button', { name: 'Resume' }).evaluate((b) => b.click())
  await page.waitForTimeout(700)
  const both = await did(page)
  await touch('touchEnd')
  check(!both.menu && both.shots === 0 && both.cards === cards, `${name}: nor under the thumb that waited`, both)
  await page.context().close()
}

await browser.close()
console.log(failures ? `${failures} FAILED` : 'all good')
process.exit(failures ? 1 : 0)
