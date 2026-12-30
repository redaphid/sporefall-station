// ROOM FOR EIGHT. The way into a shared game, on every phone:
//   • eight players in one lobby, a room code above them: everybody's name, Start and
//     the way back are whole on the screen, none on top of another, and a finger gets
//     Start. While there is a seat left, "Send it" stands beside the code, and in a full
//     house it does not. (The room is opened over tabs, which has no code, so the film
//     writes one in: an online lobby is the tallest there is.)
//   • a friend in that lobby sees the same, and can leave; everybody's own row is marked
//   • a tap on it asks for a name, in the upper half of the glass, because a phone's own
//     keyboard takes the other; what is typed there everybody reads
//   • one stray tap does not close the host's room; a second does, and then every
//     friend is told so by the host, not by the silence, and gets back to the menu. So
//     they are when the host only closes the page
//   • with a controller, one press of A counts once: "Play online" leaves you on the
//     Play online page, "Host co-op" on the one that says a browser can't
//   • there every glass shows the reason and the ways on whole, and Back is the menu
//
// Run: ./e2e/run-lobby-room.sh   (own port + own-server verification)
// Screenshots land in $E2E_OUT/lobby-room/.

import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

const BASE = process.env.BASE_URL ?? 'http://localhost:4990'
const OUT = join(process.env.E2E_OUT ?? 'e2e/output', 'lobby-room')
mkdirSync(OUT, { recursive: true })

const SCREENS = [
  { label: 'phone-568x320', width: 568, height: 320 },
  { label: 'phone-640x360', width: 640, height: 360 },
  { label: 'phone-740x360', width: 740, height: 360 },
  { label: 'phone-844x390-notch', width: 844, height: 390, safe: { left: 47, right: 47, bottom: 21 } },
  { label: 'portrait-360x740-turned', width: 360, height: 740 },
  { label: 'desktop-1280x720', width: 1280, height: 720 },
]
const CREW = ['Odile', 'Bram', 'Commander Wilhelmina of Deck Nine', 'Tuck', 'Ines', 'Moth', 'Garrow', 'Wren']

let failures = 0
const report = (what, bad) => {
  if (bad.length) failures++
  console[bad.length ? 'error' : 'log'](`  ${bad.length ? 'FAIL' : 'ok'} — ${what}${bad.length ? `: ${[...new Set(bad)].join('; ')}` : ''}`)
}

/** What is wrong with the lobby as it lies on the glass. Runs in the page. */
const lobbyFaults = ({ crew, go, safe: { left = 0, right = 0, bottom = 0 } = {} }) => {
  const lobby = document.querySelector('[data-role="lobby"]')
  if (!lobby) return ['no lobby']
  const words = (e) => {
    const range = document.createRange()
    range.selectNodeContents(e)
    return range.getBoundingClientRect()
  }
  const button = (label) => [...lobby.querySelectorAll('button')].find((b) => b.textContent === label)
  const leaf = (re) => [...lobby.querySelectorAll('div')].find((d) => d.childElementCount === 0 && re.test(d.textContent))
  const boxes = {}
  const bad = []
  const put = (name, e, r) => (e ? (boxes[name] = r ?? e.getBoundingClientRect()) : bad.push(`no ${name}`))
  const title = leaf(/^(HOSTING|LOBBY)$/)
  put('the title', title, title && words(title))
  const code = lobby.querySelector('#room-code')
  if (code.style.display !== 'none') {
    put('the code', code, words(code))
    const send = button('Send it')
    if (go && crew.length < 8) put('Send it', send)
    else if (send?.offsetParent) bad.push('"Send it" sends a friend to a full house')
  }
  put('the status', lobby.querySelector('#status'), words(lobby.querySelector('#status')))
  const rows = [...lobby.querySelectorAll('#players > *')]
  crew.forEach((name, i) => put(name, rows.find((r) => r.textContent === `P${i + 1} · ${name}`)))
  if (go) put('Start', button('Start game'))
  put('the way back', button('Back to menu'))
  const build = leaf(/^build /)
  put('the build', build, build && words(build))
  put('the settings gear', document.querySelector('[aria-label="Settings"]'))
  for (const [name, r] of Object.entries(boxes)) {
    if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) bad.push(`${name} runs off the screen`)
    else if (r.left < left || r.right > innerWidth - right || r.bottom > innerHeight - bottom) bad.push(`${name} lies under the notch or the home bar`)
    for (const [other, o] of Object.entries(boxes))
      if (name < other && Math.min(r.right, o.right) - Math.max(r.left, o.left) > 1 && Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top) > 1) bad.push(`${name} lies on ${other}`)
  }
  for (const label of [...(go ? ['Start game', ...(code.style.display === 'none' || crew.length === 8 ? [] : ['Send it'])] : []), 'Back to menu']) {
    const b = button(label)
    if (!b) continue
    const r = b.getBoundingClientRect()
    if (document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2) !== b) bad.push(`a finger does not reach ${label}`)
    if (Math.min(r.width, r.height) < 43.9) bad.push(`${label} is ${Math.round(Math.min(r.width, r.height))} px`)
  }
  return bad
}

const browser = await chromium.launch({ headless: true, executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })

// ── the room ────────────────────────────────────────────────────────────────
// One context: the tabs of one browser are what `transport=tabs` can reach.
const ctx = await browser.newContext({ viewport: { width: 740, height: 360 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
const errs = []
const open = async (query) => {
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errs.push(String(e)))
  await page.goto(`${BASE}/?transport=tabs&${query}`)
  await page.waitForSelector('[data-role="lobby"]', { timeout: 90000 })
  return page
}
const lie = async (page, { width, height, safe }) => {
  await page.setViewportSize({ width, height })
  await page.evaluate((s) => {
    for (const edge of ['left', 'right', 'top', 'bottom']) document.querySelector('#ui').style.setProperty(`--sf-safe-${edge}`, `${s?.[edge] ?? 0}px`)
  }, safe)
  await page.waitForTimeout(250)
}
const tapOn = async (page, label) => {
  const at = await page.evaluate((l) => {
    const r = [...document.querySelectorAll('[data-role="lobby"] button')].find((b) => b.textContent === l)?.getBoundingClientRect()
    return r && [(r.left + r.right) / 2, (r.top + r.bottom) / 2]
  }, label)
  if (at) await page.touchscreen.tap(...at)
  return !!at
}
const onMenu = (page) => page.waitForSelector('[data-role="start-menu"]', { timeout: 60000 }).then(() => [], () => ['still not on the start menu'])

const host = await open(`mode=host&name=${CREW[0]}`)
await host.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Start game'), null, { timeout: 60000 })
const friends = []
const aboard = () => host.evaluate(() => [...document.querySelectorAll('#players > *')].map((r) => r.textContent.replace(/^P\d · /, '')))
/** Writes the code in, as an online room has it. */
const code = (page, c, send) =>
  page.evaluate(([c, send]) => {
    const el = document.querySelector('#room-code')
    el.textContent = c
    el.style.display = c ? 'block' : 'none'
    el.parentElement.style.display = c ? 'flex' : 'none'
    const b = document.querySelector('[data-role="send-code"]')
    if (b && send) b.style.display = ''
  }, [c, send])
for (const name of CREW.slice(1)) {
  friends.push(await open(`mode=join&name=${encodeURIComponent(name)}`))
  await host.waitForFunction((n) => document.querySelectorAll('#players > *').length >= n, friends.length + 1, { timeout: 30000 }).catch(() => {})
  if (friends.length !== 6) continue
  console.log('one seat left')
  await host.bringToFront()
  await code(host, 'K7QX', true)
  const crew = await aboard()
  for (const screen of SCREENS) {
    await lie(host, screen)
    report(`${screen.label}: the host's lobby of ${crew.length}, and "Send it" beside the code`, await host.evaluate(lobbyFaults, { crew, go: true, safe: screen.safe }))
    await host.screenshot({ path: join(OUT, `${screen.label}-host-seven.png`) })
  }
  await code(host, '')
}
await friends.at(-1).waitForFunction(() => document.querySelectorAll('#players > *').length >= 8, null, { timeout: 30000 }).catch(() => {})
const crew = await aboard()
report('eight players are in the lobby', crew.length === 8 ? [] : [`${crew.length}`])
for (const [who, page, row] of [['host', host, `P1 · ${crew[0]}`], ['friend', friends.at(-1), `P8 · ${crew[7]}`]]) {
  const mine = await page.evaluate(() => [...document.querySelectorAll('#players > [aria-current="true"]')].map((r) => r.textContent))
  report(`the ${who} sees which one they are`, mine.join() === row ? [] : [mine.join() || 'nobody'])
}
for (const screen of SCREENS) {
  console.log(screen.label)
  for (const [who, page] of [['host', host], ['friend', friends.at(-1)]]) {
    await page.bringToFront()
    await lie(page, screen)
    for (const c of ['', 'K7QX']) {
      await code(page, c)
      report(`the ${who}'s full lobby${c && ', with a room code'}: all of it on screen, a finger reaches the buttons`, await page.evaluate(lobbyFaults, { crew, go: who === 'host', safe: screen.safe }))
      await page.screenshot({ path: join(OUT, `${screen.label}-${who}${c && '-online'}.png`) })
    }
  }
}

console.log('a name, said in the room')
{
  const page = friends.at(-1)
  const last = (p) => p.evaluate(() => document.querySelector('#players > :last-child')?.textContent)
  await page.bringToFront()
  for (const [i, screen] of SCREENS.entries()) {
    await lie(page, screen)
    const at = await page.evaluate(() => {
      const r = document.querySelector('[data-role="say-name"]')?.getBoundingClientRect()
      return r && [(r.left + r.right) / 2, (r.top + r.bottom) / 2]
    })
    if (at) await page.touchscreen.tap(...at)
    await page.waitForTimeout(100)
    const bad = await page.evaluate(() => {
      const field = document.querySelector('[data-role="your-name"] input')
      if (!field) return ['a tap on their own row asks nothing']
      const out = document.activeElement === field ? [] : ['the letters would go somewhere else']
      for (const [what, el] of [['the field', field], ['Done', document.querySelector('[data-role="your-name"] button')]]) {
        const r = el.getBoundingClientRect()
        if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight / 2) out.push(`${what} lies under the phone's keyboard, or off the glass (${Math.round(r.bottom)} of ${innerHeight})`)
        if (!el.contains(document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2))) out.push(`a finger does not get ${what}`)
        if (Math.min(r.width, r.height) < 40) out.push(`${what} is ${Math.round(Math.min(r.width, r.height))} high`)
      }
      return out
    })
    const name = `Bram ${i + 1}`
    if (!bad.length) {
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.type(name)
      await page.screenshot({ path: join(OUT, `${screen.label}-your-name.png`) })
      await page.keyboard.press('Enter')
      for (const [who, p] of [['themselves', page], ['the host', host], ['another friend', friends[0]]])
        await p.waitForFunction((n) => document.querySelector('#players > :last-child')?.textContent === `P8 · ${n}`, name, { timeout: 5000, polling: 100 }).catch(async () => bad.push(`${who} reads ${await last(p)}`))
    }
    report(`${screen.label}: a tap, a name, and everybody reads it`, bad)
  }
}

console.log('leaving')
await lie(host, SCREENS[2])
await host.bringToFront()
report('the host has a way back', (await tapOn(host, 'Back to menu')) ? [] : ['no button'])
await host.waitForTimeout(200)
report('one stray tap keeps the room open, and asks', await host.evaluate(() => [...document.querySelectorAll('[data-role="lobby"] button')].some((b) => /Press again/.test(b.textContent))) ? [] : ['it did not ask'])
await host.screenshot({ path: join(OUT, 'host-asked.png') })
/** What a friend's page says from now on, each line once. */
const listen = (page) =>
  page.evaluate(() => {
    window.said = []
    const look = () => {
      const now = document.querySelector('#status')?.textContent
      if (now && now !== window.said.at(-1)) window.said.push(now)
    }
    setInterval(look, 30)
  })
/** They hear it from the host, soon, and are not told of a line that blinked. */
const told = async (page) => {
  await page.waitForFunction(() => window.said.at(-1) === 'Host left', null, { timeout: 3000 }).catch(() => {})
  const said = await page.evaluate(() => window.said)
  return said.at(-1) === 'Host left' && !said.some((s) => /reconnect/.test(s)) ? [] : [said.join(' > ')]
}
for (const f of friends) await listen(f)
await tapOn(host, 'Stop hosting? Press again')
report('a second tap closes it, back to the start menu', await onMenu(host))
const friend = friends.at(-1)
await friend.bringToFront()
await lie(friend, SCREENS[2])
report('a friend is told, and by the host', await told(friend))
report('and so is every other', (await Promise.all(friends.map(told))).flat())
await friend.screenshot({ path: join(OUT, 'friend-host-left.png') })
report('and has a way back', (await tapOn(friend, 'Back to menu')) ? [] : ['no button'])
report('which leads to the start menu', await onMenu(friend))

console.log('the host closes the page')
const again = await open(`mode=host&name=${CREW[0]}`)
await again.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Start game'), null, { timeout: 60000 })
const bram = await open(`mode=join&name=${CREW[1]}`)
await bram.waitForFunction(() => document.querySelectorAll('#players > *').length === 2, null, { timeout: 30000 }).catch(() => {})
await listen(bram)
await again.goto('about:blank')
report('a friend is told of that as well', await told(bram))
report('no page errors', errs)
await ctx.close()

// ── a browser can't host nearby ─────────────────────────────────────────────
console.log('"Host co-op" on the website')
for (const { label, width, height } of SCREENS) {
  const one = await browser.newContext({ viewport: { width, height }, hasTouch: true })
  // The most there can be on it: who can join from another tab can host in one.
  await one.addInitScript(() => Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: { getAvailability: async () => true } }))
  const page = await one.newPage()
  await page.goto(`${BASE}/`)
  const host = page.locator('[data-role="start-menu"] button', { hasText: 'Host co-op' })
  await host.waitFor({ timeout: 60000 })
  const bad = []
  if (/Nearby players join/.test(await host.innerText())) bad.push('the menu promises nearby players')
  await host.tap()
  const said = page.locator('[data-role="host-unsupported"]')
  await said.waitFor({ timeout: 8000 }).catch(() => bad.push('it waits for players who cannot come'))
  if (!bad.length) {
    await page.waitForTimeout(300)
    bad.push(
      ...(await said.evaluate((el) => {
        const off = []
        const all = [...el.querySelectorAll('button, .sf-page__title, .sf-page__text')]
        for (const e of all) {
          const r = e.getBoundingClientRect()
          if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) off.push(`"${e.textContent.slice(0, 20)}" is off the glass`)
          if (e.tagName === 'BUTTON' && Math.min(r.width, r.height) < 44) off.push(`"${e.textContent}" is too small for a finger`)
        }
        const labels = [...el.querySelectorAll('button')].map((b) => b.textContent).join('|')
        if (labels !== 'Host online game|Back to menu|Another tab in this browser') off.push(`the ways on are ${labels}`)
        return off
      })),
    )
    await page.screenshot({ path: join(OUT, `browser-${label}.png`) })
    await said.locator('button', { hasText: 'Back to menu' }).tap()
    await page.locator('[data-role="start-menu"]').waitFor({ timeout: 8000 }).catch(() => bad.push('Back is not the menu'))
  }
  report(`${label}: says why, and what works from here`, bad)
  await one.close()
}

// ── one press of A ──────────────────────────────────────────────────────────
console.log('a controller')
for (const [choice, where] of [['Play online', 'online-menu'], ['Host co-op', 'host-unsupported']]) {
  for (const ms of [60, 250]) {
    const pad = await browser.newContext({ viewport: { width: 852, height: 393 } })
    await pad.addInitScript(() => {
      window.press = (down) => (window.__down = down)
      window.__down = []
      navigator.getGamepads = () => [
        { index: 0, id: 'Pad (STANDARD GAMEPAD)', connected: true, timestamp: 0, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: window.__down.includes(i), touched: false, value: +window.__down.includes(i) })) },
      ]
    })
    const page = await pad.newPage()
    await page.goto(`${BASE}/?draft=off&seed=7`)
    await page.waitForSelector('[data-role="start-menu"] button', { timeout: 60000 })
    await page.waitForTimeout(300)
    const press = (b, hold) =>
      page.evaluate(async ([b, hold]) => {
        const wait = (t) => new Promise((r) => setTimeout(r, t))
        window.press([b])
        await wait(hold)
        window.press([])
        await wait(120)
      }, [b, hold])
    // By name, not by counting: the menu grows.
    const under = () => page.evaluate(() => document.activeElement?.textContent ?? '')
    for (let i = 0; i < 12 && !(await under()).startsWith(choice); i++) await press(13, 60)
    const bad = []
    const on = await under()
    if (!on.startsWith(choice)) bad.push(`the cursor was on "${on}"`)
    await press(0, ms)
    await page.waitForTimeout(1200)
    const now = await page.evaluate(() => ({ page: ['online-menu', 'host-unsupported', 'lobby', 'start-menu'].find((r) => document.querySelector(`[data-role="${r}"]`)), running: (window.world?.tick ?? 0) > 0 }))
    if (now.page !== where) bad.push(`landed on ${now.page ?? 'no page'}`)
    if (now.running) bad.push('the run began')
    report(`A for ${ms} ms on "${choice}" leaves you on the ${where} page`, bad)
    if (ms === 60) await page.screenshot({ path: join(OUT, `pad-${where}.png`) })
    await pad.close()
  }
}
await browser.close()
if (failures) {
  console.error(`\n${failures} FAILED`)
  process.exit(1)
}
console.log('\nall ok')
