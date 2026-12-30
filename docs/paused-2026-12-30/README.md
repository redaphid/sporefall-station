# The lamps are out, the log is kept

Work on the open stack paused on 2026-12-30. Nothing here ships; it is the page
the next watch reads first.

## Where each pull request stands

| PR | Head | State |
|---|---|---|
| 511 | eeda9160 | gate green; was queued with the Switchboard |
| 512 | f0a2bddc | gate green; was queued with the Switchboard |
| 513 | a4a8f572 | gate green |
| 514 | 7831748e | gate green |
| 515 | e3ada0c7 | gate green; contains 511-514 |
| 516 | 15ce1584 | gate green; stands on main alone |
| 517 | fa7036ba | gate green; waits for the owner's yes; findings 1-3 below |
| 518 | d11694df | gate green; waits for the owner's yes; a strip is owed |
| 519 | db119d4d | gate green; contains 511-515; never tried with a real phone and TV |
| 498 | 6d8f3a4d | gate green; waits for the owner's yes |

`feat/ice-coat-1229` (206534ac) sits on 498: no PR yet, gate not run.

## Findings of the last review, not fixed

One reviewer read 511-519 merged together. Each was shown by a failing test in
that merge (the `.txt` files here: drop the ending, put them in `src/app/`).
Nobody has checked them a second time.

1. Name page (517): Back leaves the room instead of closing the field. For a
   host, two presses close the room for everybody. `src/ui/nameTag.ts`,
   `src/app/backKey.ts`, `src/ui/wayOut.ts`.
2. Name page (517): a name said while the lobby reconnects never reaches the
   others, and saying it again does nothing. `src/app/netClient.ts`,
   `src/ui/nameTag.ts`.
3. Lobby by keyboard: every list update drops focus, which then lands on "Start
   game"; Enter starts the run. `src/ui/menu.ts`, `src/ui/gamepadMenu.ts`.
4. Invitation: after Tab (or a tap beside the button), then Join, Back in the
   lobby returns to the invitation, not to the menu. `src/main.ts`.
5. Invitation: "Back to menu", pressed in a tab that is still in another room,
   goes back into that room. `src/main.ts`.
6. Invitation, rare: a page the browser put by and gave back forgets on reload
   that it was waiting to get in. `src/main.ts` (`pagehide`, `once: true`).

Merging 517 with 512/515 also needs two expectations in
`src/app/invitation.test.ts` changed ("P1 · you" becomes "your name?").
