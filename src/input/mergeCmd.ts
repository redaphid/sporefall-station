import type { InputCmd } from '../game/types'

/** Clamp an aim vector to unit magnitude, preserving its angle. Out-of-spec pads
 * (Stadia reads up to ~1.11 on diagonals) would otherwise over-scale the reticle
 * and any magnitude-driven consumer; the sim's facing is angle-only so this is a
 * no-op there. A zero/near-zero vector passes through untouched. */
const clampAim = (x: number, y: number): { x: number; y: number } => {
  const mag = Math.hypot(x, y)
  return mag > 1 ? { x: x / mag, y: y / mag } : { x, y }
}

/**
 * Merge two commands that drive the SAME player entity (the primary human):
 * a pad's command (`b`) folds onto the local keyboard/touch command (`a`). So
 * `a` is always the keyboard/touch source and `b` is always the pad, and this
 * runs ONLY when a pad IS joined: on slot 0 in solo and couch play
 * (hostSession.ts), on the phone's one player in a shared game (sharedPads.ts).
 *
 * Move: by move magnitude (the larger wins), so WASD and the stick both drive.
 *
 * Aim: once a PAD is on slot 0, the PAD OWNS AIM OUTRIGHT — the desktop mouse
 * never moves the gun. `b` already carries a deadzoned aim (gamepadCoop.toCmd →
 * selectAim): a deflected stick is its aim; a CENTRED stick is (0,0), which the
 * sim reads as "hold the last facing" (movement.ts gates on |aim| > 0.01). So
 * releasing the stick HOLDS the last aim instead of snapping to the stale cursor.
 * The keyboard/mouse aim (`a`) is dropped entirely here, and mouse.ts knows it: no
 * ring and no trigger for whoever has joined with a pad.
 *
 * Why: the desktop mouse-aim provider (keyboard.ts + main.ts) emits a CONSTANT
 * unit vector toward wherever the cursor last sat — magnitude ~1 forever, even
 * when the player is on the pad and never touching the mouse. Letting it into the
 * merge at all made the gun track BOTH the mouse and the stick — "it should only
 * track the gamepad if one is detected". A pad on slot 0 means one is detected.
 *
 * The no-pad desktop mouse+keyboard path and the phone/touch path never reach
 * here (no pad on slot 0 → `mergeCmd` is not called), so both are unchanged.
 * Different players occupy different slots and never merge here, so this cannot
 * cross-contaminate one player's aim with another's.
 */
export const mergeCmd = (a: InputCmd, b: InputCmd): InputCmd => {
  const useBMove = Math.hypot(b.moveX, b.moveY) > Math.hypot(a.moveX, a.moveY)
  const aim = clampAim(b.aimX, b.aimY)
  return {
    seq: a.seq,
    moveX: useBMove ? b.moveX : a.moveX,
    moveY: useBMove ? b.moveY : a.moveY,
    aimX: aim.x,
    aimY: aim.y,
    attack: a.attack || b.attack,
    interact: a.interact || b.interact,
    special: a.special || b.special,
    hotbar: b.hotbar >= 0 ? b.hotbar : a.hotbar,
    throwItem: a.throwItem || b.throwItem,
    roll: a.roll || b.roll,
    // Optional: only present when one side asked for a reorder, so a merge of
    // two ordinary commands stays exactly the shape it always was.
    ...((b.modSwap ?? a.modSwap) !== undefined ? { modSwap: b.modSwap ?? a.modSwap } : {}),
    ...((b.draftPick ?? a.draftPick) !== undefined ? { draftPick: b.draftPick ?? a.draftPick } : {}),
  }
}

/** Two pads in the hands of one player (a shared game: one phone, one player).
 * As above, but neither owns aim: a pad left on the sofa points nowhere, and
 * must not wipe the aim of the one being held. */
export const mergePads = (a: InputCmd, b: InputCmd): InputCmd => {
  const { aimX, aimY } = Math.hypot(b.aimX, b.aimY) > Math.hypot(a.aimX, a.aimY) ? b : a
  return mergeCmd(a, { ...b, aimX, aimY })
}
