// Bea has one bud in and the other hanging. Ada has both. Neither may miss the brute.
//
// What really comes out of the browser's two sides, sample by sample: the page's own
// AudioContext with a tap on its way out. Real barrels, set off by the real rules.
//
//   • a blast on the left is louder left, on the right right, and never wholly on a side
//   • both sides together are as loud from the picture's edge as from its middle
//   • past the edge it is softer, five halls away a thud, and a death there is not heard
//   • what hits you is in the middle and as loud as ever, whatever goes on elsewhere
//   • a browser that knows no sides still plays everything
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] node e2e/left-and-right.mjs

import { chromium } from 'playwright'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { OUT as FILMS } from './lib.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(FILMS, 'left-and-right')
mkdirSync(OUT, { recursive: true })
let failures = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}: ${JSON.stringify(got)}`)
  if (!ok) failures++
}

/** A tap on the way out of every AudioContext, before the page makes one. On the audio's
 * own thread: a page that is busy drawing would miss half of it. */
const TAP = (old) => {
  if (old) delete BaseAudioContext.prototype.createStereoPanner
  const Real = window.AudioContext
  const recorder = `registerProcessor('tape', class extends AudioWorkletProcessor {
    process([[l, r]]) { if (l) this.port.postMessage([l.slice(), (r ?? l).slice()]); return true }
  })`
  window.AudioContext = class extends Real {
    get destination() {
      if (!this.tap) {
        this.tap = new GainNode(this, { channelCount: 2, channelCountMode: 'explicit' })
        this.tap.connect(super.destination)
        void this.audioWorklet.addModule(URL.createObjectURL(new Blob([recorder], { type: 'text/javascript' }))).then(() => {
          const tape = new AudioWorkletNode(this, 'tape', { channelCount: 2, channelCountMode: 'explicit' })
          tape.port.onmessage = ({ data }) => window.tape?.forEach((side, i) => side.push(data[i]))
          this.tap.connect(tape)
          window.taping = true
        })
      }
      return this.tap
    }
    // The noise throws dice. They fall the same every time, so two takes can be compared.
    createBuffer(...of) {
      let seed = 1
      Math.random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
      return super.createBuffer(...of)
    }
  }
}

const HELPERS = () => {
  const me = () => world.entities.find((e) => e.playerCtl)
  const { level } = world
  const bare = (x, y) => [-1, 0, 1].every((a) => [-1, 0, 1].every((b) => !level.solid[(y + b) * level.w + x + a]))
  const open = (x, y) => {
    let best
    for (let ty = 1; ty < level.h - 1; ty++) for (let tx = 1; tx < level.w - 1; tx++) if (bare(tx, ty) && !(best?.[2] <= Math.hypot(tx + 0.5 - x, ty + 0.5 - y))) best = [tx + 0.5, ty + 0.5, Math.hypot(tx + 0.5 - x, ty + 0.5 - y)]
    return best.slice(0, 2)
  }
  // What we do has to fall inside a tick: whatever happened before it began is forgotten.
  const due = []
  world.events = new Proxy([...world.events], {
    set: (all, k, v) => ((all[k] = v), k === 'length' && v === 0 && due.splice(0).forEach((act) => act()), true),
  })
  window.hush = (x, y) => {
    for (const e of world.entities) if (!e.playerCtl) e.dead = true
    Object.assign(me().health, { hp: 9000, max: 9000 })
    __verb(`teleport ${me().id} ${open(x, y).join(' ')}`)
  }
  /** What came out of each side in the second after the floor said `events` (x and y from you). */
  window.take = async (events, keep) => {
    window.tape = [[], []]
    const at = me().pos
    due.push(() => events.forEach((e) => world.events.push({ ...e, x: at.x + e.x, y: at.y + e.y, ...(e.self ? { targetId: me().id } : {}) })))
    await new Promise((r) => setTimeout(r, 1000))
    const sides = window.tape.map((chunks) => chunks.flatMap((c) => [...c]))
    window.tape = undefined
    const energy = sides.map((s) => Math.sqrt(s.reduce((sum, v) => sum + v * v, 0)))
    const both = Math.sqrt(sides[0].reduce((sum, v, i) => sum + ((v + sides[1][i]) / 2) ** 2, 0))
    return { l: +energy[0].toFixed(3), r: +energy[1].toFixed(3), both: +both.toFixed(3), ...(keep ? { sides: sides.map((s) => s.filter((_, i) => i % 64 === 0)) } : {}) }
  }
}

const boom = (x, y = 0) => ({ type: 'explosion', x, y, radius: 1 })
const death = (x, y = 0) => ({ type: 'death', x, y, entityId: 987654 })
const hit = (x, y = 0) => ({ type: 'hit', x, y, targetId: 987654, amount: 5 })

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME, args: ['--autoplay-policy=no-user-gesture-required'] })
const start = async (old = false) => {
  const page = await (await browser.newContext({ viewport: { width: 852, height: 393 }, hasTouch: true, isMobile: true })).newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(TAP, old)
  await page.goto(`${BASE}/?mode=solo&seed=22&floor=1&draft=off&debug&e2e=1`)
  await page.waitForFunction(() => window.world?.tick > 20, null, { timeout: 60000 })
  await page.evaluate(HELPERS)
  await page.evaluate(() => hush(world.level.w / 2, world.level.h / 2))
  await page.waitForTimeout(2500)
  await page.mouse.click(420, 200)
  await page.waitForFunction(() => window.taping, null, { timeout: 10000 })
  const take = async (events, keep) => {
    const got = await page.evaluate(([e, k]) => take(e, k), [events, keep])
    await page.waitForTimeout(300)
    return got
  }
  // The picture's half width in tiles, wherever the camera was let to stand.
  const [left, right] = await page.evaluate(() => {
    const me = world.entities.find((e) => e.playerCtl).pos
    const [a, b] = [__renderedProject(me.x, me.y).x, __renderedProject(me.x + 1, me.y).x]
    const wide = document.querySelector('canvas').clientWidth
    return [-a / (b - a), (wide - a) / (b - a)]
  })
  return { page, errors, take, left, right, mid: (left + right) / 2 }
}

console.log('two sides')
{
  const { take, errors, left, right, mid } = await start()
  const [m, l, r] = [await take([boom(mid)], true), await take([boom(left + 0.5)], true), await take([boom(right - 0.5)], true)]
  check(m.l > 0.5 && Math.abs(m.l / m.r - 1) < 0.02, 'a blast in the middle: both sides alike', m.l && [m.l, m.r])
  check(l.l > l.r * 1.7 && l.r > l.l * 0.4, 'on the left: more left, and still there on the right', [l.l, l.r])
  check(r.r > r.l * 1.7 && r.l > r.r * 0.4, 'on the right: more right, and still there on the left', [r.l, r.r])
  check([l, r].every((s) => Math.abs(s.both / m.both - 1) < 0.05), 'on one speaker they are all as loud', [l.both, m.both, r.both])
  const past = await take([boom(right + 8)], true)
  const far = await take([boom(right + 60)], true)
  check(past.both < m.both * 0.8 && past.both > far.both, 'past the edge: softer', past.both)
  check(far.both > m.both * 0.04 && far.both < m.both * 0.2, 'five halls away: a thud', far.both)
  const gone = [await take([death(right + 60)]), await take([hit(right + 60)])]
  check(gone.every((s) => s.both === 0), 'a death and a blow there: not a sample of them', gone.map((s) => s.both))
  const you = { ...hit(right + 60), self: true }
  const [alone, amid] = [await take([you]), await take([...Array.from({ length: 30 }, () => hit(right + 6)), you])]
  check(alone.l === alone.r && alone.l > 0.5, 'a blow to you, wherever the picture is: in the middle, loud', [alone.l, alone.r])
  check(Math.abs(amid.l / alone.l - 1) < 0.05 && amid.l === amid.r, 'and it is the one you hear among thirty others', [amid.l, amid.r])
  check(!errors.length, 'no errors', errors)
  writeFileSync(join(OUT, 'takes.json'), JSON.stringify({ m, l, r, past, far }))
}
console.log('a browser that knows no sides')
{
  const { take, errors, left, mid } = await start(true)
  const [m, l] = [await take([boom(mid)]), await take([boom(left + 0.5)])]
  check(m.l > 0.5 && m.l === m.r && l.l === l.r && Math.abs(l.l / m.l - 1) < 0.02, 'left and middle: the same, on both sides', [m.l, l.l, l.r])
  check(!errors.length, 'no errors', errors)
}
await browser.close()
console.log(failures ? `${failures} FAILED` : 'all good')
process.exit(failures ? 1 : 0)
