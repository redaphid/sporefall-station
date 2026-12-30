// Back, pressed by a thumb that means it, on every page before a run with friends.
//
//   • the invitation, touched beside the button, and then "Join": Back in the lobby is the
//     menu, and not the invitation again
//   • "Back to menu" on an invitation, in a tab that was in another room: the menu
//   • the name field: Back takes the field away. The host's room and the friend in it stay
//
//   node e2e/back-in-the-lobby.mjs     (needs a built dist/; env: see crew.mjs)

import { setTimeout as sleep } from 'node:timers/promises'
import { BASE, check, phone, playAll } from './crew.mjs'

const role = (name) => `[data-role="${name}"]`
const up = (page) => page.evaluate(() => ['your-name', 'invited', 'lobby', 'start-menu'].find((r) => document.querySelector(`[data-role="${r}"]`)) ?? 'nothing')
const aboard = (page) => page.evaluate(() => [...document.querySelectorAll('#players > *')].map((r) => r.textContent))
/** The phone's Back. It may load a page, or none. */
const back = async (page) => {
  await page.evaluate(() => history.back())
  await sleep(2500)
}
const hosts = async (name) => {
  const { ctx } = await phone(name)
  const host = await ctx.newPage()
  await host.goto(`${BASE}/`) // by hand: under `?e2e` the game leaves Back to the browser
  await host.getByRole('button', { name: /Play online/ }).tap()
  await host.getByRole('button', { name: 'Host online game' }).tap()
  await host.getByRole('button', { name: 'Start game' }).waitFor({ timeout: 60000 })
  return { host, code: await host.evaluate(() => document.querySelector('#room-code').textContent) }
}
const link = (code) => `${BASE}/?join=${code}`
const asked = async (page, code) => {
  await page.goto(link(code))
  await page.locator(role('invited')).waitFor({ timeout: 60000 })
}
const joined = async (page, code) => {
  await page.getByRole('button', { name: `Join ${code}` }).tap()
  await page.locator(role('say-name')).waitFor({ timeout: 60000 })
}

await playAll({
  'asked in, and out again': async () => {
    const { host, code } = await hosts('Odile')
    const bram = await phone('Bram')
    const page = await bram.ctx.newPage()
    await asked(page, code)
    await page.touchscreen.tap(20, 20) // beside the button
    await sleep(300)
    await joined(page, code)
    check((await aboard(host)).length === 2, 'he is in', await aboard(host))
    await sleep(300)
    await back(page)
    await page.locator(role('start-menu')).waitFor({ timeout: 30000 }).catch(() => {})
    check((await up(page)) === 'start-menu', 'Back is the menu', await up(page))
    check(!page.url().includes('join='), 'and the address asks nothing', page.url())
  },
  'no is no, wherever the tab was': async () => {
    const [a, b] = [await hosts('Odile'), await hosts('Tuck')]
    const bram = await phone('Bram')
    const page = await bram.ctx.newPage()
    await asked(page, a.code)
    await joined(page, a.code)
    await asked(page, b.code)
    await page.getByRole('button', { name: 'Back to menu' }).tap()
    await sleep(2500)
    check((await up(page)) === 'start-menu', 'the menu', await up(page))
    check((await aboard(a.host)).length === 1 && (await aboard(b.host)).length === 1, 'and he is in neither room', [await aboard(a.host), await aboard(b.host)])
  },
  'three letters in': async () => {
    const { host, code } = await hosts('Odile')
    const bram = await phone('Bram')
    const page = await bram.ctx.newPage()
    await asked(page, code)
    await joined(page, code)
    for (const [who, p] of [['the friend', page], ['the host', host], ['the host, once more', host]]) {
      await p.locator(role('say-name')).tap()
      await p.locator(`${role('your-name')} input`).fill('Odi')
      await sleep(300)
      await back(p)
      check((await up(p)) === 'lobby', `${who}: Back takes the field away, and the lobby is there`, await up(p))
    }
    check((await host.evaluate(() => document.querySelector('#actions').textContent)).includes('Back to menu'), 'nobody has asked the host whether to stop')
    check((await aboard(host)).length === 2 && (await aboard(page)).length === 2, 'both are still in the room', [await aboard(host), await aboard(page)])
    await page.locator(role('say-name')).tap()
    await page.locator(`${role('your-name')} input`).fill('Bram')
    await page.keyboard.press('Enter')
    await host.waitForFunction(() => /Bram/.test(document.querySelector('#players').textContent), null, { timeout: 10000 }).catch(() => {})
    check((await aboard(host))[1] === 'P2 · Bram', 'and a name that is said is heard', await aboard(host))
    check((await page.evaluate(() => document.activeElement?.dataset.role)) === 'say-name', 'the keyboard is on their own row afterwards')
  },
})
