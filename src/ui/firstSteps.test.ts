// @vitest-environment happy-dom
//
// Nobody told the new hand how to walk. The wardens did not ask.
//
// 41 of 200 runs left alone at the landing were over within a minute. Until a player
// has walked, and fired, the screen shows how. happy-dom lays nothing out, so the
// boxes here are set by hand, as measured on real phones.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HostSession } from '../app/hostSession'
import { emptyInput, type InputCmd } from '../game/types'
import { createTouch } from '../input/touch'
import { initialVisibility, stepVisibility, type TouchCaps } from '../input/stickVisibility'
import { bodyBox, createFirstSteps, restingPlace, RING, type FirstStepsFrame } from './firstSteps'
import {
  A_FEW_STEPS,
  createHands,
  createLessons,
  loadDone,
  nothingDone,
  parseDone,
  saveDone,
  TRIGGER_TICKS,
  TYPING_TICKS,
  type Glimpse,
  type Hands,
  type HandsFrame,
} from './firstStepsModel'
import { hudBoxes, markHudBox, stand } from './hudRoom'
import { meets, type Box } from './locatorModel'

const box = (left: number, top: number, right: number, bottom: number): Box => ({ left, top, right, bottom })
let now = 0
beforeEach(() => void (now = 0))
const glimpse = (g: Partial<Glimpse> = {}): Glimpse => ({
  tick: ++now,
  hands: 'thumbs',
  playing: true,
  walking: false,
  firing: false,
  x: 0,
  y: 0,
  cooldown: 0,
  ...g,
})

describe('what counts as having done it', () => {
  /** Walk `tiles` in steps of `by`, pushing the stick or not. */
  const walk = (l: ReturnType<typeof createLessons>, tiles: number, g: Partial<Glimpse> = {}, by = 0.1): void => {
    for (let x = 0; x <= tiles + 1e-9; x += by) l.see(glimpse({ walking: true, x, ...g }))
  }

  it('walked: the body crossed ground under its own thumb', () => {
    const l = createLessons()
    walk(l, A_FEW_STEPS - 0.2)
    expect(l.done.thumbs.walk).toBe(false)
    walk(l, 0.5)
    expect(l.done).toEqual({ thumbs: { walk: true, shoot: false }, keys: { walk: false, shoot: false } })
  })

  it('says so once, on the frame it happens', () => {
    const l = createLessons()
    const news: number[] = []
    for (let i = 0; i < 60; i++) if (l.see(glimpse({ walking: true, x: i * 0.1 }))) news.push(i)
    expect(news).toHaveLength(1)
  })

  it.each([
    ['knocked across the room with the stick at rest', { walking: false }],
    ['reading the cards', { playing: false }],
    ['a controller has the game', { hands: undefined }],
  ])('not walked: %s', (_why, g) => {
    const l = createLessons()
    walk(l, 20, g)
    expect(l.done).toEqual(nothingDone())
  })

  it('pushing at a wall is not walking', () => {
    const l = createLessons()
    for (let i = 0; i < 600; i++) l.see(glimpse({ walking: true, x: 4 + 0.001 * (i % 2) }))
    expect(l.done.thumbs.walk).toBe(false)
  })

  it('a hatch or a new floor is not a walk either', () => {
    const l = createLessons()
    for (let i = 0; i < 20; i++) l.see(glimpse({ walking: true, x: i * 30 }))
    expect(l.done.thumbs.walk).toBe(false)
  })

  it('ground covered while the cards were up does not count when they close', () => {
    const l = createLessons()
    l.see(glimpse({ playing: false, walking: true, x: 0 }))
    l.see(glimpse({ walking: true, x: 0.8 }))
    l.see(glimpse({ walking: true, x: 1.6 }))
    expect(l.done.thumbs.walk).toBe(false)
  })

  it('fired: the gun went off, at the first round', () => {
    const l = createLessons()
    l.see(glimpse())
    l.see(glimpse({ firing: true, cooldown: 0 }))
    expect(l.done.thumbs.shoot).toBe(false)
    expect(l.see(glimpse({ firing: true, cooldown: 12 }))).toBe(true)
    expect(l.done.thumbs.shoot).toBe(true)
  })

  it('a host knows the gun is stuck: holding the trigger while stunned is not a shot', () => {
    const l = createLessons()
    for (let i = 0; i < 600; i++) l.see(glimpse({ firing: true, cooldown: 0 }))
    expect(l.done.thumbs.shoot).toBe(false)
  })

  it('taking a card with the fire button is not a shot, whatever the gun says', () => {
    for (const cooldown of [0, undefined]) {
      const l = createLessons()
      for (let i = 0; i < 40; i++) l.see(glimpse({ playing: false, firing: true, cooldown: cooldown === undefined ? undefined : i }))
      expect(l.done).toEqual(nothingDone())
    }
  })

  it('a cooldown that rises with the thumb elsewhere is not his shot', () => {
    const l = createLessons()
    l.see(glimpse())
    l.see(glimpse({ cooldown: 30 }))
    expect(l.done.thumbs.shoot).toBe(false)
  })

  it('a guest is never told of the shot, so a held trigger will do', () => {
    const l = createLessons()
    l.see(glimpse({ cooldown: undefined }))
    for (let i = 1; i < TRIGGER_TICKS; i++) l.see(glimpse({ firing: true, cooldown: undefined }))
    expect(l.done.thumbs.shoot).toBe(false)
    l.see(glimpse({ firing: true, cooldown: undefined }))
    expect(l.done.thumbs.shoot).toBe(true)
  })

  it('a phone that draws sixty frames for every tick, or one in five, learns in the same time', () => {
    for (const per of [1 / 5, 1, 4]) {
      const l = createLessons()
      let frames = 0
      while (!l.done.thumbs.shoot && frames < 1000) l.see(glimpse({ tick: Math.floor(frames++ / per), firing: true, cooldown: undefined }))
      const ticks = (frames - 1) / per
      expect(ticks, `${per} frames a tick`).toBeGreaterThanOrEqual(TRIGGER_TICKS)
      expect(ticks, `${per} frames a tick`).toBeLessThan(TRIGGER_TICKS + 6)
    }
  })

  it('a paused game, or a world that starts over, is not time on the trigger', () => {
    const l = createLessons()
    l.see(glimpse({ tick: 5000, firing: true, cooldown: undefined }))
    for (let i = 0; i < 100; i++) l.see(glimpse({ tick: 5000, firing: true, cooldown: undefined }))
    l.see(glimpse({ tick: 3, firing: true, cooldown: undefined }))
    l.see(glimpse({ tick: 90000, firing: true, cooldown: undefined }))
    l.see(glimpse({ tick: Number.NaN, firing: true, cooldown: undefined }))
    expect(l.done.thumbs.shoot).toBe(false)
  })

  it('the phone changes hands: half a lesson does not carry over', () => {
    const l = createLessons()
    walk(l, 1.2)
    l.see(glimpse({ hands: 'keys', walking: true, x: 1.3 }))
    walk(l, 1.2)
    expect(l.done).toEqual(nothingDone())
  })

  it('keys learn for keys, thumbs for thumbs', () => {
    const l = createLessons()
    walk(l, 3, { hands: 'keys' })
    expect(l.done.keys.walk).toBe(true)
    expect(l.done.thumbs.walk).toBe(false)
  })

  it('nonsense from the world teaches nothing and breaks nothing', () => {
    const l = createLessons()
    for (const x of [Number.NaN, 0, Infinity, 0.1, -Infinity]) l.see(glimpse({ walking: true, firing: true, x, cooldown: Number.NaN }))
    expect(l.done).toEqual(nothingDone())
  })

  it('leaves the note it was given alone', () => {
    const note = nothingDone()
    walk(createLessons(note), 5)
    expect(note).toEqual(nothingDone())
  })
})

describe('the real game under the thumb', () => {
  const play = (cmd: (t: number) => Partial<InputCmd>, ticks: number, opening = false): ReturnType<typeof createLessons> => {
    let t = 0
    let now: InputCmd = emptyInput()
    const s = new HostSession(2480345442, { sample: () => (now = { ...emptyInput(), ...cmd(t) }) }, undefined, 'normal', opening)
    const l = createLessons()
    for (; t < ticks; t++) {
      s.tick()
      const me = s.world.entities.find((e) => e.playerCtl)
      if (!me) break
      l.see({
        tick: t,
        hands: 'thumbs',
        playing: !me.dead && !me.playerCtl!.draft,
        walking: Math.hypot(now.moveX, now.moveY) > 0.3,
        firing: now.attack,
        x: me.pos.x,
        y: me.pos.y,
        cooldown: me.combat?.cooldown,
      })
    }
    return l
  }

  it('a step along the landing and one round teach both, inside two seconds', () => {
    const l = play((t) => (t < 30 ? { moveY: -1, aimY: -1 } : { attack: true, aimX: 1 }), 60)
    expect(l.done.thumbs).toEqual({ walk: true, shoot: true })
  })

  it('his own first run: a grenade, a roll, a poke at the grey button. Still not shown how to walk', () => {
    const l = play((t) => ({ special: t === 60, roll: t === 200, interact: t === 260 }), 400)
    expect(l.done).toEqual(nothingDone())
  })

  it('steering the reward cards is not walking, and taking one is not a shot', () => {
    const l = play((t) => ({ moveX: t % 20 < 10 ? 1 : 0, attack: t === 45 }), 46, true)
    expect(l.done).toEqual(nothingDone())
  })
})

describe('whose hands', () => {
  const phone: TouchCaps = { touchCapable: true, coarsePrimary: true }
  const laptop: TouchCaps = { touchCapable: true, coarsePrimary: false }
  const desk: TouchCaps = { touchCapable: false, coarsePrimary: false }
  const quiet = { padJoined: false, padActivity: false, touchActivity: false }

  const idle = { touched: false, handsFree: false }
  let tick = 0
  /** One tick at a time. */
  const hold = (c: TouchCaps): ((f: Omit<HandsFrame, 'tick'>) => Hands | undefined) => {
    const hands = createHands(c)
    return (f) => hands({ tick: ++tick, ...f })
  }

  it('a phone shows thumbs, a desk keys, a touch laptop keys until it is touched', () => {
    const vis = initialVisibility()
    expect([phone, laptop, desk].map((c) => hold(c)({ vis, ...idle }))).toEqual(['thumbs', 'keys', 'keys'])
    const touched = stepVisibility(vis, { ...quiet, touchActivity: true })
    expect(hold(laptop)({ vis: touched, ...idle, touched: true })).toBe('thumbs')
  })

  it('a controller gets neither, and the thumbs come back when it is put down', () => {
    let vis = stepVisibility(initialVisibility(), { ...quiet, padJoined: true, padActivity: true })
    for (const c of [phone, laptop, desk]) expect(hold(c)({ vis, ...idle })).toBeUndefined()
    const hands = hold(phone)
    // The pad walks him about with no thumb on the glass: still not a keyboard.
    for (let i = 0; i < 200; i++) expect(hands({ vis, touched: false, handsFree: true })).toBeUndefined()
    vis = stepVisibility(vis, { ...quiet, padJoined: true })
    expect(hands({ vis, ...idle })).toBeUndefined()
    const handed = stepVisibility(vis, { ...quiet, padJoined: true, touchActivity: true })
    expect(hands({ vis: handed, ...idle, touched: true })).toBe('thumbs')
    expect(hands({ vis: stepVisibility(vis, quiet), ...idle })).toBe('thumbs')
  })

  it('a keyboard plugged into a phone gets keys, until a finger comes back', () => {
    const vis = initialVisibility()
    const hands = hold(phone)
    hands({ vis, ...idle })
    for (let i = 1; i < TYPING_TICKS; i++) expect(hands({ vis, touched: false, handsFree: true })).toBe('thumbs')
    expect(hands({ vis, touched: false, handsFree: true })).toBe('keys')
    // It does not flicker back between two keys.
    for (let i = 0; i < 300; i++) expect(hands({ vis, ...idle })).toBe('keys')
    expect(hands({ vis, ...idle, touched: true })).toBe('thumbs')
  })

  it('a controller picked up and put away again leaves no keyboard behind', () => {
    let vis = initialVisibility()
    const hands = hold(phone)
    for (let i = 0; i < 40; i++) hands({ vis, touched: false, handsFree: true })
    expect(hands({ vis, ...idle })).toBe('keys')
    vis = stepVisibility(vis, { ...quiet, padJoined: true, padActivity: true })
    expect(hands({ vis, ...idle })).toBeUndefined()
    expect(hands({ vis: stepVisibility(vis, quiet), ...idle })).toBe('thumbs')
  })

  it('counts ticks, not frames: four looks inside one tick are one', () => {
    const vis = initialVisibility()
    const hands = createHands(phone)
    for (let i = 0; i < 4 * TYPING_TICKS; i++) expect(hands({ tick: i >> 2, vis, touched: false, handsFree: true })).toBe('thumbs')
    expect(hands({ tick: TYPING_TICKS, vis, touched: false, handsFree: true })).toBe('keys')
  })

  it('a thumb lifting between two looks is not a keyboard, however often', () => {
    const vis = initialVisibility()
    const hands = hold(phone)
    for (let i = 0; i < 2000; i++) expect(hands({ vis, touched: false, handsFree: i % 8 < 5 })).toBe('thumbs')
  })
})

describe('remembered on this phone', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('comes back as it was written', () => {
    localStorage.clear()
    expect(loadDone()).toEqual(nothingDone())
    const done = { thumbs: { walk: true, shoot: false }, keys: { walk: false, shoot: true } }
    saveDone(done)
    expect(loadDone()).toEqual(done)
  })

  it.each([
    null, 0, '', 'yes', [], {}, { v: 2, thumbs: { walk: true } }, { v: 1 }, { v: 1, thumbs: null, keys: 7 },
    { v: 1, thumbs: { walk: 'true', shoot: 1 }, keys: [] },
  ])('a note that is not ours shows it again: %j', (raw) => {
    expect(parseDone(raw)).toEqual(nothingDone())
  })

  it('storage locked, full or full of rubbish: it shows again, and nothing throws', () => {
    localStorage.setItem('sporefall.firstSteps', '{oh no')
    expect(loadDone()).toEqual(nothingDone())
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('locked') },
      setItem: () => { throw new Error('full') },
    })
    expect(loadDone()).toEqual(nothingDone())
    expect(() => saveDone(nothingDone())).not.toThrow()
    vi.stubGlobal('localStorage', undefined)
    expect(loadDone()).toEqual(nothingDone())
    expect(() => saveDone(nothingDone())).not.toThrow()
  })
})

// 568x320, the smallest phone we draw for.
const [W, H] = [568, 320]
const SAFE = box(0, 0, W, H)
const BUTTONS = box(432, 112, 548, 228)
const PAUSE = box(482, 10, 558, 44)
const HUD = [box(12, 10, 172, 116), box(118, 34, 450, 57), PAUSE, BUTTONS]

describe('where a ring rests', () => {
  it('low, where the thumbs fall, on its own half and clear of the buttons', () => {
    const left = restingPlace('walk', SAFE, HUD)!
    const right = restingPlace('shoot', SAFE, HUD)!
    expect(left.right).toBeLessThan(W / 2)
    expect(right.left).toBeGreaterThan(W / 2)
    for (const r of [left, right]) {
      expect(r.right - r.left).toBe(RING)
      expect(H - r.bottom).toBeLessThan(20)
      for (const h of HUD) expect(meets(r, h)).toBe(false)
    }
    expect(meets(left, right)).toBe(false)
  })

  it('the player anywhere on the screen, on every phone: never under a ring', () => {
    for (const [w, h, inset] of [[568, 320, 0], [667, 375, 0], [740, 360, 0], [844, 390, 47], [852, 393, 59]]) {
      const safe = box(inset, 0, w - inset, h - (inset ? 21 : 0))
      const buttons = box(safe.right - 136, safe.bottom - 208, safe.right - 20, safe.bottom - 92)
      let shown = 0
      let all = 0
      for (let x = 0; x < w; x += 9)
        for (let y = 0; y < h; y += 9) {
          const me = box(x - 22, y - 54, x + 22, y + 10)
          for (const step of ['walk', 'shoot'] as const) {
            all++
            const r = restingPlace(step, safe, [buttons, me])
            if (!r) continue
            shown++
            expect(meets(r, me) || meets(r, buttons), `${step} at ${x},${y} on ${w}x${h}`).toBe(false)
            expect(r.left >= safe.left && r.right <= safe.right && r.top >= safe.top && r.bottom <= safe.bottom).toBe(true)
          }
        }
      // Hidden only while he stands where thumbs go.
      expect(shown / all, `${w}x${h}`).toBeGreaterThan(w > 600 ? 0.97 : 0.8)
    }
  })

  it('stood where the ring would be, at the edge of the map: it rests beside him, on its own half', () => {
    // 852x393, seed 3, the south-east corner: the camera stops and he walks on.
    const safe = box(0, 0, 852, 393)
    const me = box(573, 224, 618, 288)
    const r = restingPlace('shoot', safe, [box(716, 185, 832, 301), me])!
    expect(r.bottom).toBe(393 - 14)
    expect(r.right).toBeLessThan(me.left)
    expect(r.left).toBeGreaterThanOrEqual(426)
    // No such room on the smallest phone: the middle belongs to neither thumb.
    for (let x = 0; x < W; x += 3) {
      const right = restingPlace('shoot', SAFE, [box(x, 180, x + 44, 260)])
      const left = restingPlace('walk', SAFE, [box(x, 180, x + 44, 260)])
      if (right) expect(right.left).toBeGreaterThanOrEqual(W / 2)
      if (left) expect(left.right).toBeLessThanOrEqual(W / 2)
    }
  })

  it('no room, no ring', () => {
    expect(restingPlace('walk', SAFE, [SAFE])).toBeUndefined()
    expect(restingPlace('walk', box(0, 0, 200, 90), [])).toBeUndefined()
  })

  it('stays where it is while it can, and comes down once the way is clear and it must move', () => {
    const me = box(60, 240, 240, 304)
    const up = restingPlace('walk', SAFE, [me])!
    expect(up.bottom).toBeLessThan(SAFE.bottom - 14)
    expect(restingPlace('walk', SAFE, [], up)).toBe(up)
    expect(restingPlace('walk', SAFE, [box(60, 40, 104, up.top + 5)], up)!.bottom).toBe(SAFE.bottom - 14)
    // Turned the phone: a place that is no longer one of the spots is given up.
    expect(restingPlace('walk', box(0, 0, 740, 360), [], up)!.bottom).toBe(360 - 14)
  })
})

describe('on the screen', () => {
  const cam = { x: 9, y: 5, zoom: 1, screenW: W, screenH: H, levelW: 60, levelH: 60 }
  const frame = (f: Partial<FirstStepsFrame> = {}): FirstStepsFrame => ({
    hands: 'thumbs',
    playing: true,
    held: { walk: false, shoot: false },
    at: { x: 9, y: 5 },
    cam,
    ...f,
  })
  let mount: HTMLElement
  const rects = new Map<HTMLElement, Box>()
  const ring = (s: string): HTMLElement => mount.querySelector<HTMLElement>(`[data-first-step="${s}"]`)!
  const shown = (): string[] =>
    ['walk', 'shoot'].filter((s) => ring(s).style.display !== 'none').concat(
      ['walk', 'shoot'].filter((s) => {
        const keys = mount.querySelector<HTMLElement>('[data-role="first-keys"]')!
        return keys.style.display !== 'none' && keys.style.visibility !== 'hidden' && mount.querySelector<HTMLElement>(`[data-first-key="${s}"]`)!.style.display !== 'none'
      }).map((s) => `key ${s}`),
    )

  beforeEach(() => {
    document.body.innerHTML = ''
    rects.clear()
    mount = document.createElement('div')
    document.body.appendChild(mount)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const hidden = (e: HTMLElement | null): boolean => !!e && (e.style.display === 'none' || hidden(e.parentElement))
      const b =
        rects.get(this) ??
        (this.dataset.role === 'first-steps' ? SAFE
        : this.dataset.firstStep ? box(parseFloat(this.style.left), parseFloat(this.style.top), parseFloat(this.style.left) + RING, parseFloat(this.style.top) + RING)
        : this.dataset.role === 'first-keys' ? box(W / 2 - 130, H - 112, W / 2 + 130, H - 26)
        : box(0, 0, 0, 0))
      return (hidden(this) ? new DOMRect() : new DOMRect(b.left, b.top, b.right - b.left, b.bottom - b.top)) as DOMRect
    })
  })
  afterEach(() => vi.restoreAllMocks())

  it('two rings for a new pair of thumbs, each gone for good once its thing is done', () => {
    const done = nothingDone()
    const steps = createFirstSteps(mount, done)
    expect(shown()).toEqual([])
    steps.update(frame())
    expect(shown()).toEqual(['walk', 'shoot'])
    expect(ring('walk').textContent).toBe('WALK')
    expect(ring('shoot').textContent).toBe('SHOOT')
    done.thumbs.walk = true
    steps.update(frame())
    expect(shown()).toEqual(['shoot'])
    done.thumbs.shoot = true
    steps.update(frame())
    expect(shown()).toEqual([])
  })

  it('left-handed: the two rings have changed sides, also in the middle of the lesson', () => {
    const steps = createFirstSteps(mount, nothingDone())
    const middle = (s: string): number => parseFloat(ring(s).style.left) + RING / 2
    steps.update(frame())
    expect([middle('walk') < W / 2, middle('shoot') < W / 2]).toEqual([true, false])
    steps.update(frame({ leftHanded: true }))
    expect([middle('walk') < W / 2, middle('shoot') < W / 2]).toEqual([false, true])
    steps.update(frame({ leftHanded: false }))
    expect([middle('walk') < W / 2, middle('shoot') < W / 2]).toEqual([true, false])
  })

  it('for a steady picture the thumb stands where it is to go, by the same word as everything else', () => {
    const css = [...document.head.querySelectorAll('style')].map((e) => e.textContent).join('')
    expect(css).toContain('[data-steady] [data-first-step] [data-nub]{animation:none;transform:translateX(27px)}')
    expect(css, 'they may have chosen against their phone').not.toContain('prefers-reduced-motion')
  })

  it('his face on one, the gun in his hand on the other, and a bare nub where there is no picture', () => {
    const done = nothingDone()
    const steps = createFirstSteps(mount, done)
    const on = (s: string): string => ring(s).querySelector<HTMLElement>('[data-nub]')!.style.backgroundImage.replaceAll('"', '')
    const asked: string[] = []
    let gun: string | undefined = 'data:rivet'
    const picture = (s: string): string | undefined => (asked.push(s), s === 'walk' ? 'data:face' : gun)
    steps.update(frame({ picture, playing: false }))
    expect(asked, 'nothing shows: nothing to draw').toEqual([])
    steps.update(frame({ picture }))
    expect([on('walk'), on('shoot')]).toEqual(['url(data:face)', 'url(data:rivet)'])
    gun = 'data:flamer'
    steps.update(frame({ picture }))
    expect(on('shoot')).toBe('url(data:flamer)')
    gun = undefined
    done.thumbs.walk = true
    asked.length = 0
    steps.update(frame({ picture }))
    expect(on('shoot')).toBe('')
    expect(asked).toEqual(['shoot'])
  })

  it('makes way for the real stick, and comes back if the thumb lifts too soon', () => {
    const steps = createFirstSteps(mount, nothingDone())
    steps.update(frame({ held: { walk: true, shoot: false } }))
    expect(shown()).toEqual(['shoot'])
    steps.update(frame())
    expect(shown()).toEqual(['walk', 'shoot'])
  })

  it('never over cards, a menu, or a body on the floor', () => {
    const steps = createFirstSteps(mount, nothingDone())
    for (const hands of ['thumbs', 'keys'] as const) {
      steps.update(frame({ hands }))
      expect(shown()).toHaveLength(2)
      steps.update(frame({ hands, playing: false }))
      expect(shown()).toEqual([])
    }
  })

  it('keys for a keyboard, nothing for a controller, and never both at once', () => {
    const done = nothingDone()
    const steps = createFirstSteps(mount, done)
    steps.update(frame({ hands: 'keys' }))
    expect(shown()).toEqual(['key walk', 'key shoot'])
    expect(mount.querySelector('[data-first-key="walk"]')!.textContent).toBe('WASDwalk')
    done.keys.walk = true
    steps.update(frame({ hands: 'keys' }))
    expect(shown()).toEqual(['key shoot'])
    steps.update(frame({ hands: undefined }))
    expect(shown()).toEqual([])
    steps.update(frame())
    expect(shown()).toEqual(['walk', 'shoot'])
  })

  it('steps aside for the player, and for whatever the HUD puts there', () => {
    const steps = createFirstSteps(mount, nothingDone())
    // At the landing in the bottom left corner he stands where the ring would rest.
    const at = { x: 2.6, y: 8.6 }
    steps.update(frame({ at }))
    const me = bodyBox(at.x, at.y, cam)
    for (const s of shown()) {
      const r = ring(s).getBoundingClientRect()
      expect(meets(box(r.left, r.top, r.right, r.bottom), me), s).toBe(false)
    }
    // A strip of items comes up along the bottom.
    const strip = document.createElement('div')
    markHudBox(strip)
    mount.appendChild(strip)
    rects.set(strip, box(200, 283, 400, 308))
    steps.update(frame())
    expect(ring('shoot').getBoundingClientRect().bottom).toBeLessThanOrEqual(283)
    expect(shown()).toEqual(['walk', 'shoot'])
  })

  it('gives way to an announcement, and is back when the words have gone', () => {
    const steps = createFirstSteps(mount, nothingDone())
    for (const [hands, said, left] of [
      ['thumbs', box(131, 232, 437, 254), []],
      ['thumbs', box(290, 232, 437, 254), ['walk']],
      ['keys', box(131, 232, 437, 254), []],
    ] as const) {
      steps.update(frame({ hands }))
      expect(shown()).toHaveLength(2)
      stand(mount, 'toast', said)
      steps.update(frame({ hands }))
      expect(shown()).toEqual(left)
      stand(mount, 'toast')
      steps.update(frame({ hands }))
      expect(shown()).toHaveLength(2)
    }
  })

  it('the keys step off him too', () => {
    const steps = createFirstSteps(mount, nothingDone())
    steps.update(frame({ hands: 'keys', at: { x: 9, y: 9 } }))
    expect(shown()).toEqual([])
    expect(hudBoxes(mount), 'out of sight, out of the way').toEqual([])
    steps.update(frame({ hands: 'keys' }))
    expect(shown()).toEqual(['key walk', 'key shoot'])
    expect(hudBoxes(mount)).toHaveLength(1)
  })

  it('tells a desk both ways to shoot: the mouse, its left button lit, or SPACE', () => {
    createFirstSteps(mount, nothingDone()).update(frame({ hands: 'keys' }))
    const shoot = mount.querySelector<HTMLElement>('[data-first-key="shoot"]')!
    expect(shoot.textContent).toBe('orSPACEpoint and shoot')
    expect(shoot.querySelectorAll('svg path[fill="#ffd76a"]')).toHaveLength(1)
  })

  it('is a HUD box to everyone else, and in nobody’s way: no part of it takes a touch', () => {
    const steps = createFirstSteps(mount, nothingDone())
    steps.update(frame())
    expect(hudBoxes(mount)).toHaveLength(2)
    expect(hudBoxes(mount, mount.querySelector<HTMLElement>('[data-role="first-steps"]')!)).toEqual([])
    for (const el of mount.querySelectorAll<HTMLElement>('[data-role="first-steps"], [data-first-step], [data-nub], [data-role="first-keys"]'))
      expect(el.style.pointerEvents).toBe('none')
  })

  it('a phone that lays nothing out yet does not trip it', () => {
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockReturnValue(new DOMRect())
    const steps = createFirstSteps(mount, nothingDone())
    expect(() => steps.update(frame())).not.toThrow()
    expect(shown()).toEqual(['walk', 'shoot'])
  })
})

describe('touch controls say which thumb is down', () => {
  it('left walks, right shoots, and a hidden control lets go of both', () => {
    document.body.innerHTML = ''
    const root = document.createElement('div')
    document.body.appendChild(root)
    const touch = createTouch(root)
    const press = (side: string, type: string, id: number): void => {
      const zone = root.querySelector<HTMLElement>(`[data-stick-zone="${side}"]`)!
      zone.dispatchEvent(new PointerEvent(type, { pointerId: id, clientX: side === 'left' ? 60 : 500, clientY: 200, bubbles: true }))
    }
    expect(touch.held()).toEqual({ walk: false, shoot: false })
    press('left', 'pointerdown', 1)
    expect(touch.held()).toEqual({ walk: true, shoot: false })
    press('right', 'pointerdown', 2)
    expect(touch.held()).toEqual({ walk: true, shoot: true })
    press('left', 'pointerup', 1)
    expect(touch.held()).toEqual({ walk: false, shoot: true })
    touch.setVisible(false)
    expect(touch.held()).toEqual({ walk: false, shoot: false })
  })
})
