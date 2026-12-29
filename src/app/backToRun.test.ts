import { describe, expect, it } from 'vitest'
import { createWorld, type World } from '../game/world'
import { spawnPlayer } from '../game/player'
import { serializeWorld } from '../game/serialize'
import { backLine, keptRunWords, markMidRun, runToGoBackTo, takeMidRun } from './backToRun'
import { createPersister, SAVE_KEY, writeSave, type KeyValueStore } from './persistence'

// The thing with the horns has been standing there since Monday, one hoof up.

const HOUR = 60 * 60_000
const drawer = (): KeyValueStore & { map: Map<string, string> } => {
  const map = new Map<string, string>()
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) }
}
const shut: KeyValueStore = {
  getItem: () => {
    throw new DOMException('no', 'SecurityError')
  },
  setItem: () => {
    throw new DOMException('full', 'QuotaExceededError')
  },
  removeItem: () => {
    throw new DOMException('no', 'SecurityError')
  },
}
const monday = (floor = 4, mods: { id: string; stacks: number }[] = []): World => {
  const w = createWorld(3, floor)
  const you = spawnPlayer(w, 0, 10, 10)
  you.loadout!.inventory[0]!.mods = mods
  you.health!.hp = 34
  return w
}

describe('the run there is to go back to', () => {
  it('is the one that was kept, to the byte, and when', () => {
    const store = drawer()
    const w = monday()
    writeSave(store, w, 777)
    const kept = runToGoBackTo(store)!
    expect(serializeWorld(kept.world)).toEqual(serializeWorld(w))
    expect(kept.savedAt).toBe(777)
    expect(runToGoBackTo(store)).toBeDefined() // to be asked about it does not use it up
  })

  it('is none on a phone that never had one, or has nowhere to keep it', () => {
    expect(runToGoBackTo(drawer())).toBeUndefined()
    expect(runToGoBackTo(undefined)).toBeUndefined()
    expect(runToGoBackTo(shut)).toBeUndefined()
  })

  it('is not one that is over: that is forgotten', () => {
    const store = drawer()
    const w = monday()
    w.gameOver = true
    writeSave(store, w, 777)
    expect(runToGoBackTo(store)).toBeUndefined()
    expect(store.map.size).toBe(0)
  })

  it.each(['', '{', 'null', '{"v":5}', '{"v":1,"savedAt":1,"world":{}}', '{"v":5,"savedAt":1,"world":{"entities":7}}'])('is not what this build cannot read: %s', (raw) => {
    const store = drawer()
    store.map.set(SAVE_KEY, raw)
    expect(runToGoBackTo(store)).toBeUndefined()
  })

  it('of somebody on the floor is still theirs', () => {
    const store = drawer()
    const w = monday()
    w.entities.find((e) => e.playerCtl)!.playerCtl!.downed = { bleedTicks: 500, reviveProgress: 0 }
    writeSave(store, w, 1)
    expect(runToGoBackTo(store)).toBeDefined()
  })

  it('and New Seed leaves none', () => {
    const store = drawer()
    const persister = createPersister(store)
    persister.maybeSave(monday())
    expect(runToGoBackTo(store)).toBeDefined()
    persister.clear()
    expect(runToGoBackTo(store)).toBeUndefined()
  })
})

describe('what the menu says of it', () => {
  it.each([
    [4, [], 26 * HOUR, 'Floor 4, yesterday'],
    [4, [{ id: 'frost', stacks: 1 }], 0, 'Floor 4, 1 card'],
    [12, [{ id: 'frost', stacks: 1 }, { id: 'homing', stacks: 4 }], 3 * HOUR, 'Floor 12, 5 cards, 3 h ago'],
    [1, [], 0, 'Floor 1'],
  ])('floor %i, %j, %i ms on: "%s"', (floor, mods, ms, words) => {
    expect(keptRunWords({ world: monday(floor, mods), savedAt: 1000 }, 1000 + ms)).toEqual(['Back to your solo run', words])
  })

  it('counts the cards on everything they carry', () => {
    const w = monday(2, [{ id: 'frost', stacks: 2 }])
    w.entities.find((e) => e.playerCtl)!.loadout!.inventory.push({ itemId: 'grenade', qty: 3 }, { itemId: 'coilRepeater', qty: 1, mods: [{ id: 'heavy', stacks: 1 }] })
    expect(keptRunWords({ world: w, savedAt: 0 }, 0)[1]).toBe('Floor 2, 3 cards')
  })

  it('of two on a sofa it says that there were two, as long as both are in it', () => {
    const w = monday(2, [{ id: 'frost', stacks: 2 }])
    const friend = spawnPlayer(w, 1, 12, 10)
    expect(keptRunWords({ world: w, savedAt: 0 }, 26 * HOUR)).toEqual(['Back to your run', 'Floor 2, 2 players, yesterday'])
    friend.dead = true
    expect(keptRunWords({ world: w, savedAt: 0 }, 0)).toEqual(['Back to your solo run', 'Floor 2, 2 cards'])
  })

  it('and a run with nobody in it has a floor all the same', () => {
    expect(keptRunWords({ world: createWorld(3, 2), savedAt: 0 }, 0)).toEqual(['Back to your solo run', 'Floor 2'])
  })
})

describe('a page that goes in the middle of a run', () => {
  it('comes straight back, once', () => {
    const tab = drawer()
    markMidRun(tab, '2550')
    expect(takeMidRun(tab)).toBe('2550')
    expect(takeMidRun(tab)).toBeUndefined()
  })

  it('where a tab may keep nothing it is the menu, without a word', () => {
    expect(() => markMidRun(shut, '2550')).not.toThrow()
    expect(takeMidRun(shut)).toBeUndefined()
    expect(() => markMidRun(undefined, '2550')).not.toThrow()
    expect(takeMidRun(undefined)).toBeUndefined()
  })
})

describe('what the pause card says to them', () => {
  const NOW = 10 * 24 * HOUR
  it.each([
    ['from the menu, on the next day', 26 * HOUR, undefined, 'Back in your run', 'All as you left it yesterday'],
    ['from the menu, at once', 0, undefined, 'Back in your run', 'All as you left it'],
    ['the page was reloaded', 0, '2550', 'Back in your run', 'All as you left it'],
    ['a new build came in the middle of it', 3000, '2549', 'The game was updated', 'All as you left it'],
    ['a build from before there were numbers', 0, '', 'The game was updated', 'All as you left it'],
  ])('%s', (_, ms, was, text, hint) => {
    expect(backLine({ world: monday(), savedAt: NOW - ms }, '2550', was, NOW)).toEqual({ who: [], text, hint })
  })

  it('to more than one, how each gets their own body: seats go by who presses first', () => {
    const w = monday()
    // P1 has left for good, and the seats close up (hostSession.ts, resume).
    w.entities.find((e) => e.playerCtl)!.dead = true
    spawnPlayer(w, 2, 12, 10)
    spawnPlayer(w, 1, 13, 10)
    expect(backLine({ world: w, savedAt: NOW }, '2550', undefined, NOW)).toEqual({ who: [0, 1], text: 'Back in your run', hint: 'Press a button in turn: P1, P2. Whoever does not sits out' })
    expect(backLine({ world: w, savedAt: NOW }, '2550', '2549', NOW).text).toBe('The game was updated')
  })
})
