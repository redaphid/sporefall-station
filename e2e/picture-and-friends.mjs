// "Odile, you've gone quiet." "Somebody rang. I can't see a thing, keep walking."
// "Are you still the door?" "I am still the door."
//
// A phone takes a page's graphics chip away, or gives an empty one back (alone:
// picture-comes-back.mjs). Whoever plays with others cannot stop the clock: the room and
// the round have to outlive it on both sides of the line.
//
//   • the host's goes: their station runs on, the friend walks about in it all the while,
//     and then the host sees it as it is by now
//   • the friend's goes: the same body, the same room, nobody has left
//   • it never comes back: words that say what a new page means for whoever reads them, and
//     the button leads back in, past no menu: the friend's, and the host's
//
//   node e2e/picture-and-friends.mjs     (needs a built dist/; env: see crew.mjs)

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { check, crew, OUT, playAll, room, seen, settled } from './crew.mjs'

const chip = (page) =>
  page.evaluate(() => {
    const canvas = [...document.querySelectorAll('canvas')].find((c) => c.getContext('webgl2'))
    window.chip = canvas.getContext('webgl2').getExtension('WEBGL_lose_context')
  })
const take = (page) => page.evaluate(() => window.chip.loseContext())
const give = (page) => page.evaluate(() => window.chip.restoreContext())
const drawn = (page) => page.waitForFunction(() => !window.__pictureGone(), null, { timeout: 60000, polling: 20 })
const tick = (page) => page.evaluate(() => window.__sporefall.peekView().tick)
const at = (page) => page.evaluate(() => ({ ...window.__sporefall.peekView().self.pos }))
const far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)

/** What the glass shows, HUD aside: how much of it is lit, in a hundred. */
const lit = async (page, name) => {
  const style = await page.addStyleTag({ content: '#ui { opacity: 0 !important }' })
  await sleep(300)
  const png = (await page.screenshot({ path: join(OUT, `${name}.png`) })).toString('base64')
  await style.evaluate((e) => e.remove())
  return page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
    const g = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d')
    g.drawImage(bmp, 0, 0)
    const { data } = g.getImageData(0, 0, bmp.width, bmp.height)
    let n = 0
    for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] > 90) n++
    return Math.round((n / (data.length / 4)) * 100)
  }, png)
}
/** Walks to and fro on the keys for as long as it is told to. */
const stroll = (page) => {
  let on = true
  const walk = (async () => {
    for (let i = 0; on; i++) {
      const key = i % 2 ? 'KeyA' : 'KeyD'
      await page.keyboard.down(key)
      await sleep(350)
      await page.keyboard.up(key)
    }
  })()
  return async () => {
    on = false
    await walk
  }
}

await playAll({
  'the host loses the picture': async () => {
    const r = await room({ scale: 1 })
    await chip(r.host)
    const before = await lit(r.host, 'friends-host-before')
    const from = await tick(r.host)
    await take(r.host)
    const start = await at(r.page)
    const halt = stroll(r.page)
    let most = 0
    for (let i = 0; i < 8; i++) {
      await sleep(300)
      most = Math.max(most, far(start, await at(r.page)))
    }
    check(await r.host.evaluate(() => window.__pictureGone()), 'the host sees nothing')
    check((await tick(r.host)) - from > 40, 'the station runs on all the same', (await tick(r.host)) - from)
    check(most > 0.5, 'the friend walks about in it', most)
    check((await r.page.evaluate(() => window.__sporefall.phase)) === 'playing', 'and is still in the round')
    await give(r.host)
    await drawn(r.host)
    await halt()
    const after = await lit(r.host, 'friends-host-after')
    check(Math.abs(after - before) < 8 && after > 20, 'and then the host sees it', `${before} -> ${after}`)
    await sleep(800)
    const here = await at(r.page)
    const there = await r.host.evaluate((id) => ({ ...world.entities.find((e) => e.id === id).pos }), r.old.id)
    check(far(here, there) < 0.3, 'both have the friend in the same place', far(here, there))
    check((await crew(r.host)).length === 2, 'nobody has left')
  },
  'the friend loses the picture': async () => {
    const r = await room({ scale: 1 })
    await chip(r.page)
    const before = await lit(r.page, 'friends-friend-before')
    await take(r.page)
    await sleep(2000)
    check((await crew(r.host)).length === 2, 'the host has them still')
    await give(r.page)
    await drawn(r.page)
    const after = await lit(r.page, 'friends-friend-after')
    check(Math.abs(after - before) < 8 && after > 20, 'and then they see it', `${before} -> ${after}`)
    check(JSON.stringify(await seen(r.page)) === JSON.stringify(r.old), 'the same body, with all it had', JSON.stringify(await seen(r.page)))
  },
  'it never comes back': async () => {
    const r = await room({ scale: 1 })
    // The kit's address names a station, and a link that does is taken at its word.
    for (const page of [r.host, r.page])
      await page.evaluate(() => {
        const url = new URL(location.href)
        url.searchParams.delete('seed')
        history.replaceState(history.state, '', url)
      })
    const words = async (page, name) => {
      await chip(page)
      await take(page)
      const card = page.locator('[data-role="no-picture"]')
      await card.waitFor({ timeout: 20000 })
      await page.screenshot({ path: join(OUT, `${name}.png`) })
      return [card, await card.innerText()]
    }
    const [hostCard, host] = await words(r.host, 'friends-never-host')
    check(/Your friends wait for you/.test(host), 'the host reads that they wait', host)
    const [card, friend] = await words(r.page, 'friends-never-friend')
    check(/Your friends play on, and you can join them again/.test(friend), 'the friend reads that they can come back', friend)
    await Promise.all([r.page.waitForEvent('load'), card.getByRole('button').tap()])
    check(JSON.stringify(await settled(r.page)) === JSON.stringify(r.old), 'and does, into the same body, past no menu', JSON.stringify(await seen(r.page)))
    await r.page.screenshot({ path: join(OUT, 'friends-never-anew.png') })
    // And the host, who is the station as well.
    const crewWas = JSON.stringify(await crew(r.host))
    await Promise.all([r.host.waitForEvent('load'), hostCard.getByRole('button').tap()])
    await r.host.waitForSelector('[data-role="pause-button"]', { timeout: 60000 })
    await sleep(1500)
    check(JSON.stringify(await crew(r.host)) === crewWas, 'the host is back in the same station, with the same crew', [crewWas, JSON.stringify(await crew(r.host))])
    check(JSON.stringify(await settled(r.page)) === JSON.stringify(r.old), 'and the friend has waited for them', JSON.stringify(await seen(r.page)))
  },
})
