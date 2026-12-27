// Test harness: the real GameRenderer without a GPU. Pixi's Application is the
// one thing faked; every layer, model and event reader in renderer.ts runs as it
// does on a phone, and the ledger spies on what each of them was handed.
//
// The caller mocks two modules, since vi.mock must sit in the test file:
//   vi.mock('pixi.js', async (load) => fakePixi(await load()))
//   vi.mock('./themeLoader', () => fakeThemeLoader)

import type * as Pixi from 'pixi.js'

/** pixi.js with an Application that never touches a canvas. */
export const fakePixi = <P extends typeof Pixi>(pixi: P): P => {
  class Application {
    canvas = document.createElement('canvas')
    stage = new pixi.Container()
    screen = { x: 0, y: 0, width: 800, height: 400 }
    renderer = {
      background: { color: 0 },
      generateTexture: () => pixi.Texture.EMPTY,
      extract: { canvas: () => document.createElement('canvas') },
      render: () => {},
      resolution: 1,
      heard: {} as Record<string, () => void>,
      on(this: { heard: Record<string, () => void> }, type: string, f: () => void) {
        this.heard[type] = f
      },
    }
    resize = (): void => {}
    init = async (): Promise<void> => {}
  }
  return { ...pixi, Application: Application as unknown as typeof pixi.Application }
}

/** No packs to fetch: every texture falls back to procedural art. */
export const fakeThemeLoader = {
  loadThemeChain: async () => [],
  loadSpriteTextures: async () => ({}),
  listThemes: async () => [],
}
