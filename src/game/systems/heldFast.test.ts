// The pump room, some hours after the coolant went. Everything Pell's crew put in the ice
// is still on its feet, and for a long time that was not the same as out of it.
import { describe, expect, it } from 'vitest'
import { makeEntity, type Entity, type GroupRole } from '../entity'
import { Tile } from '../levelgen/level'
import { spawnPlayer } from '../player'
import { spawnNpc } from '../populate'
import { emptyInput, type SimEvent } from '../types'
import { addEntity, createWorld, tickWorld, type World } from '../world'
import { MIRECLAW_ENRAGE_FRAC } from './behaviors'
import { HIVE_SPAWN_TICKS, membersOf, RALLY_RADIUS, spawnHive, spawnRaid, type RaidStrategy } from './groups'
import { SUMMON_INTERVAL } from './mireclaw'
import { seedSpore } from './spore'
import { isMovementLocked } from './statusFx'

/** One bare room, 59 by 39, on floor 6. */
const pumpRoom = (): World => {
  const w = createWorld(11, 6, 'normal', true)
  w.entities = []
  w.byId.clear()
  w.level.tiles.fill(Tile.Wall)
  w.level.solid.fill(1)
  for (let y = 2; y <= 40; y++) for (let x = 2; x <= 60; x++) open(w, x, y)
  return w
}
const open = (w: World, x: number, y: number): void => {
  w.level.tiles[y * w.level.w + x] = Tile.Floor
  w.level.solid[y * w.level.w + x] = 0
}
/** Pell, who can take it, and would rather not have to. */
const pell = (w: World): Entity => {
  const p = spawnPlayer(w, 0, 20.5, 20.5)
  p.health = { hp: 9999, max: 9999, iframes: 0 }
  return p
}
const raid = (w: World, plan: RaidStrategy, x: number, roles: GroupRole[]): Entity[] =>
  membersOf(w, spawnRaid(w, plan, { x, y: 20.5 }, w.entities.find((e) => e.playerCtl)!, roles).id)
const role = (crew: Entity[], r: GroupRole): Entity => crew.find((e) => e.ai!.group!.role === r)!

const AWAKE = { stun: 0, sleep: 0, hitFlashUntil: 0, cloakUntil: 0 }
/** The ways to be held fast, each put on anew before every tick. */
const HOLDS: Record<string, (w: World, e: Entity) => void> = {
  ice: (w, e) => void (e.fx = { ...e.fx, frozen: { until: w.tick + 40 } }),
  shock: (w, e) => void (e.fx = { ...e.fx, electrified: { until: w.tick + 40 } }),
  stun: (_, e) => void (e.status = { ...AWAKE, stun: 40 }),
  sleep: (_, e) => void (e.status = { ...AWAKE, sleep: 40 }),
}

/** Play on, with `held` in the grip of `hold`, and hear all of it. */
const play = (w: World, ticks: number, held: Entity[] = [], hold = HOLDS.ice): SimEvent[] => {
  const heard: SimEvent[] = []
  for (let i = 0; i < ticks; i++) {
    for (const e of held) hold(w, e)
    tickWorld(w, new Map([[0, { ...emptyInput(), seq: w.tick }]]))
    heard.push(...w.events)
  }
  return heard
}
const count = (heard: SimEvent[], type: SimEvent['type']): number => heard.filter((ev) => ev.type === type).length

/** Each who does something without its legs or its gun: the scene, who is held in it,
 * and the thing that must not come out of the ice. */
const HANDS: Record<string, { set: () => { w: World; held: Entity }; did: (heard: SimEvent[], held: Entity) => number; ticks: number }> = {
  'the siege gun lobs no shell': {
    set: () => {
      const w = pumpRoom()
      pell(w)
      return { w, held: role(raid(w, 'siege', 30.5, ['artillery', 'grunt']), 'artillery') }
    },
    did: (heard) => count(heard, 'lob'),
    ticks: 600,
  },
  'the medic patches nobody up': {
    set: () => {
      const w = pumpRoom()
      pell(w)
      const crew = raid(w, 'assault', 30.5, ['medic', 'grunt', 'grunt'])
      for (const e of crew) if (e !== role(crew, 'medic')) e.health!.hp = 20
      return { w, held: role(crew, 'medic') }
    },
    did: (heard) => count(heard, 'heal'),
    ticks: 300,
  },
  'the sapper plants no charge': {
    set: () => {
      const w = pumpRoom()
      pell(w)
      for (let y = 2; y <= 40; y++) if (y !== 20) w.level.solid[y * w.level.w + 25] = 1
      const hatch = makeEntity('interactable', 'door', 25.5, 20.5, 0.5)
      hatch.door = { open: false, locked: true, lockLevel: 1 }
      addEntity(w, hatch)
      const sapper = role(raid(w, 'sappers', 27.5, ['sapper', 'grunt']), 'sapper')
      sapper.pos = { x: 26.5, y: 20.5 }
      return { w, held: sapper }
    },
    did: (heard) => count(heard, 'sapperCharge'),
    ticks: 300,
  },
  'the spire buds nothing': {
    set: () => {
      const w = pumpRoom()
      pell(w)
      return { w, held: spawnHive(w, 30.5, 20.5) }
    },
    did: (heard, held) => heard.filter((ev) => ev.type === 'hiveSpawn' && ev.byId === held.id).length,
    ticks: HIVE_SPAWN_TICKS * 2 + 60,
  },
  'the spire roots no other': {
    set: () => {
      const w = pumpRoom()
      pell(w)
      return { w, held: spawnHive(w, 30.5, 20.5) }
    },
    did: (heard, held) => heard.filter((ev) => ev.type === 'hiveSpread' && ev.byId === held.id).length,
    ticks: 2000,
  },
  'the Alpha calls no brood': {
    set: () => {
      const w = pumpRoom()
      pell(w)
      return { w, held: spawnNpc(w, 'boss', 26.5, 20.5) }
    },
    did: (heard, held) => heard.filter((ev) => ev.type === 'aiGoal' && ev.entityId === held.id && ev.goal === 'summon').length,
    ticks: SUMMON_INTERVAL * 3,
  },
}

describe('held fast', () => {
  for (const [what, { set, did, ticks }] of Object.entries(HANDS)) {
    for (const [name, hold] of Object.entries(HOLDS)) {
      it(`${what} (${name})`, () => {
        const free = set()
        expect(did(play(free.w, ticks), free.held), 'on its own two feet it does').toBeGreaterThan(0)
        const { w, held } = set()
        expect(did(play(w, ticks, [held], hold), held)).toBe(0)
        expect(held.dead ?? false).toBe(false)
        expect(isMovementLocked(held)).toBe(true)
        // And the ice is not for ever: whatever it was about to do, it does.
        delete held.fx
        held.status = { ...AWAKE }
        expect(did(play(w, ticks), held), 'thawed').toBeGreaterThan(0)
      })
    }
  }

  it('the leader rings no bell, and those in earshot run no faster', () => {
    for (const cold of [false, true]) {
      const w = pumpRoom()
      pell(w)
      const crew = raid(w, 'assault', 40.5, ['leader', 'grunt', 'grunt'])
      const leader = role(crew, 'leader')
      const grunt = role(crew, 'grunt')
      let rallied = 0
      for (let i = 0; i < 30; i++) {
        grunt.pos = { x: leader.pos.x + RALLY_RADIUS / 2, y: leader.pos.y }
        play(w, 1, cold ? [leader] : [])
        if ((grunt.ai!.rallyUntil ?? 0) > w.tick) rallied++
      }
      expect(rallied > 0, cold ? 'in the ice' : 'free').toBe(!cold)
    }
  })

  it('but a leader in the ice is no dead one: nobody runs', () => {
    const w = pumpRoom()
    pell(w)
    const crew = raid(w, 'assault', 40.5, ['leader', 'grunt', 'grunt'])
    expect(count(play(w, 200, [role(crew, 'leader')]), 'raidRouted')).toBe(0)
  })

  it('and the hurt still limp to a medic who will thaw', () => {
    const w = pumpRoom()
    pell(w)
    const crew = raid(w, 'assault', 50.5, ['medic', 'grunt', 'grunt'])
    const grunt = role(crew, 'grunt')
    grunt.health!.hp = 5
    play(w, 5, [role(crew, 'medic')])
    expect(grunt.ai!.healing).toBe(true)
  })

  it('a gun whose only eyes are in the ice fires at nothing', () => {
    const shells = (cold: boolean): number => {
      const w = pumpRoom()
      const p = pell(w)
      const crew = raid(w, 'siege', 31.5, ['artillery', 'grunt'])
      const gun = role(crew, 'artillery')
      const eyes = role(crew, 'grunt')
      // A wall between the gun and Pell; the grunt stands on Pell's side of it.
      for (let y = 2; y <= 40; y++) w.level.solid[y * w.level.w + 27] = 1
      let n = 0
      for (let i = 0; i < 300; i++) {
        p.pos = { x: 20.5, y: 20.5 }
        gun.pos = { x: 31.5, y: 20.5 }
        eyes.pos = { x: 24.5, y: 20.5 }
        eyes.facing = Math.PI
        n += count(play(w, 1, cold ? [eyes] : []), 'lob')
      }
      return n
    }
    expect(shells(false)).toBeGreaterThan(0)
    expect(shells(true)).toBe(0)
  })

  it('a charge already planted goes off, whoever is in the ice', () => {
    const { w, held } = HANDS['the sapper plants no charge'].set()
    let planted = false
    for (let i = 0; i < 300 && !planted; i++) planted = count(play(w, 1), 'sapperCharge') > 0
    expect(planted).toBe(true)
    expect(count(play(w, 120, [held]), 'explosion')).toBe(1)
  })

  it('the Alpha does not heal in its cloud, nor rage, until it is out', () => {
    const w = pumpRoom()
    pell(w)
    const boss = spawnNpc(w, 'boss', 26.5, 20.5)
    play(w, 5)
    expect(w.mission.bossRevealed).toBe(true)
    const low = (boss.health!.hp = Math.round(boss.health!.max * 0.35))
    for (let i = 0; i < 120; i++) {
      if (i % 30 === 0) seedSpore(w, Math.floor(boss.pos.x), Math.floor(boss.pos.y))
      play(w, 1, [boss])
    }
    expect(boss.health!.hp).toBeLessThanOrEqual(low)
    boss.health!.hp = Math.round(boss.health!.max * MIRECLAW_ENRAGE_FRAC) - 1
    const { speed } = boss
    play(w, 30, [boss])
    expect([boss.ai!.enraged ?? false, boss.speed]).toEqual([false, speed])
    delete boss.fx
    play(w, 2)
    expect(boss.ai!.enraged).toBe(true)
    expect(boss.speed).toBeGreaterThan(speed)
  })

  it('it is seen all the same: whoever finds it in the ice meets it', () => {
    const w = pumpRoom()
    pell(w)
    const boss = spawnNpc(w, 'boss', 26.5, 20.5)
    expect(count(play(w, 5, [boss]), 'bossReveal')).toBe(1)
  })
})
