// The turning is locked on most phones, and Bram holds his upright. Then it is the game
// that turns, and what he sees is what everybody sees: the same words, in the same place.
//
//   • five sizes of phone, on their side and upright: the menu, a run under lockdown with
//     a long goal, the beast's name and bar, the pause card with a full gun, the run over
//   • every word and every button stands where it stands on a phone on its side
//
//   E2E_CHROMIUM=... [BASE_URL=https://.../betas/<name>] [ONLY=740] node e2e/upright.mjs

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'

const BASE = process.env.BASE_URL ?? 'http://localhost:4992'
const OUT = join(process.env.E2E_OUT ?? 'e2e/output', 'upright')
mkdirSync(OUT, { recursive: true })
const SIZES = [[568, 320], [667, 375], [740, 360], [852, 393], [932, 430]].filter(([w]) => !process.env.ONLY || +process.env.ONLY === w)
if (!SIZES.length) throw new Error(`no phone is ${process.env.ONLY} long`)
let failed = 0
const check = (ok, what, got) => {
  if (!ok) failed++
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}${got?.length ? `: ${got.slice(0, 6).join(' | ')}${got.length > 6 ? ` and ${got.length - 6} more` : ''}` : ''}`)
}

/** Every word and button on the glass, with its place on the stage. Not what hangs on
 * somebody in the world, and no digits: the two runs are not the same second. */
const STANDS = () => {
  const upright = innerHeight > innerWidth
  const out = []
  for (const el of document.querySelectorAll('#ui *')) {
    if (el.closest('[data-mission-marker], [data-role=goal-edge], [data-role=boot-progress], .inspect-card, svg')) continue
    const words = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join(' ').replace(/\d+/g, '#')
    if (!words && el.tagName !== 'BUTTON') continue
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
    const box = upright ? [r.top, innerWidth - r.right, r.height, r.width] : [r.left, r.top, r.width, r.height]
    out.push([words || `<${el.getAttribute('aria-label') ?? el.dataset.role ?? el.className}>`, box.map((n) => Math.round(n * 10) / 10)])
  }
  return out
}
const SCENES = {
  menu: () => {},
  'a long goal under lockdown': () => {
    world.mission.description = 'Extract the specimen canister from the company infirmary'
    world.mission.lockdownTick = world.tick
    world.alarm = 3
  },
  'the beast': () => {
    delete world.mission.lockdownTick
    world.alarm = 0
    world.mission.bossRevealed = false
    const [me, him] = [world.entities.find((e) => e.playerCtl), world.entities.find((e) => e.archetype === 'boss')]
    him.dead = false
    him.status = { ...him.status, stun: world.tick + 9000 }
    for (const q of [him.pos, him.prevPos]) Object.assign(q, { x: me.pos.x + 2, y: me.pos.y })
  },
  'the pause card, with a full gun': () => {
    const { loadout } = world.entities.find((e) => e.playerCtl)
    loadout.inventory[loadout.activeSlot].mods = ['explosive', 'incendiary', 'split', 'heavy', 'frost'].map((id) => ({ id, stacks: 2 }))
    document.querySelector('[data-role=pause-button]').click()
  },
  'the run is over': () => {
    document.querySelector('.sf-pause__btn--go').click()
    const me = world.entities.find((e) => e.playerCtl)
    world.revivesLeft = 0
    me.health.hp = 0
    me.dead = true
  },
}

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME })
for (const [long, short] of SIZES) {
  console.log(`${long}x${short}`)
  const pages = []
  for (const [width, height] of [[long, short], [short, long]]) {
    const page = await (await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })).newPage()
    page.errors = []
    page.on('pageerror', (e) => page.errors.push(e.message))
    pages.push(page)
  }
  for (const [name, set] of Object.entries(SCENES)) {
    const [side, upright] = await Promise.all(pages.map(async (page, i) => {
      if (name === 'menu') {
        await page.goto(BASE)
        await page.waitForSelector('[data-role=start-menu] button', { timeout: 60000 })
      } else {
        if (name === 'a long goal under lockdown') {
          await page.goto(`${BASE}/?mode=solo&seed=11&scenario=armed&floor=1&draft=off&debug&e2e=1`)
          await page.waitForFunction(() => window.world?.tick > 20, null, { timeout: 90000 })
          await page.evaluate(() => {
            for (const e of world.entities) if (e.ai && e.archetype !== 'boss') e.dead = true
            for (const e of world.entities) if (e.archetype === 'boss') e.status = { ...e.status, stun: world.tick + 9000 }
          })
          await page.touchscreen.tap(140, 160)
          await page.waitForTimeout(3500)
        }
        await page.evaluate(set)
      }
      await page.waitForTimeout(name === 'the run is over' ? 3500 : 1300)
      // Measured first: the beast's name is up for 2.6 seconds, and a picture takes its time.
      const stands = await page.evaluate(STANDS)
      await page.screenshot({ path: join(OUT, `${long}-${name.replace(/\W+/g, '-')}-${i ? 'upright' : 'side'}.png`) })
      return stands
    }))
    const off = []
    for (const [words, box] of side) {
      const twin = upright.findIndex(([w, b]) => w === words && Math.abs(b[0] + b[2] / 2 - box[0] - box[2] / 2) < 60)
      if (twin < 0) off.push(`"${words}" is not there`)
      else if (upright[twin][1].some((n, k) => Math.abs(n - box[k]) > 1)) off.push(`"${words}" ${box} stands ${upright[twin][1]}`)
      if (twin >= 0) upright.splice(twin, 1)
    }
    for (const [words] of upright) off.push(`"${words}" is there only upright`)
    check(side.length > 3 && off.length === 0, `${name}: ${side.length} words and buttons`, off)
  }
  const errors = pages.flatMap((p) => p.errors)
  check(errors.length === 0, 'no page errors', errors)
  for (const page of pages) await page.context().close()
}
await browser.close()
console.log(failed ? `\n${failed} FAILED` : '\nall pass')
process.exit(failed ? 1 : 0)
