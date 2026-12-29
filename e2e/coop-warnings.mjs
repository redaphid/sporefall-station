/**
 * The warnings, as a friend gets them: a host page and a guest page side by side
 * on the causeway. The host shoots a settler, who gets up and runs to tell the
 * warden; both phones must show the bubble over it, and the arrows at its feet,
 * though the warden is further off than the friend can see. Then a hound pack picks up
 * their trail, and both must show the "!"; and then one hound is shot, and both
 * must show the same one howl.
 *
 * Both pages are the real build over ?transport=tabs, run in lockstep on a fake
 * clock: 60 frames to the second on any machine, one screenshot every other
 * frame. Every letter between them is held up a while, by a different amount
 * each time but the same amounts every run.
 *
 *   BASE_URL=http://127.0.0.1:4990 node e2e/coop-warnings.mjs
 *
 * WARNINGS_NAME names the output, a film and a .json of the news and of which
 * signs each phone showed when. LINE_MS="60,90" is the hold-up and what luck adds to it.
 * E2E_CHROMIUM: a browser already on the box, where playwright's own is not.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import { BASE, OUT, holdStill } from './lib.mjs'

const NAME = process.env.WARNINGS_NAME ?? 'coop-warnings'
const [LAG, LUCK] = (process.env.LINE_MS ?? '60,90').split(',').map(Number)
const ROOM = `warnings-${process.pid}`
const FPS = 30
const shots = join(OUT, `frames-${NAME}`)
rmSync(shots, { recursive: true, force: true })
mkdirSync(shots, { recursive: true })

const until = async (page, what, fn, ms = 40_000) => {
  const t0 = Date.now()
  for (;;) {
    const v = await page.evaluate(fn).catch(() => undefined)
    if (v) return v
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`)
    await sleep(100)
  }
}

const browser = await chromium.launch({ headless: true, executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const context = await browser.newContext({ viewport: { width: 640, height: 480 } })
await context.clock.install()
const errors = []
const open = async (who, query, dice) => {
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(`${who}: ${e}`))
  // The poor line: nothing is lost and nothing overtakes, as on Bluetooth.
  await page.addInitScript(({ LAG, LUCK, dice }) => {
    const luck = () => (dice = (dice * 1664525 + 1013904223) >>> 0) / 2 ** 32
    Math.random = luck // the tabs link rolls for a hold-up of its own
    const post = BroadcastChannel.prototype.postMessage
    let last = 0
    const line = []
    window.__poorLine = false
    BroadcastChannel.prototype.postMessage = function (msg) {
      if (!window.__poorLine) return post.call(this, msg)
      last = Math.max(last, Date.now() + LAG + luck() * LUCK)
      // First in, first out, whatever a timer makes of a fraction of a millisecond.
      line.push(msg)
      setTimeout(() => post.call(this, line.shift()), last - Date.now())
    }
  }, { LAG, LUCK, dice })
  await page.goto(`${BASE}/?transport=tabs&room=${ROOM}&${query}`, { waitUntil: 'load' })
  return page
}
const host = await open('HOST', 'mode=host&draft=off&debug&zoom=1.25&seed=424242&name=Host', 1)
const guest = await open('GUEST', 'mode=join&zoom=1.25&name=Guest', 2)
await until(host, 'the guest in the lobby', () => document.querySelectorAll('#players > div').length >= 2)
await host.getByRole('button', { name: 'Start game' }).click()
await until(host, 'the host world', () => window.world?.tick > 30)
await until(guest, 'the guest world', () => window.world?.entities?.length > 1)

// One clock for both pages: they are of one context, and to run it for each of
// them in turn is to run it twice.
await holdStill(context.clock, host, 1000)
const step = async () => {
  await context.clock.runFor(1000 / 60)
  await sleep(8)
}

// The causeway behind the bunkhouse, with everyone sent home but one settler and,
// a good run away, one warden.
await host.evaluate(() => {
  const { verb } = window.sporefall
  for (const e of window.world.entities) if (e.ai) verb(`kill ${e.id}`)
  for (const e of window.world.entities) if (e.playerCtl) {
    e.health.hp = e.health.max = 100_000
    verb(`teleport ${e.id} ${e.playerCtl.playerId ? '6 43.4' : '6 45'}`)
  }
  window.__cast = (who, x, y) => {
    const known = new Set(window.world.entities.map((e) => e.id))
    verb(`spawn npc ${who} ${x} ${y}`)
    return window.world.entities.find((e) => !known.has(e.id))
  }
  const settler = window.__cast('civilian', 9, 45)
  settler.health.hp = settler.health.max = 500
  settler.ai.dormant = true
  window.__settler = settler.id
  window.__cast('warden', 21, 44).ai.guard = true
})
for (const p of [host, guest]) await p.evaluate(() => void (window.__poorLine = true))
for (let i = 0; i < 90; i++) await step()

const [SHOT, DEN, PACK, YELP, LENGTH] = [0.5, 4.5, 5.5, 8, 10.5]
/** What happens, by the second it happens in. */
const scenes = [
  [SHOT, () => host.evaluate(() => { window.world.byId.get(window.__settler).ai.dormant = false })],
  [SHOT, () => host.keyboard.press('Space')],
  [DEN, () => host.evaluate(() => {
    for (const e of window.world.entities) if (e.ai) window.sporefall.verb(`kill ${e.id}`)
    window.__pack = [[13, 43.5], [13, 45.5], [14.4, 43.9], [14.4, 45.3]].map(([x, y]) => {
      const hound = window.__cast('gloamhound', x, y)
      hound.health.hp = hound.health.max = 500
      hound.ai.dormant = true
      return hound
    })
  })],
  [PACK, () => host.evaluate(() => {
    const w = window.world
    const groups = (w.groups ??= { seq: 0, list: [] })
    const id = ++groups.seq
    const den = { x: 13.7, y: 44.5 }
    groups.list.push({ id, kind: 'pack', phase: 'prowl', since: w.tick, size: 4, rally: den })
    for (const { ai } of window.__pack) Object.assign(ai, { dormant: false, group: { id, role: 'hound' }, home: den })
  })],
  [YELP, () => host.keyboard.down('Space')],
]
await host.mouse.move(620, 240)
const told = []
let bitten = false
let film = 0
for (let i = 0; i < LENGTH * 60; i++) {
  for (const [at, act] of scenes) if (Math.round(at * 60) === i) await act()
  await step()
  const news = await host.evaluate(() => window.world.events.map((e) => ({ type: e.type, id: e.targetId ?? e.entityId, goal: e.goal, hound: window.world.byId.get(e.targetId)?.archetype === 'gloamhound' })))
  if (news.length) told.push({ s: i / 60, news })
  if (!bitten && news.some((e) => e.type === 'hit' && e.hound)) {
    bitten = true
    await host.keyboard.up('Space')
  }
  if (i % (60 / FPS) !== 0) continue
  const at = String(film++).padStart(5, '0')
  await Promise.all([host.screenshot({ path: join(shots, `host-${at}.png`) }), guest.screenshot({ path: join(shots, `guest-${at}.png`) })])
}

/** The frames in which a phone's picture held enough of a sign's own paint. */
const SIGNS = { bubble: [0xd8, 0xcf, 0xae], notice: [0xff, 0xd8, 0x4a], howl: [0xff, 0xb3, 0x47] }
/** The arrows are painted as the bubble is, a settler's height below it. */
const AT_ITS_FEET = 50
const judge = await (await browser.newContext()).newPage()
const shown = { host: {}, guest: {} }
for (const who of ['host', 'guest']) for (const sign of [...Object.keys(SIGNS), 'arrows']) shown[who][sign] = []
for (let k = 0; k < film; k++) for (const who of ['host', 'guest']) {
  const png = readFileSync(join(shots, `${who}-${String(k).padStart(5, '0')}.png`)).toString('base64')
  const paint = await judge.evaluate(async ([png, SIGNS, AT_ITS_FEET]) => {
    const img = new Image()
    img.src = `data:image/png;base64,${png}`
    await img.decode()
    const c = new OffscreenCanvas(img.width, img.height).getContext('2d')
    c.drawImage(img, 0, 0)
    // Below the HUD, whose arrow is painted much like a notice.
    const { data } = c.getImageData(0, 100, img.width, img.height - 100)
    const n = Object.fromEntries([...Object.keys(SIGNS), 'arrows'].map((s) => [s, 0]))
    let top = Infinity
    for (let i = 0; i < data.length; i += 4) for (const s in SIGNS) if (SIGNS[s].every((v, k) => Math.abs(data[i + k] - v) <= 14)) {
      n[s]++
      const row = Math.floor(i / 4 / img.width)
      if (s === 'bubble') top = Math.min(top, row)
      if (s === 'bubble' && row > top + AT_ITS_FEET) n.arrows++
    }
    return n
  }, [png, SIGNS, AT_ITS_FEET])
  for (const sign in paint) if (paint[sign] > 40) shown[who][sign].push(k)
}
for (const sign in shown.host) {
  const [h, g] = [shown.host[sign], shown.guest[sign]]
  const at = (f) => (f.length ? `${f.length} frames from ${(f[0] / FPS).toFixed(2)} s` : 'never')
  console.log(`[warnings] ${sign}: on the host's phone ${at(h)}, on the friend's ${at(g)}`)
  if (!h.length) errors.push(`no ${sign} on the host's phone: the scene is badly staged`)
  if (!g.length) errors.push(`the friend never saw the ${sign}`)
  else if (h.length && g[0] - h[0] > FPS / 2) errors.push(`the friend saw the ${sign} ${((g[0] - h[0]) / FPS).toFixed(2)} s late`)
}
await browser.close()

writeFileSync(join(OUT, `${NAME}.json`), JSON.stringify({ told, shown }))
const mp4 = join(OUT, `${NAME}.mp4`)
execFileSync('ffmpeg', [
  '-y', '-loglevel', 'error',
  ...['host', 'guest'].flatMap((who) => ['-framerate', String(FPS), '-i', join(shots, `${who}-%05d.png`)]),
  '-filter_complex', '[0:v][1:v]hstack', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4,
])
console.log(`[warnings] ${film} frames a side -> ${mp4}`)
for (const e of errors) console.log(`  FAIL: ${e}`)
if (errors.length) process.exit(1)
