// @vitest-environment happy-dom
//
// The supplies come at night. The driver has a list of doors he may use, and most of the
// list is right. Three of the doors open into rooms where somebody is asleep.
//
// Where a new build may take the page, seen from the real page: main.ts from the start
// menu to the frame loop, with a build that is down and waits (bootTestkit.ts).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Entity } from '../game/entity'
import { nextFloor } from '../game/systems/missions'
import { emptyInput } from '../game/types'
import { BroadcastChannelTransport } from '../net/transport/broadcastChannelTransport'
import { RtcTransport } from '../net/transport/rtcTransport'
import { Hub } from '../net/transport/testRelay'
import { WsTransport } from '../net/transport/wsTransport'
import { answered, click, draw, me, menu, night, page, playing, press, settings, until, wait, world } from './bootTestkit'
import { LOG_KEY } from './captainsLog'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'
import { SAVE_KEY } from './persistence'

vi.mock('../render/renderer', async () => (await import('./bootTestkit')).noPicture())
vi.mock('./pwa', async () => (await import('./bootTestkit')).noWorker())

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const nobody = { sample: () => emptyInput() }
/** All the exit asks for, and `who` on it. */
const toTheStairs = (who: Entity): void => {
  delete who.playerCtl!.draft
  Object.assign(world().mission, { complete: true, exitUnlocked: true })
  const { exit } = world().level
  Object.assign(who.pos, { x: exit.x + 0.5, y: exit.y + 0.5 })
}
const solo = async (path = '/'): Promise<void> => {
  page(path)
  await import('../main')
  if (path === '/') {
    await menu()
    click('Solo run')
  }
  await playing()
  draw(60)
}

describe('at the stairs', () => {
  it('a run that is kept goes over to the new build', async () => {
    await solo()
    await night.comes()
    draw(5)
    expect(night.swaps).toBe(0) // not in the middle of a floor
    toTheStairs(me())
    draw(3)
    expect([world().floor, night.swaps]).toEqual([2, 1])
  })

  it.each(['/?mode=solo&seed=31337', '/?play=hard-hits', '/?mode=solo&scenario=armed'])('a link keeps its run nowhere, and would begin again: %s', async (path) => {
    await solo(path)
    expect(localStorage.getItem(SAVE_KEY)).toBeNull()
    await night.comes()
    const { floor } = world()
    toTheStairs(me())
    draw(130)
    expect([world().floor, night.swaps]).toEqual([floor + 1, 0])
  })

  it('nor does a phone with no room left', async () => {
    page('/')
    await import('../main')
    await menu()
    vi.stubGlobal('localStorage', {
      length: 0,
      getItem: () => null,
      removeItem: () => {},
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError')
      },
    })
    click('Solo run')
    await playing()
    draw(60)
    await night.comes()
    toTheStairs(me())
    draw(130)
    expect([world().floor, night.swaps]).toEqual([2, 0])
  })
})

describe('with friends', () => {
  /** A room with a code, at the relay. Its host keeps a log, so a run at the stairs is
   * down on paper there too, and the crew is what is left to say no. */
  const room = async (): Promise<Hub> => {
    const hub = new Hub()
    page('/')
    vi.stubGlobal('WebSocket', function (url: string) {
      return hub.connect(url)
    })
    const locks = { request: (_: string, __: LockOptions, held: (lock: object) => unknown) => Promise.resolve(held({})) }
    Object.defineProperty(navigator, 'locks', { configurable: true, value: locks })
    await import('../main')
    await menu()
    click('Play online')
    await answered()
    await until(() => document.querySelector('[data-role="online-host"]'))
    press('online-host')
    await until(() => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Start game'))
    return hub
  }
  afterEach(() => void Reflect.deleteProperty(navigator, 'locks'))

  it('a friend who is dead for good, and watches, is still a friend', async () => {
    const hub = await room()
    const code = /ws\/([^?]+)/.exec(hub.dials[0])![1]
    const friend = new NetClientSession('Bram', nobody, new RtcTransport(new WsTransport('client', code, 'ws://relay/ws', hub.connect)))
    await friend.start()
    await until(() => friend.phase === 'lobby')
    click('Start game')
    await playing()
    const together = async (n: number): Promise<void> => {
      for (let i = 0; i < n; i++) {
        draw()
        friend.tick()
        await wait(2)
      }
    }
    await together(30)
    const crew = (): Entity[] => world().entities.filter((e) => e.playerCtl)
    expect(crew()).toHaveLength(2)
    for (const e of crew()) delete e.playerCtl!.draft
    crew().find((e) => e.playerCtl!.playerId === 1)!.dead = true
    await together(30)
    expect([crew().length, friend.phase]).toEqual([1, 'playing'])
    expect(localStorage.getItem(LOG_KEY)).not.toBeNull()
    await night.comes()
    toTheStairs(me())
    await together(5)
    expect([world().floor, night.swaps]).toEqual([2, 0])
  })

  it('and the room stays open for one who is still on the way', async () => {
    await room()
    click('Start game')
    await playing()
    const alone = async (n: number): Promise<void> => {
      for (let i = 0; i < n; i++) {
        draw()
        await wait(2)
      }
    }
    await alone(60)
    await night.comes()
    toTheStairs(me())
    await alone(10)
    expect([world().floor, night.swaps]).toEqual([2, 0])
  })

  it('a guest who is dead for good keeps the seat when the others go down', async () => {
    const host = new NetHostSession(7, 'Ann', nobody, new BroadcastChannelTransport('host', 'guest', 1, 0))
    await host.start()
    page('/?mode=join&transport=tabs&room=guest')
    await import('../main')
    await until(() => host.lobbyPlayers().length === 2)
    host.beginGame()
    await until(() => document.querySelector('[data-role="pause-button"]'))
    const together = async (n: number): Promise<void> => {
      for (let i = 0; i < n; i++) {
        host.tick()
        draw()
        await wait(2)
      }
    }
    await together(40)
    const crew = (): Entity[] => host.world.entities.filter((e) => e.playerCtl)
    for (const e of crew()) delete e.playerCtl!.draft
    crew().find((e) => e.playerCtl!.playerId === 1)!.dead = true
    await together(140) // past their own card, over a friend's shoulder
    await night.comes()
    nextFloor(host.world, 0)
    await together(60)
    expect([world().floor, night.swaps]).toEqual([2, 0])
  })
})

describe('at the menu', () => {
  it('it comes in at once', async () => {
    page('/')
    await import('../main')
    await menu()
    await night.comes()
    expect(night.swaps).toBe(1)
  })

  it('but not while they type the code of a friend`s room, and as soon as they are back', async () => {
    page('/')
    await import('../main')
    await menu()
    click('Play online')
    await answered()
    await until(() => document.querySelector('[data-role="online-code"]'))
    await night.comes()
    await wait(1200)
    expect(night.swaps).toBe(0)
    click('Back')
    await menu()
    await until(() => night.swaps === 1, 2000)
  })

  it('nor while they set their buttons', async () => {
    page('/')
    await import('../main')
    await menu()
    press('menu-settings')
    await night.comes()
    await wait(1200)
    expect(night.swaps).toBe(0)
    settings.open = false
    await until(() => night.swaps === 1, 2000)
  })
})

describe('Refresh', () => {
  const words = (): string => document.querySelector('[data-role="pause-refresh"]')!.textContent

  it('asks first when this run would not be there again', async () => {
    await solo('/?mode=solo&seed=31337')
    const gone = vi.spyOn(location, 'replace').mockImplementation(() => {})
    press('pause-button')
    draw(2)
    press('pause-refresh')
    await wait(1500)
    expect([gone.mock.calls.length, words()]).toEqual([0, 'Lose this run? Press again'])
    press('pause-refresh')
    await until(() => gone.mock.calls.length === 1, 9000)
  })

  it('and goes at one press when it is, also in the first second of a run', async () => {
    page('/')
    await import('../main')
    await menu()
    click('Solo run')
    await playing()
    draw(2)
    const gone = vi.spyOn(location, 'replace').mockImplementation(() => {})
    press('pause-button')
    draw(2)
    press('pause-refresh')
    expect(words()).not.toContain('Lose this run')
    await until(() => gone.mock.calls.length === 1, 9000)
    expect(localStorage.getItem(SAVE_KEY)).toContain('"savedAt"')
  })
})
