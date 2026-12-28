import { SIM_RATE } from '../game/types'
import type { MissionState } from '../game/world'

/** The objective as the players read it. A Spore Node that has bloomed is still
 * the job, and it is too late to do it "before". The sim keeps the words it
 * opened the floor with, so saves and replays do not change. */
export const missionText = ({ description, bloomed }: Pick<MissionState, 'description' | 'bloomed'>): string =>
  bloomed ? description.replace(/ before it blooms$/, '. It has bloomed') : description

/** The Spore Node's clock, in whole seconds, for as long as it is one: gone once
 * it has bloomed, or once there is nothing left to bloom. */
export const bloomView = (m: Pick<MissionState, 'bloomTick' | 'bloomed' | 'complete'>, tick: number): { secondsLeft: number } | undefined => {
  if (m.bloomTick === undefined || m.bloomed || m.complete) return undefined
  return { secondsLeft: Math.max(0, Math.ceil((m.bloomTick - tick) / SIM_RATE)) }
}
