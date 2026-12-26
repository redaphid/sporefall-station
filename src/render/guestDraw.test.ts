// The half second before the first shot. A raider who makes up their mind goes
// for the gun, and that is all the warning anybody gets. The host always saw the
// hand move. The friend, for a long while, only ever met the gun.

import type { Sprite } from 'pixi.js'
import { describe, expect, it } from 'vitest'
import { coopRig, type CoopRigOptions } from '../app/earshotTestkit'
import type { RenderView } from '../app/session'
import { NPCS } from '../game/data/npcs'
import type { AiMode, Entity } from '../game/entity'
import { spawnNpc } from '../game/populate'
import { walledRoom, worldFromRows } from '../game/testkit'
import type { World } from '../game/world'
import { fakeArt, fakeWeapons, teleport } from './animTestkit'
import { isWeaponUp, trackAnim, type AnimMemory } from './animTracker'
import { EntityViews } from './sprites'

const DRAW = NPCS.drowner.drawTicks!
const CLIPS = { draw: DRAW }

const screen = () => {
  const views = new EntityViews(fakeArt({ drowner: { draw: 8, aim: 2 } }, {}, {}, fakeWeapons()), { tumble: false, slam: false, roomClear: true })
  const film: { tick: number; tex?: string; shots: number }[] = []
  let level: unknown
  return {
    film,
    draw: (id: () => number, v: RenderView): void => {
      if (v.level !== level) views.setLevel((level = v.level) as never)
      views.update(v.entities, 0.5, v.tick, v.floor, v.eventLog ?? [])
      const body = (views as unknown as { views: Map<number, { sprite: Sprite }> }).views.get(id())
      film.push({ tick: v.tick, tex: body?.sprite.texture.label, shots: v.entities.filter((e) => e.kind === 'projectile').length })
    },
  }
}
type Film = ReturnType<typeof screen>['film']

/** One raider at the far end of the room, their mind on whatever `moods` says, by
 * the frame, or on what they like if it says nothing. Nobody else lifts a finger. */
const standoff = async (frames: number, moods: (frame: number) => AiMode | undefined, opts: CoopRigOptions = {}, lag?: (frame: number) => number) => {
  let raider!: Entity
  const makeWorld = (): World => {
    const w = worldFromRows(walledRoom(20, 9), { seed: 5 })
    raider = spawnNpc(w, 'drowner', 11.5, 4.5)
    return w
  }
  const rig = await coopRig({ makeWorld, ...opts })
  const players = rig.hostSession.world.entities.filter((e) => e.playerCtl)
  players.forEach((p, i) => {
    p.health!.hp = p.health!.max = 1e6
    teleport(p, 5.5, 3.5 + i * 2)
  })
  const [host, guest] = [screen(), screen()]
  rig.host.readers.push((v) => host.draw(() => raider.id, v))
  rig.guest.readers.push((v) => guest.draw(() => raider.id, v))
  await rig.play({
    frames,
    lag,
    before: (i) => {
      const mode = moods(i)
      if (mode) Object.assign(raider.ai!, { mode, thinkAt: Infinity, targetId: players[0].id, lastKnownTargetPos: { ...players[0].pos } })
      else if (raider.ai!.thinkAt === Infinity) raider.ai!.thinkAt = rig.hostSession.world.tick
    },
  })
  return { host: host.film, guest: guest.film }
}
const drawing = (film: Film) => film.filter((f) => f.tex?.includes('.draw.'))
/** The draws one phone showed, each as the ticks it took. */
const draws = (film: Film): number[] => {
  const all: number[][] = []
  film.forEach((f, i) => {
    if (!f.tex?.includes('.draw.')) return
    const was = film[i - 1]?.tex
    if (!was?.includes('.draw.') || Number(was.at(-1)) > Number(f.tex.at(-1))) all.push([])
    all.at(-1)!.push(f.tick)
  })
  return all.map((t) => t.at(-1)! - t[0] + 1)
}

describe('a raider goes for the gun, on both phones', () => {
  it('the friend sees the whole draw, frame for frame, as the host does', async () => {
    const { host, guest } = await standoff(200, (i) => (i < 60 ? 'idle' : 'aggro'))
    const frames = (f: Film) => [...new Set(drawing(f).map((x) => x.tex))]
    expect(frames(host)).toHaveLength(8)
    expect(frames(guest)).toEqual(frames(host))
    expect(draws(host)).toEqual([DRAW])
    expect(DRAW - draws(guest)[0]).toBeLessThanOrEqual(1) // the shot may come in the same breath as the last of it
    expect(draws(guest)).toHaveLength(1)
  })

  it('and sees it before the first shot, not with it', async () => {
    const { guest } = await standoff(240, (i) => (i < 60 ? 'idle' : 'aggro'))
    const hand = guest.findIndex((f) => f.tex?.includes('.draw.'))
    const shot = guest.findIndex((f) => f.shots > 0)
    expect(hand).toBeGreaterThan(0)
    expect(guest[shot].tick - guest[hand].tick).toBeGreaterThanOrEqual(DRAW - 3) // one snapshot's grace
  })

  it('the same goes for a raider left to make up their own mind', async () => {
    for (const wakes of [60, 62, 64]) {
      const { host, guest } = await standoff(200, (i) => (i < wakes ? 'idle' : undefined))
      expect(draws(host), `host, ${wakes}`).toHaveLength(1)
      expect(draws(guest), `guest, ${wakes}`).toHaveLength(1)
    }
  })

  it('a second thought is not a second draw; a new quarrel is', async () => {
    const lapse = (ticks: number) => (i: number): AiMode => (i < 60 || (i >= 160 && i < 160 + ticks * 2) ? 'idle' : 'aggro')
    for (const [ticks, times] of [[4, 1], [28, 1], [29, 1], [45, 2]] as const) {
      const { host, guest } = await standoff(400, lapse(ticks))
      expect(draws(host), `host, ${ticks} ticks`).toHaveLength(times)
      expect(draws(guest), `guest, ${ticks} ticks`).toHaveLength(times)
    }
  })

  it('news the line sat on until the gun was out does not pull it out again', async () => {
    // Nothing gets through from just before the quarrel until well into it.
    const { guest } = await standoff(260, (i) => (i < 60 ? 'idle' : 'aggro'), {}, (i) => (i > 50 && i < 130 ? 130 - i : 0))
    expect(guest.some((f) => f.shots > 0)).toBe(true)
    expect(draws(guest)).toEqual([])
  })
})

describe('a draw the line held up', () => {
  it('ends with the shot: nobody fires with a hand behind their back', async () => {
    // The word of the quarrel is up to 13 ticks late; from there on the line is clear.
    for (const held of [6, 12, 18, 26]) {
      const { guest } = await standoff(220, (i) => (i < 60 ? 'idle' : 'aggro'), {}, (i) => (i > 50 && i < 60 + held ? 60 + held - i : 0))
      const shot = guest.findIndex((f) => f.shots > 0)
      expect(draws(guest.slice(0, shot)), `${held} frames late`).toHaveLength(1)
      expect(guest.slice(shot).filter((f) => f.tex?.includes('.draw.')), `${held} frames late`).toEqual([])
    }
  })
})

describe('the tracker, told who is after somebody', () => {
  const mirrored = (over: Partial<Entity> = {}): Entity => ({ ...spawnNpc(worldFromRows(walledRoom(8, 8)), 'drowner', 3, 3), ai: undefined, aimShown: false, ...over }) as Entity

  it('a body that is already at it when it comes into sight does not draw', () => {
    const mem: AnimMemory = {}
    for (let t = 10; t < 40; t++) expect(trackAnim(mem, mirrored({ engagedShown: true }), t, CLIPS).state).not.toBe('draw')
  })

  it('has its weapon up from the first moment, gun out or not', () => {
    expect(isWeaponUp(mirrored())).toBe(false)
    expect(isWeaponUp(mirrored({ engagedShown: true }))).toBe(true)
    expect(isWeaponUp(mirrored({ engagedShown: true, aimShown: true }))).toBe(true)
  })

  it('ADVERSARIAL: the whole floor turned on you at once: aiming for a tick, and then they draw', () => {
    const mem: AnimMemory = {}
    trackAnim(mem, mirrored(), 10, CLIPS)
    expect(trackAnim(mem, mirrored({ engagedShown: true, aimShown: true }), 13, CLIPS).state).toBe('draw')
    expect(trackAnim(mem, mirrored({ engagedShown: true }), 16, CLIPS)).toMatchObject({ state: 'draw', start: 13 })
  })

  it('an older host tells only of the gun: up it goes, undrawn, as it always did', () => {
    const mem: AnimMemory = {}
    trackAnim(mem, mirrored(), 10, CLIPS)
    const gun = mirrored({ aimShown: true })
    expect(isWeaponUp(gun)).toBe(true)
    expect(trackAnim(mem, gun, 11, CLIPS).state).not.toBe('draw')
  })

  it('ADVERSARIAL: on the host the AI has the only say, whatever else is written on the body', () => {
    const e = spawnNpc(worldFromRows(walledRoom(8, 8)), 'drowner', 3, 3)
    e.ai!.mode = 'idle'
    e.engagedShown = true
    expect(isWeaponUp(e)).toBe(false)
  })
})
