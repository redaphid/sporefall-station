// Two phones side by side, one fight: the same hands should hold the same things
// and swing them at the same moments, on the friend's screen as on the host's.

import type { Sprite } from 'pixi.js'
import { describe, expect, it } from 'vitest'
import type { RenderView } from '../app/session'
import { coopRig, type CoopRigOptions } from '../app/earshotTestkit'
import type { Entity } from '../game/entity'
import { spawnNpc } from '../game/populate'
import { arm, walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type InputCmd } from '../game/types'
import type { World } from '../game/world'
import { STATE_TICKS } from './animState'
import { fakeArt, fakeWeapons, teleport } from './animTestkit'
import { isCalm, isWeaponUp, trackAnim, type AnimMemory } from './animTracker'
import { EntityViews } from './sprites'

const immortal = (e: Entity): void => void (e.health!.hp = e.health!.max = 1e6)
const company = (): World => {
  const w = worldFromRows(walledRoom(24, 12), { seed: 5 })
  immortal(spawnNpc(w, 'drowner', 15.5, 3.5))
  immortal(spawnNpc(w, 'mutant', 9.5, 6.5))
  immortal(spawnNpc(w, 'breacher', 12.5, 8.5))
  return w
}
const gunner = { sample: (): InputCmd => ({ ...emptyInput(), attack: true, aimX: 1, aimY: 0 }) }

interface Seen {
  weapon: string | null
  attackStart?: number
  tick: number
}
/** Draw every frame of `view` with real entity views, and note each body. */
const screen = () => {
  const views = new EntityViews(fakeArt({}, {}, {}, fakeWeapons()), { tumble: false, slam: false, roomClear: true })
  const film: Map<number, Seen>[] = []
  let level: unknown
  return {
    film,
    draw: (v: RenderView): void => {
      if (v.level !== level) views.setLevel((level = v.level) as never)
      views.update(v.entities, 0.5, v.tick, v.floor, v.eventLog ?? [])
      const inside = (views as unknown as { views: Map<number, { weapon?: Sprite; anim: AnimMemory }> }).views
      film.push(new Map([...inside].map(([id, x]) => [id, { weapon: x.weapon?.visible ? (x.weapon.texture.label ?? '?') : null, attackStart: x.anim.attackStart, tick: v.tick }])))
    },
  }
}
const starts = (film: Map<number, Seen>[], id: number): number[] => [...new Set(film.flatMap((f) => f.get(id)?.attackStart ?? []))]

const fight = async (frames: number, opts: CoopRigOptions = {}, before?: (bodies: Entity[]) => void) => {
  const rig = await coopRig({ makeWorld: company, hostInput: gunner, guestInput: () => gunner, ...opts })
  const { world } = rig.hostSession
  const bodies = world.entities.filter((e) => e.combat)
  for (const [i, e] of bodies.filter((b) => b.playerCtl).entries()) {
    immortal(e)
    teleport(e, 3.5, 4.5 + i * 3)
  }
  arm(rig.hostSession.self, 'coilRepeater')
  const [host, guest] = [screen(), screen()]
  rig.host.readers.push(host.draw)
  rig.guest.readers.push(guest.draw)
  await rig.play({ frames, before: () => before?.(bodies) })
  return { host: host.film, guest: guest.film, bodies, rig }
}

describe('hands, on both phones', () => {
  it('everyone who holds a weapon on the host holds the same one on the guest', async () => {
    const { host, guest, bodies } = await fight(400)
    const kindOf = (film: Map<number, Seen>[], id: number): Set<string> => new Set(film.slice(60).flatMap((f) => f.get(id)?.weapon?.split('.')[1] ?? []))
    expect(bodies.length).toBe(5)
    for (const e of bodies) {
      expect(kindOf(host, e.id).size, e.archetype).toBeGreaterThan(0)
      expect(kindOf(guest, e.id), e.archetype).toEqual(kindOf(host, e.id))
    }
  })

  it('everyone who attacks on the host is seen to attack on the guest, self included', async () => {
    const { host, guest, bodies } = await fight(600)
    for (const e of bodies) {
      const [h, g] = [starts(host, e.id).length, starts(guest, e.id).length]
      expect(h, e.archetype).toBeGreaterThan(3)
      // A repeater can pull twice inside one snapshot; nothing else is that fast.
      expect(g, e.archetype).toBeGreaterThanOrEqual(Math.floor(h / 2))
      expect(g, e.archetype).toBeLessThanOrEqual(h + 1)
    }
  })

  it('a gunman who has you in his sights, and waits, has the gun up on both; at ease, down on both', async () => {
    const pose = async (mode: 'aggro' | 'idle'): Promise<(string | null | undefined)[]> => {
      const { host, guest, bodies } = await fight(300, { hostInput: undefined, guestInput: undefined }, (bodies) => {
        const gunman = bodies.find((e) => e.archetype === 'drowner')!
        const you = bodies.find((e) => e.playerCtl)!
        if (gunman.combat!.cooldown < 1e6) gunman.combat!.cooldown = 1e9 // he never does pull the trigger
        teleport(gunman, 11.5, 3.5)
        gunman.facing = Math.PI
        Object.assign(gunman.ai!, { mode, targetId: you.id, lastKnownTargetPos: { ...you.pos } })
      })
      const { id } = bodies.find((e) => e.archetype === 'drowner')!
      expect(starts(host, id)).toEqual([])
      return [host, guest].map((film) => film.at(-1)!.get(id)?.weapon)
    }
    const [up, down] = [await pose('aggro'), await pose('idle')]
    expect(up[0]).not.toBe(down[0])
    expect(up[1]).toBe(up[0])
    expect(down[1]).toBe(down[0])
  })

  it('a slow link delays a swing; it does not play it twice or stretch it', async () => {
    const { guest, bodies } = await fight(500)
    for (const e of bodies) {
      const all = starts(guest, e.id)
      expect(all).toEqual([...all].sort((a, b) => a - b))
    }
    for (const f of guest) for (const s of f.values()) if (s.attackStart !== undefined) expect(s.attackStart).toBeLessThanOrEqual(s.tick)
  })
})

describe('the tracker, on a mirrored body', () => {
  const body = (over: Partial<Entity> = {}): Entity => ({ ...spawnNpc(worldFromRows(walledRoom(8, 8)), 'mutant', 3, 3), ai: undefined, aimShown: false, ...over }) as Entity

  it('starts an attack once per strike heard, however many frames see it', () => {
    const mem: AnimMemory = {}
    const e = body()
    trackAnim(mem, e, 10, {})
    expect(mem.attackStart).toBeUndefined()
    e.struckShown = 12
    for (let t = 12; t < 40; t++) trackAnim(mem, e, t, {})
    expect(mem.attackStart).toBe(12)
    e.struckShown = 44
    trackAnim(mem, e, 45, {})
    expect(mem.attackStart).toBe(44)
  })

  it('ADVERSARIAL: a strike heard during a committed blow is that blow, not a second one after it', () => {
    const mem: AnimMemory = {}
    const e = body({ archetype: 'brute', attackShown: { phase: 'active', since: 20, until: 30, dirX: 1, dirY: 0 } as never })
    trackAnim(mem, e, 20, {})
    const lunge = mem.attackStart
    e.struckShown = 23
    trackAnim(mem, e, 24, {})
    delete e.attackShown
    for (let t = 31; t < 31 + STATE_TICKS.attack; t++) trackAnim(mem, e, t, {})
    expect(mem.attackStart).toBe(lunge)
  })

  it('a creature that aims has its weapon up and does not fidget; a player that aims may still be at ease', () => {
    expect([isWeaponUp(body()), isCalm(body())]).toEqual([false, true])
    expect([isWeaponUp(body({ aimShown: true })), isCalm(body({ aimShown: true }))]).toEqual([true, false])
    const friend = body({ kind: 'player', archetype: 'player', aimShown: true })
    expect([isWeaponUp(friend), isCalm(friend)]).toEqual([false, true])
  })

  it('on the host the AI has the only say: the mirror fields are never there', () => {
    const e = spawnNpc(worldFromRows(walledRoom(8, 8)), 'mutant', 3, 3)
    e.ai!.mode = 'aggro'
    expect(isWeaponUp(e)).toBe(true)
    e.ai!.mode = 'idle'
    expect(isWeaponUp({ ...e, aimShown: true })).toBe(false)
  })
})
