// Where the big news of the floor stands ("LOCKDOWN…", "STATION ALERT…", "FLOOR 3").
//
// It comes at the worst moments, so it may not hide the one it is news for: it ends
// just over the head of a player in the middle of the screen, and a long line grows
// upward from there. CSS only, so a turned phone lays itself out anew.

import { onStage } from './orientation'

/** Its lower edge, up from the bottom. A player is 43 px from the middle of the
 * screen to the top of the hair. A tall screen has the room to say it higher. */
export const NEWS_BOTTOM = 'max(calc(50% + 48px), calc(65% - .6em))'

/** On a phone no wider than the column at the top (hudRoom.ts), which the player's
 * corner and the buttons keep out of. From the smallest big screen (540 px high) up
 * there is room for all of it on one line. */
export const NEWS_WIDTH = `min(calc(100% - 24px), max(340px, ${onStage('90vmin')}, calc(${onStage('254vmin')} - 722px)))`

/** Between the floor strip and the head there is room for one line on the smallest
 * phone (320 px high) and for two on the others; this fills it and no more. */
export const NEWS_SIZE = `clamp(14px, calc(${onStage('11vmin')} - 20px), 28px)`
export const NEWS_LINE = 1.2
