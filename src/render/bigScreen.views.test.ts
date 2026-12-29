// @vitest-environment happy-dom
//
// The set is wheeled in while they are already playing. Nobody looks away.

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { installStage, type Stage } from '../ui/orientation'
import { BackbufferPipeline } from './backbuffer'

vi.mock('pixi.js', async (load) => (await import('./rendererTestkit')).fakePixi(await load<typeof import('pixi.js')>()))
vi.mock('./themeLoader', async () => (await import('./rendererTestkit')).fakeThemeLoader)

let createRenderer: typeof import('./renderer').createRenderer
beforeAll(async () => {
  ;({ createRenderer } = await import('./renderer'))
}, 60_000)

let stage: Stage | undefined
afterEach(() => {
  stage?.dispose()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
const glass = (innerWidth: number, innerHeight: number): void => {
  stage?.dispose()
  const win = { innerWidth, innerHeight, addEventListener: () => {}, removeEventListener: () => {} }
  stage = installStage(document.createElement('div'), { coarsePrimary: false }, win as unknown as Window)
}

describe('the picture on a page drawn larger', () => {
  it('has a pixel for each one of the glass, and the world as close as the words', async () => {
    const density = vi.spyOn(BackbufferPipeline.prototype, 'setDensity')
    vi.stubGlobal('devicePixelRatio', 1)
    glass(960, 540)
    const renderer = await createRenderer(document.body)
    const now = (): number[] => [renderer.app.renderer.resolution, renderer.camera.unit, density.mock.lastCall![0], renderer.camera.zoom]
    expect(now()).toEqual([1, 1, 1, 1])
    const again = vi.spyOn(renderer.app, 'resize')
    glass(1920, 1080)
    renderer.resize()
    expect(now()).toEqual([2, 0.5, 2, 1])
    expect(again).toHaveBeenCalledTimes(1)
    vi.stubGlobal('devicePixelRatio', 3) // capped at two, on a sofa as in a hand
    renderer.resize()
    expect(now()).toEqual([4, 0.5, 2, 1])
    glass(852, 393)
    renderer.resize()
    expect(now()).toEqual([2, 1, 1, 1])
  })

  it('starts so, when the set was on from the beginning', async () => {
    vi.stubGlobal('devicePixelRatio', 1)
    glass(2880, 1620)
    const renderer = await createRenderer(document.body)
    expect([renderer.app.renderer.resolution, renderer.camera.unit]).toEqual([3, 1 / 3])
  })

  it('lies on the glass pixel for pixel when the scale does not come out even, and is left alone on a phone', async () => {
    vi.stubGlobal('devicePixelRatio', 1)
    glass(1366, 768) // 1.4222 times, on a page of 961 by 540
    const renderer = await createRenderer(document.body)
    const { app } = renderer
    const { heard } = app.renderer as unknown as { heard: Record<string, () => void> }
    Object.assign(app.canvas, { width: 1367, height: 768 })
    app.canvas.style.width = '961px'
    heard.resize()
    const [w, h] = [parseFloat(app.canvas.style.width), parseFloat(app.canvas.style.height)]
    expect([w * app.renderer.resolution, h * app.renderer.resolution].map((v) => +v.toFixed(3))).toEqual([1367, 768])
    glass(852, 393)
    app.canvas.style.width = '852px'
    heard.resize()
    expect(app.canvas.style.width).toBe('852px')
  })
})
