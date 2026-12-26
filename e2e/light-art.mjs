// ONE DOWNLOAD FOR THE ART: the page reads the light pack (src/render/lightPack.ts),
// and the art files for whatever it cannot give. The unit tests check the format and
// the loader with a pretend decoder; here a real browser meets a server that lies.
//
//   • whole: one pack, not one art file, and every picture in it is, to this
//     browser, the same picture as the file it stands for
//   • missing (the site answers with its own page), gone (404), cut off, broken off,
//     garbled, silent: the game starts all the same, from the files
//   • a pack of art with one sprite of its own: that one from its file
//   • with the offline copy: a second visit without any network
//
// Run: ./e2e/run-light-art.sh   (builds, then serves dist/ itself on its own port)
// Pictures of the first room land in $E2E_OUT/light-art/.

import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'
import { OUT as FILMS } from './lib.mjs'

const DIST = 'dist'
const PORT = Number(process.env.PORT ?? 4988)
const BASE = `http://localhost:${PORT}`
const OUT = join(FILMS, 'light-art')
mkdirSync(OUT, { recursive: true })

const PACK = `/assets/${readdirSync(join(DIST, 'assets')).find((f) => /^art-.*\.bin$/.test(f))}`
const MANIFEST = '/themes/swampspace-hires/manifest.json'
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.webmanifest': 'application/manifest+json' }

let failures = 0
const check = (what, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok' : 'FAIL'} — ${what}${ok ? '' : `: got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`}`)
  if (!ok) failures++
}

/** What the server does with the pack, and what it was asked for. */
let mood = 'whole'
let asked = []
/** The service worker would fetch everything again behind the page: it gets its own part. */
let offlineCopy = false
const pack = readFileSync(join(DIST, PACK))
/** The pack with one byte in every seventh picture wrong. */
const garbled = () => {
  const out = Buffer.from(pack)
  const size = out.readUInt32BE(8)
  let at = 12 + size
  JSON.parse(out.toString('utf8', 12, at)).forEach(([, bytes], i) => {
    if (i % 7 === 0) out[at + Math.floor(bytes / 2)] ^= 0x55
    at += bytes
  })
  return out
}
const send = (res, body, type = 'application/octet-stream', status = 200) => {
  res.writeHead(status, { 'content-type': type, 'content-length': body.length, 'cache-control': 'no-store' })
  res.end(body)
}
const packAnswers = {
  whole: (res) => send(res, pack),
  missing: (res) => send(res, readFileSync(join(DIST, 'index.html')), 'text/html'),
  gone: (res) => send(res, Buffer.from('not here'), 'text/plain', 404),
  garbled: (res) => send(res, garbled()),
  // Ends as if that were all of it.
  'cut off': (res) => (res.writeHead(200), res.end(pack.subarray(0, pack.length / 2))),
  // The line drops: the browser knows more should have come.
  'broken off': (res) => {
    res.writeHead(200, { 'content-length': pack.length })
    res.write(pack.subarray(0, pack.length / 2), () => setTimeout(() => res.destroy(), 50))
  },
  silent: (res) => {
    res.writeHead(200, { 'content-length': pack.length })
    res.write(pack.subarray(0, pack.length / 2))
  },
}
const MINE = '/themes/swampspace-hires/chars/mine.png'
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, BASE).pathname)
  asked.push(path)
  if (path === '/sw.js' && !offlineCopy) return send(res, Buffer.from('not now'), 'text/plain', 404)
  if (path === PACK) return (packAnswers[mood] ?? packAnswers.whole)(res)
  if (mood === 'its own sprite' && path === MANIFEST) {
    const manifest = JSON.parse(readFileSync(join(DIST, MANIFEST), 'utf8'))
    manifest.sprites['unit.player'] = 'chars/mine.png'
    return send(res, Buffer.from(JSON.stringify(manifest)), 'application/json')
  }
  let file = join(DIST, normalize(path === MINE ? '/themes/swampspace-hires/items/default.png' : path))
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html')
  send(res, readFileSync(file), TYPES[extname(file)])
}).listen(PORT)

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const PHONE = { viewport: { width: 740, height: 360 }, hasTouch: true, isMobile: true }
const artFiles = () => new Set(asked.filter((p) => p.startsWith('/themes/') && p.endsWith('.png'))).size
const packs = () => asked.filter((p) => p === PACK).length
const errorsOf = (page) => {
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  return errors
}
const IN = () => window.world?.tick > 20
/** A run on a fixed level, opened with the pack in the given state. */
const visit = async (name) => {
  console.log(name)
  mood = name
  asked = []
  const context = await browser.newContext(PHONE)
  const page = await context.newPage()
  const errors = errorsOf(page)
  const from = Date.now()
  await page.goto(`${BASE}/?mode=solo&seed=3&draft=off&debug`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(IN, null, { timeout: 120_000, polling: 100 })
  const took = Date.now() - from
  await page.screenshot({ path: join(OUT, `${name.replaceAll(' ', '-')}.png`) })
  check('no page errors', errors, [])
  return { page, took, close: () => context.close() }
}

const total = JSON.parse(pack.toString('utf8', 12, 12 + pack.readUInt32BE(8))).length

{
  const { page, close } = await visit('whole')
  check('one pack', packs(), 1)
  check('and no art file', artFiles(), 0)
  // Decoded by this browser, not by our own reader: the pack against the files.
  const odd = await page.evaluate(async (url) => {
    const all = new Uint8Array(await (await fetch(url)).arrayBuffer())
    const size = new DataView(all.buffer).getUint32(8)
    let at = 12 + size
    const ink = async (blob) => {
      const image = await createImageBitmap(blob)
      const pen = new OffscreenCanvas(image.width, image.height).getContext('2d')
      pen.drawImage(image, 0, 0)
      return { size: [image.width, image.height].join('x'), data: pen.getImageData(0, 0, image.width, image.height).data }
    }
    const odd = []
    for (const [path, bytes] of JSON.parse(new TextDecoder().decode(all.subarray(12, at)))) {
      const light = await ink(new Blob([all.subarray(at, at + bytes)], { type: 'image/png' }))
      const file = await ink(await (await fetch(`/${path}`)).blob())
      if (light.size !== file.size || light.data.some((v, i) => v !== file.data[i])) odd.push(path)
      at += bytes
    }
    return odd
  }, PACK)
  check(`all ${total} pictures the same as their files`, odd, [])
  await close()
}

for (const name of ['missing', 'gone']) {
  const { close } = await visit(name)
  check('every picture from its file', artFiles(), total)
  await close()
}
for (const name of ['cut off', 'broken off', 'silent', 'garbled']) {
  const { close, took } = await visit(name)
  const files = artFiles()
  check('some pictures from their files, and not all', files > 50 && files < total - 50, true)
  console.log(`  ${files} of ${total} from files, in play after ${(took / 1000).toFixed(1)} s`)
  await close()
}
{
  const { close } = await visit('its own sprite')
  check('one pack', packs(), 1)
  check('the one new sprite from its file', [...new Set(asked.filter((p) => p.endsWith('.png') && p.startsWith('/themes/')))], [MINE])
  await close()
}

console.log('second visit, no network')
{
  mood = 'whole'
  asked = []
  offlineCopy = true
  const context = await browser.newContext(PHONE)
  const page = await context.newPage()
  const errors = errorsOf(page)
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' })
  const kept = () => page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.active)
  for (let i = 0; i < 180 && !(await kept()); i++) await page.waitForTimeout(1000)
  check('the offline copy is complete', await kept(), true)
  await context.setOffline(true)
  asked = []
  await page.goto(`${BASE}/?mode=solo&seed=3&draft=off&debug`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(IN, null, { timeout: 60_000, polling: 100 })
  await page.screenshot({ path: join(OUT, 'offline.png') })
  check('in play, and the server heard nothing', asked, [])
  check('no page errors', errors, [])
  await context.close()
}

await browser.close()
server.close()
server.closeAllConnections()
console.log(failures ? `${failures} FAILED` : 'light art: all ok')
process.exit(failures ? 1 : 0)
