// A big screen draws the page larger (ui/orientation.ts pickScale), so that words can
// be read from a sofa. What that does to the world is a separate choice, made here.

/** Should the world come closer with the words? It would show half as much of the
 * deck on a television, and what is coming would be seen later. That is for the
 * owner to say; until then a big screen shows as many tiles as it always has. */
const WORLD_TOO = false

/** What the camera multiplies the zoom they chose with, on a stage drawn this much larger. */
export const worldScale = (stageScale: number, worldToo = WORLD_TOO): number => (worldToo ? 1 : 1 / stageScale)
