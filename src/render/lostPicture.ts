// The last thing the phone did before it slept was tidy up, and what it threw out was
// every drawing of the station. The corridors were still there. Nobody could see them.

import { Text, type Container } from 'pixi.js'

/** The picture lives on the graphics chip, and the chip belongs to the phone: it may take
 * it away (another app needs the room, the driver has fallen over) and give an empty one
 * back. What pixi keeps a copy of it puts there again by itself. Art that was drawn once
 * on the chip and nowhere else is gone, and has to be drawn again. */
export interface Picture {
  /** Nothing to see, or not all of it yet. */
  readonly gone: boolean
}

/** Pixi's renderer, as far as this goes. */
export interface Drawer {
  render(...what: unknown[]): void
  gl?: Pick<WebGL2RenderingContext, 'isContextLost'>
  uniformGroup?: { _uniformGroupSyncHash: Record<string, unknown> }
  renderTarget?: { _renderSurfaceToRenderTargetHash: Map<unknown, unknown> }
}

export const watchPicture = (
  canvas: Pick<HTMLCanvasElement, 'addEventListener'>,
  renderer: Drawer,
  /** Draws all of it again, on the chip there is now. */
  redraw: () => Promise<void>,
  /** It is all there again. */
  whole: () => void = () => {},
): Picture => {
  let losses = 0
  let gone = false
  const dead = (): boolean => renderer.gl?.isContextLost() ?? false
  // Nothing is drawn on a chip that is not there. It is not only for nothing: pixi asks
  // it how its shaders turned out, hears nothing, and goes by that ever after.
  const draw = renderer.render.bind(renderer)
  renderer.render = (...what) => {
    if (dead()) return
    try {
      draw(...what)
    } catch (err) {
      if (!dead()) throw err // it went in the middle of a stroke
    }
  }
  canvas.addEventListener('webglcontextlost', () => {
    losses++
    gone = true
  })
  canvas.addEventListener('webglcontextrestored', () => {
    // Two things pixi keeps that belong to the chip before this one.
    if (renderer.uniformGroup) renderer.uniformGroup._uniformGroupSyncHash = {} // what it heard in the middle of that stroke
    renderer.renderTarget?._renderSurfaceToRenderTargetHash.clear() // everything that was ever drawn on: all of the old art
    const mine = losses
    const done = (): void => {
      if (mine !== losses) return // it went again meanwhile, and there is one more to come
      gone = false
      whole()
    }
    redraw().then(done, (err) => {
      console.warn('[picture] could not draw all of it again', err)
      done() // half a station is better than a page that waits for the rest
    })
  })
  return {
    get gone() {
      return gone || dead()
    },
  }
}

/** A word is written on a drawing board, put on the chip, and the board is wiped for the
 * next one: pixi has no copy of it either. Lets go of them all, to be written anew. */
export const lettersAgain = (root: Container): void => {
  if (root instanceof Text) root.unload()
  for (const child of root.children) lettersAgain(child)
}

const NOTHING = 'data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=#'

/** Stands in on a card for the picture of a thing that was asked for in the dark. */
export const lateImage = (key: string): string => NOTHING + encodeURIComponent(key)

/** The dark is over: every card on the page gets the picture it asked for. */
export const bringLateImages = (page: ParentNode, picture: (key: string) => string | undefined): void => {
  for (const img of page.querySelectorAll('img')) if (img.src.startsWith(NOTHING)) img.src = picture(decodeURIComponent(img.src.slice(NOTHING.length))) ?? img.src
}
