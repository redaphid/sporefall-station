// Two phones, one shot settler. It gets up, holds its side, and runs for the
// nearest warden; whoever fired has about ten seconds to feel bad about it. Only
// the host's screen used to say where it was going.
//
// A real host and a real friend on the real wire, and on some bad ones.

import { describe, expect, it } from 'vitest'
import { coopRig, type CoopRig, type PlayOptions } from '../app/earshotTestkit'
import type { RenderView } from '../app/session'
import type { Entity } from '../game/entity'
import { spawnNpc } from '../game/populate'
import { ALERT } from '../game/systems/goalCodes'
import { applyDamage } from '../game/systems/combat'
import { membersOf, spawnPack } from '../game/systems/groups'
import { arm, walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type EntityId } from '../game/types'
import type { World } from '../game/world'
import type { InputSource } from '../input/input'
import { noticesIn } from './alertSnap'
import { createGroupBeatsTracker } from './groupBeatsModel'
import { createSnitchTracker } from './snitchModel'

/** A long hall with the party at one end of it. */
const hall = (): World => worldFromRows(walledRoom(44, 21), { seed: 11 })
const party = async (hostInput?: InputSource): Promise<{ rig: CoopRig; w: World }> => {
  const rig = await coopRig({ makeWorld: hall, hostInput })
  const w = rig.hostSession.world
  for (const e of w.entities) {
    if (!e.playerCtl) continue
    e.health = { hp: 1e6, max: 1e6, iframes: 0 }
    e.pos = { x: 10.5, y: 9.5 + 2 * e.playerCtl.playerId }
  }
  return { rig, w }
}
const playerOf = (w: World, slot: number) => w.entities.find((e) => e.playerCtl?.playerId === slot)!

/** Land a blow and ring its news in as the host's next tick ends. */
const strike = (rig: CoopRig, w: World, target: EntityId, slot: number): void => {
  const by = playerOf(w, slot)
  const [e, stale] = [w.byId.get(target)!, w.events.length]
  applyDamage(w, e, 3, by.pos.x, by.pos.y, 0, by.id)
  rig.ring(...w.events.splice(stale))
}

const LINES: [string, Partial<PlayOptions>][] = [
  ['side by side', {}],
  ['a fifth of a second behind', { lag: () => 12 }],
  ['a line that stops dead for most of a second, now and then', { lag: (i) => (i % 97 < 45 ? 45 - (i % 97) : 2) }],
]
const twice = { hostDraws: (i: number) => i % 2 === 0, guestDraws: (i: number) => i % 2 === 0 }

describe.each(LINES)('two phones, %s', (_line, line) => {
  it.each([0, 1])('player %i shoots a settler, and both see it run to tell', async (slot) => {
    const { rig, w } = await party()
    const victim = spawnNpc(w, 'civilian', 13.5, 10.5)
    // Within a runner's reach, and further from the party than a phone can see.
    const warden = spawnNpc(w, 'warden', 27.5, 10.5)
    warden.ai!.guard = true
    const seen = { host: 0, friend: 0 }
    const pointed = { host: 0, friend: 0 }
    const wears = (who: 'host' | 'friend') => {
      const tracker = createSnitchTracker()
      return (v: RenderView): void => {
        const run = tracker.update(v).runs.find((r) => r.id === victim.id)
        if (!run) return
        seen[who]++
        const at = v.entities.find((e) => e.id === run.guardId)?.pos ?? run.to
        if (at && Math.hypot(at.x - warden.pos.x, at.y - warden.pos.y) < 1) pointed[who]++
      }
    }
    rig.host.readers.push(wears('host'))
    rig.guest.readers.push(wears('friend'))
    let ran = false
    await rig.play({ frames: 420, ...twice, ...line, before: (i) => {
      if (i === 20) strike(rig, w, victim.id, slot)
      ran ||= victim.ai?.goal === ALERT
    } })
    expect(ran).toBe(true)
    expect(seen.host).toBeGreaterThan(20)
    // The friend may hear of it late, and of its end late.
    expect(Math.abs(seen.friend - seen.host)).toBeLessThanOrEqual(25)
    expect(pointed, 'and see where to').toEqual(seen)
  })
})

// A pack that catches the scent stops, stretches up, and then it comes. The
// friend used to see it come.
it.each(LINES)('a pack picks up the trail, and both see every nose go up: %s', async (_line, line) => {
  const { rig, w } = await party()
  let hounds: Entity[] = []
  const up = { host: new Set<EntityId>(), friend: new Set<EntityId>() }
  for (const [who, dev] of [['host', rig.host], ['friend', rig.guest]] as const) {
    let last = -1
    dev.readers.push((v) => {
      for (const id of noticesIn(v.eventLog!, last, v.tick, v.entities).keys()) up[who].add(id)
      last = v.tick
    })
  }
  await rig.play({ frames: 400, ...twice, ...line, before: (i) => {
    if (i === 60) hounds = membersOf(w, spawnPack(w, { x: 19.5, y: 10.5 }, 4)!.id)
  } })
  expect(hounds).toHaveLength(4)
  expect([...up.host].sort()).toEqual(hounds.map((h) => h.id).sort())
  expect(up.friend).toEqual(up.host)
})

it('the host shoots into a pack, the line stops on the yelp, and both still hear who called the others', async () => {
  let trigger = false
  const { rig, w } = await party({ sample: () => ({ ...emptyInput(), aimX: 1, attack: trigger }) })
  arm(playerOf(w, 0), 'rivetDriver')
  const hounds = membersOf(w, spawnPack(w, { x: 20.5, y: 9.5 }, 4)!.id)
  const howled = { host: new Set<EntityId>(), friend: new Set<EntityId>() }
  const listen = (who: 'host' | 'friend') => {
    const tracker = createGroupBeatsTracker()
    return (v: RenderView): void => tracker.update(v).howls.forEach((h) => howled[who].add(h.id))
  }
  rig.host.readers.push(listen('host'))
  rig.guest.readers.push(listen('friend'))
  let now = 0
  let yelp = Infinity
  rig.host.readers.push((v) => {
    if (yelp === Infinity && v.events.some((e) => e.type === 'hit' && hounds.some((h) => h.id === e.targetId))) yelp = now
  })
  await rig.play({ frames: 260, ...twice, lag: (i) => (i > yelp && i < yelp + 40 ? yelp + 40 - i : 0), before: (i) => {
    now = i
    trigger = i > 40
  } })
  expect(yelp).toBeLessThan(200)
  expect(howled.host.size).toBe(1)
  expect(howled.friend).toEqual(howled.host)
})
