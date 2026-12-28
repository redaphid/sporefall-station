// fix/lockpick-progression — the previously-blocked bunker mission, end to end.
//
// Fixture `bunker-salvage` (drawn by scripts/test/gen-bunker-salvage-fixture.mts):
// steal-the-canister with the target in a bunker core behind THREE locked L2 doors —
// the exact layout players could never finish. The same run without a browser is
// src/input/bunkerSalvage.test.ts. One deterministic run proves the whole unlock path:
//   1. lock prompt shows at the outer airlock door ("Pick lock"),
//   2. pick channel #1 with the on-door progress ring (3.5s, deterministic),
//   3. pick channel #2 through the vestibule,
//   4. grenade BREACH of the core door (the loud alternative — costs hp+noise),
//   5. canister auto-grab → MISSION COMPLETE → exit unlocked.
import { recordFeature } from './record-feature.mjs'

await recordFeature({
  name: 'lockpick-progression',
  world: 'bunker-salvage',
  script: 'bunker-salvage',
  stills: [
    { tick: 40, label: '01-approach' },
    { tick: 60, label: '02-lock-prompt' },
    { tick: 190, label: '03-picking-ring' },
    { tick: 248, label: '04-outer-open' },
    { tick: 335, label: '05-picking-inner' },
    { tick: 500, label: '06-guard-band-circuit' },
    { tick: 538, label: '07-grenade-breach' },
    { tick: 628, label: '08-canister' },
    { tick: 690, label: '09-mission-complete' },
  ],
  readState: () => {
    const w = window.__world
    const door = (x, y) => w.entities.find((e) => e.door && Math.abs(e.pos.x - x) < 0.6 && Math.abs(e.pos.y - y) < 0.6)
    const pl = w.entities.find((e) => e.playerCtl)
    return {
      outer: door(21.5, 11.5)?.door,
      inner: door(19.5, 11.5)?.door,
      core: door(7.5, 13.5)?.door,
      canister: !!pl?.loadout?.inventory.some((s) => s.itemId === 'canister'),
      hp: pl?.health?.hp,
      downed: !!pl?.playerCtl?.downed,
      missionComplete: w.mission.complete,
      exitUnlocked: w.mission.exitUnlocked,
      gameOver: w.gameOver,
    }
  },
  expect: (s) => [
    !(s.outer?.open && !s.outer?.locked) && 'outer airlock door not picked open',
    !(s.inner?.open && !s.inner?.locked) && 'inner airlock door not picked open',
    !(s.core?.open && !s.core?.locked) && 'core door not breached open',
    !s.canister && 'canister never grabbed',
    !s.missionComplete && 'mission not complete — the progression blocker is BACK',
    !s.exitUnlocked && 'exit did not unlock on mission completion',
    s.downed && 'player ended the salvage downed',
    s.gameOver && 'unexpected game over',
  ].filter(Boolean),
})
