---
description: Turn a rough idea on the backlog into something buildable, by asking the hard questions
argument-hint: "<issue number, or nothing to take the oldest needs-grilling item>"
allowed-tools: Bash, Read, Glob, Grep, Skill
---

Grill a rough idea until it's specific enough to build. Target: $ARGUMENTS — if
empty, take the oldest open item labelled `needs-grilling`.

## Reading and writing GitHub

There are two ways to reach GitHub and only one works in any given session:

- On Isaiah's Mac, the `gh` CLI is installed — use it.
- In a cloud session there is no `gh` — use the GitHub MCP tools (`mcp__github__*`).

Run `command -v gh` once at the start, pick the one that's there, and stick to
it. Every `gh ...` example below has a direct MCP equivalent.

If a `/grill-me` command exists in this setup, use it for the questioning itself
and use the rest of this file for what happens to the issue. Otherwise do the
questioning yourself.

## Before asking anything

Read the issue and its comments. If the nightly run left questions there, they
are your first round — confirm or sharpen them rather than starting over. Then go look at the actual code — the idea will
usually collide with something that already exists, and the collision is the
most useful thing you can bring to the conversation.

Also look for a past rejection: the repo's issues closed as **not planned**
(`gh issue list --repo <repo> --state closed --search "reason:not-planned"`).
If one asked for the same idea, put it first in round one: "You turned this down
in #8 because <reason>. Still feel that way?" A yes closes this one the same way.

## The grilling

Grill in rounds, not question by question. Each round asks every question
that isn't blocked by another one still open, together, as a numbered list with
your recommended answer on each. Hold back a question only when an answer you
haven't heard yet could change it or make it moot; it goes in a later round.
This gets answered on a phone, so keep each question short.

Most questions don't need asking. When your recommendation is one Isaiah would
almost certainly accept (a sensible default, a convention, an implementation
detail), don't ask it: put it under **Taking these unless you object**, one line
each, and treat it as decided if he doesn't push back. Only real decisions get a
number: scope, behavior he'll see, money, anything hard to undo. A round of
eight questions where six are obvious becomes two questions and six one-liners.

Cover these, in this order. A question that can make the ones after it moot
(like "does something already do this?") blocks them, so they wait for its
answer:

1. **The real problem.** What actually happens today that's annoying? Not the
   proposed solution — the thing that made them file it.
2. **Does something already do this?** Name the closest existing thing, in this
   repo or off the shelf, and say why it isn't enough. If it is enough, say so
   and recommend closing the issue.
3. **The smallest version that helps.** What's the one-sentence version they'd
   actually use? Push back hard on scope.
4. **Done when.** Concrete, checkable statements. Keep asking until each one is
   something they could verify by looking at the screen.
5. **What it must not break.** The thing they'd be annoyed to lose.

When there are real options to choose between, give them as a short numbered
list. Recommend one, say why, and give the honest cost of the cheaper option. They're a beginner with Git and the command line — no jargon,
or define it on the spot.

## When it's pinned down

1. Rewrite the issue body in the shape of the **Planned change** form: what and
   why, `Done when...` as a checkable list, `Not in this change` (the nearby
   things you agreed to leave alone, so the build doesn't wander into them),
   size, notes. Keep the original text at the bottom under `### Original idea`.
2. `gh issue edit <number> --repo <repo> --remove-label needs-grilling`. With
   that label gone it is a plain open issue again, which is all the nightly
   routine needs to pick it up next run.
3. Say plainly: it's ready, and it gets built tonight.

If the grilling shows the idea isn't worth doing, say so, and close the issue
with `--reason not-planned` and a comment explaining the reasoning. Write the
reason so it still makes sense months later: the next filing of the same idea
gets checked against it.

If they stop replying, leave the issue exactly as it is. Don't guess the answers
and don't mark it ready.
