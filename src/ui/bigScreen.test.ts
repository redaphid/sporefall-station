// @vitest-environment happy-dom
//
// Saturday, the big television, and somebody reading "Ex-tract the…" out loud.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { homeZoom, worldScale } from '../render/bigScreen'
import { Camera } from '../render/camera'
import type { Container } from 'pixi.js'
import { clientToStage, currentScale, DRAWN_FOR, installStage, onStage, pickScale, stageSize, stageTransform, toStage, type Stage } from './orientation'

const desk = (vw: number, vh: number): number => pickScale({ vw, vh, coarsePrimary: false })

let stage: Stage | undefined
afterEach(() => stage?.dispose())
/** A page on a glass this big, and a way to change the glass. */
const page = (vw: number, vh: number, coarsePrimary = false) => {
  const el = document.createElement('div')
  const heard: Record<string, () => void> = {}
  const win = { innerWidth: vw, innerHeight: vh, addEventListener: (t: string, f: () => void) => (heard[t] = f), removeEventListener: () => {} }
  stage = installStage(el, { coarsePrimary }, win as unknown as Window)
  const changes = vi.fn()
  stage.onChange = changes
  return { el, changes, to: (w: number, h: number) => (Object.assign(win, { innerWidth: w, innerHeight: h }), heard.resize!()) }
}

describe('how much larger', () => {
  it.each([
    [960, 540, 1], [1280, 720, 4 / 3], [1920, 1080, 2], [2560, 1440, 8 / 3], [3840, 2160, 4],
    [1366, 768, 768 / 540], [1024, 768, 1024 / 960], // whichever side has less to spare
    [3440, 1440, 8 / 3], [1080, 1920, 1080 / 960], // very wide, and on end
  ])('%i x %i: %f', (w, h, k) => expect(desk(w, h)).toBeCloseTo(k, 10))

  it('nothing smaller than it was made for is touched, and nothing is ever drawn smaller', () => {
    for (const [w, h] of [[959, 2000], [2000, 539], [640, 480], [852, 393], [1, 1], [0, 0], [NaN, 800]] as const) expect(desk(w, h)).toBe(1)
  })

  it('a phone or a tablet in the hand is left alone, whatever its size', () => {
    for (const [vw, vh] of [[568, 320], [852, 393], [1024, 768], [1366, 1024], [1920, 1200], [390, 844]] as const)
      expect([vw, pickScale({ vw, vh, coarsePrimary: true })]).toEqual([vw, 1])
  })
})

describe('the page it is laid out on', () => {
  it('is never smaller than it was made for, and covers the glass to the last pixel', () => {
    for (let vw = 960; vw < 4000; vw += 61)
      for (let vh = 540; vh < 2300; vh += 47) {
        const k = desk(vw, vh)
        const { w, h } = stageSize(vw, vh, 0, k)
        expect(w >= DRAWN_FOR.w && h >= DRAWN_FOR.h && Number.isInteger(w) && Number.isInteger(h)).toBe(true)
        expect(w * k).toBeGreaterThan(vw - 0.01)
        expect(h * k).toBeGreaterThan(vh - 0.01)
        expect(w * k - vw).toBeLessThanOrEqual(k)
        expect(h * k - vh).toBeLessThanOrEqual(k)
      }
  })

  it('1920x1080 is 960x540, not a pixel over', () => expect(stageSize(1920, 1080, 0, 2)).toEqual({ w: 960, h: 540 }))

  it('is drawn larger by the element, and by nothing at all when there is nothing to do', () => {
    expect(stageTransform(1920, 0, 2)).toBe('scale(2)')
    expect(stageTransform(852, 0)).toBe('none')
    const { el } = page(1920, 1080)
    expect([el.style.width, el.style.height, el.style.transform]).toEqual(['960px', '540px', 'scale(2)'])
    expect(el.style.getPropertyValue('--sf-scale')).toBe('2')
  })

  it('a turned phone is turned and no more', () => {
    const { el } = page(1080, 1920, true)
    expect([el.style.width, el.style.height, el.style.transform]).toEqual(['1920px', '1080px', 'translate(1080px, 0px) rotate(90deg)'])
    expect(currentScale()).toBe(1)
    expect(toStage(0, 0)).toEqual({ x: 0, y: 1080 })
  })
})

describe('what a mouse points at', () => {
  it('is found where it is laid out, all over the glass', () => {
    page(1920, 1080)
    expect([toStage(0, 0), toStage(960, 540), toStage(1920, 1080)]).toEqual([{ x: 0, y: 0 }, { x: 480, y: 270 }, { x: 960, y: 540 }])
    expect(clientToStage(300, 90, 1920, 0, 3)).toEqual({ x: 100, y: 30 })
  })
})

describe('the window changes', () => {
  it('to twice the size: the same page, drawn larger, and whoever draws on it is told', () => {
    const { el, changes, to } = page(1920, 1080)
    to(3840, 2160)
    expect([el.style.width, el.style.height, el.style.transform]).toEqual(['960px', '540px', 'scale(4)'])
    expect(currentScale()).toBe(4)
    expect(changes).toHaveBeenCalledTimes(1)
  })

  it('in height alone: told as well', () => {
    const { changes, to } = page(1920, 1080)
    to(1920, 810)
    expect(currentScale()).toBe(1.5)
    expect(changes).toHaveBeenCalledTimes(1)
    to(1920, 810)
    expect(changes).toHaveBeenCalledTimes(1)
  })
})

describe('the world on it', () => {
  const drawn = (c: Camera): number => {
    const world = { scale: { x: 1, set(v: number) { this.x = v } }, position: { set() {} } } as unknown as Container
    for (let i = 0; i < 300; i++) {
      c.update(1 / 60)
      c.apply(world, 960, 540, 400, 400)
    }
    return world.scale.x
  }

  it('a zoom means the same pixels of the glass on every screen', () => {
    for (const [w, h] of [[960, 540], [1366, 768], [1920, 1080], [3840, 2160]] as const) expect(worldScale(desk(w, h)) * desk(w, h)).toBeCloseTo(1, 12)
  })

  it.each([[960, 540], [1280, 720], [1366, 768], [1920, 1080], [2560, 1440], [3840, 2160]])('%i x %i starts thirty tiles across and seventeen down', (w, h) => {
    const T = 32 * homeZoom(desk(w, h)) // px of the glass
    expect(w / T).toBeGreaterThanOrEqual(29.9)
    expect(w / T).toBeLessThan(32)
    expect(h / T).toBeCloseTo(16.875, 0)
  })

  it('a phone or a tablet starts where it always did', () => {
    for (const [vw, vh] of [[568, 320], [852, 393], [1024, 768], [1920, 1200]] as const) expect(homeZoom(pickScale({ vw, vh, coarsePrimary: true }))).toBe(1)
  })

  it('who never chose starts close, and gets the start of the next screen when it is wheeled in', () => {
    const c = new Camera()
    c.setUnit(1 / 2, homeZoom(2))
    expect([c.zoom, c.zoomTarget]).toEqual([1, 2])
    c.setUnit(1 / 4, homeZoom(4))
    expect([c.zoom, c.zoomTarget]).toEqual([1, 4])
    c.setUnit(1, homeZoom(1))
    expect([c.zoom, c.zoomTarget]).toEqual([1, 1])
  })

  it('who chose keeps it to the pixel, on the television too, until they reset it', () => {
    const c = new Camera()
    c.setUnit(1 / 2, homeZoom(2))
    c.snapZoom(1.3)
    expect(drawn(c) * 2).toBeCloseTo(1.3, 10)
    c.setUnit(1 / 4, homeZoom(4))
    expect(c.zoomTarget).toBe(1.3)
    c.resetZoom()
    expect(drawn(c)).toBe(1)
  })

  it('the zoom they chose means what it meant, and is kept through a change of screen', () => {
    const c = new Camera()
    c.snapZoom(1.5)
    c.setUnit(0.5)
    expect([c.zoom, c.zoomTarget]).toEqual([0.75, 1.5]) // at once, not on its way there
    c.snapZoom(1.5) // a choice kept from last night is there from the first frame
    expect([c.zoom, c.zoomTarget]).toEqual([0.75, 1.5])
    expect(drawn(c)).toBe(0.75)
    c.setZoom(4)
    expect(drawn(c)).toBe(2)
    c.stepBack(0.7)
    expect(drawn(c)).toBe(0.35)
    c.stepBack()
    c.setUnit(1)
    c.snapZoom(3)
    expect([c.zoom, c.zoomTarget]).toEqual([3, 3])
  })
})

describe('lengths the browser measures on the glass', () => {
  /** What a length comes to on a page, as the browser would work it out. */
  const px = (el: HTMLElement, length: Parameters<typeof onStage>[0], [vw, vh]: readonly [number, number]): number => {
    const sum = onStage(length)
      .replace(/var\((--[\w-]+), ([^)]+)\)/g, (_, name: string, bare: string) => el.style.getPropertyValue(name) || bare)
      .replace(/([\d.]+)(vw|vh|vmin|vmax|px)/g, (_, n: string, unit: string) => String(+n * { px: 1, vw: vw / 100, vh: vh / 100, vmin: Math.min(vw, vh) / 100, vmax: Math.max(vw, vh) / 100 }[unit]!))
    return Function(`return ${sum.replaceAll('calc', '')}`)() as number
  }

  // Most phones are held upright with the turning locked, and then it is the game that
  // turns. A line of 78 in 100 was 78 in 100 of the wrong side: "…canister from the
  // security post", and what to do with it there fell off the end.
  it('a phone held upright has the room of one on its side, for every length there is', () => {
    for (const [w, h] of [[568, 320], [667, 375], [740, 360], [852, 393], [932, 430], [1366, 1024]] as const) {
      const side = page(w, h, true).el
      const upright = page(h, w, true).el
      expect(stageSize(h, w, 90)).toEqual({ w, h })
      for (const length of ['100vw', '78vw', '2.6vw', '52vh', '100vh', '25vmin', '254vmin', '90vmax'] as const)
        expect([w, length, px(upright, length, [h, w])]).toEqual([w, length, px(side, length, [w, h])])
      expect(px(upright, '100vw', [h, w])).toBeCloseTo(w, 9)
      expect(px(upright, '100vh', [h, w])).toBeCloseTo(h, 9)
    }
  })

  it('on a television they are brought onto the page it is laid out on', () => {
    const { el, to } = page(1920, 1080)
    expect(px(el, '52vh', [1920, 1080])).toBeCloseTo(0.52 * 540, 9)
    expect(px(el, '100vw', [1920, 1080])).toBeCloseTo(960, 9)
    expect(px(el, '10vmin', [1920, 1080])).toBeCloseTo(54, 9)
    to(1280, 640)
    expect(px(el, '100vh', [1280, 640])).toBeCloseTo(stageSize(1280, 640, 0, desk(1280, 640)).h, 9)
  })

  it('follow a phone that is turned in the hand', () => {
    const { el, to } = page(393, 852, true)
    const before = px(el, '78vw', [393, 852])
    to(852, 393)
    expect(px(el, '78vw', [852, 393])).toBe(before)
    to(800, 393) // the browser's bar comes in
    expect(px(el, '100vw', [800, 393])).toBeCloseTo(800, 9)
  })

  it('off the stage, and before there is one, they are what the browser says', () => {
    const bare = document.createElement('div')
    expect([px(bare, '50vw', [800, 400]), px(bare, '50vh', [800, 400]), px(bare, '50vmin', [800, 400])]).toEqual([400, 200, 200])
  })

  it('no style in the game uses one bare: on a television it would run off the page', () => {
    const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    expect(files.length).toBeGreaterThan(300)
    const bare = files.flatMap((f) =>
      readFileSync(join('src', f), 'utf8')
        .split('\n')
        .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line) && /\d(vw|vh|vmin|vmax|dvh|svh|lvh)\b/.test(line.replace(/onStage\('[\d.]+v\w+'\)/g, '')))
        .map((line) => `${f}: ${line.trim()}`),
    )
    expect(bare).toEqual([])
  })
})
