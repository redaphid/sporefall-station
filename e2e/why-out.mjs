// Bram puts his phone away for the length of a coffee, and the coffee was long. When he
// looks again the run has gone on without him, and the card owes him one sentence.
//
//   E2E_CHROMIUM=... [BASE_URL=https://.../betas/<name>] [ONLY=long] node e2e/why-out.mjs

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { check, expire, OUT, playAll, pocket, room, settled } from './crew.mjs'

const SCREENS = [[740, 360], [568, 320], [667, 375], [852, 393], [932, 430], [360, 740], [1280, 720]]

/** The card, as somebody would find it with their eyes and then with a thumb. */
const card = (page) =>
  page.evaluate(() => {
    const el = (role) => document.querySelector(`[data-role="${role}"]`)
    const box = (e) => {
      const r = e?.getBoundingClientRect()
      return r && r.width > 0 ? { x: r.x, y: r.y, r: r.right, b: r.bottom } : null
    }
    const [title, line] = [el('pause-title'), el('pause-pads')]
    const out = [...document.querySelectorAll('[data-role="pause-menu"] button')].find((b) => b.textContent.includes('Main menu') && b.offsetParent)
    const parts = { title: box(title), line: line && box(line), out: box(out) }
    const over = (a, b) => !!a && !!b && a.x < b.r - 1 && b.x < a.r - 1 && a.y < b.b - 1 && b.y < a.b - 1
    const at = parts.line && document.elementFromPoint((parts.line.x + parts.line.r) / 2, (parts.line.y + parts.line.b) / 2)
    const small = line?.querySelector('small')
    return {
      title: title?.textContent,
      line: line ? [...line.childNodes].map((n) => n.textContent) : [],
      missing: Object.keys(parts).filter((k) => !parts[k]),
      off: Object.keys(parts).filter((k) => parts[k] && (parts[k].x < 0 || parts[k].y < 0 || parts[k].r > innerWidth || parts[k].b > innerHeight)),
      clash: over(parts.title, parts.line) || over(parts.line, parts.out) || over(parts.title, parts.out),
      onTop: !!line && !!at && line.contains(at),
      px: line ? [line, small].filter(Boolean).map((e) => parseFloat(getComputedStyle(e).fontSize)) : [],
    }
  })

const readOn = async (page, name, says) => {
  await page.waitForFunction(() => document.querySelector('[data-role="pause-title"]')?.textContent === 'DISCONNECTED', null, { timeout: 60000 })
  const was = page.viewportSize()
  for (const [width, height] of SCREENS) {
    await page.setViewportSize({ width, height })
    await sleep(700)
    const c = await card(page)
    const at = `${name}, ${width}x${height}`
    check(JSON.stringify(c.line) === JSON.stringify(says), `${at}: it says why`, JSON.stringify(c.line))
    check(!c.missing.length && !c.off.length && !c.clash && c.onTop, `${at}: title, reason and the way out, whole and apart`, JSON.stringify(c))
    check(Math.min(...c.px) >= 13, `${at}: and it can be read`, JSON.stringify(c.px))
    await page.screenshot({ path: join(OUT, `why-out-${name.replace(/\W+/g, '-')}-${width}x${height}.png`) })
  }
  await page.setViewportSize(was)
  await sleep(700)
  await page.locator('[data-role="pause-menu"] button', { hasText: 'Main menu' }).tap() // once: there is no run left to lose
  check(await page.waitForSelector('[data-role=start-menu]', { timeout: 15000 }).then(() => true, () => false), `${name}: and Main menu goes there`)
}

await playAll({
  'too long away': async (name) => {
    const r = await room()
    const wake = await pocket(r, { cut: true })
    await sleep(3000)
    await expire(r.host)
    await sleep(1500)
    await wake()
    await readOn(r.page, name, ['Away too long', 'Join again to start fresh'])
  },
  'on another screen': async (name) => {
    const r = await room()
    // Put away first and asleep a moment later, as a phone does: in between it lets go of
    // his place, and the next screen can take it.
    await r.page.evaluate(() => window.putBehind(true))
    await sleep(500)
    const wake = await pocket(r)
    await sleep(3000)
    const second = await r.bram.open()
    const { code } = r
    await second.locator('[data-role="online-code"]').fill(code)
    await second.getByRole('button', { name: 'Join', exact: true }).tap()
    await settled(second)
    await wake()
    await readOn(r.page, name, ["You're playing on another screen"])
    check(await second.evaluate(() => window.__sporefall.phase === 'playing'), `${name}: the other screen plays on`)
  },
})
