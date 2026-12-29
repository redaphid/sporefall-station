// The station has been up for hours, and everything on it that was ever fired, dropped or
// budded has had a number. Then the numbers run out. Does Bram's phone still know Bram? And
// does it know who has the card?
//
// `node e2e/long-evening.mjs`; env as in crew.mjs.

import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { check, OUT, playAll, room } from './crew.mjs'

const shot = (page, name) => page.screenshot({ path: join(OUT, `long-evening-${name}.png`) })

/** Hours go by: `made` things have been numbered since the evening began. */
const hours = (page, made) => page.evaluate((made) => void (world.nextId = made), made)
/** Two sporelings drop out of a vent, or two crates off a trolley, a little way from Bram. */
const drops = (page, what, n) =>
  page.evaluate(
    ([what, n]) => {
      const bram = world.entities.find((e) => e.playerCtl?.playerId === 1)
      for (let i = 0; i < n; i++) sporefall.verb(`spawn ${what} ${(bram.pos.x + 2 + (i % 2)).toFixed(1)} ${(bram.pos.y + 0.6 * Math.floor(i / 2)).toFixed(1)}`)
    },
    [what, n],
  )
/** On Bram's page from now on: how far he ever jumps from one frame to the next, what he is,
 * and what it was that each hit he hears of has hit. */
const watch = (page) =>
  page.evaluate(() => {
    const seen = (window.__seen = { been: new Set(), jump: 0, hits: {} })
    let was
    const s = window.__sporefall
    const look = s.renderView.bind(s)
    // The news is there for the one who draws it, and then it is old.
    s.renderView = () => {
      const view = look()
      const { self, entities, events } = view
      const me = self ?? entities.find((e) => e.playerCtl?.playerId === 1)
      seen.been.add(me ? me.archetype : 'nobody')
      if (me && was) seen.jump = Math.max(seen.jump, Math.hypot(me.pos.x - was.x, me.pos.y - was.y))
      was = me && { ...me.pos }
      for (const ev of events)
        if (ev.type === 'hit') {
          const hit = entities.find((e) => e.id === ev.targetId)?.archetype ?? 'something that is not there'
          seen.hits[hit] = (seen.hits[hit] ?? 0) + 1
        }
      return view
    }
  })
const told = (page) => page.evaluate(() => ({ ...window.__seen, been: [...window.__seen.been] }))

/** Everything within ten tiles of Bram, one for one: whatever one page has and the other
 * does not have there. Bullets are not asked, they are somewhere else by then; and what was
 * made this very moment is looked for once more. */
const odd = async (r) => {
  const near = (page) =>
    page.evaluate(() => {
      const { entities } = window.__sporefall.peekView()
      const bram = entities.find((e) => e.playerCtl?.playerId === 1)
      if (!bram) return []
      return entities
        .filter((e) => !e.dead && !e.projectile && e.kind !== 'projectile' && Math.hypot(e.pos.x - bram.pos.x, e.pos.y - bram.pos.y) < 10)
        .map((e) => ({ what: e.archetype, x: e.pos.x, y: e.pos.y }))
    })
  let left
  for (let tries = 0; tries < 4; tries++) {
    const [hall, phone] = await Promise.all([near(r.host), near(r.page)])
    left = []
    for (const e of hall) {
      const i = phone.findIndex((o) => o.what === e.what && Math.hypot(o.x - e.x, o.y - e.y) < 1.2)
      if (i < 0) left.push(`the host has ${e.what}`)
      else phone.splice(i, 1)
    }
    left.push(...phone.map((o) => `Bram has ${o.what}`))
    if (hall.length > 0 && left.length === 0) return []
    await sleep(400)
  }
  return left
}
/** What the arrow points at, and how far that is from where the host has it. */
const prize = async (r) => {
  const goal = (page) =>
    page.evaluate(() => {
      const { entities, missionTargetId } = window.__sporefall.peekView()
      const it = entities.find((e) => e.id === missionTargetId)
      return it && { what: it.archetype, x: it.pos.x, y: it.pos.y }
    })
  const [hall, phone] = await Promise.all([goal(r.host), goal(r.page)])
  return hall && phone ? { what: phone.what, off: Math.hypot(hall.x - phone.x, hall.y - phone.y) } : { what: 'nothing', off: Infinity }
}

/** Everybody onto the stairs, a card from each hand, and nobody down there who minds. */
const downstairs = async ({ host, page }) => {
  await host.evaluate(() => {
    world.mission.exitUnlocked = true
    const me = window.__sporefall.self
    for (const at of [me.pos, me.prevPos]) [at.x, at.y] = [world.level.exit.x + 0.5, world.level.exit.y + 0.5]
  })
  for (const p of [host, page]) {
    await p.locator('.draft-card').first().waitFor({ state: 'visible', timeout: 10000 })
    await sleep(700)
    await p.locator('.draft-card').first().tap()
  }
  await host.waitForFunction(() => world.floor === 2 && world.entities.every((e) => !e.playerCtl?.draft), null, { timeout: 10000 })
  await host.evaluate(() => {
    // The one they came for stays, or every hatch springs open. It thinks of nothing.
    for (const e of world.entities) {
      if (!e.ai) continue
      if (e.id === world.mission.targetEntityId) delete e.ai
      else e.dead = true
    }
  })
  await sleep(4000)
}
/** Write down each new thing the toast says on this phone. */
const listen = (page) =>
  page.evaluate(() => {
    window.said = []
    let was = ''
    const read = () => {
      const el = document.querySelector('[data-role=toast]')
      const line = el?.style.opacity === '1' ? el.textContent : ''
      if (line && line !== was) window.said.push(line)
      was = line
      requestAnimationFrame(read)
    }
    read()
  })
const sealed = async (page) => (await page.evaluate(() => window.said)).filter((l) => /^Sealed/.test(l))
/** Bram on the open side of the sealed hatch, `gap` tiles from its middle. */
const bramStands = (host, gap) =>
  host.evaluate((gap) => {
    const { w, solid } = world.level
    const { pos } = world.entities.find((e) => e.door?.sealKind === 'keycard')
    const shut = (x, y) => solid[Math.floor(y) * w + Math.floor(x)]
    const [dx, dy] = [[-1, 0], [1, 0], [0, 1], [0, -1]].find(([dx, dy]) => [1, 2].every((n) => !shut(pos.x + dx * n, pos.y + dy * n)))
    const bram = world.entities.find((e) => e.playerCtl?.playerId === 1)
    for (const at of [bram.pos, bram.prevPos]) Object.assign(at, { x: pos.x + dx * gap, y: pos.y + dy * gap })
  }, gap)
const atHatch = async (r) => {
  const heard = (await sealed(r.page)).length
  await bramStands(r.host, 0.85)
  await r.page.waitForFunction((n) => window.said.filter((l) => /^Sealed/.test(l)).length > n, heard, { timeout: 8000 }).catch(() => {})
  await sleep(300)
}
const away = async (r) => {
  await bramStands(r.host, 2.4)
  await sleep(5000)
}

await playAll({
  'the numbers run out in a quiet room': async (name) => {
    const r = await room()
    const bram = r.old.id
    await watch(r.page)
    await hours(r.host, 0xffff + 1 + bram - 2)
    await drops(r.host, 'interactable crate', 6)
    await sleep(3000)
    const { jump, been } = await told(r.page)
    await shot(r.page, 'friend')
    await shot(r.host, 'host')
    check(been.length === 1 && jump < 0.5, `${name}: Bram stands where he stands, and is who he is`, `${jump.toFixed(2)} tiles at once, ${been.join(' and ')}`)
    const left = await odd(r)
    check(left.length === 0, 'six crates came, and he sees six', left.join(', '))
  },
  'and in the middle of a fight': async (name) => {
    const r = await room()
    const bram = r.old.id
    // The first of the three has the last number there is.
    await hours(r.host, 0xffff)
    await drops(r.host, 'npc mutant', 3)
    await r.host.evaluate(() => {
      world.hostile = true
      const them = world.entities.filter((e) => e.archetype === 'mutant')
      world.mission.targetEntityId = them.at(-1).id
      for (const e of world.entities) if (e.health && (e.playerCtl || e.archetype === 'mutant')) e.health = { hp: 900, max: 900, iframes: 0 }
    })
    await sleep(700)
    await watch(r.page)
    const fight = async (page) => {
      for (let i = 0; i < 12; i++) await page.keyboard.press('Space', { delay: 120 })
    }
    await Promise.all([fight(r.host), fight(r.page)])
    await shot(r.page, 'fight-friend')
    await shot(r.host, 'fight-host')
    const goal = await prize(r)
    check(goal.off < 1.2, `${name}: the arrow points at whom it should`, `${goal.what}, ${goal.off.toFixed(2)} tiles off`)
    // Some shots from now there is one with Bram's number, as far as two bytes go.
    await hours(r.host, 0xffff + bram - 6)
    await Promise.all([fight(r.host), fight(r.page)])
    const past = await r.host.evaluate(() => world.nextId)
    check(past > 0xffff + bram, 'and the shots went past his number', past)
    const { jump, been, hits } = await told(r.page)
    check(been.length === 1 && jump < 1.5, 'he is himself all through it', `${jump.toFixed(2)} tiles at once, ${been.join(' and ')}`)
    const names = Object.keys(hits)
    check(names.includes('mutant') && names.every((n) => n === 'mutant' || n === 'player'), 'whatever is hit is somebody', JSON.stringify(hits))
    const left = await odd(r)
    check(left.length === 0, 'and both see the same room', left.join(', '))
  },
  'the hatch, late at night': async (name) => {
    const r = await room()
    // Whatever stands on the next floor is numbered past the last badge.
    await hours(r.host, 0xffff + 300)
    await downstairs(r)
    const hatch = await r.host.evaluate(() => {
      const { id, door } = world.entities.find((e) => e.door?.sealKind === 'keycard')
      return { id, card: door.keyId.split('.')[2].replace(/_/g, ' ') }
    })
    check(hatch.id > 0xffff, `${name}: it has a long number`, hatch.id)
    await listen(r.page)
    await atHatch(r)
    const find = `Sealed. Find the ${hatch.card} keycard, or blast it with your Grenade special`
    check((await sealed(r.page)).at(-1) === find, `Bram reads "${find}"`, String(await sealed(r.page)))
    await away(r)
    // Odile walks over it in a side room.
    await r.host.evaluate(() => {
      const card = world.entities.find((e) => e.pickup?.itemId.startsWith('keycard.'))
      const me = window.__sporefall.self
      for (const at of [me.pos, me.prevPos]) Object.assign(at, card.pos)
    })
    await r.host.waitForFunction(() => window.__sporefall.self.loadout.inventory.some((s) => s.itemId.startsWith('keycard.')), null, { timeout: 8000 })
    await sleep(6000)
    await atHatch(r)
    await shot(r.page, 'hatch-friend')
    const held = `Sealed. A teammate has the ${hatch.card} keycard, or blast it with your Grenade special`
    check((await sealed(r.page)).at(-1) === held, `and then "${held}"`, String(await sealed(r.page)))
  },
})
