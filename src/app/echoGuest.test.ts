// A friend's phone in the Echo's den: one that knows of it, and one that has never heard.

import { expect, it } from 'vitest'
import { spawnPlayer } from '../game/player'
import { spawnEcho } from '../game/systems/bosses'
import { applyDamage } from '../game/systems/combat'
import { runTicks, walledRoom, worldFromRows } from '../game/testkit'
import type { SimEvent } from '../game/types'
import { ARCHETYPES, toWireEntity, wireEvents } from '../net/protocol/messages'
import { bossBar, latchBossId, latchEcho } from '../ui/bossModel'
import { netGuest } from './netGuestTestkit'

const evening = async (old: boolean) => {
  const w = worldFromRows(walledRoom(24, 14), { seed: 5, hostile: true })
  spawnPlayer(w, 0, 6.5, 6.5).health = { hp: 1e6, max: 1e6, iframes: 0 }
  const echo = spawnEcho(w, 12.5, 6.5)
  echo.speed = 0
  const g = await netGuest()
  let id: number | undefined
  let says: ReturnType<typeof latchEcho>
  const read = new Set<string>()
  for (let i = 0; i < 90; i++) {
    runTicks(w, new Map(), 1)
    if (i > 5) {
      echo.health!.iframes = 0
      applyDamage(w, echo, 6, 0, 0, 0, 1)
    }
    const news = wireEvents(w.events) as SimEvent[]
    // What yesterday's build made of the entrance: it reads the fields it knows.
    if (news.length > 0) g.events(...news.map((e) => (old && e.type === 'bossReveal' ? { type: e.type, entityId: e.entityId, x: e.x, y: e.y, maxHp: e.maxHp } : e)).filter((e) => !(old && e.type === 'echo')))
    g.snap(...w.entities.map((e) => toWireEntity(e, w.tick)))
    g.session.tick()
    const view = g.session.renderView()
    id = latchBossId(id, view.events)
    says = latchEcho(says, view.events)
    const bar = bossBar(view, id, 'Mireclaw Alpha', says)
    if (bar) read.add(`${bar.name}: ${bar.phaseLabel}`)
  }
  const his = g.session.renderView().entities.find((e) => e.id === echo.id)!
  return { read, his, echo }
}

it('the friend reads its name, and why the gun is dull', async () => {
  const { read, his, echo } = await evening(false)
  expect([...read]).toEqual(['The Echo: IT LEARNS WHAT HITS IT', 'The Echo: USED TO BULLETS: MAKE IT STRIKE'])
  expect(his.archetype).toBe('boss')
  expect(his.health!.max).toBe(echo.health!.max)
})

it('a phone from yesterday fights an Alpha, with a bar of the right length', async () => {
  const { read, his, echo } = await evening(true)
  expect([...read][0]).toMatch(/^Mireclaw Alpha: /)
  expect(his.health!.hp / his.health!.max).toBeCloseTo(echo.health!.hp / echo.health!.max, 1)
  expect(ARCHETYPES.some((a) => /echo/.test(a)), 'nothing new for it to stumble over').toBe(false)
})
