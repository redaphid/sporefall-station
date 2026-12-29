// Bram is on his back and wants to know one thing. Odile, who hosts, has always had
// it in front of her when it was her turn: "in 23s". His card said "in time".
//
//   • his card counts the host's seconds, on both kinds of line: up, and for good
//   • help stops the clock, and when it leaves he has the new number at once
//   • a page opened again finds the number on the card
//   • the host's phone goes dark: the number stands, and goes on when it wakes
//   • a line that breaks and is mended never shows another number in between
//
// Real pages over the real relay. `node e2e/fallen-friend-counts.mjs`; env as in crew.mjs.

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { check, dial, OUT, playAll, pocket, room } from './crew.mjs'

/** Player `slot` goes down where they stand. */
const fall = (host, slot) =>
  host.evaluate((slot) => {
    const people = world.entities.filter((e) => e.playerCtl)
    const p = people.find((e) => e.playerCtl.playerId === slot)
    world.mode = 'normal'
    p.playerCtl.downed = { bleedTicks: 900, reviveProgress: 0 }
    p.health.hp = 0
  }, slot)
/** Everybody on a spot of their own along the longest open row of deck. */
const spread = (host) =>
  host.evaluate(() => {
    const { solid, w, h } = world.level
    const people = world.entities.filter((e) => e.playerCtl)
    let best = { len: 0 }
    for (let y = 1; y < h - 1; y++)
      for (let x = 1, from = 1; x < w; x++) {
        if (!solid[y * w + x]) continue
        if (x - from > best.len) best = { len: x - from, x: from, y }
        from = x + 1
      }
    const gap = Math.min(6, Math.floor((best.len - 1) / (people.length - 1)))
    people.forEach((e, i) => sporefall.verb(`teleport ${e.id} ${best.x + 0.5 + i * gap} ${best.y + 0.5}`))
    return gap
  })
const stand = (host, slot, by, dx) =>
  host.evaluate(([slot, by, dx]) => {
    const of = (n) => world.entities.find((e) => e.playerCtl?.playerId === n)
    sporefall.verb(`teleport ${of(slot).id} ${of(by).pos.x + dx} ${of(by).pos.y}`)
  }, [slot, by, dx])
const card = (page) =>
  page.evaluate(() => {
    const [title, line] = ['#headline', '#stats'].map((id) => document.querySelector(id))
    return title.checkVisibility() ? `${title.textContent}: ${line.textContent}` : ''
  })
const seconds = (text) => Number(text.match(/ in (-?\d+)s/)?.[1] ?? NaN)
/** The host's own count of it. */
const truth = (host, slot) => host.evaluate((slot) => Math.ceil((world.entities.find((e) => e.playerCtl?.playerId === slot)?.playerCtl.downed?.bleedTicks ?? NaN) / 30), slot)
const both = async (r, slot = 1, page = r.page) => {
  const [text, real] = await Promise.all([card(page), truth(r.host, slot)])
  return { text, says: seconds(text), real, near: Math.abs(seconds(text) - real) <= 1 }
}
const shoot = (page, name) => page.screenshot({ path: join(OUT, `fallen-${name}.png`) })
const show = (looks) => looks.map((l) => `${l.says}/${l.real}`).join(' ')

await playAll({
  'thirty seconds': async () => {
    const r = await room({ third: 'Ines' })
    check((await spread(r.host)) >= 3, 'they stand well apart')
    await sleep(700)
    await fall(r.host, 1)
    await sleep(900)
    const looks = []
    for (let i = 0; i < 8; i++) {
      looks.push(await both(r))
      if (i === 5) await shoot(r.page, 'up')
      await sleep(900)
    }
    check(looks.every((l) => l.near), "he reads the host's seconds, down as they go", show(looks))
    check(looks[0].says > looks.at(-1).says, 'and they do go', show(looks))
    check(/^YOU'RE DOWN: A teammate can get you up, or you'll get up in \d+s, minus mods and scrip$/.test(looks[0].text), "in the host's own words", looks[0].text)
    await fall(r.host, 2)
    await sleep(900)
    const [bram, ines] = [await both(r), await both(r, 2, r.third)]
    await shoot(r.page, 'for-good')
    check(/A teammate must reach you in \d+s, or you're out for this floor$/.test(bram.text) && bram.near, 'Ines falls: the same number is a deadline now', bram.text)
    check(ines.near && ines.says > bram.says + 5, 'and she has her own', show([bram, ines]))
  },
  'help comes, and goes': async () => {
    const r = await room()
    await spread(r.host)
    await sleep(700)
    await fall(r.host, 1)
    await sleep(3000)
    const before = await both(r)
    await stand(r.host, 0, 1, 1)
    await sleep(1800)
    const helped = await card(r.page)
    check(/A teammate is getting you up/.test(helped), 'while she is at it, no number', helped)
    await stand(r.host, 0, 1, 5)
    await sleep(350)
    const after = await both(r)
    check(after.near, 'she steps away: the number is there at once, and right', JSON.stringify(after))
    check(before.says - after.says <= 1, 'and the time she gave him he has kept', show([before, after]))
    await sleep(2000)
    const on = await both(r)
    check(on.near && on.says < after.says, 'from there it goes on', show([after, on]))
  },
  'the page is opened again': async () => {
    const r = await room()
    await spread(r.host)
    await sleep(700)
    await fall(r.host, 1)
    await sleep(2500)
    const left = await both(r)
    check(left.near, 'he is down, and knows for how long', JSON.stringify(left))
    await r.page.close()
    const page = await r.bram.open()
    await dial(page, r.code)
    await page.waitForFunction(() => window.__sporefall?.peekView().self?.playerCtl?.downed && document.querySelector('#headline')?.checkVisibility(), null, { timeout: 25000, polling: 20 })
    await page.waitForTimeout(150)
    const back = await both(r, 1, page)
    await shoot(page, 'back')
    check(back.near && back.says < left.says, 'a new page: the number is on the card he comes back to', JSON.stringify(back))
  },
  'the host looks at another app': async () => {
    const r = await room()
    await spread(r.host)
    await sleep(700)
    await fall(r.host, 1)
    await sleep(2500)
    const last = await both(r)
    const wake = await pocket({ page: r.host, bram: { ctx: r.host.context() } })
    await sleep(4000)
    const stood = await card(r.page)
    await shoot(r.page, 'dark')
    await sleep(4000)
    const still = await card(r.page)
    check(seconds(still) === seconds(stood) && last.says - seconds(stood) <= 3, 'her phone is dark, and his number stands', `${last.says}, ${stood}, ${still}`)
    await wake()
    // He had begun to call again, and until he is through the number stands.
    await sleep(600)
    await r.page.waitForFunction(() => window.__sporefall.phase === 'playing', null, { timeout: 15_000 })
    await sleep(1000)
    const on = await both(r)
    check(on.near, 'she is back, and so is the count', JSON.stringify(on))
  },
  'late in the evening': async () => {
    const r = await room()
    await spread(r.host)
    await r.host.evaluate(() => void (world.tick += 25 * 60 * 30))
    // Every number the card shows, for however short a time, and the worst of them.
    await r.page.evaluate(() => {
      window.lines = []
      const line = document.querySelector('#stats')
      new MutationObserver(() => line.checkVisibility() && window.lines.push(line.textContent)).observe(line, { childList: true, characterData: true, subtree: true })
    })
    const nap = (ms) => async () => {
      const wake = await pocket({ page: r.host, bram: { ctx: r.host.context() } })
      await sleep(ms)
      await wake()
    }
    // Where in his calling it catches him is luck, so it is several naps.
    const breaks = [
      ['his line breaks', () => r.page.evaluate(() => window.cutLines())],
      ...[7.5, 8, 8.6, 9.2, 10].map((s) => [`the host is gone for ${s} s`, nap(s * 1000)]),
    ]
    for (const [what, happens] of breaks) {
      await fall(r.host, 1)
      await sleep(700)
      await r.page.evaluate(() => void (window.lines.length = 0))
      await sleep(600)
      await happens()
      await sleep(100)
      for (let i = 0; i < 12; i++) {
        if (seconds(await card(r.page)) > 40) await shoot(r.page, 'late')
        await sleep(50)
      }
      await r.page.waitForFunction(() => window.__sporefall.phase === 'playing' && window.__sporefall.peekView().snapshot.tick > 0, null, { timeout: 15_000 })
      await sleep(1200)
      const read = (await r.page.evaluate(() => window.lines)).map(seconds)
      const on = await both(r)
      check(read.length > 2 && read.every((n, i) => !i || n <= read[i - 1] + 3) && on.near, `25 minutes in, ${what}: his card goes on counting down`, `${read.join(' ')}, the host's: ${on.real}`)
    }
  },
})
