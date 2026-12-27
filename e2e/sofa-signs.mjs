// "What do I press?" "How should I know, it says A over here." Everybody on one sofa is
// told what a press would do where they stand. The unit tests (ui/useSigns.test.ts,
// render/locks.test.ts) hold the words; here a crew goes round a storeroom, and what is
// painted is looked at.
//
//   • each has a sign by the thing they stand at, with the button in their own hands
//   • two at one door share a sign, unless it has something else to say to each
//   • signs, plates and corner touch nowhere; everything is on the glass
//   • a sealed hatch and an empty machine say whose press it was, on nobody's plate, be
//     there ever so much on it
//
// Run: ./e2e/run-sofa-signs.sh   (own port + own-server verification)
// Pictures land in $E2E_OUT/sofa-signs/. ONLY=<scene> plays one.

import { chromium } from 'playwright'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { OUT as FILMS } from './lib.mjs'
import { PADS } from './pads.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4996'
const OUT = join(FILMS, 'sofa-signs')
rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
let failures = 0
const check = (what, got, want) => {
  const ok = typeof want === 'function' ? want(got) : JSON.stringify(got) === JSON.stringify(want)
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok' : 'FAIL'} — ${what}: ${JSON.stringify(got)}${ok || typeof want === 'function' ? '' : `, wanted ${JSON.stringify(want)}`}`)
  if (!ok) failures++
}

const fixture = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../src/game/__fixtures__/blackout-run.json'), 'utf8'))
const ROWS = [
  '######################################',
  '#######%%%%%%%#%%%%%%%#%%%%%%%########',
  '#######%%%%%%%#%%%%%%%#%%%%%%%########',
  '##########+#######+#######+###########',
  '#....................................#',
  '#....................................#',
  '#....................................#',
  '#....................................#',
  '#....................................#',
  '#....................................#',
  '######################################',
]
/** Where the things are, and where to stand for them. */
const AT = { door: [10, 3], lock: [18, 3], hatch: [26, 3], machine: [13, 4], spare: [14, 4] }

const storeroom = () => {
  const [player, machine, hatch] = ['player', 'generator', 'door'].map((a) => fixture.entities.find((e) => e.archetype === a))
  let id = 1
  const put = (like, [tx, ty], over = {}) => {
    const at = { x: tx + 0.5, y: ty + 0.5 }
    return { ...structuredClone(like), id: id++, pos: { ...at }, prevPos: { ...at }, ...over }
  }
  const vending = { archetype: 'vending', wing: undefined, health: { hp: 40, max: 40, iframes: 0 } }
  const entities = [
    put(player, [18, 7]),
    put(hatch, AT.door, { door: { open: false, locked: false, lockLevel: 0 } }),
    put(hatch, AT.lock, { door: { open: false, locked: true, lockLevel: 2 } }),
    put(hatch, AT.hatch, { door: { open: false, locked: true, lockLevel: 3, sealKind: 'keycard', keyId: 'keycard.east' } }),
    put(machine, AT.machine, vending),
    put(machine, AT.spare, vending),
  ]
  const { modifier: _no, ...w } = fixture
  return { ...w, entities, nextId: id, events: [], level: { rows: ROWS, spawn: { x: 18.5, y: 7.5 }, exit: { x: 36, y: 9 } } }
}

const HELPERS = () => {
  world.mode = 'normal'
  window.slot = (n) => world.entities.find((e) => e.playerCtl?.playerId === n)
  /** Everybody to their place, and quiet hands. */
  window.stand = (spots) => spots.forEach(([x, y], i) => Object.assign(window.slot(i), { pos: { x, y }, prevPos: { x, y }, vel: { x: 0, y: 0 } }))
  const meets = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b
  const boxOf = (e) => {
    const r = e.getBoundingClientRect()
    return r.width && r.height && getComputedStyle(e).visibility !== 'hidden' && e.style.opacity !== '0' ? { l: r.left, t: r.top, r: r.right, b: r.bottom } : null
  }
  /** What a sign lies on. */
  window.lies = () => {
    const signs = window.__signs()
    // What is printed or drawn there, not the empty end of a line.
    const hud = [...document.querySelectorAll('[data-hud-box], [data-hud-box] *')].filter((e) => !e.children.length && !e.closest('[data-glass-edge]'))
    const on = []
    signs.forEach((s, i) => {
      if (s.box.l < 0 || s.box.t < 0 || s.box.r > innerWidth || s.box.b > innerHeight) on.push(`${s.words}: the edge of the glass`)
      for (const o of signs.slice(i + 1)) if (meets(s.box, o.box)) on.push(`${s.words}: ${o.words}`)
      for (const e of hud) {
        const b = boxOf(e)
        if (b && meets(s.box, b)) on.push(`${s.words}: ${e.closest('[data-hud-box]').dataset.role || e.textContent}`)
      }
      for (const e of world.entities.filter((e) => e.playerCtl)) {
        const [at, next] = [window.__project(e.pos.x, e.pos.y), window.__project(e.pos.x + 1, e.pos.y)]
        const tile = next.x - at.x
        if (meets(s.box, { l: at.x - tile / 4, t: at.y - tile, r: at.x + tile / 4, b: at.y + tile / 8 })) on.push(`${s.words}: the body of P${e.playerCtl.playerId + 1}`)
      }
    })
    return on
  }
  window.told = () => document.querySelector('[data-role="toast"]').textContent
  /** What the message at the foot of the screen lies on. */
  window.toldOn = () => {
    const el = document.querySelector('[data-role="toast"]')
    const range = document.createRange()
    range.selectNodeContents(el)
    const lines = [...range.getClientRects()].map((r) => ({ l: r.left, t: r.top + 3, r: r.right, b: r.bottom - 3 }))
    const hud = [...document.querySelectorAll('[data-hud-box], [data-hud-box] *')].filter((e) => !e.children.length && !e.closest('[data-glass-edge]'))
    const on = el.style.opacity === '1' && lines.length ? [] : ['nothing: it is not there']
    if (lines.some((s) => s.l < 0 || s.r > innerWidth || s.b > innerHeight)) on.push('the edge of the glass')
    if (lines.some((s) => s.t < innerHeight / 2)) on.push('the upper half, where they play')
    for (const e of hud) {
      const b = boxOf(e)
      if (b && lines.some((s) => meets(s, b))) on.push(e.closest('[data-hud-box]').dataset.role || e.textContent)
    }
    return [...new Set(on)]
  }
}

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const scene = async (name, { count, ...viewport }, play) => {
  if (process.env.ONLY && process.env.ONLY !== name) return
  console.log(name)
  const ctx = await browser.newContext({ viewport })
  await ctx.addInitScript(PADS)
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e)))
  await page.goto(`${BASE}/?mode=solo&debug&e2e=1&seed=7&world=@inline&draft=off`)
  await page.waitForFunction(() => !!window.__loadWorld, null, { timeout: 90000 })
  await page.evaluate((w) => window.__loadWorld(w), storeroom())
  await page.waitForFunction(() => window.world?.tick > 25, null, { timeout: 90000 })
  await page.evaluate(HELPERS)
  await page.evaluate((k) => window.plugIn(k), count)
  for (let i = 0; i < count; i++) {
    await page.evaluate((i) => window.press(i, 0, true), i)
    await page.waitForFunction((i) => window.slot(i) && window.__pads[i].buttons[0].pressed, i)
    await page.waitForTimeout(250)
    await page.evaluate((i) => window.press(i, 0, false), i)
    await page.waitForTimeout(250)
  }
  let n = 0
  const wait = (ms) => page.waitForTimeout(ms)
  await play({
    page,
    wait,
    shot: (label) => page.screenshot({ path: join(OUT, `${name}-${++n}-${label}.png`) }),
    stand: async (...spots) => {
      await page.evaluate((s) => window.stand(s), spots)
      await wait(3000)
    },
    signs: () => page.evaluate(() => window.__signs().map((s) => `${s.by.map((p) => `P${p + 1}`).join('+')}: ${s.words}`)),
    clear: async (when) => check(`${when}: nothing lies on anything`, await page.evaluate(() => window.lies()), []),
    use: async (who, hold = 150) => {
      await page.evaluate((i) => window.press(i, 1, true), who)
      await wait(hold)
      await page.evaluate((i) => window.press(i, 1, false), who)
    },
  })
  check('no page errors', errs, [])
  await page.close()
  await ctx.close()
}

const round = (count) => async ({ page, wait, shot, stand, signs, clear, use }) => {
  const far = [[21.5, 8.5], [23.5, 8.5]].slice(0, count - 2)
  await stand([10.5, 4.6], [13.5, 5.6], ...far)
  check('each has a sign, with a button', await signs(), ['P1: B Open', 'P2: B Take 10 scrip'])
  await clear('two at two things')
  await shot('two-things')
  await stand([10.1, 4.6], [10.9, 4.6], ...far)
  check('two at one door read one sign', await signs(), ['P1+P2: B Open'])
  await clear('two at one door')
  await shot('one-door')

  await page.evaluate(() => window.slot(1).loadout.inventory.push({ itemId: 'keycard.east', qty: 1 }))
  await stand([26.1, 4.6], [27.1, 4.6], ...far)
  check('one has the card and one has not', await signs(), ['P1: Needs keycard', 'P2: B Unlock'])
  await clear('one hatch, two answers')
  await shot('one-card')

  await stand([10.5, 8.5], [18.5, 4.6], ...far)
  check('player two at a lock: how long it takes', await signs(), ['P2: B Pick lock · 3.5s'])
  await use(1)
  await wait(900)
  check('and at work', await signs(), ['P2: Picking… stand still'])
  await shot('picking')
  await page.evaluate(() => (window.__pads[1].axes = [1, 0, 0, 0]))
  await wait(200)
  await page.evaluate(() => (window.__pads[1].axes = [0, 0, 0, 0]))
  await wait(250)
  check('lets go: one line about it, not two', await signs(), ['P2: Pick broken — stand still!'])
  await shot('pick-broken')

  await page.evaluate(() => (window.slot(1).loadout.inventory = window.slot(1).loadout.inventory.filter((s) => s.itemId !== 'keycard.east')))
  await stand([10.5, 8.5], [26.5, 4.6], ...far)
  await use(1)
  await wait(400)
  check('a sealed hatch says whose press it was', await page.evaluate(() => window.told()), (t) => /^P2 · Sealed, and its .*keycard is gone/.test(t))
  check('the news of the hatch lies on nothing', await page.evaluate(() => window.toldOn()), [])
  await shot('sealed')
  await stand([10.5, 8.5], [13.5, 5.6], ...far)
  await use(1)
  await wait(400)
  check('and a machine who had the last of it', await page.evaluate(() => window.told()), 'P2 · Nutrient Dispenser: +10 scrip. That was the last of it')
  check('the news of the machine lies on nothing', await page.evaluate(() => window.toldOn()), [])
  await shot('last-of-it')
  await page.evaluate(() => {
    const { inventory } = window.slot(1).loadout
    window.was = structuredClone(inventory)
    inventory[0].mods = ['frost', 'pierce', 'rapid', 'shock', 'bounce'].map((id) => ({ id, stacks: 2 }))
    inventory.push({ itemId: 'grenade', qty: 3 }, { itemId: 'keycard.north', qty: 1 })
  })
  await stand([10.5, 8.5], [26.5, 4.6], ...far)
  await use(1)
  await wait(400)
  check('player two’s hands are full, and so is the plate: the news lies on nothing', await page.evaluate(() => window.toldOn()), [])
  await shot('full-plate')
  await page.evaluate(() => (window.slot(1).loadout.inventory = window.was))
  if (count < 4) {
    await page.evaluate(() => (window.__pads[0] = null)) // its batteries
    await stand([10.1, 4.6], [10.9, 4.6])
    check('player one is on the keyboard: a key for each', await signs(), ['P1+P2: E B Open'])
    await clear('a key for each')
    return shot('a-key-each')
  }
  await page.evaluate(() => world.entities.forEach((e) => (e.used = undefined)))
  await stand([10.4, 4.6], [12.9, 5.5], [14.9, 5.5], [18.5, 4.6])
  check('four at four things', (await signs()).sort(), ['P1: B Open', 'P2: B Take 10 scrip', 'P3: B Take 10 scrip', 'P4: B Pick lock · 3.5s'])
  await clear('four at four things')
  await shot('four-things')
}

await scene('tv-two', { width: 1920, height: 1080, count: 2 }, round(2))
await scene('tv-four', { width: 1280, height: 720, count: 4 }, round(4))
await scene('phone-four', { width: 740, height: 360, count: 4 }, round(4))
await scene('small-two', { width: 568, height: 320, count: 2 }, round(2))

await browser.close()
console.log(failures ? `\n${failures} FAILED` : '\nall ok')
process.exit(failures ? 1 : 0)
