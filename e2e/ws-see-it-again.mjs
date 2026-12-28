// Odile looks at how it ended. Bram and Cleo look at Odile's room, and it had better go
// on answering them while she does.
//
// Three phones over the real relay. Only the host has the run whole, so only the host is
// offered its end; whoever is a guest reads nothing about it. While it plays the room is
// open: a friend leaves and is heard, and the next run has everybody in it who stayed.
//
//   E2E_CHROMIUM=... node e2e/ws-see-it-again.mjs     (needs a built dist/, or BASE_URL)

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { check, inPlay, OUT, playAll, room } from './crew.mjs'

const all = (r) => [r.host, r.page, r.third]
const shoot = (r, name) => Promise.all(all(r).map((p, i) => p.screenshot({ path: join(OUT, `again-ws-${name}-${i}.png`) })))
const button = (page) => page.locator('[data-role=see-again]')
const running = (page) => page.evaluate(() => !!document.querySelector('[data-role=reel]'))
const kept = (page) =>
  page.evaluate(() => {
    const card = document.querySelector('#headline').parentElement
    const said = [...card.querySelectorAll('*')].filter((e) => !e.children.length && e.offsetWidth && getComputedStyle(e).opacity !== '0').map((e) => e.textContent)
    const { runEpoch, gameOver, floor } = window.__sporefall.peekView()
    return JSON.stringify({ kept: Object.entries(localStorage).sort(), said, runEpoch, gameOver, floor })
  })
/** Something with teeth beside each of them, and nobody left to help. */
const fall = async (r) => {
  await r.host.evaluate(() => {
    world.revivesLeft = 0
    for (const e of world.entities.filter((q) => q.playerCtl)) {
      e.health.hp = 30 + 30 * e.playerCtl.playerId
      sporefall.verb(`spawn npc mutant ${e.pos.x + 3} ${e.pos.y}`)
    }
  })
  await r.host.waitForFunction(() => world.gameOver, null, { timeout: 90000 })
}

await playAll({
  'only the host has it whole': async () => {
    const r = await room({ third: 'Cleo' })
    await fall(r)
    await button(r.host).waitFor({ state: 'visible', timeout: 20000 })
    check(true, 'the host is offered it')
    const [b, chip] = await Promise.all(['[data-role=see-again]', '[data-role=link-chip]'].map((q) => r.host.locator(q).boundingBox()))
    check(chip && (b.y >= chip.y + chip.height || b.x >= chip.x + chip.width), 'and it is not under the friends\' line', { b, chip })
    await sleep(3000)
    await shoot(r, 'card')
    check(!(await button(r.page).isVisible()) && !(await button(r.third).isVisible()), 'and nobody else, who could not be shown it')
    const before = await kept(r.host)
    const guest = await kept(r.page)
    for (const round of [1, 2]) {
      await button(r.host).tap()
      await sleep(400)
      check(await running(r.host), `${round}: it plays`)
      const tick = await r.page.evaluate(() => window.__sporefall.peekView().tick)
      await r.host.locator('[data-role=reel-name]').waitFor({ state: 'visible', timeout: 60000 })
      await shoot(r, `who-${round}`)
      const gone = await r.page.evaluate(() => window.__sporefall.peekView().tick)
      check(gone > tick + 20, `${round}: the friends' station has gone on all the while`, `${tick} ${gone}`)
      check((await r.page.evaluate(() => window.__sporefall.phase)) === 'playing' && (await kept(r.page)) === guest, `${round}: and their screens say what they said`, `${guest}\n${await kept(r.page)}`)
      await r.host.waitForFunction(() => !document.querySelector('[data-role=reel]'), null, { timeout: 60000 })
      await sleep(400)
      check((await kept(r.host)) === before, `${round}: so does the host's`, `${before}\n${await kept(r.host)}`)
    }
    // Bram has seen enough. Odile is still looking.
    await button(r.host).tap()
    await sleep(500)
    await r.page.getByRole('button', { name: 'Main menu' }).tap()
    await r.page.getByRole('button', { name: /Press again/ }).tap()
    await sleep(1000)
    check(await running(r.host), 'a friend leaves in the middle of it')
    await r.page.locator('[data-role="start-menu"]').waitFor({ timeout: 20000 })
    await r.host.waitForFunction(() => !document.querySelector('[data-role=reel]'), null, { timeout: 60000 })
    await sleep(300)
    await r.host.getByRole('button', { name: 'Run it back' }).tap()
    await r.host.waitForFunction(() => !window.__sporefall.peekView().gameOver, null, { timeout: 20000 })
    await inPlay(r.third)
    await sleep(1500)
    const here = await r.host.evaluate(() => world.entities.filter((e) => e.playerCtl && !e.dead).map((e) => e.playerCtl.playerId))
    check(String(here) === '0,2', 'and the next run has the two who stayed', here)
    check(!(await button(r.host).isVisible()), 'with nothing in the corner')
    await shoot(r, 'next')
  },
})
