import test, { describe } from "node:test"
import assert from "node:assert"
import { decideCardClick, type CardClickInput } from "./cardClick"

const base: CardClickInput = {
  button: 0,
  defaultPrevented: false,
  onInteractive: false,
  selectionText: "",
  cardHref: "https://example.com/notes/x",
  newTab: false,
}

describe("whole-card click on folder listing rows", () => {
  test("plain click on card body follows the title link", () => {
    assert.strictEqual(decideCardClick(base), "follow")
  })
  test("click outside any card does nothing", () => {
    assert.strictEqual(decideCardClick({ ...base, cardHref: null }), "none")
  })
  test("click on a link/tag pill inside the card keeps its own behaviour", () => {
    assert.strictEqual(decideCardClick({ ...base, onInteractive: true }), "none")
  })
  test("alt/option-click does not navigate", () => {
    assert.strictEqual(decideCardClick({ ...base, altKey: true }), "none")
  })
  test("drag-selecting text does not navigate", () => {
    assert.strictEqual(decideCardClick({ ...base, selectionText: "Theology" }), "none")
  })
  test("ctrl/cmd/shift-click opens a new tab", () => {
    assert.strictEqual(decideCardClick({ ...base, newTab: true }), "new-tab")
  })
  test("middle click opens a new tab", () => {
    assert.strictEqual(decideCardClick({ ...base, button: 1 }), "new-tab")
  })
  test("right click does nothing", () => {
    assert.strictEqual(decideCardClick({ ...base, button: 2 }), "none")
  })
  test("already-handled events are left alone", () => {
    assert.strictEqual(decideCardClick({ ...base, defaultPrevented: true }), "none")
  })
})
