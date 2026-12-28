// THE HUD KEEPS TO ITS OWN ROOM: in a real layout engine, no HUD element covers
// another. The unit tests (locatorModel, hudRoom) check the arithmetic against
// hand-set boxes; only a browser knows how wide "Rivet Driver" really is.
//
// Per screen (desktop, phones, a notch, a portrait phone with the turned stage)
// and per amount of HUD content (plain, the exit open, everything at once, boss fight):
//   • the weapon line, revive counter, mod strip and hotbar stay out of the
//     mission chip, the floor-modifier strip and the boss bar
//   • the objective arrow, sent all the way round, stays off the screen edge and touches none
//     of them, nor the corner buttons, the alarm lamps, the touch buttons or the
//     touch hotbar
//   • the goal, brought into view and put under every part of the screen, always
//     has one mark, and that mark touches none of them either
//   • the two thumb rings of a new player (the keys, on a desktop) are up, and
//     touch none of them, nor the player
//   • a toast touches none of them, nor the player
//   • the banner of a `?state=` link, in every state it has, touches none of them,
//     nor the player, and a tap goes through it; the same with the player down
//   • down, being revived, dead beside a living teammate, and game over: the
//     title, the loadout, every button, the mission chip, the modifier strip, a
//     toast, the revive dial and a teammate's arrow each keep to themselves
//
// Run: ./e2e/run-hud-room.sh   (own port + own-server verification)
// LEFT=1: the same for the left-handed, the thumbs and the buttons the other way round.
// Screenshots land in $E2E_OUT/hud-room/.

import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'

const BASE = process.env.BASE_URL ?? 'http://localhost:4979'
const OUT = join(process.env.E2E_OUT ?? 'e2e/output', 'hud-room')
mkdirSync(OUT, { recursive: true })

const phone = { hasTouch: true, isMobile: true, deviceScaleFactor: 2 }
const SCREENS = [
  { label: 'desktop-1280x720', viewport: { width: 1280, height: 720 } },
  { label: 'tv-1920x1080', viewport: { width: 1920, height: 1080 } },
  { label: 'laptop-1366x768', viewport: { width: 1366, height: 768 } },
  { label: 'phone-852x393', viewport: { width: 852, height: 393 }, ...phone },
  { label: 'phone-740x360', viewport: { width: 740, height: 360 }, ...phone },
  { label: 'phone-844x390-notch', viewport: { width: 844, height: 390 }, ...phone, safe: { left: 47, right: 47, bottom: 21 } },
  { label: 'phone-667x375', viewport: { width: 667, height: 375 }, ...phone },
  { label: 'phone-568x320', viewport: { width: 568, height: 320 }, ...phone },
  { label: 'portrait-360x740-turned', viewport: { width: 360, height: 740 }, ...phone },
]
const only = process.env.ONLY

const failures = []
const report = (what, bad) => {
  if (bad.length) failures.push(what)
  console[bad.length ? 'error' : 'log'](`  ${bad.length ? 'FAIL' : 'ok'} — ${what}${bad.length ? `: ${[...new Set(bad)].join('; ')}` : ''}`)
}

/** Runs in the page: the named HUD pieces on screen, as client rects. */
const PIECES = () => {
  const out = {}
  const put = (name, r) => {
    if (r && r.width > 0 && r.height > 0) out[name] = { l: r.left, t: r.top, r: r.right, b: r.bottom }
  }
  const textRect = (el) => {
    if (!el?.textContent.trim()) return undefined
    const range = document.createRange()
    range.selectNodeContents(el)
    return range.getBoundingClientRect()
  }
  const hud = document.querySelector('#kit').parentElement
  put('hud:hp', document.querySelector('#hp').parentElement.getBoundingClientRect())
  put('hud:line', textRect(hud.querySelector('#info')))
  put('hud:revives', textRect(hud.querySelector('#revives')))
  // Beside a left-handed player's buttons there is no room for it: it stands across.
  document.querySelector('[data-role="mod-sequence"]').querySelectorAll('button').forEach((b, i) => put(`hud:mod${i}`, b.getBoundingClientRect()))
  ;[...hud.querySelector('#hotbar').children].forEach((b, i) => put(`hud:slot${i}`, b.getBoundingClientRect()))
  put('top:chip', document.querySelector('[data-mission-chip]')?.getBoundingClientRect())
  put('top:strip', document.querySelector('[data-role="floor-modifier"]')?.getBoundingClientRect())
  // The boss block is as wide as its bar; what shows is a short name, the bar and a phase line.
  const boss = document.querySelector('[data-role="boss-bar"]')
  put('top:boss name', textRect(boss?.querySelector('#bossName')))
  put('top:boss bar', boss?.querySelector('#bossHp').parentElement.getBoundingClientRect())
  put('top:boss phase', textRect(boss?.querySelector('#bossPhase')))
  put('side:pause', document.querySelector('[data-role="pause-button"]')?.getBoundingClientRect())
  put('side:alarm lamps', document.querySelector('[data-role="alarm"]')?.getBoundingClientRect())
  put('side:gear', document.querySelector('[aria-label="Settings"]')?.getBoundingClientRect())
  for (const b of document.querySelectorAll('#ui div'))
    if (b.childElementCount === 0 && b.style.borderRadius === '50%' && b.style.width === '52px') put(`side:${b.textContent}`, b.getBoundingClientRect())
  const over = document.querySelector('#headline').parentElement
  if (over.style.display === 'flex') {
    put('run:title', textRect(over.querySelector('#headline')))
    put('run:stats', textRect(over.querySelector('#stats')))
    put('run:loadout', over.querySelector('#loadoutHost > .sf-gun-brief').getBoundingClientRect())
    ;[...over.querySelectorAll('#btnRow button')].forEach((b) => put(`run:${b.textContent}`, b.getBoundingClientRect()))
    put('run:what got you', over.querySelector('[data-role="what-got-you"]')?.getBoundingClientRect())
    put('run:dial', over.querySelector('[data-role="revive-dial"]')?.getBoundingClientRect())
  }
  for (const d of document.querySelectorAll('#ui div')) {
    if (d.childElementCount === 0 && /tide is coming/.test(d.textContent) && +getComputedStyle(d).opacity > 0.5) put('toast', d.getBoundingClientRect())
    if (d.childElementCount === 2 && /^P2.*m$/.test(d.lastElementChild.textContent)) put('mate', d.getBoundingClientRect())
  }
  // How to walk and shoot, for a player who has done neither: nobody here ever does.
  for (const el of document.querySelectorAll('[data-first-step]')) put(`first:${el.dataset.firstStep}`, el.getBoundingClientRect())
  const keys = document.querySelector('[data-role="first-keys"]')
  if (keys?.style.visibility !== 'hidden') put('first:keys', keys?.getBoundingClientRect())
  put('arrow', document.querySelector('[data-mission-marker="edge"]')?.getBoundingClientRect())
  put('banner', document.querySelector('[data-role="state-replay-banner"]')?.getBoundingClientRect())
  return out
}
/** The player as the camera centres it, about 48 px tall, in client px (a portrait
 * phone turns the stage: stage x runs down the page, stage y runs right to left). */
const playerRect = ({ width: w, height: h }) =>
  w < h
    ? { l: w / 2 - 28, r: w / 2 + 44, t: h / 2 - 20, b: h / 2 + 20 }
    : { l: w / 2 - 20, r: w / 2 + 20, t: h / 2 - 44, b: h / 2 + 28 }
/** Runs in the page: a fake notch, the player, and a target to walk round it. */
const HELPERS = (insets) => {
  for (const [k, v] of Object.entries(insets ?? {})) document.getElementById('stage').style.setProperty(`--sf-safe-${k}`, `${v}px`)
  window.me = () => world.entities.find((e) => e.playerCtl)
  // The second player, put somewhere relative to the first.
  window.mateAt = (dx, dy) => {
    const q = window.me().pos
    const mate = world.entities.find((e) => e.playerCtl?.playerId === 1)
    Object.assign(mate.pos, { x: q.x + dx, y: q.y + dy })
    Object.assign(mate.prevPos, mate.pos)
  }
  // The mission target circles the player from far away, one bearing per call.
  window.pointAt = (rad) => window.goalAt(Math.cos(rad) * 128, Math.sin(rad) * 128)
  // The target, so many tiles from the player.
  window.goalAt = (dx, dy) => {
    const p = window.me().pos
    const x = p.x + dx
    const y = p.y + dy
    // Once the mission is done the arrow points at the exit, with a wider label.
    if (world.mission.complete) world.level.exit = { x, y }
    const t = world.entities.find((e) => e.id === world.mission.targetEntityId)
    if (t) Object.assign(t.pos, { x, y }), Object.assign(t.prevPos, { x, y })
  }
}
const SETTLE = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
const thin = (b) => Math.min(b.r - b.l, b.b - b.t)
const cross = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b

/** What the objective arrow touched while its target went once round the player. */
const arrowRound = async (page, { width, height }) => {
  const hit = []
  let seen = 0
  for (let i = 0; i < 24; i++) {
    await page.evaluate((r) => window.pointAt(r), -Math.PI + (i * Math.PI) / 12)
    await page.evaluate(SETTLE)
    const now = await page.evaluate(PIECES)
    if (!now.arrow) continue
    seen++
    for (const [m, b] of Object.entries(now)) if (m !== 'arrow' && cross(now.arrow, b)) hit.push(m)
    // Not on the last px either: a bezel or an old TV eats those.
    if (now.arrow.l < 4 || now.arrow.t < 4 || now.arrow.r > width - 4 || now.arrow.b > height - 4) hit.push('the screen edge')
  }
  if (seen < 20) hit.push(`only ${seen}/24 arrows seen`)
  return hit
}

/** What the goal's mark touched while the goal was put under every part of the screen:
 * it stands on the goal, or an arrow beside the HUD points in at it. */
const goalAcross = async (page, { width, height }) => {
  const hit = []
  const marks = () =>
    ['target', 'edge'].flatMap((m) => {
      const r = document.querySelector(`[data-mission-marker="${m}"]`)?.getBoundingClientRect()
      // Whole pixels: half a one is not print over print.
      return r && r.width > 0 ? [{ m, l: r.left + 1, t: r.top + 1, r: r.right - 1, b: r.bottom - 1 }] : []
    })
  let swapped = 0
  const [w, h] = [Math.max(width, height) / 32, Math.min(width, height) / 32]
  for (let dy = -h / 2 + 0.5; dy < h / 2; dy += 1.5)
    for (let dx = -w / 2 + 0.5; dx < w / 2; dx += 1.5) {
      if (Math.hypot(dx, dy) < 3) continue // on the player, who may then pick it up
      await page.evaluate(([x, y]) => window.goalAt(x, y), [dx, dy])
      await page.evaluate(SETTLE)
      // One look at both: between two, a frame goes by, and what the mark has just made
      // way for stands where the mark was.
      const { up, now } = await page.evaluate(`({ up: (${marks})(), now: (${PIECES})() })`)
      if (up.length !== 1) hit.push(`${up.length} marks at ${dx},${dy}`)
      for (const at of up) {
        if (at.m === 'edge') swapped++
        for (const [m, b] of Object.entries(now)) if (m !== 'arrow' && cross(at, b)) hit.push(`${m} under the ${at.m} mark`)
      }
    }
  if (swapped < 5) hit.push(`the arrow stood in only ${swapped} times`)
  return hit
}

/** The same for a teammate's arrow, on the run-over screen. `up`: he is due north. */
const mateRound = async (page, up) => {
  const far = []
  let seen = 0
  for (let i = 0; i < 16; i++) {
    await page.evaluate((r) => window.mateAt(Math.cos(r) * 60, Math.sin(r) * 60), (i * Math.PI) / 8)
    await page.evaluate(SETTLE)
    const at = await page.evaluate(PIECES)
    if (!at.mate) continue
    seen++
    // The smallest phone has no clear room: there an arrow may lie on what this screen
    // has greyed out, though never on a word of its own.
    const grey = (n) => page.viewportSize().height < 340 && /^(hud:|side:(?!pause|gear))/.test(n)
    for (const [n, b] of Object.entries(at)) if (n !== 'mate' && n !== 'toast' && !grey(n) && cross(at.mate, b)) far.push(n)
    if (i === 12) await up?.()
  }
  if (seen < 12) far.push(`only ${seen}/16 arrows seen`)
  return far
}

const NOTE = 'soaked mutant: the first fire round only steams it dry, the next one lights it'

/** One `?state=` link, opened in its own tab, with the Worker's answer played here.
 * The page can be frozen mid-frame (`window.hold`), since a run-up lasts a second. */
const openLink = async (ctx, payload, holdRunning, insets) => {
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e)))
  await page.route((u) => u.pathname.startsWith('/state/'), (r) => r.fulfill({ json: payload, headers: { 'access-control-allow-origin': '*' } }))
  // The notch is there before anything is put beside it: a held picture moves nothing again.
  await page.addInitScript((insets) => {
    addEventListener('DOMContentLoaded', () => {
      for (const [k, v] of Object.entries(insets ?? {})) document.getElementById('stage').style.setProperty(`--sf-safe-${k}`, `${v}px`)
    })
  }, insets)
  await page.addInitScript((holdRunning) => {
    const raf = window.requestAnimationFrame.bind(window)
    let held = []
    const run = (f) => raf((t) => (window.hold ? held.push(f) : f(t)))
    window.requestAnimationFrame = run
    window.release = () => {
      window.hold = false
      held.splice(0).forEach(run)
    }
    // When the banner turned green, and when it left.
    window.bannerAt = {}
    const look = () => {
      const el = document.querySelector('[data-role="state-replay-banner"]')
      if (holdRunning && !window.hold && !window.wasHeld && /REPLAY\s+[1-9]/.test(el?.textContent ?? '')) window.hold = window.wasHeld = true
      if (el?.textContent.includes('LIVE')) window.bannerAt.green ??= performance.now()
      else if (!el && window.bannerAt.green) window.bannerAt.gone ??= performance.now()
      setTimeout(look, 10)
    }
    look()
  }, holdRunning)
  await page.goto(`${BASE}/?state=x&debug`, { waitUntil: 'commit' })
  return { page, errs }
}

// PW_CHROME: a browser other than the one this playwright version downloads.
const browser = await chromium.launch({
  executablePath: process.env.PW_CHROME || process.env.E2E_CHROMIUM || undefined,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
for (const s of SCREENS) {
  if (only && !s.label.includes(only)) continue
  console.log(s.label)
  const { label, safe, ...ctxOpts } = s
  const ctx = await browser.newContext(ctxOpts)
  if (process.env.LEFT) await ctx.addInitScript(() => localStorage.setItem('sporefall.settings', '{"leftHanded":true}'))
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e)))
  await page.goto(`${BASE}/?mode=solo&seed=7&draft=off&debug`, { waitUntil: 'commit' })
  await page.waitForFunction(() => window.world?.tick > 20 && document.querySelector('#hp'), null, { timeout: 120000 })
  await page.evaluate(HELPERS, safe)
  await page.evaluate(() => {
    for (const e of world.entities) if (e.ai) e.dead = true
    world.mode = 'normal'
    // Looking takes minutes, and something always turns up. Dying comes later, by hand.
    window.me().health.iframes = 1e6
  })
  // What a share uploads, kept here instead of on the Worker. The run-up is the
  // last second or two, so nothing may be set by hand for a while before it.
  let uploaded
  await page.route((u) => u.pathname === '/state', (r) => {
    uploaded = JSON.parse(gunzipSync(r.request().postDataBuffer()))
    return r.fulfill({ json: { id: 'x', url: 'x' }, headers: { 'access-control-allow-origin': '*' } })
  })
  const share = async () => {
    // Hands off the lamps too: a moment that was tampered with is not shared.
    const from = await page.evaluate(() => ((window.handsOff = true), world.tick))
    await page.waitForFunction((t) => world.tick > t + 150, from, { timeout: 60000 })
    await page.evaluate(() => sporefallShare('').finally(() => (window.handsOff = false)))
    return uploaded
  }
  const settle = () => page.evaluate(SETTLE)
  const shot = (name) => page.screenshot({ path: join(OUT, `${label}-${name}.png`) })

  const check = async (name) => {
    await page.waitForTimeout(400)
    const still = await page.evaluate(PIECES)
    const bad = []
    for (const [n, a] of Object.entries(still))
      for (const [m, b] of Object.entries(still))
        if (n.startsWith('hud:') && /^(top|side):/.test(m) && cross(a, b)) bad.push(`${n} over ${m}`)
    report(`${name}: the player HUD keeps out of the top column`, bad)
    const lost = []
    const mine = Object.keys(still).filter((n) => n.startsWith('first:'))
    for (const n of name === 'plain' ? (ctxOpts.hasTouch ? ['first:walk', 'first:shoot'] : ['first:keys']) : []) if (!still[n]) lost.push(`no ${n}`)
    for (const n of mine) {
      for (const [m, b] of Object.entries(still)) if (m !== n && cross(still[n], b)) lost.push(`${n} over ${m}`)
      if (cross(still[n], playerRect(ctxOpts.viewport))) lost.push(`${n} over the player`)
    }
    report(`${name}: how to walk and shoot is shown, over nothing (${mine.join(', ') || 'no room'})`, lost)
    report(`${name}: the objective arrow touches nothing, all the way round`, await arrowRound(page, ctxOpts.viewport))
    report(`${name}: the goal in view has one mark, and it touches nothing`, await goalAcross(page, ctxOpts.viewport))
    for (const [dir, deg] of [['up-left', -153], ['up', -92], ['left', -176], ['right', 4]]) {
      await page.evaluate((r) => window.pointAt(r), (deg * Math.PI) / 180)
      await settle()
      await shot(`${name}-${dir}`)
    }
  }

  await page.evaluate(() => {
    world.revivesLeft = 1
  })
  await check('plain')
  const plain = await share()

  await page.evaluate(() => {
    window.wasExit = world.level.exit
    world.mission.complete = true
  })
  await check('exit')
  await page.evaluate(() => {
    world.mission.complete = false
    world.level.exit = window.wasExit
  })

  // Everything at once: a long weapon name, many mods, items, a full purse.
  await page.evaluate(() => {
    const p = window.me()
    const gun = p.loadout.inventory.find((i) => i.itemId === p.combat.weapon)
    gun.mods = ['overload', 'rapid', 'heavy', 'frost', 'shock', 'bounce', 'homing', 'split'].map((id, i) => ({ id, stacks: 1 + (i % 3) }))
    p.playerCtl.cash = 12345
    p.playerCtl.abilityCooldown = 299
    world.revivesLeft = 0
    sporefall.verb('modifier hunted 0')
    // The lamps' words leave six seconds after a change: keep them up.
    setInterval(() => window.handsOff || (world.alarm = world.alarm === 1 ? 2 : 1), 2000)
  })
  await check('loaded')

  await page.evaluate(() => {
    const p = window.me()
    p.health.iframes = 1e6
    window.met = { x: p.pos.x, y: p.pos.y }
    sporefall.verb(`spawn npc boss ${p.pos.x + 2} ${p.pos.y}`)
    const b = world.entities.findLast((e) => e.archetype === 'boss')
    b.status = { stun: 1e6, sleep: 0, hitFlashUntil: 0, cloakUntil: 0 }
    b.health.hp = b.health.max * 0.6
    Object.assign(world.mission, { kind: 'assassinate', targetEntityId: b.id, bossRevealed: false })
  })
  await page.waitForFunction(() => document.querySelector('[data-role="boss-bar"]').style.display === 'flex', null, { timeout: 20000 })
  await page.waitForTimeout(3500) // the entrance card is a full-width beat of its own
  await check('boss')

  // The door the player is standing in: the longest thing a toast says often.
  await page.evaluate(() => {
    const p = window.me()
    const d = world.entities.find((e) => e.door)
    Object.assign(d.door, { locked: false, open: true, overgrown: false })
    p.pos.x = p.prevPos.x = d.pos.x
    p.pos.y = p.prevPos.y = d.pos.y
  })
  await page.waitForTimeout(500)
  await page.keyboard.press('e')
  const toastRect = () => {
    const el = [...document.querySelectorAll('#ui div')].find((d) => /blocked/.test(d.textContent) && d.childElementCount === 0 && +getComputedStyle(d).opacity > 0.9)
    const r = el?.getBoundingClientRect()
    return r && { l: r.left, t: r.top, r: r.right, b: r.bottom }
  }
  await page.waitForFunction(toastRect, null, { timeout: 5000 }).catch(() => {})
  const toast = await page.evaluate(toastRect)
  const bad = []
  if (!toast) bad.push('no toast')
  else {
    const now = await page.evaluate(PIECES)
    for (const [m, b] of Object.entries(now)) if (m !== 'arrow' && cross(toast, b)) bad.push(m)
    if (cross(toast, playerRect(ctxOpts.viewport))) bad.push('the player')
    // The rings that show a new player how to walk and shoot, for as long as they are up.
    const rings = await page.evaluate(() => [...document.querySelectorAll('[data-hud-box^="first-"]')].map((e) => ({ n: e.dataset.hudBox, o: +getComputedStyle(e).opacity, r: e.getBoundingClientRect() })).filter(({ o, r }) => o > 0 && r.width > 0).map(({ n, r }) => ({ n, l: r.left, t: r.top, r: r.right, b: r.bottom })))
    for (const ring of rings) if (cross(toast, ring)) bad.push(ring.n)
    console.log('    toast', JSON.stringify(toast))
  }
  report('a toast touches nothing', bad)
  await shot('toast')

  // For the banner checks below: a link with all of this on it. Player and boss go
  // back where they met, and the boss shows itself again during the run-up.
  await page.evaluate(() => {
    const boss = world.entities.find((e) => e.id === world.mission.targetEntityId)
    for (const [e, dx] of [[window.me(), 0], [boss, 2]]) for (const at of [e.pos, e.prevPos]) Object.assign(at, { x: window.met.x + dx, y: window.met.y })
  })
  const loaded = await share()
  if (loaded.rewind) loaded.rewind.world.mission.bossRevealed = false

  // ---- the run-over screen. A second player makes "dead" and "being revived" real.
  await page.evaluate(() => {
    const p = window.me()
    world.mission.description = 'Extract the specimen canister from the hatchery, then carry it past the crew to the Launch Bay'
    const mate = structuredClone(p)
    mate.id = Math.max(...world.entities.map((e) => e.id)) + 1000
    mate.playerCtl.playerId = 1
    world.entities.push(mate)
    world.byId.set(mate.id, mate)
    window.beMe = (over) => {
      Object.assign(p, { dead: false }, over.dead ? { dead: true } : {})
      p.playerCtl.downed = over.downed
      world.gameOver = !!over.gameOver
    }
  })
  // Go down for real first, to three things at once, so there is a list of what
  // got him for the screen to find room for.
  await page.evaluate(() => {
    const p = window.me()
    p.health.hp = 24
    world.revivesLeft = 1 // down, not dead
    p.fx = Object.fromEntries(['burning', 'poisoned', 'spore'].map((k) => [k, { until: world.tick + 9000 }]))
  })
  await page.waitForFunction(() => window.me().playerCtl.downed, null, { timeout: 60000 }).catch(() => {})
  await page.evaluate(() => void delete window.me().fx)
  const STATES = {
    downed: { me: { downed: { bleedTicks: 1e6, reviveProgress: 0 } }, mate: [40, 0] },
    'being revived': { me: { downed: { bleedTicks: 1e6, reviveProgress: -1e6 } }, mate: [1, 0] },
    'dead, mate fights on': { me: { dead: true }, mate: [40, 0] },
    'game over': { me: { dead: true, gameOver: true }, mate: [40, 0] },
  }
  let downed
  for (const [state, how] of Object.entries(STATES)) {
    const up = () => [...document.querySelectorAll('#ui div')].some((d) => d.childElementCount === 0 && /tide is coming/.test(d.textContent) && +getComputedStyle(d).opacity > 0.9)
    let now = {}
    // A toast is gone in seconds, and a busy machine may look too late: look again.
    for (let i = 0; i < 4 && !now.toast; i++) {
      await page.evaluate((h) => {
        window.beMe({ ...h.me, gameOver: false })
        window.mateAt(...h.mate)
        // The tide turns in a few ticks: a strip and a real toast.
        sporefall.verb('modifier bogTide 440')
      }, how)
      await page.waitForFunction(up, null, { timeout: 15000 }).catch(() => {})
      await page.evaluate((h) => window.beMe(h), how.me)
      await settle()
      now = await page.evaluate(PIECES)
    }
    await shot(`run-${state.replace(/\W+/g, '-')}`)
    const { width: w, height: h } = ctxOpts.viewport
    const hit = []
    const names = Object.keys(now)
    for (const a of names)
      for (const b of names)
        // Not the player HUD or the touch buttons: they are dimmed and dead under this screen.
        if (a < b && ![a, b].some((n) => /^(hud:|side:(?!pause|gear))/.test(n)) && cross(now[a], now[b])) hit.push(`${a} over ${b}`)
    for (const n of ['run:title', 'run:loadout', 'run:what got you', 'toast', 'top:strip', ...(state === 'game over' ? [] : ['top:chip'])]) if (!now[n]) hit.push(`no ${n}`)
    for (const [n, b] of Object.entries(now)) if (/^(run:|toast)/.test(n) && (b.l < 0 || b.t < 0 || b.r > w || b.b > h)) hit.push(`${n} off the screen`)
    if (now['run:loadout'] && thin(now['run:loadout']) < 60) hit.push('no room left for the loadout')
    report(`run-over (${state}): everything keeps to itself`, hit)
    if (state !== 'downed') continue
    const far = await mateRound(page, () => shot('run-downed-mate-up'))
    report("run-over (downed): a teammate's arrow touches nothing, all the way round", far)
    downed = await share() // now: the dead are taken off the map
  }
  report('no page errors', errs)

  // ── the banner of a ?state= link ──────────────────────────────────────────
  await page.close()
  for (const [hud, base] of Object.entries({ plain, loaded, downed })) {
    if (!base.rewind) {
      report(`banner, ${hud}: the shared link has a run-up`, ['none'])
      continue
    }
    const variant = (note, edit = () => {}) => {
      const p = structuredClone(base)
      p.meta.note = note
      edit(p)
      return p
    }
    const inspect = async (link, name, { cut = false, dry = false } = {}) => {
      const now = await link.page.evaluate(PIECES)
      const bad = []
      if (!now.banner) bad.push('no banner')
      else {
        // Down, the run-over screen has the middle, and what it dims does not count.
        const dim = hud === 'downed' ? /^(hud:|side:(?!pause|gear))/ : /^$/
        for (const [m, b] of Object.entries(now)) if (m !== 'banner' && !dim.test(m) && cross(now.banner, b)) bad.push(m)
        if (hud === 'downed' && !now['run:loadout']) bad.push('the run-over screen was not up to be measured')
        if (dry && now['top:strip']) bad.push('the floor strip was still up')
        if (hud !== 'downed' && cross(now.banner, playerRect(ctxOpts.viewport))) bad.push('the player')
        const { width, height } = ctxOpts.viewport
        if (now.banner.l < 0 || now.banner.t < 0 || now.banner.r > width || now.banner.b > height) bad.push('the screen edge')
        if (hud === 'loaded' && !now['top:boss bar']) bad.push('the boss bar was not up to be measured')
        const text = await link.page.evaluate(() => {
          const el = document.querySelector('[data-role="state-replay-banner"]')
          const r = el.getBoundingClientRect()
          const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)
          const boxes = [el, ...el.children]
          return {
            taps: el === hit || el.contains(hit),
            cut: boxes.some((b) => b.scrollHeight > b.clientHeight + 1 || b.scrollWidth > b.clientWidth + 1),
            px: Math.min(...boxes.map((b) => parseFloat(getComputedStyle(b).fontSize)).filter(Boolean)), // 0: folded away
          }
        })
        if (text.taps) bad.push('it takes taps')
        if (text.cut !== cut) bad.push(cut ? 'nothing was cut' : 'its text is cut off')
        if (text.px < 11) bad.push(`${text.px}px text`)
      }
      report(`banner, ${hud}, ${name}: readable, touches nothing, takes no taps`, bad)
      await link.page.screenshot({ path: join(OUT, `${label}-banner-${hud}-${name}.png`) })
    }
    // Down on a floor with no strip, the run-over screen starts highest and leaves the
    // banner the least room.
    const dryFloor = async (link) => {
      if (hud !== 'downed') return
      await link.page.evaluate(() => void delete world.modifier)
      await link.page.waitForFunction(() => !document.querySelector('[data-role="floor-modifier"]')?.offsetHeight, null, { timeout: 5000 }).catch(() => {})
      await link.page.evaluate(SETTLE)
    }
    const landed = (link) => link.page.waitForFunction(() => window.__stateReplay && document.querySelector('#hp'), null, { timeout: 120000 })
    const close = async (link, name) => {
      report(`banner, ${hud}, ${name}: no page errors`, link.errs)
      await link.page.close()
    }

    const live = await openLink(ctx, variant(NOTE), true, safe)
    await live.page.waitForFunction(() => window.hold && document.querySelector('#hp'), null, { timeout: 120000, polling: 100 })
    await live.page.evaluate(HELPERS, safe)
    await inspect(live, 'running')
    await live.page.evaluate(() => window.release())
    await landed(live)
    await live.page.evaluate(SETTLE)
    // On the smallest phone's down screen a long note ends in "…": four rows is all there is.
    await inspect(live, 'live', { cut: hud === 'downed' && ctxOpts.viewport.height < 340 })
    await live.page.waitForFunction(() => window.bannerAt.gone, null, { timeout: 15000 }).catch(() => {})
    const verdict = await live.page.evaluate(() => ({ ok: window.__stateReplay.ok, reason: window.__stateReplay.reason }))
    report(`banner, ${hud}, live: the link replays true`, verdict.ok ? [] : [verdict.reason])
    const stayed = await live.page.evaluate(() => Math.round(window.bannerAt.gone - window.bannerAt.green))
    report(`banner, ${hud}: a long note stays about five seconds`, stayed > 4500 && stayed < 7000 ? [] : [`${stayed} ms`])
    await close(live, 'live')

    const hostile = await openLink(ctx, variant(`${'log\n'.repeat(400)}${'W'.repeat(9000)}`))
    await landed(hostile)
    await hostile.page.evaluate(HELPERS, safe)
    await dryFloor(hostile)
    await inspect(hostile, 'hostile-note', { cut: true, dry: hud === 'downed' })
    await close(hostile, 'hostile-note')

    const red = await openLink(ctx, variant(NOTE, (p) => {
      p.meta.build = '1241+'
      p.rewind.world.rng += 1
      p.world.entities[0].pos.x += 0.2537100089286981
    }))
    await landed(red)
    await red.page.evaluate(HELPERS, safe)
    if (await red.page.evaluate(() => window.__stateReplay.ok)) report(`banner, ${hud}, diverged: is red`, ['it was green'])
    await dryFloor(red)
    // The smallest phone has no room for the last digits either: the console has them.
    await inspect(red, 'diverged', { cut: hud === 'downed' || ctxOpts.viewport.height < 340, dry: hud === 'downed' })
    if (hud === 'downed') report(`banner, ${hud}, diverged: a teammate's arrow goes round it`, await mateRound(red.page))
    else report(`banner, ${hud}, diverged: the objective arrow goes round it`, await arrowRound(red.page, ctxOpts.viewport))
    await close(red, 'diverged')
  }
  await ctx.close()
}
await browser.close()
if (failures.length) {
  console.error(`\n${failures.length} FAILED`)
  process.exit(1)
}
console.log('\nall ok')
