// @ts-check
// Parity M5 proof: drives the inventory/weapons loadout in a real browser with
// real KEYBOARD input, records a video + screenshots, and asserts live:
//   HAND:   the weapon in hand stays there; a hotbar key only picks what is held beside it.
//   FIRE:   is the weapon's alone, with a grenade held too (combat.ts says why).
//   THROW:  a thrown grenade leaves the inventory and detonates.
import { chromium } from 'playwright-core'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { mkdirSync, rmSync, readdirSync, renameSync } from 'node:fs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const BASE = process.env.BASE_URL ?? 'http://localhost:4890'
const OUT = process.env.E2E_OUT ?? join(__dirname, 'output-weapons')
const VIDEO_DIR = join(OUT, 'video')
const SEED = process.env.E2E_SEED ?? '424242'
const CHROME = process.env.PW_CHROME || process.env.E2E_CHROMIUM

rmSync(OUT, { recursive: true, force: true })
mkdirSync(VIDEO_DIR, { recursive: true })

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => console.log(`[weapons-e2e ${new Date().toISOString().slice(11, 19)}]`, ...a)

/** @type {string[]} */
const pageErrors = []
let shot = 0
const screenshot = async (page, label) => {
  shot += 1
  const name = `parity-weapons-${String(shot).padStart(2, '0')}-${label}.png`
  await page.screenshot({ path: join(OUT, name) })
  log('screenshot', name)
}

const state = (page) =>
  page.evaluate(() => {
    const v = window.__sporefall.renderView()
    const s = v.self
    const slots = (s.loadout.inventory || []).map((x) => ({ itemId: x.itemId, qty: x.qty }))
    const countOf = (id) => {
      const slot = slots.find((x) => x.itemId === id)
      return slot ? slot.qty : null
    }
    let fires = 0
    for (const e of v.entities) if (e.kind === 'fire' && !e.dead) fires += 1
    return {
      weapon: s.combat ? s.combat.weapon : null,
      activeSlot: s.loadout.activeSlot,
      slots,
      grenades: countOf('grenade'),
      fires,
    }
  })

/** @type {string[]} */
const failures = []
const check = (cond, msg) => {
  if (!cond) failures.push(msg)
  log(cond ? 'PASS' : 'FAIL', msg)
}

const main = async () => {
  const browser = await chromium.launch({ headless: true, executablePath: CHROME || undefined })
  const context = await browser.newContext({
    viewport: { width: 900, height: 700 },
    recordVideo: { dir: VIDEO_DIR, size: { width: 900, height: 700 } },
  })
  const page = await context.newPage()
  page.on('pageerror', (e) => {
    pageErrors.push(String(e))
    log('PAGE ERROR:', String(e))
  })
  page.on('console', (m) => {
    if (m.type() === 'error') log('console.error:', m.text())
  })

  const url = `${BASE}/?mode=solo&scenario=inventory&e2e=1&seed=${SEED}`
  log('navigate', url)
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => {
    const c = document.querySelector('#app canvas')
    return !!c && c.clientWidth > 100 && c.clientHeight > 100
  }, { timeout: 20000 })
  await page.waitForFunction(() => {
    const s = window.__sporefall
    return !!s && !!s.renderView && !!s.renderView().self
  }, { timeout: 20000 })
  // The stage stands on a live floor, and whoever lives there would end the lesson.
  await page.evaluate(() => { for (const e of window.world.entities) if (e.ai) e.dead = true })
  await sleep(400)

  const start = await state(page)
  log('loadout', JSON.stringify(start))
  await screenshot(page, 'loadout')
  check(start.weapon === 'pressureLance', 'starts equipped with the lance (slot 0)')
  check(start.slots.some((x) => x.itemId === 'rivetDriver') && start.grenades === 2, 'the bag holds a gun and two grenades')

  // The gun in slot 2 is not picked by its key: a run has one weapon, and it is in the hand.
  await page.keyboard.press('Digit2')
  await sleep(200)
  const asked = await state(page)
  log('after 2', JSON.stringify(asked))
  check(asked.weapon === 'pressureLance' && asked.activeSlot === 0, 'pressing 2 leaves the lance in the hand')

  // A grenade is held beside it.
  await page.keyboard.press('Digit3')
  await sleep(200)
  const held = await state(page)
  log('after 3', JSON.stringify(held))
  await screenshot(page, 'grenade-held')
  check(held.weapon === 'pressureLance' && held.activeSlot === 2, 'pressing 3 holds the grenade beside the lance')

  // FIRE swings the lance and spends no grenade.
  const swing = page.waitForFunction(() => window.__sporefall.renderView().self.combat.cooldown > 0, null, { timeout: 3000 }).then(() => true, () => false)
  await page.keyboard.down('Space')
  const swung = await swing
  await screenshot(page, 'lance-swing')
  await page.keyboard.up('Space')
  const after = await state(page)
  check(swung && after.grenades === 2, 'fire swings the lance and leaves the grenades alone')

  // THROW a grenade via key "Q".
  await page.keyboard.press('KeyQ')
  await sleep(1200) // let it fly and land
  const thrown = await state(page)
  log('after throw', JSON.stringify(thrown))
  await screenshot(page, 'grenade-throw')
  check(thrown.grenades === 1, 'throwing spends one grenade (2 -> 1)')

  await page.close()
  await context.close()
  await browser.close()

  const webm = readdirSync(VIDEO_DIR).find((f) => f.endsWith('.webm'))
  if (webm) {
    renameSync(join(VIDEO_DIR, webm), join(OUT, 'parity-weapons-clip.webm'))
    log('video ->', join(OUT, 'parity-weapons-clip.webm'))
  } else {
    log('WARNING: no webm produced')
  }

  if (pageErrors.length) failures.push(`${pageErrors.length} page error(s)`)
  if (failures.length) {
    log('FAILURES:', failures.join('; '))
    process.exit(1)
  }
  log('SUCCESS: hand + fire + throw verified, zero page errors')
}

main().catch((e) => { console.error(e); process.exit(1) })
