// The hand asks you to choose, and the pause card has the numbers. Whatever a card says
// it comes to, the pause card says once it is taken, and the gun does.

import { describe, expect, it } from 'vitest'
import { WEAPONS } from '../game/data/items'
import { MODS, modMaxStacks } from '../game/data/mods'
import type { Entity, WeaponMod } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { deserializeWorld, serializeWorld } from '../game/serialize'
import { draftLoadout } from '../game/systems/draft'
import { weaponStack } from '../game/systems/inventory'
import { turnBehind } from '../game/systems/modEffect'
import { isPayloadMod, packModSwap, planPull } from '../game/systems/modSequence'
import { arm } from '../game/testkit'
import { emptyInput, SIM_RATE, type InputCmd } from '../game/types'
import { createWorld, tickWorld, type World } from '../game/world'
import { buildLoadout, cardSums, pullWords, type CardSum } from './loadoutModel'

const MOD_IDS = Object.keys(MODS)
const ELEMENTS = MOD_IDS.filter(isPayloadMod)
const m = (id: string, stacks = 1): WeaponMod => ({ id, stacks })
const said = (sums: readonly CardSum[]): string[] => sums.map((s) => `${s.from} → ${s.to}${s.unit} ${['▼', '=', '▲'][s.direction + 1]}`)

/** Somebody alone on an empty floor, with this gun. */
const alone = (gun: string, mods: readonly WeaponMod[]): { w: World; me: () => Entity } => {
  const made = createWorld(5, 1)
  made.entities.length = 0
  made.byId.clear()
  const p = spawnPlayer(made, 0, made.level.spawn.x + 0.5, made.level.spawn.y + 0.5)
  p.loadout!.inventory = []
  arm(p, gun).mods = mods.map((x) => ({ ...x }))
  const w = deserializeWorld(serializeWorld(made))
  return { w, me: () => w.entities.find((e) => e.playerCtl)! }
}
const press = (w: World, cmd: Partial<InputCmd> = {}): void => tickWorld(w, new Map([[0, { ...emptyInput(), ...cmd }]]))

/** What the pause card says at every pull of the gun's cycle. */
const pauseCard = (e: Entity): { words: Record<string, string>; total: number; rate: number }[] => {
  const stack = weaponStack(e)!
  const def = WEAPONS[stack.itemId]
  const out: ReturnType<typeof pauseCard> = []
  const was = stack.castIndex
  let at = 0
  do {
    stack.castIndex = at
    const model = buildLoadout(e)!
    const words = Object.fromEntries(model.stats.map((s) => [s.key, s.resolvedText]))
    out.push({ words: { ...words, damage: pullWords(model.pull) }, total: model.pull.reduce((n, k) => n + k.pellets * k.damage, 0), rate: parseFloat(words.fireRate) })
    at = planPull(def, stack.mods, at).plan.nextIndex
  } while (at !== 0 && out.length < 12)
  stack.castIndex = was
  return out
}

describe('what a card says is what the pause card says after it', () => {
  const GUNS: [string, string[]][] = ['rivetDriver', 'scatterFunnel', 'coilRepeater', 'cageRam'].flatMap((gun) =>
    [[], ['frost'], ['heavy', 'frost'], ['frost', 'bulk'], ['frost', 'pierce', 'shock']].map((list): [string, string[]] => [gun, list]),
  )
  it.each(GUNS)('%s with %j: every card, taken in the sim', (gun, list) => {
    for (const id of MOD_IDS) {
      const { w, me } = alone(gun, list.map((x) => m(x)))
      const before = pauseCard(me())
      const sums = cardSums(draftLoadout(me())!, id)
      me().playerCtl!.draft = { offer: [id], cursor: 0, until: w.tick + 100, held: 7 }
      press(w, { draftPick: 0 })
      expect(me().playerCtl!.draft, id).toBeUndefined()
      const after = pauseCard(me())
      // "14 → ~14" is no news.
      for (const { from, to } of sums) expect(from.replace('~', ''), id).not.toBe(to.replace('~', ''))
      for (const key of ['damage', 'fireRate', 'spread', 'speed', 'knockback']) {
        const [then, now] = [before, after].map((pulls) => [...new Set(pulls.map((p) => p.words[key]))])
        const sum = sums.find((s) => s.key === key)
        const name = `${id}, ${key}: ${then.join()} then ${now.join()}, the card ${sum ? said([sum]).join() : 'nothing'}`
        if (then.length === 1 && now.length === 1) {
          // Every shot alike: word for word.
          if (then[0] === undefined || now[0] === undefined || then[0] === now[0]) expect(sum, name).toBeUndefined()
          else expect([sum?.from, sum?.to], name).toEqual([then[0], now[0]])
          continue
        }
        if (!sum) continue
        expect([sum.from, sum.to].map((t) => t.startsWith('~')), name).toEqual([then.length > 1, now.length > 1])
        const mean = (pulls: typeof before): number =>
          key === 'damage' ? pulls.reduce((n, p) => n + p.total, 0) / pulls.length : pulls.length / pulls.reduce((n, p) => n + 1 / p.rate, 0)
        if (key !== 'damage' && key !== 'fireRate') continue
        const near = key === 'damage' ? 0.51 : 0.11
        expect(Math.abs(parseFloat(sum.to.replace('~', '')) - mean(after)), name).toBeLessThanOrEqual(near)
        expect(Math.abs(parseFloat(sum.from.replace('~', '')) - mean(before)), name).toBeLessThanOrEqual(near)
      }
    }
  })

  it('in words, on the gun everybody lands with', () => {
    const on = (id: string, ...mods: string[]): string[] => said(cardSums({ weapon: WEAPONS.rivetDriver, mods: mods.map((x) => m(x)) }, id))
    expect(on('heavy')).toEqual(['14 → 18 dmg ▲', '1.7/s → 1.5/s ▼'])
    expect(on('glassCannon')).toEqual(['14 → 28 dmg ▲', '1.7/s → 1.2/s ▼'])
    expect(on('bulk')).toEqual(['14 → 3×11 dmg ▲'])
    expect(on('velocity')).toEqual(['14 → 18.2 shot speed ▲'])
    expect(on('rapid', 'frost')).toEqual(['1.7/s → ~1.6/s ▼'])
    expect(on('heavy', 'frost', 'rapid')).toEqual(['14 → ~16 dmg ▲'])
  })

  it('less can be better: a tighter fan goes down, and the arrow up', () => {
    const [sum] = cardSums({ weapon: WEAPONS.scatterFunnel, mods: [] }, 'choke')
    expect(said([sum])).toEqual(['29° → 17° spread ▲'])
    expect(said(cardSums({ weapon: WEAPONS.scatterFunnel, mods: [] }, 'bulk'))).toContain('29° → 36° spread ▼')
  })

  it('says nothing of what no number tells, of a full gun, a spent mod, bare hands, or a mod nobody knows', () => {
    const rivet = WEAPONS.rivetDriver
    for (const id of ['pierce', 'homing', 'explosive', 'lifesteal', 'choke', 'frost']) expect(cardSums({ weapon: rivet, mods: [] }, id), id).toEqual([])
    const full = ['heavy', 'pierce', 'bounce', 'homing'].map((x) => m(x))
    for (const id of MOD_IDS.filter((x) => !full.some((f) => f.id === x))) expect(cardSums({ weapon: rivet, mods: full }, id), id).toEqual([])
    expect(cardSums({ weapon: rivet, mods: [m('rapid', modMaxStacks('rapid'))] }, 'rapid')).toEqual([])
    for (const id of MOD_IDS) expect(cardSums({ weapon: WEAPONS.fists, mods: [] }, id), id).toEqual([])
    expect(cardSums({ weapon: rivet, mods: [] }, 'bogus')).toEqual([])
    expect(cardSums({ weapon: rivet, mods: [m('bogus'), m('heavy', 0)] }, 'heavy')).toEqual(cardSums({ weapon: rivet, mods: [] }, 'heavy'))
  })

  it('and does it on a copy: looking at a card puts nothing on the gun', () => {
    const { me } = alone('rivetDriver', [m('frost'), m('heavy')])
    const was = JSON.stringify(me())
    for (const id of MOD_IDS) {
      cardSums(draftLoadout(me())!, id)
      turnBehind(WEAPONS.rivetDriver, weaponStack(me())!.mods!, id)
    }
    expect(JSON.stringify(me())).toBe(was)
  })
})

describe('and what the gun does', () => {
  /** The trigger held for ten seconds. */
  const fire = (gun: string, mods: readonly WeaponMod[]): { rate: number; damage: number; marked: number } => {
    const { w } = alone(gun, mods)
    const seen = new Map<number, Entity>()
    const at: number[] = []
    for (let t = 0; t < 10 * SIM_RATE; t++) {
      press(w, { attack: true, aimX: 1, aimY: 0 })
      for (const e of w.entities)
        if (e.projectile && !seen.has(e.id)) {
          seen.set(e.id, structuredClone(e))
          at.push(w.tick)
        }
    }
    const shots = [...seen.values()].map((e) => e.projectile!)
    // Whole turns only: a gun that shoots, shoots and rests is not to be judged mid-breath.
    const whole = at.length - 1 - ((at.length - 1) % 2)
    return { rate: (whole * SIM_RATE) / (at[whole] - at[0]), damage: shots.reduce((n, p) => n + p.damage, 0) / shots.length, marked: shots.filter((p) => p.onHit).length / shots.length }
  }
  const number = (s: string): number => parseFloat(s.replace('~', ''))

  for (const gun of ['rivetDriver', 'coilRepeater'])
    it.each(ELEMENTS)(`${gun}, a card taken behind %s: as many shots, as hard, as it said`, (element) => {
      for (const id of ['rapid', 'heavy', 'glassCannon', 'homing', 'choke']) {
        const sums = cardSums({ weapon: WEAPONS[gun], mods: [m(element)] }, id)
        const [was, is] = [fire(gun, [m(element)]), fire(gun, [m(element), m(id)])]
        const [rate, damage] = ['fireRate', 'damage'].map((key) => sums.find((s) => s.key === key))
        expect(rate, id).toBeDefined()
        expect(Math.abs(number(rate!.from) - was.rate), `${id}, before`).toBeLessThan(0.06)
        expect(Math.abs(number(rate!.to) - is.rate), `${id}, after: said ${rate!.to}, fired ${is.rate}`).toBeLessThan(0.08)
        expect(rate!.direction, id).toBe(-1)
        if (damage) expect(Math.abs(number(damage.to) - is.damage), `${id}, damage`).toBeLessThan(0.75)
        else expect(is.damage, id).toBe(was.damage)
        // And it says that it is one shot in two.
        expect(turnBehind(WEAPONS[gun], [m(element)], id)?.every, id).toBe(2)
        expect([was.marked, is.marked].map((n) => Math.round(n * 10) / 10), id).toEqual([1, 0.5])
      }
    })
})

describe('behind an element', () => {
  const rivet = WEAPONS.rivetDriver
  const list = (...ids: string[]): WeaponMod[] => ids.map((id) => m(id))

  it('nothing to say with none on the gun, in front of it, on a full gun, or of a mod nobody knows', () => {
    expect(turnBehind(rivet, [], 'heavy')).toBeUndefined()
    expect(turnBehind(rivet, list('heavy'), 'frost')).toBeUndefined()
    expect(turnBehind(rivet, list('heavy', 'frost', 'shock'), 'heavy')).toBeUndefined()
    expect(turnBehind(rivet, list('frost', 'pierce', 'bounce', 'homing'), 'heavy')).toBeUndefined()
    expect(turnBehind(rivet, list('frost'), 'bogus')).toBeUndefined()
  })

  it('a gun that lets two of them off at one pull has no every second', () => {
    expect(turnBehind(WEAPONS.scatterFunnel, list('frost'), 'heavy')).toBeUndefined()
    expect(turnBehind(WEAPONS.scatterFunnel, list('frost'), 'shock')).toBeUndefined()
    expect(turnBehind(WEAPONS.scatterFunnel, list('frost', 'shock'), 'heavy')).toEqual({ every: 2, swap: 'shock' })
  })

  it('two elements take turns, and there is nothing to be done about it', () => {
    expect(turnBehind(rivet, list('frost'), 'shock')).toEqual({ every: 2 })
    expect(turnBehind(rivet, list('frost', 'shock'), 'incendiary')).toEqual({ every: 3 })
  })

  it('one that does nothing on this gun wherever it is gets no advice', () => {
    expect(turnBehind(rivet, list('frost'), 'choke')).toEqual({ every: 2 })
  })

  it.each([
    [['frost'], 'rapid', 'frost'],
    [['frost'], 'homing', 'frost'],
    [['frost', 'pierce'], 'heavy', 'frost'],
    [['pierce', 'shock'], 'heavy', 'shock'],
  ])('%j and %s: change places with %s, as the pause card does it, and it rides every shot', (had, id, element) => {
    expect(turnBehind(rivet, list(...had), id)).toEqual({ every: 2, swap: element })
    const { w, me } = alone('rivetDriver', list(...had, id))
    const mods = (): string[] => weaponStack(me())!.mods!.map((x) => x.id)
    const before = pauseCard(me())
    expect(before).toHaveLength(2)
    press(w, { modSwap: packModSwap(mods().indexOf(element), mods().indexOf(id)) })
    expect(mods().indexOf(id)).toBeLessThan(mods().indexOf(element))
    expect(pauseCard(me())).toHaveLength(1)
  })

  it('behind two of them it is the nearer one', () => {
    expect(turnBehind(rivet, list('frost', 'shock'), 'heavy')).toEqual({ every: 3, swap: 'shock' })
  })
})
