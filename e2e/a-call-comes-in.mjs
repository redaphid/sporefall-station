// Bram's mother rings while something large has its arm up. The station waits for him.
//
// A tab that is REALLY put behind another one, so the browser itself stops drawing it,
// as a phone does for a call. Playwright tells every page that it is in front, so this
// film speaks to Chromium over its own wire and uses nothing else.
//
//   • gone: the run is paused, and not a hair of the world moves until he says so
//   • back: the pause card is there in the first picture, and a key meant for the fight
//     does not close it; after a breath one does, and the run goes on
//   • the hand of cards waits with the very same seconds on it
//   • a card he had opened himself is the same card
//   • what was being said when it rang is there to be read when he plays on
//   • so it is over YOU'RE DOWN, whose seconds wait; and nothing over the last screen
//   • no pause for a mere loss of focus, for a page opened behind another, for a link or a
//     debugger, or in a game friends share
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] [ONLY=<scene>] node e2e/a-call-comes-in.mjs

import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(process.env.E2E_OUT ?? new URL('./output', import.meta.url).pathname, 'a-call-comes-in')
mkdirSync(OUT, { recursive: true })
let failures = 0
const check = (ok, what, got) => {
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok  ' : 'FAIL'} ${what}: ${JSON.stringify(got)}`)
  if (!ok) failures++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const PORT = +(process.env.CDP_PORT ?? 9377)
const home = mkdtempSync(join(tmpdir(), 'call-'))
const proxy = /^https:/.test(BASE) && process.env.HTTPS_PROXY
const chrome = spawn(
  process.env.E2E_CHROMIUM ?? process.env.PW_CHROME ?? 'chromium',
  ['--headless=new', '--no-sandbox', '--mute-audio', '--no-first-run', `--remote-debugging-port=${PORT}`, `--user-data-dir=${home}`, ...(proxy ? [`--proxy-server=${proxy}`] : []), 'about:blank'],
  { stdio: 'ignore' },
)
const wire = async (path, options) => {
  for (let i = 0; ; i++)
    try {
      return await (await fetch(`http://127.0.0.1:${PORT}${path}`, options)).json()
    } catch (e) {
      if (i > 60) throw e
      await sleep(200)
    }
}
const speak = async (url) => {
  const ws = new WebSocket(url)
  await new Promise((open, no) => ((ws.onopen = open), (ws.onerror = no)))
  const due = new Map()
  let n = 0
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data)
    due.get(m.id)?.(m.error ? Promise.reject(new Error(m.error.message)) : m.result)
    due.delete(m.id)
  }
  return (method, params = {}) => new Promise((r) => (due.set(++n, r), ws.send(JSON.stringify({ id: n, method, params }))))
}

const BEFORE = () => {
  window.errors = []
  addEventListener('error', (e) => errors.push(e.message))
  // What was on the glass in the first pictures after each return.
  window.first = []
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    first = []
    const look = () => first.push(!!window.card?.()) < 4 && requestAnimationFrame(look)
    requestAnimationFrame(look)
  })
  window.card = () => {
    const el = document.querySelector('[data-role="pause-menu"]')
    return !!el && getComputedStyle(el).display !== 'none'
  }
  window.me = () => world.entities.find((e) => e.playerCtl)
  /** Everything there is, but for what only the page knows. */
  window.all = () => JSON.stringify([world.tick, world.rng, world.entities, world.alarm, world.mission])
  window.button = (text) => [...document.querySelectorAll('button')].find((b) => b.textContent === text && b.offsetParent)
}
/** `behind`: the page in front of it from the first, as after a middle click. */
const open = async (query, { width = 852, height = 393, behind } = {}) => {
  const { webSocketDebuggerUrl } = await wire('/json/version')
  const browser = await speak(webSocketDebuggerUrl)
  const { targetId } = await browser('Target.createTarget', { url: 'about:blank' })
  const send = await speak(`ws://127.0.0.1:${PORT}/devtools/page/${targetId}`)
  await send('Page.enable')
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 900 })
  await send('Emulation.setTouchEmulationEnabled', { enabled: width < 900 })
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${BEFORE})()` })
  await behind?.front()
  await send('Page.navigate', { url: query === null ? 'about:blank' : `${BASE}/?${query}` })
  const ev = async (f, arg) => {
    const r = await send('Runtime.evaluate', { expression: `(${f})(${JSON.stringify(arg)})`, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  const until = async (f, arg, ms = 60000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) if (await ev(f, arg).catch(() => false)) return true
    return false
  }
  const key = async (code, k = code) => {
    const text = code === 'Space' ? ' ' : code === 'Enter' ? '\r' : undefined
    const at = { code, key: code === 'Space' ? ' ' : k, text, windowsVirtualKeyCode: { Space: 32, Enter: 13, Escape: 27 }[code] }
    await send('Input.dispatchKeyEvent', { type: 'keyDown', ...at })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...at, text: undefined })
  }
  const shot = async (name) => writeFileSync(join(OUT, `${name}.png`), Buffer.from((await send('Page.captureScreenshot')).data, 'base64'))
  return { send, ev, until, key, shot, front: () => send('Page.bringToFront'), close: () => browser('Target.closeTarget', { targetId }) }
}

/** Another app in front of it, for a while. What the world was when it went. */
const call = async (page, ms = 2500) => {
  const other = await open(null)
  await other.front()
  await sleep(300)
  const gone = await page.ev(() => ({ seen: document.visibilityState, tick: world.tick, all: all() }))
  await sleep(ms)
  const still = (await page.ev(() => all())) === gone.all
  await page.front()
  await page.until(() => document.visibilityState === 'visible' && first.length > 1)
  await other.close()
  return { ...gone, still }
}
const SOLO = 'mode=solo&seed=7&scenario=armed&floor=3&draft=off'
const fight = async (query = SOLO, screen) => {
  const page = await open(query, screen)
  await page.until(() => window.world?.tick > 40)
  return page
}
const stands = (page) => page.ev(() => ({ card: card(), first, tick: world.tick }))

const SCENES = {
  async 'the call'() {
    for (const [name, screen] of [['phone', { width: 852, height: 393 }], ['small phone', { width: 568, height: 320 }], ['television', { width: 1920, height: 1080 }]]) {
      const page = await fight(SOLO, screen)
      const gone = await call(page)
      const back = await stands(page)
      check(gone.seen === 'hidden' && gone.still, `${name}: the page was really out of sight, and the world stood`, [gone.seen, gone.still])
      check(back.card && back.first.length > 1 && back.first.slice(1).every(Boolean), `${name}: the pause card is there from the first pictures`, back.first)
      check((await page.ev(() => all())) === gone.all, `${name}: and not a hair of the world has moved`, back.tick - gone.tick)
      if (name === 'phone') {
        // His thumb never stopped: at it again before he has seen what is on the glass.
        await call(page, 800)
        for (let i = 0; i < 8; i++) {
          await page.key('Space')
          await sleep(80)
        }
        check((await stands(page)).card, 'a trigger finger still at it does not close it', (await stands(page)).card)
      }
      await page.shot(name.replace(' ', '-'))
      await sleep(750) // a breath
      await page.key('Space')
      await sleep(500)
      const on = await stands(page)
      check(!on.card && on.tick > gone.tick, `${name}: one press, and it goes on`, on.tick - gone.tick)
      check(!(await page.ev(() => errors.length)), `${name}: no errors`, await page.ev(() => errors))
      await page.close()
    }
  },
  async 'his own card'() {
    const page = await fight()
    await page.key('Escape')
    await sleep(900)
    const gone = await call(page)
    const back = await stands(page)
    check(back.card && back.tick === gone.tick, 'the card he had opened himself is still up, and only that', [back.card, back.tick - gone.tick])
    await page.key('Escape')
    await sleep(300)
    check(!(await stands(page)).card, 'and closes as he opened it', (await stands(page)).card)
    await page.close()
  },
  async 'the name he had not read'() {
    for (const [name, screen] of [['phone', { width: 852, height: 393 }], ['small phone', { width: 568, height: 320 }]]) {
      const page = await fight(SOLO, screen)
      const says = () => page.ev(() => {
        const el = document.querySelector('[data-role="boss-card"]')
        const { opacity, visibility } = getComputedStyle(el)
        return +opacity > 0.9 && visibility === 'visible' && el.textContent
      })
      await page.ev(() => {
        // One of them has eaten something, and the others have seen what.
        const [one, ...others] = world.entities.filter((e) => e.ai && e.health)
        for (const e of others) e.dead = true
        Object.assign(one, { archetype: 'boss', health: { hp: 400, max: 400, iframes: 0 } })
        one.ai.behavior = 'mireclaw'
        Object.assign(one.pos, { x: me().pos.x + 2, y: me().pos.y })
      })
      check(await page.until(() => document.querySelector('[data-role="boss-card"]').style.opacity === '1', null, 9000), `${name}: something large steps out`, await says())
      const gone = await call(page, 6000)
      check(gone.seen === 'hidden' && (await stands(page)).card && !(await says()), `${name}: it rings; back on the pause card, and nothing shines through it`, await says())
      await page.shot(`name-${screen.width}-paused`)
      await sleep(750)
      await page.key('Space')
      await sleep(600)
      const now = await says()
      check(!(await stands(page)).card && /Alpha/.test(now), `${name}: he plays on, and reads who it is`, now)
      await page.shot(`name-${screen.width}-back`)
      check(await page.until(() => document.querySelector('[data-role="boss-card"]').style.opacity === '0', null, 4000), `${name}: and then it goes, as ever`, await says())
      await page.close()
    }
  },
  async 'the hand of cards'() {
    const page = await open('mode=solo&seed=7')
    const seconds = () => page.ev(() => me().playerCtl.draft && me().playerCtl.draft.until - world.tick)
    await page.until(() => window.world?.tick > 60 && me().playerCtl.draft)
    const before = await seconds()
    await call(page, 6000)
    const back = await stands(page)
    check(back.card && (await seconds()) > before - 45, 'the cards wait behind the pause, none of their time is gone', [before, await seconds()])
    await page.shot('cards-paused')
    await sleep(700)
    await page.key('Space')
    await sleep(400)
    const hand = await page.ev(() => !card() && !!me().playerCtl.draft && [...document.querySelectorAll('[data-role^="draft"]')].some((e) => e.offsetParent && getComputedStyle(e).display !== 'none'))
    check(hand, 'and after Resume the same hand is on the glass', hand)
    await page.shot('cards-back')
    await page.close()
  },
  async "you're down"() {
    const page = await fight()
    // One spark left in him, and his sleeve is on fire.
    await page.ev(() => {
      me().health.hp = 1
      me().fx = { ...me().fx, burning: { until: world.tick + 90 } }
    })
    const left = () => page.ev(() => me().playerCtl.downed?.bleedTicks)
    check(await page.until(() => me().playerCtl.downed, null, 20000), 'he is down', await left())
    await sleep(1500)
    const before = await left()
    await call(page, 3000)
    const back = await stands(page)
    check(back.card && before - (await left()) < 30, 'the same card over it, and his seconds wait', [back.card, before, await left()])
    await page.shot('down')
    await sleep(700)
    await page.key('Space')
    await sleep(700)
    const on = await page.ev(() => [card(), document.querySelector('#headline')?.textContent, document.querySelector('#headline')?.checkVisibility()])
    check(!on[0] && /DOWN/.test(on[1]) && on[2] && before - (await left()) > 5, "after Resume YOU'RE DOWN is there again, and counts on", [...on, await left()])
    await page.close()
  },
  async 'the last screen'() {
    const page = await fight()
    await page.ev(() => void (world.gameOver = true))
    await sleep(1200)
    await call(page, 800)
    const { card } = await stands(page)
    const own = await page.ev(() => !!button('Run it back') && !window.sporefall.session().paused)
    check(!card && own, 'no pause card over it, and nothing is held', [card, own])
    await page.shot('last')
    await page.close()
  },
  async 'still being looked at'() {
    const page = await fight()
    await page.ev(() => (dispatchEvent(new Event('blur')), document.dispatchEvent(new Event('focusout')), 0))
    await sleep(400)
    const [paused, seen] = await page.ev(() => [card(), document.visibilityState])
    check(!paused && seen === 'visible', 'a window beside it takes the focus: no pause', [paused, seen])
    await page.close()
  },
  async 'opened behind another'() {
    const cover = await open(null)
    const page = await open(SOLO, { behind: cover })
    await sleep(6000)
    const seen = await page.ev(() => [document.visibilityState, window.world?.tick ?? 0])
    await page.front()
    await page.until(() => window.world?.tick > 20)
    const on = await stands(page)
    check(seen[0] === 'hidden' && seen[1] < 5 && !on.card, 'its run begins with the first look at it, unpaused', [seen, on.card])
    await page.close()
    await cover.close()
  },
  async 'not his to stop'() {
    for (const [what, query] of [['a debugger', `${SOLO}&debug`], ['a scenario link', 'play=quickdraw'], ['a saved world', 'world=castle-siege']]) {
      const page = await fight(query)
      await call(page, 800)
      const { card } = await stands(page)
      check(!card, `${what}: left alone`, card)
      await page.close()
    }
  },
  async 'friends in it'() {
    const host = await open('transport=tabs&mode=host&name=Odile')
    await host.until(() => !!button('Start game'))
    const friend = await open('transport=tabs&mode=join&name=Bram')
    await host.front()
    const two = await host.until(() => document.querySelectorAll('#players > *').length === 2, null, 30000)
    await host.ev(() => button('Start game').click())
    await host.until(() => window.world?.tick > 30)
    await call(host, 800)
    const [a, tick] = await host.ev(() => [card(), world.tick])
    await sleep(500)
    const on = (await host.ev(() => world.tick)) - tick
    check(two && !a && on > 5, 'a game he shares is not his to stop: no card, and it runs', [two, a, on])
    await friend.close()
    await host.close()
  },
}

try {
  for (const [name, scene] of Object.entries(SCENES)) {
    if (process.env.ONLY && process.env.ONLY !== name) continue
    console.log(name)
    await scene().catch((e) => check(false, 'the scene ran to its end', String(e).slice(0, 300)))
  }
} finally {
  chrome.kill()
  await sleep(400)
  rmSync(home, { recursive: true, force: true, maxRetries: 5 })
}
console.log(failures ? `${failures} FAILED` : 'all good')
process.exit(failures ? 1 : 0)
