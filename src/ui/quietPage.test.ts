// @vitest-environment happy-dom
//
// Nothing has happened since the last frame, so nothing is written to the page. The
// exit arrow and three buttons of a menu that was not even open used to say the same
// words again sixty times a second, and each time the phone laid the page out anew.
import { beforeEach, describe, expect, it } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import { createHud } from './hud'
import { createMissionPanel } from './missionPanel'
import { createPauseOverlay } from './pauseOverlay'
import { createScreens } from './screens'
import { say } from './say'

const player = (id: number, x: number, y: number): Entity => {
  const e = makeEntity('player', 'player', x, y)
  e.id = id
  e.health = { hp: 100, max: 100, iframes: 0 }
  e.playerCtl = { playerId: id - 1 } as Entity['playerCtl']
  return e
}
const viewAt = (x: number, tick: number, over: Partial<RenderView> = {}): RenderView => {
  const self = player(1, x, 100)
  return {
    entities: [self, player(2, 20, 55), player(3, 190, 180)],
    events: [],
    tick,
    runEpoch: 1,
    level: { w: 200, h: 200, exit: { x: 20, y: 55 } },
    floor: 1,
    missionText: 'Extract the canister',
    missionComplete: true,
    gameOver: false,
    self,
    ...over,
  } as unknown as RenderView
}

let mount: HTMLElement
beforeEach(() => {
  document.body.innerHTML = ''
  mount = document.createElement('div')
  document.body.appendChild(mount)
})

/** Everything on screen in a run, and what a frame writes to the page. */
const page = () => {
  let at = { x: 100, y: 100 }
  const camera = () => ({ ...at, zoom: 1, screenW: 1280, screenH: 720 })
  const parts = [createHud(mount), createScreens(mount, undefined, camera), createMissionPanel(mount, { cameraSource: camera })]
  const pause = createPauseOverlay(mount, { onResume: () => {}, onNewSeed: () => {}, onRestart: () => {}, onMainMenu: () => {} } as unknown as Parameters<typeof createPauseOverlay>[1])
  const seen = new MutationObserver(() => {})
  seen.observe(mount, { subtree: true, childList: true, characterData: true, attributes: true, attributeOldValue: true })
  return (view: RenderView, paused = false): MutationRecord[] => {
    at = { ...view.self!.pos }
    for (const p of parts) p.update(view)
    pause.update(paused, view)
    return seen.takeRecords()
  }
}
const words = (records: MutationRecord[]): string[] => records.filter((r) => r.type !== 'attributes').map((r) => r.target.textContent ?? '')
/** Style writes that left the style as it was cost the browser nothing. */
const real = (records: MutationRecord[]): MutationRecord[] => records.filter((r) => r.type !== 'attributes' || r.oldValue !== (r.target as HTMLElement).getAttribute(r.attributeName!))

describe('a frame in which nothing happened', () => {
  it.each([
    ['with the exit and two friends off screen', {}],
    ['with the exit in sight', { level: { w: 200, h: 200, exit: { x: 103, y: 100 } } }],
    ['with a job still to do', { missionComplete: false, missionTargetId: 2 }],
    ['when the run is over', { gameOver: true }],
  ] as [string, Partial<RenderView>][])('writes nothing to the page, %s', (_, over) => {
    const frame = page()
    expect(words(frame(viewAt(100, 1, over)))).not.toEqual([])
    frame(viewAt(100, 2, over))
    for (let t = 3; t < 33; t++) expect(real(frame(viewAt(100, t, over)))).toEqual([])
  })

  it('nor with the menu open', () => {
    const frame = page()
    frame(viewAt(100, 1), true)
    frame(viewAt(100, 2), true)
    for (let t = 3; t < 13; t++) expect(real(frame(viewAt(100, t), true))).toEqual([])
  })
})

describe('a frame in which something did', () => {
  it('walking: the arrows move, and their words change only with the metre', () => {
    const frame = page()
    frame(viewAt(100, 1))
    const said: string[] = []
    let moved = 0
    for (let i = 1; i <= 60; i++) {
      const records = frame(viewAt(100 + i * 0.05, i + 1))
      said.push(...words(records))
      moved += real(records).length
    }
    // Three metres, two friends and an exit. (One write can be two records.)
    expect(said.filter((text, i) => text !== said[i - 1])).toEqual(['LAUNCH BAY · 92m', 'P2 · 93m', 'P3 · 119m', 'LAUNCH BAY · 93m', 'P2 · 94m', 'P3 · 118m', 'LAUNCH BAY · 94m'])
    expect(said.length).toBeLessThanOrEqual(14)
    expect(moved).toBeGreaterThan(60)
  })

  it('a button that was armed goes back to its own words when the menu shuts', () => {
    const frame = page()
    frame(viewAt(100, 1), true)
    const button = [...mount.querySelectorAll('button')].find((b) => b.textContent === 'Main menu')!
    button.click()
    expect(button.textContent).not.toBe('Main menu')
    frame(viewAt(100, 2))
    expect(button.textContent).toBe('Main menu')
  })

  it('say: puts it there, changes it, and can take it away', () => {
    const el = document.createElement('p')
    for (const text of ['one', 'two', '', 'two']) {
      say(el, text)
      expect(el.textContent).toBe(text)
    }
  })
})
