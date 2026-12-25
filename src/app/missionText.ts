import type { MissionState } from '../game/world'

/** The objective as the players read it. A Spore Node that has bloomed is still
 * the job, and it is too late to do it "before". The sim keeps the words it
 * opened the floor with, so saves and replays do not change. */
export const missionText = ({ description, bloomed }: Pick<MissionState, 'description' | 'bloomed'>): string =>
  bloomed ? description.replace(/ before it blooms$/, '. It has bloomed') : description
