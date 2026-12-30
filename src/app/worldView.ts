import { modifierView } from '../game/floorModifiers'
import { sealKeys } from '../game/sealKeys'
import { lockdownView } from '../game/systems/alarm'
import { blackoutInForce } from '../game/systems/complexDirector'
import { bossMet } from '../game/systems/mireclaw'
import { outSlots } from '../game/out'
import { farewell } from '../game/went'
import { stationAlerted, type World } from '../game/world'
import { bloomView, missionText } from './missionText'
import type { RenderView } from './session'

/** All a picture needs of a world this device has whole. Whose eyes it is seen
 * through, and in which run, is for the caller to say. */
export const worldView = (world: World): Omit<RenderView, 'runEpoch' | 'self'> => ({
  entities: world.entities,
  events: world.events,
  tick: world.tick,
  level: world.level,
  floor: world.floor,
  hostile: world.hostile,
  missionText: missionText(world.mission),
  sealKeys: sealKeys(world.entities),
  missionComplete: world.mission.complete,
  missionTargetId: world.mission.targetEntityId,
  gameOver: world.gameOver,
  alert: stationAlerted(world),
  lockdown: lockdownView(world),
  bloom: bloomView(world.mission, world.tick),
  alarm: world.alarm,
  blackout: blackoutInForce(world),
  bossMet: bossMet(world)?.id,
  mode: world.mode,
  revivesLeft: world.revivesLeft,
  ...(world.modifier ? { modifier: modifierView(world.modifier, world.tick) } : {}),
  out: outSlots(world),
  ...farewell(world),
  annotations: world.annotations,
})
