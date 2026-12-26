// Bram gets off the bus and on again. A friend who closes the game mid-run and
// joins again by the code gets their own body back, with everything on it: by
// the menu, by a closed page, in a new tab over the old one. Two windows side by
// side stay two players, and a place given up is a new body, as for anyone.
//
// Real pages, the real relay, real Web Locks and storage. `node e2e/ws-come-back.mjs`
// boots `wrangler dev` over a built dist/. Env: as in crew.mjs, and OLD_URL, an
// older build's pages, played with this one both ways round.

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { check, crew, dial, expire, OUT, playAll, room, seen, settled } from './crew.mjs'

const OLD = process.env.OLD_URL?.replace(/\/$/, '')
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const leaveByMenu = async (page) => {
  await page.locator('[data-role="pause-button"]').tap()
  await page.getByRole('button', { name: 'Main menu' }).tap()
  await page.getByRole('button', { name: /Press again/ }).tap()
  await page.locator('[data-role="start-menu"]').waitFor({ timeout: 20000 })
}

const cases = {
  'left by the menu, back by the code': async (name) => {
    const r = await room({ film: 'menu' })
    await leaveByMenu(r.page)
    await sleep(3000)
    await r.host.screenshot({ path: join(OUT, 'come-back-away.png') })
    await r.bram.online(r.page)
    await dial(r.page, r.code)
    const now = await settled(r.page)
    await r.host.screenshot({ path: join(OUT, 'come-back-host.png') })
    await r.page.screenshot({ path: join(OUT, 'come-back-friend.png') })
    check(same(now, r.old), `${name}: the same body, scrip and gun`, JSON.stringify([r.old, now]))
    const all = await crew(r.host)
    check(all.length === 2 && all.every((c) => !c.stun), 'one Bram, awake', JSON.stringify(all))
    const { x } = await r.page.evaluate(() => window.__sporefall.peekView().self.pos)
    await r.page.keyboard.down('d')
    await sleep(700)
    await r.page.keyboard.up('d')
    await sleep(500)
    const walked = (await r.host.evaluate((id) => world.byId.get(id).pos.x, now.id)) - x
    check(Math.abs(walked) > 0.5, 'and Bram answers the stick', walked)
  },
  'the page closed, a new one opened': async (name) => {
    const r = await room()
    await r.page.close()
    await sleep(2000)
    const page = await r.bram.open()
    await dial(page, r.code)
    check(same(await settled(page), r.old), `${name}: the same body, scrip and gun`)
    check((await crew(r.host)).length === 2, 'one Bram')
  },
  'a new tab over the old one': async (name) => {
    const r = await room()
    const cdp = await r.bram.ctx.newCDPSession(r.page)
    await r.page.evaluate(() => window.putBehind(true))
    await cdp.send('Debugger.enable')
    await cdp.send('Debugger.pause')
    const page = await r.bram.open()
    await dial(page, r.code)
    check(same(await settled(page), r.old), `${name}: the same body, scrip and gun`)
    check((await crew(r.host)).length === 2, 'one Bram')
    await page.evaluate(() => window.putBehind(true))
    await cdp.send('Debugger.resume')
    await cdp.send('Debugger.disable')
    await r.page.evaluate(() => window.putBehind(false))
    await sleep(8000)
    const said = await r.page.locator('body').innerText()
    await r.page.screenshot({ path: join(OUT, 'come-back-old-tab.png') })
    check(/playing on another screen/.test(said) && /DISCONNECTED/.test(said), 'the old tab says where Bram is', said.replace(/\s+/g, ' ').slice(0, 200))
    check(same(await seen(page), r.old) && (await crew(r.host)).length === 2, 'and does not fight for the place')
  },
  'two windows side by side': async (name) => {
    const r = await room()
    const beside = await r.bram.open()
    await dial(beside, r.code)
    const two = await settled(beside)
    check(two.id !== r.old.id && two.scrip === 0, `${name}: two players`, JSON.stringify(two))
    check(same(await seen(r.page), r.old) && (await crew(r.host)).length === 3, 'the first one untouched')
  },
  'the place given up': async (name) => {
    const r = await room()
    await leaveByMenu(r.page)
    await expire(r.host)
    await sleep(500)
    await r.bram.online(r.page)
    await dial(r.page, r.code)
    const now = await settled(r.page)
    check(now.id !== r.old.id && now.scrip === 0, `${name}: in as anyone else`, JSON.stringify(now))
    check((await crew(r.host)).length === 2, 'one Bram')
  },
  ...(OLD
    ? {
        'an older host': async (name) => {
          const r = await room({ hostSite: OLD })
          const again = async () => {
            await leaveByMenu(r.page)
            await sleep(1000)
          }
          await again()
          await r.bram.online(r.page)
          await dial(r.page, r.code)
          check(same(await settled(r.page), r.old), `${name}: the same body, scrip and gun`)
          await again()
          await expire(r.host)
          await sleep(500)
          await r.bram.online(r.page)
          await dial(r.page, r.code)
          const now = await settled(r.page)
          check(now.id !== r.old.id && now.scrip === 0 && (await crew(r.host)).length === 2, 'place given up: in as anyone else', JSON.stringify(now))
        },
        'an older friend': async (name) => {
          const r = await room({ friendSite: OLD })
          await leaveByMenu(r.page)
          await sleep(1000)
          await r.bram.online(r.page)
          await dial(r.page, r.code)
          const now = await settled(r.page)
          check(now.id !== r.old.id, `${name}: plays on in a new body, as before`, JSON.stringify(now))
        },
      }
    : {}),
}

await playAll(cases)
