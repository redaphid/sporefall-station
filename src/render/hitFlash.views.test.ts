// The hit flash, read off the entity layer the game draws with. It used to be a
// stranger: a big-headed white doll that stood in for whoever was struck, in a
// pose nobody had been in. These tests hold it to being the same creature, in the
// same step it was taking, with the lights turned up.
//
// Every frame of the fake pack is its own labelled texture, and a white copy is
// labelled `white:<its frame>`, so a test can read who is flashing and in what
// pose. That the copy's pixels really are white with the frame's own alpha is
// measured in a browser, on WebGL and on canvas: there is no GPU here.

import { Sprite, Texture, TextureSource, type Renderer } from 'pixi.js'
import { describe, expect, it } from 'vitest'
import { makeEntity, type Entity } from '../game/entity'
import { NPCS } from '../game/data/npcs'
import { spawnNpc } from '../game/populate'
import { spawnPlayer } from '../game/player'
import { spawnProjectile } from '../game/systems/combat'
import { arm, runTicks, walledRoom, worldFromRows } from '../game/testkit'
import { SIM_DT } from '../game/types'
import type { World } from '../game/world'
import { applyWireEntity, toWireEntity } from '../net/protocol/messages'
import { HURT_FLASH_TICKS, STATE_TICKS } from './animState'
import { HOLSTER_TICKS } from './holster'
import { CALM_TICKS } from './roomClear'
import { fakeArt, fakeSet, tank, trace, type FakeClips, type Frame } from './animTestkit'
import { ARCHETYPE_SCALE, createArt, type ArtRegistry, type FistBox, type HeldWeaponArt } from './art'
import { EntityViews } from './sprites'
import { WhiteFrames } from './whiteFrames'

const GRID = 2
const blank = (w: number, h: number, label: string, res = GRID): Texture =>
  new Texture({ source: new TextureSource({ width: w / res, height: h / res, resolution: res }), label })

/** A renderer that draws nothing, but at the right size, and counts. */
const canvasless = (): { renderer: Renderer; draws: () => number } => {
  let n = 0
  const generateTexture = (o: { frame?: { width: number; height: number }; resolution?: number }): Texture => {
    n++
    const res = o.resolution ?? 1
    return blank(Math.trunc(o.frame?.width ?? 32) * res, Math.trunc(o.frame?.height ?? 32) * res, 'drawn', res)
  }
  return { renderer: { generateTexture } as unknown as Renderer, draws: () => n }
}

const CAST = ['player', ...Object.keys(NPCS)]
/** Who draws what: the diver flinches and draws, the rest only walk. */
const CLIPS: Record<string, FakeClips> = { drowner: { hurt: 5, draw: 8 }, hivespire: { idle: 8, attack: 8 } }
const CHARS = Object.fromEntries(CAST.map((k) => [k, fakeSet(k, CLIPS[k])]))

const FIST: FistBox = { x0: 20, y0: 25, x1: 24, y1: 30, gx: 22, gy: 28 }
const VIEWS = ['s', 'se', 'e', 'ne', 'n'] as const
const heldArt = (id: string): HeldWeaponArt =>
  Object.fromEntries(
    VIEWS.map((v) => [
      v,
      {
        idle: [blank(17, 11, `${id}.${v}.idle`)],
        attack: [0, 1, 2].map((n) => blank(17, 11, `${id}.${v}.attack.${n}`)),
        grip: [3, 6] as const,
        muzzle: [14, 2] as const,
        glow: [blank(17, 11, `${id}.${v}.glow`)],
        mods: { frost: [blank(17, 11, `${id}.${v}.frost`)] },
      },
    ]),
  )

interface Stage {
  art: ArtRegistry
  views: EntityViews
  draws: () => number
}

// Every frame at the pack's real size, with a measured fist.
const FISTS = new Map<Texture, FistBox>()
const real = (t: Texture): Texture => {
  const sized = blank(96, 96, t.label!)
  FISTS.set(sized, FIST)
  return sized
}
for (const set of Object.values(CHARS))
  for (const pose of Object.values(set)) {
    pose.idle = real(pose.idle!)
    pose.step = real(pose.step!)
    for (const clip of Object.values(pose.clips ?? {})) clip.forEach((t, i) => (clip[i] = real(t)))
  }

/** `whites`: how many white copies the art holds on to between fights. */
const stage = (opts: { whites?: number } = {}): Stage => {
  const { renderer, draws } = canvasless()
  const props = {
    barrel: blank(64, 64, 'barrel'),
    generator: blank(64, 64, 'indoor-generator'),
    tv: blank(64, 64, 'tv'),
    'bulkhead-door': blank(64, 64, 'indoor-door'),
  }
  const weapons = { rivetDriver: heldArt('rivetDriver'), pressureLance: heldArt('pressureLance') }
  const art = createArt(renderer, { chars: CHARS, fists: FISTS, props, weapons, artScale: GRID }, {}, {}, true)
  if (opts.whites !== undefined) art.whites = new WhiteFrames(renderer, opts.whites)
  return { art, views: new EntityViews(art), draws }
}

const spritesOf = (s: Stage): Sprite[] => s.views.root.children.filter((c): c is Sprite => c instanceof Sprite)
const label = (s: Sprite): string => s.texture.label ?? '?'
/** The body's sprite: the first one an entity put on stage. */
const bodyOf = (s: Stage): Sprite => spritesOf(s)[0]
const plain = (l: string): string => l.replace(/^white:/, '')

const calm = { stun: 0, sleep: 0, hitFlashUntil: 0, cloakUntil: 0 }
const struck = (e: Entity, tick: number): Entity => {
  e.status = { ...(e.status ?? calm), hitFlashUntil: tick + HURT_FLASH_TICKS }
  return e
}

const body = (archetype: string, facing: number, id = 1): Entity => {
  const e = makeEntity(archetype === 'player' ? 'player' : 'npc', archetype, 5, 5)
  e.id = id
  e.facing = facing
  e.status = { ...calm }
  return e
}

const HEADINGS = Array.from({ length: 8 }, (_, i) => (i * Math.PI) / 4)

/** What a body can be caught doing. `at` readies it for `tick`. */
const DOING: Record<string, (e: Entity, tick: number) => void> = {
  standing: () => {},
  walking: (e) => {
    e.prevPos = { x: e.pos.x - 3 * SIM_DT, y: e.pos.y }
  },
  // The cooldown the attack state is read from rises on the last tick.
  'mid-swing': (e, tick) => {
    e.combat = { weapon: 'pressureLance', cooldown: tick < 99 ? 0 : 20 }
  },
  'taking aim': (e) => {
    e.combat = { weapon: 'rivetDriver', cooldown: 0 }
    e.aimShown = true
  },
  'on the floor': (e) => {
    if (e.kind === 'player') e.playerCtl = { playerId: 0, abilityCooldown: 0, cash: 0, misdeedUntilTick: 0, downed: { bleedUntil: 9999 } } as never
  },
}

/** Everything about where a sprite sits, for "same place, same size, same way
 * round". */
const pose = (s: Sprite) => ({
  size: [s.texture.orig.width, s.texture.orig.height],
  anchor: [s.anchor.x, s.anchor.y],
  scale: [s.scale.x, s.scale.y],
  rot: s.rotation,
  z: s.zIndex,
  alpha: s.alpha,
})

describe('whoever is struck flashes as themselves', () => {
  for (const archetype of CAST)
    it(`${archetype}: caught standing, walking, swinging, aiming or down, in all eight headings`, () => {
      let mirrored = 0
      for (const facing of HEADINGS)
        for (const [what, at] of Object.entries(DOING)) {
          // Twins in the same step. One of them gets hit.
          const lucky = stage()
          const unlucky = stage()
          for (const tick of [97, 98, 99, 100]) {
            const a = body(archetype, facing)
            const b = body(archetype, facing)
            at(a, tick)
            at(b, tick)
            if (tick === 100) struck(b, 99)
            lucky.views.update([a], 0, tick)
            unlucky.views.update([b], 0, tick)
          }
          const was = bodyOf(lucky)
          const is = bodyOf(unlucky)
          const why = `${archetype} ${what} at ${((facing * 180) / Math.PI).toFixed(0)}`
          // The diver draws its own flinch, so that is the frame it flashes in.
          const want = CLIPS[archetype]?.hurt ? label(was).replace(/(walk|draw|idle).*$/, 'hurt.0') : label(was)
          expect(label(is), why).toBe(`white:${want}`)
          expect(label(was), why).not.toMatch(/^white:/)
          const size = pose(is).size
          expect(size, why).toEqual([48, 48])
          expect(Math.sign(is.scale.x), why).toBe(Math.sign(was.scale.x))
          expect(Math.abs(is.scale.x), why).toBeCloseTo(ARCHETYPE_SCALE[archetype] ?? 1, 6)
          expect([is.anchor.x, is.anchor.y], why).toEqual([0.5, 1])
          if (is.scale.x < 0) mirrored++
        }
      expect(mirrored, 'the west half is the east half in a mirror').toBeGreaterThan(0)
    })

  it('a prop, a door and the station furniture flash as the art on screen, turned as they stood', () => {
    for (const [kind, archetype, indoor, want] of [
      ['interactable', 'barrel', false, 'barrel'],
      ['interactable', 'generator', true, 'indoor-generator'],
      ['interactable', 'generator', false, 'tv'],
      ['door', 'door', true, 'indoor-door'],
    ] as const) {
      const s = stage()
      s.views.setIndoor(indoor)
      const e = makeEntity(kind, archetype, 5, 5)
      e.id = 1
      e.facing = 1.1
      s.views.update([e], 0, 100)
      expect(label(bodyOf(s))).toBe(want)
      const before = pose(bodyOf(s))
      s.views.update([struck(e, 100)], 0, 101)
      expect(label(bodyOf(s))).toBe(`white:${want}`)
      expect(pose(bodyOf(s))).toEqual(before)
    }
  })

  it('a creature nobody has drawn still flashes in its own procedural shape', () => {
    const { renderer } = canvasless()
    const views = new EntityViews(createArt(renderer, {}, {}, {}, true))
    const e = body('mutant', 0)
    views.update([e], 0, 100)
    const own = (views.root.children[0] as Sprite).texture
    views.update([struck(e, 100)], 0, 101)
    expect((views.root.children[0] as Sprite).texture).not.toBe(own)
    expect((views.root.children[0] as Sprite).texture.label).toBe(`white:${own.label}`)
  })
})

describe('the flash never stops the body', () => {
  /** A mutant marching east, seen every tick; struck on the ticks `hit` names. */
  const march = (n: number, hit: (i: number) => boolean, archetype = 'mutant'): { tex: string; tick: number }[] => {
    const s = stage()
    const e = body(archetype, 0)
    const out: { tex: string; tick: number }[] = []
    for (let i = 0; i < n; i++) {
      const tick = 100 + i
      e.prevPos = { ...e.pos }
      e.pos = { x: e.pos.x + 3 * SIM_DT, y: e.pos.y }
      if (hit(i)) struck(e, tick)
      s.views.update([e], 0, tick)
      out.push({ tex: label(bodyOf(s)), tick })
    }
    return out
  }
  const untouched = march(90, () => false).map((f) => f.tex)

  it('a mutant hit mid-stride keeps step through the flash and the flinch after it', () => {
    const seen = march(90, (i) => i === 20)
    expect(seen.map((f) => plain(f.tex))).toEqual(untouched)
    expect(seen.filter((f) => f.tex.startsWith('white:')).map((f) => f.tick - 120)).toEqual([0, 1, 2])
  })

  it('under fire every single tick it is white throughout, and still walking', () => {
    const seen = march(90, (i) => i < 60)
    expect(seen.slice(0, 62).every((f) => f.tex.startsWith('white:'))).toBe(true)
    expect(seen.map((f) => plain(f.tex))).toEqual(untouched)
    expect(new Set(seen.slice(0, 48).map((f) => f.tex)).size, 'the whole walk cycle, in white').toBe(8)
    expect(seen.slice(62).some((f) => f.tex.startsWith('white:')), 'and nothing white is left behind').toBe(false)
  })

  describe('in a steady picture', () => {
    /** The ticks it was white on, struck every `every` ticks for three seconds. */
    const whites = (every: number, steady = true, ids = [1]) => {
      const s = stage()
      s.views.setSteady(steady)
      const bodies = ids.map((id) => body('mutant', 0, id))
      const out = ids.map((): number[] => [])
      for (let tick = 100; tick < 190; tick++) {
        bodies.forEach((e, i) => (tick - 100 + i * 5) % every === 0 && struck(e, tick))
        s.views.update(bodies, 0, tick)
        spritesOf(s).filter((c) => /mutant/.test(label(c))).forEach((c, i) => label(c).startsWith('white:') && out[i].push(tick - 100))
      }
      return out
    }
    /** The ticks it turned white on. */
    const starts = (on: number[]): number[] => on.filter((t) => !on.includes(t - 1))

    it('one blow is as white as ever, and so is every blow of a slow gun', () => {
      expect(whites(90)).toEqual([[0, 1, 2]])
      for (const every of [10, 12, 15, 30]) expect(whites(every)).toEqual(whites(every, false))
    })

    it.each([1, 2, 3, 4, 5, 6, 7, 8, 9])('struck every %i ticks, it turns white three times in any second and no more', (every) => {
      const [on] = whites(every)
      const at = starts(on)
      expect(at[0]).toBe(0)
      for (let t = 0; t <= 60; t++) expect(at.filter((s) => s >= t && s < t + 30).length).toBeLessThanOrEqual(3)
      expect(at.length, 'nor is it left dark').toBeGreaterThanOrEqual(5)
      expect(on.length).toBeLessThanOrEqual(3 * at.length)
    })

    it('everybody else sees every one of them, as before', () => {
      expect(starts(whites(5, false)[0])).toHaveLength(18)
      expect(whites(2, false)[0]).toHaveLength(90)
    })

    it('one body does not use up the white of another', () => {
      const [a, b] = whites(10, true, [1, 2])
      expect([a.slice(0, 3), b.slice(0, 3)]).toEqual([[0, 1, 2], [5, 6, 7]])
    })

    it('a run started over is not held to the whites of the last one', () => {
      const s = stage()
      s.views.setSteady(true)
      const e = body('mutant', 0)
      s.views.update([struck(e, 500)], 0, 500)
      const on = Array.from({ length: 90 }, (_, tick) => tick).filter((tick) => {
        s.views.update([tick % 4 ? e : struck(e, tick)], 0, tick)
        return label(bodyOf(s)).startsWith('white:')
      })
      expect(on).toEqual(whites(4)[0])
    })
  })

  it('a drawn flinch plays through the flash: hurt.0 in white, then hurt.1 in colour', () => {
    const seen = march(40, (i) => i === 10, 'drowner').slice(10, 10 + 15)
    expect(seen.map((f) => f.tex)).toEqual(
      Array.from({ length: 15 }, (_, k) => `${k < 3 ? 'white:' : ''}drowner.e.hurt.${Math.floor(k / 3)}`),
    )
  })

  it('a struck body stands still if it stood still: a flinch does not start a walk', () => {
    const s = stage()
    const e = struck(body('mutant', 0), 100)
    for (let tick = 100; tick < 100 + STATE_TICKS.hurt + 2; tick++) {
      s.views.update([e], 0, tick)
      expect(plain(label(bodyOf(s)))).toBe('mutant.e.idle')
    }
  })
})

describe('a brute hit while it is committed to a blow', () => {
  it.each([
    ['on borrowed frames', {}],
    ['with a drawn tell', { windup: 5, recover: 3 }],
  ])('%s, it flashes in the very shape it was in, wind-up to spent, in every heading', (drawn, clips) => {
    const art = () => createArt(canvasless().renderer, { chars: { brute: fakeSet('brute', clips) } }, {}, {}, true)
    for (const facing of HEADINGS) {
      const [lucky, unlucky] = [new EntityViews(art()), new EntityViews(art())]
      const [a, b] = [body('brute', facing), body('brute', facing)]
      const seen = new Set<string>()
      for (let tick = 100; tick < 154; tick++) {
        const attackShown: Entity['attackShown'] =
          tick < 122
            ? { phase: 'windup', since: 100, until: 122 }
            : tick < 128
              ? { phase: 'active', since: 122, until: 128 }
              : { phase: 'recover', since: 128, until: 154 }
        for (const e of [a, b]) e.attackShown = attackShown
        // One round every four ticks, all the way through.
        if (tick % 4 === 0) struck(b, tick)
        lucky.update([a], 0, tick)
        unlucky.update([b], 0, tick)
        const [was, is] = [lucky, unlucky].map((v) => v.root.children.find((c): c is Sprite => c instanceof Sprite)!)
        const why = `heading ${facing.toFixed(2)}, tick ${tick}, ${attackShown.phase}`
        const lit = tick % 4 < 3
        expect(label(is), why).toBe(`${lit ? 'white:' : ''}${label(was)}`)
        expect([is.rotation, is.scale.x, is.scale.y, is.position.y], why).toEqual([was.rotation, was.scale.x, was.scale.y, was.position.y])
        // Planted, it does not give ground; only the spent body rocks.
        if (attackShown.phase !== 'recover') expect(is.position.x, why).toBe(was.position.x)
        seen.add(label(was).split('.')[2])
      }
      expect(seen.has('windup'), 'the tell is on screen').toBe(drawn === 'with a drawn tell')
    }
  })
})

describe('the flash wins, and then it lets go', () => {
  const colours: [string, (e: Entity) => void][] = [
    ['burning', (e) => (e.fx = { burning: { until: 999 } })],
    ['frozen', (e) => (e.fx = { frozen: { until: 999 } })],
    ['soaked', (e) => (e.fx = { wet: { until: 999 } })],
    ['electrified', (e) => (e.fx = { electrified: { until: 999 } })],
    ['stunned', (e) => (e.status = { ...calm, stun: 50 })],
  ]
  it.each(colours)('%s: no tint on the white, and the colour is back the tick it ends', (_, ail) => {
    const s = stage()
    const e = body('mutant', 0)
    ail(e)
    s.views.update([e], 0, 100)
    const own = bodyOf(s).tint
    expect(own).not.toBe(0xffffff)
    struck(e, 100)
    for (const tick of [100, 101, 102]) {
      s.views.update([e], 0, tick)
      expect(bodyOf(s).tint, `tick ${tick}`).toBe(0xffffff)
      expect(label(bodyOf(s))).toMatch(/^white:/)
    }
    s.views.update([e], 0, 103)
    expect(bodyOf(s).tint).not.toBe(0xffffff)
    expect(label(bodyOf(s))).not.toMatch(/^white:/)
  })

  it('a cloaked body is a cloaked flash, no brighter than its owner', () => {
    const s = stage()
    const e = struck(body('player', 0), 100)
    e.status!.cloakUntil = 999
    s.views.update([e], 0, 101)
    expect(bodyOf(s).alpha).toBe(0.55)
    expect(label(bodyOf(s))).toMatch(/^white:player/)
  })
})

describe('the body dies, leaves or is replaced with the lights still on', () => {
  it('a creature killed mid-flash falls in its own colours', () => {
    const s = stage()
    const e = struck(body('mutant', Math.PI), 100)
    s.views.update([e], 0, 101)
    expect(label(bodyOf(s))).toMatch(/^white:/)
    for (let tick = 102; tick < 102 + STATE_TICKS.death; tick++) {
      s.views.update([], 0, tick)
      expect(label(bodyOf(s)), `tick ${tick}`).not.toMatch(/^white:/)
    }
  })

  it('a drone finished off while it flashes is white as a drone, then spirals down in colour', () => {
    // One rivet wounds it, the next lands `gap` ticks on. A real hit is stamped
    // before the tick counts up, so its light is on screen for two ticks.
    for (const gap of [1, 2, 3, 4]) {
      const w = worldFromRows(walledRoom(24, 14), { seed: 5 })
      const p = tank(w, 6.5, 7.5)
      const d = spawnNpc(w, 'warden', 9.5, 7.5)
      d.speed = 0
      d.health = { hp: 20, max: 20, iframes: 0 }
      const shootAt = (i: number): void => {
        if (i !== 5 && i !== 5 + gap) return
        d.health!.iframes = 0
        spawnProjectile(w, p, 14, 14, 3)
        Object.assign(w.entities.at(-1)!, { pos: { x: 9, y: 7.5 }, prevPos: { x: 8.6, y: 7.5 } })
      }
      const seen = trace({ w, focus: [d], before: shootAt, n: 60 }, fakeArt({}, {}, { warden: 'spore-drone' }), { tumble: true })[d.id]
      const alive = seen.filter((f) => !f.ghost)
      const falling = seen.filter((f) => f.ghost)
      expect(alive.filter((f) => f.tex.startsWith('white:')).length, `gap ${gap}`).toBe(Math.min(gap, 2))
      expect(new Set(seen.map((f) => plain(f.tex)))).toEqual(new Set([alive[0].tex]))
      expect(falling.length).toBeGreaterThan(40)
      expect(falling.some((f) => f.tex.startsWith('white:'))).toBe(false)
      expect(falling[0].tick).toBe(alive.at(-1)!.tick + 1)
      expect(Math.abs(falling[20].rot), 'it is spinning').toBeGreaterThan(0.5)
    }
  })

  it.each([
    ['east', 1, 0, 18.3, 5.5],
    ['west', -1, 0, 1.7, 5.5],
    ['north', 0, -1, 10.5, 1.6],
    ['south', 0, 1, 10.5, 8.4],
  ])('thrown into the %s wall mid-flash, it slams in its own colours, exactly like one that was not lit', (_, dx, dy, x, y) => {
    const kill = (lit: boolean): Frame[] => {
      const w = worldFromRows(walledRoom(20, 10), { seed: 5 })
      const p = tank(w, x - 5 * dx, y - 5 * dy)
      arm(p, 'rivetDriver')
      const m = spawnNpc(w, 'mutant', x, y)
      m.speed = 0
      Object.assign(m.health!, { max: 24, hp: 14 })
      const before = (): void => void (lit && struck(m, w.tick))
      const inputs = new Map([[0, { attack: true, aimX: dx, aimY: dy }]])
      return trace({ w, focus: [m], before, n: 140, inputs }, fakeArt({}, {}, {}, undefined, 48), { tumble: true, slam: true })[m.id]
    }
    const [lit, plainly] = [kill(true), kill(false)]
    expect(lit.filter((f) => !f.ghost).every((f) => f.tex.startsWith('white:'))).toBe(true)
    const fell = lit.filter((f) => f.ghost)
    expect(fell.length).toBeGreaterThan(20)
    expect(fell).toEqual(plainly.filter((f) => f.ghost))
    expect(fell.some((f) => f.tex.startsWith('white:'))).toBe(false)
  })

  it('the next to wear a dead one’s id is not born white', () => {
    for (const heir of ['mutant', 'brute']) {
      const s = stage()
      s.views.update([struck(body('mutant', 0), 100)], 0, 101, 1)
      s.views.update([body(heir, 0)], 0, 102, 2)
      expect(spritesOf(s).map(label)).toEqual([`${heir}.e.idle`])
    }
  })

  it('a door kicked open mid-flash shows the open door, white', () => {
    const s = stage()
    const door = makeEntity('door', 'door', 5, 5)
    door.id = 1
    door.door = { open: false, locked: false, lockLevel: 0 }
    s.views.setIndoor(true)
    s.views.update([struck(door, 100)], 0, 101)
    const shut = bodyOf(s).texture
    door.door.open = true
    s.views.update([door], 0, 102)
    expect(bodyOf(s).texture).not.toBe(shut)
    expect(label(bodyOf(s))).toMatch(/^white:/)
    s.views.update([door], 0, 103)
    expect(label(bodyOf(s))).not.toMatch(/^white:/)
  })
})

describe('what it carries flashes with it', () => {
  /** A mutant holding a modded rivet driver at heading `facing`. */
  const armed = (facing: number): Entity => {
    const e = body('mutant', facing)
    e.combat = { weapon: 'rivetDriver', cooldown: 0 }
    e.ai = { mode: 'aggro' } as Entity['ai']
    e.loadout = { inventory: [{ itemId: 'rivetDriver', qty: 1, mods: [{ id: 'frost', stacks: 1 }] }], activeSlot: 0 } as never
    return e
  }
  const held = (s: Stage): Sprite[] => spritesOf(s).filter((x) => plain(label(x)).startsWith('rivetDriver'))

  it('weapon and attachments go white in the hand they were in, and come back', () => {
    for (const facing of HEADINGS) {
      const s = stage()
      const e = armed(facing)
      s.views.update([e], 0, 100)
      const before = held(s).map((x) => ({ tex: label(x), at: [x.position.x, x.position.y], ...pose(x) }))
      expect(before.length, 'gun, frost coil, accent').toBe(3)
      // Its body flinches sideways, so measure the gun from the body.
      const grip = (st: Stage): number[] => {
        const [b, w] = [bodyOf(st), held(st)[0]]
        return [w.position.x - b.position.x, w.position.y - b.position.y]
      }
      const inHand = grip(s)
      struck(e, 100)
      for (const tick of [100, 101, 102]) {
        s.views.update([e], 0, tick)
        for (const x of held(s)) expect(label(x)).toMatch(/^white:/)
        expect(held(s).map((x) => plain(label(x)))).toEqual(before.map((b) => b.tex).filter((t) => !t.endsWith('glow')))
        expect(held(s)[0].texture.orig.width).toBe(8.5)
        grip(s).forEach((v, i) => expect(v).toBeCloseTo(inHand[i], 1))
        expect(held(s)[0].scale.x).toBe(before[0].scale[0])
      }
      s.views.update([e], 0, 103)
      expect(held(s).map(label)).toEqual(before.map((b) => b.tex))
    }
  })

  it('no coloured fist is left floating on the white', () => {
    const s = stage()
    const e = armed(0)
    s.views.update([e], 0, 100)
    const all = spritesOf(s).length
    struck(e, 100)
    s.views.update([e], 0, 101)
    for (const x of spritesOf(s)) if (x.blendMode !== 'add') expect(label(x), 'every solid piece is white').toMatch(/^white:/)
    s.views.update([e], 0, 104)
    expect(spritesOf(s)).toHaveLength(all)
  })
})

describe('caught with the gun at the hip', () => {
  /** An hour into a quiet shift: gun away, nobody about. */
  const offGuard = () => {
    const s = stage()
    const views = new EntityViews(s.art, { roomClear: true })
    const at = { ...s, views }
    const e = body('player', 0)
    e.playerCtl = { playerId: 0, abilityCooldown: 0, cash: 0, misdeedUntilTick: 0 } as never
    e.combat = { weapon: 'rivetDriver', cooldown: 0 }
    let tick = 100
    const go = (n = 1): void => {
      while (n-- > 0) views.update([e], 0, ++tick)
    }
    go()
    const armed = spritesOf(at).map(label)
    go(CALM_TICKS + HOLSTER_TICKS + 5)
    return { at, e, go, armed, tick: () => tick }
  }

  it('the gun is in the hand and both are white, on the tick of the hit', () => {
    const { at, e, go, armed, tick } = offGuard()
    const gun = armed.find((l) => l.startsWith('rivetDriver'))!
    expect(spritesOf(at).map(label)).toEqual(['player.e.idle'])
    struck(e, tick())
    go()
    expect(spritesOf(at).map(label)).toEqual(['white:player.e.idle', `white:${gun}`])
    go(HURT_FLASH_TICKS + 2)
    expect(spritesOf(at).map(label)).toEqual(armed)
  })

  it('half way through turning round, it flashes facing where it really faces', () => {
    const { at, e, go, tick } = offGuard()
    e.intent = { x: -1, y: 0 } // walking off, so this is no aim
    e.facing = Math.PI
    go(3)
    expect(label(bodyOf(at))).not.toBe('player.e.idle') // passing the camera
    struck(e, tick())
    go()
    expect(label(bodyOf(at))).toBe('white:player.e.idle')
    expect(bodyOf(at).scale.x).toBeLessThan(0)
  })
})

describe('a guest sees the same flash', () => {
  it('through a real fight, it lights up when the host does, on the frame the guest was already drawing', () => {
    const w: World = worldFromRows(walledRoom(20, 10), { seed: 5 })
    const p = spawnPlayer(w, 0, 5.5, 5.5)
    p.health!.max = p.health!.hp = 1_000_000
    arm(p, 'rivetDriver')
    const m = spawnNpc(w, 'mutant', 9.5, 5.5)
    m.health!.max = m.health!.hp = 400
    const [host, guest, unhurt] = [stage(), stage(), stage()]
    const mirror = new Map<number, Entity>()
    const bodies = (s: Stage): string[] => spritesOf(s).map(label).filter((l) => /^(white:)?(player|mutant)\./.test(l))
    const lit: boolean[] = []
    let flashes = 0
    for (let i = 0; i < 200; i++) {
      runTicks(w, new Map([[0, { attack: true, aimX: 1, aimY: 0 }]]), 1)
      const who = w.entities.filter((e) => e.ai || e.playerCtl)
      for (const e of who) {
        const next = applyWireEntity(mirror.get(e.id), toWireEntity(e, w.tick), w.tick)
        next.prevPos = { ...e.prevPos }
        next.pos = { ...e.pos }
        mirror.set(e.id, next)
      }
      const seen = who.map((e) => mirror.get(e.id)!)
      host.views.update(who, 0, w.tick)
      guest.views.update(seen, 0, w.tick)
      // The same guest, had the snapshot never said anyone was hit.
      unhurt.views.update(seen.map((e) => ({ ...e, status: e.status && { ...e.status, hitFlashUntil: 0 } })), 0, w.tick)
      const [h, g, u] = [bodies(host), bodies(guest), bodies(unhurt)]
      expect(g.map(plain), `tick ${w.tick}`).toEqual(u)
      h.forEach((l, k) => {
        const now = l.startsWith('white:')
        // The snapshot flag holds for two ticks, so a guest's flash fades one late.
        if (now || !lit[k]) expect(g[k].startsWith('white:'), `tick ${w.tick}`).toBe(now)
        lit[k] = now
        if (now) flashes++
      })
    }
    expect(flashes).toBeGreaterThan(30)
  })
})

describe('white copies are made once, and never pile up', () => {
  it('a crowd caught in the same step shares one copy, and being hit again draws nothing new', () => {
    const s = stage()
    const crowd = Array.from({ length: 20 }, (_, i) => struck(body('mutant', 0, i + 1), 100))
    const before = s.draws()
    s.views.update(crowd, 0, 101)
    const spent = s.draws() - before
    expect(s.art.whites.size).toBe(1)
    crowd.forEach((e) => struck(e, 110))
    s.views.update(crowd, 0, 105)
    s.views.update(crowd, 0, 111)
    expect(s.draws() - before).toBe(spent)
  })

  it('a long night of hits keeps its copies bounded, and never frees one on screen', () => {
    const s = stage({ whites: 8 })
    for (let i = 0; i < 400; i++) {
      const tick = 100 + i
      // Three bodies always lit, wandering through every kind and heading.
      const lit = [0, 1, 2].map((k) => struck(body(CAST[(i * 3 + k) % CAST.length], HEADINGS[(i + k) % 8], 10 + k), tick))
      s.views.update(lit, 0, tick)
      for (const x of spritesOf(s)) expect(x.texture.destroyed || x.texture.source.destroyed, `tick ${tick}`).toBe(false)
      expect(s.art.whites.size).toBeLessThanOrEqual(8 + 2 * lit.length)
    }
  })

  it('a crowd bigger than the shelf still flashes whole', () => {
    const s = stage({ whites: 2 })
    const crowd = CAST.flatMap((k, i) => HEADINGS.map((h, j) => struck(body(k, h, i * 8 + j + 1), 100)))
    for (const tick of [100, 101, 102]) {
      s.views.update(crowd, 0, tick)
      for (const x of spritesOf(s)) {
        expect(label(x)).toMatch(/^white:/)
        expect(x.texture.source.destroyed).toBe(false)
      }
    }
    for (const e of crowd) e.status = { ...calm }
    s.views.update(crowd, 0, 103)
    s.views.update(crowd, 0, 104)
    expect(s.art.whites.size).toBeLessThanOrEqual(2)
  })

  it('a theme change frees every copy, once the sprites wearing them are gone', () => {
    const s = stage()
    s.views.update([struck(body('mutant', 0), 100), struck(body('brute', 2, 2), 100)], 0, 101)
    const worn = spritesOf(s).map((x) => x.texture.source)
    s.views.refresh()
    s.art.whites.clear()
    expect(s.art.whites.size).toBe(0)
    expect(worn.every((src) => src.destroyed)).toBe(true)
    // The pack's own frames are not ours to free: the next hit lights up as well.
    s.views.update([struck(body('mutant', 0), 102)], 0, 103)
    expect(label(bodyOf(s))).toBe('white:mutant.e.idle')
    expect(bodyOf(s).texture.source.destroyed).toBe(false)
  })
})

describe('WhiteFrames copies the frame it is given, to the pixel', () => {
  it('keeps odd sizes, density and sampling: a 17x11 gun loses no column', () => {
    const { renderer } = canvasless()
    const whites = new WhiteFrames(renderer)
    const gun = blank(17, 11, 'gun')
    gun.source.scaleMode = 'nearest'
    const w = whites.of(gun)
    expect([w.source.pixelWidth, w.source.pixelHeight]).toEqual([17, 11])
    expect([w.orig.width, w.orig.height]).toEqual([gun.orig.width, gun.orig.height])
    expect(w.source.resolution).toBe(GRID)
    expect(whites.of(gun)).toBe(w)
  })
})
