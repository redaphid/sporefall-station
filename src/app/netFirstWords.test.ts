// The shuttle lands, the doors open, and the first thing a friend reads is
// "Connecting…", on a phone that has been connected for minutes. The orders
// used to come down twice a second whether or not anyone had just arrived.
//
// Worse for a crew that died and went again: for half a second the friend was
// told, over the new floor, that it was over. (Stairs were always right: the
// cards dealt there bring the orders with them.)

import { describe, expect, it } from 'vitest'
import type { World } from '../game/world'
import { encodeJson } from '../net/framing/codec'
import { MsgType } from '../net/types'
import { missionObjectives } from '../ui/missionModel'
import { coopRig, type CoopRig } from './earshotTestkit'
import { netGuest, SELF } from './netGuestTestkit'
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

// "You are in" and the orders are two letters. Mostly the postman brings both; one
// frame in some thousands is drawn on the doorstep between them.
describe('a frame drawn before the orders', () => {
  const orders = { missionText: 'Extract the specimen canister from the cold store' }
  const purse = { cash: 340, weapon: 'fists', abilityCd: 0, bandages: 0, canister: true }

  it('the first landing: nothing is said, rather than "Connecting…"', async () => {
    const g = await netGuest()
    g.snap()
    const v = g.session.renderView()
    expect(v.self, 'on their feet, on their floor').toBeDefined()
    expect(v.missionText).toBe('')
    expect(missionObjectives({ ...v, exit: v.level.exit })).toEqual([])
    g.state(orders)
    expect(g.session.renderView().missionText).toBe(orders.missionText)
  })

  it('the next run: nothing of the last one', async () => {
    const g = await netGuest()
    for (let n = 2; n <= 5; n++) g.goDown()
    g.snap()
    g.state({
      ...orders,
      gameOver: true,
      missionComplete: true,
      alarm: 3,
      revivesLeft: 0,
      lockdown: { secondsLeft: 9 },
      bloom: { secondsLeft: 4 },
      modifier: { kind: 'bogTide', since: 0 },
      missionTargetId: 31,
      mode: 'normal',
      huds: { [-1]: purse }, // the kit's player wears no number
    })
    expect(g.session.renderView().self!.playerCtl!.cash).toBe(340)
    expect(g.session.renderView().gameOver).toBe(true)
    g.startRun(1)
    g.snap()
    const { floor, missionText, missionComplete, gameOver, alarm, revivesLeft, lockdown, modifier, bloom, missionTargetId, mode, self } = g.session.renderView()
    expect({ floor, missionText, missionComplete, gameOver, alarm, revivesLeft, lockdown, modifier, bloom, missionTargetId }).toEqual({
      floor: 1,
      missionText: '',
      missionComplete: false,
      gameOver: false,
      alarm: 0,
      revivesLeft: undefined,
      lockdown: undefined,
      modifier: undefined,
      bloom: undefined,
      missionTargetId: undefined,
    })
    expect(self!.playerCtl!.cash, 'scrip from the last run').toBe(0)
    expect(mode, 'what the room plays by').toBe('normal')
  })

  it('landing late, on the fourth floor: the number is known, and nothing else', async () => {
    const g = await netGuest()
    g.deliver(encodeJson(MsgType.GameStart, { epoch: 1, seed: 1, players: [{ slot: 1, name: 'Friend' }], floor: 4 }))
    g.deliver(encodeJson(MsgType.Go, { startTick: 900, entityIds: { 1: SELF } }))
    expect(g.session.renderView()).toMatchObject({ floor: 4, missionText: '' })
  })

  it('the same run said twice (the line changed): what was said stands', async () => {
    const g = await netGuest()
    g.snap()
    g.state({ ...orders, alarm: 2, revivesLeft: 1 })
    g.startRun(0)
    g.snap()
    expect(g.session.renderView()).toMatchObject({ ...orders, alarm: 2, revivesLeft: 1 })
  })
})
