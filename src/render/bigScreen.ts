// A big screen draws the page larger (ui/orientation.ts pickScale), so that words can
// be read from a sofa. What that does to the world is a separate choice, made here.

import { clampZoom } from './zoomModel'

/** What the camera multiplies the zoom they chose with, on a stage drawn this much larger:
 * a zoom means the same number of glass pixels on every screen. */
export const worldScale = (stageScale: number): number => 1 / stageScale

/** The zoom of somebody who never chose one. On a television the world comes closer with
 * the words: "Which one is me?" is no question to ask from a sofa. It shows some thirty
 * tiles across, still more than any phone does. */
export const homeZoom = (stageScale: number): number => clampZoom(stageScale)
