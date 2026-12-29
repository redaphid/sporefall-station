// THE PAUSE MENU FITS THE PHONE IN YOUR HAND. Only a browser knows what a flex
// column does when it runs out of height: this one kept its six buttons and gave
// the gun's card what was left, a strip too thin to print a name on.
//
// Per screen (phones, a notch, a phone held upright with the turned stage, a
// desktop) and per state (a bare gun, four mods, all of them, a run-ender armed
// with its long label, a share link up, a boss and a floor modifier):
//   • every button is on screen, is what a thumb at its middle hits, and is
//     big enough for one
//   • the title, the gun's card, the wand strip and the buttons keep off each
//     other and off the mission chip, which stays in reach
//   • nothing of the HUD is painted over any of them
//   • a button that asks "Press again" asks where it stands: none of them moves for it
//   • the row that says which button does what is there for keys and controllers, not
//     for thumbs, and gives way on the lowest phone
//   • the card opens on the gun's name, and a finger brings up its last line
// and the start menu's scenario list, the longest there is, follows a finger too.
//
// Run: ./e2e/run-pause-room.sh   (own port + own-server verification)
// Screenshots land in $E2E_OUT/pause-room/.

import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { PADS } from './pads.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4983'
const OUT = join(process.env.E2E_OUT ?? 'e2e/output', 'pause-room')
mkdirSync(OUT, { recursive: true })

const phone = { hasTouch: true, isMobile: true, deviceScaleFactor: 2 }
const SCREENS = [
  { label: 'phone-568x320', viewport: { width: 568, height: 320 }, ...phone },
  { label: 'phone-667x375', viewport: { width: 667, height: 375 }, ...phone },
  { label: 'phone-740x360', viewport: { width: 740, height: 360 }, ...phone },
  { label: 'phone-844x390-notch', viewport: { width: 844, height: 390 }, ...phone, safe: { left: 47, right: 47, bottom: 21 } },
  { label: 'portrait-360x740-turned', viewport: { width: 360, height: 740 }, ...phone },
  { label: 'tablet-1024x768', viewport: { width: 1024, height: 768 }, ...phone },
  { label: 'desktop-1280x720', viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2, row: /^WASD walk .* E use$/ },
  { label: 'controller-568x320', viewport: { width: 568, height: 320 }, ...phone, pad: true },
  { label: 'controller-667x375', viewport: { width: 667, height: 375 }, ...phone, pad: true, row: /^A shoot .* B use$/ },
  { label: 'controller-852x393', viewport: { width: 852, height: 393 }, ...phone, pad: true, row: /^A shoot .* B use$/ },
]
const only = process.env.ONLY
const MODS = ['overload', 'rapid', 'frost', 'incendiary', 'shock', 'bounce', 'homing', 'explosive', 'split', 'splinterShot', 'lifesteal', 'detonator']

const failures = []
const report = (what, bad) => {
  if (bad.length) failures.push(what)
  console[bad.length ? 'error' : 'log'](`  ${bad.length ? 'FAIL' : 'ok'} — ${what}${bad.length ? `: ${[...new Set(bad)].join('; ')}` : ''}`)
}

/** Everything wrong with the menu as it stands. Runs in the page. */
const faults = () => {
  const bad = []
  const el = (q) => document.querySelector(q)
  const menu = el('[data-role="pause-menu"]') ?? el('[data-role="pause-title"]').parentElement
  const card = menu.querySelector('.sf-pause__card') ?? menu.children[1]
  const parts = {
    title: el('[data-role="pause-title"]'),
    card,
    strip: menu.querySelector('[data-role="mod-sequence"]'),
    chip: el('[data-mission-chip]'),
  }
  const buttons = [...menu.querySelectorAll('button:not([data-i])')].filter((b) => b.getClientRects().length > 0)
  if (buttons.length < 6) return [`the menu is not up: ${buttons.length} buttons`]
  for (const b of buttons) parts[b.textContent] = b
  const link = menu.querySelector('[data-role="share-url"]')
  if (link) parts.link = link
  const keys = menu.querySelector('[data-role="pause-keys"]')
  if (keys?.getClientRects().length) parts.keys = keys
  // Words under the buttons (a long refusal, an old link, the row of keys) are more than
  // the smallest phone holds: they, and only they, may wait below, if the column scrolls to them.
  const column = menu.querySelector('.sf-pause__side')
  const last = column && [...column.children].findLast((e) => e.getClientRects().length > 0)
  if (last && column.scrollHeight > column.clientHeight + 1) {
    delete parts.link
    delete parts.keys
    last.scrollIntoView({ block: 'end', inline: 'end' })
    const [l, c] = [last.getBoundingClientRect(), column.getBoundingClientRect()]
    if (l.left < c.left - 1 || l.top < c.top - 1 || l.right > c.right + 1 || l.bottom > c.bottom + 1) bad.push('what is under the buttons cannot be scrolled to')
    column.scrollTop = 0
  }
  const boxes = Object.entries(parts)
    .map(([name, e]) => [name, e, e?.getBoundingClientRect()])
    .filter(([, , r]) => r && r.width > 0 && r.height > 0)

  // Paint order, not reach: let every layer answer, the ones a tap goes through too.
  const all = document.createElement('style')
  all.textContent = '*{pointer-events:auto!important}'
  const onTop = (x, y) => document.elementFromPoint(x, y)
  // Layers are mostly glass: only what puts something on it counts.
  const painted = (e) => {
    const c = getComputedStyle(e)
    return [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim()) || !/^rgba\(.*, 0\)$/.test(c.backgroundColor) ||
      parseFloat(c.borderTopWidth) > 0 || ['IMG', 'CANVAS', 'svg'].includes(e.tagName)
  }
  for (const [name, e, r] of boxes) {
    if (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) bad.push(`"${name}" runs off the screen`)
    if (e.tagName === 'BUTTON' && name !== 'chip') {
      if (Math.min(r.width, r.height) < 40) bad.push(`"${name}" is ${Math.round(r.width)}x${Math.round(r.height)}`)
      if (e.scrollWidth > e.clientWidth + 1) bad.push(`"${name}" does not hold its label`)
    }
    if (e.tagName === 'BUTTON') {
      const hit = onTop((r.left + r.right) / 2, (r.top + r.bottom) / 2)
      if (!hit || !e.contains(hit)) bad.push(`a tap on "${name}" hits ${hit?.dataset?.role || hit?.textContent?.slice(0, 20) || 'nothing'}`)
    }
  }
  document.head.append(all)
  for (const [name, e, r] of boxes) {
    if (name === 'chip') continue
    for (let i = 1; i < 12; i++) for (let j = 1; j < 6; j++) {
      const hits = document.elementsFromPoint(r.left + (r.width * i) / 12, r.top + (r.height * j) / 6)
      const first = hits.findIndex((h) => menu.contains(h))
      for (const h of hits.slice(0, first).filter(painted)) bad.push(`"${name}" is under ${h.closest('[data-role]')?.dataset.role || h.textContent.slice(0, 20) || h.className}`)
      // `e` may be glass between its letters, but never behind a neighbour.
      const hit = hits[first]
      if (hit && !e.contains(hit) && !hit.contains(e)) bad.push(`"${name}" is behind another part`)
    }
  }
  all.remove()
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const [[a, , p], [b, , q]] = [boxes[i], boxes[j]]
    const over = Math.min(Math.min(p.right, q.right) - Math.max(p.left, q.left), Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top))
    if (over > 1) bad.push(`"${a}" lies on "${b}"`)
  }
  const name = [...card.querySelectorAll('div')].find((d) => d.children.length === 0 && d.textContent === 'Rivet Driver')
  const [n, c] = [name.getBoundingClientRect(), card.getBoundingClientRect()]
  if (n.left < c.left - 0.5 || n.top < c.top - 0.5 || n.right > c.right + 0.5 || n.bottom > c.bottom + 0.5) bad.push('the card does not show the name of the gun')
  return bad
}

/** One finger, up for whoever holds the phone: across the glass when the stage is turned. */
const swipeUp = async (cdp, at, turned) => {
  const to = (k) => [{ x: at.x + (turned ? 6 * k : 0), y: at.y - (turned ? 0 : 6 * k) }]
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: to(0) })
  for (let k = 1; k <= 8; k++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: to(k) })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

/** A finger drags the card up until it stops: is its last line in sight? */
const readToTheEnd = async (page, touch) => {
  const spot = () =>
    page.evaluate(() => {
      const card = document.querySelector('.sf-pause__card') ?? document.querySelector('[data-role="pause-title"]').parentElement.children[1]
      const c = card.getBoundingClientRect()
      let end = card
      // Not the mark that says it goes on: that is gone once it has all been read.
      const under = (e) => [...e.children].findLast((k) => k.dataset.role !== 'read-on')
      while (under(end)) end = under(end)
      const l = end.getBoundingClientRect()
      const turned = innerHeight > innerWidth
      return {
        x: (c.left + c.right) / 2, y: (c.top + c.bottom) / 2, turned,
        seen: l.left >= c.left - 1 && l.top >= c.top - 1 && l.right <= c.right + 1 && l.bottom <= c.bottom + 1,
      }
    })
  let at = await spot()
  if (at.seen) return []
  const cdp = touch ? await page.context().newCDPSession(page) : null
  for (let i = 0; i < 30 && !at.seen; i++) {
    if (cdp) await swipeUp(cdp, at, at.turned)
    else {
      await page.mouse.move(at.x, at.y)
      await page.mouse.wheel(0, 60)
    }
    await page.waitForTimeout(120)
    at = await spot()
  }
  return at.seen ? [] : ['the last line of the card cannot be reached']
}

const browser = await chromium.launch({ headless: true, executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
for (const { label, safe, pad, row, ...opts } of SCREENS) {
  if (only && !label.includes(only)) continue
  console.log(`\n${label}`)
  const context = await browser.newContext({ ...opts, permissions: ['clipboard-read', 'clipboard-write'] })
  if (pad) await context.addInitScript(PADS)
  const page = await context.newPage()
  page.on('pageerror', (e) => failures.push(`${label}: ${e}`) && console.error(`  FAIL — ${e}`))
  await page.goto(`${BASE}/?mode=solo&seed=424242&debug&draft=off`, { waitUntil: 'load' })
  await page.waitForFunction(() => window.world?.tick > 5, null, { timeout: 60000 })
  if (safe) await page.evaluate((s) => {
    for (const [side, px] of Object.entries(s)) document.querySelector('#ui').style.setProperty(`--sf-safe-${side}`, `${px}px`)
  }, safe)
  await page.evaluate(() => {
    window.me = () => world.entities.find((e) => e.playerCtl)
    for (const e of world.entities) if (e.ai) sporefall.verb(`kill ${e.id}`)
  })
  if (pad) {
    await page.evaluate(() => window.plugIn(1))
    for (const down of [true, false]) {
      await page.evaluate((on) => window.press(0, 0, on), down)
      await page.waitForTimeout(300)
    }
  }
  // This menu's buttons only: the run-over screen has a "Run it back" too, and it does not ask twice.
  const press = (text) =>
    page.evaluate((t) => {
      const side = document.querySelector('.sf-pause__side')
      ;[...side.querySelectorAll('button')].find((b) => b.textContent.includes(t)).click()
    }, text)
  const open = async () => {
    await page.waitForTimeout(250)
    await page.locator('[data-role="pause-button"]').click()
    await page.waitForTimeout(250)
  }
  const check = async (state, sameVisit = false) => {
    // A menu opens at the top of the card. Within one visit it stays where the finger left it.
    if (sameVisit) await page.evaluate(() => ((document.querySelector('.sf-pause__card') ?? {}).scrollTop = 0))
    const bad = await page.evaluate(faults)
    const said = await page.evaluate(() => {
      const k = document.querySelector('[data-role="pause-keys"]')
      return k?.getClientRects().length ? k.innerText.replace(/\s+/g, ' ').trim() : ''
    })
    if (row ? !row.test(said) : said) bad.push(`the row of keys says "${said}"`)
    await page.screenshot({ path: join(OUT, `${label}-${state}.png`) })
    report(`${label}, ${state}`, [...bad, ...(await readToTheEnd(page, !!opts.hasTouch))])
  }
  const arm = (mods) => page.evaluate((list) => {
    const p = window.me()
    p.loadout.inventory.find((i) => i.itemId === p.combat.weapon).mods = list.map((id) => ({ id, stacks: 1 }))
  }, mods)

  await open()
  await check('bare')
  await press('Resume')

  await arm(MODS.slice(0, 4))
  await open()
  await check('four-mods')
  // Four of them ask first, and the answer is one more press on the same spot: so nothing
  // moves for the question, and all of it can be read.
  const places = () => page.evaluate(() =>
    [...document.querySelectorAll('.sf-pause__row button')].map((b) => {
      const { x, y, width, height } = b.getBoundingClientRect()
      return { at: [x, y, width, height], says: b.textContent, spills: b.scrollHeight > b.clientHeight || b.scrollWidth > b.clientWidth }
    }))
  const still = await places()
  for (const name of ['New Seed', 'Main menu', 'Refresh', 'Run it back']) {
    await press(name)
    const asking = await places()
    const moved = asking.filter(({ at }, i) => at.some((v, k) => Math.abs(v - still[i].at[k]) >= 1))
    report(`${label}, ${name} asks where it stands`, [
      ...(asking.filter((b) => b.says.includes('Press again')).length === 1 ? [] : ['not one button asks']),
      ...moved.map((b) => `"${b.says}" moves`),
      ...asking.filter((b) => b.spills).map((b) => `"${b.says}" does not fit`),
    ])
  }
  await check('armed', true)
  await press('Resume')

  await arm(MODS)
  // A link replays its last seconds, and no input explains a gun edited by hand: play those away.
  await page.waitForFunction((t) => world.tick > t, (await page.evaluate(() => world.tick)) + 120, { timeout: 60000 })
  await open()
  await check('every-mod')
  // Never the real store: ours is full, and says so at length. Then it is not.
  let full = true
  await page.route('**/state', (r) => r.fulfill({
    status: full ? 503 : 200,
    headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
    json: full ? { error: 'no berth left for this one, try again after the tide' } : { id: 'k7qx2m9pk7qx2m9p', url: 'https://sporefall.hypnodroid.com/?state=k7qx2m9pk7qx2m9p' },
  }))
  await press('Share state')
  await page.waitForFunction(() => /Share failed/.test(document.querySelector('[data-role="share-status"]').textContent), null, { timeout: 60000 })
  await check('share-failed', true)
  full = false
  await press('Try again')
  await page.waitForFunction(() => {
    const said = document.querySelector('[data-role="share-status"]').textContent
    if (/Share failed/.test(said)) throw new Error(said)
    return document.querySelector('[data-role="share-url"]').value
  }, null, { timeout: 60000 })
  await check('shared', true)
  await press('Resume')

  await arm(MODS.slice(0, 4))
  await page.evaluate(() => {
    const p = window.me()
    p.health.iframes = 1e6
    sporefall.verb('modifier hunted 0')
    sporefall.verb(`spawn npc boss ${p.pos.x + 2} ${p.pos.y}`)
    const b = world.entities.findLast((e) => e.archetype === 'boss')
    b.status = { stun: 1e6, sleep: 0, hitFlashUntil: 0, cloakUntil: 0 }
    Object.assign(world.mission, { kind: 'assassinate', targetEntityId: b.id, bossRevealed: false })
  })
  await page.waitForFunction(() => document.querySelector('[data-role="boss-bar"]').style.display === 'flex', null, { timeout: 20000 })
  await page.waitForTimeout(3500) // the entrance card has its moment first
  await open()
  await check('boss')

  // The longest list there is, on the start menu: it has to come along with a finger too.
  if (opts.hasTouch) {
    const { width, height } = opts.viewport
    await page.goto(`${BASE}/?menu#test-scenarios`, { waitUntil: 'load' })
    await page.waitForSelector('.sf-ts', { timeout: 60000 })
    await page.waitForTimeout(300)
    await swipeUp(await context.newCDPSession(page), { x: width / 2, y: height / 2 }, height > width)
    await page.waitForTimeout(300)
    const list = await page.evaluate(() => {
      const l = document.querySelector('.sf-ts')
      return { moved: l.scrollTop, sideways: l.scrollWidth - l.clientWidth }
    })
    report(`${label}, scenario list`, [...(list.moved > 10 ? [] : ['a finger does not move it']), ...(list.sideways > 1 ? ['it scrolls sideways'] : [])])
  }
  await context.close()
}
await browser.close()

if (failures.length) {
  console.error(`\n[pause-room] FAIL (${failures.length})`)
  process.exit(1)
}
console.log('\n[pause-room] every state of the pause menu fits every screen')
