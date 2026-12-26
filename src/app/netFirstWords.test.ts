// The shuttle lands, the doors open, and the first thing a friend reads is
// "Connecting…", on a phone that has been connected for minutes. The orders
// used to come down twice a second whether or not anyone had just arrived.
//
// Worse for a crew that died and went again: for half a second the friend was
// told, over the new floor, that it was over. (Stairs were always right: the
// cards dealt there bring the orders with them.)

import { describe, expect, it } from 'vitest'
import type { World } from '../game/world'
import { coopRig, type CoopRig } from './earshotTestkit'
import type { RenderView } from './session'

type Words = Pick<RenderView, 'floor' | 'missionText' | 'missionComplete' | 'gameOver' | 'alarm' | 'lockdown' | 'bloom' | 'revivesLeft' | 'modifier' | 'mode'>
const words = (v: RenderView): Words => ({
  floor: v.floor,
  missionText: v.missionText,
  missionComplete: v.missionComplete,
  gameOver: v.gameOver,
  alarm: v.alarm,
  lockdown: v.lockdown,
  bloom: v.bloom,
  revivesLeft: v.revivesLeft,
  modifier: v.modifier,
  mode: v.mode,
})

/** The guest's first frame of what comes next, and the host's of the same tick. */
const firstFrame = async (rig: CoopRig): Promise<void> => {
  await rig.deliver()
  expect(rig.guestSession.phase).toBe('playing')
  expect(words(rig.guestSession.peekView())).toEqual(words(rig.hostSession.peekView()))
}
/** Stop the host's clock between two of its regular words, half a second apart. */
const offBeat = async (rig: CoopRig, frames = 120): Promise<void> => {
  await rig.play({ frames })
  while (rig.hostSession.world.tick % 15 !== 4) rig.hostSession.tick()
}
/** The job is done and the way is clear, and the host is on the stairs. */
const takeTheStairs = (w: World, host: { pos: { x: number; y: number } }): void => {
  w.mission.complete = w.mission.exitUnlocked = true
  w.alarm = 0
  delete w.mission.lockdownTick
  host.pos = { x: w.level.exit.x + 0.5, y: w.level.exit.y + 0.5 }
}

describe('the first frame of a floor says what the host`s does', () => {
  it('when the run starts', async () => {
    const rig = await coopRig()
    await firstFrame(rig)
    expect(rig.guestSession.peekView().missionText).not.toMatch(/Connecting/)
  })

  it('when the whole crew died and they go again', async () => {
    const rig = await coopRig()
    await offBeat(rig)
    Object.assign(rig.hostSession.world, { gameOver: true, revivesLeft: 0 })
    await rig.play({ frames: 60 })
    expect(rig.guestSession.peekView().gameOver).toBe(true)
    rig.hostSession.restart(99)
    await firstFrame(rig)
    expect(rig.guestSession.peekView().gameOver).toBe(false)
  })

  it('when they come late, to a floor already in uproar', async () => {
    const rig = await coopRig({ late: true })
    await offBeat(rig)
    Object.assign(rig.hostSession.world, { revivesLeft: 1, alarm: 2 })
    await rig.join()
    await firstFrame(rig)
  })

  it('when they dropped out and came back, and the job was done without them', async () => {
    const rig = await coopRig()
    await offBeat(rig)
    await rig.drop()
    rig.hostSession.world.mission.complete = true
    await rig.join()
    await firstFrame(rig)
  })

  it('when the crew goes down the stairs', async () => {
    const rig = await coopRig()
    await offBeat(rig)
    for (let n = 2; n <= 4; n++) {
      const { world, self } = rig.hostSession
      while (world.tick % 15 !== 4) rig.hostSession.tick()
      takeTheStairs(world, self)
      for (let i = 0; i < 9 && rig.hostSession.world.floor < n; i++) rig.hostSession.tick()
      expect(rig.hostSession.world.floor).toBe(n)
      expect(rig.hostSession.world.tick % 15, 'not on the beat').not.toBe(0)
      await firstFrame(rig)
    }
  })
})
