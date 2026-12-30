// @vitest-environment happy-dom
//
// The boots are heard on the stairs, there are three cards to read, and somewhere
// on the far side of the deck something fat and green has started to count. For
// eleven floors nobody thought to mention what it was counting to.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyInput } from '../game/types'
import { nextFloor } from '../game/systems/missions'
import { deserializeWorld, serializeWorld } from '../game/serialize'
import { runTicks } from '../game/testkit'
import type { World } from '../game/world'
import { bloomView } from '../app/missionText'
import { HostSession } from '../app/hostSession'
import { coopRig } from '../app/earshotTestkit'
import type { RenderView } from '../app/session'
import { HURRY_SECONDS, isLate, missionChipLines, missionChipText, missionObjectives } from './missionModel'
import { createMissionPanel } from './missionPanel'

/** A run walked down to a floor whose job is a Spore Node, everyone else asleep. */
const nodeFloor = (from = 1): HostSession => {
  for (let seed = from; seed < from + 40; seed++) {
    const s = new HostSession(seed, { sample: emptyInput })
    while (s.world.floor < 6) nextFloor(s.world)
    if (s.world.mission.template !== 'contain') continue
    for (const e of s.world.entities) if (e.ai) e.ai.dormant = true
    return s
  }
  throw new Error('no such floor')
}
const nodeOf = (w: World) => w.byId.get(w.mission.targetEntityId!)!
const GOAL = 'Burn back the Spore Node in the security post before it blooms'
const goal = (over = {}) => ({ floor: 6, missionText: GOAL, missionComplete: false, ...over })

describe('bloomView', () => {
  it('counts the real deadline down, a second at a time, and stops the tick it blooms', () => {
    const { world: w } = nodeFloor()
    const at = w.mission.bloomTick!
    w.tick = at - 65
    const said: (number | undefined)[] = []
    for (let i = 0; i < 70; i++) {
      runTicks(w, new Map(), 1)
      said.push(bloomView(w.mission, w.tick)?.secondsLeft)
      expect(said.at(-1) === undefined, `tick ${w.tick - at}`).toBe(!!w.mission.bloomed)
    }
    expect([...new Set(said)]).toEqual([3, 2, 1, 0, undefined])
    expect(said.filter((s) => s === 0)).toHaveLength(1)
    expect(said.filter((s) => s === 2)).toHaveLength(30)
  })

  it('starts at forty, and is gone the tick the node dies', () => {
    const { world: w } = nodeFloor()
    w.mission.bloomTick = w.tick + 1200
    expect(bloomView(w.mission, w.tick)).toEqual({ secondsLeft: 40 })
    nodeOf(w).dead = true
    runTicks(w, new Map(), 1)
    expect(w.mission.complete).toBe(true)
    expect(bloomView(w.mission, w.tick)).toBeUndefined()
  })

  it('is on no floor that has nothing to bloom', () => {
    let others = 0
    for (let seed = 1; seed <= 12; seed++) {
      const s = new HostSession(seed, { sample: emptyInput })
      for (; s.world.floor < 7; nextFloor(s.world)) {
        const { template } = s.world.mission
        expect(s.renderView().bloom !== undefined, `${seed}/${s.world.floor} ${template}`).toBe(template === 'contain')
        if (template !== 'contain') others++
      }
    }
    expect(others).toBeGreaterThan(40)
  })

  it('never goes below nothing, and tells the time after a save', () => {
    expect(bloomView({ bloomTick: 10, complete: false }, 500)).toEqual({ secondsLeft: 0 })
    const { world: w } = nodeFloor()
    w.tick += 100
    expect(bloomView(deserializeWorld(serializeWorld(w)).mission, w.tick)).toEqual(bloomView(w.mission, w.tick))
  })

  it('leaves the world as it found it', () => {
    const s = nodeFloor()
    const before = JSON.stringify(serializeWorld(s.world))
    s.renderView()
    expect(JSON.stringify(serializeWorld(s.world))).toBe(before)
  })
})

describe('a friend`s phone', () => {
  it('shows the host`s clock, within a second, until it blooms', async () => {
    const rig = await coopRig()
    const { mission } = rig.hostSession.world
    Object.assign(mission, { template: 'contain', description: GOAL, complete: false, bloomTick: rig.hostSession.world.tick + 150, targetEntityId: rig.hostSession.self!.id })
    delete mission.bloomed
    const said: (number | undefined)[] = []
    for (let i = 0; i < 40; i++) {
      await rig.play({ frames: 10 })
      const theirs = rig.guestSession.peekView().bloom?.secondsLeft
      const ours = rig.hostSession.peekView().bloom?.secondsLeft
      if (ours !== undefined && theirs !== undefined) expect(Math.abs(theirs - ours)).toBeLessThanOrEqual(1)
      said.push(theirs)
    }
    const heard = said.filter((s) => s !== undefined)
    expect(heard.length).toBeGreaterThan(5)
    expect(heard, 'never runs backwards').toEqual([...heard].sort((a, b) => b! - a!))
    expect(said.at(-1), 'it bloomed').toBeUndefined()
    expect(rig.guestSession.peekView().missionText).toMatch(/It has bloomed$/)
  })
})

describe('the words', () => {
  it('say when, in place of "before"', () => {
    expect(missionChipText(goal({ bloom: { secondsLeft: 23 } }))).toBe('Floor 6 — Burn back the Spore Node in the security post · blooms in 23s')
    expect(missionChipText(goal())).toBe(`Floor 6 — ${GOAL}`)
  })

  it('keep the room and the clock in every shorter way to say it but the last few', () => {
    const lines = missionChipLines(goal({ bloom: { secondsLeft: 7 }, lockdown: {} }))
    for (const line of lines) expect(line).toMatch(/7s$/)
    expect(lines).toContain('…security post · 7s')
    lines.slice(1).forEach((line, i) => expect(line.length).toBeLessThan(lines[i].length))
  })

  it('put the clock after words it does not know, and say nothing of it once the job is done', () => {
    expect(missionChipText(goal({ missionText: 'Mind the thing', bloom: { secondsLeft: 3 } }))).toBe('Floor 6 — Mind the thing · blooms in 3s')
    expect(missionChipText(goal({ missionComplete: true, bloom: { secondsLeft: 3 } }))).toBe('Floor 6 — LAUNCH BAY is open!')
  })

  it('leave the list of jobs alone, which would be rebuilt every second', () => {
    const v = { ...goal({ bloom: { secondsLeft: 23 } }), gameOver: false, entities: [] }
    expect(missionObjectives(v)).toEqual(missionObjectives({ ...v, bloom: { secondsLeft: 22 } }))
  })

  it('are late from ten down, and never without a clock', () => {
    expect(HURRY_SECONDS).toBe(10)
    expect([11, 10, 1, 0].map((secondsLeft) => isLate(goal({ bloom: { secondsLeft } })))).toEqual([false, true, true, true])
    expect(isLate(goal())).toBe(false)
    expect(isLate(goal({ missionComplete: true, bloom: { secondsLeft: 2 } }))).toBe(false)
  })
})

describe('on the screen', () => {
  let mount: HTMLElement
  let looked = 0
  let room = 340
  const chip = (): HTMLElement => mount.querySelector<HTMLElement>('[data-mission-chip]')!
  const mark = (name: 'target' | 'edge'): HTMLElement => mount.querySelector<HTMLElement>(`[data-mission-marker="${name}"]`)!
  beforeEach(() => {
    document.body.innerHTML = ''
    mount = document.createElement('div')
    document.body.appendChild(mount)
    looked = 0
    room = 340
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      looked++
      return this.textContent!.length * 7
    })
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return Math.min(room, this.textContent!.length * 7)
    })
  })
  afterEach(() => vi.restoreAllMocks())

  /** The floor's own view, with the player `away` tiles left of the node. */
  const stage = (away: number) => {
    const s = nodeFloor()
    const at = nodeOf(s.world).pos
    Object.assign(s.self!.pos, { x: at.x - away, y: at.y })
    const panel = createMissionPanel(mount, { cameraSource: () => ({ ...s.self!.pos, zoom: 1, screenW: 852, screenH: 393 }) })
    const show = (over: Partial<RenderView> = {}): void => panel.update({ ...s.renderView(), ...over })
    return { s, show }
  }

  it('is at the arrow while the node is far, and on the node when it is near', () => {
    const far = stage(60)
    far.show({ bloom: { secondsLeft: 23 } })
    expect(mark('edge').style.display).toBe('flex')
    expect(mark('edge').textContent).toMatch(/🎯 \d+m · 23s$/)
    far.show({ bloom: undefined })
    expect(mark('edge').textContent).toMatch(/🎯 \d+m$/)
    mount.replaceChildren()
    const near = stage(3)
    near.show({ bloom: { secondsLeft: 9 } })
    expect(mark('target').style.display).toBe('block')
    expect(mark('target').textContent).toBe('🎯 9s')
    near.show({ bloom: undefined })
    expect(mark('target').textContent).toBe('🎯')
  })

  it('never follows you to the way out', () => {
    const { s, show } = stage(3)
    s.world.mission.complete = true
    const { exit } = s.world.level
    for (const away of [2, 60]) {
      Object.assign(s.self!.pos, { x: exit.x + 0.5 - away, y: exit.y + 0.5 })
      show({ bloom: { secondsLeft: 9 } })
      expect(mark(away < 9 ? 'target' : 'edge').textContent).toMatch(away < 9 ? /^🏁$/ : /LAUNCH BAY · \d+m$/)
    }
  })

  it('turns all three, once, and turns them back', () => {
    const { show } = stage(60)
    show({ bloom: { secondsLeft: 11 } })
    const calm = [chip(), mark('edge'), mark('target')].map((e) => e.style.color)
    show({ bloom: { secondsLeft: 10 } })
    const late = [chip(), mark('edge'), mark('target')].map((e) => e.style.color)
    expect(new Set(late).size).toBe(1)
    calm.forEach((c, i) => expect(c).not.toBe(late[i]))
    show({ bloom: undefined })
    expect([chip(), mark('edge'), mark('target')].map((e) => e.style.color)).toEqual(calm)
    const seen = new MutationObserver(() => {})
    seen.observe(chip(), { attributes: true })
    for (let i = 0; i < 5; i++) show({ bloom: undefined })
    expect(seen.takeRecords(), 'the page is left alone').toHaveLength(0)
  })

  it('is measured once a second, not once for every way to say it', () => {
    const { show } = stage(60)
    show({ missionText: GOAL, bloom: { secondsLeft: 38 } })
    const first = chip().textContent!
    expect(first).toBe('Burn back Spore Node in security post · 38s ▸')
    expect(looked).toBeGreaterThan(2)
    looked = 0
    for (let s = 37; s >= 11; s--) for (let i = 0; i < 5; i++) show({ missionText: GOAL, bloom: { secondsLeft: s } })
    expect(looked).toBe(27)
    expect(chip().textContent).toBe(first.replace('38s', '11s'))
  })

  it('goes on counting on a screen too small for any of it', () => {
    room = 20
    const { show } = stage(60)
    for (const s of [14, 13, 12]) {
      show({ missionText: GOAL, bloom: { secondsLeft: s } })
      expect(chip().textContent).toBe(`…${s}s ▸`)
    }
  })

  it('finds the room again when the goal, the page or the number of digits changes', () => {
    const { show } = stage(60)
    show({ missionText: GOAL, bloom: { secondsLeft: 12 } })
    show({ missionText: 'Burn it before it blooms', bloom: { secondsLeft: 12 } })
    expect(chip().textContent).toBe('Floor 6 — Burn it · blooms in 12s ▸')
    show({ missionText: GOAL, bloom: { secondsLeft: 11 } })
    expect(chip().textContent).toBe('Burn back Spore Node in security post · 11s ▸')
    expect(chip().scrollWidth).toBeLessThanOrEqual(340)
  })
})
