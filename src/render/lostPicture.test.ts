// @vitest-environment happy-dom
import { Container, Text } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import { bringLateImages, lateImage, lettersAgain, watchPicture, type Drawer } from './lostPicture'

/** A phone that takes its chip away and gives another back, and a page drawing on it. */
const phone = () => {
  const canvas = document.createElement('canvas')
  let lost = false
  const strokes: unknown[] = []
  let stroke = (what: unknown): void => void strokes.push(what)
  const renderer = {
    gl: { isContextLost: () => lost },
    render: (what: unknown) => stroke(what),
    uniformGroup: { _uniformGroupSyncHash: { group: 'how to fill it in' } as Record<string, unknown> },
    renderTarget: { _renderSurfaceToRenderTargetHash: new Map<unknown, unknown>([['old art', 'its easel']]) },
  }
  const drawings: { done: () => void; fail: (why: Error) => void }[] = []
  const whole = vi.fn()
  const picture = watchPicture(canvas, renderer as unknown as Drawer, () => new Promise<void>((done, fail) => drawings.push({ done, fail })), whole)
  return {
    picture,
    renderer,
    strokes,
    drawings,
    whole,
    /** The chip is gone at once; the page hears of it a moment later. */
    dies: () => void (lost = true),
    hears: () => canvas.dispatchEvent(new Event('webglcontextlost')),
    takes: () => {
      lost = true
      canvas.dispatchEvent(new Event('webglcontextlost'))
    },
    gives: () => {
      lost = false
      canvas.dispatchEvent(new Event('webglcontextrestored'))
    },
    whileDrawing: (f: (what: unknown) => void) => void (stroke = f),
  }
}
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

describe('the picture', () => {
  it('is there until the phone takes it, and again once all of it is drawn anew', async () => {
    const p = phone()
    expect(p.picture.gone).toBe(false)
    p.takes()
    expect(p.picture.gone).toBe(true)
    expect(p.drawings).toHaveLength(0) // there is nothing to draw on yet
    p.gives()
    await settle()
    expect(p.picture.gone).toBe(true) // an empty chip is no picture
    expect(p.whole).not.toHaveBeenCalled()
    p.drawings[0].done()
    await settle()
    expect(p.picture.gone).toBe(false)
    expect(p.whole).toHaveBeenCalledTimes(1)
  })

  it('is gone from the moment the chip is, before the page is told', () => {
    const p = phone()
    p.dies()
    expect(p.picture.gone).toBe(true)
  })

  it('is not whole for a drawing that was begun on the chip before', async () => {
    const p = phone()
    p.takes()
    p.gives()
    p.takes()
    p.drawings[0].done()
    await settle()
    expect(p.picture.gone).toBe(true)
    p.gives()
    p.drawings[1].done()
    await settle()
    expect(p.picture.gone).toBe(false)
    expect(p.whole).toHaveBeenCalledTimes(1)
  })

  it('is not whole either when the first drawing is done after the chip is back a second time', async () => {
    const p = phone()
    p.takes()
    p.gives()
    p.takes()
    p.gives()
    p.drawings[0].done()
    await settle()
    expect(p.picture.gone).toBe(true)
    p.drawings[1].done()
    await settle()
    expect(p.picture.gone).toBe(false)
  })

  it('that cannot all be drawn is shown as far as it goes, and the console says why', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const p = phone()
    p.takes()
    p.gives()
    p.drawings[0].fail(new Error('no more paint'))
    await settle()
    expect(p.picture.gone).toBe(false)
    expect(p.whole).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0])).toMatch(/no more paint/)
    warn.mockRestore()
  })

  it('a page without a chip of its own never misses it', () => {
    const strokes: unknown[] = []
    const renderer: Drawer = { render: (...what) => void strokes.push(what) }
    const picture = watchPicture(document.createElement('canvas'), renderer, async () => {})
    renderer.render('a door', 'ajar')
    expect(picture.gone).toBe(false)
    expect(strokes).toEqual([['a door', 'ajar']])
  })
})

describe('a stroke', () => {
  it('goes to the chip that is there', () => {
    const p = phone()
    p.renderer.render('a door')
    expect(p.strokes).toEqual(['a door'])
  })

  it('is not made on one that is not', () => {
    const p = phone()
    p.dies()
    p.renderer.render('a door')
    p.hears()
    p.renderer.render('a door')
    expect(p.strokes).toEqual([])
    p.gives()
    p.renderer.render('the same door')
    expect(p.strokes).toEqual(['the same door']) // the drawing anew needs it
  })

  it('that the chip is taken from under is nobody\'s fault', () => {
    const p = phone()
    p.whileDrawing(() => {
      p.dies()
      throw new TypeError("Cannot read properties of undefined (reading 'value')")
    })
    expect(() => p.renderer.render('a door')).not.toThrow()
  })

  it('that goes wrong on a good chip is heard of', () => {
    const p = phone()
    p.whileDrawing(() => {
      throw new Error('no such door')
    })
    expect(() => p.renderer.render('a door')).toThrow('no such door')
  })
})

describe('a new chip', () => {
  it('makes pixi forget what it knew of the old one', () => {
    const p = phone()
    p.takes()
    expect(p.renderer.renderTarget._renderSurfaceToRenderTargetHash.size).toBe(1)
    p.gives()
    expect(p.renderer.uniformGroup._uniformGroupSyncHash).toEqual({})
    expect(p.renderer.renderTarget._renderSurfaceToRenderTargetHash.size).toBe(0)
  })
})

describe('the words on the glass', () => {
  it('are all let go of, however deep they hang, and nothing else is', () => {
    const root = new Container()
    const sign = new Container()
    const words = [new Text({ text: 'Pick lock' }), new Text({ text: '2.0s' })]
    const let_go = vi.fn()
    for (const w of words) w.on('unload' as never, let_go)
    sign.addChild(words[1])
    root.addChild(words[0], new Container({ children: [sign] }))
    lettersAgain(root)
    expect(let_go).toHaveBeenCalledTimes(2)
  })

  it('and a text that is the root itself', () => {
    const word = new Text({ text: 'Exit' })
    const let_go = vi.fn()
    word.on('unload' as never, let_go)
    lettersAgain(word)
    expect(let_go).toHaveBeenCalledTimes(1)
  })
})

describe('a card asked for in the dark', () => {
  const page = (...keys: string[]): HTMLElement => {
    const el = document.createElement('div')
    el.innerHTML = keys.map((k) => `<img src="${lateImage(k)}">`).join('') + '<img src="data:image/png;base64,AAAA">'
    return el
  }
  const srcs = (el: HTMLElement): string[] => [...el.querySelectorAll('img')].map((i) => i.src)

  it('gets the pictures it asked for, each its own', () => {
    const el = page('door', 'gun:rivetDriver')
    bringLateImages(el, (key) => `data:image/png;base64,${key}`)
    expect(srcs(el)).toEqual(['data:image/png;base64,door', 'data:image/png;base64,gun:rivetDriver', 'data:image/png;base64,AAAA'])
  })

  it('keeps an empty place for one that has no picture', () => {
    const el = page('ghost')
    bringLateImages(el, () => undefined)
    expect(srcs(el)[0]).toBe(lateImage('ghost'))
    bringLateImages(el, () => 'data:image/png;base64,AAAA')
    expect(srcs(el)[0]).toBe('data:image/png;base64,AAAA')
  })

  it('takes a key with anything in it through an attribute', () => {
    const el = page('wall "7" & <co> #100%')
    const asked: string[] = []
    bringLateImages(el, (key) => (asked.push(key), undefined))
    expect(asked).toEqual(['wall "7" & <co> #100%'])
  })
})
