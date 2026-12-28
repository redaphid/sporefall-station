// "How are you doing?" "How should I know?" Everybody on one sofa has a plate that says
// it. The unit tests (ui/plates.test.ts) hold the words and the places; here they are
// looked at on every frame of a run, on a TV and on phones, with two, three and four.
//
//   • a plate for each friend, in their colour, with the health they really have
//   • it touches no other HUD, no arrow, no other plate, and stays on the glass
//   • a keycard with a long name does not push the grenade off the plate
//   • whoever walks behind a plate shines through it
//   • what somebody finds is named on their own plate, and stands there long enough to read
//   • down, it says what became of them; up again, their things are back
//
// Run: ./e2e/run-sofa-plates.sh   (own port + own-server verification)
// Pictures and the films land in $E2E_OUT/sofa-plates/. ONLY=<scene> plays one.

import { chromium } from 'playwright'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { muxVideo, OUT as FILMS } from './lib.mjs'
import { PADS } from './pads.mjs'

const BASE = process.env.BASE_URL ?? 'http://localhost:4995'
const OUT = join(FILMS, 'sofa-plates')
mkdirSync(OUT, { recursive: true })
let failures = 0
const check = (what, got, want) => {
  const ok = typeof want === 'function' ? want(got) : JSON.stringify(got) === JSON.stringify(want)
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok' : 'FAIL'} — ${what}: ${JSON.stringify(got)}${ok || typeof want === 'function' ? '' : `, wanted ${JSON.stringify(want)}`}`)
  if (!ok) failures++
}

const HELPERS = () => {
  for (const e of world.entities) if (e.ai) e.dead = true
  world.mode = 'normal'
  world.revivesLeft = 9
  window.slot = (n) => world.entities.find((e) => e.playerCtl?.playerId === n)
  const boxOf = (e) => {
    const r = e.getBoundingClientRect()
    return r.width && r.height && getComputedStyle(e).visibility !== 'hidden' ? { l: r.left, t: r.top, r: r.right, b: r.bottom } : null
  }
  const meets = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b
  const name = (e) => e.dataset.role || e.id || e.dataset.missionMarker || e.textContent.slice(0, 20) || e.tagName
  window.plates = () =>
    [...document.querySelectorAll('[data-role="plate"]')].map((e) => ({
      who: Number(e.dataset.slot),
      text: e.innerText.replace(/\s+/g, ' ').trim(),
      hp: e.querySelector('.sf-bar>b').textContent,
      box: boxOf(e),
      solid: Number(getComputedStyle(e).opacity) > 0.5,
    }))
  /** One frame: what a plate lies on, and whose body is behind one that hides them. */
  window.lies = () => {
    const mine = window.plates().filter((p) => p.box)
    const hud = [...document.querySelectorAll('[data-hud-box]')].filter((e) => !e.closest('[data-role="plates"]') && !('glassEdge' in e.dataset))
    const arrows = [...document.querySelectorAll('[data-hud-loose]')].filter((e) => e.style.opacity !== '0')
    const on = []
    const under = []
    for (const p of mine) {
      if (p.box.l < 0 || p.box.t < 0 || p.box.r > innerWidth || p.box.b > innerHeight) on.push(`P${p.who + 1}: the edge of the glass`)
      for (const e of [...hud, ...arrows]) {
        const b = boxOf(e)
        if (b && meets(p.box, b)) on.push(`P${p.who + 1}: ${name(e)}`)
      }
      for (const o of mine) if (o.who > p.who && meets(o.box, p.box)) on.push(`P${p.who + 1}: P${o.who + 1}`)
      for (const e of world.entities.filter((e) => e.playerCtl)) {
        const at = window.__project(e.pos.x, e.pos.y)
        const tile = window.__project(e.pos.x + 1, e.pos.y).x - at.x
        if (p.solid && meets(p.box, { l: at.x - tile / 3, t: at.y - tile * 1.3, r: at.x + tile / 3, b: at.y + tile / 8 })) under.push(e.playerCtl.playerId + 1)
      }
    }
    return { at: performance.now(), shown: mine.map((p) => p.who + 1), on, under }
  }
}

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || process.env.PW_CHROME || undefined })
const scene = async (name, viewport, pads, query, play) => {
  if (process.env.ONLY && process.env.ONLY !== name) return
  console.log(name)
  const videoDir = join(OUT, `video-${name}`)
  rmSync(videoDir, { recursive: true, force: true })
  const ctx = await browser.newContext({ viewport, recordVideo: { dir: videoDir, size: viewport } })
  await ctx.addInitScript(PADS)
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e)))
  await page.goto(`${BASE}/?mode=solo&debug&e2e=1&scenario=armed&floor=1&seed=1${query}`)
  await page.waitForFunction(() => window.world?.tick > 25, null, { timeout: 90000 })
  await page.evaluate(HELPERS)
  check('alone: no plate, and no name on the bar', await page.evaluate(() => [window.plates().length, document.querySelector('[data-role="whose"]').offsetWidth]), [0, 0])
  await page.evaluate((k) => window.plugIn(k), pads)
  for (let i = 0; i < pads; i++)
    for (const on of [true, false]) {
      await page.evaluate(([i, on]) => window.press(i, 0, on), [i, on])
      await page.waitForTimeout(300)
    }
  let n = 0
  await play({
    page,
    wait: (ms) => page.waitForTimeout(ms),
    shot: (label) => page.screenshot({ path: join(OUT, `${name}-${++n}-${label}.png`) }),
    /** Everybody holds their stick for so long, and every frame is looked at. */
    walk: (sticks, ms) =>
      page.evaluate(
        async ([sticks, ms]) => {
          sticks.forEach((s, i) => (window.__pads[i].axes = [...s, 0, 0]))
          const [seen, start] = [[], performance.now()]
          while (performance.now() - start < ms) {
            await new Promise(requestAnimationFrame)
            seen.push(window.lies())
          }
          sticks.forEach((_, i) => (window.__pads[i].axes = [0, 0, 0, 0]))
          return seen
        },
        [sticks, ms],
      ),
  })
  check('no page errors', errs, [])
  await page.close()
  await ctx.close()
  muxVideo(join('sofa-plates', name), videoDir)
}

const evening = (count) => async ({ page, wait, shot, walk }) => {
  const friends = Array.from({ length: count - 1 }, (_, i) => i + 2)
  await page.evaluate((count) => {
    const mods = ['heavy', 'pierce', 'rapid', 'frost', 'homing', 'bounce', 'split', 'lifesteal']
    for (let i = 0; i < count; i++) {
      const e = window.slot(i)
      Object.assign(e, { pos: { x: 30 + i * 2, y: 21.5 }, prevPos: { x: 30 + i * 2, y: 21.5 } })
      const { inventory, activeSlot } = e.loadout
      inventory[activeSlot].mods = mods.slice(0, [2, 3, 8, 0][i]).map((id, k) => ({ id, stacks: 1 + (k % 2) }))
      // The longest name a keycard has, and something that wants to stand beside it.
      if (i > 0) inventory.push({ itemId: 'keycard.wing1.company_infirmary', qty: 1 }, { itemId: 'grenade', qty: i })
    }
    window.slot(1).health.hp = 38
  }, count)
  await wait(3000)
  const first = await page.evaluate(() => window.plates())
  check('a plate for each friend', first.map((p) => p.who + 1), friends)
  check('all of them in sight', first.filter((p) => p.box).length, count - 1)
  check('with the health they have', await page.evaluate(() => window.plates().map((p) => Math.abs(Number(p.hp) - window.slot(p.who).health.hp) <= 5)), friends.map(() => true))
  if (!(count > 2 && page.viewportSize().height < 480))
    check('and what is in their pockets, to the last letter', await page.evaluate(() => [...document.querySelectorAll('.sf-things')].map((row) => {
      const end = row.getBoundingClientRect().right
      return [...row.children].filter((c) => c.scrollWidth > c.clientWidth || c.getBoundingClientRect().right > end + 0.5).map((c) => c.textContent)
    })), friends.map(() => []))
  await shot('beside-each-other')

  // Something for everybody, all on one tick. The middle of the screen has player one's.
  const small = count > 2 && page.viewportSize().height < 480
  const before = await page.evaluate(() => window.plates().map((p) => p.text))
  const finds = await page.evaluate(async (count) => {
    ;['pierce', 'frost', 'homing', 'lifesteal'].slice(0, count).forEach((id, i) => {
      const { x, y } = window.slot(i).pos
      const lying = JSON.parse(sporefall.verb(`spawn pickup mod.${id} ${x} ${y}`))
      world.entities.find((e) => e.id === lying.id).pickup = { itemId: id, qty: 1 }
    })
    const [start, seen] = [performance.now(), []]
    while (performance.now() - start < 1200) {
      await new Promise(requestAnimationFrame)
      const on = window.lies().on
      seen.push({ on, got: window.plates().map((p) => /Got \S+ [A-Z]/.test(p.text)) })
    }
    return { seen, toast: document.querySelector('[data-role="toast"]').textContent }
  }, count)
  await shot('finds')
  check('player one reads theirs in the middle', finds.toast, (t) => /^P1 · Got \S+ [A-Z]/.test(t))
  check('everybody else on their own plate', finds.seen.at(-1).got, friends.map(() => true))
  check('and no plate lies on anything meanwhile', [...new Set(finds.seen.flatMap((s) => s.on))], [])
  await wait(2200)
  const after = await page.evaluate(() => window.plates().map((p) => p.text))
  check('two seconds later the gun is back in its place', after.map((t) => /Got/.test(t)), friends.map(() => false))
  if (!small) check('the same gun', after.map((t, i) => t.split(' ')[2] === before[i].split(' ')[2]), friends.map(() => true))

  const apart = [[1, 0], [-1, 0], [0.7, 0.7], [-0.7, -0.7]].slice(0, count)
  const seen = [...(await walk(apart, 3500)), ...(await walk(apart.map(([x, y]) => [-x, -y]), 5000)), ...(await walk(apart, 2500))]
  await shot('apart')
  check(`on ${seen.length} frames, a plate lies on nothing`, [...new Set(seen.flatMap((s) => s.on))], [])
  check('and each is there on every one', seen.filter((s) => s.shown.length !== count - 1).length, 0)
  let [longest, since] = [0, undefined]
  for (const s of seen) {
    since = s.under.length ? (since ?? s.at) : undefined
    if (since !== undefined) longest = Math.max(longest, s.at - since)
  }
  check('hides somebody no longer than it takes to fade, in ms', Math.round(longest), (x) => x < 400)

  await page.evaluate(() => sporefall.verb(`kill ${window.slot(1).id}`))
  await wait(500)
  const down = await page.evaluate(() => window.plates()[0].text)
  const tight = count > 2 && page.viewportSize().height < 480 // then a plate says only what a fight asks for
  check('player two falls: their plate says so, and counts', down, (t) => (tight ? /^P2 P2 is back up in \d+s$/ : /^P2 P2 is back up in \d+s Sooner, if P1.* gets to them$/).test(t))
  await shot('player-two-down')
  await page.evaluate(() => {
    const [a, b] = [window.slot(0), window.slot(1)]
    Object.assign(a, { pos: { ...b.pos }, prevPos: { ...b.pos } })
  })
  await wait(4000)
  check('and is up again, with their things', await page.evaluate(() => window.plates()[0].text), (t) => (tight ? /^P2 \d+$/ : /^P2 \d+ .*scrip/).test(t))
  if (count < 4) return

  // Two at once: who is left, by name, and the clock ends in death now.
  await page.evaluate(() => {
    for (const [i, x] of [[0, 30], [1, 40], [2, 34], [3, 44]]) Object.assign(window.slot(i), { pos: { x, y: 21.5 }, prevPos: { x, y: 21.5 } })
    for (const i of [1, 2]) sporefall.verb(`kill ${window.slot(i).id}`)
  })
  await wait(500)
  const two = await page.evaluate(() => window.plates().map((p) => p.text))
  check('two of four are down: each plate says who can still help', two.slice(0, 2).map((t) => t.replace(/\d+s/, 'Ns')), ['P2', 'P3'].map((p) => `${p} ${p} dies in Ns${tight ? '' : ' P1 or P4 must get to them'}`))
  check('and the fourth has their things', two[2], (t) => (tight ? /^P4 \d+ \S+$/ : /^P4 .*scrip/).test(t))
  await shot('two-of-four-down')
  await page.evaluate(() => sporefall.verb(`kill ${window.slot(0).id}`))
  await wait(500)
  const three = await page.evaluate(() => [document.querySelector('[data-role="fall"]').innerText, ...window.plates().map((p) => p.text)].map((t) => t.replace(/\s+/g, ' ').replace(/\d+s/, 'Ns')))
  check('player one too: the same words in their corner', three.slice(0, 3), ['P1 dies in Ns P4 must get to them', ...['P2', 'P3'].map((p) => `${p} ${p} dies in Ns${tight ? '' : ' P4 must get to them'}`)])
  const last = await walk([[0, 0], [0, 0], [0, 0], [1, 0]], 2500)
  check('and still no plate lies on anything', [...new Set(last.flatMap((s) => s.on))], [])
  await shot('three-of-four-down')
}

const [TV, PHONE, SMALL] = [{ width: 1280, height: 720 }, { width: 740, height: 360 }, { width: 568, height: 320 }]
await scene('tv-two', TV, 2, '&draft=off', evening(2))
await scene('tv-four', TV, 4, '&draft=off', evening(4))
await scene('phone-two', PHONE, 2, '&draft=off', evening(2))
await scene('phone-four', PHONE, 4, '&draft=off', evening(4))
await scene('small-three', SMALL, 3, '&draft=off', evening(3))

await browser.close()
console.log(failures ? `\n${failures} FAILED` : '\nall ok')
process.exit(failures ? 1 : 0)
