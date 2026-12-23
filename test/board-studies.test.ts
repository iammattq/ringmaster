// T399: a study's lines, kept after T541: the prefilled text a study's New task and New brainstorm carry (studyText) and
// its state line (studyState). The study's card and the Studies list went with the old shape (T541): a study is a
// Parked or Done idea, its outcomes on its prototype's card, its makes in its chat's menu (test/t538-idea-chat-prototype.test.ts).
import { describe, expect, it } from "vitest";
import { studyState } from "../board/src/ly1/faces";
import { studyText } from "../board/src/ly1/AddMenu";

describe("a study's lines (T400, T406)", () => {
  it("the prefilled text names the study and links it, absolute", () => {
    expect(studyText("Compared", "/api/study?name=p--s", "https://board.example/x")).toBe("From the study “Compared” (https://board.example/api/study?name=p--s): ");
    expect(studyText("Compared", "https://x.ts.net/preview/a/", "https://board.example/")).toBe("From the study “Compared” (https://x.ts.net/preview/a/): ");
  });
  it("Round n once a round went back; a decided one says how", () => {
    expect(studyState({})).toBe("");
    expect(studyState({ round: 2 })).toBe("Round 2");
    expect(studyState({ decided: { how: "go", at: "t", words: "ship B" } })).toBe("Went ahead: ship B");
    expect(studyState({ decided: { how: "go", at: "t" }, round: 3 })).toBe("Went ahead · Round 3");
    expect(studyState({ decided: { how: "drop", at: "t", words: "not needed" } })).toBe("Dropped: not needed");
  });
});
