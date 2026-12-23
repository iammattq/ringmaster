# Light and mirrors

How a beam travels through a level, what bends it and what stops it. Written 2026-12-01 for the board's own tests: no project works this way.

## Rules

### The beam

What the player sees first. Everything else on a level answers to it.

- **one-source** · A level has one source of light. A second beam comes only from a mirror that splits the first. From: D12, D-T3beam. In: game/beam.ts
- **straight-lines** · A beam runs straight until it meets a mirror, a wall or the edge of the level. It never fades with distance. From: D12. In: game/beam.ts
- **redraw-each-turn** · The beam is worked out again after every move, from the source, and never patched. In: game/beam.ts, game/turn.ts
- **colour-stays** · A beam keeps its colour through a mirror. Only a filter changes it, and a filter changes it once. From: D-T9colour (the second half), D18. In: game/colour.ts

### Mirrors

- **quarter-turns** · A mirror turns by a quarter at a time, clockwise. Holding the button turns it back. From: D15, D-T21hold. In: game/mirror.ts
- **fixed-mirrors** · A mirror with a bolt drawn on it can't be turned. The bolt is on the mirror, never in the corner of the tile, so it is seen at the same time as the mirror. From: D-T21bolt. In: game/mirror.ts, art/bolt.svg
- **split-in-two** · A half mirror sends one beam on and one aside. Both keep the colour and neither is weaker. From: D-T30split. In: game/mirror.ts
- **eight-bounces** · A beam stops after eight bounces, so two mirrors facing each other don't run for ever. In: game/beam.ts
- **no-stacking** · Two mirrors never share a tile. A mirror dropped on another goes back where it came from. From: D16. In: game/drag.ts

### Lamps

A lamp is what the player is trying to light.

- **lit-while-touched** · A lamp is lit while a beam of its colour touches it, and goes out at once when the beam leaves. From: D13, D-T9colour. In: game/lamp.ts
- **all-lamps** · A level is solved when every lamp is lit at the same moment. Lighting them one after another isn't enough. From: D13. In: game/solve.ts
- **lamps-block** · A lamp stops the beam that lights it. A clear lamp, drawn with a ring, lets it through. From: D-T34clear. In: game/lamp.ts

### Hints

- **after-ten-moves** · A hint is offered after ten moves without a new lamp, and never before. It points at one mirror and doesn't say which way to turn it. From: D-T40hint. In: game/hint.ts
- **free-hints** · **Ends 2027-03-01.** Hints are free while the first levels are being tried out. From: D-T40free. In: game/hint.ts
- **hint-once** · The same hint isn't given twice on one level. In: game/hint.ts

## Open

- **Filters in a row.** Two filters one after the other: the last one wins today, and nobody has said it should.
- **Lamps that count.** Whether a lamp may need two beams at once.
- **Undo past a hint.** Whether undoing a move brings the hint back.

## Sources

- docs/light.md: current.
