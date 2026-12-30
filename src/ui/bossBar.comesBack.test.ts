// @vitest-environment happy-dom
//
// Somebody shuts the laptop on the Alpha with two fifths of it left, and opens it again on
// the train. It is where it was. It does not make its entrance twice, and until 30-12 the
// bar came up with the entrance and with nothing else: so there it stood, with no name.

import { beforeEach, describe, expect, it } from 'vitest'
import { HostSession } from '../app/hostSession'
import { writeSave, type KeyValueStore } from '../app/persistence'
import { runToGoBackTo } from '../app/backToRun'
import type { RenderView } from '../app/session'
import { spawnPlayer } from '../game/player'
import { spawnNpc } from '../game/populate'
import { walledRoom, worldFromRows } from '../game/testkit'
import type { World } from '../game/world'
import { createScreens } from './screens'

const den = (wall = false): World => {
  const rows = walledRoom(13, 9).map((row) => (wall ? `${row.slice(0, 6)}#${row.slice(7)}` : row))
  const w = worldFromRows(rows, { seed: 5 })
  const you = spawnPlayer(w, 0, 3.5, 4.5)
  you.health = { hp: 9999, max: 9999, iframes: 0 }
  const it = spawnNpc(w, 'boss', 9.5, 4.5)
  it.speed = 0
  it.health!.hp = Math.round(it.health!.max * 0.4)
  return w
}
const drawer = (): KeyValueStore => {
  const map = new Map<string, string>()
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) }
}
const still = { sample: () => ({ mx: 0, my: 0, ax: 0, ay: 0, buttons: 0 }) } as unknown as ConstructorParameters<typeof HostSession>[1]

/** One page: a session, and what stands on the glass of it. */
const page = (session = new HostSession(3, still)) => {
  document.body.innerHTML = ''
  const mount = document.body.appendChild(document.createElement('div'))
  const screens = createScreens(mount)
  const bar = mount.querySelector<HTMLElement>('[data-role="boss-bar"]')!
  const draw = (over: Partial<RenderView> = {}): void => screens.update({ ...session.renderView(), ...over })
  return {
    session,
    draw,
    frames(n: number): void {
      for (let i = 0; i < n; i++) {
        session.tick()
        draw()
      }
    },
    up: () => bar.style.display !== 'none',
    left: () => parseFloat(bar.querySelector<HTMLElement>('#bossHp')!.style.width),
    line: () => bar.querySelector('#bossPhase')!.textContent,
    card: () => [...mount.querySelectorAll('div')].some((d) => d.textContent === 'APEX PREDATOR' && d.parentElement!.style.opacity === '1'),
  }
}
const boss = (w: World) => w.entities.find((e) => e.archetype === 'boss')!

describe('the bar of a boss who has been met before', () => {
  let store: KeyValueStore
  let before: ReturnType<typeof page>
  beforeEach(() => {
    store = drawer()
    before = page()
    before.session.playAuthored(() => den())
  })
  /** The lid shut, and opened again somewhere else. */
  const again = (): ReturnType<typeof page> => {
    writeSave(store, before.session.world, 777)
    const after = page()
    after.session.resume(runToGoBackTo(store)!.world)
    return after
  }

  it('is up on the first frame of coming back, with what is left of it, and no entrance', () => {
    before.frames(3)
    expect([before.up(), before.card()]).toEqual([true, true])
    const after = again()
    expect(after.session.world.mission.bossRevealed).toBe(true)
    after.draw()
    expect(after.up()).toBe(true)
    expect(after.left()).toBeCloseTo(40, 0)
    expect(after.line()).toBe('BROOD SPENT')
    after.frames(30)
    expect(after.card()).toBe(false)
  })

  it('goes on down from there, and goes when the boss does', () => {
    before.frames(3)
    const after = again()
    after.draw()
    const it = boss(after.session.world)
    it.health!.hp = Math.round(it.health!.max * 0.1)
    after.frames(1)
    expect([after.left() < 12, after.line()]).toEqual([true, 'ENRAGED'])
    it.dead = true
    after.frames(2)
    expect(after.up()).toBe(false)
  })

  it('one nobody has laid eyes on yet keeps its secret, on the second page as on the first', () => {
    // Behind a wall, for all that it is six steps off.
    before.session.playAuthored(() => den(true))
    before.frames(3)
    expect(before.up()).toBe(false)
    const after = again()
    after.frames(5)
    expect(after.up()).toBe(false)
  })

  it('is gone with the floor it stood on, and with the run', () => {
    before.frames(3)
    const after = again()
    after.draw()
    expect(after.up()).toBe(true)
    after.session.restart(11)
    after.frames(2)
    expect(after.session.renderView().bossMet).toBeUndefined()
    expect(after.up()).toBe(false)
  })

  it('stays down while you are, whoever was met', () => {
    before.frames(3)
    const after = again()
    const you = after.session.self!
    you.dead = true
    after.draw()
    expect(after.up()).toBe(false)
  })
})
