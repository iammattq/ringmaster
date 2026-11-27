// T200: the board takes an SVG for an idea's image as it takes a PNG: the picker offers it, a paste or pick of one
// passes the page's own check before upload; a GIF and other types are still refused, with the new wording.
import { describe, expect, it } from "vitest";
import { IMAGE, refusal } from "../board/src/api";

const file = (type: string, size = 10) => new Blob([new Uint8Array(size)], { type });

describe("an idea's image on the page (T200)", () => {
  it("the picker's accept list and the page's check take image/svg+xml beside PNG, JPEG and WebP", () => {
    expect(IMAGE.types).toEqual(["image/png", "image/jpeg", "image/webp", "image/svg+xml"]);
    for (const t of IMAGE.types) expect(refusal(file(t))).toBe("");
  });
  it("still refuses a GIF, AVIF, HEIC, HTML and text, saying SVG is now one of the kinds; the 5 MB limit is unchanged", () => {
    expect(refusal(file("image/gif"))).toBe("That's a GIF: images can be PNG, JPEG, WebP or SVG");
    for (const t of ["image/avif", "image/heic", "text/html", "text/plain", ""]) expect(refusal(file(t))).toBe("That isn't an image: images can be PNG, JPEG, WebP or SVG");
    expect(refusal(file("image/svg+xml", 6 * 1024 * 1024))).toBe("That image is 6 MB; the most is 5 MB");
  });
});
