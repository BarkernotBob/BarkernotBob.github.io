const { test, expect } = require('@playwright/test')
const { bootSynced, goTab, offerCard, openRow, dialog, fixture } = require('./support/boot')

// Issue #11: saves to the data repo must never fail silently, must not reuse a
// stale file version when two happen quickly, and on a real conflict must
// never re-send a stale list over someone else's newer change.

const OFFERS = 'db/offers.json'
const flagged = () => {
  const offers = JSON.parse(fixture('offers.json'))
  offers[0].needsVerification = true
  offers[1].needsVerification = true
  return offers
}
const remoteOffers = (mock) => JSON.parse(mock.readFile(OFFERS))
const strict = { strictContentsSha: true }
const prepare = (mock) => mock.injectRemote({ [OFFERS]: JSON.stringify(flagged(), null, 2) })

async function edit(page, institution) {
  await goTab(page, 'offers')
  await (await openRow(page, offerCard(page, institution, 'Me'))).getByRole('button', { name: 'Edit terms' }).click()
}
// Save in an offer's edit dialog clears its flag: a one-file save.
async function markVerified(page, institution) {
  await edit(page, institution)
  await dialog(page).getByRole('button', { name: 'Save' }).click()
}

test('two quick saves both land', async ({ page }) => {
  const { errors, mock } = await bootSynced(page, { mock: strict, prepare })
  await goTab(page, 'offers')
  const [a, b] = flagged()
  await markVerified(page, a.institution)
  await markVerified(page, b.institution)
  await expect
    .poll(() => remoteOffers(mock).filter((o) => o.needsVerification).length)
    .toBe(0)
  await expect(page.locator('.toast', { hasText: /couldn't|another device/i })).toHaveCount(0)
  expect(errors, errors.join('\n')).toEqual([])
})

test('a change made elsewhere to another record is kept, not overwritten', async ({ page }) => {
  const { errors, mock } = await bootSynced(page, { mock: strict, prepare })
  await goTab(page, 'offers')
  const [a, b] = flagged()
  // Another device edits offer B after this page loaded.
  const other = flagged()
  other[1].notes = 'Edited on another device'
  mock.injectRemote({ [OFFERS]: JSON.stringify(other, null, 2) })

  await markVerified(page, a.institution)
  await expect.poll(() => remoteOffers(mock)[0].needsVerification).toBeUndefined()
  const remote = remoteOffers(mock)
  expect(remote[1].notes).toBe('Edited on another device')
  expect(remote[1].needsVerification).toBe(true)
  await goTab(page, 'offers')
  const d = await openRow(page, offerCard(page, b.institution, 'Me'))
  await d.locator('[data-fold="research"] summary').click()
  await expect(d).toContainText('Edited on another device')
  // The browser logs the expected 409 itself; nothing else may reach the console.
  const unexpected = errors.filter((e) => !/status of 409/.test(e))
  expect(unexpected, unexpected.join('\n')).toEqual([])
})

test('both sides changed the same record: each keeps its own fields, nothing is undone', async ({ page }) => {
  const { mock } = await bootSynced(page, { mock: strict, prepare })
  await goTab(page, 'offers')
  const [a] = flagged()
  const other = flagged()
  other[0].notes = 'Changed elsewhere'
  mock.injectRemote({ [OFFERS]: JSON.stringify(other, null, 2) })
  await markVerified(page, a.institution)
  await expect.poll(() => remoteOffers(mock)[0].needsVerification).toBeUndefined()
  expect(remoteOffers(mock)[0].notes).toBe('Changed elsewhere')
})

test('both sides changed the same field: what was typed here stays, and it says so', async ({ page }) => {
  const { mock } = await bootSynced(page, { mock: strict, prepare })
  await goTab(page, 'offers')
  const [a] = flagged()
  const other = flagged()
  other[0].bonus = 999
  mock.injectRemote({ [OFFERS]: JSON.stringify(other, null, 2) })
  await edit(page, a.institution)
  await page.locator('#eo_bonus').fill('450')
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect(page.locator('.toast')).toContainText('Another device changed the same thing')
  await expect.poll(() => remoteOffers(mock)[0].bonus).toBe(450)
})

test('a failed save keeps the change on screen and sends it again by itself', async ({ page }) => {
  const { mock } = await bootSynced(page, { mock: strict, prepare })
  await goTab(page, 'offers')
  const [a, b] = flagged()
  mock.armContentsPutFailure(500, 800)
  await markVerified(page, a.institution)
  await markVerified(page, b.institution) // waiting behind the failing save
  await expect(page.locator('.sync-mark').first()).toHaveText('Waiting to sync')
  await expect(page.locator('#section-detail')).not.toContainText("haven't been checked")
  await expect.poll(() => remoteOffers(mock).filter((o) => o.needsVerification).length, { timeout: 8000 }).toBe(0)
  await expect(page.locator('.sync-mark').first()).toHaveText('Saved')
})

test('a save whose reply was lost but which landed counts as saved', async ({ page }) => {
  const { mock } = await bootSynced(page, { mock: strict, prepare })
  await goTab(page, 'offers')
  const [a, b] = flagged()
  mock.armContentsPutLostResponse()
  await markVerified(page, a.institution)
  await expect.poll(() => remoteOffers(mock)[0].needsVerification).toBeUndefined()
  await expect(page.locator('.toast')).toContainText('checked and saved')
  // The next save uses the right file version (no conflict, no merge commit).
  await markVerified(page, b.institution)
  await expect.poll(() => remoteOffers(mock)[1].needsVerification).toBeUndefined()
  await expect(page.locator('.toast')).not.toContainText(/couldn't|another device/i)
})
