// @vitest-environment happy-dom
//
// Odile has the card and is whistling. Bram is on his ninth locker and has found a
// boot. What the glass says to Bram, and to nobody twice.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { coopRig } from '../app/earshotTestkit'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import { walledRoom, worldFromRows } from '../game/testkit'
import type { SimEvent } from '../game/types'
import { addEntity, type World } from '../game/world'
import { createKeycardNews } from './keycardNews'
import { createScreens } from './screens'

const LAB = 'keycard.wing14.essence_lab'
const REACTOR = 'keycard.wing3.reactor'
const player = (slot: number): Entity => {
  const e = makeEntity('player', 'player', 10, 10)
  e.id = 100 + slot
  e.health = { hp: 100, max: 100, iframes: 0 }
  e.playerCtl = { playerId: slot } as Entity['playerCtl']
  return e
}
const [odile, bram, cleo] = [0, 1, 2].map(player)
const scrounger = { ...makeEntity('npc', 'scrounger', 5, 5), id: 55 } as Entity
const takes = (e: Pick<Entity, 'id'>, itemId = LAB): SimEvent => ({ type: 'pickup', entityId: 900, byId: e.id, itemId })
const DOWN_THE_HATCH = { type: 'floorChange', floor: 3 } as SimEvent

const view = (over: Partial<RenderView> = {}): RenderView =>
  ({ entities: [odile, bram, cleo, scrounger], events: [], self: bram, floor: 2, runEpoch: 1, gameOver: false, ...over }) as RenderView

/** Everything Bram's glass would say, one line a frame, with nothing else on it. */
const reader = (base: Partial<RenderView> = {}) => {
  const news = createKeycardNews()
  return (events: SimEvent[] = [], over: Partial<RenderView> = {}, free = true) => news.update(view({ ...base, events, ...over }), free)
}

describe('who has the card', () => {
  it('is said once, by number and by the name on the hatch', () => {
    const say = reader()
    expect(say([takes(odile)])).toBe('P1 has the essence lab keycard')
    expect(say()).toBeUndefined()
    // The same news again: a phone that came back, a list read twice.
    expect(say([takes(odile)])).toBeUndefined()
  })

  it.each([
    ['keycard.wing3', 'P1 has the wing 3 keycard'],
    ['keycard', 'P1 has the keycard'],
    ['keycard.', 'P1 has the keycard'],
  ])('%s is a card as well', (id, line) => {
    expect(reader()([takes(odile, id)])).toBe(line)
  })

  it.each(['grenade', 'canister', 'cash', 'medkit', 'keycards', ''])('"%s" is not', (id) => {
    expect(reader()([takes(odile, id)])).toBeUndefined()
  })

  it('whoever has it knows, and is told when it is another card', () => {
    const say = reader()
    expect(say([takes(bram)])).toBeUndefined()
    expect(say([takes(bram, REACTOR), takes(cleo, LAB)])).toBe('P3 has the essence lab keycard')
    expect(say()).toBeUndefined()
  })

  it('somebody else has it now: said again, and again when it goes back', () => {
    const say = reader()
    expect([say([takes(odile)]), say([takes(cleo)]), say([takes(odile)])]).toEqual([1, 3, 1].map((n) => `P${n} has the essence lab keycard`))
  })

  it('two cards at once are two lines, in the order they were found', () => {
    const say = reader()
    expect(say([takes(odile, REACTOR), takes(cleo)])).toBe('P1 has the reactor keycard')
    expect(say()).toBe('P3 has the essence lab keycard')
    expect(say()).toBeUndefined()
  })

  it('waits as long as something else is being said, and then says who has it now', () => {
    const say = reader()
    for (let i = 0; i < 1000; i++) expect(say(i ? [] : [takes(odile)], {}, false)).toBeUndefined()
    expect(say([takes(cleo)], {}, false)).toBeUndefined()
    expect(say()).toBe('P3 has the essence lab keycard')
    expect(say()).toBeUndefined()
  })

  it('is not said of somebody who is gone, nor of the reader once it is theirs', () => {
    const say = reader()
    say([takes(odile)], {}, false)
    expect(say([], { entities: [bram, cleo] })).toBeUndefined()
    say([takes(cleo, REACTOR)], {}, false)
    expect(say([takes(bram, REACTOR)])).toBeUndefined()
  })

  it('a scrounger with a card, or somebody nobody has heard of, is no news', () => {
    const say = reader()
    expect(say([takes(scrounger), takes({ id: 4711 })])).toBeUndefined()
    expect(say([takes(odile)])).toBe('P1 has the essence lab keycard')
  })

  it('stays on its floor, like the card', () => {
    const say = reader()
    say([takes(odile)], {}, false)
    // The last thing found upstairs is no use down here, whichever way the news comes in.
    expect(say([], { floor: 3 })).toBeUndefined()
    expect(say([takes(cleo, REACTOR), DOWN_THE_HATCH], { floor: 3 })).toBeUndefined()
    // Below, a card of the same name in the same hands is another card.
    expect(say([DOWN_THE_HATCH, takes(odile)], { floor: 4 })).toBe('P1 has the essence lab keycard')
    expect(say([takes(odile)], { floor: 4, runEpoch: 2 })).toBe('P1 has the essence lab keycard')
  })

  it('is said to somebody who watches, or who is not there yet, but not over the end of the run', () => {
    expect(reader({ self: undefined })([takes(odile)])).toBe('P1 has the essence lab keycard')
    const say = reader()
    expect(say([takes(odile)], { gameOver: true })).toBeUndefined()
  })

  it('on one shared screen it is one line, whoever has it: the others read it too', () => {
    const say = reader({ self: odile, sofa: [1] })
    expect(say([takes(odile)])).toBe('P1 has the essence lab keycard')
    expect(say([takes(bram, REACTOR)])).toBe('P2 has the reactor keycard')
    expect(say()).toBeUndefined()
  })
})

describe('on the glass', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    document.body.replaceChildren()
  })
  const stage = () => {
    const mount = document.createElement('div')
    document.body.appendChild(mount)
    const screens = createScreens(mount)
    let tick = 0
    const up = (): string | undefined =>
      [...mount.querySelectorAll<HTMLElement>('[data-role=banner],[data-role=toast]')].find((el) => el.style.opacity === '1')?.textContent ?? undefined
    /** Ten frames a second for `ms`; `events` on the first. What was read, in order. */
    const play = (ms: number, events: SimEvent[] = [], over: Partial<RenderView> = {}): string[] => {
      const read: string[] = []
      for (let t = 0; t < ms; t += 100) {
        screens.update({ ...view({ events: t ? [] : events, ...over }), tick: ++tick, level: { w: 40, h: 40, exit: { x: 5, y: 5 } }, missionText: '' } as unknown as RenderView)
        const now = up()
        if (now && now !== read.at(-1)) read.push(now)
        vi.advanceTimersByTime(100)
      }
      return read
    }
    return { play, up }
  }

  it('comes after the alarm, however long that takes, and before nothing', () => {
    const { play, up } = stage()
    const alarm = { type: 'alarmRaised', level: 1, cause: 'gunfire' } as unknown as SimEvent
    const read = play(9000, [alarm, takes(odile), takes(cleo, REACTOR)])
    expect(read).toEqual([expect.stringContaining('ALARM'), 'P1 has the essence lab keycard', 'P3 has the reactor keycard'])
    expect(up()).toBeUndefined()
  })

  it('news of a phone gone quiet is not lost to it, nor it to that', () => {
    const { play } = stage()
    expect(play(9000, [takes(odile)], { crewNews: { n: 1, text: "P3's phone went quiet" } })).toEqual(["P3's phone went quiet", 'P1 has the essence lab keycard'])
  })

  it('does not wait for a world that stands still: it is said once that moves', () => {
    const { play } = stage()
    expect(play(4000, [takes(odile)], { waiting: 'P3 is choosing a card' })).toEqual(['P3 is choosing a card'])
    expect(play(4000)).toEqual(['P1 has the essence lab keycard'])
  })

  it('down on the floor it is still read, under the buttons', () => {
    const { play } = stage()
    const down = player(1)
    down.health!.hp = 0
    down.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 }
    expect(play(3000, [takes(odile)], { self: down, entities: [odile, down] })).toEqual(['P1 has the essence lab keycard'])
  })
})

describe('between two phones', () => {
  const drop = (w: World, itemId: string, x: number, y: number): void => {
    const e = makeEntity('pickup', `pickup.${itemId}`, x, y, 0.3)
    e.pickup = { itemId, qty: 1 }
    addEntity(w, e)
  }
  const world = (): World => worldFromRows(walledRoom(22, 9), { seed: 5 })
  it('the one far away hears of it, the one with the card does not, whichever has it', async () => {
    const rig = await coopRig({ makeWorld: world })
    const w = rig.hostSession.world
    const [host, guest] = w.entities.filter((e) => e.playerCtl)
    host.pos = { x: 2.5, y: 2.5 }
    guest.pos = { x: 19.5, y: 6.5 }
    const heard: Record<'host' | 'guest', string[]> = { host: [], guest: [] }
    for (const who of ['host', 'guest'] as const) {
      const [news, seen] = [createKeycardNews(), new Set<object>()]
      rig[who].readers.push((v) => {
        const events = v.eventLog!.filter((t) => !seen.has(t)).flatMap((t) => (seen.add(t), t.events))
        const line = news.update({ ...v, events }, true)
        if (line) heard[who].push(line)
      })
    }
    await rig.play({ frames: 20 })
    drop(w, LAB, 2.5, 2.5)
    await rig.play({ frames: 60 })
    expect(heard).toEqual({ host: [], guest: ['P1 has the essence lab keycard'] })
    drop(w, REACTOR, 19.5, 6.5)
    await rig.play({ frames: 60 })
    expect(heard).toEqual({ host: ['P2 has the reactor keycard'], guest: ['P1 has the essence lab keycard'] })
    expect(guest.loadout!.inventory.some((s) => s.itemId === REACTOR)).toBe(true)
  })
})
