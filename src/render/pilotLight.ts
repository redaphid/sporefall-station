import { Sprite, Texture, type Container } from 'pixi.js'

/**
 * A graphics driver builds each way of mixing colours the first time something
 * is drawn that way, and the game waits while it does. Everything that glows
 * (a spark, a muzzle, a blast) is added light, so the wait used to come at the
 * first blow of the first fight.
 *
 * So the lamps are lit before anyone is home: one square of black, added to the
 * first frame of the world. Black added to a picture is the same picture.
 */
export class PilotLight {
  private flame: Sprite | null
  private burning = false

  constructor(private readonly under: Container) {
    this.flame = new Sprite(Texture.WHITE)
    this.flame.tint = 0x000000
    this.flame.blendMode = 'add'
    this.flame.eventMode = 'none'
    under.addChild(this.flame)
  }

  /** The first frame is being drawn: whatever else a fight needs is built now. */
  get lit(): boolean {
    return this.flame !== null
  }

  /** Once at the top of every frame. It burns through the first and is gone. */
  update(): void {
    if (this.flame && this.burning) {
      this.under.removeChild(this.flame)
      this.flame.destroy()
      this.flame = null
    }
    this.burning = true
  }
}
