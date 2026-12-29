// "Where have you been?" "Dead." Odile hosts, Bram is in it with two mods and a hundred
// and one scrip. He dies for good; then she finds the lift.
//
//   • his card says what brings him back and what it costs, whole, on every size of phone
//   • over her shoulder the bar says for how long he sits there
//   • the lift opens: he stands beside her with the starting gun, no scrip, and a hand of
//     cards; he takes one and walks, on his own phone and on hers
//   • on one TV with two controllers: the same, and the corner says it by name
//
//   E2E_CHROMIUM=... [BASE_URL=https://.../betas/<name>] node e2e/back-on-the-next-floor.mjs

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { BASE, check, OUT, phone, playAll, room, seen } from './crew.mjs'

const SIZES = [[1280, 720], [852, 393], [740, 360], [568, 320]]
const text = (page, sel) =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel)
    return el?.getClientRects().length ? el.textContent : ''
  }, sel)
const until = async (what, look, ok, ms = 30000) => {
  let got
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(60)) if (ok((got = await look()))) return got
  throw new Error(`waited for ${what}: ${JSON.stringify(got)}`)
}
const lift = (page) =>
  page.evaluate(() => {
    world.mission.complete = world.mission.exitUnlocked = true
    const e = world.entities.find((p) => p.playerCtl)
    e.pos = { x: world.level.exit.x + 0.5, y: world.level.exit.y + 0.5 }
  })
/** Is `sel` on the glass, all of it, with its words not cut and nothing of ours over it? */
// The card dims the thumb's buttons and lies on top of them, as it always has.
const whole = (page, sel) =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel)
    const r = el.getBoundingClientRect()
    if (r.left < 0 || r.top < 0 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) return `off the glass: ${JSON.stringify(r)}`
    if (el.scrollWidth > el.clientWidth + 1) return 'its words are cut'
    for (const other of document.querySelectorAll('[data-hud-box],button')) {
      if (other === el || other.contains(el) || el.contains(other) || !other.getClientRects().length || getComputedStyle(other).visibility === 'hidden') continue
      if (sel === '#stats' && /^(Grenade|THROW|ROLL|USE)$/.test(other.textContent)) continue
      const o = other.getBoundingClientRect()
      if (o.width && r.left < o.right - 0.5 && o.left < r.right - 0.5 && r.top < o.bottom - 0.5 && o.top < r.bottom - 0.5) return `on ${other.dataset.role ?? other.textContent}`
    }
    return ''
  }, sel)
const everySize = async (page, name, sel) => {
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height })
    await sleep(350)
    const bad = await whole(page, sel)
    await page.screenshot({ path: join(OUT, `back-${name}-${width}x${height}.png`) })
    check(!bad, `${name}, ${width}x${height}: all of it can be read`, bad)
  }
  await page.setViewportSize({ width: 740, height: 360 })
}

await playAll({
  phones: async () => {
    const { host, page: bram, old } = await room({ film: 'back' })
    check(old.scrip === 101 && old.mods === 1, 'Bram has things to lose', JSON.stringify(old))
    const die = () =>
      host.evaluate(() => {
        world.revivesLeft = 0
        world.entities.find((e) => e.playerCtl?.playerId === 1).dead = true
      })
    await die()
    const said = await until('the card', () => text(bram, '#stats'), (t) => /come back|revive/.test(t))
    check(said === 'You come back on the next floor, minus guns and scrip', 'the card says what brings him back', said)
    // It stays for three seconds, or for as long as it has asked something.
    const menu = bram.getByRole('button', { name: 'Main menu' })
    await menu.focus()
    await menu.tap()
    await everySize(bram, 'card', '#stats')
    await bram.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.dataset.armed !== undefined)?.dispatchEvent(new Event('blur')))
    const line = await until('the seat', () => text(bram, '[data-role=seat-line]'), (t) => t === 'Back on the next floor')
    check(!!line && /P1/.test(await text(bram, '[data-role=seat-who]')), 'then he looks over her shoulder, and reads for how long')
    await everySize(bram, 'seat', '[data-role=seat-line]')

    await lift(host)
    const now = await until('Bram on floor 2', () => seen(bram), (s) => s?.id === old.id && s.scrip === 0)
    check(now.mods === 0, 'the starting gun, and nothing on it', JSON.stringify(now))
    await host.evaluate(() => world.entities.forEach((e) => e.ai && (e.dead = true)))
    await sleep(1500)
    check(!(await text(bram, '[data-role=seat-bar]')) && !(await text(bram, '#headline')), 'nothing left of the seat or the card')
    const hands = await host.evaluate(() => world.entities.filter((e) => e.playerCtl).map((e) => [e.playerCtl.playerId, e.playerCtl.draft?.offer.join()]))
    check(hands.length === 2 && !!hands[0][1] && hands[0][1] === hands[1][1], 'the same three cards for both', JSON.stringify(hands))
    await bram.screenshot({ path: join(OUT, 'back-floor2-bram.png') })
    await host.screenshot({ path: join(OUT, 'back-floor2-odile.png') })
    await host.evaluate(() => world.entities.forEach((e) => e.playerCtl && delete e.playerCtl.draft))
    await sleep(900)
    const at = () => host.evaluate(() => ({ ...world.entities.find((e) => e.playerCtl?.playerId === 1).pos }))
    const from = await at()
    for (const key of ['KeyD', 'KeyS', 'KeyA', 'KeyW']) {
      await bram.keyboard.down(key)
      await sleep(1500)
      await bram.keyboard.up(key)
      const to = await at()
      if (Math.hypot(to.x - from.x, to.y - from.y) > 0.4) break
    }
    const to = await at()
    check(Math.hypot(to.x - from.x, to.y - from.y) > 0.4, 'he walks, and she sees it', JSON.stringify([from, to]))
    await bram.screenshot({ path: join(OUT, 'back-walks-bram.png') })
  },

  sofa: async () => {
    const page = await (await phone('Odile')).ctx.newPage()
    await page.addInitScript(() => {
      const held = [new Set(), new Set()]
      window.hold = (i, b, down) => held[i][down ? 'add' : 'delete'](b)
      const pad = (index) => ({ id: `Couch pad ${index} (STANDARD GAMEPAD Vendor: 045e Product: 028e)`, index, connected: true, mapping: 'standard', timestamp: performance.now(), axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, b) => ({ pressed: held[index].has(b), touched: held[index].has(b), value: held[index].has(b) ? 1 : 0 })) })
      Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad(0), pad(1), null, null] })
    })
    const pressA = async (i) => {
      for (const on of [true, false]) {
        await page.evaluate(([i, on]) => window.hold(i, 0, on), [i, on])
        await sleep(300)
      }
    }
    await page.goto(`${BASE}/?mode=solo&seed=3&draft=off&debug`)
    await page.waitForFunction(() => window.world?.tick > 30, null, { timeout: 60000 })
    await pressA(0)
    await pressA(1)
    await page.waitForFunction(() => world.entities.filter((e) => e.playerCtl).length === 2, null, { timeout: 20000 })
    await page.evaluate(() => {
      for (const e of world.entities) {
        if (e.ai) e.dead = true
        if (e.playerCtl) e.playerCtl.cash = 50
      }
      world.revivesLeft = 0
      world.entities.find((e) => e.playerCtl?.playerId === 1).dead = true
    })
    const plate = () => page.evaluate(() => document.querySelector('#stage')?.innerText.replace(/\s+/g, ' ') ?? '')
    const said = await until('the plate', plate, (t) => /P2 is out/.test(t))
    check(/P2 is out Back on the next floor/.test(said), 'their plate says so by name', said.slice(0, 300))
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height })
      await sleep(350)
      await page.screenshot({ path: join(OUT, `back-sofa-${width}x${height}.png`) })
    }
    await lift(page)
    await page.waitForFunction(() => world.floor === 2, null, { timeout: 20000 })
    await sleep(1500)
    const both = await page.evaluate(() => world.entities.filter((e) => e.playerCtl).map((e) => [e.playerCtl.playerId, e.playerCtl.cash]))
    check(JSON.stringify(both) === '[[0,50],[1,0]]', 'both on the next floor, and one of them poor', JSON.stringify(both))
    await page.screenshot({ path: join(OUT, 'back-sofa-floor2.png') })
  },
})
