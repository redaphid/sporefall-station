// The red at the edges of your own screen: you were hit, or you are nearly dead.
//
// It used to be the whole screen, once for every hit. A hit can land every five
// ticks, so in a real fight the room blinked red six times a second, and hid the
// very shots that were doing it. So the middle stays clear, and the red holds for
// as long as the blows keep coming: a beating is one long red, not a strobe.
//
// Then every scratch was as red as a mauling. On the deep floors the edges were red
// more than half the time, mostly on people in good health, and an alarm that is
// always ringing is furniture. So it is as deep as the blow took of what you had.
//
// Presentation only, on the caller's own clock; nothing here reaches the sim.

import { BufferImageSource, type Container, Sprite, Texture } from 'pixi.js'
import type { SimEvent } from '../game/types'
import { screenAt } from './cellClips'
import { HEARTBEAT, lowHealthVignette, type SelfVitals, VIGNETTE_MAX } from './juice'

export const HURT = {
  /** The share of what health you had that turns it as red as it gets. Less is paler
   * in proportion, and blows add up. */
  dire: 0.4,
  /** Seconds it stays after the last blow. It cannot dim and redden again faster
   * than this, and a whole screen must not blink more than three times a second. */
  hold: 0.35,
  /** How fast it eases while they keep coming, a second: a drizzle of scratches must
   * not add up to a mauling. Too slow to blink. */
  ease: 0.25,
  /** How fast it lets go after the last one, a second. */
  fade: 1.8,
  /** How far in it comes, as a share of the short side of the screen. */
  reach: 0.25,
  /** Tones of it from the edge in, with the fire's own screen between them. */
  tones: 3,
  tint: 0xd11a1a,
} as const

/** How much of the red there is at (x, y) on a `w` by `h` screen, 0 to 1: all of it
 * at the very edge, none past `HURT.reach`, a little deeper into the corners. */
export const edgeAt = (x: number, y: number, w: number, h: number): number => {
  const reach = Math.min(w, h) * HURT.reach
  const near = (d: number): number => Math.max(0, 1 - d / reach)
  return Math.min(1, near(Math.min(x, w - x)) ** 2 + near(Math.min(y, h - y)) ** 2)
}

/** The health an event on you says it cost. A death says only that it was all of it. */
export const healthLost = (ev: SimEvent): number => {
  if (ev.type === 'death') return 1
  return ev.type === 'hit' || ev.type === 'shock' ? (ev.took ?? ev.amount ?? 0) : 0
}

/** What share of your health that was, 0 to 1, when `left` is what you have now. One
 * that leaves you nothing took everything, however small it was. */
export const shareOf = (lost: number, left: number): number => (lost > 0 ? lost / (lost + Math.max(0, left)) : 0)

/** Its pixels, in the screen's own: as big on a tablet, for its size, as on a phone. */
export const grainOf = (w: number, h: number): number => Math.max(2, Math.round(Math.min(w, h) / 200))

const edgeTexture = (w: number, h: number, grain: number): Texture => {
  const [tw, th] = [Math.ceil(w / grain), Math.ceil(h / grain)]
  const rgba = new Uint8Array(tw * th * 4)
  for (let y = 0, i = 0; y < th; y++) {
    for (let x = 0; x < tw; x++, i += 4) {
      const red = edgeAt(Math.min(w, (x + 0.5) * grain), Math.min(h, (y + 0.5) * grain), w, h)
      if (red > 0) rgba.fill((255 * Math.min(HURT.tones, Math.floor(red * HURT.tones + screenAt(x, y)))) / HURT.tones, i, i + 4)
    }
  }
  return new Texture({
    source: new BufferImageSource({ resource: rgba, width: tw, height: th, format: 'rgba8unorm', alphaMode: 'premultiplied-alpha', scaleMode: 'nearest' }),
    label: `hurt-edge-${w}x${h}`,
  })
}

export class HurtEdge {
  private readonly sprite = new Sprite(Texture.EMPTY)
  private shape = ''
  private red = 0
  private hold = 0
  /** Seconds since the last of a blow: where the low-health pulse is in its beat. */
  private beat = 0

  constructor(root: Container) {
    this.sprite.tint = HURT.tint
    this.sprite.alpha = 0
    this.sprite.eventMode = 'none'
    root.addChild(this.sprite)
  }

  /** One drawn frame. `share`: how much of your health the blows since the last one
   * took (`shareOf`), 0 for none. */
  update(share: number, vitals: SelfVitals | null, gameOver: boolean, dt: number, w: number, h: number): void {
    if (share > 0) {
      const deeper = this.red + (VIGNETTE_MAX * share) / HURT.dire
      // With little left to lose, any blow at all is as red as the pulse gets, so
      // none ever makes it paler.
      this.red = Math.min(VIGNETTE_MAX, Math.max(deeper, lowHealthVignette(vitals, gameOver, HEARTBEAT / 2)))
      this.hold = HURT.hold
    } else {
      const held = Math.min(dt, this.hold)
      this.hold -= held
      this.red = Math.max(0, this.red - held * HURT.ease - (dt - held) * HURT.fade)
    }
    // The heart waits for the blow to pass, and then starts from nothing: the two
    // of them out of step would blink faster than either.
    this.beat = this.red === 0 ? this.beat + dt : 0
    this.fit(w, h)
    this.sprite.alpha = this.red || lowHealthVignette(vitals, gameOver, this.beat)
  }

  /** Effects are off: nothing, and nothing left over for when they are on again. */
  clear(): void {
    this.red = this.hold = this.beat = 0
    this.sprite.alpha = 0
  }

  /** Drawn when the screen takes its shape, not when the first blow lands: that is
   * no time to be drawing. */
  private fit(w: number, h: number): void {
    if (this.shape === `${w}x${h}` || !(w > 0 && h > 0)) return
    this.shape = `${w}x${h}`
    const old = this.sprite.texture
    const grain = grainOf(w, h)
    this.sprite.texture = edgeTexture(w, h, grain)
    this.sprite.scale.set(grain)
    if (old !== Texture.EMPTY) old.destroy(true)
  }
}
