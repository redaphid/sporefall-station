// What the crew reads when Bram's phone sleeps, wakes, blinks and leaves. Three real
// pages: Odile hosts (P1), Bram (P2) has the bad phone, Cleo (P3) stands by. Films
// the words over Cleo from before they come to after they are gone.
//
// `node e2e/ws-crew-news.mjs`; env as in crew.mjs, and OLD_URL (an older build).

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { check, dial, OUT, playAll, pocket, room } from './crew.mjs'

const OLD = process.env.OLD_URL

/** Write down every line the screen gives this player from now on. */
const listen = (page) =>
  page.evaluate(() => {
    window.heard = []
    const read = () => {
      for (const role of ['banner', 'toast']) {
        const el = document.querySelector(`[data-role="${role}"]`)
        const text = el?.style.opacity === '1' ? el.textContent : ''
        if (/P\d|friends/.test(text) && window.heard.at(-1)?.text !== text) window.heard.push({ text, role, at: performance.now() })
      }
      requestAnimationFrame(read)
    }
    read()
  })
const heard = (page) => page.evaluate(() => window.heard.map((h) => h.text))
const chip = (page) => page.evaluate(() => document.querySelector('[data-role="link-chip"]')?.textContent ?? '')
/** Wait until `page` has read `text`. */
const reads = (page, text, ms = 15_000) => page.waitForFunction((t) => window.heard.some((h) => h.text === t), text, { timeout: ms }).then(() => true, () => false)
/** The words, and whether they are clear of the one who reads them. */
const clear = (page) =>
  page.evaluate(() => {
    const el = [...document.querySelectorAll('[data-role="banner"]')].find((e) => e.style.opacity === '1')
    if (!el) return null
    const b = el.getBoundingClientRect()
    return { bottom: Math.round(b.bottom), height: Math.round(b.height), head: Math.round(innerHeight / 2 - 43), left: b.left >= 0, right: b.right <= innerWidth }
  })
const shot = (page, name) => page.screenshot({ path: join(OUT, `crew-news-${name}.png`) })
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

await playAll({
  'asleep and awake': async (name) => {
    const r = await room({ third: 'Cleo' })
    const { host, third } = r
    await Promise.all([listen(host), listen(third), listen(r.page)])
    const wake = await pocket(r)
    check(await reads(third, "P2's phone went quiet"), `${name}: Cleo reads that Bram's phone went quiet`, await heard(third))
    await sleep(400)
    const at = await clear(third)
    check(at && at.bottom <= at.head && at.left && at.right, 'above the head, inside the screen', JSON.stringify(at))
    await shot(third, 'quiet')
    await shot(host, 'quiet-host')
    const said = await chip(host)
    check(said === 'P2 went quiet' || said === 'P2: weak line', "the host's chip names Bram", said)
    await sleep(8000)
    await wake()
    check(await reads(third, 'P2 is back'), 'and that Bram is back', await heard(third))
    await sleep(400)
    await shot(third, 'back')
    await sleep(6000)
    check(same(await heard(third), ["P2's phone went quiet", 'P2 is back']), 'each once', await heard(third))
    check(same(await heard(host), await heard(third)), 'the host reads the same', await heard(host))
    check((await heard(r.page)).length === 0, 'and Bram reads nothing about Bram', await heard(r.page))
  },
  'a blink': async (name) => {
    const r = await room({ third: 'Cleo' })
    await Promise.all([listen(r.host), listen(r.third)])
    for (let i = 0; i < 3; i++) {
      const wake = await pocket(r)
      await sleep(2000)
      await wake()
      await sleep(2000)
    }
    await sleep(5000)
    check((await heard(r.third)).length === 0 && (await heard(r.host)).length === 0, `${name}: nobody reads a word`, [...(await heard(r.third)), ...(await heard(r.host))])
  },
  'Main menu': async (name) => {
    const r = await room({ third: 'Cleo' })
    await Promise.all([listen(r.host), listen(r.third)])
    await r.page.keyboard.press('Escape')
    const menu = r.page.getByRole('button', { name: /Main menu/ }).first()
    await menu.tap()
    await r.page.locator('button:visible', { hasText: /sure|again|Leave|quit/i }).first().tap({ timeout: 2000 }).catch(() => {})
    check(await reads(r.third, 'P2 left the run'), `${name}: Cleo reads that Bram left`, await heard(r.third))
    await sleep(400)
    await shot(r.third, 'left')
    await r.bram.online(r.page)
    await dial(r.page, r.code)
    check(await reads(r.third, 'P2 is back', 30_000), 'and is back', await heard(r.third))
    check(same(await heard(r.host), ['P2 left the run', 'P2 is back']), 'never "went quiet"', await heard(r.host))
  },
  'the page closed': async (name) => {
    const r = await room({ third: 'Cleo' })
    await Promise.all([listen(r.host), listen(r.third)])
    await r.page.close({ runBeforeUnload: false })
    await sleep(9000)
    check(same(await heard(r.third), ['P2 left the run']), `${name}: left`, await heard(r.third))
  },
  'down when the news comes': async (name) => {
    const r = await room({ third: 'Cleo' })
    await listen(r.third)
    await r.host.evaluate(() => {
      const cleo = world.entities.find((e) => e.playerCtl?.playerId === 2)
      cleo.playerCtl.downed = { bleedTicks: 1500, reviveProgress: 0 }
      cleo.pos.x += 6
    })
    await sleep(1500)
    const wake = await pocket(r)
    check(await reads(r.third, "P2's phone went quiet"), `${name}: read all the same`, await heard(r.third))
    await sleep(400)
    await shot(r.third, 'down')
    check((await r.third.evaluate(() => window.heard[0]?.role)) === 'toast', 'under the buttons')
    await wake()
  },
  ...(OLD
    ? {
        'an older friend': async (name) => {
          const r = await room({ friendSite: OLD })
          await listen(r.host)
          await r.page.close({ runBeforeUnload: false })
          check(await reads(r.host, "P2's phone went quiet"), `${name}: no goodbye in that build, so quiet`, await heard(r.host))
        },
        'an older host': async (name) => {
          const r = await room({ hostSite: OLD })
          await listen(r.page)
          await r.page.keyboard.press('Escape')
          await r.page.getByRole('button', { name: /Main menu/ }).first().tap()
          await sleep(4000)
          const went = await r.host.evaluate(() => ({ phase: !!window.world, tick: window.world.tick }))
          await sleep(1000)
          check((await r.host.evaluate(() => window.world.tick)) > went.tick, `${name}: plays on past a goodbye it does not know`)
        },
      }
    : {}),
})
