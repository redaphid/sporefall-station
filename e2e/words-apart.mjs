// EVERY LINE GETS ITS OWN SPOT: words over words, in a real layout engine.
//
// In a shared game the goal and your friends are mostly the same way, and a boss
// comes out as his door opens, so it all used to be printed on one spot:
//   • the goal and three friends in one direction, all the way round: four arrows,
//     none on another, on the HUD or on the player
//   • two friends walking abreast: the arrow does not jump from side to side
//   • the boss steps out as the doors open, and just after: his name and the news
//     of the doors can both be read
//   • an announcement over an arrow: the arrow gives way, then comes back
//   • everything the floor has to announce: over your head, never on you, the chip,
//     the strip, your corner or the buttons, a boss's bar up or not
//   • the goal in plain view with the news right over it: its mark gives way, then
//     comes back
//
// LEFT=1: the same for the left-handed, the thumbs and the buttons the other way round.
// Run: ./e2e/run-words-apart.sh   Pictures land in $E2E_OUT/words-apart/.
// The same film on an older build shows what it was like (it fails there).

import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

const BASE = process.env.BASE_URL ?? 'http://localhost:4994'
const OUT = join(process.env.E2E_OUT ?? 'e2e/output', 'words-apart')
mkdirSync(OUT, { recursive: true })

const phone = { hasTouch: true, isMobile: true, deviceScaleFactor: 2 }
const SCREENS = [
  { label: 'desktop-1280x720', viewport: { width: 1280, height: 720 } },
  { label: 'phone-852x393', viewport: { width: 852, height: 393 }, ...phone },
  { label: 'phone-740x360', viewport: { width: 740, height: 360 }, ...phone },
  { label: 'phone-844x390-notch', viewport: { width: 844, height: 390 }, ...phone, safe: { left: 47, right: 47, bottom: 21 } },
  { label: 'phone-568x320', viewport: { width: 568, height: 320 }, ...phone },
  { label: 'portrait-360x740-turned', viewport: { width: 360, height: 740 }, ...phone },
]
const only = process.env.ONLY

let failed = 0
const report = (what, bad) => {
  const list = [...new Set(bad)]
  if (list.length) failed++
  console[list.length ? 'error' : 'log'](`  ${list.length ? 'FAIL' : 'ok'} — ${what}${list.length ? `: ${list.slice(0, 6).join('; ')}${list.length > 6 ? ` and ${list.length - 6} more` : ''}` : ''}`)
}

/** Runs in the page: every line of print on screen, as the boxes of its letters. */
const WORDS = () => {
  const seen = []
  const put = (name, el) => {
    if (!el) return
    const css = getComputedStyle(el)
    if (css.display === 'none' || +css.opacity < 0.3 || !el.textContent.trim()) return
    const range = document.createRange()
    range.selectNodeContents(el)
    for (const r of range.getClientRects()) if (r.width > 2 && r.height > 2) seen.push({ name, l: r.left, t: r.top, r: r.right, b: r.bottom })
  }
  const one = (q) => document.querySelector(q)
  const putArrow = (name, el) => {
    if (!el || getComputedStyle(el).display === 'none' || +getComputedStyle(el).opacity < 0.3) return
    // An arrowhead is turned, and the box round a turned box has empty corners: take its middle.
    const r = el.firstElementChild.getBoundingClientRect()
    const [x, y] = [(r.left + r.right) / 2, (r.top + r.bottom) / 2]
    seen.push({ name, l: x - 11, t: y - 11, r: x + 11, b: y + 11 })
    put(name, el.lastElementChild)
  }
  put('big words', one('[data-role="banner"]'))
  put('boss name', one('[data-role="boss-card"]'))
  put('toast', one('[data-role="toast"]'))
  putArrow('goal arrow', one('[data-mission-marker="edge"]'))
  put('goal mark', one('[data-mission-marker="target"]'))
  put('chip', one('[data-mission-chip]'))
  put('floor strip', one('[data-role="floor-modifier"]'))
  for (const d of document.querySelectorAll('#ui div'))
    if (d.childElementCount === 2 && !d.dataset.missionMarker && /^➤P\d.*m$/.test(d.textContent)) putArrow(`${d.lastElementChild.textContent.slice(0, 2)} arrow`, d)
  return seen
}
// Letters may touch by a hair: a glyph's box is taller than its ink.
const over = (a, b) => Math.min(a.r, b.r) - Math.max(a.l, b.l) > 2 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 3
const clashes = (words) => {
  const bad = []
  words.forEach((a, i) => words.slice(i + 1).forEach((b) => a.name !== b.name && over(a, b) && bad.push(`${a.name} on ${b.name}`)))
  return bad
}
const SETTLE = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))

const browser = await chromium.launch({ executablePath: process.env.PW_CHROME || process.env.E2E_CHROMIUM || undefined, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
for (const { label, safe, ...ctxOpts } of SCREENS) {
  if (only && !label.includes(only)) continue
  console.log(label)
  const { width: w, height: h } = ctxOpts.viewport
  const ctx = await browser.newContext(ctxOpts)
  if (process.env.LEFT) await ctx.addInitScript(() => localStorage.setItem('sporefall.settings', '{"leftHanded":true}'))
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e)))
  await page.goto(`${BASE}/?mode=solo&seed=7&draft=off&debug`, { waitUntil: 'commit' })
  await page.waitForFunction(() => window.world?.tick > 20 && document.querySelector('#hp'), null, { timeout: 120000 })
  await page.evaluate((insets) => {
    for (const [k, v] of Object.entries(insets ?? {})) document.getElementById('stage').style.setProperty(`--sf-safe-${k}`, `${v}px`)
    const me = world.entities.find((e) => e.playerCtl)
    // Where somebody stood near the middle of the map: there the camera keeps you mid-screen.
    const off = (e) => Math.hypot(e.pos.x - world.level.w / 2, e.pos.y - world.level.h / 2)
    const spot = { ...world.entities.filter((e) => e.ai).sort((a, b) => off(a) - off(b))[0].pos }
    for (const e of world.entities) if (e.ai) e.dead = true
    me.health.iframes = 1e9
    Object.assign(me.pos, spot), Object.assign(me.prevPos, spot)
    for (let i = 1; i <= 3; i++) {
      const mate = structuredClone(me)
      mate.id = Math.max(...world.entities.map((e) => e.id)) + 1000
      mate.playerCtl.playerId = i
      world.entities.push(mate)
      world.byId.set(mate.id, mate)
    }
    world.mission.complete = true // the goal is the Launch Bay: the widest label
    const go = (at, rad, far) => Object.assign(at, { x: me.pos.x + Math.cos(rad) * far, y: me.pos.y + Math.sin(rad) * far })
    window.goalAt = (rad) => (world.level.exit = go({}, rad, 128))
    window.mateAt = (n, rad, far = 100) => {
      const mate = world.entities.find((e) => e.playerCtl?.playerId === n)
      go(mate.pos, rad, far)
      go(mate.prevPos, rad, far)
    }
    // The real causes: a third alarm, the gate unlocked, the boss seen.
    window.alarm = () => (delete world.mission.lockdownTick, delete world.mission.bossAggroTriggered, (world.alarm = 3))
    window.openGate = () => {
      const doors = world.entities.filter((e) => e.door && !e.dead)
      for (const d of doors) Object.assign(d.door, { locked: true, open: false })
      Object.assign(doors[0].door, { locked: false, open: true })
      Object.assign(world.mission, { objectiveDoorId: doors[0].id, bossAggroTriggered: false })
    }
    window.showBoss = () => (world.mission.bossRevealed = false)
  }, safe)
  await page.waitForTimeout(1200)
  const shot = (name) => page.screenshot({ path: join(OUT, `${label}-${name}.png`) })
  // The player as the camera centres it (a portrait phone turns the stage).
  const body = w < h ? { l: w / 2 - 12, r: w / 2 + 40, t: h / 2 - 16, b: h / 2 + 16 } : { l: w / 2 - 16, r: w / 2 + 16, t: h / 2 - 40, b: h / 2 + 12 }

  // ── all the same way ──────────────────────────────────────────────────────
  const bad = []
  let whole = 0
  for (let i = 0; i < 36; i++) {
    const rad = -Math.PI + (i * Math.PI) / 18
    await page.evaluate((r) => (goalAt(r), mateAt(1, r), mateAt(2, r + 0.04), mateAt(3, r - 0.04)), rad)
    await page.evaluate(SETTLE)
    const words = await page.evaluate(WORDS)
    const arrows = words.filter((x) => / arrow$/.test(x.name))
    const deg = Math.round((rad * 180) / Math.PI)
    if (new Set(arrows.map((x) => x.name)).size === 4) whole++
    bad.push(...clashes(words).map((c) => `${c} (${deg}°)`))
    for (const a of arrows) {
      if (over(a, body)) bad.push(`${a.name} on the player (${deg}°)`)
      if (a.l < 0 || a.t < 0 || a.r > w || a.b > h) bad.push(`${a.name} off the screen (${deg}°)`)
    }
    if ([-90, -40, 0, 30, 90].includes(deg)) await shot(`same-way${deg}`)
  }
  if (whole < 30) bad.push(`only ${whole} of 36 rounds had all four arrows`)
  report('the goal and three friends the same way: four arrows, four spots', bad)

  // ── abreast ───────────────────────────────────────────────────────────────
  const spots = []
  for (let i = 0; i < 40; i++) {
    await page.evaluate((r) => (goalAt(-1.4), mateAt(1, r), mateAt(2, 1.2), mateAt(3, 2.2)), -1.4 + 0.02 * Math.sin(i * 2.1))
    await page.evaluate(SETTLE)
    const a = (await page.evaluate(WORDS)).find((x) => x.name === 'P2 arrow')
    if (a) spots.push([(a.l + a.r) / 2, (a.t + a.b) / 2])
  }
  const steps = spots.slice(3).map((p, i) => Math.hypot(p[0] - spots[i + 2][0], p[1] - spots[i + 2][1]))
  report("abreast: a friend's arrow holds still", spots.length < 38 ? [`seen ${spots.length} times of 40`] : steps.filter((d) => d > 12).map((d) => `jumped ${Math.round(d)} px`))

  // ── an announcement over the arrows ───────────────────────────────────────
  await page.evaluate(() => (goalAt(-1.65), mateAt(1, -1.5), mateAt(2, 1.2), mateAt(3, 2.2)))
  await page.evaluate(SETTLE)
  const before = (await page.evaluate(WORDS)).filter((x) => / arrow$/.test(x.name)).length
  await page.evaluate(() => alarm())
  await page.waitForTimeout(700)
  const during = await page.evaluate(WORDS)
  await shot('lockdown')
  await page.evaluate(() => (delete world.mission.lockdownTick, (world.alarm = 0))) // the bay is a goal again
  await page.waitForTimeout(2800)
  const after = (await page.evaluate(WORDS)).filter((x) => / arrow$/.test(x.name)).length
  report('an announcement over the arrows can be read, and the arrows come back', [
    ...(during.some((x) => x.name === 'big words') ? [] : ['it was not up to be read']),
    ...clashes(during),
    ...(after === before ? [] : [`${after} lines of arrow afterwards, ${before} before`]),
  ])

  // ── the news and the one it is about ──────────────────────────────────────
  // Said by the floor itself on its next tick: the events, without their causes.
  await page.evaluate(() => {
    const next = []
    world.events = new Proxy([...world.events], {
      set: (all, k, v) => ((all[k] = v), k === 'length' && v === 0 && next.splice(0).forEach((e) => all.push(e)), true),
    })
    window.floorSays = (e) => next.push(e)
    sporefall.verb('modifier hunted 0') // a strip under the mission chip
  })
  const NEWS = [
    { type: 'stationAlert', doorsOpened: 9, hunters: 3 },
    { type: 'lockdown' },
    { type: 'lockdownLifted' },
    { type: 'alarmRaised', level: 2, cause: 'gunfire' },
    { type: 'alarmBlame', level: 2, cause: 'warden', wardens: 2, sight: true },
    { type: 'alarmBlame', level: 1, cause: 'hatch' },
    // The third lamp is the lock: two lines at once, one of them below.
    { type: 'lockdown', over: { type: 'alarmBlame', level: 3, cause: 'warden', wardens: 3 } },
    { type: 'doorsReleased', count: 14, x: 1, y: 1 },
    { type: 'missionComplete' },
    { type: 'floorChange', floor: 12 },
  ]
  // From the hair to the feet, as the player stands with nothing round them.
  const crew = w < h ? { l: w / 2 - 8, r: w / 2 + 43, t: h / 2 - 9, b: h / 2 + 9 } : { l: w / 2 - 9, r: w / 2 + 9, t: h / 2 - 43, b: h / 2 + 8 }
  const covered = []
  for (const bar of [0, 24]) {
    await page.evaluate((d) => document.querySelector('#ui').style.setProperty('--sf-boss-drop', `${d}px`), bar)
    for (const e of NEWS) {
      await page.evaluate(({ over, ...x }) => {
        const byId = world.entities.find((b) => b.playerCtl).id
        if (over) floorSays({ ...over, byId })
        floorSays({ byId, ...x })
        if (x.type === 'floorChange') world.floor = x.floor // the sign waits till you are there
      }, e)
      await page.waitForTimeout(750)
      const words = await page.evaluate(WORDS)
      const said = words.filter((x) => x.name === 'big words' || (e.over && x.name === 'toast'))
      const at = `${e.type}${e.over ? ' and who told' : e.cause ? ` (${e.cause})` : ''}${bar ? ', a boss’s bar up' : ''}`
      if (!said.some((x) => x.name === 'big words') || (e.over && !said.some((x) => x.name === 'toast'))) covered.push(`${at}: never said`)
      for (const line of said) if (over(line, crew)) covered.push(`${at}: on the player`)
      covered.push(...clashes(words).filter((c) => c.includes('big words') || (e.over && c.includes('toast'))).map((c) => `${at}: ${c}`))
      const inTheWay = await page.evaluate(() =>
        [...document.querySelectorAll('[data-hud-box]')]
          .filter((el) => el.dataset.role !== 'floor-modifier' && !el.matches('[data-mission-chip]') && el.offsetWidth)
          .map((el) => ({ what: el.dataset.role || el.textContent.trim().slice(0, 12), ...JSON.parse(JSON.stringify(el.getBoundingClientRect())) })),
      )
      for (const b of inTheWay) if (said.some((x) => over(x, { l: b.left, r: b.right, t: b.top, b: b.bottom }))) covered.push(`${at}: on "${b.what}"`)
      if (e.type === 'lockdown') await shot(`news${e.over ? '-and-why' : ''}${bar ? '-boss-bar' : ''}`)
      await page.waitForTimeout(2100)
      await page.evaluate(() => (world.floor = 1))
    }
  }
  await page.evaluate(() => document.querySelector('#ui').style.setProperty('--sf-boss-drop', '0px'))
  report('the news stands over your head: not on you, the readouts or the buttons', covered)

  // ── the goal in view, and the news over it ────────────────────────────────
  // Three places say how far a step in the world goes on this screen, turned or not.
  const markAt = async (dx, dy) => {
    await page.evaluate(([dx, dy]) => {
      const me = world.entities.find((e) => e.playerCtl)
      world.level.exit = { x: me.pos.x + dx, y: me.pos.y + dy }
    }, [dx, dy])
    await page.waitForTimeout(300) // it fades in and out
    return page.evaluate(() => {
      const el = document.querySelector('[data-mission-marker="target"]')
      const r = el.getBoundingClientRect()
      return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2, there: getComputedStyle(el).display !== 'none' && +getComputedStyle(el).opacity > 0.9 }
    })
  }
  const goal = []
  await page.waitForTimeout(1000)
  const [p, px, py] = [await markAt(0, 1), await markAt(1, 1), await markAt(0, 0)]
  if (![p, px, py].every((m) => m.there)) goal.push(`no mark over it to begin with: ${JSON.stringify([p, px, py])}`)
  await page.evaluate(() => floorSays({ type: 'missionComplete' }))
  // It fades in, and a slow machine paints few pictures in half a second.
  await page.waitForFunction(() => +getComputedStyle(document.querySelector('[data-role="banner"]')).opacity > 0.9, null, { timeout: 4000 }).catch(() => {})
  const said = (await page.evaluate(WORDS)).find((x) => x.name === 'big words')
  if (!said) goal.push('nothing was said')
  else {
    const [ax, ay, bx, by] = [px.x - p.x, px.y - p.y, py.x - p.x, py.y - p.y]
    const [cx, cy] = [(said.l + said.r) / 2 - p.x, (said.t + said.b) / 2 - p.y]
    const det = ax * by - bx * ay
    const spot = [(cx * by - bx * cy) / det, 1 - (ax * cy - cx * ay) / det]
    const m = await markAt(...spot)
    if (!over({ l: m.x - 9, r: m.x + 9, t: m.y - 9, b: m.y + 9 }, said)) goal.push(`the mark is not where the words are: ${JSON.stringify([m, said])}`)
    await shot('news-over-the-goal')
    goal.push(...clashes(await page.evaluate(WORDS)))
    await page.waitForTimeout(3000)
    if (!(await markAt(...spot)).there) goal.push('it has not come back')
  }
  report('the goal in view, and an announcement right over it: the words can be read, and the mark comes back', goal)

  // ── the boss and his door ─────────────────────────────────────────────────
  await page.evaluate(() => {
    const me = world.entities.find((e) => e.playerCtl)
    sporefall.verb(`spawn npc boss ${me.pos.x + 2} ${me.pos.y}`)
    sporefall.verb('modifier hunted 0') // a strip under the mission chip
    const boss = world.entities.findLast((e) => e.archetype === 'boss')
    boss.status = { stun: 1e6, sleep: 0, hitFlashUntil: 0, cloakUntil: 0 }
    Object.assign(world.mission, { complete: false, kind: 'assassinate', targetEntityId: boss.id, bossRevealed: true })
  })
  for (const [name, wait] of [['together', 0], ['a moment later', 500]]) {
    await page.evaluate((w) => (openGate(), w || showBoss()), wait)
    if (wait) await page.waitForTimeout(wait), await page.evaluate(() => showBoss())
    await page.waitForTimeout(700)
    const words = await page.evaluate(WORDS)
    await shot(`boss-${name.replace(/ /g, '-')}`)
    const said = await page.evaluate(() => [...document.querySelectorAll('[data-role="banner"],[data-role="toast"]')].filter((e) => +getComputedStyle(e).opacity > 0.9).map((e) => e.textContent).join())
    report(`the boss steps out and the doors open, ${name}: both can be read`, [
      ...(words.some((x) => x.name === 'boss name') ? [] : ['no boss name']),
      ...(/DOORS OPENED/.test(said) ? [] : [`no word of the doors ("${said}")`]),
      ...clashes(words),
    ])
    await page.waitForTimeout(3200)
    if (!(await page.evaluate(WORDS)).some((x) => x.name === 'floor strip')) report('the floor strip is back afterwards', ['it is not'])
  }
  report('no page errors', errs)
  await page.context().close()
}
await browser.close()
console.log(failed ? `\n${failed} FAILED` : '\nall good')
process.exit(failed ? 1 : 0)
