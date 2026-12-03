# Playing and publishing

## Drafts and revisions

Create a private draft with a title, prompt, and one or more player counts. Preview the board and rules, play all seats yourself, or ask the AI to revise the game. If a revision fails, the last validated draft is still available. If you lose a playtest position, the saved draft is unaffected.

The private builder chat shows the current build or revision. Once a draft is ready, type a change in the message box and press **Enter** to send it. Use **Shift + Enter** for a new line.

To build on a published game, open it in the library, choose **Revise**, and name your version. This opens a private draft with the original board, rules, and player counts. Playtest it immediately or ask the AI to change it. The original game and its rooms stay unchanged.

Only **Publish** adds a variant to the library. It snapshots the playable `game.js` and the player-facing `RULES.md` together. Both describe the same version of the game. Download a published rulebook from the variant page or at `/api/variants/<variant-id>/RULES.md`.

## Rooms

Share the room URL to let friends watch or claim open seats. Once all seats are filled, drag, tap, or use the keyboard to choose a move. Some variants ask you to pick a secondary target before committing. There are no accounts, AI players, or chat.

After you claim a seat, you can set or change your public nickname for that room. Use up to 32 English letters (`A–Z`, `a–z`) and spaces. Without a nickname, the default seat label remains.

Use the timeline to review earlier positions without pausing the game. Return to live play to move. The activity feed shows whose turn it was and how the game ended. History uses your player or spectator perspective, including in hidden-information variants. An arrow traces the move that produced the displayed position, but other viewers see it only when they are allowed to see the movement. Rooms that predate history start at their first recorded position.

## Links and credentials

- `/variants/<id>` is a public game link. `/rooms/<id>` is an invite to watch or claim an open seat; the URL alone does not control a claimed seat.
- `/drafts/<id>` is a bookmark, not a share link. Opening it requires the creator's private browser credential. Clearing site storage can permanently lose access to that draft or a claimed seat; there is no account recovery.
- Keep the public origin unchanged when upgrading so bookmarks and browser credentials still work.
