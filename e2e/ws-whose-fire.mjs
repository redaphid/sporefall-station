// Friends can hurt each other here, and fire is no alibi. Two real pages: one lights
// the other with one burning round and lets go; the burn does the rest. Films the
// screen of the one who falls until "What got you" has said whose fire it was.
//
// `node e2e/ws-whose-fire.mjs`; env as in crew.mjs.

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { check, OUT, playAll, room } from './crew.mjs'

/** Stand them three tiles apart on open floor, `from` facing `at`, who has `hp` left. */
const stage = (host, from, at, hp) =>
  host.evaluate(
    ([from, at, hp]) => {
      const { w, solid } = world.level
      const [a, b] = [from, at].map((slot) => world.entities.find((e) => e.playerCtl?.playerId === slot))
      const clear = (x, y) => !solid[y * w + x] && !world.entities.some((e) => e !== a && e !== b && Math.hypot(e.pos.x - x - 0.5, e.pos.y - y - 0.5) < 1)
      const ox = Math.floor(a.pos.x)
      const oy = Math.floor(a.pos.y)
      const spots = []
      for (let y = oy - 9; y <= oy + 9; y++)
        for (let x = ox - 12; x <= ox + 12; x++) if ([0, 1, 2, 3, 4, 5].every((d) => clear(x + d, y) && clear(x + d, y + 1))) spots.push([x, y])
      spots.sort((p, q) => Math.hypot(p[0] - ox, p[1] - oy) - Math.hypot(q[0] - ox, q[1] - oy))
      const [x, y] = spots[0]
      Object.assign(a.pos, { x: x + 0.5, y: y + 0.5 })
      Object.assign(b.pos, { x: x + 4, y: y + 0.5 })
      a.facing = 0
      Object.assign(b.health, { hp, iframes: 0 }) // no landing grace: the round must count
      sporefall.verb(`addMod ${a.id} incendiary`)
    },
    [from, at, hp],
  )
/** The rows of the panel, as drawn. */
const inquest = (page) =>
  page.evaluate(() => {
    const el = document.querySelector('[data-role="what-got-you"]')
    if (!el || el.offsetParent === null) return []
    const edge = el.getBoundingClientRect()
    return [...el.querySelectorAll('[data-culprit]')].map((row) => {
      const [name] = row.children[1].children
      const face = row.children[0].firstElementChild
      const b = row.getBoundingClientRect()
      return { name: name.textContent, cut: name.scrollWidth > name.clientWidth, face: face?.tagName, inside: b.bottom <= edge.bottom + 1 && b.right <= innerWidth, last: /last blow/.test(row.textContent) }
    })
  })
const down = (page) => page.waitForFunction(() => document.querySelector('[data-role="what-got-you"]')?.offsetParent, null, { timeout: 20_000 }).then(() => true, () => false)

const cross = async (name, from, at) => {
  const r = await room()
  const pages = [r.host, r.page]
  await stage(r.host, from, at, 24)
  await sleep(700)
  const shooter = pages[from].keyboard
  await shooter.down('KeyD')
  await sleep(120)
  await shooter.up('KeyD')
  await shooter.down('Space')
  await sleep(90)
  await shooter.up('Space')
  await sleep(500)
  await pages[at].screenshot({ path: join(OUT, `whose-fire-${name}-alight.png`) })
  check(await down(pages[at]), `${name}: P${at + 1} falls to it`)
  await sleep(900)
  const rows = await inquest(pages[at])
  const fire = rows.find((row) => row.name === `P${from + 1}'s fire`)
  check(fire && fire.last, `reads "P${from + 1}'s fire", the last blow`, JSON.stringify(rows))
  check(rows.some((row) => row.name === `P${from + 1}`), 'and the round that lit it', JSON.stringify(rows))
  check(rows.every((row) => row.inside && !row.cut), 'all of it on the screen', JSON.stringify(rows))
  await pages[at].screenshot({ path: join(OUT, `whose-fire-${name}-read.png`) })
}

await playAll({
  'the friend lights the host': () => cross('guest-shoots', 1, 0),
  'the host lights the friend': () => cross('host-shoots', 0, 1),
  'a fire on the floor': async (name) => {
    const r = await room()
    await r.host.evaluate(() => {
      const p = world.entities.find((e) => e.playerCtl?.playerId === 1)
      Object.assign(p.health, { hp: 6, iframes: 0 })
      sporefall.verb(`spawn fire fire ${p.pos.x} ${p.pos.y}`)
      world.entities.at(-1).fire = { fuel: 200 }
    })
    check(await down(r.page), `${name}: P2 falls to it`)
    await sleep(600)
    const rows = await inquest(r.page)
    check(rows.length === 1 && /fire/i.test(rows[0].name) && !/P\d/.test(rows[0].name), 'and it is nobody`s', JSON.stringify(rows))
    await r.page.screenshot({ path: join(OUT, 'whose-fire-floor-read.png') })
  },
})
