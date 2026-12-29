// One friend steps into the exit and everybody is on the next floor, holding cards.
// One chooses at once. One reads all three, twice. The one who chose first stands in a
// corridor and wonders, and would like to ring somebody up to come and wonder with them.
//
// Three phones over the real relay: the cards say whose step it was, the words over a
// friend say they are choosing, and the menu has the code of the room.
//
//   E2E_CHROMIUM=... node e2e/ws-who-we-wait-for.mjs     (needs a built dist/, or BASE_URL)

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { check, dial, OUT, phone, playAll, room } from './crew.mjs'

const SIZES = [
  [568, 320],
  [667, 375],
  [740, 360],
  [932, 430],
  [390, 844],
  [1280, 800],
]
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

const all = (r) => [r.host, r.page, r.third]
const shoot = (pages, name) => Promise.all(pages.map((p, i) => p.screenshot({ path: join(OUT, `who-${name}-${i}.png`) })))
/** `slot` walks into the exit, and the whole crew is a floor further down. */
const takeExit = async (r, slot) => {
  await r.host.evaluate((slot) => {
    world.mission.exitUnlocked = true
    const e = world.entities.find((q) => q.playerCtl?.playerId === slot)
    e.pos.x = e.prevPos.x = world.level.exit.x + 0.5
    e.pos.y = e.prevPos.y = world.level.exit.y + 0.5
  }, slot)
  await Promise.all(all(r).map((p) => p.waitForFunction(() => document.querySelector('.draft-card')?.offsetWidth, null, { timeout: 20000 })))
  // Quiet, also from those who only come aboard later: the filming takes longer than the
  // station's patience. And every hand is good until it is over.
  await r.host.evaluate(() => {
    const hush = () => world.entities.forEach((e) => { if (e.ai) e.dead = true })
    hush()
    setInterval(hush, 100)
    for (const e of world.entities) if (e.playerCtl?.draft) e.playerCtl.draft.until += 6000
  })
  await sleep(1200)
}
const title = (p) => p.evaluate(() => document.querySelector('.draft-screen')?.innerText.split('\n')[0] ?? '')
const choose = async (p) => {
  await p.locator('.draft-card').nth(1).tap()
  await p.waitForFunction(() => !document.querySelector('.draft-card')?.offsetWidth)
  await sleep(900)
  // "FLOOR 2" has waited for the cards to go, and small words step aside for it.
  await p.waitForFunction(() => { const e = document.querySelector('[data-role="banner"]'); return !e?.offsetWidth || +getComputedStyle(e).opacity < 0.05 }, null, { timeout: 8000 })
  await sleep(200)
}
/** The words over a friend's head on this phone, or nothing. */
const words = (p) => p.evaluate(() => { const e = document.querySelector('[data-role="choosing-tag"]'); return e?.style.opacity === '1' ? e.textContent : '' })
const arrows = (p) => p.evaluate(() => [...document.querySelectorAll('div')].filter((e) => !e.children.length && /^P\d.* · \d+m$/.test(e.textContent) && e.offsetWidth).map((e) => e.textContent))
/** What the words print over: the HUD, a button, an arrow, the edge. */
const printsOver = (p) =>
  p.evaluate(() => {
    const el = document.querySelector('[data-role="choosing-tag"]')
    if (el.style.opacity !== '1') return ['nothing there']
    const bad = []
    const t = el.getBoundingClientRect()
    if (t.left < 0 || t.top < 0 || t.right > innerWidth || t.bottom > innerHeight) bad.push('off the glass')
    for (const o of document.querySelectorAll('[data-hud-box]')) {
      const b = o.getBoundingClientRect()
      if (b.width && t.left < b.right && t.right > b.left && t.top < b.bottom && t.bottom > b.top) bad.push(o.dataset.role || o.className || o.textContent.slice(0, 20))
    }
    const arrows = [...document.querySelectorAll('div')].filter((e) => e.childElementCount === 2 && /^[^·]+ · \d+m$/.test(e.lastElementChild.textContent) && !e.lastElementChild.children.length && e.offsetWidth)
    for (const o of arrows) {
      const b = o.getBoundingClientRect()
      if (t.left < b.right && t.right > b.left && t.top < b.bottom && t.bottom > b.top) bad.push(o.textContent)
    }
    return arrows.length ? bad : bad.concat('no arrow to be seen, so nothing was tried')
  })

await playAll({
  'who we are waiting for': async () => {
    const r = await room({ third: 'Cleo' })
    await takeExit(r, 1)
    const heads = await Promise.all(all(r).map(title))
    check(/^P2 FOUND THE EXIT/.test(heads[0]) && /^P2 FOUND THE EXIT/.test(heads[2]), "P2's step: P1 and P3 read so", heads.join(' | '))
    check(/^FLOOR CLEARED/.test(heads[1]), 'and P2 knows', heads[1])
    check((await Promise.all(all(r).map(words))).join('') === '', 'while everybody has cards up, no words over heads')
    await shoot(all(r), 'cards')
    for (const [width, height] of [[568, 320], [667, 375]]) {
      await r.third.setViewportSize({ width, height })
      await sleep(500)
      const under = await r.third.evaluate(() => {
        const t = [...document.querySelectorAll('.draft-screen *')].find((e) => !e.children.length && /FOUND THE EXIT/.test(e.textContent))
        const range = document.createRange()
        range.selectNodeContents(t)
        const a = range.getBoundingClientRect()
        return [...document.querySelectorAll('[data-role="pause-button"], [data-role="settings-gear"], button[aria-label]')]
          .filter((b) => b.offsetWidth)
          .filter((b) => { const q = b.getBoundingClientRect(); return a.left < q.right && a.right > q.left && a.top < q.bottom && a.bottom > q.top })
          .map((b) => b.getAttribute('aria-label') ?? b.textContent)
          .concat(a.left < 0 || a.right > innerWidth || a.top < 0 ? ['off the glass'] : [])
      })
      check(under.length === 0, `${width}x${height}: that line is clear of the corner buttons`, under)
      await r.third.screenshot({ path: join(OUT, `who-title-${width}.png`) })
    }
    await r.third.setViewportSize({ width: 740, height: 360 })

    await choose(r.host)
    check((await words(r.host)) === 'P2 and P3 are choosing cards', 'P1 has chosen and reads who has not', await words(r.host))
    await shoot(all(r), 'two')
    for (const [width, height] of SIZES) {
      await r.host.setViewportSize({ width, height })
      // The glass has just turned: the arrow takes most of a second to step aside.
      let over = []
      for (let look = 0; look < 6; look++) {
        await sleep(500)
        over = await printsOver(r.host)
        if (look > 0 && over.length === 0) break
      }
      check(over.length === 0, `${width}x${height}: the words stand clear`, over)
      await r.host.screenshot({ path: join(OUT, `who-glass-${width}x${height}.png`) })
    }
    await r.host.setViewportSize({ width: 740, height: 360 })
    await choose(r.page)
    const last = await Promise.all([r.host, r.page].map(words))
    check(last.every((w) => w === 'P3 is choosing a card'), 'P2 chooses: P1 and P2 both wait for P3', last.join(' | '))
    await shoot(all(r), 'one')

    // The menu has the screen to itself.
    await r.host.locator('[data-role="pause-button"]').tap()
    await sleep(400)
    check((await words(r.host)) === '', 'not over an open menu', await words(r.host))
    await r.host.getByRole('button', { name: 'Resume' }).tap()
    await sleep(400)

    // P1 goes on ahead. Out of sight, the arrow at the edge says it instead.
    await r.host.evaluate(() => {
      const at = (slot) => world.entities.find((e) => e.playerCtl?.playerId === slot)
      const [me, cleo] = [at(0), at(2)]
      me.pos.x = me.prevPos.x = cleo.pos.x + (cleo.pos.x < world.level.w / 2 ? 30 : -30)
    })
    await sleep(1200)
    check((await words(r.host)) === '' && (await arrows(r.host)).some((a) => /^P3 CHOOSING · \d+m$/.test(a)), 'from far off, the arrow says it', (await arrows(r.host)).join(' | '))
    await r.host.screenshot({ path: join(OUT, 'who-arrow.png') })
    await choose(r.third)
    const after = [await words(r.page), await words(r.third), ...(await arrows(r.host))].join(' | ')
    check(!/hoosing/i.test(after), 'P3 chooses: nobody is waiting for anybody', after)
  },

  'the room, in the menu': async () => {
    const r = await room()
    for (const [who, p] of [['host', r.host], ['friend', r.page]]) {
      await p.locator('[data-role="pause-button"]').tap()
      await sleep(400)
      for (const [width, height] of SIZES) {
        await p.setViewportSize({ width, height })
        await sleep(400)
        const seen = await p.evaluate(() => {
          const el = document.querySelector('[data-role="pause-room"]')
          const b = el.getBoundingClientRect()
          const meets = (o) => { const q = o.getBoundingClientRect(); return q.width && b.left < q.right && b.right > q.left && b.top < q.bottom && b.bottom > q.top }
          return {
            code: el.querySelector('b')?.textContent,
            cut: !b.width || b.left < 0 || b.top < 0 || b.right > innerWidth || b.bottom > innerHeight,
            over: [...document.querySelectorAll('.sf-pause__title, .sf-pause__btn, .sf-pause__card, .sf-pause__note')].filter(meets).map((e) => e.textContent.slice(0, 20)),
          }
        })
        check(seen.code === r.code && !seen.cut && !seen.over.length, `${who}, ${width}x${height}: the code, in the clear`, JSON.stringify({ ...seen, want: r.code }))
        await p.screenshot({ path: join(OUT, `who-menu-${who}-${width}x${height}.png`) })
      }
      await p.setViewportSize({ width: 740, height: 360 })
    }
    // What it is for: somebody rings up in the middle of it.
    const late = await (await phone('Cleo')).open()
    await dial(late, await r.page.evaluate(() => document.querySelector('[data-role="pause-room"] b').textContent))
    await late.waitForFunction(() => window.__sporefall?.phase === 'playing' && window.__sporefall.peekView().self, null, { timeout: 60000 })
    check(true, 'and a third comes aboard with it')
    await r.host.evaluate(() => window.__sporefall.close()) // home, by the menu
    await r.page.waitForFunction(() => /LEFT|LOST|DISCONNECTED/.test(document.querySelector('[data-role="pause-title"]')?.textContent ?? ''), null, { timeout: 60000 })
    await sleep(300)
    check(await r.page.evaluate(() => !document.querySelector('[data-role="pause-room"]').offsetWidth), 'the host has gone: no code for a room that has closed')
    await r.page.screenshot({ path: join(OUT, 'who-menu-gone.png') })
  },

  'the code was taken': async () => {
    const r = await room()
    const page = await (await phone('Vesna')).open()
    // Of all the four letters in the station.
    await page.evaluate(
      (first) => {
        const draw = crypto.getRandomValues.bind(crypto)
        let drawn = false
        crypto.getRandomValues = (bytes) => {
          if (drawn || bytes.length !== 4) return draw(bytes)
          drawn = true
          bytes.set(first)
          return bytes
        }
      },
      [...r.code].map((c) => ALPHABET.indexOf(c)),
    )
    await page.getByRole('button', { name: 'Host online game' }).tap()
    await page.waitForFunction(() => document.querySelector('#room-code')?.textContent?.length === 4, null, { timeout: 60000 })
    const code = await page.evaluate(() => document.querySelector('#room-code').textContent)
    check(code !== r.code, 'two hosts draw the same letters: the second gets a room of their own', code)
    await page.getByRole('button', { name: 'Start game' }).tap()
    await page.waitForFunction(() => window.__sporefall?.peekView().self, null, { timeout: 60000 })
    await page.evaluate(() => world.entities.forEach((e) => delete e.playerCtl?.draft))
    await sleep(600)
    await page.locator('[data-role="pause-button"]').tap()
    await sleep(400)
    const menu = await page.evaluate(() => document.querySelector('[data-role="pause-room"] b')?.textContent)
    check(menu === code, 'and that is the one in their menu', `${menu}, not ${code}`)
  },
})
