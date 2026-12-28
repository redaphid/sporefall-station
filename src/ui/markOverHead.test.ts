// @vitest-environment happy-dom
// The Alpha has not blinked in eleven years. Whoever painted a target on its face never
// found out what that means.
//
// The goal's mark, over a goal that has a face: the floor is the real one, the place of the
// head is told by the renderer (EntityViews.headOf), and the panel puts the mark on top.

import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { HostSession } from '../app/hostSession'
import type { RenderView } from '../app/session'
import type { Entity } from '../game/entity'
import { emptyInput } from '../game/types'
import { cameraRect } from '../game/stairs'
import { projectToScreen } from './locatorModel'
import { createMissionPanel } from './missionPanel'

const MARK = { w: 22, h: 18 }
const W = 852
const H = 393

type Head = { x: number; y: number; taken: boolean }

const floorFor = (archetype: string): HostSession => {
  for (let seed = 1; seed < 60; seed++) {
    const s = new HostSession(seed, { sample: emptyInput })
    if (s.world.byId.get(s.world.mission.targetEntityId!)?.archetype === archetype) return s
  }
  throw new Error(`nobody asks for a ${archetype}`)
}

describe('the goal has a head', () => {
  let mount: HTMLElement
  const mark = (name: 'target' | 'edge'): HTMLElement => mount.querySelector<HTMLElement>(`[data-mission-marker="${name}"]`)!
  beforeEach(() => {
    document.body.innerHTML = ''
    mount = document.createElement('div')
    document.body.appendChild(mount)
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(MARK.w)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(MARK.h)
  })
  afterEach(() => vi.restoreAllMocks())

  /** You, a few steps from it, and a renderer that says where its head is. */
  const stage = (who: string, tell: (goal: Entity, id: number) => Head | undefined, zoom = 1) => {
    const s = floorFor(who)
    const it = s.world.byId.get(s.world.mission.targetEntityId!)!
    const me = s.self!.pos
    Object.assign(me, { x: it.pos.x - 3, y: it.pos.y })
    const panel = createMissionPanel(mount, { cameraSource: () => ({ ...me, zoom, screenW: W, screenH: H }), overHead: (id) => tell(it, id) })
    const show = (over: Partial<RenderView> = {}): void => panel.update({ ...s.renderView(), ...over })
    const onGlass = (x: number, y: number) => projectToScreen(x, y, { ...me, zoom, screenW: W, screenH: H, ...cameraRect(s.world.level, me.x) })
    return { s, it, show, onGlass }
  }
  const stands = (): { x: number; foot: number } => ({ x: parseFloat(mark('target').style.left), foot: parseFloat(mark('target').style.top) })
  const headOf = (e: Entity, tall = 2, taken = false): Head => ({ x: e.pos.x + 0.1, y: e.pos.y - tall, taken })

  it.each([1, 1.5, 2])('and the mark hangs just over it, however near the camera is (%s)', (zoom) => {
    const { it: goal, show, onGlass } = stage('boss', (boss) => headOf(boss), zoom)
    show()
    const head = onGlass(goal.pos.x + 0.1, goal.pos.y - 2)
    expect(mark('target').style.display).toBe('block')
    expect(stands().x).toBeCloseTo(head.x, -0.5)
    expect(head.y - stands().foot).toBeGreaterThanOrEqual(2)
    expect(head.y - stands().foot).toBeLessThanOrEqual(4)
  })

  it('it asks about the goal, and nobody else', () => {
    const asked: number[] = []
    const { it: goal, show } = stage('boss', (_, id) => void asked.push(id))
    show()
    expect(new Set(asked)).toEqual(new Set([goal.id]))
  })

  it('a "!" over the same head goes first: the mark waits, and is back when it has gone', () => {
    let taken = false
    const { show } = stage('boss', (boss) => headOf(boss, 2, taken))
    const seen = [false, true, true, false].map((now) => {
      taken = now
      show()
      return mark('target').style.opacity
    })
    expect(seen).toEqual(['1', '0', '0', '1'])
    expect(mark('edge').style.display, 'and no arrow does it instead').toBe('none')
  })

  it('a head over the upper edge: the mark stays on the glass, bob and all', () => {
    const { show } = stage('boss', (boss) => headOf(boss, 40))
    show()
    expect(mark('target').style.display).toBe('block')
    expect(stands().foot - MARK.h).toBeGreaterThanOrEqual(4)
    expect(stands().foot - MARK.h).toBeLessThan(8)
  })

  it('its head behind a readout: the arrow does it, though the body is in the clear', () => {
    const { it: goal, show, onGlass } = stage('boss', (boss) => headOf(boss))
    const plate = document.createElement('div')
    plate.dataset.hudBox = 'plate'
    mount.appendChild(plate)
    const head = onGlass(goal.pos.x + 0.1, goal.pos.y - 2)
    const box = { left: head.x - 60, right: head.x + 60, top: head.y - 30, bottom: head.y - 2, width: 120, height: 28 }
    vi.spyOn(plate, 'getBoundingClientRect').mockReturnValue({ ...box, x: box.left, y: box.top } as DOMRect)
    show()
    expect([mark('target').style.display, mark('edge').style.display]).toEqual(['none', 'flex'])
  })

  it.each(['pickup.canister', 'boss'])('no head to be told of (%s): it stands where it always did', (who) => {
    const { it: goal, show, onGlass } = stage(who, () => undefined)
    show()
    const at = onGlass(goal.pos.x, goal.pos.y)
    expect(Math.abs(stands().x - at.x)).toBeLessThanOrEqual(0.5)
    expect(Math.abs(at.y - 18 - stands().foot)).toBeLessThanOrEqual(0.5)
  })

  it('the way out has no head, and nobody is asked for it', () => {
    const asked = vi.fn(() => ({ x: 0, y: 0, taken: true }))
    const { s, show } = stage('boss', asked)
    s.world.mission.complete = true
    const { exit } = s.world.level
    Object.assign(s.self!.pos, { x: exit.x - 1.5, y: exit.y + 0.5 })
    show()
    expect(asked).not.toHaveBeenCalled()
    expect(mark('target').textContent).toBe('🏁')
    expect(mark('target').style.opacity).toBe('1')
  })
})
