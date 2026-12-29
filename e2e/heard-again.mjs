// Ilse's phone rang on floor two. When she had hung up the brute snorted, and charged, and
// she never heard it. She thought it was her ears.
//
// What really comes out of the page before the first press, during a call and after it.
// Chromium keeps the first rule itself (no sound before a press). It has no phone, so the
// call is played by hand, with the manners written down for an iPhone: 'interrupted', and it
// begins and wakes only when it is asked while a finger lifts. No iPhone was in the room.
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] [ONLY=part of a scene] node e2e/heard-again.mjs

import { chromium } from 'playwright'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
let failures = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}: ${JSON.stringify(got)}`)
  if (!ok) failures++
}

/** One blast is a good 1 on the tape; all that a run says in three seconds is 60. */
const loud = (heard, what) => check(heard > 0.7 && heard < 3, what, heard)
const silent = (heard, what) => check(heard === 0, what, heard)

/** The page's own audio, with a phone around it and an ear at its way out. */
const PHONE = (manners) => {
  const Real = window.AudioContext
  window.phone = { call: false, broken: false, made: 0, lifting: false, heard: 0 }
  if (manners === 'iphone') {
    for (const type of ['pointerup', 'touchend', 'keydown']) {
      window.addEventListener(type, () => {
        phone.lifting = true
        queueMicrotask(() => setTimeout(() => (phone.lifting = false)))
      }, true)
    }
  }
  window.AudioContext = class extends Real {
    cut = false
    dead = false
    constructor() {
      super()
      this.waits = manners === 'iphone' && !phone.lifting
      if (this.waits) void super.suspend()
      phone.made++
      phone.now = this
      this.ear = new GainNode(this)
      this.ear.connect(super.destination)
      const tape = `registerProcessor('tape', class extends AudioWorkletProcessor {
        process([[wave]]) { if (wave) this.port.postMessage(wave.reduce((sum, v) => sum + v * v, 0)); return true }
      })`
      void this.audioWorklet.addModule(URL.createObjectURL(new Blob([tape], { type: 'text/javascript' }))).then(() => {
        const node = new AudioWorkletNode(this, 'tape')
        node.port.onmessage = ({ data }) => (phone.heard += data)
        this.ear.connect(node)
      })
    }
    get destination() {
      return this.ear ?? super.destination
    }
    get state() {
      return this.cut ? 'interrupted' : this.waits ? 'suspended' : super.state
    }
    resume() {
      if (manners === 'iphone' && (phone.call || this.dead || !phone.lifting)) return Promise.reject(new DOMException('not now', 'NotAllowedError'))
      this.cut = this.waits = false
      return super.resume()
    }
    ring() {
      this.cut = true
      phone.call = true
      return super.suspend()
    }
  }
  /** All there is to hear for this long. */
  window.listen = async (ms) => {
    const before = phone.heard
    await new Promise((r) => setTimeout(r, ms))
    return +Math.sqrt(phone.heard - before).toFixed(2)
  }
  /** Something the station says, in the middle of a tick, at your feet. */
  window.say = (...types) => {
    const at = world.entities.find((e) => e.playerCtl).pos
    due.push(...types.map((type) => ({ type, x: at.x, y: at.y, radius: 1, entityId: 987654 })))
  }
  window.due = []
  window.hush = () => {
    for (const e of world.entities) if (!e.playerCtl) e.dead = true
    world.events = new Proxy([], {
      set: (all, k, v) => ((all[k] = v), k === 'length' && v === 0 && all.push(...due.splice(0)), true),
    })
  }
  // By itself, for a scene that must not touch the page: a word from outside counts as a press.
  if (manners !== 'chrome') return
  let said = 0
  const talk = setInterval(() => {
    if (!(window.world?.tick > 20)) return
    if (!said++) return hush()
    if (said < 14) return say('explosion', 'death', 'pickup', 'stationAlert', 'missionComplete')
    clearInterval(talk)
    console.info(`said it all: ${phone.now?.state}`)
  }, 250)
}

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME, args: ['--autoplay-policy=document-user-activation-required'] })
const scene = async (name, manners, play) => {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return
  console.log(name)
  const page = await (await browser.newContext({ viewport: { width: 852, height: 393 }, hasTouch: true, isMobile: true })).newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(PHONE, manners)
  await page.goto(`${BASE}/?mode=solo&seed=22&floor=1&draft=off&e2e=1`)
  let state
  if (manners === 'chrome') state = (await page.waitForEvent('console', { predicate: (m) => m.text().startsWith('said it all'), timeout: 60000 })).text()
  else {
    await page.waitForFunction(() => window.world?.tick > 20, null, { timeout: 60000 })
    await page.evaluate(() => hush())
    await page.waitForTimeout(1500) // a station with nobody left in it plays a tune
  }
  const tap = async () => {
    await page.touchscreen.tap(420, 200)
    await page.waitForTimeout(400)
  }
  const boom = () => page.evaluate(() => (say('explosion'), listen(900)))
  await play({ page, tap, boom, state })
  check(!errors.length, 'no page errors', errors)
  await page.context().close()
}

await scene('before the first press', 'chrome', async ({ page, tap, boom, state }) => {
  // A run that a link begins has an audience before it has a finger.
  check(state.endsWith('suspended'), 'the browser lets nothing be heard', state)
  await tap()
  loud(await boom(), 'from the first press on a blast is heard, and none of the old ones')
})

await scene('an iPhone, from the first press on', 'iphone', async ({ tap, boom }) => {
  await tap()
  loud(await boom(), 'a blast is heard')
})

await scene('a call', 'iphone', async ({ page, tap, boom }) => {
  await tap()
  await tap()
  loud(await boom(), 'before it, a blast is heard')
  await page.evaluate(() => phone.now.ring())
  await tap()
  silent(await boom(), 'during it, it is not')
  await page.evaluate(() => (phone.call = false))
  silent(await boom(), 'they hang up, and have not touched anything yet')
  await tap()
  loud(await boom(), 'they press on, and hear it')
})

await scene('a call that breaks it', 'iphone', async ({ page, tap, boom }) => {
  await tap()
  await tap()
  await page.evaluate(() => {
    phone.now.dead = true
    return phone.now.ring()
  })
  await page.evaluate(() => (phone.call = false))
  await tap()
  await page.waitForTimeout(1200)
  await tap()
  loud(await boom(), 'the second press brings a new one')
})

await browser.close()
console.log(`[heard-again] ${failures ? `${failures} failed` : 'every one of them heard'}`)
process.exit(failures ? 1 : 0)
