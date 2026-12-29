// @vitest-environment happy-dom
//
// Three friends step off the same lift. One has already chosen and is halfway down
// the corridor; one reads every card twice, and always has. These are the words over
// that one's head.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import { STOREY_STRIDE } from '../game/levelgen/level'
import { choosingSpot, choosingText, createChoosingTag, stillChoosing } from './choosingTag'
import { hudBoxes, looseBoxes, markHudBox, stand, standsAt } from './hudRoom'
import { meets, type Box } from './locatorModel'

const HAND = { offer: ['pierce', 'frost', 'overload'], cursor: 0, until: 600, held: 0 }
const [W, H] = [740, 360]
/** Tiles are 32 px at zoom 1, and the camera stands on the player at 50,50. */
const CAM = { x: 50, y: 50, zoom: 1, screenW: W, screenH: H }
const NOBODY: ReadonlySet<number> = new Set()

const crew = (...at: [x: number, y: number][]): Entity[] =>
  at.map(([x, y], i) => {
    const e = makeEntity('player', 'player', x, y)
    e.id = i + 1
    e.playerCtl = { playerId: i } as Entity['playerCtl']
    return e
  })
const viewOf = (entities: Entity[], over: object = {}): RenderView =>
  ({ entities, self: entities[0], level: { w: 100, h: 100 }, gameOver: false, tick: 1, ...over }) as unknown as RenderView
const holds = (e: Entity): void => void (e.playerCtl!.draft = { ...HAND })

describe('stillChoosing', () => {
  const slots = (view: RenderView, local = NOBODY): number[] => stillChoosing(view, local).map((e) => e.playerCtl!.playerId)
  const three = (): [Entity, Entity, Entity] => crew([50, 50], [51, 50], [52, 50]) as [Entity, Entity, Entity]

  it('is whoever still holds a hand, and never yourself', () => {
    const [me, bram, odile] = three()
    expect(slots(viewOf([me, bram, odile]))).toEqual([])
    holds(odile)
    expect(slots(viewOf([me, bram, odile]))).toEqual([2])
    holds(bram)
    expect(slots(viewOf([me, bram, odile]))).toEqual([1, 2])
    expect(slots(viewOf([me, bram, odile], { self: odile }))).toEqual([])
  })

  it('is nobody while you hold a hand yourself: the cards have the screen', () => {
    const [me, bram, odile] = three()
    for (const e of [me, bram]) holds(e)
    expect(slots(viewOf([me, bram, odile]))).toEqual([])
    delete me.playerCtl!.draft
    expect(slots(viewOf([me, bram, odile]))).toEqual([1])
  })

  it('leaves out the friend on this very couch, whose cards you can see', () => {
    const [me, bram, odile] = three()
    for (const e of [bram, odile]) holds(e)
    expect(slots(viewOf([me, bram, odile]), new Set([0, 1]))).toEqual([2])
  })

  it('leaves out friends who are down or dead, with a hand still open: they have other troubles', () => {
    const [me, bram, odile] = three()
    for (const e of [bram, odile]) holds(e)
    bram.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 }
    odile.dead = true
    expect(slots(viewOf([me, bram, odile]))).toEqual([])
  })

  it('leaves out who said goodbye with the cards still in hand: nobody is reading those', () => {
    const [me, bram, odile] = three()
    for (const e of [bram, odile]) holds(e)
    expect(slots(viewOf([me, bram, odile], { gone: [1] }))).toEqual([2])
    expect(slots(viewOf([me, bram, odile], { gone: [1, 2] }))).toEqual([])
  })

  it('says it to somebody dead who is watching, also of the friend they watch, and not over the end', () => {
    const [me, bram, odile] = three()
    holds(bram)
    me.dead = true
    const watching = { slot: 1, pos: bram.pos, prevPos: bram.pos }
    expect(slots(viewOf([bram, odile], { self: me, watching }))).toEqual([1])
    expect(slots(viewOf([bram, odile], { self: me, watching, gameOver: true }))).toEqual([])
  })

  it('says nothing over a screen of your own: down, dead, run over, or not aboard yet', () => {
    const [me, bram, odile] = three()
    holds(bram)
    const all = [me, bram, odile]
    expect(slots(viewOf(all, { gameOver: true }))).toEqual([])
    expect(slots(viewOf(all, { self: undefined }))).toEqual([])
    me.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 }
    expect(slots(viewOf(all))).toEqual([])
    delete me.playerCtl!.downed
    me.dead = true
    expect(slots(viewOf(all))).toEqual([])
  })

  it('a door that somehow holds cards is still a door', () => {
    const [me] = three()
    const door = makeEntity('door', 'door', 51, 50)
    ;(door as unknown as { draft: object }).draft = HAND
    expect(slots(viewOf([me, door]))).toEqual([])
  })
})

describe('choosingText', () => {
  it('names one, two and three, in the order of the crew', () => {
    expect(choosingText([1])).toBe('P2 is choosing a card')
    expect(choosingText([2, 1])).toBe('P2 and P3 are choosing cards')
    expect(choosingText([3, 1, 2])).toBe('P2, P3 and P4 are choosing cards')
  })
})

describe('choosingSpot', () => {
  const SIZE = { w: 160, h: 26 }
  const GLASS = { screenW: W, screenH: H }
  const free = (): boolean => false
  const boxAt = ({ left, top }: { left: number; top: number }): Box => ({ left, top, right: left + SIZE.w, bottom: top + SIZE.h })
  /** A body: 20 px either side of the spot it stands on, 44 up and 16 down. */
  const covers = (b: Box, p: { x: number; y: number }): boolean => b.left < p.x + 20 && b.right > p.x - 20 && b.top < p.y + 16 && b.bottom > p.y - 44

  it('is over the head of the one it is about, in the middle', () => {
    expect(choosingSpot([{ x: 400, y: 200 }], [], SIZE, GLASS, free)).toEqual({ left: 320, top: 200 - 48 - 26 })
  })

  it('covers nobody who stands about, wherever they stand and wherever on the screen it is', () => {
    for (let x = 30; x < W - 30; x += 70)
      for (let y = 30; y < H - 30; y += 40)
        for (let dx = -110; dx <= 110; dx += 22)
          for (let dy = -60; dy <= 60; dy += 12) {
            const [about, friend] = [{ x, y }, { x: x + dx, y: y + dy }]
            const b = boxAt(choosingSpot([about], [about, friend], SIZE, GLASS, free))
            expect(covers(b, about), `${x},${y}`).toBe(false)
            expect(covers(b, friend), `${x},${y} ${dx},${dy}`).toBe(false)
            expect(b.left >= 0 && b.right <= W, `${x},${y}`).toBe(true)
          }
  })

  it('goes under their feet when what is overhead is taken, or off the screen', () => {
    const about = [{ x: 400, y: 120 }]
    expect(choosingSpot(about, [], SIZE, GLASS, (b) => b.top < 60).top).toBe(140)
    expect(choosingSpot([{ x: 400, y: 60 }], [], SIZE, GLASS, free).top).toBe(80)
  })

  it('steps to one side of an arrow that is in the way below, as little as will do', () => {
    const about = [{ x: 400, y: 60 }]
    const arrow: Box = { left: 440, top: 90, right: 480, bottom: 130 }
    const at = choosingSpot(about, about, SIZE, GLASS, (b) => meets(b, arrow))
    expect(at.top).toBe(80)
    expect(meets(boxAt(at), arrow)).toBe(false)
    expect(440 - boxAt(at).right).toBeLessThan(12)
    expect(choosingSpot(about, about, SIZE, GLASS, (b) => meets(b, { ...arrow, left: 320, right: 360 })).left).toBeGreaterThan(360)
  })

  it('gets out from between a wide sign overhead and the way out underfoot', () => {
    const about = [{ x: 280, y: 120 }]
    const signs: Box[] = [{ left: 160, top: 30, right: 400, bottom: 56 }, { left: 220, top: 150, right: 344, bottom: 192 }]
    const at = boxAt(choosingSpot(about, about, SIZE, GLASS, (b) => signs.some((s) => meets(s, b))))
    for (const s of signs) expect(meets(at, s)).toBe(false)
    expect(covers(at, about[0])).toBe(false)
  })

  it('stays on the glass at the bottom of it, and with room nowhere is still somewhere', () => {
    const about = [{ x: 400, y: H - 10 }]
    expect(boxAt(choosingSpot(about, [], SIZE, GLASS, free)).bottom).toBeLessThan(H)
    const sign: Box = { left: 300, top: 200, right: 420, bottom: H }
    const beside = boxAt(choosingSpot(about, [], SIZE, GLASS, (b) => meets(b, sign)))
    expect(beside.bottom, 'to the side, not under the edge').toBeLessThan(H)
    expect(meets(beside, sign)).toBe(false)
    expect(choosingSpot([{ x: 400, y: 200 }], [], SIZE, GLASS, () => true)).toEqual({ left: 320, top: 220 })
  })

  // Cleo's first look at the station, on the smallest glass there is, stage px. Odile and
  // Bram choose; the ring that says WALK is under their feet and the lift is to their right.
  const SMALL = { screenW: 568, screenH: 320 }
  const LINE = { w: 207, h: 26 }
  const CLEO = { x: 129, y: 160 }
  const [ODILE, BRAM] = [{ x: 161, y: 128 }, { x: 161, y: 160 }]
  const SEEN: Box[] = (
    [[12, 10, 174, 96], [174, 34, 394, 57], [234, 62, 333, 80], [464, 50, 558, 79], [482, 10, 558, 44], [430, 110, 548, 228], [28, 196, 138, 306], [312, 196, 422, 306], [247, 148, 365, 190]] as const
  ).map(([left, top, right, bottom]) => ({ left, top, right, bottom }))
  const small = (at: { left: number; top: number }): Box => ({ ...at, right: at.left + LINE.w, bottom: at.top + LINE.h })

  it('with no room over their heads or under their feet, stands beside them, and not on the ring that says WALK', () => {
    const at = small(choosingSpot([ODILE, BRAM], [CLEO, ODILE, BRAM], LINE, SMALL, (b) => SEEN.some((s) => meets(s, b))))
    for (const s of SEEN) expect(meets(at, s), JSON.stringify([at, s])).toBe(false)
    for (const p of [CLEO, ODILE, BRAM]) expect(covers(at, p)).toBe(false)
    expect(at.left - ODILE.x, 'within reach of them').toBeLessThan(40)
  })

  it('on a television with room nowhere, does not go looking behind the sofa', () => {
    let asked = 0
    const full = (): boolean => (asked++, true)
    const at = choosingSpot([{ x: 960, y: 500 }], [], LINE, { screenW: 1920, screenH: 1080 }, full)
    expect(at.top).toBe(520)
    expect(asked, 'on every frame').toBeLessThan(2000)
  })

  it('keeps its place over a head that is half a pixel further down', () => {
    for (let y = 200; y < 201; y += 0.1) expect(choosingSpot([{ x: 400, y }], [{ x: 400, y }], SIZE, GLASS, free).top).toBe(Math.round(y - 48 - 26))
  })

  it('never covers a thing or a body while there is a place where it would not', () => {
    // A small sum in place of a die: the same thousand rooms on every machine.
    let n = 7
    const roll = (below: number): number => (n = (n * 48271) % 2147483647) % below
    let tight = 0
    for (let room = 0; room < 1000; room++) {
      const who = Array.from({ length: 1 + roll(3) }, () => ({ x: 20 + roll(528), y: 48 + roll(250) }))
      const things: Box[] = Array.from({ length: 4 + roll(24) }, () => {
        const [left, top] = [roll(520), roll(300)]
        return { left, top, right: left + 30 + roll(180), bottom: top + 16 + roll(90) }
      })
      const taken = (b: Box): boolean => things.some((s) => meets(s, b))
      const clear = (b: Box): boolean => b.left >= 0 && b.top >= 0 && b.right <= 568 && b.bottom <= 320 && !taken(b) && !who.some((p) => covers(b, p))
      const about = who.slice(0, 1 + roll(who.length))
      if (clear(small(choosingSpot(about, who, LINE, SMALL, taken)))) continue
      // It found nothing. So nothing in reach of them is with room to spare on every side.
      tight++
      const [x, y] = (['x', 'y'] as const).map((k) => about.reduce((sum, p) => sum + p[k], 0) / about.length)
      for (let left = 6; left + LINE.w <= 562; left += 6)
        for (let top = 6; top + LINE.h <= 314; top += 6) {
          if (Math.abs(left + LINE.w / 2 - x) > 280 || Math.abs(top + LINE.h / 2 - y) > 150) continue
          const roomy = { left: left - 12, top: top - 12, right: left + LINE.w + 12, bottom: top + LINE.h + 12 }
          expect(clear(roomy), `room ${room}: ${left},${top} was free`).toBe(false)
        }
    }
    expect(tight, 'and some rooms are full').toBeGreaterThan(50)
    expect(tight).toBeLessThan(900)
  })

  it('does not climb over a friend at the far end of the room', () => {
    expect(choosingSpot([{ x: 400, y: 300 }], [{ x: 400, y: 90 }], SIZE, GLASS, free).top).toBe(300 - 48 - 26)
  })
})

describe('the words on the screen', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    document.body.replaceChildren()
  })
  const stage = () => {
    const mount = document.createElement('div')
    document.body.appendChild(mount)
    const tag = createChoosingTag(mount)
    const el = mount.querySelector<HTMLElement>('[data-role="choosing-tag"]')!
    Object.defineProperty(el, 'offsetWidth', { value: 160 })
    Object.defineProperty(el, 'offsetHeight', { value: 26 })
    return { mount, tag, el, up: (): string | undefined => (el.style.opacity === '1' ? el.textContent! : undefined) }
  }

  it('come up over the friend, follow them, and go when the card is taken', () => {
    const { tag, el, up } = stage()
    const [me, bram] = crew([50, 50], [53, 50]) as [Entity, Entity]
    tag.update(viewOf([me, bram]), NOBODY, CAM)
    expect(up()).toBeUndefined()
    holds(bram)
    tag.update(viewOf([me, bram]), NOBODY, CAM)
    expect(up()).toBe('P2 is choosing a card')
    const first = el.style.transform
    tag.update(viewOf([me, bram]), NOBODY, { ...CAM, x: 51 })
    expect(el.style.transform).not.toBe(first)
    delete bram.playerCtl!.draft
    tag.update(viewOf([me, bram]), NOBODY, CAM)
    expect(up()).toBeUndefined()
  })

  it('are one line for friends who stand together, naming only those in sight', () => {
    const { tag, up } = stage()
    const all = crew([50, 50], [51, 50], [52, 51], [90, 90])
    all.slice(1).forEach(holds)
    tag.update(viewOf(all), NOBODY, CAM)
    expect(up()).toBe('P2 and P3 are choosing cards')
  })

  it('give way to a menu, and to news in the middle of the screen, then come back', () => {
    const { mount, tag, up } = stage()
    const all = crew([50, 50], [51, 50]) as [Entity, Entity]
    holds(all[1])
    tag.update(viewOf(all), NOBODY, CAM)
    expect(up()).toBeDefined()
    tag.update(viewOf(all), NOBODY, undefined)
    expect(up()).toBeUndefined()
    stand(mount, 'banner', { left: 0, top: 0, right: W, bottom: H })
    tag.update(viewOf(all), NOBODY, CAM)
    expect(up()).toBeUndefined()
    stand(mount, 'banner')
    tag.update(viewOf(all), NOBODY, CAM)
    expect(up()).toBeDefined()
  })

  it('keep off the HUD and the goal', () => {
    const { mount, tag, el } = stage()
    const all = crew([50, 50], [51, 50]) as [Entity, Entity]
    holds(all[1])
    const topOf = (): number => Number(/,(-?\d+)px/.exec(el.style.transform)![1])
    tag.update(viewOf(all), NOBODY, CAM)
    const over = topOf()
    stand(mount, 'goal', { left: 0, top: 0, right: W, bottom: over + 10 })
    tag.update(viewOf(all), NOBODY, CAM)
    const under = topOf()
    expect(under).toBeGreaterThan(over + 40)
    stand(mount, 'goal')
    tag.update(viewOf(all), NOBODY, CAM)
    expect(topOf()).toBe(over)
    const chip = document.createElement('div')
    markHudBox(chip)
    chip.getBoundingClientRect = () => ({ left: 0, top: 0, right: W, bottom: over + 10, width: W, height: over + 10 }) as DOMRect
    mount.appendChild(chip)
    expect(hudBoxes(mount)).toHaveLength(1)
    tag.update(viewOf(all), NOBODY, CAM)
    expect(topOf()).toBe(under)
  })

  it('say nothing of a friend on another deck, or nowhere at all', () => {
    const { tag, up } = stage()
    const all = crew([50, 50], [51, 50]) as [Entity, Entity]
    holds(all[1])
    const [me, bram] = all
    me.pos.x = bram.pos.x = 30
    const level = { w: 2 * STOREY_STRIDE, h: 100, storeys: [{ slot: 0, z: 0 }, { slot: 1, z: 1 }] }
    const cam = { ...CAM, x: 30 }
    tag.update(viewOf(all, { level }), NOBODY, cam)
    expect(up()).toBeDefined()
    bram.pos.x += STOREY_STRIDE // one deck up, right overhead
    tag.update(viewOf(all, { level }), NOBODY, cam)
    expect(up()).toBeUndefined()
    bram.pos.x = Number.NaN
    tag.update(viewOf(all), NOBODY, CAM)
    expect(up()).toBeUndefined()
  })

  it('say where they stand, for the arrows, and that they have gone', () => {
    const { mount, tag } = stage()
    const all = crew([50, 50], [51, 50]) as [Entity, Entity]
    holds(all[1])
    tag.update(viewOf(all), NOBODY, CAM)
    const box = standsAt(mount, 'choosing')!
    expect([box.right - box.left, box.bottom - box.top]).toEqual([160, 26])
    tag.update(viewOf(all), NOBODY, undefined)
    expect(standsAt(mount, 'choosing')).toBeUndefined()
  })

  it('are loose print: the Use tag steps round them, the arrows do not mind', () => {
    const { mount, el, tag } = stage()
    const all = crew([50, 50], [51, 50]) as [Entity, Entity]
    el.getBoundingClientRect = () => ({ left: 1, top: 1, right: 9, bottom: 9, width: 8, height: 8 }) as DOMRect
    expect(looseBoxes(mount)).toEqual([])
    holds(all[1])
    tag.update(viewOf(all), NOBODY, CAM)
    expect(looseBoxes(mount)).toHaveLength(1)
    expect(hudBoxes(mount)).toEqual([])
  })
})
