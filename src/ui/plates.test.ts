// @vitest-environment happy-dom
// Four on one sofa and one bar of health between them, which was Odile's. "How are you
// doing?" "How should I know?"

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RenderView } from '../app/session'
import { MODS } from '../game/data/mods'
import { makeEntity, type Entity, type ItemStack } from '../game/entity'
import { createWorld } from '../game/world'
import { playerColor, playerLabel } from '../render/playerIdentity'
import { createHud } from './hud'
import { hudBoxes, markHudBox } from './hudRoom'
import { meets, type Box } from './locatorModel'
import { createPlateReader, MOST_THINGS } from './plateModel'
import { createPlates, modWords, MOST_MODS, plateSpot, plateSpots } from './plates'

const { level } = createWorld(7, 1)
interface Of {
  hp?: number
  max?: number
  downed?: boolean
  dead?: boolean
  inventory?: ItemStack[]
  active?: number
  wait?: number
}
const player = (slot: number, { hp = 80, max = 100, downed, dead, inventory = [], active = 0, wait = 0 }: Of = {}): Entity => {
  const e = makeEntity('player', 'player', 20 + slot * 2, 20)
  e.id = 100 + slot
  e.health = { hp, max, iframes: 0 }
  if (dead) e.dead = true
  e.combat = { ...e.combat, weapon: 'coilRepeater' } as Entity['combat']
  e.loadout = { ...e.loadout, inventory, activeSlot: active } as Entity['loadout']
  e.playerCtl = { playerId: slot, cash: 12, abilityCooldown: wait, ...(downed && { downed: { bleedTicks: 690, reviveProgress: 0 } }) } as unknown as Entity['playerCtl']
  return e
}
const view = (all: Entity[], sofa: number[] | undefined, over: Partial<RenderView> = {}): RenderView =>
  ({ entities: all, events: [], tick: 1, runEpoch: 1, level, floor: 2, missionText: '', missionComplete: false, gameOver: false, alarm: 0, self: all[0], ...(sofa && { sofa }), ...over }) as unknown as RenderView

const IDS = Object.keys(MODS)
const gun = (...stacks: number[]): ItemStack => ({ itemId: 'coilRepeater', qty: 1, mods: stacks.map((n, i) => ({ id: IDS[i], stacks: n })) }) as ItemStack
const thing = (itemId: string, qty: number): ItemStack => ({ itemId, qty }) as ItemStack

describe('what a plate says', () => {
  const of = (all: Entity[], sofa: number[] | undefined, over: Partial<RenderView> = {}) => createPlateReader().of(view(all, sofa, over))

  it('is for the others on this screen, in the order of their numbers, and for nobody else', () => {
    const crew = [player(0), player(3), player(1), player(2)]
    expect(of(crew, undefined)).toEqual([])
    expect(of(crew, []).length).toBe(0)
    expect(of(crew, [3, 1]).map((p) => p.slot)).toEqual([1, 3])
  })

  it('who, how much, with what', () => {
    const [p] = of([player(0), player(1, { hp: 38, inventory: [gun(1, 2)], wait: 45 })], [1])
    expect(p).toMatchObject({ slot: 1, hp: 38, share: 0.38, little: false, purse: '12\u00a0scrip\u00a0· Grenade\u00a02s' })
    expect(p.gun).toBeTruthy()
    expect(modWords(p.mods, false)).toEqual([MODS[IDS[0]].icon, `${MODS[IDS[1]].icon}×2`])
    expect(modWords(p.mods, true)).toEqual([MODS[IDS[0]].icon, MODS[IDS[1]].icon])
    expect(p.fall).toBeUndefined()
  })

  it.each([
    [0.2, 1, true],
    [35, 35, true],
    [36, 36, false],
    [99.7, 100, false],
    [250, 250, false],
    [-5, 0, true],
  ])('%f of 100 is written %i; little: %s', (hp, written, little) => {
    const [p] = of([player(0), player(1, { hp })], [1])
    expect([p.hp, p.little]).toEqual([written, little])
    expect(p.share).toBeGreaterThanOrEqual(0)
    expect(p.share).toBeLessThanOrEqual(1)
  })

  it('nobody has health out of nothing: a bar with no length, no health at all, no gun, no bag', () => {
    const bare = player(1)
    delete (bare as Partial<Entity>).health
    delete (bare as Partial<Entity>).loadout
    delete (bare as Partial<Entity>).combat
    const [p] = of([player(0), bare], [1])
    expect(p).toMatchObject({ hp: 0, share: 0, mods: [], things: [], more: 0 })
    expect(of([player(0), player(1, { hp: 0, max: 0 })], [1])[0].share).toBe(0)
  })

  it('a gun with everything on it: as many icons as fit, and how many more', () => {
    const words = (n: number, tight = false): string[] =>
      modWords(of([player(0), player(1, { inventory: [gun(...Array.from({ length: n }, () => 1))] })], [1])[0].mods, tight)
    expect(words(MOST_MODS + 3)).toHaveLength(MOST_MODS)
    expect(words(MOST_MODS + 3).at(-1)).toBe('+4')
    expect(words(MOST_MODS)).toHaveLength(MOST_MODS)
    expect(words(MOST_MODS).at(-1)).toBe(MODS[IDS[MOST_MODS - 1]].icon)
    expect([words(MOST_MODS, true).length, words(MOST_MODS, true).at(-1)]).toEqual([MOST_MODS - 1, '+2'])
  })

  it('a mod nobody knows, or none of one, is no icon', () => {
    const odd = { ...gun(0), mods: [{ id: 'nonsense', stacks: 2 }, { id: IDS[0], stacks: 0 }] } as unknown as ItemStack
    expect(of([player(0), player(1, { inventory: [odd] })], [1])[0].mods).toEqual([])
  })

  it('what they can throw: a few, the one in the hand always, never the gun', () => {
    const bag = [gun(1), thing('grenade', 3), thing('molotov', 1), thing('bandage', 2)]
    const at = (active: number) => of([player(0), player(1, { inventory: bag, active })], [1])[0]
    expect(at(0).things.map((t) => [t.qty, t.inHand])).toEqual([[3, false], [1, false]])
    expect(at(0).more).toBe(1)
    expect(at(1).things[0].inHand).toBe(true)
    expect(at(3).things.map((t) => [t.qty, t.inHand])).toEqual([[3, false], [2, true]])
    expect(at(3).things).toHaveLength(MOST_THINGS)
  })

  it('down: what became of them; dead: the plate stays, though the world has let them go', () => {
    const reader = createPlateReader()
    const read = (all: Entity[], over: Partial<RenderView> = {}) => reader.of(view(all, [1], over))[0]
    read([player(0), player(1)])
    expect(read([player(0), player(1, { hp: 0, downed: true })]).fall).toEqual({ head: 'P2 is back up in 23s', tail: 'Sooner, if P1 gets to them' })
    expect(read([player(0), player(1, { hp: 0, dead: true })]).fall?.head).toBe('P2 is out for good')
    expect(read([player(0)]).fall?.head).toBe('P2 is out for good')
    expect(read([player(0), player(1)]).fall, 'a new floor stands them up').toBeUndefined()
  })

  it('whoever just picked up a controller has no plate until they are there, in a new run either', () => {
    const reader = createPlateReader()
    expect(reader.of(view([player(0)], [1]))).toEqual([])
    reader.of(view([player(0), player(1)], [1]))
    expect(reader.of(view([player(0)], [1]))).toHaveLength(1)
    expect(reader.of(view([player(0)], [1], { runEpoch: 2 }))).toEqual([])
  })

  it('the run is over: the card has the floor', () => expect(of([player(0), player(1)], [1], { gameOver: true })).toEqual([]))
})

describe('where a plate stands', () => {
  const TV: Box = { left: 0, top: 0, right: 1280, bottom: 720 }
  const PHONE: Box = { left: 44, top: 0, right: 696, bottom: 343 }
  const size = { w: 168, h: 90 }
  const place = (glass: Box, taken: Box[], n: number): Box[] => {
    const out: Box[] = []
    for (let i = 0; i < n; i++) {
      const at = plateSpot(glass, size, [...taken, ...out])
      if (at !== undefined) out.push(plateSpots(glass, size)[at])
    }
    return out
  }

  it.each([['a TV', TV], ['a small phone', PHONE]])('three on %s, in the corners, clear of each other, of the glass, and of player one', (_, glass) => {
    const corner: Box = { left: glass.left, top: 0, right: glass.left + 250, bottom: 140 }
    const spots = place(glass, [corner], 3)
    expect(spots).toHaveLength(3)
    spots.forEach((s, i) => {
      expect(s.left >= glass.left && s.top >= glass.top && s.right <= glass.right && s.bottom <= glass.bottom).toBe(true)
      expect(meets(s, corner)).toBe(false)
      for (const o of spots.slice(i + 1)) expect(meets(s, o)).toBe(false)
    })
    expect(spots[0].right).toBe(glass.right - 12)
    expect(spots[1].left).toBe(glass.left + 12)
  })

  it('thumbs in both bottom corners: over them, still at the side', () => {
    const thumbs: Box[] = [{ left: 0, top: 500, right: 220, bottom: 720 }, { left: 1000, top: 520, right: 1280, bottom: 720 }]
    const [s] = place(TV, thumbs, 1)
    expect(s.right <= 1000 || s.bottom <= 520).toBe(true)
    expect(thumbs.some((t) => meets(t, s))).toBe(false)
  })

  it('a hand of cards at the foot of the smallest phone, the alarm at the top: between them, whatever is in the pockets', () => {
    const glass: Box = { left: 0, top: 0, right: 568, bottom: 320 }
    const taken: Box[] = [
      { left: 102, top: 176, right: 466, bottom: 320 }, // the cards
      { left: 464, top: 50, right: 558, bottom: 78 }, // the lamps
      { left: 12, top: 8, right: 200, bottom: 222 }, // player one
    ]
    for (let h = 50; h <= 78; h += 2) {
      const at = plateSpot(glass, { w: 168, h }, taken)
      expect(at, `${h} px high`).toBeDefined()
      const s = plateSpots(glass, { w: 168, h })[at!]
      expect(taken.some((t) => meets(t, s))).toBe(false)
      expect(s.right).toBe(556)
    }
  })

  it('keeps its place when a better one comes free, and leaves it when something comes to stand there', () => {
    const [first] = plateSpots(TV, size)
    const was = plateSpot(TV, size, [first])!
    expect(was).toBeGreaterThan(0)
    expect(plateSpot(TV, size, [], was)).toBe(was)
    expect(plateSpot(TV, size, [plateSpots(TV, size)[was]], was)).toBe(0)
  })

  it('no room at all is no plate, and not one on top of the others', () => {
    expect(plateSpot(TV, size, [TV])).toBeUndefined()
    expect(plateSpot({ left: 0, top: 0, right: 300, bottom: 60 }, size, [])).toBeUndefined()
    expect(plateSpot({ left: 0, top: 0, right: 100, bottom: 60 }, size, [{ left: 0, top: 0, right: 100, bottom: 60 }])).toBeUndefined()
  })

  it('a place it had on a bigger screen is forgotten on a smaller one', () => {
    const last = plateSpots(TV, size).length - 1
    const at = plateSpot(PHONE, size, [], last)
    expect(at).toBe(0)
  })
})

describe('on the glass', () => {
  let mount: HTMLElement
  let plates: ReturnType<typeof createPlates>
  const all = (): HTMLElement[] => [...mount.querySelectorAll<HTMLElement>('[data-role="plate"]')]
  const words = (el: HTMLElement): string =>
    [...el.querySelectorAll('*')]
      .filter((e) => !e.children.length && e.textContent && ![e, e.parentElement!].some((x) => (x as HTMLElement).style.display === 'none'))
      .map((e) => e.textContent)
      .join(' | ')

  beforeEach(() => {
    document.body.innerHTML = ''
    mount = document.createElement('div')
    document.body.appendChild(mount)
    plates = createPlates(mount)
  })

  it('a plate each, named, in their own colour, with their own number', () => {
    plates.update(view([player(0), player(1, { hp: 38 }), player(2, { hp: 91 })], [1, 2]))
    expect(all().map((e) => e.dataset.slot)).toEqual(['1', '2'])
    for (const [i, hp] of [[0, '38'], [1, '91']] as const) {
      const [head] = all()[i].children as unknown as HTMLElement[]
      const [name, bar] = head.children as unknown as HTMLElement[]
      expect([name.textContent, bar.textContent]).toEqual([playerLabel(i + 1), hp])
      expect(name.style.background).toBe(playerColor(i + 1))
      expect([...bar.querySelectorAll('i')].map((x) => x.style.transform)).toEqual(Array(2).fill(`scaleX(${(Number(hp) / 100).toFixed(3)})`))
    }
  })

  it('somebody first seen on the floor has an empty bar, not a full one', () => {
    plates.update(view([player(0), player(1, { hp: 0, downed: true })], [1]))
    expect([...all()[0].querySelectorAll<HTMLElement>('.sf-bar>i')].map((x) => x.style.transform)).toEqual(['scaleX(0.000)', 'scaleX(0.000)'])
  })

  it('what was lost stays pale a moment; what comes back leaves nothing behind', () => {
    const at = (hp: number): boolean => {
      plates.update(view([player(0), player(1, { hp })], [1]))
      return mount.querySelector('.sf-bar')!.classList.contains('sf-better')
    }
    expect([90, 40, 41, 41, 30].map(at)).toEqual([true, false, true, true, false])
  })

  it('down, up, gone: the plate follows, and takes nothing with it', () => {
    const [p1, up, down] = [player(0), player(1, { inventory: [gun(1, 1), thing('grenade', 3)], active: 1 }), player(1, { hp: 0, downed: true })]
    plates.update(view([p1, up], [1]))
    const before = words(all()[0])
    expect(before).toContain('scrip')
    plates.update(view([p1, down], [1]))
    expect(words(all()[0])).toBe('P2 | P2 is back up in 23s | Sooner, if P1 gets to them')
    plates.update(view([p1, up], [1]))
    expect(words(all()[0])).toBe(before)
    plates.update(view([p1, up], []))
    expect(all()).toEqual([])
    plates.update(view([p1, up], [1]))
    expect(all().map(words)).toEqual([before])
  })

  it('what is in their hand has its own look, and there is more than there is room for', () => {
    const bag = [gun(1), thing('grenade', 3), thing('molotov', 1), thing('bandage', 2)]
    plates.update(view([player(0), player(1, { inventory: bag, active: 3 })], [1]))
    expect([...mount.querySelectorAll('.sf-things>span')].map((e) => [e.textContent!.split('\u00a0').at(-1), e.className])).toEqual([['3', ''], ['2', 'sf-hand'], ['+1', '']])
  })

  describe('laid out', () => {
    let glass: Box
    const lay = (w: number, h: number): void => {
      glass = { left: 0, top: 0, right: w, bottom: h }
    }
    const rect = (b: Box): DOMRect => ({ ...b, x: b.left, y: b.top, width: b.right - b.left, height: b.bottom - b.top }) as DOMRect
    /** A line of print is 18 high; a plate is as high as what it says. */
    const high = (el: HTMLElement): number => 18 * [...el.children].filter((c) => (c as HTMLElement).style.display !== 'none').length
    beforeEach(() => {
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(168)
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
        return high(this)
      })
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        if (this.dataset.role === 'plates') return rect(glass)
        const [left, top] = [parseFloat(this.style.left), parseFloat(this.style.top)]
        return rect({ left, top, right: left + 168, bottom: top + high(this) })
      })
    })
    afterEach(() => void vi.restoreAllMocks())
    const at = (): number[][] => all().map((e) => [parseFloat(e.style.left), parseFloat(e.style.top) + high(e)])
    const crew = (n: number): Entity[] => Array.from({ length: n }, (_, i) => player(i, { inventory: [gun(2, 1), thing('grenade', 2)] }))

    it('on a TV: right, left, and beside the right one, all on the same line, all of it said', () => {
      lay(1280, 720)
      plates.update(view(crew(4), [1, 2, 3]))
      expect(at()).toEqual([[1100, 708], [12, 708], [924, 708]])
      for (const e of all()) expect(words(e)).toContain('scrip')
    })

    it('on a phone: two have the whole of it, three or four only what a fight asks for', () => {
      lay(740, 360)
      plates.update(view(crew(2), [1]))
      expect(words(all()[0])).toContain('scrip')
      plates.update(view(crew(3), [1, 2]))
      expect(all().map(words)).toEqual(['P2 | 80 | ' + [MODS[IDS[0]].icon, MODS[IDS[1]].icon].join(' | '), 'P3 | 80 | ' + [MODS[IDS[0]].icon, MODS[IDS[1]].icon].join(' | ')])
      plates.update(view([player(0), player(1, { hp: 0, downed: true }), player(2)], [1, 2]))
      expect(words(all()[0])).toBe('P2 | P2 is back up in 23s')
      lay(1280, 720)
      plates.update(view(crew(3), [1, 2]))
      expect(words(all()[0])).toContain('scrip')
    })

    it('stands clear of what else is marked, and with no room at all is not there', () => {
      lay(1280, 720)
      const chip = mount.appendChild(document.createElement('div'))
      chip.append(document.createElement('p'))
      markHudBox(chip)
      Object.assign(chip.style, { left: '1100px', top: '690px' })
      plates.update(view(crew(2), [1]))
      expect(at()).toEqual([[12, 708]])
      chip.remove()
      plates.update(view(crew(2), [1]))
      expect(at(), 'the first place is free again: people know where to look by now').toEqual([[12, 708]])
      lay(150, 40)
      plates.update(view(crew(2), [1]))
      expect(all()[0].style.visibility).toBe('hidden')
      lay(1280, 720)
      plates.update(view(crew(2), [1]))
      expect(all()[0].style.visibility).toBe('visible')
    })

    it('looks at the page first and writes after: one layout a frame, however many play', () => {
      lay(1280, 720)
      plates.update(view(crew(4), [1, 2, 3]))
      const before = all().map((e) => e.outerHTML).join()
      const seen = new Set<string>()
      let looks = 0
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
        looks++
        seen.add(all().map((e) => e.outerHTML).join())
        return high(this)
      })
      const hurt = crew(4)
      for (const e of hurt) e.health!.hp = 7
      plates.update(view(hurt, [1, 2, 3]))
      expect([...seen]).toEqual([before])
      expect(looks).toBe(3)
      expect(all().map((e) => words(e).split(' | ')[1])).toEqual(['7', '7', '7'])
    })

    it('whoever walks behind one shines through it, and only through that one', () => {
      lay(1280, 720)
      const people = crew(3)
      const eyes = { x: 48, y: 34, zoom: 1, screenW: 1280, screenH: 720 }
      /** Their feet at this many pixels from the middle of the glass, on every zoom. */
      const stand = (e: Entity, x: number, y: number, zoom = 1): void => void Object.assign(e.pos, { x: eyes.x + x / 32 / zoom, y: eyes.y + y / 32 / zoom })
      const look = (zoom = 1): string[] => {
        plates.update(view(people, [1, 2]), { ...eyes, zoom })
        return all().map((e) => e.style.opacity)
      }
      for (const e of people) stand(e, 0, 0)
      expect(look()).toEqual(['1', '1'])
      stand(people[2], 540, 330) // P3 behind P2's, in the right corner
      expect(look()).toEqual(['0.3', '1'])
      stand(people[2], -540, 330)
      expect(look()).toEqual(['1', '0.3'])
      stand(people[2], 540, 370) // their feet are off the glass already, their head is not
      expect(look()).toEqual(['0.3', '1'])
      stand(people[2], 540, 420)
      expect(look()).toEqual(['1', '1'])
      stand(people[2], 540, 420, 2) // twice as tall
      expect(look(2)).toEqual(['0.3', '1'])
      people[2].dead = true
      expect(look(2)).toEqual(['1', '1'])
    })

    it('nobody can say where they are: as solid as ever', () => {
      lay(1280, 720)
      plates.update(view(crew(3), [1, 2]))
      expect(all().map((e) => Number(e.style.opacity || 1))).toEqual([1, 1])
    })
  })

  it('writes nothing when there is nothing new', async () => {
    const v = view([player(0), player(1, { inventory: [gun(1, 2), thing('grenade', 3)] })], [1])
    plates.update(v)
    plates.update(v)
    let writes = 0
    const watch = new MutationObserver((m) => (writes += m.length))
    watch.observe(mount, { subtree: true, childList: true, characterData: true, attributes: true })
    for (let i = 0; i < 50; i++) plates.update(v)
    await new Promise((r) => setTimeout(r, 0))
    writes += watch.takeRecords().length
    watch.disconnect()
    expect(writes).toBe(0)
  })

  it('is a box to the arrows, takes no taps, and is in nobody’s way of its own accord', () => {
    markHudBox(mount.appendChild(document.createElement('div')))
    plates.update(view([player(0), player(1)], [1]))
    const [el] = all()
    expect(el.dataset.hudBox).toBe('')
    expect(el.dataset.hudVeiled).toBe('')
    expect(hudBoxes(mount)).toBeDefined()
    expect(mount.querySelector<HTMLElement>('[data-role="plates"]')!.style.pointerEvents).toBe('none')
  })

  it('player one’s own bar has a name and a number as soon as somebody sits beside them, and not before', () => {
    const hud = createHud(mount)
    const mine = (): (string | null)[] =>
      ['whose', 'points'].map((r) => mount.querySelector<HTMLElement>(`[data-role="${r}"]`)!).map((e) => (e.style.display === 'none' ? null : e.textContent))
    hud.update(view([player(0, { hp: 61 })], undefined))
    expect(mine()).toEqual([null, null])
    hud.update(view([player(0, { hp: 61 }), player(1)], [1]))
    expect(mine()).toEqual(['P1', '61'])
    const friend = player(1)
    hud.update(view([player(0, { hp: 0, downed: true }), friend], [1], { standIn: friend }))
    expect(mine(), 'the line below says it').toEqual(['P1', ''])
    hud.update(view([player(0, { hp: 61 })], undefined))
    expect(mine()).toEqual([null, null])
  })
})
