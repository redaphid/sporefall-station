// @vitest-environment happy-dom
//
// Ansel cleared three floors before anybody mentioned that he could roll.
//
// What a phone writes on its buttons, a keyboard and a controller were never told.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeEntity, type Entity } from '../game/entity'
import { coopRig } from '../app/earshotTestkit'
import { spawnPlayer } from '../game/player'
import { spawnNpc } from '../game/populate'
import { applyDamage, FLASH_TICKS } from '../game/systems/combat'
import { igniteCell } from '../game/systems/fire'
import { addItem } from '../game/systems/inventory'
import { spawnSporeBurst } from '../game/systems/spore'
import { addStatus } from '../game/systems/statusFx'
import { runTicks, walledRoom, worldFromRows } from '../game/testkit'
import type { InputCmd } from '../game/types'
import type { World } from '../game/world'
import { buttonsOf } from '../input/useKey'
import { defaultButtonMap, resetButtonMapCacheForTest, setButtonMap } from '../input/remap'
import { hudBoxes, markHudBox, stand } from './hudRoom'
import type { Box } from './locatorModel'
import { createTrickLine, trickKey, type TrickLineFrame } from './tricks'
import { crowd, createTricks, ENOUGH, loadTold, nothingTold, parseTold, PEACE_TICKS, READ_TICKS, saveTold, STAY_TICKS, trickMoment, type Moment, type Told, type Trick } from './tricksModel'

const room = (): { w: World; me: Entity } => {
  const w = worldFromRows(walledRoom(24, 14), { hostile: false })
  const me = spawnPlayer(w, 0, 4.5, 6.5)
  return { w, me }
}
/** Foes that stand where they are put. */
const foe = (w: World, x: number, y: number, archetype = 'mutant'): Entity => {
  const e = spawnNpc(w, archetype, x, y)
  e.ai = undefined
  return e
}

/** Something strikes him, by the rules: it hurts, and he goes white. */
const blow = (w: World, me: Entity, amount: number): void => {
  if (me.status!.hitFlashUntil >= w.tick + FLASH_TICKS) w.tick++ // two blows are never one
  me.health!.iframes = 0
  expect(applyDamage(w, me, amount, me.pos.x + 1, me.pos.y, 0, -1)).toBe(amount)
}

/** The screen beside the real rules: every tick is looked at once. */
const watch = (w: World, me: Entity, told: Told = nothingTold(), over: Partial<Moment> = {}) => {
  const saved: string[] = []
  const tricks = createTricks(told, (t) => saved.push(JSON.stringify(t.keys)))
  let shown = false
  const said: (Trick | undefined)[] = []
  const see = (more: Partial<Moment> = {}): Trick | undefined => {
    const say = tricks.see({ ...trickMoment(me, w.tick, w.entities, w.level), hands: 'keys', playing: true, can: () => true, shown, ...over, ...more })
    shown = say !== undefined
    if (say !== said.at(-1)) said.push(say)
    return say
  }
  const run = (ticks: number, cmd: Partial<InputCmd> = {}, more: Partial<Moment> = {}): Trick | undefined => {
    let say: Trick | undefined
    for (let i = 0; i < ticks; i++) {
      runTicks(w, new Map([[0, cmd]]), 1)
      say = see(more)
    }
    return say
  }
  see()
  return { told, saved, said, see, run, lines: () => said.filter(Boolean) }
}

describe('when each is said', () => {
  it('nobody near, nothing hurt, nothing carried: not a word', () => {
    const { w, me } = room()
    const { run, lines } = watch(w, me)
    run(900)
    expect(lines()).toEqual([])
  })

  it('a blow lands: roll. He rolls, for real, and it is never said again', () => {
    const { w, me } = room()
    const s = watch(w, me)
    blow(w, me, 9)
    expect(s.run(1)).toBe('roll')
    expect(s.run(10)).toBe('roll')
    expect(s.run(1, { roll: true, moveX: 1 })).toBeUndefined()
    expect(s.told.keys.roll).toBe(ENOUGH)
    s.run(PEACE_TICKS + 1)
    blow(w, me, 9)
    expect(s.run(1)).toBeUndefined()
    expect(s.lines()).toEqual(['roll'])
  })

  it.each(['burning', 'poisoned', 'spore'] as const)('%s eats at him, and there is no rolling through that: not a word', (kind) => {
    const { w, me } = room()
    const s = watch(w, me)
    addStatus(w, me, kind, 400)
    s.run(300)
    expect(me.health!.hp).toBeLessThan(me.health!.max - 4)
    expect(s.lines()).toEqual([])
  })

  it('nor of the fire he stands in, or a floor full of spores', () => {
    for (const lay of [igniteCell, spawnSporeBurst]) {
      const { w, me } = room()
      const s = watch(w, me)
      for (let i = 0; i < 200; i++) {
        lay(w, Math.floor(me.pos.x), Math.floor(me.pos.y))
        s.run(1)
      }
      expect(me.health!.hp).toBeLessThan(me.health!.max - 4)
      expect(s.lines()).toEqual([])
    }
  })

  it('something bites him while he burns: that still says it, then and not before', () => {
    const { w, me } = room()
    me.health!.hp = me.health!.max = 900
    const s = watch(w, me)
    addStatus(w, me, 'burning', 900)
    s.run(60)
    expect(s.lines()).toEqual([])
    spawnNpc(w, 'mutant', me.pos.x + 1.2, me.pos.y)
    let bitten = false
    for (let i = 0; i < 300 && !bitten; i++) {
      const say = s.run(1)
      bitten = me.status!.hitFlashUntil > w.tick
      expect(say).toBe(bitten ? 'roll' : undefined)
    }
    expect(bitten).toBe(true)
  })

  it('a new floor, and the flash of the last one is forgotten: nobody struck him', () => {
    const { w, me } = room()
    const s = watch(w, me)
    blow(w, me, 9)
    s.run(STAY_TICKS + PEACE_TICKS)
    const heard = s.lines().length
    me.status!.hitFlashUntil = 0
    expect(s.run(5)).toBeUndefined()
    expect(s.lines()).toHaveLength(heard)
  })

  it('a friend`s phone tells the two apart as well', async () => {
    const rig = await coopRig({ makeWorld: () => worldFromRows(walledRoom(24, 14), { hostile: false }) })
    const { world } = rig.hostSession
    const theirs = world.entities.filter((e) => e.playerCtl)[1]
    const tricks = createTricks(nothingTold(), () => {})
    const lines: (Trick | undefined)[] = []
    let hp = Infinity
    let bites = 0
    rig.guest.readers.push((view) => {
      if (!view.self) return
      if (view.self.health!.hp < hp) bites++
      hp = view.self.health!.hp
      const say = tricks.see({ ...trickMoment(view.self, view.tick, view.entities, view.level), hands: 'keys', playing: true, can: () => true, shown: lines.at(-1) !== undefined })
      if (say !== lines.at(-1)) lines.push(say)
    })
    const play = (frames: number) => rig.play({ frames, hostDraws: (i) => i % 2 === 0, guestDraws: (i) => i % 2 === 0, lag: () => 4 })
    await play(60)
    addStatus(world, theirs, 'burning', 900)
    await play(60 * 5)
    expect(bites).toBeGreaterThan(8) // seen to burn, on their own phone
    expect(lines.filter(Boolean)).toEqual([])
    theirs.health!.iframes = 0
    world.events.length = 0
    applyDamage(world, theirs, 5, 1, 1, 0, -1)
    rig.ring(...world.events.splice(0))
    await play(30)
    expect(lines.filter(Boolean)).toEqual(['roll'])
  })

  it('pressing it while no roll comes of it teaches nothing: stunned, he stays where he is', () => {
    const { w, me } = room()
    const s = watch(w, me)
    blow(w, me, 9)
    me.status = { ...me.status!, stun: 60 }
    s.run(1, { roll: true, moveX: 1 })
    expect(s.told.keys.roll).toBe(0)
    expect(s.run(5)).toBe('roll')
  })

  it('three in a heap within a throw: the grenade; two are only two', () => {
    const { w, me } = room()
    const s = watch(w, me)
    foe(w, 8.5, 6.5)
    foe(w, 9.2, 6.5)
    expect(s.run(5)).toBeUndefined()
    foe(w, 8.5, 7.2)
    expect(s.run(1)).toBe('grenade')
    expect(s.run(1, { special: true, aimX: 1 })).toBeUndefined()
    expect(s.told.keys).toEqual({ roll: 0, grenade: ENOUGH, throw: 0 })
  })

  it('not while the grenade is still on its way back', () => {
    const { w, me } = room()
    const s = watch(w, me)
    for (const [x, y] of [[8.5, 6.5], [9.2, 6.5], [8.5, 7.2]]) foe(w, x, y)
    me.playerCtl!.abilityCooldown = 100
    const told = nothingTold()
    const late = watch(w, me, told)
    expect(late.run(90)).toBeUndefined()
    expect(late.run(20)).toBe('grenade')
    expect(s.lines()).toEqual([])
  })

  it('something new to throw: how to throw it. The last one flies, and that was that', () => {
    const { w, me } = room()
    const s = watch(w, me)
    addItem(me.loadout!.inventory, 'grenade', 1)
    expect(s.run(1)).toBe('throw')
    expect(s.run(1, { throwItem: true, aimX: 1 })).toBeUndefined()
    expect(s.told.keys.throw).toBe(ENOUGH)
  })

  it('robbed of the lot, he has thrown nothing', () => {
    const { w, me } = room()
    addItem(me.loadout!.inventory, 'grenade', 3)
    const s = watch(w, me)
    me.loadout!.inventory = me.loadout!.inventory.filter((i) => i.itemId !== 'grenade')
    s.run(3)
    expect(s.told.keys.throw).toBe(0)
  })

  it('carried from before, it waits for company worth it', () => {
    const { w, me } = room()
    addItem(me.loadout!.inventory, 'grenade', 2)
    const s = watch(w, me)
    expect(s.run(200)).toBeUndefined()
    foe(w, 8.5, 6.5)
    foe(w, 9.2, 6.5)
    expect(s.run(1)).toBe('throw')
  })

  it('one at a time: what helps you now comes first, and then there is peace', () => {
    const { w, me } = room()
    const s = watch(w, me)
    for (const [x, y] of [[8.5, 6.5], [9.2, 6.5], [8.5, 7.2]]) foe(w, x, y)
    blow(w, me, 9)
    expect(s.run(1)).toBe('roll')
    s.run(1, { roll: true, moveY: 1 })
    expect(s.run(PEACE_TICKS - 1)).toBeUndefined()
    me.pos = { x: 4.5, y: 6.5 }
    expect(s.run(2)).toBe('grenade')
  })
})

describe('how long, and how often', () => {
  const sore = () => {
    const { w, me } = room()
    const s = watch(w, me)
    return { ...s, hurt: () => void (blow(w, me, 5)), me }
  }

  it('stays long enough to be read though the pain has gone, then goes, and has been said once', () => {
    const s = sore()
    s.hurt()
    let up = 0
    for (let i = 0; i < 400; i++) if (s.run(1)) up++
    expect(up).toBeGreaterThanOrEqual(READ_TICKS)
    expect(up).toBeLessThanOrEqual(STAY_TICKS)
    expect(s.told.keys.roll).toBe(1)
    expect(s.saved).toHaveLength(1)
  })

  it('the three have run apart: it stays until it can have been read', () => {
    const { w, me } = room()
    const s = watch(w, me)
    const three = ([[8.5, 6.5], [9.2, 6.5], [8.5, 7.2]] as const).map(([x, y]) => foe(w, x, y))
    expect(s.run(5)).toBe('grenade')
    for (const [i, e] of three.entries()) e.pos = { x: 20, y: 2 + i * 4 }
    let up = 5
    while (s.run(1)) up++
    expect(up).toBe(READ_TICKS)
    expect(s.told.keys.grenade).toBe(1)
  })

  it('goes after a while even if he is hit all the time', () => {
    const s = sore()
    let up = 0
    for (let i = 0; i < STAY_TICKS + 60; i++) {
      if (i % 40 === 0) {
        s.me.health!.hp = 120
        s.see()
        s.hurt()
      }
      if (s.run(1)) up++
    }
    expect(up).toBe(STAY_TICKS)
  })

  it('said five times to somebody who never tries: they have heard', () => {
    const s = sore()
    for (let i = 0; i < 9; i++) {
      s.me.health!.hp = 100
      s.see()
      s.hurt()
      s.run(PEACE_TICKS + STAY_TICKS)
    }
    expect(s.lines()).toHaveLength(ENOUGH)
    expect(s.told.keys.roll).toBe(ENOUGH)
  })

  it('a line that found no room was not said: it comes again, uncounted', () => {
    const { w, me } = room()
    const s = watch(w, me, nothingTold(), { shown: false })
    for (let i = 0; i < 8; i++) {
      me.health!.hp = 100
      s.see()
      blow(w, me, 5)
      expect(s.run(1)).toBe('roll')
      s.run(200)
    }
    expect(s.told.keys.roll).toBe(0)
  })

  it.each([
    ['a controller with no button for it', { can: (t: Trick) => t !== 'roll' }],
    ['thumbs', { hands: undefined }],
    ['the pause card, or down on the floor', { playing: false }],
  ])('not to %s', (_who, more) => {
    const { w, me } = room()
    const s = watch(w, me, nothingTold(), more)
    blow(w, me, 9)
    s.run(100)
    expect(s.lines()).toEqual([])
    expect(s.saved).toEqual([])
  })

  it('gone the moment the cards come, and getting up again is no grenade thrown', () => {
    const s = sore()
    s.hurt()
    expect(s.run(5)).toBe('roll')
    expect(s.run(1, {}, { playing: false })).toBeUndefined()
    s.me.playerCtl!.abilityCooldown = 240 // interaction.ts, recover: down, and helped up
    s.me.health!.hp = 40
    s.run(5)
    expect(s.told.keys).toEqual(nothingTold().keys)
  })

  it('a new run, or a tab that was away: nothing follows from before', () => {
    const { w, me } = room()
    const s = watch(w, me)
    blow(w, me, 50)
    s.see({ tick: w.tick + 500 })
    expect(s.see({ tick: w.tick + 501 })).toBeUndefined()
    blow(w, me, 5)
    s.see({ tick: 1 })
    expect(s.see({ tick: 2 })).toBeUndefined()
    blow(w, me, 5)
    expect(s.see({ tick: 3 })).toBe('roll') // nor is the old run's quiet kept
    s.see({ tick: 500 })
    expect(s.see({ tick: 501 })).toBeUndefined()
    blow(w, me, 5)
    expect(s.see({ tick: 502 })).toBe('roll')
  })

  it('the quiet after a line is not kept for the next run', () => {
    const { w, me } = room()
    const s = watch(w, me)
    blow(w, me, 9)
    s.run(READ_TICKS + 60)
    blow(w, me, 9)
    expect(s.run(1)).toBeUndefined() // still quiet
    s.see({ tick: 1 })
    blow(w, me, 9)
    expect(s.see({ tick: 2 })).toBe('roll')
  })

  it('what the keyboard has done the controller has not', () => {
    const { w, me } = room()
    const told = nothingTold()
    told.keys.roll = ENOUGH
    const s = watch(w, me, told, { hands: 'pad' })
    blow(w, me, 9)
    expect(s.run(1)).toBe('roll')
    s.run(1, { roll: true, moveX: 1 })
    expect(told.pad.roll).toBe(ENOUGH)
  })
})

describe('a throw worth making', () => {
  const heap: [number, number][] = [[8.5, 6.5], [9.2, 6.5], [8.5, 7.2]]
  const count = (place: (w: World, me: Entity) => void, at = heap): number => {
    const { w, me } = room()
    for (const [x, y] of at) foe(w, x, y)
    place(w, me)
    return crowd(me, w.entities, w.level)
  }
  const nothing = (): void => {}

  it('three in one blast', () => expect(count(nothing)).toBe(3))
  it('three round him, each by itself: one', () => expect(count(nothing, [[8.5, 6.5], [4.5, 11], [4.5, 2]])).toBe(1))
  it('too far to reach', () => expect(count(nothing, heap.map(([x, y]) => [x + 7, y]))).toBe(0))
  it('so close that it would take him too', () => expect(count(nothing, heap.map(([x, y]) => [x - 2.4, y]))).toBe(0))
  it.each([
    ['a friend', (w: World) => void spawnPlayer(w, 1, 8, 8)],
    ['a friend who is down', (w: World) => void (spawnPlayer(w, 1, 8, 8).playerCtl!.downed = { bleedTicks: 100, reviveProgress: 0 })],
    ['a hostage', (w: World) => void foe(w, 9, 7.5, 'scientist')],
    ['a warden who has done nothing', (w: World) => void foe(w, 9, 7.5, 'warden')],
  ])('not with %s among them', (_who, place) => expect(count(place)).toBe(0))
  it('a friend well clear of it is no reason not to', () => expect(count((w) => void spawnPlayer(w, 1, 12.5, 6.5))).toBe(3))
  it('the dead do not count', () => expect(count((w) => void (w.entities.find((e) => e.archetype === 'mutant')!.dead = true))).toBeLessThan(3))
  it('not through a wall, nor a door that is shut', () => {
    const rows = walledRoom(24, 14).map((r, y) => (y > 0 && y < 13 ? r.slice(0, 6) + r[0] + r.slice(7) : r))
    const w = worldFromRows(rows, { hostile: false })
    const me = spawnPlayer(w, 0, 4.5, 6.5)
    for (const [x, y] of heap) foe(w, x, y)
    expect(crowd(me, w.entities, w.level)).toBe(0)
    const open = room()
    for (const [x, y] of heap) foe(open.w, x, y)
    for (let y = 1; y < 13; y++) {
      const door = makeEntity('door', 'door.wood', 6.5, y + 0.5)
      door.door = { open: false, locked: false, lockLevel: 0 }
      open.w.entities.push(door)
    }
    expect(crowd(open.me, open.w.entities, open.w.level)).toBe(0)
    for (const e of open.w.entities) if (e.door) e.door.open = true
    expect(crowd(open.me, open.w.entities, open.w.level)).toBe(3)
  })
})

describe('on the screen', () => {
  const [W, H] = [960, 540]
  const cam = { x: 9, y: 5, zoom: 1, screenW: W, screenH: H, levelW: 60, levelH: 60 }
  const HIGH = 42
  let mount: HTMLElement
  let line: ReturnType<typeof createTrickLine>
  const rects = new Map<HTMLElement, Box>()
  const el = (): HTMLElement => mount.querySelector<HTMLElement>('[data-role="trick"]')!
  const frame = (f: Partial<TrickLineFrame> = {}): TrickLineFrame => ({ say: 'roll', hands: 'keys', bodies: [{ x: 9, y: 5 }], cam, ...f })
  const seen = (): string | undefined => (el().style.display === 'flex' && el().style.visibility !== 'hidden' ? el().textContent! : undefined)
  const foot = (): number => parseFloat(el().style.bottom)
  /** Something else on the screen. */
  const other = (b: Box): HTMLElement => {
    const o = document.createElement('div')
    markHudBox(o)
    rects.set(o, b)
    mount.appendChild(o)
    return o
  }
  const atFoot = (left: number, right: number, high = 60): Box => ({ left, right, top: H - high, bottom: H })

  beforeEach(() => {
    localStorage.clear()
    resetButtonMapCacheForTest()
    document.body.innerHTML = ''
    rects.clear()
    mount = document.createElement('div')
    document.body.appendChild(mount)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const b =
        rects.get(this) ??
        (this.dataset.role === 'trick-room' ? { left: 0, top: 0, right: W, bottom: H }
        : this.dataset.role === 'trick' && this.style.display !== 'none' ? { left: W / 2 - 80, right: W / 2 + 80, top: H - 26 - HIGH, bottom: H - 26 }
        : undefined)
      return b ? new DOMRect(b.left, b.top, b.right - b.left, b.bottom - b.top) : new DOMRect()
    })
    line = createTrickLine(mount)
  })
  afterEach(() => vi.restoreAllMocks())

  it('nothing to say: nothing there, for anybody else to keep clear of either', () => {
    expect(line(frame({ say: undefined }))).toBe(false)
    expect(seen()).toBeUndefined()
    expect(hudBoxes(mount)).toEqual([])
  })

  it('names the key, and what it does for you', () => {
    const says = (say: Trick, hands: 'keys' | 'pad'): string | undefined => (line(frame({ say, hands })), seen())
    expect((['roll', 'grenade', 'throw'] as const).map((t) => says(t, 'keys'))).toEqual(['Froll through it', 'SHIFTlob a grenade', 'Qthrow what you carry'])
    const map = defaultButtonMap()
    expect(says('roll', 'pad')).toBe(`${trickKey('roll', 'pad')}roll through it`)
    expect(map.roll).not.toEqual([])
  })

  it('a controller whose buttons were moved: the button it is on now, or not a word', () => {
    setButtonMap({ ...defaultButtonMap(), roll: [5], throw: [] })
    expect([trickKey('roll', 'pad'), trickKey('throw', 'pad')]).toEqual(['RB', undefined])
    expect([trickKey('roll', 'keys'), trickKey('throw', 'keys')]).toEqual(['F', 'Q'])
    expect(line(frame({ hands: 'pad' }))).toBe(true)
    expect(seen()).toContain('RB')
    expect(line(frame({ say: 'throw', hands: 'pad' }))).toBe(false)
    expect(seen()).toBeUndefined()
  })

  it('at the foot; higher when that is taken; and it does not hop back for nothing', () => {
    expect(line(frame())).toBe(true)
    expect(foot()).toBe(26)
    const cards = other(atFoot(200, 760))
    line(frame())
    expect(foot()).toBe(66)
    cards.remove()
    line(frame())
    expect(foot()).toBe(66)
    line(frame({ say: undefined }))
    line(frame())
    expect(foot()).toBe(26)
  })

  it('something beside it is not in its way', () => {
    other(atFoot(0, 380))
    other(atFoot(600, 960))
    line(frame())
    expect(foot()).toBe(26)
  })

  it('no room at any height: it holds its tongue, and says that it did', () => {
    line(frame())
    expect(hudBoxes(mount)).toHaveLength(1) // arrows and tags keep off it
    const wall = other(atFoot(300, 660, 200))
    expect(line(frame())).toBe(false)
    expect(seen()).toBeUndefined()
    expect(hudBoxes(mount)).toHaveLength(1)
    wall.remove()
    expect(line(frame())).toBe(true)
    expect(seen()).toContain('roll')
  })

  it.each([
    ['the news', () => stand(mount, 'toast', atFoot(300, 660))],
    ['somebody who is down', () => {}],
  ])('never over %s', (who, put) => {
    put()
    const down = who === 'the news' ? [] : [{ x: 9, y: 5 + (H / 2 - 30) / 32 }]
    line(frame({ bodies: [{ x: 9, y: 5 }, ...down] }))
    expect(foot()).toBeGreaterThan(26)
  })
})

describe('whose buttons', () => {
  const caps = { touch: false, coarse: false } as never
  const vis = (lastActor: 'pad' | 'touch' | null) => ({ lastActor, padJoined: lastActor === 'pad' }) as never
  it('his own controller, else the keyboard; a neighbour\'s is no help to him', () => {
    expect(buttonsOf(vis('pad'), caps, [{ slot: 0 }], 0)).toBe('pad')
    expect(buttonsOf(vis('pad'), caps, [{ slot: 1 }], 0)).toBe('keys')
    expect(buttonsOf(vis('pad'), caps, [{ slot: null }], undefined)).toBe('keys')
  })
})

describe('what this device remembers', () => {
  beforeEach(() => localStorage.clear())
  it('there and back', () => {
    const told = nothingTold()
    told.pad.throw = 3
    told.keys.roll = ENOUGH
    saveTold(told)
    expect(loadTold()).toEqual(told)
  })
  it.each([null, 7, 'x', [], {}, { v: 2, keys: { roll: 5 } }, { v: 1, keys: null, pad: 'x' }, { v: 1, keys: { roll: -1, grenade: 1.5, throw: '5' } }, { v: 1, keys: { roll: NaN } }])(
    'nonsense is nothing: %j',
    (raw) => expect(parseTold(raw)).toEqual(nothingTold()),
  )
  it('a count beyond all counting is enough', () => expect(parseTold({ v: 1, pad: { roll: 1e9 } }).pad.roll).toBe(ENOUGH))
  it('no storage at all: it starts from nothing, and does not fall over', () => {
    localStorage.setItem('sporefall.tricks', '{not json')
    expect(loadTold()).toEqual(nothingTold())
    vi.stubGlobal('localStorage', { setItem: () => { throw new Error('full') } })
    expect(() => saveTold(nothingTold())).not.toThrow()
    vi.unstubAllGlobals()
  })
})
