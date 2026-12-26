const { test, expect } = require('@playwright/test')
const { bootApp, goTab, offerCard, openRow, accountPage, dialog: live, fixture } = require('./support/boot')

// Isaiah, Dec 5: Open brings up the Opening checklist, from an offer, a planned
// account or Today. Nothing is opened until the bank approves it. Approved asks
// for the opening steps, then shows what's ahead.

const store = (page, f) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), 'bb_local_db/' + f)

async function boot(page, seed, now = '2026-11-26T17:00:00Z') {
  await page.clock.setFixedTime(new Date(now))
  return bootApp(page, seed ? { seed } : {})
}

const openOffer = async (page, bank, person) => (await openRow(page, offerCard(page, bank, person))).getByRole('button', { name: 'Open', exact: true }).click()

test('Applied keeps it planned and Today asks again in 3 days', async ({ page }) => {
  const { errors } = await boot(page)
  await goTab(page, 'offers')
  await openOffer(page, 'Fixture Federal Credit Union', 'Me')
  const dlg = live(page)
  await expect(dlg.locator('h2')).toHaveText('Open Fixture Federal Credit Union')
  await dlg.getByLabel("Through the new bank's app").check()
  await dlg.getByRole('button', { name: 'Applied', exact: true }).click()
  await expect(page.locator('.toast').last()).toContainText("You'll be asked in 3 days if they approved you.")
  const a = (await store(page, 'accounts.json')).find((x) => x.offerId === 'seed_test_01')
  expect(a.status).toBe('planned')
  expect(a.ddMethod).toBe('switch')
  expect(a.dates.applied).toBe('2026-11-26')
  expect(a.dates.plannedOpen).toBe('2026-11-29')
  expect(a.dates.opened).toBe(null)
  // Its page now asks how it went.
  await expect(page.locator('#section-detail').getByRole('button', { name: 'They approved me' })).toBeVisible()
  expect(errors).toEqual([])
})

test('an application from 3 days ago: Approved opens it and walks the checklist', async ({ page }) => {
  const accounts = JSON.parse(fixture('accounts.json'))
  const base = accounts.find((x) => x.status === 'planned')
  accounts.push({ ...base, ddMethod: undefined, id: 'a_applied', institution: 'Applied Bank', person: 'Me', directDepositTotal: 1000, minBalance: 0,
    additionalRequirements: '', ddPlan: [], reminders: [],
    dates: { plannedOpen: '2026-12-12', applied: '2026-12-09', opened: null, firstDD: null, bonusPaidOut: null, closed: null, reopenAfter: null } })
  // Today lists steps from Dec 4, 2026 on (STEPS_FROM), so this runs after that.
  const { errors } = await boot(page, { 'bb_local_db/accounts.json': JSON.stringify(accounts) }, '2026-12-12T17:00:00Z')
  const row = page.locator('#section-today .item.applied', { hasText: 'Applied Bank' })
  await expect(row).toContainText('Applied December 9. Did they approve you?')
  await row.getByRole('button', { name: 'Yes' }).click()
  const dlg = live(page)
  await expect(dlg.locator('#oc_opened')).toHaveValue('2026-12-12')
  await expect(dlg.locator('.oc-item')).toHaveText(['Turn on e-statements', 'Turn on alerts for deposits, transfers and sign-ins',
    'Set up direct deposit with payroll', "Check these terms match the bank's", 'Set the reminders you need', 'Link your everyday bank, so you can move money out'])
  const save = dlg.getByRole('button', { name: 'Save', exact: true })
  await dlg.locator('#oc_estatements').check()
  await save.click()
  await expect(live(page)).toContainText("5 opening steps aren't done")
  await live(page).getByRole('button', { name: 'Finish them' }).click()
  // Back on the checklist, with the tick kept.
  await expect(live(page).locator('#oc_estatements')).toBeChecked()
  await live(page).getByRole('button', { name: 'Save', exact: true }).click()
  await live(page).getByRole('button', { name: 'Save anyway' }).click()
  // What's ahead, soonest first, each with a date and its time.
  const fr = live(page)
  await expect(fr.locator('h2')).toHaveText("What's ahead")
  await expect(fr.locator('.fr-row').first()).toContainText('about')
  const dates = await fr.locator('.fr-row input').evaluateAll((els) => els.map((e) => e.value))
  expect(dates).toEqual([...dates].sort())
  await fr.getByRole('button', { name: 'Done' }).click()
  await expect(page.locator('.toast').last()).toContainText('Reminders set for Applied Bank')
  const a = (await store(page, 'accounts.json')).find((x) => x.id === 'a_applied')
  expect(a.status).toBe('open')
  expect(a.dates.opened).toBe('2026-12-12')
  expect(a.stepsDone).toEqual({ estatements: '2026-12-12', reminders: '2026-12-12' })
  // The open steps wait on Today, as one line.
  await goTab(page, 'today')
  await expect(page.locator('#section-today .item', { hasText: 'Applied Bank' }).filter({ hasText: '3 opening steps left' })).toHaveCount(1)
  expect(errors).toEqual([])
})

test("a date changed on What's ahead stays", async ({ page }) => {
  const { errors } = await boot(page)
  await goTab(page, 'offers')
  await openOffer(page, 'Testbank & Trust', 'Me')
  await live(page).getByRole('button', { name: 'Approved', exact: true }).click()
  const dlg = live(page)
  await dlg.locator('#oc_opened').waitFor()
  for (const box of await dlg.locator('.oc-item input').all()) await box.check()
  await dlg.getByRole('button', { name: 'Save', exact: true }).click()
  const fr = live(page)
  await expect(fr.locator('h2')).toHaveText("What's ahead")
  // Closing waits for the bonus, so it has no date here.
  await expect(fr.locator('.fr-row', { hasText: 'close the account' })).toHaveCount(0)
  await fr.locator('.fr-row', { hasText: 'Get your $500 bonus' }).locator('input[type=date]').fill('2027-06-01')
  await fr.getByRole('button', { name: 'Done' }).click()
  await expect(page.locator('.toast').last()).toContainText('Reminders set for Testbank & Trust')
  const a = (await store(page, 'accounts.json')).find((x) => x.offerId === 'seed_test_02' && x.person === 'Me')
  expect(a.stepDates).toEqual({ bonus: '2027-06-01' })
  expect(Object.keys(a.stepsDone).sort()).toEqual(['alerts', 'ddSetup', 'documented', 'estatements', 'hub', 'reminders'])
  expect(errors).toEqual([])
})

test('Declined from the checklist records the reason and a retry date', async ({ page }) => {
  const { errors } = await boot(page)
  await goTab(page, 'offers')
  await openOffer(page, 'Fixture Federal Credit Union', 'Sam')
  await live(page).getByRole('button', { name: 'Declined', exact: true }).click()
  await live(page).getByRole('button', { name: /ChexSystems/ }).click()
  await expect(page.locator('.toast').last()).toContainText('Fixture Federal Credit Union declined. Try again from May 26')
  const a = (await store(page, 'accounts.json')).find((x) => x.offerId === 'seed_test_01')
  expect(a.status).toBe('declined')
  expect(a.person).toBe('Sam')
  expect(a.declineReason).toBe('chex')
  expect(a.dates.opened).toBe(null)
  expect(errors).toEqual([])
})

test('payroll that switches too slowly for the window is flagged', async ({ page }) => {
  const offers = JSON.parse(fixture('offers.json'))
  offers[0].daysToCompleteReq = 20
  const { errors } = await boot(page, { 'bb_local_db/offers.json': JSON.stringify(offers) })
  await goTab(page, 'offers')
  await openOffer(page, 'Fixture Federal Credit Union', 'Me')
  const dlg = live(page)
  const warn = dlg.locator('.oc-warn')
  // Its room is kept, so picking it moves nothing.
  await expect(warn).toBeHidden()
  const h = (await dlg.locator('.modal-card').boundingBox()).height
  await dlg.getByLabel("Through my employer's payroll").check()
  await expect(warn).toBeVisible()
  await expect(warn).toContainText('Payroll takes about 21 days to switch')
  expect((await dlg.locator('.modal-card').boundingBox()).height).toBe(h)
  expect(errors).toEqual([])
})

test('Later on a Today step brings it back on the day picked', async ({ page }) => {
  const accounts = JSON.parse(fixture('accounts.json'))
  const base = accounts.find((x) => x.status === 'open')
  accounts.push({ ...base, id: 'a_snooze', institution: 'Snooze Bank', person: 'Me', status: 'open', directDepositTotal: 0, minBalance: 1000, minBalDays: 60,
    additionalRequirements: '', ddPlan: [], reminders: [], tasks: {}, stepsDone: { estatements: '2026-12-06', alerts: '2026-12-06', documented: '2026-12-06', reminders: '2026-12-06', hub: '2026-12-06' },
    dates: { plannedOpen: null, opened: '2026-12-06', firstDD: null, bonusPaidOut: null, closed: null, reopenAfter: null } })
  const { errors } = await boot(page, { 'bb_local_db/accounts.json': JSON.stringify(accounts) }, '2026-12-12T17:00:00Z')
  const item = page.locator('[data-list="todo"] .item', { hasText: 'Move in $1,000 for the minimum balance' })
  await item.getByRole('button', { name: 'Later' }).click()
  await live(page).getByRole('button', { name: 'In a week' }).click()
  await expect.poll(async () => (await store(page, 'accounts.json')).find((x) => x.id === 'a_snooze').snoozed).toEqual({ fund: '2026-12-19' })
  await expect(item).toHaveCount(0)
  expect(errors).toEqual([])
})

test('a planned account opens through the same checklist: Applied, then Yes on Today', async ({ page }) => {
  const { errors } = await boot(page)
  await (await accountPage(page, 'Planned Provident')).getByRole('button', { name: 'Open account' }).click()
  await expect(live(page).locator('h2')).toHaveText('Open Planned Provident')
  await live(page).getByRole('button', { name: 'Applied', exact: true }).click()
  const a = (await store(page, 'accounts.json')).find((x) => x.id === 'a_planned_1')
  expect(a.status).toBe('planned')
  expect(a.dates.applied).toBe('2026-11-26')
  expect(a.dates.plannedOpen).toBe('2026-11-29')
  expect(errors).toEqual([])
})

test('Close the dialog and nothing has happened', async ({ page }) => {
  await boot(page)
  await goTab(page, 'offers')
  const before = await store(page, 'accounts.json')
  await openOffer(page, 'Testbank & Trust', 'Me')
  await live(page).locator('.modal-x').click()
  expect(await store(page, 'accounts.json')).toEqual(before)
  expect((await store(page, 'offers.json')).find((o) => o.id === 'seed_test_02').status).toBe('backlog')
})

// The list said "Ends before it fits" while its own page said it could open any
// day: both now read the same plan.
test("an offer that ends before it fits says so in the list and on its page", async ({ page }) => {
  const config = JSON.parse(fixture('config.json')), offers = JSON.parse(fixture('offers.json'))
  config.ranking = { floatLimit: 2300 }   // $2,200 is held already
  offers.find((o) => o.id === 'seed_test_02').expires = '2026-12-01'
  await boot(page, { 'bb_local_db/config.json': JSON.stringify(config), 'bb_local_db/offers.json': JSON.stringify(offers) })
  await goTab(page, 'offers')
  await expect(page.locator('[data-fold="g8"]')).toContainText('Testbank & Trust')
  const d = await openRow(page, offerCard(page, 'Testbank & Trust', 'Me'))
  await expect(d.locator('#offer-when')).toHaveText('Not before it ends')
  await expect(d.locator('.d-note')).toContainText('It ends before your paychecks and cash have room for it')
})
