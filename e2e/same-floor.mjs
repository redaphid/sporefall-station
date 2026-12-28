// Every tile of a floor is as wide as the next. The world is drawn at three quarters of
// the page's size; with a room or a player dead centre, the edges of its tiles fell on
// exact halves of a px there, and the last bit of a float chose which way each was
// rounded. Some columns came out a px narrow or wide, with dark lines from wall to wall.
// And where three quarters of the height is no whole number, the last row stayed black.
//
// The floor here has one ruled picture for every tile, so each must look exactly like
// the one beside it, to the very edges of the glass.
//
// Run: BASE_URL=http://127.0.0.1:4173 node e2e/same-floor.mjs   (pictures in $E2E_OUT/same-floor/)
// ONLY=844x390 looks at one size.

import { chromium } from 'playwright'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { OUT as FILMS } from './lib.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(FILMS, 'same-floor')
rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
const SCREENS = ['640x360', '667x375', '740x360', '780x360', '800x360', '844x390', '852x393', '896x414', '915x412', '932x430', '1280x720', '1920x1080']
const SIZES = process.env.ONLY ? [process.env.ONLY] : SCREENS

const fixture = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../src/game/__fixtures__/blackout-run.json'), 'utf8'))
/** A room with nobody but player one, on the spot. */
const room = (W, H, x, y) => {
  const rows = Array.from({ length: H }, (_, y) => (y === 0 || y === H - 1 ? '#'.repeat(W) : `#${'.'.repeat(W - 2)}#`))
  const player = { ...structuredClone(fixture.entities.find((e) => e.archetype === 'player')), id: 1, pos: { x, y }, prevPos: { x, y } }
  const { modifier: _no, ...w } = fixture
  return { ...w, entities: [player], nextId: 2, events: [], level: { rows, spawn: { x, y }, exit: { x: W - 2, y: H - 2 } } }
}
const ROOMS = {
  // Smaller than most screens: then the room is in the middle of the glass.
  small: { level: room(26, 15, 5.5, 7.5), W: 26, H: 15 },
  // Larger than all of them: the player is.
  large: { level: room(140, 90, 60.5, 40.5), W: 140, H: 90 },
}

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const drawing = await browser.newPage()
const paint = (blank) =>
  drawing.evaluate(async (blank) => {
    const c = new OffscreenCanvas(64, 64)
    const g = c.getContext('2d')
    if (!blank) {
      g.fillStyle = '#8a949c'
      g.fillRect(0, 0, 64, 64)
      g.fillStyle = '#1c2024'
      for (let i = 0; i < 64; i += 8) {
        g.fillRect(i + ((i / 8) % 4), 0, 1, 64) // no two lines at the same place in their eighth
        g.fillRect(0, i + ((i / 8) % 4), 64, 1)
      }
    }
    const bytes = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer())
    return btoa(String.fromCharCode(...bytes))
  }, blank)
const [RULED, NOTHING] = [Buffer.from(await paint(false), 'base64'), Buffer.from(await paint(true), 'base64')]

let failures = 0
for (const size of SIZES)
  for (const [name, { level, W, H }] of Object.entries(ROOMS)) {
    const [width, height] = size.split('x').map(Number)
    const phone = width < 960
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, hasTouch: phone, isMobile: phone, serviceWorkers: 'block' })
    await ctx.route(/\/art-\w+\.bin$/, (r) => r.abort()) // all the art in one file: without it the files come one by one
    await ctx.route(/\/tiles\/[^/]+\.png/, (r) => r.fulfill({ contentType: 'image/png', body: /overlay|cap/.test(r.request().url()) ? NOTHING : RULED }))
    const page = await ctx.newPage()
    await page.goto(`${BASE}/?mode=solo&debug&e2e=1&seed=7&world=@inline&draft=off`)
    await page.waitForFunction(() => !!window.__loadWorld, null, { timeout: 90000 })
    await page.evaluate((w) => window.__loadWorld(w), level)
    await page.waitForFunction(() => window.world?.tick > 40, null, { timeout: 90000 })
    // The floor on the glass, without its walls and what they throw on it.
    const at = await page.evaluate(([W, H]) => {
      const [a, b, me] = [window.__project(2, 2), window.__project(W - 2, H - 2), world.entities.find((e) => e.playerCtl).pos]
      return { l: Math.max(0, Math.ceil(a.x)), t: Math.max(0, Math.ceil(a.y)), r: Math.min(innerWidth, Math.floor(b.x)), b: Math.min(innerHeight, Math.floor(b.y)), tile: window.__project(3, 2).x - a.x, me: window.__project(me.x, me.y) }
    }, [W, H])
    await page.addStyleTag({ content: 'body *{visibility:hidden!important}canvas{visibility:visible!important}' })
    await page.waitForTimeout(700)
    const shot = await page.screenshot({ path: join(OUT, `${size}-${name}.png`) })
    await ctx.close()
    const off = await drawing.evaluate(
      async ([b64, at]) => {
        const img = new Image()
        img.src = `data:image/png;base64,${b64}`
        await img.decode()
        const c = new OffscreenCanvas(img.width, img.height).getContext('2d')
        c.drawImage(img, 0, 0)
        const { data, width } = c.getImageData(0, 0, img.width, img.height)
        const tile = Math.round(at.tile)
        const near = (x, y) => Math.abs(x - at.me.x) < 2 * tile && Math.abs(y - at.me.y) < 2.5 * tile
        const differs = (x, y, u, v) => Math.max(...[0, 1, 2].map((k) => Math.abs(data[(y * width + x) * 4 + k] - data[(v * width + u) * 4 + k]))) > 30
        /** Rows or columns that are not what they are a tile further on. */
        const odd = (from, to, other, end, down) => {
          const found = []
          for (let i = from; i < to - tile; i++) {
            let [bad, all] = [0, 0]
            for (let j = other; j < end; j++) {
              const [x, y, u, v] = down ? [j, i, j, i + tile] : [i, j, i + tile, j]
              if (near(x, y) || near(u, v)) continue
              all++
              if (differs(x, y, u, v)) bad++
            }
            if (bad > all / 3) found.push(i)
          }
          return found
        }
        return { columns: odd(at.l, at.r, at.t, at.b, false), rows: odd(at.t, at.b, at.l, at.r, true) }
      },
      [shot.toString('base64'), at],
    )
    const ok = off.columns.length + off.rows.length === 0
    if (!ok) failures++
    console[ok ? 'log' : 'error'](`  ${ok ? 'ok' : 'FAIL'} — ${size}, a ${name} room: ${ok ? 'every tile is like the next' : `not like a tile further on: columns ${JSON.stringify(off.columns)}, rows ${JSON.stringify(off.rows)}`}`)
  }
await browser.close()
console.log(failures ? `\n${failures} FAILED` : '\nall ok')
process.exit(failures ? 1 : 0)
