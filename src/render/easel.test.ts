import { Container, Graphics, Sprite, type GenerateTextureOptions, type RenderGroup, type Texture } from 'pixi.js'
import { describe, expect, it } from 'vitest'
import { oneEasel } from './easel'

/** As pixi does it: whatever is drawn is put on a stand first, a render group. */
const studio = () => {
  const stands = new Set<RenderGroup>()
  const photographed: unknown[] = []
  const renderer = {
    generateTexture: (what: GenerateTextureOptions | Container): Texture => {
      const sketch = what instanceof Container ? what : what.target
      sketch.enableRenderGroup()
      stands.add(sketch.renderGroup)
      photographed.push(what)
      return `picture ${photographed.length}` as unknown as Texture
    },
  }
  oneEasel(renderer)
  return { renderer, stands, photographed }
}

describe('one easel for all', () => {
  it('eleven hundred sketches, one stand', () => {
    const { renderer, stands } = studio()
    for (let i = 0; i < 1100; i++) {
      const g = new Graphics().rect(0, 0, 32, 32).fill(0xffffff)
      renderer.generateTexture(g)
      g.destroy()
    }
    expect(stands.size).toBe(1)
  })

  it('so do those that come with a frame, and with things on them', () => {
    const { renderer, stands } = studio()
    for (let i = 0; i < 20; i++) {
      const target = new Container({ children: [new Sprite(), new Graphics()] })
      renderer.generateTexture({ target, resolution: 2 })
      target.destroy({ children: true })
    }
    expect(stands.size).toBe(1)
  })

  it('two at a time have two', () => {
    const { renderer, stands } = studio()
    const [a, b] = [new Graphics(), new Graphics()]
    renderer.generateTexture(a)
    renderer.generateTexture(b)
    expect(stands.size).toBe(2)
    a.destroy()
    b.destroy()
    const c = new Graphics()
    renderer.generateTexture(c)
    expect(stands.size).toBe(2)
    c.destroy()
  })

  it('one that is photographed again and again keeps its own, and gives back one', () => {
    const { renderer, stands } = studio()
    const table = new Container({ children: [new Sprite()] })
    for (let i = 0; i < 50; i++) renderer.generateTexture(table)
    expect(stands.size).toBe(1)
    expect(table.listenerCount('destroyed')).toBe(1)
    const own = table.renderGroup
    table.destroy({ children: true })
    const [a, b] = [new Graphics(), new Graphics()]
    renderer.generateTexture(a)
    renderer.generateTexture(b)
    expect(a.renderGroup).toBe(own)
    expect(b.renderGroup).not.toBe(own) // or two sketches would be drawn on one stand
  })

  it('the picture comes out, of just what was asked for', () => {
    const { renderer, photographed } = studio()
    const g = new Graphics()
    const what = { target: g, resolution: 3 }
    expect(renderer.generateTexture(what)).toBe('picture 1')
    expect(photographed).toEqual([what])
  })
})
