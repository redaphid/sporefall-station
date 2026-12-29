// Ilse keeps a book of what was on which gun, one page back.
import { describe, expect, it } from 'vitest'
import { makeEntity, type Entity } from '../game/entity'
import { MODS, modMaxStacks, stackMod } from '../game/data/mods'
import { WEAPONS } from '../game/data/items'
import { spawnPlayer } from '../game/player'
import { weaponStack } from '../game/systems/inventory'
import { walledRoom, worldFromRows } from '../game/testkit'
import { APART_TICKS, createGunMemory } from './gunMemory'
import { buildInfoCard } from './inspectModel'
import { cardDoes, cardSums, foundWords } from './loadoutModel'

/** With the spaces that hold a sum together read as spaces. */
const plain = (line?: string): string | undefined => line?.replaceAll(/[\u00a0\u2003]/g, ' ')
type Mods = { id: string; stacks: number }[]
const on = (...ids: string[]): Mods => ids.map((id) => ({ id, stacks: 1 }))

const table = (players = 1) => {
  const w = worldFromRows(walledRoom(20, 12), { hostile: false })
  const people = Array.from({ length: players }, (_, i) => spawnPlayer(w, i, 4.5 + i * 3, 5.5))
  const memory = createGunMemory()
  let tick = 100
  let runEpoch = 1
  const put = (e: Entity, mods: Mods): void => void (weaponStack(e)!.mods = mods)
  /** One frame, so many ticks after the last. Everybody has been here for a while. */
  const look = (ticks = 1): void => memory.look({ entities: w.entities, tick: (tick += ticks), runEpoch })
  look()
  const before = (id: string, e = people[0]): Mods | undefined => memory.before(e, id)?.mods.map((m) => ({ ...m }))
  return { w, people, me: people[0], memory, put, look, before, again: () => void runEpoch++ }
}

describe('the gun before the card', () => {
  it('here, where the card and the news of it are one: what it was a frame ago', () => {
    const { me, put, look, before } = table()
    put(me, on('heavy'))
    look()
    put(me, on('heavy', 'bounce'))
    look()
    expect(before('bounce')).toEqual(on('heavy'))
  })

  it('two gems in one step on a full gun: a dud makes room for the first, and the second was found for that gun', () => {
    const { me, put, look, before } = table()
    put(me, on('pierce', 'choke', 'bounce', 'split'))
    look()
    look()
    put(me, on('pierce', 'heavy', 'bounce', 'split', 'choke', 'velocity'))
    look()
    expect(before('heavy')).toEqual(on('pierce', 'choke', 'bounce', 'split'))
    expect(before('velocity')).toEqual(on('pierce', 'heavy', 'bounce', 'split', 'choke'))
  })

  it('the rules write on the gun they were given: what is remembered is a copy, from the first look on', () => {
    const { w, me, put, memory } = table()
    put(me, on('heavy'))
    const late = createGunMemory()
    const see = (tick: number): void => [memory, late].forEach((m) => m.look({ entities: w.entities, tick, runEpoch: 1 }))
    see(101)
    expect(memory.before(me, 'heavy')!.mods, 'the first of them is told').toEqual([])
    see(102)
    stackMod(weaponStack(me)!.mods!, 'heavy', 1)
    see(103)
    for (const m of [memory, late]) expect(m.before(me, 'heavy')!.mods).toEqual(on('heavy'))
  })

  it('the gun first and the news later, up to the last tick of the wait', () => {
    for (const late of [1, 7, APART_TICKS - 1]) {
      const { me, put, look, before } = table()
      look()
      put(me, on('heavy'))
      look()
      for (let t = 0; t < late; t++) look()
      expect(before('heavy'), `${late} ticks`).toEqual([])
    }
  })

  it('the news first and the gun later: what it still is, and the letter when it comes is no news', () => {
    const { me, put, look, before } = table()
    put(me, on('heavy'))
    look()
    look(APART_TICKS)
    expect(before('heavy')).toEqual(on('heavy'))
    look(5)
    put(me, [{ id: 'heavy', stacks: 2 }])
    look()
    // The next one of the same: not mistaken for the one the letter brought.
    put(me, [{ id: 'heavy', stacks: 3 }])
    look()
    expect(before('heavy')).toEqual([{ id: 'heavy', stacks: 2 }])
  })

  it('three in one frame: each is asked about the gun the one before it left', () => {
    const { me, put, look, before } = table()
    look()
    put(me, [{ id: 'heavy', stacks: 2 }, ...on('frost')])
    look()
    expect(before('heavy')).toEqual([])
    expect(before('frost')).toEqual(on('heavy'))
    expect(before('heavy')).toEqual(on('heavy', 'frost'))
  })

  it('three told before any of them is there, then all in one letter', () => {
    const { me, put, look, before } = table()
    look()
    expect([before('heavy'), before('frost'), before('heavy')]).toEqual([[], on('heavy'), on('heavy', 'frost')])
    put(me, [{ id: 'heavy', stacks: 2 }, ...on('frost')])
    look()
    put(me, [{ id: 'heavy', stacks: 3 }, ...on('frost')])
    look()
    expect(before('heavy')).toEqual([{ id: 'heavy', stacks: 2 }, ...on('frost')])
  })

  it('one letter there, one still under way', () => {
    const { me, put, look, before } = table()
    look()
    put(me, on('heavy'))
    look()
    expect([before('heavy'), before('bounce')]).toEqual([[], on('heavy')])
  })

  it('a card from the hand is a card: asked about in its turn, it does not stand in for the found one', () => {
    const { me, put, look, before } = table()
    look()
    put(me, on('heavy')) // dealt
    look()
    expect(before('heavy')).toEqual([])
    put(me, [{ id: 'heavy', stacks: 2 }]) // found
    look()
    expect(before('heavy')).toEqual(on('heavy'))
  })

  it('the cards put in another order meanwhile: neither lost nor counted', () => {
    const { me, put, look, before } = table()
    put(me, on('heavy', 'bounce'))
    look()
    put(me, on('bounce', 'heavy'))
    look()
    put(me, on('bounce', 'heavy', 'pierce'))
    look()
    expect(before('pierce')).toEqual(on('bounce', 'heavy'))
  })

  it('an old change is forgotten: the same card long after is a new one', () => {
    const { me, put, look, before } = table()
    look()
    put(me, on('heavy')) // nobody ever told of this one
    look()
    look(APART_TICKS)
    expect(before('heavy'), 'the letter of the second is under way').toEqual(on('heavy'))
    look(APART_TICKS)
    expect(before('heavy'), 'and the first news went with nothing').toEqual(on('heavy'))
  })

  it('somebody first seen with the news of it: nobody knows, so nothing is said', () => {
    const { w, put, look, before } = table()
    const late = spawnPlayer(w, 1, 9.5, 5.5)
    put(late, on('heavy'))
    look()
    expect(before('heavy', late)).toBeUndefined()
    look()
    expect(before('heavy', late)).toEqual(on('heavy'))
  })

  it('another gun, a new run, no gun at all: what was on the old one does not count', () => {
    const { me, put, look, before, again, memory } = table()
    put(me, on('heavy'))
    look()
    weaponStack(me)!.itemId = me.combat!.weapon = 'scatterFunnel'
    put(me, on('frost'))
    look()
    expect(before('frost')).toBeUndefined()
    look()
    again()
    put(me, on('frost', 'shock'))
    look()
    expect(before('shock')).toBeUndefined()
    look()
    delete me.combat
    look()
    expect(memory.before(me, 'shock')).toBeUndefined()
  })

  it('four guns: nobody’s book is read for another', () => {
    const { people, put, look, before } = table(4)
    people.forEach((p, i) => put(p, on(...['heavy', 'bounce', 'pierce', 'frost'].slice(0, i))))
    look()
    people.forEach((p) => put(p, [...weaponStack(p)!.mods!, ...on('homing')]))
    look()
    expect(people.map((p) => before('homing', p)?.length)).toEqual([0, 1, 2, 3])
  })

  it('it only looks: neither the gun nor its list is touched, and what it hands out is its own', () => {
    const { me, put, look, memory } = table()
    put(me, Object.freeze([Object.freeze({ id: 'heavy', stacks: 1 })]) as unknown as Mods)
    look()
    look(APART_TICKS)
    const gun = memory.before(me, 'heavy')!
    ;(gun.mods as Mods).push({ id: 'frost', stacks: 1 })
    ;(gun.mods as Mods)[0].stacks = 9
    look()
    expect(weaponStack(me)!.mods).toEqual(on('heavy'))
    expect(memory.before(me, 'bounce')!.mods).toEqual([{ id: 'heavy', stacks: 2 }]) // that one is still under way
  })

  it('whatever the order of news and letters, and however many go in one: the sums come out the same', () => {
    // A small shuffle of its own, so that a failure can be run again.
    let seed = 7
    const roll = (n: number): number => (seed = (seed * 48271) % 2147483647) % n
    const ids = ['heavy', 'bounce', 'rapid', 'frost'] // the last of them no more than once
    for (let round = 0; round < 300; round++) {
      const cards = Array.from({ length: 1 + roll(5) }, () => ids[roll(ids.length)]).filter((id, i, all) => id !== 'frost' || all.indexOf(id) === i)
      const { me, put, look, before } = table()
      look()
      const want: Mods[] = []
      const guns: Mods[] = [[]]
      for (const id of cards) {
        const gun = guns.at(-1)!.map((m) => ({ ...m }))
        want.push(gun.map((m) => ({ ...m })))
        const held = gun.find((m) => m.id === id)
        if (held) held.stacks++
        else gun.push({ id, stacks: 1 })
        guns.push(gun)
      }
      let told = 0
      let there = 0
      const got: (Mods | undefined)[] = []
      while (told < cards.length || there < cards.length) {
        // Either side may be ahead, by as much as it likes.
        if (roll(2) && there < cards.length) put(me, guns[(there += 1 + roll(cards.length - there))].map((m) => ({ ...m })))
        look()
        if (roll(2) && told < cards.length) got.push(before(cards[told++]))
      }
      expect(got, `${round}: ${cards.join(' ')}`).toEqual(want)
    }
  })
})

describe('one line for what it did', () => {
  const RIVET = WEAPONS.rivetDriver
  const does = (id: string, mods: Mods = [], weapon = RIVET): string | undefined => plain(cardDoes({ weapon, mods }, id))

  it('in the words of the dealt cards, the gain before the price', () => {
    expect(does('heavy')).toBe('14 → 18 dmg ▲ 1.7 → 1.5/s ▼')
    expect(does('rapid')).toBe('1.7 → 2/s ▲')
    expect(does('bulk')).toBe('14 → 3×11 dmg ▲')
    expect(does('velocity', on('frost'))).toBe('14 → ~16.1 shot speed ▲ 1.7 → ~1.6/s ▼')
    expect(does('heavy', on('heavy'))).not.toBe(does('heavy'))
  })

  it('a line that has to fold folds between two sums, never inside one', () => {
    expect(cardDoes({ weapon: RIVET, mods: [] }, 'heavy')!.split('\u2003').map(plain)).toEqual(['14 → 18 dmg ▲', '1.7 → 1.5/s ▼'])
  })

  it('where no number moves, what it does; and behind an element, how often', () => {
    expect(does('bounce')).toBe('bounces off walls')
    expect(does('bounce', on('frost'))).toBe('bounces off walls, every 2nd shot')
    expect(does('shock', on('frost'))).toBe('zaps and stuns, every 2nd shot')
    expect(does('homing', on('bounce', 'frost', 'homing'))).toBe('172 → 344°/s turn ▲, every 2nd shot')
    expect(does('bounce', on('bounce', 'frost'))).toBe('2 → 4 bounces ▲')
  })

  it('every card has something to say on a bare gun it is any use to, and says it briefly', () => {
    for (const mod of Object.values(MODS)) {
      const moves = cardSums({ weapon: RIVET, mods: [] }, mod.id).length > 0
      expect(!!mod.brief || moves, mod.id).toBe(true)
      expect(!!mod.brief && moves, `${mod.id} says it in numbers`).toBe(false)
      if (mod.brief) expect(mod.brief, mod.id).toMatch(/^[a-z][a-z ]{8,23}$/) // a plate's line, and it follows a colon
    }
  })

  it('on every gun, behind anything: never more than two numbers, and one line of them', () => {
    for (const weapon of Object.values(WEAPONS).filter((d) => d.id !== 'fists'))
      for (const first of [undefined, ...Object.keys(MODS)])
        for (const id of Object.keys(MODS)) {
          const line = does(id, first ? on(first) : [], weapon) ?? ''
          expect((line.match(/→/g) ?? []).length, `${weapon.id} ${first} ${id}: ${line}`).toBeLessThanOrEqual(2)
          expect(line.length, line).toBeLessThanOrEqual(54)
          expect(line).not.toMatch(/undefined|NaN|\/s →| {2}/)
        }
  })

  it('the finder’s own words come first: full, no use, only a weaker gun', () => {
    const { me, put } = table()
    const gun = { weapon: WEAPONS[me.combat!.weapon], mods: [] as Mods }
    const cap = modMaxStacks('heavy')
    put(me, [{ id: 'heavy', stacks: cap }])
    expect(foundWords(me, 'heavy', true, gun)).toEqual({ what: '🪨 Heavy Rounds', but: 'MAXED' })
    put(me, on('choke'))
    const dud = foundWords(me, 'choke', false, gun)
    expect([dud.but, dud.does]).toEqual([expect.any(String), undefined])
    put(me, on('heavy'))
    expect(plain(foundWords(me, 'heavy', false, gun).does)).toBe('14 → 18 dmg ▲ 1.7 → 1.5/s ▼')
    expect(foundWords(me, 'heavy', false).does, 'nobody knows the gun').toBeUndefined()
    expect(foundWords(me, 'nonsense', false, gun).does).toBeUndefined()
  })

  it('a gem that is tapped before anybody steps on it says the same, of the gun in their hands now', () => {
    const { me, put } = table()
    const gem = (id: string): Entity => ({ ...makeEntity('pickup', `mod.${id}`, 6.5, 5.5, 0.3), pickup: { itemId: id, qty: 1 } })
    const row = (id: string, self?: Entity): string | undefined => buildInfoCard(gem(id), { self }).rows.find((r) => r.label === 'On your weapon')?.value
    const read = (id: string, self?: Entity): string | undefined => plain(row(id, self))
    expect(read('heavy', me)).toBe('14 → 18 dmg ▲ 1.7 → 1.5/s ▼')
    expect(row('heavy', me), 'folds with nothing hanging on behind').not.toContain('\u2003')
    expect(row('bounce', me)).toBe('bounces off walls')
    put(me, on('frost'))
    expect(row('bounce', me)).toBe('bounces off walls, every 2nd shot')
    put(me, [{ id: 'heavy', stacks: modMaxStacks('heavy') }])
    expect(row('heavy', me)).toBe('already maxed')
    expect(weaponStack(me)!.mods, 'it was only looked at').toHaveLength(1)
    expect(row('heavy')).toBeUndefined()
    me.combat!.weapon = 'fists'
    expect(row('heavy', me)).toBeUndefined()
  })
})
