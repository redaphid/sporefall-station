// Bram kneels at a lock on somebody else's station. The ring over the door knew. The
// button under Bram's thumb went on saying "Pick lock", as if nothing had been started.
//
//   • from the tap to the open door a friend's button says what the host's would, and
//     not "Pick lock" once more in the blink before the door is seen to open
//   • somebody else is at the same door and has it open first: no "Pick lock" either
//   • they walk off in the middle, come back, and may start again
//
// Real pages over the real relay. `node e2e/friend-picks-a-lock.mjs`; env as in crew.mjs.

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { check, OUT, playAll, room } from './crew.mjs'

/** Player `slot` in front of a plain lock of their own, everybody else elsewhere. */
const kneel = (host, slot) =>
  host.evaluate((slot) => {
    const { solid, w } = world.level
    const open = (x, y) => !solid[Math.floor(y) * w + Math.floor(x)]
    const me = world.entities.find((e) => e.playerCtl?.playerId === slot)
    me.health.iframes = 1e6
    for (const e of world.entities) {
      if (!e.door || e.door.done) continue
      const at = [[-1, 0], [1, 0], [0, -1], [0, 1]].map(([dx, dy]) => [e.pos.x + dx, e.pos.y + dy]).find(([x, y]) => open(x, y))
      // On its own, with room on the far side: between two doors the button says "Use".
      const alone = world.entities.every((o) => o === e || !o.interact || Math.hypot(o.pos.x - e.pos.x, o.pos.y - e.pos.y) > 3.2)
      if (!at || !alone || !open(2 * e.pos.x - at[0], 2 * e.pos.y - at[1])) continue
      Object.assign(e.door, { open: false, locked: true, lockLevel: 3, done: true })
      delete e.door.sealKind
      delete e.door.overgrown
      sporefall.verb(`teleport ${me.id} ${at[0]} ${at[1]}`)
      return e.id
    }
  }, slot)
/** The button changes its words, so it is found where it is: the first of four. */
const USE = '[data-hud-box="touch-actions"]'
const button = (page) => page.locator(USE).first()
const word = async (page) => (await button(page).innerText()).trim()
/** All its words from now on, looked at in every frame the page draws. */
const looks = (page, seconds) =>
  page.evaluate(([at, ms]) => new Promise((done) => {
    const words = []
    const until = performance.now() + ms
    const look = () => {
      const now = document.querySelector(at).innerText.trim()
      if (now !== words.at(-1)) words.push(now)
      if (performance.now() < until) requestAnimationFrame(look)
      else done(words.join(' > '))
    }
    look()
  }), [USE, seconds * 1000])
const shoot = async (page, name) => {
  await page.screenshot({ path: join(OUT, `lock-${name}.png`) })
}
const wait = (page, text) => page.waitForFunction(([at, t]) => document.querySelector(at)?.innerText.trim() === t, [USE, text], { timeout: 8000 }).then(() => true, () => false)

await playAll({
  'a lock, start to end': async () => {
    const r = await room()
    for (const [who, page, slot] of [['the host', r.host, 0], ['the friend', r.page, 1]]) {
      await kneel(r.host, slot)
      check(await wait(page, 'Pick lock'), `${who} stands at a lock: "Pick lock"`, await word(page))
      await button(page).tap()
      const said = looks(page, 6.5)
      await sleep(2200)
      await shoot(page, who.replace(' ', '-'))
      check(/^(Pick lock > )?Picking… > USE > (Close|Try door)$/.test(await said), `${who} reads "Picking…" until it is open`, await said)
    }
  },
  'two at one door': async () => {
    const r = await room()
    const id = await kneel(r.host, 1)
    await wait(r.page, 'Pick lock')
    // The host's own pick, a second and a half ahead, on the other side of the same door.
    await r.host.evaluate((id) => {
      const [host, friend] = [0, 1].map((n) => world.entities.find((e) => e.playerCtl?.playerId === n))
      const door = world.entities.find((e) => e.id === id)
      host.health.iframes = 1e6
      sporefall.verb(`teleport ${host.id} ${2 * door.pos.x - friend.pos.x} ${2 * door.pos.y - friend.pos.y}`)
    }, id)
    check(await wait(r.host, 'Pick lock'), 'both stand at one door', `${await word(r.host)}, ${await word(r.page)}`)
    await button(r.host).tap()
    await sleep(1500)
    check((await word(r.page)) === 'Pick lock', 'the host picks, and the friend may still begin', await word(r.page))
    await button(r.page).tap()
    await wait(r.page, 'Picking…')
    const said = looks(r.page, 5)
    await sleep(700)
    await shoot(r.page, 'two')
    check(/^Picking… > USE > (Close|Try door|Blocked)$/.test(await said), 'the host has it open first: no lock to pick again in between', await said)
  },
  'walks off in the middle': async () => {
    const r = await room()
    const id = await kneel(r.host, 1)
    await wait(r.page, 'Pick lock')
    await button(r.page).tap()
    await sleep(1200)
    const during = await word(r.page)
    // A thumb on the walk stick: away from the door for half a second, and back to it.
    const cdp = await r.page.context().newCDPSession(r.page)
    const away = await r.page.evaluate((id) => {
      const { self, entities } = window.__sporefall.peekView()
      const door = entities.find((e) => e.id === id)
      return [Math.sign(Math.round(self.pos.x - door.pos.x)), Math.sign(Math.round(self.pos.y - door.pos.y))]
    }, id)
    const STICK = [83, 291]
    const push = async (way, ms) => {
      const at = (k) => [{ x: STICK[0] + away[0] * k, y: STICK[1] + away[1] * k }]
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(40 * way) })
      await sleep(ms)
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    }
    await push(1, 250)
    await sleep(400)
    const after = await word(r.page)
    await push(-1, 500)
    check(during === 'Picking…', 'the friend is at it', during)
    check(after !== 'Picking…', 'and walks off: not at it any more', after)
    check(await wait(r.page, 'Pick lock'), 'back at the door it is there to be picked', await word(r.page))
  },
})
