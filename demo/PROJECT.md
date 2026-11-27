# The made-up project: Larkspur

The demo reel's board shows one invented project, played step by step from prepared state files on the real board
(board/e2e/fixture-server.mjs, `FIXTURE_STATE`). Nothing in it is real: no real people, products or text.

## Name and premise

**Larkspur**: a small plant-care app for people with a windowsill of plants and no memory for watering. You add each
plant once (a photo, a name, where it sits); Larkspur works out a watering rhythm from the plant and the light, sends one
quiet morning note with what needs water today, and keeps a photo a week so you can see it grow. Phone first, a web
version for the desk.

Why this app: it's small enough to read in a second on screen, it has a visual surface (a plant's screen) that makes a
good before/after for a look, and every card title is plain English a viewer gets without knowing the product.

The designer on the board is **Sam** (the fixture's invented designer). The project's board name is `larkspur`.

## The team (3 members and the PM)

| Member | Role | Owns in the story |
|---|---|---|
| PM | the project manager session | briefs cards, reviews, merges, the release |
| eng1 | interface | the plant screen, the watering schedule |
| eng2 | data | reminders, offline sync |
| eng3 | design | the plant screen's second pass (the look), the empty garden |

## The cards (10)

Ideas (the designer's to-dos), queued, then built. IDs as the board numbers them.

| ID | Card | Category | Story beat |
|---|---|---|---|
| T1 | A watering rhythm for each plant | feature | eng1 picks it up first; merged |
| T2 | One morning note: what needs water today | feature | eng2; asks D1; merged |
| T3 | The plant screen, second pass | polish | eng3; the look L1 (before/after); Good, merged |
| T4 | The plant list works offline and syncs | feature | eng2 after T2; building at the end |
| T5 | A photo a week, as a growth strip | feature | queued, briefed |
| T6 | Light meter: how bright is this window? | research | queued |
| T7 | The empty garden: a first-run screen | polish | eng3 after T3 |
| T8 | Share a garden with a housemate | feature | asks D2; in Ideas at the end |
| T9 | Search plants by their common name | feature | eng1 after T1 |
| T10 | Watering streaks reset at midnight in the wrong zone | fix | a quick fix eng1 lands |

## The designer's queue

- **D1** (from eng2, T2): *Morning note: one note at 8:00, or a note per plant at its own time?* Options: One note at
  8:00 (rec) / A note per plant. Answered: One note.
- **D2** (from the PM, T8): *Sharing: invite by link, or by email address?* Options: A link (rec) / Email address.
- **L1** (from eng3, T3): *The plant screen, second pass*: the before is today's plant screen (a list of facts), the after
  the new one (the photo large, the next watering as one line, the light as a small gauge). Before/after slider.
- **Merge** decide (the PM): *Merge: the plant screen (T3)*, after L1 is Good.

## Releases

Earlier: v0.1.0 (accounts, plants, photos). In the story: **v0.2.0, "Reminders and the new plant screen"**: T1, T2, T3,
T10.

## Timeline outline (what the board shows, in order)

Each state is one JSON file in demo/states/, the fixture's BoardState shape, its times relative to `recordedAt` (the
fixture server shifts them to now). The trailer's camera and cuts run over these.

1. **quiet**: the board with Ideas full (T1–T10 as notes), nothing in progress; PM only.
2. **queued**: the PM has triaged: T1, T2, T3 briefed in Queued, the rest queued or still ideas.
3. **picked up**: eng1, eng2, eng3 each take a card; In progress fills, progress dashes at step 1.
4. **working**: steps advance; the PM's log ticks (Started, Reviewing); T10 lands as a quick fix.
5. **asked**: eng2 asks D1; Your work shows the Decide; eng2's card reads Asked.
6. **answered**: D1 answered (One note), it leaves the strip; eng2 back to building.
7. **look**: eng3's L1 arrives in Your work; its dialog and the before/after slider.
8. **merged**: L1 Good; the PM merges T3, then T1 and T2; done lines land.
9. **released**: v0.2.0 tagged; Completed/Releases shows it; members on to T4, T7, T9.
