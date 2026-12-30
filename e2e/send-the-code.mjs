// "It's four letters, Bram." "One of them's a number." "One of them's a number, Bram."
//
// Odile hosts, and sends the code to a friend two towns away. He taps the link in his
// messages. Real pages over the real relay:
//
//   • "Send it" hands the phone's own sheet a link to this build and this room
//   • the link opens on one page that asks. Nothing has gone out to the relay by then, so a
//     messenger that opens it for a picture takes nobody's place
//   • one tap, and he stands in her lobby, with the sound on and a clean address
//   • her phone is behind her messages just then, and asleep: he is told to stay, and is in
//     when she is back
//   • the run has begun: she sends it from the menu there, and he is in as well. The link
//     tapped a second time: the same body
//   • her own link on her own phone: it is her room, and says so
//   • a link that lost a letter on the way: a word about it, and the menu
//   • on a television there is a picture of the link beside the code. What a phone reads off
//     the glass is that link and nothing else, and it leads into the room. A phone that
//     hosts shows no picture: nobody can hold a phone in front of the one in his hand
//
//   node e2e/send-the-code.mjs     (needs a built dist/; env: see crew.mjs)

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { BASE, check, crew, inPlay, OUT, phone, playAll, suspend } from './crew.mjs'
import { readSquare } from './read-square.mjs'

const aboard = (host) => host.evaluate(() => document.querySelectorAll('#players > *').length)
const said = (page) => page.evaluate(() => document.querySelector('#ui').innerText.replace(/\s+/g, ' ').slice(0, 900))
const shot = (page, name) => page.screenshot({ path: join(OUT, `send-the-code-${name}.png`) })

/** Odile with a room open, and what her phone's sheet was handed when she sent it. */
const sent = async () => {
  const odile = await phone('Odile')
  await odile.ctx.addInitScript(() => {
    window.sheet = []
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (what) => void window.sheet.push(what) })
  })
  const host = await odile.open()
  await host.getByRole('button', { name: 'Host online game' }).tap()
  const button = host.getByRole('button', { name: 'Send it' })
  await button.waitFor({ timeout: 60000 })
  const code = await host.evaluate(() => document.querySelector('#room-code').textContent)
  await button.tap()
  await host.getByRole('button', { name: 'Sent' }).waitFor({ timeout: 5000 })
  const [{ url }] = await host.evaluate(() => window.sheet)
  return { odile, host, code, url }
}
/** Bram's phone, and the way to tap the link on it. The page says how often it has gone out
 * to the relay. Nothing but the link opens it, but for what these films need. */
const bramsPhone = async (url) => {
  const bram = await phone('Bram')
  await bram.ctx.addInitScript(() => {
    window.knocks = 0
    const Line = window.WebSocket
    window.WebSocket = class extends Line {
      constructor(...a) {
        super(...a)
        window.knocks++
      }
    }
    window.sounds = []
    const Sound = window.AudioContext
    window.AudioContext = class extends Sound {
      constructor(...a) {
        super(...a)
        window.sounds.push(this)
      }
    }
  })
  const link = new URL(url)
  link.searchParams.set('e2e', '')
  if (!process.env.BASE_URL) link.searchParams.set('ws', `${BASE.replace(/^http/, 'ws')}/ws`)
  return async () => {
    const page = await bram.ctx.newPage()
    await page.goto(link.href)
    return page
  }
}
const joins = (page, code) => page.getByRole('button', { name: `Join ${code}` })

await playAll({
  'the link': async () => {
    const { host, code, url } = await sent()
    check(url === `${BASE}/?join=${code}`, 'the link names this build and the room, and nothing else', url)
    check(!(await host.locator('[data-role="square-code"]').isVisible()), 'and there is no picture of it on a phone')
    await shot(host, 'host')
    const page = await (await bramsPhone(url))()
    await joins(page, code).waitFor({ timeout: 60000 })
    await sleep(2500)
    await shot(page, 'asked')
    check((await aboard(host)) === 1 && (await page.evaluate(() => window.knocks)) === 0, 'opened, and nobody has knocked yet', `${await aboard(host)} aboard`)
    await joins(page, code).tap()
    await host.waitForFunction(() => document.querySelectorAll('#players > *').length === 2, null, { timeout: 30000 }).catch(() => {})
    check((await aboard(host)) === 2, 'one tap, and he is in her lobby', await said(page))
    await page.waitForFunction(() => /waiting for host to start/i.test(document.body.innerText), null, { timeout: 10000 }).catch(() => {})
    await shot(page, 'lobby')
    check(!new URL(page.url()).searchParams.has('join'), 'the address has forgotten the room', page.url())
    await host.getByRole('button', { name: 'Start game' }).tap()
    await inPlay(page)
    await sleep(1500)
    const sounds = await page.evaluate(() => window.sounds.map((s) => s.state))
    check(sounds.includes('running'), 'and he hears the station, though he has tapped once', sounds)
    await shot(page, 'run')
  },
  'she is in her messages': async () => {
    const { host, code, url } = await sent()
    const page = await (await bramsPhone(url))()
    await joins(page, code).waitFor({ timeout: 60000 })
    const wake = await suspend(host)
    await joins(page, code).tap()
    const words = []
    for (let i = 0; i < 30; i++) {
      const now = await said(page)
      if (words.at(-1) !== now) words.push(now)
      await sleep(1000)
    }
    console.log(words.map((w) => `       ${w}`).join('\n'))
    await shot(page, 'asleep')
    await wake()
    await host.waitForFunction(() => document.querySelectorAll('#players > *').length === 2, null, { timeout: 40000 }).catch(() => {})
    check((await aboard(host)) === 2, 'half a minute later she is back, and he is in without a tap', `${await aboard(host)} aboard; he reads: ${await said(page)}`)
  },
  'the run has begun': async () => {
    const { host, code, url } = await sent()
    await host.getByRole('button', { name: 'Start game' }).tap()
    await host.locator('[data-role="pause-button"]').tap({ timeout: 60000 })
    const button = host.locator('[data-role="pause-room"]').getByRole('button', { name: 'Send it' })
    await button.tap({ timeout: 10000 })
    await host.locator('[data-role="pause-room"]').getByRole('button', { name: 'Sent' }).waitFor({ timeout: 5000 })
    await shot(host, 'menu')
    const late = await host.evaluate(() => window.sheet.at(-1).url)
    check(late === url && (await host.evaluate(() => window.sheet.length)) === 2, 'the menu of the run hands over the same link', late)
    const tap = await bramsPhone(late)
    const page = await tap()
    await joins(page, code).tap({ timeout: 60000 })
    await inPlay(page)
    await sleep(1500)
    const was = await crew(host)
    check(was.length === 2, 'he comes into the run', JSON.stringify(was))
    // He has lost sight of it, and there is that message again. A tab behind another one
    // draws nothing, and so it says nothing (ws-come-back.mjs).
    await page.evaluate(() => window.putBehind(true))
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Debugger.enable')
    await cdp.send('Debugger.pause')
    const again = await tap()
    await joins(again, code).tap({ timeout: 60000 })
    await inPlay(again)
    await sleep(2500)
    check(JSON.stringify((await crew(host)).map((e) => e.id)) === JSON.stringify(was.map((e) => e.id)), 'the second tap finds his own body, and no third', JSON.stringify(await crew(host)))
  },
  'her own link': async () => {
    const { odile, code, url } = await sent()
    const page = await odile.ctx.newPage()
    await page.goto(url)
    await page.getByText(`${code} is your own room`).waitFor({ timeout: 60000 }).catch(() => {})
    await shot(page, 'own')
    const now = await said(page)
    check(now.includes(`${code} is your own room`) && !now.includes(`Join ${code}`), 'it says that it is hers', now)
  },
  'a letter short': async () => {
    const { url } = await sent()
    const page = await (await bramsPhone(url.slice(0, -1)))()
    await page.locator('[data-role="start-menu"]').waitFor({ timeout: 60000 }).catch(() => {})
    await sleep(500)
    await shot(page, 'short')
    const now = await said(page)
    check(now.includes('That link is broken') && now.includes('Solo run') && !new URL(page.url()).searchParams.has('join'), 'the menu, and a word about it', `${now} ${page.url()}`)
  },
  'the television': async () => {
    const { odile } = await sent()
    const glass = await odile.ctx.browser().newContext({ viewport: { width: 1920, height: 1080 } })
    const tv = await glass.newPage()
    await tv.goto(`${BASE}/?e2e${process.env.BASE_URL ? '' : `&ws=${BASE.replace(/^http/, 'ws')}/ws`}`)
    await tv.getByRole('button', { name: 'Play online' }).click({ timeout: 60000 })
    await tv.getByRole('button', { name: 'Host online game' }).click()
    const picture = tv.locator('[data-role="square-code"]')
    await picture.waitFor({ timeout: 60000 })
    const code = await tv.evaluate(() => document.querySelector('#room-code').textContent)
    const box = await picture.boundingBox()
    await shot(tv, 'television')
    const read = await readSquare(tv, box)
    check(read === `${BASE}/?join=${code}`, 'a phone reads the link to the room off the glass', read)
    check(box.width > 380 && Math.abs(box.width - box.height) < 1, 'a third of the height of the glass, and square', JSON.stringify(box))
    const page = await (await bramsPhone(read ?? `${BASE}/`))()
    await joins(page, code).tap({ timeout: 60000 })
    await tv.waitForFunction(() => document.querySelectorAll('#players > *').length === 2, null, { timeout: 30000 }).catch(() => {})
    check((await aboard(tv)) === 2, 'one tap, and he is in the lobby on the wall', await said(page))
    await shot(tv, 'television-two')
    await glass.close()
  },
})
