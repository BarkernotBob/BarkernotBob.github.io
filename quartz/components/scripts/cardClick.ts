// Whole-card click for the folder/tag listing rows (.page-listing).
// Each row's only real link is its title; this lets a click anywhere on the
// row open that link. Kept in its own module so the decision logic is
// unit-testable without a DOM (see cardClick.test.ts).

export const CARD_SELECTOR = ".page-listing .section-li > .section"
export const CARD_LINK_SELECTOR = ".desc h3 a[href]"

// Anything the user can already interact with on its own. Clicks on these
// keep their normal behaviour (tag pills, the title link itself, etc.).
export const INTERACTIVE_SELECTOR =
  "a, button, input, select, textarea, label, summary, [role=button]"

export interface CardClickInput {
  /** Button of the click (0 = primary, 1 = middle). */
  button: number
  /** Whether the event was already handled elsewhere. */
  defaultPrevented: boolean
  /** The click landed on (or inside) an interactive element. */
  onInteractive: boolean
  /** Non-empty text selection at click time (user was selecting, not clicking). */
  selectionText: string
  /** href of the card's title link, if the click was inside a card. */
  cardHref: string | null
  newTab: boolean
  /** Alt/Option held: links do something browser-specific; don't navigate. */
  altKey?: boolean
}

export type CardClickAction = "none" | "follow" | "new-tab"

export function decideCardClick(i: CardClickInput): CardClickAction {
  if (i.defaultPrevented || !i.cardHref || i.onInteractive) return "none"
  if (i.selectionText.trim().length > 0 || i.altKey) return "none"
  if (i.button === 1 || i.newTab) return "new-tab"
  if (i.button !== 0) return "none"
  return "follow"
}
