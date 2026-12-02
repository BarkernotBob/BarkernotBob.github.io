import test, { describe } from "node:test"
import assert from "node:assert"
import {
  planRails,
  relatedPages,
  siblingPages,
  otherSections,
  isContentPage,
  SECTION_PAIRS,
} from "./rightRail"

const index = {
  index: { title: "Home" },
  "notes/index": { title: "Notes" },
  "notes/chiasm": { title: "Chiasm", tags: ["bible", "theology", "rhetoric"] },
  "notes/theology/sabbath": { title: "Sabbath", tags: ["bible", "theology"] },
  "notes/theology/fallacies": { title: "Fallacies", tags: ["bible"] },
  "notes/boots": { title: "Boots", tags: ["finance"] },
  "notes/loner": { title: "Loner", tags: ["unique"] },
  "tools/index": { title: "Tools" },
  "tools/tax": { title: "Tax" },
  "tools/car": { title: "Car" },
  "games/chess": { title: "Chess" },
  "youtube/solo/one": { title: "One video" },
  "tags/bible": { title: "bible" },
}

describe("right column content", () => {
  test("tag pages, folder pages and home are never suggested", () => {
    for (const s of ["index", "notes/index", "tags/bible", "notes/theology/index"])
      assert.strictEqual(isContentPage(s), false, s)
    assert.strictEqual(isContentPage("notes/chiasm"), true)
  })
  test("Related ranks by number of shared tags and never lists the page itself", () => {
    const r = relatedPages(index, "notes/chiasm")
    assert.deepStrictEqual(
      r.map((x) => x.slug),
      ["notes/theology/sabbath", "notes/theology/fallacies"],
    )
    assert.strictEqual(r[0].sub, "#bible #theology")
  })
  test("a note with tags in common gets Related", () => {
    assert.deepStrictEqual(
      planRails(index, "notes/chiasm", false, SECTION_PAIRS).map((r) => r.title),
      ["Related"],
    )
  })
  test("a note sharing no tags falls back to More in this section", () => {
    const rails = planRails(index, "notes/loner", false, SECTION_PAIRS)
    assert.strictEqual(rails[0].title, "More in this section")
    assert.ok(!rails[0].items.some((i) => i.slug === "notes/loner"))
  })
  test("a page alone in its folder with no tags falls back to the other sections", () => {
    const rails = planRails(index, "youtube/solo/one", false, SECTION_PAIRS)
    assert.ok(rails.length > 0)
    assert.ok(rails.every((r) => r.title.startsWith("Also in")))
    assert.ok(!rails.some((r) => r.title.includes("YouTube")))
  })
  test("section pages show every other non-empty section, with counts", () => {
    const rails = otherSections(index, "tools", SECTION_PAIRS)
    assert.deepStrictEqual(
      rails.map((r) => r.title),
      ["Also in Notes · 5", "Also in Games · 1", "Also in YouTube · 1"],
    )
    assert.strictEqual(rails[0].items.length, 3)
  })
  test("tag pages (not a section) show all sections", () => {
    assert.strictEqual(planRails(index, "tags/bible", true, SECTION_PAIRS).length, 4)
  })
  test("Related skips notes already listed under Backlinks or Links", () => {
    const r = planRails(index, "notes/chiasm", false, SECTION_PAIRS, ["notes/theology/sabbath"])
    assert.deepStrictEqual(
      r[0].items.map((x) => x.slug),
      ["notes/theology/fallacies"],
    )
  })
  test("a note alone in a subfolder falls back to the rest of its section before other sections", () => {
    const idx = { ...index, "notes/solo/page": { title: "Solo" } }
    const rails = planRails(idx, "notes/solo/page", false, SECTION_PAIRS)
    assert.strictEqual(rails[0].title, "More in this section")
    assert.ok(rails[0].items.every((i) => i.slug.startsWith("notes/")))
  })
  test("siblings stay inside the page's own folder", () => {
    assert.deepStrictEqual(
      siblingPages(index, "tools/tax").map((x) => x.slug),
      ["tools/car"],
    )
  })
})
