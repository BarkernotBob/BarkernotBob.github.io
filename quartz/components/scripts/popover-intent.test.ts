import test, { describe } from "node:test"
import assert from "node:assert"
import { PopoverIntent, OPEN_DELAY_MS, CLOSE_GRACE_MS, Timers } from "./popover-intent"

// Fake clock: timers fire only when advance() passes their due time.
function fakeClock() {
  let now = 0
  let nextId = 1
  const pending = new Map<number, { at: number; fn: () => void }>()
  const timers: Timers = {
    set: (fn, ms) => {
      const id = nextId++
      pending.set(id, { at: now + ms, fn })
      return id
    },
    clear: (id) => {
      pending.delete(id as number)
    },
  }
  function advance(ms: number) {
    const end = now + ms
    for (;;) {
      let dueId: number | null = null
      let dueAt = Infinity
      for (const [id, t] of pending) {
        if (t.at <= end && t.at < dueAt) {
          dueAt = t.at
          dueId = id
        }
      }
      if (dueId === null) break
      const t = pending.get(dueId)!
      pending.delete(dueId)
      now = t.at
      t.fn()
    }
    now = end
  }
  return { timers, advance }
}

function setup() {
  const clock = fakeClock()
  const log: string[] = []
  const intent = new PopoverIntent<string>(
    { open: (l) => log.push(`open:${l}`), close: () => log.push("close") },
    clock.timers,
  )
  return { intent, log, advance: clock.advance }
}

describe("popover hover intent", () => {
  test("does not open on a quick brush past a link", () => {
    const { intent, log, advance } = setup()
    intent.linkEnter("a")
    advance(OPEN_DELAY_MS - 1)
    intent.linkLeave()
    advance(5000)
    assert.deepStrictEqual(log, [])
  })

  test("opens after resting on a link for the delay", () => {
    const { intent, log, advance } = setup()
    intent.linkEnter("a")
    advance(OPEN_DELAY_MS)
    assert.deepStrictEqual(log, ["open:a"])
  })

  test("sweeping across several links opens nothing", () => {
    const { intent, log, advance } = setup()
    for (const l of ["a", "b", "c", "d"]) {
      intent.linkEnter(l)
      advance(100)
      intent.linkLeave()
    }
    advance(5000)
    assert.deepStrictEqual(log, [])
  })

  test("closes shortly after leaving the link", () => {
    const { intent, log, advance } = setup()
    intent.linkEnter("a")
    advance(OPEN_DELAY_MS)
    intent.linkLeave()
    advance(CLOSE_GRACE_MS - 1)
    assert.deepStrictEqual(log, ["open:a"])
    advance(1)
    assert.deepStrictEqual(log, ["open:a", "close"])
  })

  test("moving into the preview within the grace window keeps it open", () => {
    const { intent, log, advance } = setup()
    intent.linkEnter("a")
    advance(OPEN_DELAY_MS)
    intent.linkLeave()
    advance(CLOSE_GRACE_MS - 10)
    intent.popoverEnter()
    advance(5000)
    assert.deepStrictEqual(log, ["open:a"])
  })

  test("leaving the preview closes it after the grace window", () => {
    const { intent, log, advance } = setup()
    intent.linkEnter("a")
    advance(OPEN_DELAY_MS)
    intent.linkLeave()
    intent.popoverEnter()
    intent.popoverLeave()
    advance(CLOSE_GRACE_MS)
    assert.deepStrictEqual(log, ["open:a", "close"])
  })

  test("moving from the preview back onto its link does not flicker", () => {
    const { intent, log, advance } = setup()
    intent.linkEnter("a")
    advance(OPEN_DELAY_MS)
    intent.linkLeave()
    intent.popoverEnter()
    intent.popoverLeave()
    intent.linkEnter("a")
    advance(5000)
    assert.deepStrictEqual(log, ["open:a"])
  })

  test("a preview with nothing to show can be retried on re-hover", () => {
    const { intent, log, advance } = setup()
    intent.linkEnter("a")
    advance(OPEN_DELAY_MS)
    intent.abandon("a")
    assert.strictEqual(intent.isCurrent("a"), false)
    intent.linkLeave()
    intent.linkEnter("a")
    advance(OPEN_DELAY_MS)
    assert.deepStrictEqual(log, ["open:a", "open:a"])
  })

  test("Esc / click outside closes an open preview", () => {
    const { intent, log, advance } = setup()
    intent.linkEnter("a")
    advance(OPEN_DELAY_MS)
    intent.closeNow()
    assert.deepStrictEqual(log, ["open:a", "close"])
    assert.strictEqual(intent.isCurrent("a"), false)
  })

  test("Esc while waiting cancels the pending open", () => {
    const { intent, log, advance } = setup()
    intent.linkEnter("a")
    advance(OPEN_DELAY_MS - 50)
    intent.closeNow()
    advance(5000)
    assert.deepStrictEqual(log, [])
  })

  test("returning to the same link during grace keeps it open without reopening", () => {
    const { intent, log, advance } = setup()
    intent.linkEnter("a")
    advance(OPEN_DELAY_MS)
    intent.linkLeave()
    advance(50)
    intent.linkEnter("a")
    advance(5000)
    assert.deepStrictEqual(log, ["open:a"])
  })

  test("resting on a second link swaps the preview", () => {
    const { intent, log, advance } = setup()
    intent.linkEnter("a")
    advance(OPEN_DELAY_MS)
    intent.linkLeave()
    intent.linkEnter("b")
    advance(OPEN_DELAY_MS)
    assert.deepStrictEqual(log, ["open:a", "close", "open:b"])
    assert.strictEqual(intent.isCurrent("b"), true)
  })

  test("hover on the preview area with nothing open does nothing", () => {
    const { intent, log, advance } = setup()
    intent.popoverEnter()
    intent.popoverLeave()
    advance(5000)
    assert.deepStrictEqual(log, [])
  })
})
