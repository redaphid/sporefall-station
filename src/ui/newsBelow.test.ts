// @vitest-environment happy-dom
//
// The gate gives, three doors sigh open, and on the same breath you go down. Two
// things want the middle of the screen, and only one of them is about you.
// The boxes themselves are measured in e2e/news-below-the-fallen.mjs.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import type { SimEvent } from '../game/types'
import { createScreens } from './screens'

type Lie = 'up' | 'downed' | 'dead'
const stage = () => {
  const mount = document.createElement('div')
  document.body.replaceChildren(mount)
  const screens = createScreens(mount, () => {})
  const role = (name: string) => mount.querySelector<HTMLElement>(`[data-role="${name}"]`)!
  const me = makeEntity('player', 'player', 10, 10)
  me.id = 1
  me.health = { hp: 100, max: 100, iframes: 0 }
  let tick = 0
  const frame = (events: SimEvent[] = [], as: Lie = 'up', over: Partial<RenderView> = {}): void => {
    me.dead = as === 'dead'
    me.playerCtl = { playerId: 0, cash: 40, ...(as === 'downed' && { downed: { bleedTicks: 900, reviveProgress: 0 } }) } as Entity['playerCtl']
    screens.update({ entities: [me], events, tick: ++tick, runEpoch: 1, level: { w: 40, h: 40, exit: { x: 5, y: 5 } }, floor: 3, missionText: '', gameOver: false, self: me, ...over } as unknown as RenderView)
    vi.advanceTimersByTime(33)
  }
  const up = (name: string): string | undefined => (role(name).style.opacity === '1' ? role(name).textContent! : undefined)
  /** What is said in the middle, and what is said below. */
  const said = (): (string | undefined)[] => [up('banner'), up('toast')]
  frame()
  return { mount, frame, said, up }
}

const NEWS: [SimEvent, string][] = [
  [{ type: 'doorsReleased', count: 3, x: 1, y: 1 } as SimEvent, 'STATION UNSEALED — 3 DOORS OPENED'],
  [{ type: 'alarmRaised', level: 2, cause: 'gunfire' } as SimEvent, 'ALARM 2/3 — THE CREW HEARD GUNFIRE'],
  [{ type: 'lockdown' } as SimEvent, 'LOCKDOWN — THE LAUNCH BAY IS SEALED'],
  [{ type: 'lockdownLifted' } as SimEvent, 'LOCKDOWN LIFTED — LAUNCH BAY OPEN'],
  [{ type: 'missionComplete' } as SimEvent, 'MISSION COMPLETE'],
  [{ type: 'stationAlert', doorsOpened: 9, hunters: 3 } as SimEvent, 'STATION ALERT — GET TO THE LAUNCH BAY'],
]
const [DOORS, UNSEALED] = NEWS[0]
const BOSS = { type: 'bossReveal', entityId: 9, x: 1, y: 1, maxHp: 320 } as SimEvent

describe('news of the floor, and YOU ARE DOWN', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    document.body.replaceChildren()
  })

  it.each(NEWS)('%o: in the middle while you stand', (ev, words) => {
    const { frame, said } = stage()
    frame([ev])
    expect(said()).toEqual([words, undefined])
  })

  for (const as of ['downed', 'dead'] as const) {
    it.each(NEWS)(`%o: below the buttons while you are ${as}`, (ev, words) => {
      const { frame, said } = stage()
      frame([], as)
      frame([ev], as)
      expect(said()).toEqual([undefined, words])
    })

    it(`said in the middle, and then you are ${as}: it goes below, and is gone after its time`, () => {
      const { frame, said } = stage()
      frame([DOORS])
      frame([], as)
      expect(said()).toEqual([undefined, UNSEALED])
      vi.advanceTimersByTime(2300)
      expect(said()).toEqual([undefined, undefined])
    })
  }

  it('it does not fade out behind the title: gone, on the first frame, even if it was already going', () => {
    const { mount, frame } = stage()
    const { style } = mount.querySelector<HTMLElement>('[data-role="banner"]')!
    frame([DOORS])
    expect(style.transition).toContain('opacity')
    vi.advanceTimersByTime(2200)
    expect([style.opacity, style.transition]).toEqual(['0', 'opacity .4s'])
    frame([], 'downed')
    expect([style.opacity, style.transition]).toEqual(['0', 'none'])
    frame([DOORS], 'up')
    expect([style.opacity, style.transition]).toEqual(['1', 'opacity .4s'])
  })

  it('on the very tick you fall', () => {
    const { frame, said } = stage()
    frame([DOORS], 'downed')
    expect(said()).toEqual([undefined, UNSEALED])
  })

  it('and when the whole run is over', () => {
    const { frame, said } = stage()
    frame([DOORS])
    frame([], 'downed', { gameOver: true })
    expect(said()).toEqual([undefined, UNSEALED])
    frame([NEWS[1][0]], 'downed', { gameOver: true })
    expect(said()).toEqual([undefined, NEWS[1][1]])
  })

  it('the tick that gets you up is one of standing: the new floor is said in the middle', () => {
    const { frame, said } = stage()
    frame([], 'downed')
    frame([{ type: 'floorChange', floor: 4 } as SimEvent], 'up', { floor: 4 })
    expect(said()).toEqual(['FLOOR 4', undefined])
  })

  it('a floor that begins while you still lie there is said below', () => {
    const { frame, said } = stage()
    frame([], 'dead')
    frame([{ type: 'floorChange', floor: 4 } as SimEvent], 'dead', { floor: 4 })
    expect(said()).toEqual([undefined, 'FLOOR 4'])
  })

  it('nothing was being said: nothing is made up', () => {
    const { frame, said } = stage()
    frame([DOORS])
    vi.advanceTimersByTime(2300)
    frame([], 'downed')
    expect(said()).toEqual([undefined, undefined])
  })

  it('down is said once: dying of it does not repeat the doors', () => {
    const { frame, said } = stage()
    frame([DOORS])
    frame([], 'downed')
    vi.advanceTimersByTime(2300)
    frame([], 'dead')
    expect(said()).toEqual([undefined, undefined])
  })

  it('somebody beside you is still fighting in this picture: it keeps the middle', () => {
    const { frame, said } = stage()
    const mate = makeEntity('player', 'player', 12, 10)
    mate.playerCtl = { playerId: 1 } as Entity['playerCtl']
    frame([DOORS])
    frame([], 'downed', { standIn: mate } as Partial<RenderView>)
    expect(said()).toEqual([UNSEALED, undefined])
  })

  it('the boss still has his entrance to himself', () => {
    const { frame, up } = stage()
    frame([DOORS])
    frame([BOSS])
    expect([up('banner'), up('toast'), up('boss-card')?.includes('APEX PREDATOR')]).toEqual([undefined, UNSEALED, true])
  })

  it('and nobody talks into it', () => {
    const { frame, said } = stage()
    frame([BOSS])
    frame([DOORS])
    expect(said()).toEqual([undefined, UNSEALED])
  })

  it('the world standing still is said below for as long as it does, not for two seconds', () => {
    const { frame, said } = stage()
    const waiting = { waiting: 'Waiting for P2' }
    frame([], 'up', waiting)
    expect(said()).toEqual(['Waiting for P2', undefined])
    for (let i = 0; i < 150; i++) {
      frame([], 'downed', waiting)
      expect(said(), `frame ${i}`).toEqual([undefined, 'Waiting for P2'])
    }
  })

  it("a friend's news goes along by itself, once", () => {
    const { frame, said } = stage()
    const news = { crewNews: { n: 1, text: 'P2 left the run' } }
    frame()
    frame([], 'up', news)
    expect(said()).toEqual(['P2 left the run', undefined])
    frame([], 'downed', news)
    expect(said()).toEqual([undefined, 'P2 left the run'])
    const lines = new Set<string | undefined>()
    for (let i = 0; i < 120; i++) {
      frame([], 'downed', news)
      lines.add(said()[1])
    }
    expect([...lines]).toEqual(['P2 left the run', undefined])
  })
})
