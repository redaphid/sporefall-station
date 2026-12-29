// One of you has a card and is back in the fight. The other is still reading.
//
// Until they have chosen, the hand stands as a strip at the foot of the picture. That is
// where the station's messages stand as well, and where the arrow points when the way
// leads down.
//
//   • no message, no arrow and nobody's health lies on the cards or under them
//   • the message is on the glass, and on nobody's body, but for the smallest phone
//   • player two's health stays in sight
//   • one said while the cards were over everything is clear of them when they shrink
//   • it moves once then, and does not hop back when the last card is taken
//   • with the hand gone the next one stands where it always did
//   • what you carry is on the glass all along: under a thumb, and at the top while the
//     cards have that place
//   • a phone, three of you, two still choosing: every name on one line, no card lower
//     than a finger needs, and the finger takes the card it is on
//
//   E2E_CHROMIUM=... [BASE_URL=http://127.0.0.1:4173] [ONLY=phone] node e2e/past-the-cards.mjs

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(process.env.E2E_OUT ?? new URL('./output', import.meta.url).pathname, 'past-the-cards')
mkdirSync(OUT, { recursive: true })
let failures = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(got)}`}`)
  if (!ok) failures++
}

const PAGE = () => {
  const pads = [null, null, null, null]
  const button = (on) => ({ pressed: on, touched: on, value: on ? 1 : 0 })
  navigator.getGamepads = () => pads
  window.pad = (i, b, on) => {
    pads[i] ??= { id: `odile and bram ${i}`, index: i, mapping: 'standard', connected: true, timestamp: 1, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => button(false)) }
    if (b !== undefined) pads[i].buttons[b] = button(on)
  }
  window.body = (slot) => world.entities.find((e) => e.playerCtl?.playerId === slot)
  window.quiet = () => {
    for (const e of world.entities) if (e.ai) e.dead = true
  }
  // What we say has to be said inside a tick: whatever was said before it is forgotten.
  const next = []
  window.listen = () =>
    (world.events = new Proxy([...world.events], {
      set: (all, k, v) => ((all[k] = v), k === 'length' && v === 0 && next.splice(0).forEach((e) => all.push(e)), true),
    }))
  window.floorSays = (e) => next.push(e)
  const box = (r, who = '') => ({ l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), who })
  const lit = (e) => {
    const s = getComputedStyle(e)
    return s.display !== 'none' && s.visibility !== 'hidden' && +s.opacity > 0.05
  }
  /** One frame: where everything is that must not be where the cards are. */
  window.where = () => {
    const hand = document.querySelector('.draft-row')?.parentElement
    const strip = hand && hand.parentElement.style.pointerEvents === 'none' && lit(hand.parentElement) ? box(hand.getBoundingClientRect()) : undefined
    const toast = document.querySelector('[data-role=toast]')
    const range = document.createRange()
    range.selectNodeContents(toast)
    const scale = parseFloat(getComputedStyle(toast).getPropertyValue('--sf-scale')) || 1
    const feet = [0, 1].flatMap((s) => {
      const p = body(s)
      if (!p || p.dead) return []
      const a = __renderedProject(p.pos.x, p.pos.y)
      const tile = Math.hypot(__renderedProject(p.pos.x + 1, p.pos.y).x - a.x, __renderedProject(p.pos.x + 1, p.pos.y).y - a.y)
      return [{ l: (a.x - tile * 0.3) * scale, t: (a.y - tile * 1.2) * scale, r: (a.x + tile * 0.3) * scale, b: (a.y + tile * 0.3) * scale }]
    })
    // A row that is not there has no size, whatever its buttons say.
    const items = [...document.querySelectorAll('[data-role=touch-items] > *, #hotbar > *')].filter((e) => lit(e) && e.offsetWidth).length
    const print = [...document.querySelectorAll('[data-role=touch-items] > *, [data-hud-loose], [data-role=plate], [data-mission-marker], [data-role=banner]')]
      .filter((e) => e !== toast && lit(e) && e.textContent.trim())
      .map((e) => ({ ...box(e.getBoundingClientRect(), e.dataset.role || e.dataset.missionMarker || e.textContent.trim().slice(0, 20)), lit: +getComputedStyle(e).opacity }))
      .filter((b) => b.r > b.l && b.b > b.t)
    return { at: performance.now(), strip, says: toast.style.opacity === '1' ? toast.textContent : '', toast: toast.style.opacity === '1' ? box(range.getBoundingClientRect()) : undefined, feet, items, print }
  }
}
const meets = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b

const SCREENS = [
  ['television', { width: 1920, height: 1080 }],
  ['laptop', { width: 1280, height: 720 }],
  ['long phone', { width: 932, height: 430, touch: true }],
  ['phone', { width: 852, height: 393, touch: true }],
  ['least phone', { width: 568, height: 320, touch: true }],
  ['upright phone', { width: 360, height: 740, touch: true }],
]
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME, ...(/^https:/.test(BASE) && process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY } } : {}) })

for (const [name, { width, height, touch = false }] of SCREENS) {
  if (process.env.ONLY && process.env.ONLY !== name) continue
  console.log(name)
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1 })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.addInitScript(PAGE)
  await page.goto(`${BASE}/?mode=solo&seed=7&scenario=armed&floor=3&e2e=1`)
  await page.waitForFunction(() => window.world?.tick > 40 && window.__renderedProject, null, { timeout: 90000 })
  const shot = (what) => page.screenshot({ path: join(OUT, `${name.replaceAll(' ', '-')}-${what}.png`) })
  const press = async (i, b = 0) => {
    await page.evaluate(([i, b]) => pad(i, b, true), [i, b])
    await page.waitForTimeout(150)
    await page.evaluate(([i, b]) => pad(i, b, false), [i, b])
    await page.waitForTimeout(150)
  }
  for (const i of [0, 1]) await press(i)
  await page.waitForFunction(() => body(1), null, { timeout: 10000 })

  // Through the hatch together. Everybody gets a hand, and it lies over everything.
  await page.evaluate(() => {
    quiet()
    world.mission.exitUnlocked = true
    const { x, y } = world.level.exit
    Object.assign(body(0).pos, { x: x + 0.5, y: y + 0.5 })
  })
  await page.waitForFunction(() => world.floor === 4 && body(0).playerCtl.draft && body(1).playerCtl.draft, null, { timeout: 15000 })
  await page.evaluate(() => (quiet(), listen()))
  await page.waitForTimeout(1500) // the hand hears a button once the thumbs have been still
  // Said while nobody can read it. A slow machine must not let the hand run out meanwhile.
  await page.evaluate(() => {
    for (const s of [0, 1]) body(s).playerCtl.draft.until = world.tick + 9000
    window.holding = setInterval(() => {
      for (const s of [0, 1]) Object.assign(body(s).health, { hp: body(s).health.max })
      if (window.stay) for (const s of [0, 1]) Object.assign(body(s).pos, { x: stay.x + s * 3, y: stay.y }), Object.assign(body(s).prevPos ?? {}, body(s).pos)
    }, 8)
  })
  await page.evaluate(() => floorSays({ type: 'tide', rising: true }))
  await press(1)
  await page.waitForFunction(() => where().strip, null, { timeout: 8000 })
  check(await page.evaluate(() => !body(1).playerCtl.draft && !!body(0).playerCtl.draft), 'player two has a card and fights, player one still chooses')

  /** Look at every frame for so long. */
  const watch = (ms) => page.evaluate((ms) => new Promise((ok) => {
    const [seen, end] = [[], performance.now() + ms]
    const f = () => (seen.push(where()), performance.now() < end ? requestAnimationFrame(f) : ok(seen))
    requestAnimationFrame(f)
  }), ms)
  const faults = (seen) => {
    const out = new Set()
    let since
    for (const { at, strip, toast, says, feet, items, print } of seen) {
      if (!items) out.add('nobody can see what they carry')
      if (!strip) continue
      if (!print.some((p) => p.who === 'plate')) out.add('nobody can see how player two is doing')
      if (toast && meets(toast, strip)) out.add(`"${says}" lies on the cards`)
      // Unless there is no other place: across somebody for two seconds, or across the cards.
      if (toast && height >= 360 && feet.some((f) => meets(f, toast))) out.add(`"${says}" lies on somebody`)
      if (toast && (toast.l < 0 || toast.t < 0 || toast.r > width || toast.b > height)) out.add(`"${says}" is off the glass`)
      for (const p of print) if (meets(p, strip)) out.add(`${p.who} lies on the cards`)
      // An arrow under a message fades out of its way, and that is not a matter of one frame.
      const under = strip && toast && print.find((p) => p.lit > 0.6 && meets(p, toast))
      since = under ? (since ?? at) : undefined
      if (under && at - since > 500) out.add(`"${says}" lies on ${under.who}`)
    }
    return [...out]
  }

  const first = await watch(600)
  await shot('picked')
  if (!first.some((f) => f.toast)) console.log('  --   too slow here: the tide had been and gone before the cards shrank')
  else check(!faults(first).length, 'what was said behind the cards is clear of them now', faults(first))

  // Every message there is room to worry about, wherever they stand and wherever the arrow points.
  const spots = await page.evaluate(() => {
    const [w, h] = [world.level.w, world.level.h]
    return [[0.5, 0.15], [0.3, 0.4], [0.5, 0.5], [0.75, 0.3], [0.2, 0.8], [0.6, 0.9]].map(([x, y]) => ({ x: w * x, y: h * y }))
  })
  const bad = new Set()
  let [told, frames, low] = [0, 0, 0]
  for (const [i, at] of spots.entries()) {
    await page.evaluate((at) => (window.stay = at), at)
    await page.waitForTimeout(900)
    await page.evaluate((i) => floorSays([
      { type: 'huntersArrive' },
      { type: 'modPickup', byId: body(0).id, modId: 'frost', stacks: 5, maxed: true },
      { type: 'modPickup', byId: body(0).id, modId: 'splinterShot', stacks: 1, maxed: false },
    ][i % 3]), i)
    const looking = watch(1300)
    if (i < 3) await page.waitForFunction(() => where().toast, null, { timeout: 8000 }).then(() => shot(`told-${i}`))
    const seen = await looking
    told += seen.some((f) => f.toast)
    frames += seen.length
    low += seen.some((f) => f.print.some((p) => f.strip && p.b > f.strip.t))
    for (const f of faults(seen)) bad.add(f)
    await page.waitForFunction(() => !where().toast, null, { timeout: 8000 })
  }
  check(told === spots.length && bad.size === 0, `${told} messages from six places, ${frames} frames: none on the cards (something else as low as they are: ${low} times)`, [...bad])

  // The last card is taken with a message up: it stays where it is until it has been read.
  await page.evaluate(() => (window.stay = undefined))
  await page.waitForTimeout(400)
  await page.evaluate(() => floorSays({ type: 'huntersArrive' }))
  await page.waitForFunction(() => where().toast, null, { timeout: 8000 })
  const before = await page.evaluate(() => where())
  await page.evaluate(() => (body(0).playerCtl.draft = undefined))
  await page.waitForFunction(() => !where().strip, null, { timeout: 8000 })
  const after = await watch(300)
  const hops = after.filter((f) => f.says === before.says && Math.abs(f.toast.t - before.toast.t) > 1)
  check(hops.length === 0, 'the cards are gone and the message has not hopped', [before.toast, hops[0]?.toast])
  await page.waitForFunction(() => !where().toast, null, { timeout: 8000 })
  await page.evaluate(() => floorSays({ type: 'huntersArrive' }))
  await page.waitForFunction(() => where().toast, null, { timeout: 8000 })
  const plain = await page.evaluate(() => where())
  await shot('after')
  check(plain.toast.b > height * 0.6 || height > width, 'and the next one stands at the foot again', plain.toast)

  // Three on one phone. The longest names there are, and a card that warns.
  if (touch) {
    await press(2)
    await page.waitForFunction(() => body(2), null, { timeout: 10000 })
    const hold = (offer) => page.evaluate((offer) => {
      for (const s of [0, 2]) body(s).playerCtl.draft = { offer, cursor: s ? 1 : 0, until: world.tick + 9000, held: 255 }
    }, offer)
    await page.evaluate(() => {
      const old = window.holding
      clearInterval(old)
      window.holding = setInterval(() => { for (const s of [0, 1, 2]) Object.assign(body(s).health, { hp: body(s).health.max }) }, 8)
      quiet()
    })
    const small = []
    let met = 0
    for (const [n, offer] of [['splinterShot', 'heavy', 'glassCannon'], ['shock', 'explosive', 'incendiary'], ['detonator', 'frost', 'rapid']].entries()) {
      // On the glass before there are any cards: they come up under it.
      await page.waitForFunction(() => !where().toast, null, { timeout: 8000 })
      await page.evaluate(() => floorSays({ type: 'huntersArrive' }))
      await page.waitForFunction(() => where().toast, null, { timeout: 8000 })
      const upFirst = page.evaluate(() => new Promise((ok) => {
        const seen = []
        const f = () => (seen.push(where()), seen.filter((w) => w.strip).length < 12 && seen.length < 400 ? requestAnimationFrame(f) : ok(seen))
        f()
      }))
      await hold(offer)
      const under = (await upFirst).filter((f) => f.strip).slice(3) // it looks, and then it moves
      small.push(...faults(under))
      met += under.some((f) => f.toast)
      await page.waitForFunction((id) => where().strip && document.querySelector('.draft-card')?.dataset.modId === id, offer[0], { timeout: 8000 })
      await page.waitForTimeout(400)
      await shot(`three-${n}`)
      small.push(...(await page.evaluate(() => {
        const wrong = []
        // The stage of a phone held upright lies on its side: its px, not the glass's.
        const turned = innerHeight > innerWidth
        for (const c of document.querySelectorAll('.draft-card')) {
          const [r, id] = [c.getBoundingClientRect(), c.dataset.modId]
          if (Math.min(r.width, r.height) < 44) wrong.push(`${id} is ${Math.round(r.width)} by ${Math.round(r.height)}`)
          const range = document.createRange()
          range.selectNodeContents(c.querySelector('.draft-name'))
          if (range.getClientRects().length !== 1) wrong.push(`${id} breaks its name`)
          const n = range.getBoundingClientRect()
          if (n.left < r.left || n.right > r.right || n.top < r.top || n.bottom > r.bottom) wrong.push(`${id} is wider than its card`)
          for (const x of [0.08, 0.5, 0.92]) for (const y of [0.08, 0.5, 0.92]) {
            const hit = document.elementFromPoint(r.left + r.width * x, r.top + r.height * y)
            if (hit?.closest('.draft-card') !== c) wrong.push(`${id}: a finger at ${x}, ${y} is on ${hit?.dataset.role ?? hit?.tagName}`)
          }
          // Whose it is: on the card or on its edge, and on nobody else's.
          for (const chip of c.firstElementChild.children) {
            const b = chip.getBoundingClientRect()
            if (turned ? b.top < r.top || b.bottom > r.bottom : b.left < r.left || b.right > r.right) wrong.push(`${id}: ${chip.textContent} hangs over the side`)
          }
        }
        return wrong
      })))
      small.push(...faults(await watch(400)))
      // The last of the three, near its corner. The other one goes on reading.
      const at = await page.evaluate(() => {
        const r = [...document.querySelectorAll('.draft-card')].at(-1).getBoundingClientRect()
        return { x: r.left + r.width * 0.85, y: r.top + r.height * 0.85 }
      })
      const had = await page.evaluate((id) => body(0).loadout.inventory[0].mods?.find((m) => m.id === id)?.stacks ?? 0, offer[2])
      await page.touchscreen.tap(at.x, at.y)
      const took = await page.waitForFunction(([id, had]) => !body(0).playerCtl.draft && body(0).loadout.inventory.some((i) => i.mods?.some((m) => m.id === id && m.stacks > had)), [offer[2], had], { timeout: 4000 }).then(() => true, () => false)
      const [me, other] = await page.evaluate(() => [0, 2].map((s) => [!!body(s).playerCtl.draft, JSON.stringify(body(s).loadout.inventory.map((i) => i.mods))]))
      if (!took || !other[0]) small.push(`a finger on ${offer[2]}: ${me[1]}, player three ${other[0] ? 'reads on' : 'lost the hand'}`)
      await page.evaluate(() => (body(2).playerCtl.draft = undefined))
      await page.waitForFunction(() => !where().strip, null, { timeout: 8000 })
    }
    check(met > 0, 'a message was up when the cards came', met)
    check(small.length === 0, 'three of you, two still choosing: names whole, cards big enough, a finger takes the one it is on', [...new Set(small)])
  }
  check(errors.length === 0, 'no errors', errors)
  await context.close()
}
if (process.env.ONLY && !SCREENS.some(([name]) => name === process.env.ONLY)) check(false, 'no such screen', process.env.ONLY)
await browser.close()
console.log(failures ? `${failures} FAILED` : 'all good')
process.exit(failures ? 1 : 0)
