// INES DOES EVERYTHING WITH THE OTHER HAND. The unit tests (leftHanded.test.ts) check
// the rules; here real fingers hold the real page, on five phones, one of them upright.
//
//   • as it comes: left walks, right shoots. The tick is in the settings, a finger
//     finds it, and the rings and the four buttons have changed sides at once
//   • ticked with a thumb still down: the diver stops, and stays stopped until that
//     thumb has been lifted and put down again
//   • the right thumb walks, the left one shoots, each to the side it is pushed
//   • a dozen cards on the gun: none lies on a button or under the alarm, THROW throws
//     and picks up no card, and two taps still change the order of two cards
//   • tomorrow it is still so; a controller finds everything where it always was
//   • and back again
//
//   E2E_CHROMIUM=... [BASE_URL=http://127.0.0.1:4173] [ONLY=568] node e2e/left-handed.mjs
// Pictures land in $E2E_OUT/left-handed/.

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'

const BASE = (process.env.BASE_URL ?? 'http://127.0.0.1:4173').replace(/\/$/, '')
const OUT = join(process.env.E2E_OUT ?? 'e2e/output', 'left-handed')
mkdirSync(OUT, { recursive: true })
let failures = 0
const check = (ok, what, saw = '') => {
  if (!ok) failures++
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(saw)}`}`)
}

const PAD = () => {
  window.pads = []
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => window.pads })
  const still = () => ({ pressed: false, touched: false, value: 0 })
  window.plugIn = () => {
    window.pads = [{ index: 0, id: 'Scripted pad (STANDARD GAMEPAD)', mapping: 'standard', connected: true, timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, still) }]
  }
}
/** Runs in the page: what stands where, in the stage's own px (an upright phone turns it). */
const WHERE = () => {
  const turned = innerWidth < innerHeight
  const box = (el) => {
    const r = el?.getBoundingClientRect()
    if (!(r?.width > 0) || getComputedStyle(el).visibility === 'hidden') return undefined
    return turned ? { l: r.top, r: r.bottom, t: innerWidth - r.right, b: innerWidth - r.left } : { l: r.left, r: r.right, t: r.top, b: r.bottom }
  }
  const middle = (b) => b && [(b.l + b.r) / 2, (b.t + b.b) / 2]
  const buttons = [...document.querySelectorAll('[data-hud-box="touch-actions"]')].map((el) => box(el)).filter(Boolean)
  const strip = document.querySelector('[data-role="mod-sequence"]')
  const cards = [...strip.querySelectorAll('button')].map(box).filter(Boolean)
  const alarm = box(document.querySelector('[data-role="alarm"]'))
  const meets = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b
  const me = world.entities.find((e) => e.playerCtl)
  return {
    walk: middle(box(document.querySelector('[data-first-step="walk"]'))),
    shoot: middle(box(document.querySelector('[data-first-step="shoot"]'))),
    throwAt: middle(buttons[2]),
    buttons: buttons.length ? Math.round(Math.min(...buttons.map((b) => b.l))) : undefined,
    cards: cards.map(middle),
    piled: cards.filter((c) => [...buttons, alarm].some((b) => b && meets(c, b))).length,
    outside: cards.filter((c) => c.l < 0 || c.t < 0 || c.r > Math.max(innerWidth, innerHeight) || c.b > Math.min(innerWidth, innerHeight)).length,
    picked: /tap another/.test(strip.textContent),
    order: me.loadout.inventory[0].mods?.map((m) => m.id),
    at: [me.pos.x, me.pos.y],
    shots: world.entities.filter((e) => e.projectile).map((e) => Math.sign(Math.round(e.vel.x * 10))),
  }
}

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined, ...(/^https:/.test(BASE) && process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY } } : {}) })
const PHONES = [
  ['568x320', 568, 320],
  ['667x375', 667, 375],
  ['740x360', 740, 360],
  ['844x390, a notch', 844, 390, { left: 47, right: 47, bottom: 21 }],
  ['upright 360x740', 360, 740],
]
for (const [name, w, h, notch] of PHONES) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) continue
  console.log(name)
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
  await ctx.addInitScript(PAD)
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  const enter = async () => {
    await page.goto(`${BASE}/?mode=solo&draft=off&seed=3&debug`, { waitUntil: 'commit' })
    await page.waitForFunction(() => window.world?.tick > 30, null, { timeout: 90000 })
    await page.evaluate((notch) => {
      for (const [k, v] of Object.entries(notch ?? {})) document.getElementById('stage').style.setProperty(`--sf-safe-${k}`, `${v}px`)
      // Nobody else about, and room to walk either way.
      const me = world.entities.find((e) => e.playerCtl)
      for (const e of world.entities) if (e.ai) e.dead = true
      const L = world.level
      const open = (x, y) => [-4, -3, -2, -1, 0, 1, 2, 3, 4].every((d) => !L.solid[y * L.w + x + d] && !L.solid[(y - 1) * L.w + x + d])
      const spots = []
      for (let y = 12; y < L.h - 12; y++) for (let x = 20; x < L.w - 20; x++) if (open(x, y) && !world.entities.some((e) => !e.playerCtl && Math.abs(e.pos.x - x) < 5 && Math.abs(e.pos.y - y) < 2)) spots.push([x + 0.5, y + 0.5])
      const [x, y] = spots[spots.length >> 1]
      Object.assign(me.pos, { x, y }), Object.assign(me.prevPos, { x, y })
    }, notch)
    await page.waitForTimeout(900)
  }
  const [W, H] = [Math.max(w, h), Math.min(w, h)]
  const cdp = await ctx.newCDPSession(page)
  const down = new Map()
  const touch = (type) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [...down].map(([id, [x, y]]) => ({ id, x, y })) })
  const glass = (x, y) => (w < h ? [w - y, x] : [x, y])
  const finger = {
    down: async (id, x, y) => (down.set(id, glass(x, y)), await touch('touchStart'), page.waitForTimeout(120)),
    move: async (id, x, y) => (down.set(id, glass(x, y)), await touch('touchMove'), page.waitForTimeout(60)),
    up: async (id) => (down.delete(id), await touch('touchEnd'), page.waitForTimeout(200)),
    tap: async (x, y) => (await finger.down(9, x, y), await finger.up(9)),
  }
  const where = () => page.evaluate(WHERE)
  const shot = (what) => page.screenshot({ path: join(OUT, `${name.replace(/\W+/g, '-')}-${what}.png`) })
  /** A thumb, planted here and pushed that way for a while: how far he went, what he fired. */
  const push = async (id, x, y, dx, ms = 700, lift = true) => {
    const from = (await where()).at
    await finger.down(id, x, y)
    await finger.move(id, x + dx, y)
    const shots = new Set()
    for (const until = Date.now() + ms; Date.now() < until; await page.waitForTimeout(60)) for (const s of (await where()).shots) shots.add(s)
    const to = (await where()).at
    if (lift) await finger.up(id)
    return { went: Math.round((to[0] - from[0]) * 10) / 10, shots: [...shots] }
  }
  const [LEFT, RIGHT, LOW] = [(notch?.left ?? 0) + 190, W - (notch?.right ?? 0) - 90, H - 60 - (notch?.bottom ?? 0)]
  const settings = async (what) => {
    await page.locator('button[aria-label="Settings"]').tap()
    await page.locator('#left').scrollIntoViewIfNeeded()
    if (what) await shot(what)
    await page.locator('label:has(#left)').tap()
  }

  await enter()
  const was = await where()
  check(was.walk[0] < W / 2 && was.shoot[0] > W / 2 && was.buttons > W / 2, 'as it comes: left walks, right shoots, and the buttons are on the right', was)
  await shot('1-as-it-comes')

  // A thumb is on WALK, and pushing, while another hand finds the tick.
  const start = await push(1, 90 + (notch?.left ?? 0), LOW, 45, 500, false)
  await settings('2-the-tick')
  const at = (await where()).at
  await finger.move(1, 60 + (notch?.left ?? 0), LOW)
  await page.waitForTimeout(500)
  const still = (await where()).at
  check(start.went > 0.5 && Math.hypot(still[0] - at[0], still[1] - at[1]) < 0.15, 'ticked with a thumb down and pushing: he stops, and nothing is held', { start, at, still, shots: (await where()).shots })
  check((await where()).shots.length === 0, 'and that thumb does not find itself on the trigger', await where())
  await finger.up(1)
  await page.locator('button[aria-label="Settings"]').tap()
  await page.waitForTimeout(400)
  const now = await where()
  check(now.shoot[0] < W / 2 && now.buttons < W / 4 && (now.walk ? now.walk[0] > W / 2 : true), 'the rings and the buttons have changed sides', now)
  await shot('3-changed')

  const walked = await push(1, RIGHT, LOW, -45)
  check(walked.went < -1 && walked.shots.length === 0, 'the right thumb walks, to the side it is pushed, and fires nothing', walked)
  const fired = await push(2, LEFT, LOW, 45)
  check(Math.abs(fired.went) < 0.3 && fired.shots.join() === '1', 'the left thumb fires, to the side it is pushed, and he stands', fired)

  // Deep into a long run: the purse, the canister, a dozen cards, the alarm up with its words.
  await page.evaluate(() => {
    const me = world.entities.find((e) => e.playerCtl)
    me.playerCtl.cash = 1240
    me.loadout.inventory[0].mods = ['rapid', 'heavy', 'bounce', 'pierce', 'homing', 'explosive', 'lifesteal', 'detonator', 'bulk', 'velocity', 'choke', 'incendiary'].map((id, i) => ({ id, stacks: 1 + (i % 2) }))
    me.loadout.inventory.push({ itemId: 'bandage', qty: 4 }, { itemId: 'canister', qty: 1 })
    world.revivesLeft = 2
    world.alarm = 2
  })
  await page.waitForTimeout(700)
  const full = await where()
  check(full.cards.length === 12 && full.piled === 0 && full.outside === 0, 'twelve cards on the gun: none on a button, none under the alarm, all on the glass', full)
  check(full.cards.every(([x]) => x > W / 2), 'they stand where the buttons were', full.cards)
  await shot('4-a-long-run')
  await finger.tap(...full.throwAt)
  const threw = await where()
  check(!threw.picked && threw.order.join() === full.order.join(), 'a thumb on THROW picks up no card', threw)
  await finger.tap(...full.cards[0])
  const one = await where()
  await finger.tap(...one.cards[1])
  await page.waitForTimeout(300)
  const two = await where()
  check(one.picked && !two.picked && two.order[0] === full.order[1] && two.order[1] === full.order[0], 'and two taps on two cards still change their order', { one: one.picked, order: two.order })

  await enter()
  const tomorrow = await where()
  check(tomorrow.buttons < W / 4, 'tomorrow it is still so', tomorrow)

  // A controller has its own layout, and its own page.
  await page.evaluate(() => {
    world.entities.find((e) => e.playerCtl).loadout.inventory[0].mods = [{ id: 'heavy', stacks: 1 }]
    window.plugIn()
  })
  const pad = async (axis, value) => {
    await page.evaluate(([a, v]) => void (window.pads[0].axes[a] = v), [axis, value])
    await page.waitForTimeout(600)
  }
  const from = (await where()).at
  await pad(0, 1)
  await pad(0, 0)
  const padded = await where()
  check(padded.at[0] - from[0] > 1 && padded.buttons === undefined && padded.cards[0][0] < W / 2, 'a controller: its left stick walks, the buttons are gone, and the card is back under the health bar', { from, padded })
  await shot('5-controller')

  await enter()
  await settings()
  await page.locator('button[aria-label="Settings"]').tap()
  await page.waitForTimeout(400)
  const back = await where()
  check(back.buttons === was.buttons, 'and back again', { was: was.buttons, back: back.buttons })
  const again = await push(3, 90 + (notch?.left ?? 0), LOW, 45)
  check(again.went > 1, 'the left thumb walks', again)
  check(errors.length === 0, 'no page errors', errors)
  await ctx.close()
}
await browser.close()
if (failures) {
  console.error(`${failures} FAILED`)
  process.exit(1)
}
console.log('left-handed: all ok')
