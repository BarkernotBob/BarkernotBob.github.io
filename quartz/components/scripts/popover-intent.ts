// Hover-intent state machine for link previews (popovers).
// Pure and timer-injected so it can be unit tested without a DOM.
//
// Behavior (chosen by Isaiah, Dec 2026):
// - A preview opens only after the cursor rests on a link for OPEN_DELAY_MS.
// - Leaving the link closes it after CLOSE_GRACE_MS, unless the cursor moves
//   into the preview in that window (so it can be scrolled).
// - Leaving the preview closes it after the same grace, so returning to its
//   link does not flicker.
// - Esc or a click outside the preview closes it right away.

export const OPEN_DELAY_MS = 500
export const CLOSE_GRACE_MS = 150

type TimerId = unknown
export interface Timers {
  set: (fn: () => void, ms: number) => TimerId
  clear: (id: TimerId) => void
}

export interface IntentCallbacks<L> {
  open: (link: L) => void
  close: () => void
}

export class PopoverIntent<L> {
  private openTimer: TimerId | null = null
  private closeTimer: TimerId | null = null
  /** link whose preview is shown (or being opened) */
  current: L | null = null
  /** link the cursor is waiting on */
  pending: L | null = null

  constructor(
    private cb: IntentCallbacks<L>,
    private timers: Timers = {
      set: (fn, ms) => setTimeout(fn, ms),
      clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
    },
  ) {}

  private cancelOpen() {
    if (this.openTimer !== null) this.timers.clear(this.openTimer)
    this.openTimer = null
    this.pending = null
  }

  private cancelClose() {
    if (this.closeTimer !== null) this.timers.clear(this.closeTimer)
    this.closeTimer = null
  }

  linkEnter(link: L) {
    this.cancelOpen()
    if (this.current === link) {
      // came back to the same link during the grace window
      this.cancelClose()
      return
    }
    this.pending = link
    this.openTimer = this.timers.set(() => {
      this.openTimer = null
      this.pending = null
      this.cancelClose()
      this.current = link
      this.cb.open(link)
    }, OPEN_DELAY_MS)
  }

  private scheduleClose() {
    if (this.current !== null && this.closeTimer === null) {
      this.closeTimer = this.timers.set(() => {
        this.closeTimer = null
        // only hide the shown preview; a pending open for another link stays
        this.closeCurrent()
      }, CLOSE_GRACE_MS)
    }
  }

  linkLeave() {
    this.cancelOpen()
    this.scheduleClose()
  }

  popoverEnter() {
    if (this.current !== null) this.cancelClose()
  }

  /** grace too, so moving from the preview back onto its link doesn't flicker */
  popoverLeave() {
    this.scheduleClose()
  }

  /** the preview for `link` turned out to have nothing to show */
  abandon(link: L) {
    if (this.current === link) {
      this.cancelClose()
      this.current = null
    }
  }

  private closeCurrent() {
    if (this.current !== null) {
      this.current = null
      this.cb.close()
    }
  }

  /** Esc, click outside, page navigation */
  closeNow() {
    this.cancelOpen()
    this.cancelClose()
    this.closeCurrent()
  }

  /** true if a preview for `link` should still be shown once its content loads */
  isCurrent(link: L) {
    return this.current === link
  }
}
