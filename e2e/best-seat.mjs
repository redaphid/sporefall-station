// Three phones over the real relay: Odile hosts (P1), Bram (P2) and Cleo (P3) are
// in it. Somebody dies for good, and looks over the shoulder of a friend who has
// not. Host dead, guest dead, two dead, on seven sizes of screen; the dark between
// two bodies on a clock forty times slower; and one sofa with two controllers.
//
//   E2E_CHROMIUM=... [BASE_URL=https://.../betas/<name>] [ONLY=guest] node e2e/best-seat.mjs
//
// Every frame of the switch is written down (what the card, the bar and the dark
// are doing, and what this phone can see round the friend), and every 80 ms one is
// drawn: "reel-<case>-<ms>.png". Pictures land in E2E_OUT.

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { BASE, check, OUT, phone, playAll, room } from './crew.mjs'

/** As in hud-room.mjs. */
const SCREENS = [
  { name: '1280x720', width: 1280, height: 720 },
  { name: '852x393', width: 852, height: 393 },
  { name: '740x360', width: 740, height: 360 },
  { name: '844x390-notch', width: 844, height: 390, safe: { left: 47, right: 47, bottom: 21 } },
  { name: '667x375', width: 667, height: 375 },
  { name: '360x740-turned', width: 360, height: 740 },
  { name: '568x320', width: 568, height: 320 },
]

/** Odile in one corner of the floor, Cleo in another, Bram in a third, with company. */
const spread = (host) =>
  host.evaluate(async () => {
    const { level } = world
    const open = (x, y) => {
      for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) if (level.solid[(y + j) * level.w + x + i]) return false
      return true
    }
    const free = []
    for (let y = 3; y < level.h - 3; y += 2) for (let x = 3; x < level.w - 3; x += 2) if (open(x, y)) free.push({ x: x + 0.5, y: y + 0.5 })
    const far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
    // Three spots as far from each other as the floor allows.
    const spots = [{ ...world.entities.find((e) => e.playerCtl).pos }]
    for (let i = 0; i < 2; i++) spots.push(free.reduce((best, p) => (Math.min(...spots.map((s) => far(s, p))) > Math.min(...spots.map((s) => far(s, best))) ? p : best)))
    const order = [1, 0, 2]
    window.foes = []
    order.forEach((slot, i) => {
      const e = world.entities.find((p) => p.playerCtl?.playerId === slot)
      Object.assign(e.pos, spots[i])
      Object.assign(e.prevPos, spots[i])
      for (const [dx, dy] of [[2, -1], [-2, 1]]) {
        sporefall.verb(`spawn npc mutant ${spots[i].x + dx} ${spots[i].y + dy}`)
        const foe = world.entities.at(-1)
        delete foe.ai
        window.foes.push({ id: foe.id, by: slot })
      }
    })
    // Nobody falls in this film unless it says so.
    setInterval(() => {
      for (const e of world.entities) if (e.playerCtl && e.health) e.health.hp = e.health.max
    }, 100)
    return { foes: window.foes, at: spots.map(({ x, y }, i) => [order[i], Math.round(x), Math.round(y)]) }
  })
const dies = (host, slot) =>
  host.evaluate((slot) => {
    world.revivesLeft = 0
    const e = world.entities.find((p) => p.playerCtl?.playerId === slot)
    e.dead = true
  }, slot)

/** What the glass says, right now. */
const GLASS = () => {
  const up = (el) => !!el && el.getClientRects().length > 0
  const text = (sel) => {
    const el = document.querySelector(sel)
    return up(el) ? el.textContent : ''
  }
  const lids = document.querySelector('[data-role=seat-lids]')
  return {
    card: up(document.querySelector('#headline')),
    who: text('[data-role=seat-who]'),
    next: text('[data-role=seat-next]'),
    line: text('[data-role=seat-line]'),
    dark: up(lids) ? Number(lids.style.opacity) : 0,
    buttons: [...document.querySelectorAll('button')].filter(up).map((b) => b.textContent.trim()).filter((t) => /back|Seed|menu|playing|End it/i.test(t)),
    hud: up(document.querySelector('#hp')),
  }
}
const glass = (page) => page.evaluate(GLASS)
const until = async (page, what, fn, ms = 20000) => {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(60)) {
    const g = await glass(page)
    if (fn(g)) return g
  }
  throw new Error(`waited for ${what}: ${JSON.stringify(await glass(page))}`)
}
/** Note every frame from now on. `foes`: whose company this phone has on its map. */
const roll = (page, foes) =>
  page.evaluate(
    ([glass, foes]) => {
      const look = new Function(`return (${glass})()`)
      const t0 = performance.now()
      window.reel = []
      const s = () => (window.__sporefall ?? window.sporefall?.session?.())
      const frame = (t) => {
        if (!window.reel) return
        const bodies = new Set((window.world ?? s()?.peekView())?.entities.map((e) => e.id))
        window.reel.push({ t: Math.round(t - t0), ...look(), by: [...new Set(foes.filter((f) => bodies.has(f.id)).map((f) => f.by))] })
        requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
    },
    [GLASS.toString(), foes],
  )
const cut = (page) =>
  page.evaluate(() => {
    const { reel } = window
    window.reel = undefined
    return reel
  })
const shoot = async (page, name, ms) => {
  for (const t0 = Date.now(); Date.now() - t0 < ms; ) {
    const t = Date.now() - t0
    await page.screenshot({ path: join(OUT, `reel-${name}-${String(t).padStart(5, '0')}.png`) })
    await sleep(Math.max(0, 80 - (Date.now() - t0 - t)))
  }
}
/** In words, each state once: how long it lasted and what it was. */
const tell = (reel) => {
  const out = []
  for (const f of reel) {
    const what = `${f.card ? 'card ' : ''}${f.who}${f.next && ` [${f.next}]`}${f.dark ? (f.dark === 1 ? ' DARK' : ' dim') : ''} sees ${f.by.map((s) => `P${s + 1}'s`).join('+') || 'nobody'}`
    const last = out.at(-1)
    if (last?.what === what) last.to = f.t
    else out.push({ what, from: f.t, to: f.t })
  }
  return out.map((o) => `    ${String(o.from).padStart(6)}-${o.to} ms  ${o.what}`).join('\n')
}

/** On each size: is all of the bar on the glass, off the notch, and clear of the rest? */
const sizes = async (page, name, want) => {
  for (const { name: size, width, height, safe } of SCREENS) {
    await page.setViewportSize({ width, height })
    await page.evaluate((safe) => {
      // Not on the stage: that one hears of a new size late now and then, and writes its own.
      const { style } = document.querySelector('#ui')
      for (const k of ['left', 'right', 'bottom', 'top']) safe?.[k] ? style.setProperty(`--sf-safe-${k}`, `${safe[k]}px`) : style.removeProperty(`--sf-safe-${k}`)
    }, safe)
    await sleep(500)
    // With a line of news up, as when a squad breaks.
    await page.evaluate(() => {
      const toast = document.querySelector('[data-role=toast]')
      Object.assign(toast.style, { opacity: 1, display: 'block' })
      toast.textContent = '🏳️ The Mireclaws are running'
    })
    await page.screenshot({ path: join(OUT, `seat-${name}-${size}.png`) })
    const bad = await page.evaluate(
      ([want, safe]) => {
        const bar = document.querySelector('[data-role=seat-bar]')
        const up = (el) => el.getClientRects().length > 0
        const box = (el) => el.getBoundingClientRect()
        const parts = [...bar.querySelectorAll('button,[data-role=seat-life]')].filter(up)
        const out = []
        for (const w of want) if (!parts.some((p) => p.textContent.includes(w))) out.push(`no "${w}"`)
        const turned = innerHeight > innerWidth
        const pad = turned ? { left: safe?.bottom ?? 0, right: 0, bottom: safe?.right ?? 0 } : { left: safe?.left ?? 0, right: safe?.right ?? 0, bottom: safe?.bottom ?? 0 }
        for (const p of parts) {
          const r = box(p)
          if (r.left < pad.left || r.top < 0 || r.right > innerWidth - pad.right + 0.5 || r.bottom > innerHeight - pad.bottom + 0.5) out.push(`"${p.textContent}" is off the glass`)
          const [w, h] = turned ? [r.height, r.width] : [r.width, r.height]
          if (h < 28 || w < 40) out.push(`"${p.textContent}" is ${Math.round(w)}x${Math.round(h)}`)
        }
        const hits = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5
        for (const [i, p] of parts.entries()) for (const o of parts.slice(i + 1)) if (hits(box(p), box(o))) out.push(`"${p.textContent}" on "${o.textContent}"`)
        for (const el of document.querySelectorAll('[data-hud-box]')) if (up(el) && !bar.contains(el)) for (const p of parts) if (hits(box(p), box(el))) out.push(`"${p.textContent}" on ${el.dataset.role ?? el.id ?? el.className} "${el.textContent.slice(0, 20)}"`)
        const toast = document.querySelector('[data-role=toast]')
        for (const p of parts) if (hits(box(p), box(toast))) out.push(`"${p.textContent}" on the news`)
        const [m, t] = [{ x: innerWidth / 2, y: innerHeight / 2 }, box(toast)]
        if (!turned && t.top < m.y + 14) out.push('the news on the friend')
        const el = document.elementFromPoint((box(parts[0]).left + box(parts[0]).right) / 2, (box(parts.at(-1)).top + box(parts.at(-1)).bottom) / 2)
        const lastBox = box(parts.at(-1))
        const top = document.elementFromPoint((lastBox.left + lastBox.right) / 2, (lastBox.top + lastBox.bottom) / 2)
        if (!parts.at(-1).contains(top)) out.push(`"${parts.at(-1).textContent}" is under ${top?.dataset?.role ?? top?.id} (${el?.tagName})`)
        return out
      },
      [want, safe],
    )
    check(bad.length === 0, `${name}, ${size}: the bar is whole, on the glass and on nothing else`, bad.join('; '))
  }
  await page.setViewportSize({ width: 740, height: 360 })
  await sleep(300)
}

const start = async (film) => {
  const r = await room({ third: 'Cleo', film })
  const { foes, at } = await spread(r.host)
  console.log(`  P${at.map(([s, x, y]) => `${s + 1} at ${x},${y}`).join(', P')}`)
  await sleep(1500)
  return { ...r, foes, cleo: r.third }
}

await playAll({
  // Bram dies. Odile and Cleo play on, a long way off.
  guest: async () => {
    const { host, page: bram, cleo, foes } = await start('seat-guest')
    await roll(bram, foes)
    await dies(host, 1)
    await shoot(bram, 'guest', 6500)
    const reel = await cut(bram)
    console.log(tell(reel))
    const card = reel.filter((f) => f.card)
    const seat = reel.findIndex((f) => f.who)
    const first = reel.find((f) => f.card)
    check(!!first && seat > 0, 'the card first, then the seat')
    const wait = reel[seat].t - first.t
    check(wait > 2800 && wait < 4200, 'about three seconds with their own body', wait)
    check(card.slice(2, -14).every((f) => f.by.includes(1)), 'who stood over them stays on the map while they look', JSON.stringify(card.find((f) => !f.by.includes(1))))
    check(reel.slice(seat).every((f) => !f.card), 'the card does not come back')
    const lit = reel.slice(seat).filter((f) => f.dark < 0.5)
    const slot = Number(reel[seat].who.match(/P(\d)/)[1]) - 1
    check(lit.length > 0 && lit.every((f) => f.by.includes(slot)), 'the friend has company by the time it is light', JSON.stringify(lit.find((f) => !f.by.includes(slot))))
    check(reel.at(-1).dark === 0, 'and light it is')
    check(!reel.at(-1).hud, 'no bar of health that could be taken for the friend’s')
    check(reel.at(-1).buttons.join() === 'Main menu', 'Main menu, and nothing that is not theirs to press', reel.at(-1).buttons.join())

    const before = (await glass(bram)).next
    await roll(bram, foes)
    await bram.locator('[data-role=seat-next]').tap()
    await shoot(bram, 'guest-next', 1400)
    const turn = await cut(bram)
    console.log(tell(turn))
    const now = await until(bram, 'the other friend', (g) => g.dark === 0)
    check(now.who === `Watching ${before.slice(0, 2)}`, 'the button goes where it says', `${before} -> ${now.who}`)
    await sizes(bram, 'guest', ['Watching', '›', 'Main menu'])

    // The friend they watch goes down the hall. So do they.
    const slot2 = Number(now.who.match(/P(\d)/)[1]) - 1
    const cam = () => bram.evaluate(() => window.sporefall?.camera?.() ?? null)
    await cam()
    await host.evaluate((slot) => {
      const e = world.entities.find((p) => p.playerCtl?.playerId === slot)
      window.walk = setInterval(() => {
        e.pos.x += 0.12
      }, 33)
      setTimeout(() => clearInterval(window.walk), 1200)
    }, slot2)
    await shoot(bram, 'guest-walk', 1200)
    // Then that friend falls as well: a moment there, then the last one.
    await roll(bram, foes)
    await dies(host, slot2)
    await shoot(bram, 'guest-friend-falls', 4000)
    const fell = await cut(bram)
    console.log(tell(fell))
    check(fell.every((f) => !f.card), 'no card in between')
    const gone = fell.findIndex((f) => !f.next)
    const over = fell.findIndex((f) => f.who && f.who !== now.who)
    check(over > gone && fell[over].t - fell[Math.max(gone, 0)].t > 1500, 'a moment where they fell, then on to the last', `${fell[Math.max(gone, 0)].t} ${fell[over]?.t}`)
    check(fell.at(-1).next === '', 'with nobody else to go to, no button', fell.at(-1).next)
    // And the last.
    const last = Number(fell.at(-1).who.match(/P(\d)/)[1]) - 1
    await roll(bram, foes)
    await dies(host, last)
    await shoot(bram, 'guest-end', 1500)
    console.log(tell(await cut(bram)))
    const end = await until(bram, 'the end', (g) => g.card)
    check(!end.who && end.dark === 0, 'nobody left: the end screen, in the light', JSON.stringify(end))
    // The host starts over, and everybody has their own eyes again.
    await host.getByRole('button', { name: 'Run it back' }).tap()
    await until(bram, 'the new run', (g) => !g.card && !g.who && g.hud, 30000)
    check(true, 'a new run, and their own eyes')
    await cleo.screenshot({ path: join(OUT, 'seat-guest-new-run.png') })
  },

  // Odile dies, and owns the room.
  host: async () => {
    const { host, foes } = await start('seat-host')
    await roll(host, foes)
    await dies(host, 0)
    await shoot(host, 'host', 6000)
    const reel = await cut(host)
    console.log(tell(reel))
    check(!!reel.at(-1).who && !reel.at(-1).card && reel.at(-1).dark === 0, 'the host is in the seat too', JSON.stringify(reel.at(-1)))
    check(reel.at(-1).buttons.join() === 'Run it back,🎲 New Seed,Main menu', 'with what a host may do', reel.at(-1).buttons.join())
    await sizes(host, 'host', ['Watching', '›', 'Run it back', 'New Seed', 'Main menu'])
    for (const [press, size] of [['Run it back', SCREENS[2]], ['Main menu', SCREENS[6]]]) {
      await host.setViewportSize({ width: size.width, height: size.height })
      await sleep(300)
      await host.getByRole('button', { name: press }).tap()
      await sleep(200)
      const g = await glass(host)
      await host.screenshot({ path: join(OUT, `seat-host-asks-${press.replace(/ /g, '-')}.png`) })
      check(/P2 and P3 are still up/.test(g.line), `${press}: asked first, friends by name`, JSON.stringify(g))
      await host.getByRole('button', { name: 'Keep playing' }).tap()
      await sleep(200)
      check(!!(await glass(host)).who, 'and back in the seat')
    }
    await host.setViewportSize({ width: 740, height: 360 })
    // The menu opens from here, and closes.
    await host.locator('[data-role=pause-button]').tap()
    await sleep(400)
    await host.screenshot({ path: join(OUT, 'seat-host-menu.png') })
    check(!(await glass(host)).who, 'the bar steps aside for the menu')
    await host.getByRole('button', { name: 'Resume' }).tap()
    check(!!(await until(host, 'the seat again', (g) => g.who)), 'and is back after it')
  },

  // A question left open on the card is not pulled away.
  question: async () => {
    const { host } = await start()
    await dies(host, 0)
    await until(host, 'the card', (g) => g.card)
    await host.getByRole('button', { name: 'Run it back' }).tap()
    await sleep(5000)
    check((await glass(host)).card, 'five seconds later the question is still there')
    await host.screenshot({ path: join(OUT, 'seat-question.png') })
    await host.getByRole('button', { name: 'Keep playing' }).tap()
    check(!!(await until(host, 'the seat', (g) => g.who)).who, 'answered, and then the seat')
  },

  // From the last of the card to the friend in full light, a frame at a time.
  slow: async () => {
    const { host } = await start()
    const slowly = (by) =>
      host.evaluate((by) => {
        const now = (window.trueNow ??= performance.now.bind(performance))
        const raf = (window.trueRaf ??= requestAnimationFrame.bind(window))
        const [t0, s0] = [now(), performance.now()]
        const at = (t) => s0 + (t - t0) / by
        performance.now = () => at(now())
        window.requestAnimationFrame = (f) => raf((t) => f(at(t)))
      }, by)
    const film = async (name, real) => {
      const seen = []
      for (const t0 = Date.now(); Date.now() - t0 < real; ) {
        const { who, card, dark } = await glass(host)
        seen.push({ who, card, dark })
        await host.screenshot({ path: join(OUT, `slow-${name}-${String(seen.length).padStart(3, '0')}-${dark.toFixed(2)}.png`) })
      }
      return seen
    }
    // Between two pictures the light moves by a fifth or so, and the darkest moment may lie
    // between them: it got darker up to there, gets lighter from there, and is dark on both sides.
    const inTheDark = (part, i) => i > 0 && part[i - 1].dark > 0.7 && part[i].dark > 0.7 && !(part[i - 2]?.dark > part[i - 1].dark) && !(part[i + 1]?.dark > part[i].dark)
    await dies(host, 0)
    await until(host, 'the card', (g) => g.card)
    await sleep(2300)
    await slowly(40)
    const down = await film('sit', 45000)
    console.log(`    ${down.map((f) => `${f.card ? 'card' : f.who.slice(-2)} ${f.dark.toFixed(2)}`).join(', ')}`)
    const peak = down.findIndex((f) => f.dark === Math.max(...down.map((d) => d.dark)))
    const steps = (part, up) => part.every((f, i) => !i || (up ? f.dark >= part[i - 1].dark : f.dark <= part[i - 1].dark))
    check(peak > 2 && steps(down.slice(0, peak + 1), true) && steps(down.slice(peak), false), 'once dark, once light, no flicker')
    check(down.every((f) => (f.card ? !f.who : !!f.who)), 'at every moment the card or the bar, never both and never neither')
    const turned = down.findIndex((f) => !f.card)
    check(inTheDark(down, turned), 'and they change places in the dark', down.slice(Math.max(0, turned - 1), turned + 1).map((f) => f.dark))
    await slowly(1)
    await until(host, 'the light', (g) => g.dark === 0)
    await slowly(40)
    await host.locator('[data-role=seat-next]').tap()
    const over = await film('next', 30000)
    console.log(`    ${over.map((f) => `${f.who.slice(-2)} ${f.dark.toFixed(2)}`).join(', ')}`)
    check(over.every((f, i) => !i || f.who === over[i - 1].who || inTheDark(over, i)), 'the name changes in the dark too', over.map((f) => f.dark))
  },

  // One screen, two controllers. P1 is dead, and P2 is in the middle of something.
  sofa: async () => {
    const page = await (await phone('Odile')).ctx.newPage()
    await page.addInitScript(() => {
      const held = [new Set(), new Set()]
      window.hold = (i, b, down) => held[i][down ? 'add' : 'delete'](b)
      const pad = (index) => ({ id: `Couch pad ${index} (STANDARD GAMEPAD Vendor: 045e Product: 028e)`, index, connected: true, mapping: 'standard', timestamp: performance.now(), axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, b) => ({ pressed: held[index].has(b), touched: held[index].has(b), value: held[index].has(b) ? 1 : 0 })) })
      Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad(0), pad(1), null, null] })
    })
    const press = async (i, b) => {
      await page.evaluate(([i, b]) => window.hold(i, b, true), [i, b])
      await sleep(300)
      await page.evaluate(([i, b]) => window.hold(i, b, false), [i, b])
      await sleep(300)
    }
    const [A, START] = [0, 9]
    await page.goto(`${BASE}/?mode=solo&seed=3&draft=off&debug`)
    await page.waitForFunction(() => window.world?.tick > 30, null, { timeout: 60000 })
    await press(0, A)
    await press(1, A)
    await page.waitForFunction(() => world.entities.filter((e) => e.playerCtl).length === 2, null, { timeout: 20000 })
    await page.evaluate(() => {
      for (const e of world.entities) if (e.ai) e.dead = true
      setInterval(() => {
        for (const e of world.entities) if (e.playerCtl && e.health) e.health.hp = e.health.max
      }, 100)
      const [p1, p2] = world.entities.filter((e) => e.playerCtl)
      // They were never going to split up. They did.
      p1.pos = { x: p2.pos.x + 9, y: p2.pos.y }
      world.revivesLeft = 0
      window.p2 = p2.id
      p1.dead = true
    })
    const g = await until(page, 'the seat', (g) => g.who && g.dark === 0)
    await page.screenshot({ path: join(OUT, 'seat-sofa.png') })
    check(g.who === 'Watching P2' && !g.next, 'P1 looks at P2, whose screen this is as well', JSON.stringify(g))
    // After every press: the first opens a question and the second one shuts it.
    let after = g
    for (let i = 0; i < 6 && after.who === g.who && after.line === g.line; i++) await press(i % 2, A), (after = await glass(page))
    check(after.who === 'Watching P2' && after.line === g.line && (await page.evaluate(() => world.entities.some((e) => e.id === window.p2))), 'neither controller presses anything on the bar while P2 fights', JSON.stringify(after))
    await press(1, START)
    check(await page.evaluate(() => document.querySelector('[data-role=pause-title]')?.getClientRects().length > 0), 'P2’s Start opens the menu')
    await page.screenshot({ path: join(OUT, 'seat-sofa-menu.png') })
    await press(1, START)
    check(!!(await until(page, 'the seat', (g) => g.who)).who, 'and shuts it')
    await page.evaluate(() => (world.entities.find((e) => e.id === window.p2).dead = true))
    const end = await until(page, 'the end', (g) => g.card)
    check(!end.who && end.dark === 0, 'P2 falls as well: the end screen', JSON.stringify(end))
    // It takes a press once the thumbs have rested (src/ui/restedHands.ts), and a frame
    // that took long is no proof of that. So they press as anybody would: again.
    const running = (g) => !g.card && !g.who && g.hud
    for (let i = 0; i < 10 && !running(await glass(page)); i++) await sleep(900), await press(0, A)
    check(!!(await until(page, 'the new run', running)), 'and now A runs it back')
  },

  // Bram and Odile are both dead, and Cleo takes the stairs.
  two: async () => {
    const { host, page: bram, cleo, foes } = await start('seat-two')
    await dies(host, 1)
    await until(bram, 'the seat', (g) => g.who && g.dark === 0)
    await dies(host, 0)
    for (const [name, page] of [['Bram', bram], ['Odile', host]]) {
      await until(page, 'Cleo', (g) => g.who === 'Watching P3' && !g.next && g.dark === 0)
      check(true, `${name} watches the one who is left, with no button for anybody else`)
    }
    await roll(bram, foes)
    await roll(host, foes)
    await host.evaluate(() => {
      world.mission.complete = true
      world.mission.exitUnlocked = true
      const e = world.entities.find((p) => p.playerCtl?.playerId === 2)
      e.pos = { x: world.level.exit.x + 0.5, y: world.level.exit.y + 0.5 }
      e.prevPos = { ...e.pos }
    })
    await shoot(bram, 'two-stairs', 4000)
    const [g1, g2] = [await cut(bram), await cut(host)]
    console.log(tell(g1))
    const floors = await host.evaluate(() => world.floor)
    check(floors === 2, 'Cleo has taken the stairs', floors)
    for (const [who, reel] of [['Bram', g1], ['Odile', g2]]) {
      check(reel.every((f) => !f.card), `${who}: no card between two floors`)
      check(!reel.at(-1).who && reel.at(-1).dark === 0 && reel.at(-1).hud, `${who}: out of the lift with them, and their own eyes`, JSON.stringify(reel.at(-1)))
    }
    await host.screenshot({ path: join(OUT, 'seat-two-host-floor2.png') })
    await cleo.screenshot({ path: join(OUT, 'seat-two-cleo-floor2.png') })
  },
})
