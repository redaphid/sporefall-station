// ROOM CLEAR, at the entity layer the game draws with: EntityViews over the
// real sim. Corporal Teague has the night watch at Bog Lock 3. When the lock is
// quiet his rivet driver goes to his hip and he takes his time turning round;
// when it is not, neither may cost him a tick.

import { describe, expect, it } from 'vitest'
import { createEventLog, type TickEvents } from '../app/eventLog'
import { NPCS } from '../game/data/npcs'
import { makeEntity, type Entity } from '../game/entity'
import { spawnNpc } from '../game/populate'
import { mulberry32 } from '../game/rng'
import { arm, runTicks, walledRoom, worldFromRows } from '../game/testkit'
import type { InputCmd } from '../game/types'
import { addEntity, type World } from '../game/world'
import { facingDir } from './anim'
import { fakeArt, fakeWeapons, tank } from './animTestkit'
import { HOLSTER_TICKS, UNHOLSTER_TICKS } from './holster'
import { CALM_TICKS, type ClearMemory } from './roomClear'
import { EntityViews } from './sprites'
import type { Sight } from './threats'
import { facingSector, RING } from './weaponPose'

const ART = fakeArt({}, {}, {}, fakeWeapons(), 48)
const GONE = CALM_TICKS + HOLSTER_TICKS
const EAST: Partial<InputCmd> = { moveX: 1, aimX: 1 }
const WEST: Partial<InputCmd> = { moveX: -1, aimX: -1 }
const ring = (facing: number): string => {
  const { dir, flip } = facingDir(facing)
  return RING[facingSector(dir, flip)]
}

/** What the player saw of a body on one tick. */
interface Seen {
  tick: number
  /** The way the body is drawn. */
  drawn: string
  /** The way the sim says it faces. */
  faces: string
  /** hand: held as ever. moving: between hand and hip. hip: out of sight. */
  gun: 'hand' | 'moving' | 'hip'
  x: number
  tex: string
}

interface Sprited {
  sprite: { texture: { label?: string }; scale: { x: number }; position: { x: number } }
  weapon?: { rotation: number; texture: { label?: string }; position: { x: number; y: number }; scale: { x: number } }
  clear?: ClearMemory
}

/** One phone's screen. */
class Watch {
  readonly views: EntityViews
  readonly log = createEventLog()
  sight?: Sight

  constructor(
    readonly w: World,
    on = true,
    art = ART,
  ) {
    this.views = new EntityViews(art, { roomClear: on, skid: false })
    this.views.setLevel(w.level)
  }

  /** A tick of the sim, unseen. */
  run(input: Partial<InputCmd> = {}): void {
    runTicks(this.w, new Map([[0, { aimX: 0, aimY: 0, ...input }]]), 1)
    this.log.afterTick(this.w.tick, this.w.events)
  }

  draw(e: Entity, alpha = 0.5): Seen {
    if (this.sight) this.views.setSight(this.sight)
    this.views.update(this.w.entities, alpha, this.w.tick, this.w.floor, this.log.entries)
    const v = (this.views as unknown as { views: Map<number, Sprited> }).views.get(e.id)!
    const [, dir, ...rest] = (v.sprite.texture.label ?? '').split('.')
    const flip = v.sprite.scale.x < 0
    const since = v.clear ? this.w.tick - v.clear.since : Infinity
    const moving = v.clear !== undefined && (v.clear.away ? since < HOLSTER_TICKS : since < UNHOLSTER_TICKS - 1)
    return {
      tick: this.w.tick,
      drawn: dir === undefined ? '?' : RING[facingSector(dir as Parameters<typeof facingSector>[0], flip)],
      faces: ring(e.facing),
      gun: v.weapon === undefined ? 'hip' : moving ? 'moving' : 'hand',
      x: v.sprite.position.x,
      tex: v.sprite.texture.label + ' ' + v.sprite.scale.x + ' ' + (v.weapon ? JSON.stringify([v.weapon.texture.label, v.weapon.rotation, v.weapon.position.x, v.weapon.position.y, v.weapon.scale.x]) : '-') + rest.length,
    }
  }

  /** `n` ticks, each drawn. */
  watch(e: Entity, n: number, input: (i: number) => Partial<InputCmd> = () => ({})): Seen[] {
    return Array.from({ length: n }, (_, i) => {
      this.run(input(i))
      return this.draw(e)
    })
  }
}

/** Teague alone in a hall, armed, facing east. */
const lock3 = (o: { w?: number; at?: [number, number]; rows?: string[] } = {}): { w: World; teague: Entity; phone: Watch } => {
  const w = worldFromRows(o.rows ?? walledRoom(o.w ?? 40, 20), { seed: 175 })
  const teague = tank(w, ...(o.at ?? [10.5, 10.5]))
  arm(teague, 'rivetDriver')
  return { w, teague, phone: new Watch(w) }
}

/** A body that only stands there: whatever it is, this is not about its brain. */
const post = (w: World, kind: string, x: number, y: number): Entity => {
  const e = spawnNpc(w, kind, x, y)
  e.health!.hp = e.health!.max = 1_000_000
  e.speed = 0
  e.ai!.thinkAt = Infinity
  return e
}

const quiet = (phone: Watch, teague: Entity): Seen => phone.watch(teague, GONE + 2).at(-1)!

describe('the lock is quiet', () => {
  it('two seconds with nothing about and the gun goes to the hip, in 12 ticks, and stays there', () => {
    const { teague, phone } = lock3()
    const night = phone.watch(teague, 200)
    const first = night[0].tick // the clock starts when he is first seen
    const inHand = night.filter((s) => s.gun === 'hand')
    const moving = night.filter((s) => s.gun === 'moving')
    expect(inHand.at(-1)!.tick).toBe(first + CALM_TICKS - 1)
    expect(moving.map((s) => s.tick)).toEqual(Array.from({ length: HOLSTER_TICKS }, (_, i) => first + CALM_TICKS + i))
    expect(night.slice(CALM_TICKS + HOLSTER_TICKS).every((s) => s.gun === 'hip')).toBe(true)
  })

  it('walking his round does not bring it out', () => {
    const { teague, phone } = lock3()
    quiet(phone, teague)
    expect(phone.watch(teague, 60, (i) => (i < 30 ? EAST : WEST)).every((s) => s.gun === 'hip')).toBe(true)
  })

  it('up to the moment it goes, nothing on screen differs from a build without any of this', () => {
    const run = (on: boolean): string[] => {
      const { w, teague } = lock3()
      return new Watch(w, on).watch(teague, CALM_TICKS, (i) => (i % 20 < 10 ? EAST : WEST)).map((s) => s.tex)
    }
    expect(run(true)).toEqual(run(false))
  })

  it('switched off, the gun never leaves the hand; switched off at the hip, it is back at once', () => {
    const { w, teague, phone } = lock3()
    expect(new Watch(w, false).watch(teague, 200).every((s) => s.gun === 'hand')).toBe(true)
    quiet(phone, teague)
    phone.views.setRoomClear(false)
    expect(phone.watch(teague, 1)[0].gun).toBe('hand')
  })
})

describe('company', () => {
  it('a mutant at the door: the gun starts out on the tick the door opens and is in the hand 2 ticks later', () => {
    const rows = walledRoom(30, 12).map((r, y) => (y === 0 || y === 11 ? r : `${r.slice(0, 15)}${y === 5 ? '.' : '#'}${r.slice(16)}`))
    const { w, teague, phone } = lock3({ rows, at: [8.5, 5.5] })
    const door = addEntity(w, makeEntity('door', 'door', 15.5, 5.5, 0.5))
    door.door = { open: false, lockLevel: 0, locked: false } as Entity['door']
    post(w, 'mutant', 18.5, 5.5)
    expect(quiet(phone, teague).gun).toBe('hip') // the camera sees into the next room; he does not
    door.door!.open = true
    expect(phone.watch(teague, 4).map((s) => s.gun)).toEqual(['moving', 'moving', 'hand', 'hand'])
  })

  const onSight = Object.keys(NPCS).filter((k) => NPCS[k].hostility === 'always' && !NPCS[k].dormant && !NPCS[k].wakeOn)
  const keepsItsCounsel = Object.keys(NPCS).filter((k) => !onSight.includes(k))
  it('every kind is one or the other', () => {
    expect(onSight).toEqual(expect.arrayContaining(['mutant', 'boss', 'brute', 'acolyte', 'gloamhound', 'hivespire']))
    expect([...keepsItsCounsel].sort()).toEqual(['civilian', 'lockkeeper', 'lurker', 'pod', 'robot', 'scientist', 'shopkeeper', 'warden'])
  })
  for (const kind of onSight) {
    it(`${kind}: attacks on sight, so the gun is out on sight`, () => {
      const { w, teague, phone } = lock3()
      quiet(phone, teague)
      post(w, kind, 15.5, 10.5)
      expect(phone.watch(teague, 90).every((s) => s.gun !== 'hip')).toBe(true)
    })
  }
  for (const kind of keepsItsCounsel) {
    it(`${kind}: the gun stays put until it comes for him, and says nothing before`, () => {
      const { w, teague, phone } = lock3()
      const e = post(w, kind, 15.5, 10.5)
      expect(quiet(phone, teague).gun).toBe('hip')
      e.ai!.dormant = false
      expect(phone.watch(teague, 30).every((s) => s.gun === 'hip')).toBe(true) // awake, but he cannot know that
      e.ai!.mode = 'aggro'
      e.ai!.targetId = teague.id
      expect(phone.watch(teague, 1)[0].gun).toBe('moving')
    })
  }

  it('a warden after somebody else is not his business', () => {
    const { w, teague, phone } = lock3()
    const crook = post(w, 'civilian', 18.5, 8.5)
    const warden = post(w, 'warden', 15.5, 10.5)
    warden.ai!.mode = 'aggro'
    warden.ai!.targetId = crook.id
    expect(quiet(phone, teague).gun).toBe('hip')
  })

  it('a bunk sleeper is met like any mutant: a gun left at the hip would say it is asleep', () => {
    const { w, teague, phone } = lock3()
    post(w, 'mutant', 15.5, 10.5).ai!.dormant = true
    expect(quiet(phone, teague).gun).toBe('hand')
  })

  it('one put to sleep where he can see it is no threat until it wakes', () => {
    const { w, teague, phone } = lock3()
    const m = post(w, 'mutant', 15.5, 10.5)
    m.status!.sleep = 1000
    expect(quiet(phone, teague).gun).toBe('hip')
    m.status!.sleep = 0
    expect(phone.watch(teague, 1)[0].gun).toBe('moving')
  })

  it('not on his screen, not company: the gun does not know what the player cannot', () => {
    const { w, teague, phone } = lock3({ w: 60 })
    phone.sight = { view: { x: 0, y: 0, w: 22 * 32, h: 20 * 32 }, brownout: false } // tiles 1..21 on the glass, 1 of margin
    const m = post(w, 'mutant', 21.5, 10.5)
    expect(quiet(phone, teague).gun).toBe('hip')
    m.pos.x = m.prevPos.x = 20.9
    expect(phone.watch(teague, 1)[0].gun).toBe('moving')
  })

  it('a brownout: a shape in the dark is not company until the lamp finds it', () => {
    const { w, teague, phone } = lock3()
    const m = post(w, 'mutant', 18.5, 10.5)
    const view = { x: 0, y: 0, w: 40 * 32, h: 20 * 32 }
    phone.sight = { view, brownout: true }
    expect(quiet(phone, teague).gun).toBe('hip')
    m.pos.x = m.prevPos.x = 15
    expect(phone.watch(teague, 1)[0].gun).toBe('moving')
    // The same shape with the lamps on is seen where it stood.
    const lit = lock3()
    post(lit.w, 'mutant', 18.5, 10.5)
    lit.phone.sight = { view, brownout: false }
    expect(quiet(lit.phone, lit.teague).gun).toBe('hand')
  })

  it('pacing in and out of the doorway, it never makes the gun flicker', () => {
    const { w, teague, phone } = lock3({ w: 60 })
    phone.sight = { view: { x: 0, y: 0, w: 22 * 32, h: 20 * 32 }, brownout: false }
    const m = post(w, 'mutant', 30.5, 10.5)
    quiet(phone, teague)
    const guns = Array.from({ length: 600 }, (_, i) => {
      m.pos.x = m.prevPos.x = i % 50 < 5 ? 20.5 : 30.5 // in sight 5 ticks of every 50
      phone.run()
      return phone.draw(teague).gun
    })
    expect(guns.slice(2).every((g) => g === 'hand')).toBe(true)
  })

  it('the last one falls: the two seconds run from the tick it died', () => {
    const { w, teague, phone } = lock3()
    const m = post(w, 'mutant', 15.5, 10.5)
    expect(quiet(phone, teague).gun).toBe('hand')
    m.dead = true
    w.entities.splice(w.entities.indexOf(m), 1)
    const after = phone.watch(teague, GONE + 5)
    expect(after.findIndex((s) => s.gun === 'moving')).toBe(CALM_TICKS - 1)
  })
})

describe('nothing waits for the draw', () => {
  const ready = (o = {}): ReturnType<typeof lock3> => {
    const l = lock3(o)
    expect(quiet(l.phone, l.teague).gun).toBe('hip')
    return l
  }

  it('he fires from the hip: on the tick of the shot the gun is in his hand, level, down the line of fire', () => {
    const { w, teague, phone } = ready()
    const [shot] = phone.watch(teague, 1, () => ({ attack: true, aimX: -1 }))
    expect(w.entities.some((e) => e.kind === 'projectile')).toBe(true) // the sim fired at once, as ever
    expect(shot).toMatchObject({ gun: 'hand', drawn: 'w', faces: 'w' })
  })

  it('a hit, a stun, going down: it is in his hand at once', () => {
    for (const [what, act] of [
      ['hit', (p: Entity, w: World) => (p.status!.hitFlashUntil = w.tick + 4)],
      ['stun', (p: Entity) => (p.status!.stun = 20)],
      ['down', (p: Entity) => (p.playerCtl!.downed = { bleedoutAt: 1e9 } as never)],
    ] as const) {
      const { w, teague, phone } = ready()
      act(teague, w)
      expect(phone.watch(teague, 1)[0].gun, what).toBe('hand')
    }
  })

  it('the aim stick: standing or strafing, the gun is up and the body square to it', () => {
    const standing = ready()
    expect(standing.phone.watch(standing.teague, 1, () => ({ aimY: -1 }))[0]).toMatchObject({ gun: 'hand', drawn: 'n' })
    const strafing = ready()
    expect(strafing.phone.watch(strafing.teague, 1, () => ({ moveX: 1, aimX: -1 }))[0]).toMatchObject({ gun: 'hand', drawn: 'w' })
  })

  it('caught half way through the twirl by a shot: the twirl is over', () => {
    for (let k = 1; k < HOLSTER_TICKS; k++) {
      const { teague, phone } = lock3()
      const last = phone.watch(teague, CALM_TICKS + k).at(-1)!
      expect(last.gun).toBe('moving')
      expect(phone.watch(teague, 1, () => ({ attack: true, aimX: 1 }))[0].gun).toBe('hand')
    }
  })

  it('company, then a shot the tick after: the shot wins over the draw', () => {
    const { w, teague, phone } = ready()
    post(w, 'mutant', 15.5, 10.5)
    expect(phone.watch(teague, 2, (i) => (i === 0 ? {} : { attack: true, aimX: 1 })).map((s) => s.gun)).toEqual(['moving', 'hand'])
  })

  it('whatever a player does, a drawn gun points where the sim points it and a shot leaves a body facing it', () => {
    let shots = 0
    let turns = 0
    for (let seed = 1; seed <= 12; seed++) {
      const { w, teague, phone } = lock3()
      const rng = mulberry32(seed)
      const axis = (): number => Math.round(rng.next() * 2 - 1)
      let cmd: Partial<InputCmd> = {}
      let cooldown = 0
      for (let i = 0; i < 700; i++) {
        if (rng.next() < 0.12) {
          const moveX = axis()
          const moveY = axis()
          const loose = rng.next() < 0.1
          cmd = { moveX, moveY, aimX: loose ? axis() : moveX, aimY: loose ? axis() : moveY, attack: rng.next() < 0.03, roll: rng.next() < 0.04 }
        }
        phone.run(cmd)
        const s = phone.draw(teague)
        const fired = teague.combat!.cooldown > cooldown
        cooldown = teague.combat!.cooldown
        const rolling = teague.playerCtl!.roll !== undefined && w.tick < teague.playerCtl!.roll.untilTick
        if (fired) shots++
        if (s.drawn !== s.faces) turns++
        if (s.gun === 'hand' || rolling || fired) expect(s.drawn, `seed ${seed} tick ${s.tick}`).toBe(s.faces)
        if (fired && !rolling) expect(s.gun, `seed ${seed} tick ${s.tick}`).toBe('hand')
      }
    }
    expect(shots).toBeGreaterThan(5)
    expect(turns).toBeGreaterThan(20) // the run really did holster and turn
  })
})

describe('he turns round', () => {
  it('at the hip: east to west goes se, s, sw, two ticks each, the first on the tick he turns', () => {
    const { teague, phone } = lock3()
    quiet(phone, teague)
    const about = phone.watch(teague, 9, () => WEST)
    expect(about.map((s) => s.faces)).toEqual(Array(9).fill('w')) // the sim snaps
    expect(about.map((s) => s.drawn)).toEqual(['se', 'se', 's', 's', 'sw', 'sw', 'w', 'w', 'w'])
  })

  it('at a run too, and again on the way back', () => {
    const { teague, phone } = lock3()
    quiet(phone, teague)
    phone.watch(teague, 10, () => EAST)
    expect(phone.watch(teague, 8, () => WEST).map((s) => s.drawn)).toEqual(['se', 'se', 's', 's', 'sw', 'sw', 'w', 'w'])
    expect(phone.watch(teague, 8, () => EAST).map((s) => s.drawn)).toEqual(['sw', 'sw', 's', 's', 'se', 'se', 'e', 'e'])
  })

  it('his feet do not: only the drawing turns, the walk goes where the sim says', () => {
    const place = (on: boolean): number[] => {
      const { w, teague } = lock3()
      const phone = new Watch(w, on)
      quiet(phone, teague)
      return phone.watch(teague, 12, () => WEST).map((s) => s.x)
    }
    expect(place(true)).toEqual(place(false))
  })

  it('gun in hand he flips, as ever: it must not lag the aim', () => {
    const { teague, phone } = lock3()
    phone.watch(teague, 20)
    expect(phone.watch(teague, 3, () => WEST).map((s) => s.drawn)).toEqual(['w', 'w', 'w'])
  })

  it('company half way round: he is square to it on that tick', () => {
    const { w, teague, phone } = lock3()
    quiet(phone, teague)
    expect(phone.watch(teague, 2, () => WEST).at(-1)!.drawn).toBe('se')
    post(w, 'mutant', 5.5, 10.5)
    expect(phone.watch(teague, 1, () => WEST)[0]).toMatchObject({ drawn: 'w', gun: 'moving' })
  })

  it('creatures do not: a facing is their tell for where they strike', () => {
    const { w, teague, phone } = lock3()
    const c = post(w, 'mutant', 20.5, 5.5)
    c.status!.sleep = 1000
    quiet(phone, teague)
    c.facing = Math.PI
    phone.run()
    expect(phone.draw(c).drawn).toBe('w')
  })
})

describe('the same on every phone', () => {
  /** A night at the lock: it goes quiet, he paces, turns, a mutant walks
   * past the gap in the wall, it goes quiet once more. */
  const night = (stride: number, o: { offset?: number; frozen?: (t: number) => boolean; frames?: number } = {}): Map<number, string> => {
    const rows = walledRoom(40, 20).map((r, y) => (y > 0 && y < 19 && y !== 6 ? `${r.slice(0, 24)}#${r.slice(25)}` : r))
    const { w, teague, phone } = lock3({ rows, at: [10.5, 6.5] })
    const m = post(w, 'mutant', 30.5, 12.5)
    const out = new Map<number, string>()
    const input = (i: number): Partial<InputCmd> => {
      if (i < 90) return {}
      if (i < 260) return [EAST, WEST, { moveY: 1, aimY: 1 }, { moveX: 1, moveY: -1, aimX: 1, aimY: -1 }, EAST, {}][Math.floor((i - 90) / 17) % 6]
      return {}
    }
    for (let i = 0; i < 420; i++) {
      if (i >= 270 && i < 330) {
        m.prevPos = { ...m.pos }
        m.pos.y -= 0.15 // past the gap in the wall: in sight for ten ticks or so
      }
      phone.run(input(i))
      if (i > 0 && ((i + (o.offset ?? 0)) % stride !== 0 || o.frozen?.(i))) continue
      let s = ''
      for (let f = 0; f < (o.frames ?? 1); f++) s = phone.draw(teague).tex
      out.set(w.tick, s)
    }
    return out
  }
  const steady = night(1)

  it('the night has everything in it', () => {
    const all = [...steady.values()].join('\n')
    for (const d of ['e', 'se', 's', 'ne']) expect(all).toContain(`player.${d}.`)
    expect(all).toMatch(/ -\d/) // the hip
    expect(all).toMatch(/1\.57/) // the twirl
  })

  for (const stride of [2, 3, 5, 8]) {
    it(`a slow phone that runs ${stride} ticks a frame draws each frame the same`, () => {
      for (let offset = 0; offset < stride; offset++) {
        for (const [tick, s] of night(stride, { offset })) expect(s, `tick ${tick}, offset ${offset}`).toBe(steady.get(tick))
      }
    })
  }

  it('so does one whose picture froze on every hit, and one that draws each tick four times', () => {
    for (const [tick, s] of night(1, { frozen: (i) => i % 37 < 11 })) expect(s, `tick ${tick}`).toBe(steady.get(tick))
    expect(night(1, { frames: 4 })).toEqual(steady)
  })
})

describe('another night', () => {
  const settled = (): ReturnType<typeof lock3> => {
    const l = lock3()
    expect(quiet(l.phone, l.teague).gun).toBe('hip')
    return l
  }

  it('a rewind: the gun is out and the clock starts over, nothing remembered from the future', () => {
    const { w, teague, phone } = settled()
    w.tick -= 40
    expect(phone.draw(teague).gun).toBe('hand')
    expect(phone.watch(teague, CALM_TICKS - 1).every((s) => s.gun === 'hand')).toBe(true)
    expect(phone.watch(teague, 1)[0].gun).toBe('moving')
  })

  it('a new level object (a new run, a loaded state), at a later tick and on the same floor: the same', () => {
    const { w, teague, phone } = settled()
    phone.views.setLevel(worldFromRows(walledRoom(40, 20)).level)
    w.tick += 5
    expect(phone.draw(teague).gun).toBe('hand')
  })

  it('the next floor, where his id may be someone else: the same', () => {
    const { w, teague, phone } = settled()
    w.floor++
    teague.facing = Math.PI
    expect(phone.watch(teague, 1)[0]).toMatchObject({ gun: 'hand', drawn: 'w' })
  })

  it('a grudge dies with the floor: a mirrored warden whose id once hunted him is a stranger again', () => {
    const { w, teague, phone } = lock3()
    const warden = post(w, 'warden', 15.5, 10.5)
    delete warden.ai // what a guest holds
    const log: TickEvents[] = [
      { tick: 1, events: [{ type: 'aiGoal', entityId: warden.id, goal: 'battle', prev: 'patrol', targetId: teague.id }] },
    ]
    const views = (): Sprited => (phone.views as unknown as { views: Map<number, Sprited> }).views.get(teague.id)!
    for (let t = 1; t < 200; t++) phone.views.update(w.entities, 0.5, t, 1, log)
    expect(views().weapon).toBeDefined() // hunted: it never went away
    for (let t = 200; t < 300; t++) phone.views.update(w.entities, 0.5, t, 2, [])
    expect(views().weapon).toBeUndefined()
  })
})
