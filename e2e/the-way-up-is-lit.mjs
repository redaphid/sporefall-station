// Wren had the canister, the way out was open, and there were sixteen seconds on the
// floor to go. The only thing on the glass that shone was a green button. Wren took it
// for the way up.
//
//   • alone and down: what is green is the line that says when, and no button is
//   • "Run it back" and "New Seed" ask first, and the safe answer is where the thumb is
//   • hammering ends nothing; the run is there when you get up, less what the line named
//   • with a controller nothing is chosen, so A does nothing until somebody points
//   • once the run is over the button is green again, and one tap runs it back
//   • a card with a blast in it says how much of you it takes, inside its own card
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] [ONLY=<scene>] node e2e/the-way-up-is-lit.mjs

import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { OUT as FILMS } from './lib.mjs'
import { PADS } from './pads.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(FILMS, 'the-way-up-is-lit')
mkdirSync(OUT, { recursive: true })
let failures = 0
let played = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(got)}`}`)
  if (!ok) failures++
}

const HELPERS = () => {
  window.me = () => world.entities.find((e) => e.playerCtl)
  /** Everything there is to lose, and the one thing there is not. */
  window.load = () => {
    const p = window.me()
    p.loadout.inventory = [
      { itemId: 'rivetDriver', qty: 1, mods: [{ id: 'rapid', stacks: 1 }] },
      { itemId: 'scatterFunnel', qty: 1 },
      { itemId: 'grenade', qty: 2 },
      { itemId: 'keycard.wing2', qty: 1 },
    ]
    p.loadout.activeSlot = 0
    p.combat.weapon = 'rivetDriver'
    p.playerCtl.cash = 58
  }
  window.fall = (left = 900) => {
    const p = window.me()
    p.health.hp = 0
    p.playerCtl.downed = { bleedTicks: left, reviveProgress: 0 }
  }
  window.deal = (offer) => (window.me().playerCtl.draft = { offer, cursor: 0, until: world.tick + 590, held: 0 })
  const GREEN = 'rgb(127, 209, 127)'
  const seen = (e) => !!e && e.getClientRects().length > 0
  const box = (e) => e.getBoundingClientRect()
  const inside = (a, b) => a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5
  const glass = () => ({ left: 0, top: 0, right: innerWidth, bottom: innerHeight })
  window.screen_ = () => {
    const line = document.querySelector('#stats')
    const buttons = [...document.querySelectorAll('#btnRow button')].filter(seen)
    const parts = [document.querySelector('#headline'), line, ...buttons].map(box)
    const touch = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5
    return {
      up: seen(document.querySelector('#headline')),
      line: line.textContent,
      lineGreen: getComputedStyle(line).color === GREEN,
      dialLit: getComputedStyle(document.querySelector('[data-role="revive-dial"]')).filter.includes(GREEN),
      green: buttons.filter((b) => getComputedStyle(b).backgroundColor === GREEN).map((b) => b.textContent),
      labels: buttons.map((b) => b.textContent),
      ringed: buttons.filter((b) => b === document.activeElement).map((b) => b.textContent),
      onGlass: parts.every((b) => inside(b, glass())),
      apart: parts.every((a, i) => parts.slice(i + 1).every((b) => !touch(a, b))),
    }
  }
  window.cards = () =>
    [...document.querySelectorAll('.draft-card')].map((c) => {
      const warn = c.querySelector('.draft-warn')
      return {
        id: c.dataset.modId,
        warn: seen(warn) ? warn.textContent : '',
        out: [
          ...(inside(box(c), glass()) ? [] : ['the card, of the glass']),
          ...[...c.children].filter((e, i) => box(e).height && !inside(box(e), i ? box(c) : glass())).map((e) => e.textContent),
        ],
      }
    })
}

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const scene = async (name, [width, height, touch = true], play) => {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return
  played++
  console.log(`${name} ${width}x${height}`)
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: touch, isMobile: touch })
  await ctx.addInitScript(PADS)
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e)))
  await page.goto(`${BASE}/?mode=solo&debug&e2e=1&draft=off&seed=3`)
  await page.waitForFunction(() => window.world?.tick > 5, null, { timeout: 90000 })
  await page.evaluate(HELPERS)
  await play(page, {
    shot: (label) => page.screenshot({ path: join(OUT, `${name}-${label}.png`) }),
    look: () => page.evaluate(() => window.screen_()),
    epoch: () => page.evaluate(() => window.__sporefall.peekView().runEpoch),
    press: async (label, times = 1) => {
      const b = await page.getByRole('button', { name: label }).boundingBox()
      for (let i = 0; i < times; i++) {
        const [x, y] = [b.x + b.width / 2, b.y + b.height / 2]
        await (touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y))
        await page.waitForTimeout(60)
      }
      await page.waitForTimeout(300)
    },
  })
  check(errs.length === 0, 'the page threw nothing', errs)
  await ctx.close()
}

const SIZES = {
  least: [568, 320],
  small: [667, 375],
  phone: [740, 360],
  long: [844, 390],
  large: [932, 430],
  upright: [360, 740],
  laptop: [1280, 720, false],
  tv: [1920, 1080, false],
}
const fallen = async (page, left) => {
  await page.evaluate((left) => (window.load(), window.fall(left)), left)
  await page.waitForFunction(() => window.screen_().up, null, { timeout: 20000 })
  await page.waitForTimeout(900) // hands come to rest before the screen listens to them
}

for (const [size, glass] of Object.entries(SIZES)) {
  await scene(`down-${size}`, glass, async (page, { shot, look, epoch, press }) => {
    const run = await epoch()
    await fallen(page, 900)
    const down = await look()
    await shot('1-down')
    check(/^You'll get up on your own in \d+s, minus weapons, mods and scrip$/.test(down.line), 'the line says when, and all that it costs', down.line)
    check(down.lineGreen && down.dialLit && down.green.length === 0, 'the line and the dial are lit, and no button is', down)
    check(down.onGlass && down.apart, 'title, line and buttons are on the glass and apart', down)

    await press('Run it back')
    const asked = await look()
    await shot('2-asked')
    check(/^You're up again in \d+s\. Start over anyway\?$/.test(asked.line), 'it asks, and says how long it is still', asked.line)
    check(asked.labels.join() === 'Keep playing,End the run', 'with the safe answer first', asked.labels)
    check(asked.onGlass && asked.apart, 'the question is on the glass, its parts apart', asked)
    await press('Keep playing')
    check((await look()).labels[0] === 'Run it back' && (await epoch()) === run, 'Keep playing keeps it', await look())
    await press('Run it back', 9)
    check((await epoch()) === run, 'nine taps in half a second end nothing', await epoch())
    if ((await look()).labels[0] === 'Keep playing') await press('Keep playing')

    await page.evaluate(() => (window.me().playerCtl.downed.bleedTicks = 45))
    await page.waitForFunction(() => !window.screen_().up, null, { timeout: 20000 })
    const left = await page.evaluate(() => ({ things: window.me().loadout.inventory.map((i) => [i.itemId, i.mods?.length ?? 0].join(':')), cash: window.me().playerCtl.cash }))
    check(left.things.join() === 'rivetDriver:0,keycard.wing2:0' && left.cash === 0, 'on their feet, less just what the line named', left)
    await page.waitForTimeout(500)
    await shot('3-up')

    await page.evaluate(() => (world.gameOver = true))
    await page.waitForFunction(() => window.screen_().up, null, { timeout: 20000 })
    await page.waitForTimeout(900)
    const over = await look()
    await shot('4-over')
    check(over.green.join() === 'Run it back' && !over.lineGreen && !over.dialLit, 'the run is over: now it is the button that is lit', over)
    await press('Run it back')
    await page.waitForFunction((run) => window.__sporefall.peekView().runEpoch !== run, run, { timeout: 20000 }).catch(() => {})
    check((await epoch()) !== run, 'and one tap runs it back', await epoch())
  })
}

await scene('answer', SIZES.phone, async (page, { epoch, press, look }) => {
  const run = await epoch()
  await fallen(page, 480)
  await press('New Seed')
  check((await look()).labels[1] === 'End the run', 'New Seed asks as well', await look())
  await press('End the run')
  await page.waitForFunction((run) => window.__sporefall.peekView().runEpoch !== run, run, { timeout: 20000 }).catch(() => {})
  check((await epoch()) !== run, 'whoever means it has a new run in two taps', await epoch())
})

await scene('pad', SIZES.tv, async (page, { shot, epoch, look }) => {
  const [A, RIGHT] = [0, 15]
  const tap = async (b) => {
    await page.evaluate((b) => window.press(0, b, true), b)
    await page.waitForTimeout(90)
    await page.evaluate((b) => window.press(0, b, false), b)
    await page.waitForTimeout(150)
  }
  const run = await epoch()
  await page.evaluate(() => window.plugIn(1))
  await tap(A)
  await fallen(page, 900)
  await page.waitForTimeout(800)
  for (let i = 0; i < 6; i++) await tap(A)
  const idle = await look()
  await shot('1-nothing-chosen')
  check(idle.ringed.length === 0 && idle.labels[0] === 'Run it back' && (await epoch()) === run, 'A, six times: nothing is chosen and nothing happens', idle)
  await tap(RIGHT)
  check((await look()).ringed.join() === 'Run it back', 'a direction, and the first one is', await look())
  await tap(A)
  const asked = await look()
  await shot('2-asked')
  check(asked.labels.join() === 'Keep playing,End the run', 'A asks', asked)
  await tap(A)
  check((await epoch()) === run && (await look()).labels[0] === 'Run it back', 'and A again keeps the run', await look())
})

for (const [size, glass] of Object.entries(SIZES)) {
  await scene(`cards-${size}`, glass, async (page, { shot }) => {
    const hand = async (offer, mods) => {
      await page.evaluate(([offer, mods]) => {
        window.me().loadout.inventory[0].mods = mods.map((id) => ({ id, stacks: 1 }))
        window.deal(offer)
      }, [offer, mods])
      await page.locator('.draft-card').first().waitFor({ state: 'visible', timeout: 10000 })
      await page.waitForTimeout(400)
      return page.evaluate(() => window.cards())
    }
    const first = await hand(['detonator', 'explosive', 'shock'], [])
    await shot('first')
    check(first.map((c) => c.warn).join('|') === 'Up close you lose 20% health|Up close you lose 12% health|If you are wet, it zaps you too', 'each says what it takes', first)
    check(first.every((c) => c.out.length === 0), 'every word is in its card, every card on the glass', first.map((c) => c.out))
    const second = await hand(['detonator', 'explosive', 'frost'], ['detonator', 'explosive', 'heavy'])
    await shot('second')
    check(second.map((c) => c.warn).join('|') === 'Up close you lose 40% health|Up close you lose 23% health|', 'a second one says more', second)
    check(second.every((c) => c.out.length === 0), 'and still fits', second.map((c) => c.out))
  })
}

await browser.close()
console.log(!played ? 'no such scene' : failures ? `${failures} FAILED` : 'all passed')
process.exit(failures || !played ? 1 : 0)
