// The phone rang. When Odile had hung up, the station was gone: her lamp, her sticks, a
// ring where her boots should be, and black. Somebody breathed. She walked four rooms by
// ear before she thought of closing the page.
//
// A phone may take a page's graphics chip away and give back an empty one. Here it does,
// on a real page (WEBGL_lose_context sends the very events), and everything has to be on
// the glass again as it was, to the pixel:
//
//   • floors 1, 3 and 6; a wing gone dark, a brownout, the tide, a tag at a door
//   • the last seconds shown once more, which wait for the picture as well
//   • the card that opened in the dark gets its pictures
//   • alone, the run stands still until there is something to see
//   • twice, the second time while it is still being drawn; at the menu; while the art is
//     loading; while the floor changes; on the last screen
//   • it never comes back: words, and a button that brings the run back
//   • five times: no second copy of the art is left. How long it takes on a slow phone
//
//   node e2e/picture-comes-back.mjs     (BASE_URL: a served dist/; E2E_CHROMIUM or PW_CHROME;
//                                        E2E_OUT; ONLY=<part of a name>)
// With a friend over the relay: e2e/picture-and-friends.mjs.

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { OUT as FILMS } from './lib.mjs'

const BASE = (process.env.BASE_URL ?? 'http://localhost:4173').replace(/\/$/, '')
const OUT = join(FILMS, 'picture-comes-back')
mkdirSync(OUT, { recursive: true })

let failed = 0
let played = 0
const check = (what, got, want = true) => {
  const good = typeof want === 'function' ? want(got) : JSON.stringify(got) === JSON.stringify(want)
  if (!good) failed++
  console.log(`  ${good ? 'ok  ' : 'FAIL'} ${what}: ${JSON.stringify(got)}`)
}
const browser = await chromium.launch({
  executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const scene = async (name, body, { width = 740, height = 360 } = {}) => {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return
  played++
  console.log(name)
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 1, serviceWorkers: 'block' })
  await ctx.addInitScript(() => {
    const ask = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (kind, ...how) {
      const got = ask.call(this, kind, ...how)
      // The first one in the page is the game's; pixi asks a throwaway canvas what it can do.
      if (got && /^webgl/.test(kind) && (this.isConnected || !window.chip)) window.chip = got.getExtension('WEBGL_lose_context') && { gl: got, x: got.getExtension('WEBGL_lose_context') }
      return got
    }
    window.take = () => (window.board(), window.chip.x.loseContext())
    window.give = () => window.chip.x.restoreContext()
    /** The game's own, whatever else has asked for one since. */
    window.board = () => {
      const c = [...document.querySelectorAll('canvas')].find((k) => k.getContext('webgl2'))
      if (c && c.getContext('webgl2') !== window.chip?.gl) window.chip = { gl: c.getContext('webgl2'), x: c.getContext('webgl2').getExtension('WEBGL_lose_context') }
    }
  })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => /addEventListener/.test(String(e)) || check('no page errors', String(e), ''))
  try {
    await body(page, ctx)
  } catch (e) {
    check('it got to the end', String(e).slice(0, 300), '')
  }
  await ctx.close()
}
const RUN = 'mode=solo&seed=7&draft=off&e2e=1'
const open = async (page, query = RUN) => {
  await page.goto(`${BASE}/?${query}`)
  await page.waitForFunction(() => window.world?.tick > 40, null, { timeout: 60000 })
}
const wait = (page, ms) => page.waitForTimeout(ms)
const dark = (page) => page.evaluate(() => window.__pictureGone())
const drawn = (page) => page.waitForFunction(() => !window.__pictureGone(), null, { timeout: 60000, polling: 20 })
/** Up the stairs as often as it takes, with nobody left to follow. */
const climb = async (page, to) => {
  for (let floor = await page.evaluate(() => world.floor); floor < to; floor++) {
    await page.evaluate(() => {
      const { mission, level } = world
      Object.assign(mission, { complete: true, exitUnlocked: true, lockdownTick: -1e6 })
      for (const e of world.entities) if (e.ai) e.dead = true
      const { pos, prevPos } = world.entities.find((e) => e.playerCtl)
      for (const p of [pos, prevPos]) Object.assign(p, { x: level.exit.x + 0.5, y: level.exit.y + 0.5 })
    })
    await page.waitForFunction((n) => world.floor === n, floor + 1, { timeout: 20000 })
  }
  await page.evaluate(() => (window.from = world.tick))
  await page.waitForFunction(() => world.tick > window.from + 40, null, { timeout: 20000 })
}
/** The world holds its breath, so that two pictures of it can be the same. */
const still = async (page, on = true) => {
  await page.evaluate((on) => (window.__sporefall.isPaused = on), on)
  await wait(page, 500)
}
const HUD = '#ui { opacity: 0 !important }'
/** The glass as it is, HUD aside. */
const photo = async (page, name) => {
  const style = await page.addStyleTag({ content: HUD })
  await wait(page, 300)
  const png = await page.screenshot({ path: join(OUT, `${name}.png`) })
  await style.evaluate((e) => e.remove())
  return png.toString('base64')
}
/** `off`: how many pixels in a thousand are not what they were. `lit`: how many in a hundred
 * are not black. */
const differ = (page, a, b, box) =>
  page.evaluate(async ([two, box]) => {
    const [p, q] = await Promise.all(
      two.map(async (b64) => {
        const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
        const g = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d')
        g.drawImage(bmp, 0, 0)
        return (box ? g.getImageData(box.l, box.t, box.r - box.l, box.b - box.t) : g.getImageData(0, 0, bmp.width, bmp.height)).data
      }),
    )
    let off = 0
    let lit = 0
    for (let i = 0; i < p.length; i += 4) {
      if (Math.max(...[0, 1, 2].map((c) => Math.abs(p[i + c] - q[i + c]))) > 4) off++
      if (p[i] + p[i + 1] + p[i + 2] > 90) lit++
    }
    return { off: Math.round((off / (p.length / 4)) * 10000) / 10, lit: Math.round((lit / (p.length / 4)) * 1000) / 10 }
  }, [[a, b], box])
/** Bodies that stood still are asked anew how they stand: one may hold its gun up now, or
 * look the other way. That is less than one pixel in a thousand. */
const same = ({ off, lit }) => off < 1 && lit > 5
const lostAndFound = async (page, ms = 500) => {
  await page.evaluate(() => take())
  await wait(page, ms)
  await page.evaluate(() => give())
}
/** All of it drawn anew, on a chip that nobody has touched: how it ought to look. */
const asItOughtTo = async (page, name) => {
  await still(page)
  const now = await photo(page, name)
  await page.evaluate(() => window.__setTheme('swampspace-hires'))
  return differ(page, now, await photo(page, `${name}-ought`))
}

for (const floor of [1, 3, 6])
  await scene(`floor ${floor}`, async (page) => {
    await open(page)
    await climb(page, floor)
    check('it is that floor', await page.evaluate(() => world.floor), floor)
    await still(page)
    const before = await photo(page, `floor-${floor}-before`)
    check('two pictures of it are the same', await differ(page, before, await photo(page, `floor-${floor}-again`)), same)
    await page.evaluate(() => take())
    await wait(page, 700)
    check('it is dark', await dark(page))
    await page.evaluate(() => give())
    await drawn(page)
    check('and all of it is back', await differ(page, before, await photo(page, `floor-${floor}-after`)), same)
  })

await scene('what lies over a floor', async (page) => {
  await open(page)
  await page.evaluate(() => {
    const door = world.entities.find((e) => e.kind === 'door' && !e.door?.open)
    const me = world.entities.find((e) => e.playerCtl)
    for (const e of world.entities) if (e.ai) e.dead = true
    for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]])
      if (!world.level.solid?.[(Math.floor(door.pos.y) + dy) * world.level.w + Math.floor(door.pos.x) + dx]) Object.assign(me.pos, { x: door.pos.x + dx, y: door.pos.y + dy })
    Object.assign(me.prevPos, me.pos)
  })
  await page.waitForFunction(() => window.__signs().length > 0, null, { timeout: 15000 })
  for (const what of ['none', 'brownout', 'bogTide 450']) {
    await still(page, false)
    await page.evaluate((what) => window.__verb(`modifier ${what}`), what)
    await wait(page, 1500)
    await still(page)
    const name = what.split(' ')[0]
    const [{ words, box }] = await page.evaluate(() => window.__signs())
    const before = await photo(page, `over-${name}-before`)
    await lostAndFound(page)
    await drawn(page)
    const after = await photo(page, `over-${name}-after`)
    check(`${what}: the picture`, await differ(page, before, after), same)
    check(`${what}: the words "${words}"`, await differ(page, before, after, box), ({ off, lit }) => off < 1 && lit > 5)
  }
})

await scene('a wing gone dark', async (page) => {
  await open(page)
  await climb(page, 3)
  await page.evaluate(() => void (world.director.nextLightsAt = world.tick + 5))
  await page.waitForFunction(() => world.director.dark, null, { timeout: 20000 })
  await wait(page, 2500)
  await still(page)
  const before = await photo(page, 'wing-before')
  await lostAndFound(page)
  await drawn(page)
  check('is as dark as it was', await differ(page, before, await photo(page, 'wing-after')), ({ off, lit }) => off < 3 && lit > 5) // a gun held up again has a light on it
})

await scene('while the end is shown once more', async (page) => {
  await open(page)
  await page.evaluate(() => {
    world.revivesLeft = 0
    const me = world.entities.find((e) => e.playerCtl)
    me.health.hp = 40
    for (const e of world.entities) if (e.ai) e.dead = true
    for (const dx of [5, -5]) sporefall.verb(`spawn npc mutant ${me.pos.x + dx} ${me.pos.y}`)
  })
  await page.waitForFunction(() => world.gameOver, null, { timeout: 60000 })
  const again = page.locator('[data-role=see-again]')
  await again.waitFor({ state: 'visible', timeout: 20000 })
  await again.tap()
  const strip = page.locator('[data-role=reel-strip]')
  const left = async () => Number(/\d+/.exec(await strip.innerText())?.[0] ?? 0)
  await wait(page, 1500)
  await page.evaluate(() => take())
  await wait(page, 200)
  const then = await left()
  await wait(page, 2500)
  check('the film stands still in the dark, too', (await left()) - then, 0)
  await page.evaluate(() => give())
  await drawn(page)
  await wait(page, 400)
  const png = await page.screenshot({ path: join(OUT, 'reel.png') })
  check('and then there is a picture', (await differ(page, png.toString('base64'), png.toString('base64'))).lit, (n) => n > 20)
  await page.waitForFunction(() => !document.querySelector('[data-role=reel]'), null, { timeout: 30000 })
  check('it runs to its end, and the card is back', await page.locator('#restart').isVisible())
})

await scene('a card that opens in the dark', async (page) => {
  await open(page)
  await page.evaluate(() => {
    take()
    // One that nobody has asked for a picture of yet.
    world.entities.find((e) => e.playerCtl).combat.weapon = 'coilRepeater'
  })
  await page.click('[data-role="pause-button"]')
  await wait(page, 500)
  const art = () => page.evaluate(() => [...document.querySelectorAll('.sf-gun-art img')].filter((i) => i.checkVisibility()).map((i) => i.naturalWidth))
  check('its gun is not there yet', await art(), [1])
  await page.screenshot({ path: join(OUT, 'card-dark.png') })
  await page.evaluate(() => give())
  await drawn(page)
  await wait(page, 200)
  check('and then it is', await art(), (w) => w.length === 1 && w[0] > 8)
  await page.screenshot({ path: join(OUT, 'card.png') })
})

await scene('alone, the run waits', async (page) => {
  await open(page)
  const at = () => page.evaluate(() => world.tick)
  await page.evaluate(() => take())
  await wait(page, 300)
  const then = await at()
  await wait(page, 1500)
  check('not a tick goes by in the dark', (await at()) - then, 0)
  await page.evaluate(() => give())
  await drawn(page)
  await wait(page, 700)
  check('and then it goes on', (await at()) - then, (n) => n > 5)
  // Played by hand it is paused as well: they come back to the card, and not into a fight.
  await page.goto(`${BASE}/?mode=solo&seed=7&draft=off`)
  await page.waitForFunction(() => window.world?.tick > 40, null, { timeout: 60000 })
  await page.evaluate(() => take())
  await wait(page, 500)
  check('by hand: the pause card is up', await page.locator('[data-role="pause-title"]').isVisible())
  await page.evaluate(() => give())
  await wait(page, 3000)
  const paused = await at()
  await page.getByRole('button', { name: 'Resume' }).tap()
  await wait(page, 700)
  check('and Resume goes on', (await at()) - paused, (n) => n > 5)
})

await scene('twice, and again while it is being drawn', async (page) => {
  await open(page)
  await still(page)
  const before = await photo(page, 'twice-before')
  await lostAndFound(page)
  await drawn(page)
  // The chip is there again, the drawing has begun, and it goes once more.
  await page.evaluate(() => {
    window.again = 0
    window.chip.gl.canvas.addEventListener('webglcontextrestored', () => (window.again++, window.chip.x.loseContext()), { once: true })
  })
  await lostAndFound(page)
  await page.waitForFunction(() => window.again === 1, null, { timeout: 10000 })
  await wait(page, 1500)
  check('it does not take half of it for all', await dark(page))
  await page.evaluate(() => give())
  await drawn(page)
  check('all of it is back', await differ(page, before, await photo(page, 'twice-after')), same)
  // And in the middle of a stroke: while the driver is putting a shader together.
  await page.evaluate(() => {
    const { gl, x } = window.chip
    const { linkProgram } = gl
    let links = 0
    gl.linkProgram = (program) => {
      linkProgram.call(gl, program)
      if (++links === 2) x.loseContext()
    }
    window.links = () => links
  })
  await lostAndFound(page)
  await page.waitForFunction(() => window.links() >= 2 && window.chip.gl.isContextLost(), null, { timeout: 10000 })
  await wait(page, 1500)
  check('nor does it when a shader is cut off', await dark(page))
  await page.evaluate(() => give())
  await drawn(page)
  check('and all of it is back again', await differ(page, before, await photo(page, 'twice-stroke')), same)
})

await scene('at the menu', async (page) => {
  await page.goto(`${BASE}/?e2e=1&seed=7&draft=off`)
  await page.waitForSelector('[data-role="start-menu"]', { timeout: 60000 })
  await wait(page, 500)
  await lostAndFound(page)
  await wait(page, 100)
  await page.getByText('Solo run', { exact: false }).first().tap()
  await page.waitForFunction(() => window.world?.tick > 40, null, { timeout: 60000 })
  await drawn(page)
  check('the run looks as it ought to', await asItOughtTo(page, 'menu'), same)
})

await scene('while the art is loading', async (page) => {
  let files = 0
  await page.route(/\/themes\/|light-art|\.bin$/, async (r) => {
    if (++files === 4) {
      await page.evaluate(() => take()).catch(() => {})
      setTimeout(() => void page.evaluate(() => give()).catch(() => {}), 500)
    }
    await r.continue()
  })
  await open(page)
  await drawn(page)
  check('files asked for by then', files, (n) => n >= 4)
  check('the run looks as it ought to', await asItOughtTo(page, 'loading'), same)
})

await scene('while the floor changes', async (page) => {
  await open(page)
  await page.evaluate(() => {
    const look = () => (world.floor === 2 ? take() : requestAnimationFrame(look))
    look()
  })
  await page.evaluate(() => {
    const { mission, level } = world
    Object.assign(mission, { complete: true, exitUnlocked: true, lockdownTick: -1e6 })
    const { pos, prevPos } = world.entities.find((e) => e.playerCtl)
    for (const p of [pos, prevPos]) Object.assign(p, { x: level.exit.x + 0.5, y: level.exit.y + 0.5 })
  })
  await page.waitForFunction(() => window.__pictureGone(), null, { timeout: 20000 })
  await wait(page, 500)
  await page.evaluate(() => give())
  await drawn(page)
  check('it is the new floor', await page.evaluate(() => world.floor), 2)
  await page.evaluate(() => { for (const e of world.entities) if (e.ai) e.dead = true })
  await wait(page, 1500)
  check('as it ought to look', await asItOughtTo(page, 'stairs'), same)
})

await scene('on the last screen', async (page) => {
  await open(page)
  await page.evaluate(() => {
    world.revivesLeft = 0
    for (const e of world.entities) if (e.playerCtl) Object.assign(e, { dead: true })
  })
  await page.waitForFunction(() => world.gameOver && document.querySelector('#headline')?.checkVisibility(), null, { timeout: 20000 })
  await lostAndFound(page)
  await drawn(page)
  await wait(page, 800)
  await page.screenshot({ path: join(OUT, 'last-screen.png') })
  check('as it ought to look', await asItOughtTo(page, 'last'), same)
  await still(page, false)
  await page.locator('#restart').tap()
  await page.waitForFunction(() => !world.gameOver && world.tick > 10, null, { timeout: 20000 })
  check('Run it back runs', true)
})

await scene('it never comes back', async (page) => {
  await page.goto(`${BASE}/`)
  await page.getByText('Solo run', { exact: false }).first().tap()
  await page.waitForFunction(() => window.world?.tick > 100, null, { timeout: 60000 })
  const seed = await page.evaluate(() => world.seed)
  await page.evaluate(() => take())
  const card = page.locator('[data-role="no-picture"]')
  await wait(page, 5000)
  check('not a word for the first five seconds', await card.count(), 0)
  await card.waitFor({ timeout: 10000 })
  check('then it says', (await card.innerText()).replace(/\s+/g, ' '), 'The picture is gone This device took it away and has not given it back. Your run is kept. Load the game again')
  await page.screenshot({ path: join(OUT, 'never.png') })
  await Promise.all([page.waitForEvent('load'), card.getByRole('button').tap()])
  await page.waitForSelector('[data-role="start-menu"], [data-role="pause-title"]', { timeout: 60000 })
  const solo = page.getByText(/Solo run|solo run/).first()
  if (await solo.isVisible()) await solo.tap()
  await page.waitForFunction(() => window.world?.tick > 100, null, { timeout: 60000 })
  check('and it is the same run', await page.evaluate(() => world.seed), seed)
})

await scene('it comes back after the words', async (page) => {
  await open(page)
  await page.evaluate(() => take())
  const card = page.locator('[data-role="no-picture"]')
  await card.waitFor({ timeout: 15000 })
  check('a run that a link names is not kept, and it does not say so', /kept/.test(await card.innerText()), false)
  await page.evaluate(() => give())
  await drawn(page)
  await wait(page, 200)
  check('the card goes by itself', await card.count(), 0)
})

await scene('five times', async (page, ctx) => {
  await open(page)
  const cdp = await ctx.newCDPSession(page)
  const heap = async () => {
    await cdp.send('HeapProfiler.collectGarbage')
    await cdp.send('HeapProfiler.collectGarbage')
    return (await cdp.send('Runtime.getHeapUsage')).usedSize / 1e6
  }
  const sizes = []
  for (let i = 0; i < 6; i++) {
    await lostAndFound(page, 200)
    await drawn(page)
    await wait(page, 600)
    sizes.push(Math.round((await heap()) * 10) / 10)
  }
  check('MB after each', sizes, (s) => s[5] - s[0] < 5)
})

await scene('a slow phone', async (page, ctx) => {
  await open(page)
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  await page.evaluate(() => take())
  await wait(page, 800)
  const from = Date.now()
  await page.evaluate(() => give())
  await drawn(page)
  check('ms until it is whole, at a quarter of the speed', Date.now() - from, (ms) => ms < 6000)
})

await browser.close()
if (!played) throw new Error(`no scene is called "${process.env.ONLY}"`)
console.log(failed ? `[picture-comes-back] ${failed} failed` : '[picture-comes-back] as it was')
process.exit(failed ? 1 : 0)
