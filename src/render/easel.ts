import { BigPool, Container, type GenerateTextureOptions, type Renderer, type RenderGroup } from 'pixi.js'

/**
 * All the art is drawn once at the start: a sketch of each thing is set up, photographed
 * (generateTexture) and thrown away, eleven hundred of them. Pixi puts each on a stand of
 * its own and keeps the stand, 5 kB of buffers, for as long as the page lives. The stands
 * go back to its own store here, so that one does for all.
 */
export const oneEasel = (renderer: Pick<Renderer, 'generateTexture'>): void => {
  const photograph = renderer.generateTexture.bind(renderer)
  renderer.generateTexture = (what: GenerateTextureOptions | Container) => {
    const sketch = what instanceof Container ? what : what.target
    // One that stays (whiteFrames.ts) keeps its stand, and is told this once.
    if (!sketch.renderGroup)
      sketch.once('destroyed', () => {
        const mine = sketch as { renderGroup: RenderGroup | null }
        if (mine.renderGroup) BigPool.return(mine.renderGroup)
        mine.renderGroup = null
      })
    return photograph(what)
  }
}
