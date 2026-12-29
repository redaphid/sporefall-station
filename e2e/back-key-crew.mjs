// Odile hosts. Her thumb slides in from the edge of the glass as well, and there are two
// others in the station. The first Back is a menu; the second is Odile leaving, and Bram is
// not to stand in a corridor for a minute wondering whether she comes back.
//
//   pnpm build && E2E_CHROMIUM=... node e2e/back-key-crew.mjs

import { BASE, check, dial, phone, playAll } from './crew.mjs'

const CHAIRS = 'data:text/html,<title>chairs</title>How to glue a chair leg'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const back = async (page) => {
  await page.goBack({ waitUntil: 'commit', timeout: 3000 }).catch(() => {}) // a page that stays does not commit
  await sleep(300)
}
const title = (page) => page.evaluate(() => { const h = document.querySelector('[data-role=pause-title]'); return h?.checkVisibility() ? h.textContent : null })

/** Both of them play by hand: a page a film drives (`?e2e`) leaves Back alone. */
const byHand = async (name, press) => {
  const page = await (await phone(name)).ctx.newPage()
  await page.goto(CHAIRS)
  await page.goto(`${BASE}/?name=${name}`)
  await page.getByRole('button', { name: /Play online/ }).tap()
  if (press) await page.getByRole('button', { name: press }).tap()
  return page
}
const lobby = async () => {
  const host = await byHand('Odile', 'Host online game')
  await host.waitForFunction(() => document.querySelector('#room-code')?.textContent?.length === 4, null, { timeout: 60000 })
  const friend = await byHand('Bram')
  await dial(friend, await host.evaluate(() => document.querySelector('#room-code').textContent))
  await host.waitForFunction(() => document.querySelectorAll('#players > *').length === 2, null, { timeout: 60000 })
  return { host, friend }
}
const crew = async () => {
  const { host, friend } = await lobby()
  await host.getByRole('button', { name: 'Start game' }).tap()
  for (const page of [host, friend]) await page.locator('[data-role=pause-button]').waitFor({ timeout: 60000 })
  await host.evaluate(() => {
    for (const e of world.entities) if (e.ai) e.dead = true
    for (const e of world.entities) if (e.playerCtl) delete e.playerCtl.draft
  })
  await sleep(1500)
  return { host, friend }
}
/** What a screen says from now on, and when it first said it. */
const listen = (page) =>
  page.evaluate(() => {
    window.heard = []
    const t0 = performance.now()
    setInterval(() => {
      const h = document.querySelector('[data-role=pause-title]')
      const now = [h?.checkVisibility() ? h.textContent : '', /reconnecting/i.test(document.body.innerText) ? 'reconnecting' : '']
      for (const word of now) if (word && !window.heard.some(([w]) => w === word)) window.heard.push([word, Math.round(performance.now() - t0)])
    }, 50)
  })

await playAll({
  'the host': async () => {
    const { host, friend } = await crew()
    await listen(friend)
    const tick = await host.evaluate(() => world.tick)
    await back(host)
    check((await title(host)) === 'MENU', 'the first Back is the menu', await title(host))
    await sleep(700)
    check((await host.evaluate(() => world.tick)) > tick + 10, 'and the station goes on for the others')
    check((await friend.evaluate(() => window.heard.length)) === 0, 'who hear nothing of it', await friend.evaluate(() => window.heard))
    const from = await friend.evaluate(() => performance.now())
    await back(host)
    check(host.url() === CHAIRS, 'the second one is out', host.url().slice(0, 40))
    await friend.waitForFunction(() => window.heard.length, null, { timeout: 20000 }).catch(() => {})
    await sleep(1500)
    const heard = await friend.evaluate(() => window.heard)
    const took = await friend.evaluate((from) => Math.round(performance.now() - from), from)
    check(heard.length === 1 && heard[0][0] === 'HOST LEFT' && took < 6000, 'and they are told, at once and once', { heard, took })
  },
  'a host who only loses the page': async () => {
    const { host, friend } = await crew()
    await listen(friend)
    await host.reload()
    await sleep(4000)
    const heard = await friend.evaluate(() => window.heard)
    check(!heard.some(([w]) => w === 'HOST LEFT'), 'is waited for, as before', heard)
  },
  'in the lobby': async () => {
    const { host, friend } = await lobby()
    await back(host)
    check(await host.getByRole('button', { name: 'Stop hosting? Press again' }).isVisible(), 'the host is asked first')
    check((await host.evaluate(() => document.querySelectorAll('#players > *').length)) === 2, 'and the room is whole')
    await back(friend)
    await friend.getByRole('button', { name: 'Solo run' }).waitFor({ timeout: 30000 }).catch(() => {})
    check(await friend.getByRole('button', { name: 'Solo run' }).isVisible(), 'a friend is at the menu', friend.url().slice(0, 60))
    await back(friend)
    check(friend.url() === CHAIRS, 'and then out', friend.url().slice(0, 40))
    await back(host)
    check(host.url() === CHAIRS, 'the host means it', host.url().slice(0, 40))
  },
  'a friend': async () => {
    const { host, friend } = await crew()
    await back(friend)
    check((await title(friend)) === 'MENU', 'the first Back is the menu', await title(friend))
    await back(friend)
    check(friend.url() === CHAIRS, 'the second one is out', friend.url().slice(0, 40))
    await sleep(500)
    check(!(await title(host)), 'and the host plays on', await title(host))
  },
})
