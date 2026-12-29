// The whole page on a workbench: the real main.ts, from the start menu to the frame loop.
// Only two things are stood in for: the picture (pixi wants a graphics chip) and the
// browser's service worker, whose place `night` takes. The new build comes when it is told.
//
// In a test file:
//   vi.mock('../render/renderer', async () => (await import('./bootTestkit')).noPicture())
//   vi.mock('./pwa', async () => (await import('./bootTestkit')).noWorker())
//   beforeEach(() => { vi.resetModules(); localStorage.clear() })
//   page('/'); await import('../main'); await menu(); click('Solo run'); await playing(); draw(60)

import { afterAll, vi } from 'vitest'
import type { Entity } from '../game/entity'
import type { World } from '../game/world'
import { createWebUpdater } from './webUpdate'

/** The night delivery. `comes`: a new build is down and complete. `swaps`: how often this
 * page has gone over to it. Kept on the window: a test loads the modules anew. */
interface Night {
  /** This build cannot draw on this phone. */
  broken: boolean
  swaps: number
  waiting: boolean
  comes: () => Promise<void>
}
const kept = globalThis as unknown as { __bench?: true; __night?: Night; __settings?: { open: boolean }; __glass?: { gone: boolean; alphas: number[]; time: number; maxFPS: number } }
export const night: Night = (kept.__night ??= { broken: false, swaps: 0, waiting: false, comes: () => Promise.reject(new Error('no page yet')) })

/** The settings panel: the picture draws it, so here it is only open or shut. */
export const settings = (kept.__settings ??= { open: false })

/** Whether the phone has taken the picture away, and how far into its tick each picture
 * was drawn, and how much time all of them have been told of.
 * `maxFPS`: how many a second pixi was asked for, 0 for all it can. */
export const glass = (kept.__glass ??= { gone: false, alphas: [], time: 0, maxFPS: 0 })

export const noWorker = () => ({
  registerPwa: () => {
    const updater = createWebUpdater({
      probe: () => Promise.resolve({ ok: true, status: 200, contentType: 'application/json', body: JSON.stringify({ current: { version: '1' } }) }),
      checkForWorker: () => Promise.resolve(),
      waiting: () => (night.waiting ? { postMessage: () => void night.swaps++ } : null),
      precacheEntries: () => Promise.resolve([{ url: 'https://x/assets/index-a.js', contentType: 'text/javascript' }]),
      reload: () => {},
      appVersion: '1',
    })
    night.comes = async () => {
      night.waiting = true
      await updater.onWorkerInstalled()
    }
    return updater
  },
})

const nothing = (): void => {}

export const noPicture = () => ({
  createRenderer: (mount: HTMLElement) => {
    if (night.broken) return Promise.reject(new Error('no light on this deck'))
    const canvas = document.createElement('canvas')
    mount.appendChild(canvas)
    return Promise.resolve({
      app: { canvas, screen: { width: 1280, height: 720 }, render: nothing, ticker: Object.defineProperty({ stop: nothing }, 'maxFPS', { set: (n: number) => void (glass.maxFPS = n) }) },
      camera: { x: 0, y: 0, zoom: 1, zoomTarget: 1, unit: 32, home: 1, steady: true, follow: nothing, snapTo: nothing, snapZoom: nothing, setZoom: nothing, resetZoom: nothing, stepBack: nothing },
      get pictureGone() {
        return glass.gone
      },
      draw: (_: unknown, alpha: number, dt: number) => void (glass.time += dt, glass.alphas.push(alpha)), resize: nothing, setLevel: nothing, setPads: nothing, setReticles: nothing, setUseSigns: nothing,
      setTheme: () => Promise.resolve(),
      entityThumb: nothing, weaponThumb: nothing, overHead: nothing,
      leftHanded: () => false,
      settingsUi: { open: () => void (settings.open = true), close: () => void (settings.open = false), isOpen: () => settings.open, sound: { on: () => true, flip: nothing } },
      signsNow: () => [],
      turnedMine: () => ({ times: 0 }),
      worldToScreen: () => ({ x: 0, y: 0 }),
    })
  },
})

/** What the page has set to come round later. A press settles after 50 ms; a test file
 * that ends on one is gone by then, and vitest has taken `document` with it. */
const due = new Set<ReturnType<typeof setTimeout>>()

/** Nothing of this page comes round any more. */
export const clearBench = (): void => {
  for (const timer of due) clearTimeout(timer)
  due.clear()
}

/** Who listens on the window. In a browser they go with their page, and here the window
 * outlives it: the last page would go on judging the presses on the next. */
const ears: Parameters<typeof window.addEventListener>[] = []

// Once a file: a mock's factory loads this module anew, in the middle of a test.
if (!kept.__bench) {
  kept.__bench = true
  const set = globalThis.setTimeout
  globalThis.setTimeout = Object.assign((...a: Parameters<typeof set>) => {
    const timer = set(...a)
    due.add(timer)
    return timer
  }, set)
  afterAll(clearBench)
  const listen = window.addEventListener.bind(window)
  window.addEventListener = (...a: Parameters<typeof listen>) => {
    ears.push(a)
    listen(...a)
  }
}

let frames: FrameRequestCallback[] = []
let clock = 0

/** An empty page at `path`, before the game's script. */
export const page = (path: string): void => {
  frames = []
  for (const [type, ear, how] of ears.splice(0)) window.removeEventListener(type, ear, how)
  document.head.innerHTML = ''
  Object.assign(night, { broken: false, swaps: 0, waiting: false })
  settings.open = false
  Object.assign(glass, { gone: false, alphas: [], time: 0, maxFPS: 0 })
  document.body.innerHTML = '<div id="stage"><div id="app"></div><div id="ui"><div data-role="boot-progress"><div data-part="text"></div></div></div></div>'
  history.replaceState(null, '', path)
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f))
  Object.assign(window, { __bootRetry: nothing, __bootAnew: (giveUp: () => void) => giveUp(), __bootAllIn: nothing })
}

export const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))

export const until = async (what: () => unknown, ms = 15_000): Promise<void> => {
  const end = Date.now() + ms
  while (!what()) {
    if (Date.now() > end) throw new Error(`never came: ${String(what)}`)
    await wait(5)
  }
}

/** The run on this page, as any build shows it. */
export const world = (): World => (window as unknown as { world: World }).world
export const me = (): Entity => world().entities.find((e) => e.playerCtl?.playerId === 0)!

export const menu = (): Promise<void> => until(() => document.querySelector('[data-role="start-menu"]'))
/** The station stands, and its first picture is out. Until then the glass goes on as it
 * does anywhere: a menu answers its press before it does the work (ui/heard.ts). From
 * here on only `draw` does. */
export const playing = async (): Promise<void> => {
  await until(() => {
    if (document.querySelector('[data-role="pause-button"]') && 'world' in window) return true
    draw()
    return false
  })
  await answered()
}

/** Draw `n` pictures, a tick of the station apart, or `ms`. */
export const draw = (n = 1, ms = 1000 / 30 + 0.01): void => {
  clock = Math.max(clock, performance.now())
  for (let i = 0; i < n; i++) {
    clock += ms
    const due = frames
    frames = []
    for (const f of due) f(clock)
  }
}

/** What was pressed has been done, and is on the glass. */
export const answered = async (): Promise<void> => {
  for (let i = 0; i < 2; i++) {
    draw()
    await wait(0)
  }
}

export const click = (text: string): void => {
  const buttons = [...document.querySelectorAll('button')]
  const button = buttons.find((b) => b.textContent.includes(text))
  if (!button) throw new Error(`no button "${text}" among: ${buttons.map((b) => b.textContent).join(' | ')}`)
  button.click()
}
export const press = (role: string): void => {
  const button = document.querySelector<HTMLElement>(`[data-role="${role}"]`)
  if (!button) throw new Error(`nothing here is called ${role}`)
  button.click()
}
