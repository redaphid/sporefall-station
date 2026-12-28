// Under the notch. A phone has a camera, round corners and a bar for the thumb that
// swipes home, and says how much room they take. On every page of the game, held each
// way round: whatever is to be read or pressed stays out of there.
//
//   E2E_CHROMIUM=... [BASE_URL=https://...] [ONLY=menu] node e2e/notch.mjs
//
// Prints what sticks out and by how much. Pictures, with the strips the phone keeps
// for itself in red, land in E2E_OUT.

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { BASE, check, OUT, phone, playAll, room } from './crew.mjs'

/** Runs in the page: the pieces of the top row that lie on each other. */
const PILED = () => {
  const box = (el) => {
    if (!el || el.getClientRects().length === 0 || +getComputedStyle(el).opacity < 0.1) return undefined
    const range = document.createRange()
    range.selectNodeContents(el)
    return el.matches('button,[data-role=link-chip]') || el.childElementCount === 2 ? el.getBoundingClientRect() : range.getBoundingClientRect()
  }
  const boss = document.querySelector('[data-role="boss-bar"]')
  const row = {
    gear: document.querySelector('[aria-label="Settings"]'),
    menu: document.querySelector('[data-role=pause-button]'),
    ping: document.querySelector('[data-role=link-chip]'),
    // On the smallest phone the empty corner of their box touches the goal's: print is what counts.
    lamps: document.querySelector('[data-role=alarm]')?.firstElementChild,
    'alarm words': document.querySelector('[data-alarm-cost]'),
    words: document.querySelector('#stats'),
    ...Object.fromEntries([...document.querySelectorAll('div')].filter((d) => d.childElementCount === 2 && /^P\d.*m$/.test(d.lastElementChild.textContent)).map((d) => [d.lastElementChild.textContent.slice(0, 2), d])),
    goal: document.querySelector('[data-mission-chip]'),
    'boss name': boss?.querySelector('#bossName'),
    'boss bar': boss?.querySelector('#bossHp')?.parentElement,
    weapon: document.querySelector('#info'),
  }
  const all = Object.entries(row).map(([name, el]) => [name, box(el)]).filter(([, r]) => r?.width > 0)
  const out = []
  for (const [i, [a, p]] of all.entries())
    for (const [b, q] of all.slice(i + 1)) {
      const over = Math.min(Math.min(p.right, q.right) - Math.max(p.left, q.left), Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top))
      if (over > 0.5) out.push(`${a} on ${b} by ${over.toFixed(1)}`)
    }
  return out
}

/** What the phone keeps, in the glass's own px. The last one is held upright, and the
 * game turns itself: the camera is then at its left and the bar at its right. */
const HELD = {
  'camera left': { width: 844, height: 390, left: 47, right: 47, bottom: 21, top: 0 },
  'short, camera right': { width: 780, height: 360, left: 0, right: 40, bottom: 16, top: 0 },
  upright: { width: 390, height: 844, top: 47, bottom: 34, left: 0, right: 0 },
  'the smallest, no notch': { width: 568, height: 320, top: 0, bottom: 0, left: 0, right: 0 },
  '667 wide, no notch': { width: 667, height: 375, top: 0, bottom: 0, left: 0, right: 0 },
}

/** Runs in the page: what is to be read or pressed, and by how much it sticks out. */
const OUTSIDE = (safe) => {
  const room = { l: safe.left, t: safe.top, r: innerWidth - safe.right, b: innerHeight - safe.bottom }
  const seen = (el) => {
    for (let at = el; at; at = at.parentElement) {
      const s = getComputedStyle(at)
      if (s.display === 'none' || s.visibility === 'hidden' || +s.opacity < 0.1) return false
    }
    return true
  }
  /** A list may run under the edge if it can be pulled out from there. */
  const scrolls = (el) => {
    for (let at = el.parentElement; at; at = at.parentElement) if (/auto|scroll/.test(getComputedStyle(at).overflowY) && at.scrollHeight > at.clientHeight + 1) return at
  }
  const out = []
  for (const el of document.querySelectorAll('body *')) {
    const press = el.matches('button,select,input,a,summary,.sf-settings')
    const words = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
    if ((!press && !words) || el.closest('script,style,option') || !seen(el)) continue
    let r = el.getBoundingClientRect()
    if (!press) {
      const range = document.createRange()
      range.selectNodeContents(el)
      r = range.getBoundingClientRect()
    }
    if (/^\d+$/.test(el.textContent.trim())) continue // a blow's number, out in the world
    if (r.width < 1 || r.height < 1 || r.right < 0 || r.left > innerWidth || r.bottom < 0 || r.top > innerHeight) continue
    const by = Math.max(room.l - r.left, room.t - r.top, r.right - room.r, r.bottom - room.b)
    // A line's box is a hair taller than its letters.
    if (by < (press ? 1 : 2) || scrolls(el)) continue
    out.push(`${(el.getAttribute('aria-label') || el.classList[0] || el.textContent || el.dataset.role || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 30)} by ${Math.round(by)}`)
  }
  return [...new Set(out)]
}

/** What the phone keeps, in red, for the picture. */
const paint = (page, insets) =>
  page.evaluate((s) => {
    document.querySelector('#strips')?.remove()
    const d = document.createElement('div')
    d.id = 'strips'
    d.style.cssText = `position:fixed;inset:0;z-index:9999;pointer-events:none;border:solid #ff204055;border-width:${s.top}px ${s.right}px ${s.bottom}px ${s.left}px`
    document.body.append(d)
  }, insets)
const unpaint = (page) => page.evaluate(() => document.querySelector('#strips').remove())

const hold = async (page, how, name, there) => {
  const { width, height, ...insets } = HELD[how]
  await page.setViewportSize({ width, height })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets })
  await sleep(700)
  const bad = [...(await page.evaluate(OUTSIDE, insets)), ...(await page.evaluate(PILED))]
  if (there && !(await page.locator(there).isVisible())) bad.push(`nothing to see: ${there}`)
  await paint(page, insets)
  await page.screenshot({ path: join(OUT, `notch-${name}-${how.replace(/\W+/g, '-')}.png`) })
  await unpaint(page)
  check(bad.length === 0, `${name}, ${how}`, bad.join('; '))
  await cdp.detach()
}
const all = async (page, name, there) => {
  for (const how of Object.keys(HELD)) await hold(page, how, name, there)
}

/** The arrows, for as long as it takes the others to walk once round. */
const around = async (page, how, name, least) => {
  const { width, height, ...insets } = HELD[how]
  await page.setViewportSize({ width, height })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets })
  await sleep(700)
  await page.evaluate(`window.piled = ${PILED}`)
  const worst = await page.evaluate(async (safe) => {
    const worst = {}
    const piled = new Set()
    const sides = new Set()
    for (const until = performance.now() + 7000; performance.now() < until; await new Promise(requestAnimationFrame)) {
      for (const each of window.piled()) piled.add(each.replace(/ by.*/, ''))
      for (const tag of document.querySelectorAll('body div')) {
        const goal = tag.dataset.missionMarker === 'edge'
        if (!goal && !(tag.childElementCount === 2 && /^P\d.*m$/.test(tag.lastElementChild.textContent))) continue
        const r = tag.getBoundingClientRect()
        if (!r.width || +tag.style.opacity === 0) continue
        const by = Math.max(safe.left - r.left, safe.top - r.top, r.right - innerWidth + safe.right, r.bottom - innerHeight + safe.bottom)
        const who = goal ? 'goal' : tag.lastElementChild.textContent.slice(0, 2)
        worst[who] = Math.max(worst[who] ?? -999, Math.round(by))
        if (!goal) sides.add(`${Math.sign(Math.round((r.left + r.right - innerWidth) / 200))},${Math.sign(Math.round((r.top + r.bottom - innerHeight) / 200))}`)
      }
    }
    return { worst, sides: sides.size, piled: [...piled] }
  }, insets)
  check(Object.keys(worst.worst).length >= 2 && Object.values(worst.worst).every((by) => by <= 0) && worst.sides >= least && worst.piled.length === 0, `${name}: arrows all the way round, ${how}`, JSON.stringify(worst))
  await paint(page, insets)
  await page.screenshot({ path: join(OUT, `notch-around-${name}-${how.replace(/\W+/g, '-')}.png`) })
  await unpaint(page)
  await cdp.detach()
}

const solo = async (query = '') => {
  const page = await (await phone('Odile')).ctx.newPage()
  await page.goto(`${BASE}/?mode=solo&seed=3&debug${query}`)
  await page.waitForFunction(() => window.world?.tick > 30, null, { timeout: 60000 })
  return page
}

await playAll({
  menu: async () => {
    const page = await (await phone('Odile')).ctx.newPage()
    await page.goto(`${BASE}/`)
    await page.locator('[data-role="start-menu"]').waitFor()
    await sleep(1500)
    await all(page, 'menu')
    await page.getByRole('button', { name: 'Settings' }).first().tap()
    await all(page, 'menu-settings')
    await page.goto(`${BASE}/`)
    await page.getByRole('button', { name: /Play online/ }).tap()
    await sleep(800)
    await all(page, 'online')
  },
  cards: async () => {
    const page = await solo()
    await all(page, 'cards')
  },
  play: async () => {
    const page = await solo('&draft=off')
    await page.evaluate(() => {
      for (const e of world.entities) if (e.ai) e.dead = true
      world.alarm = 2
    })
    await page.setViewportSize({ width: 568, height: 320 })
    await sleep(500)
    // A lamp comes on at more than twice its size: measured once it has settled.
    await page.waitForFunction(() => document.querySelector('[data-lamp][data-lit]') && !document.querySelector('[data-lamp]').parentElement.getAnimations({ subtree: true }).length)
    const news = await page.evaluate(PILED)
    check(news.length === 0 && (await page.locator('[data-alarm-cost]').isVisible()), 'the alarm says what it costs, on the smallest phone', news.join('; '))
    await all(page, 'play')
    await page.getByRole('button', { name: 'Settings' }).first().tap()
    await all(page, 'settings')
    await page.getByRole('button', { name: 'Settings' }).first().tap()
    await page.locator('[data-role=pause-button]').tap()
    await all(page, 'paused')
    await page.getByRole('button', { name: 'Resume' }).tap()
    await page.evaluate(() => {
      world.revivesLeft = 0
      world.entities.find((e) => e.playerCtl).dead = true
    })
    await sleep(1500)
    await all(page, 'over')
  },
  crew: async () => {
    const { host, page } = await room({ third: 'Cleo' })
    // The ping at its longest, as on a bad evening.
    await page.evaluate(() => {
      const words = document.querySelector('[data-role=link-chip]').lastElementChild
      Object.defineProperty(words, 'textContent', { set: () => (words.innerText = 'Relay 1240 ms'), get: () => words.innerText })
    })
    await all(page, 'friend')
    await host.evaluate(() => {
      const p = world.entities.find((e) => e.playerCtl?.playerId === 1).pos
      sporefall.verb(`spawn npc boss ${p.x + 5} ${p.y}`)
      window.boss = world.entities.at(-1)
      // He is here for his name and his bar, not for the fight.
      const stay = [window.boss, ...world.entities.filter((e) => e.playerCtl)].map((e) => [e, { ...e.pos }])
      window.held = setInterval(() => {
        for (const [e, at] of stay) Object.assign(e.pos, at), (e.health.hp = e.health.max)
      }, 30)
    })
    await sleep(1500)
    await page.waitForFunction(() => document.querySelector('[data-role="boss-bar"]')?.getClientRects().length > 0, null, { timeout: 20000 })
    await all(page, 'boss', '[data-role="boss-bar"]')
    await host.evaluate(() => {
      clearInterval(window.held)
      for (const e of world.entities) if (e.ai) e.dead = true // his brood with him
    })
    await sleep(500)
    await host.evaluate(() => {
      world.entities.find((e) => e.playerCtl?.playerId === 1).playerCtl.downed = { bleedTicks: 900, reviveProgress: 0 }
      const e = world.entities.find((e) => e.playerCtl?.playerId === 1)
      e.pos = { x: e.pos.x + 4, y: e.pos.y }
    })
    await sleep(800)
    await all(page, 'down')
    // The others at every bearing, far out: their arrows go right round the glass.
    await host.evaluate(() => {
      const me = world.entities.find((e) => e.playerCtl?.playerId === 1)
      let turn = 0
      setInterval(() => {
        if (me.playerCtl.downed) me.playerCtl.downed.bleedTicks = 900
        for (const e of world.entities) if (e.playerCtl) e.health.hp = e.health.max
        turn += 0.12
        for (const [i, e] of world.entities.filter((e) => e.playerCtl && e !== me).entries())
          e.pos = { x: me.pos.x + 30 * Math.cos(turn + i * 2.2), y: me.pos.y + 30 * Math.sin(turn + i * 2.2) }
      }, 60)
    })
    // Down, most of the page is words: the arrows take what room there is.
    for (const how of ['camera left', 'short, camera right', 'upright']) await around(page, how, 'down', 2)
    await host.evaluate(() => {
      world.entities.find((e) => e.playerCtl?.playerId === 1).playerCtl.downed = undefined
    })
    await sleep(800)
    for (const how of ['camera left', 'short, camera right', 'upright']) await around(page, how, 'up', 7)
  },
  lobby: async () => {
    const host = await (await phone('Odile')).open()
    await host.getByRole('button', { name: 'Host online game' }).tap()
    await host.waitForFunction(() => document.querySelector('#room-code')?.textContent?.length === 4, null, { timeout: 60000 })
    await all(host, 'lobby')
  },
})
