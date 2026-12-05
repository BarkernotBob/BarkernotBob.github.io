const { test, expect } = require('@playwright/test')
const { bootApp, goTab, offerCard, fixture } = require('./support/boot')

// Step 8 of the build (Isaiah, Dec 5): Open brings up the Opening Checklist.
// Nothing is opened until the bank approves it. Approved asks for the opening
// steps, Save turns orange while any are open, and Future Reminders follows.

const store = (page, f) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), 'bb_local_db/' + f)
const live = (page) => page.locator('.modal-ov:not([data-closing])')

async function boot(page, seed, now = '2026-11-26T17:00:00Z') {
  await page.clock.setFixedTime(new Date(now))
  return bootApp(page, seed ? { seed } : {})
}

test('Applied keeps it planned and Today asks again in 3 days', async ({ page }) => {
  const { errors } = await boot(page)
  await goTab(page, 'offers')
  await offerCard(page, 'Fixture Federal Credit Union', 'Me').getByRole('button', { name: 'Open', exact: true }).click()
  const dlg = live(page)
  await expect(dlg.locator('.oc-title')).toHaveText('Opening Checklist')
  await expect(dlg).toContainText('not opened yet')
  await dlg.getByLabel("Through the new bank's app").check()
  await dlg.getByRole('button', { name: 'Applied', exact: true }).click()
  await expect(page.locator('.toast').last()).toContainText("You'll be asked in 3 days if they approved you.")
  const a = (await store(page, 'accounts.json')).find((x) => x.offerId === 'seed_test_01')
  expect(a.status).toBe('planned')
  expect(a.ddMethod).toBe('switch')
  expect(a.dates.applied).toBe('2026-11-26')
  expect(a.dates.plannedOpen).toBe('2026-11-29')
  expect(a.dates.opened).toBe(null)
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
  const row = page.locator('#section-today .applied-item', { hasText: 'Applied Bank' })
  await expect(row).toContainText('Applied 12/09/26. Did they approve you?')
  await row.getByRole('button', { name: 'Approved' }).click()
  const dlg = live(page)
  await expect(dlg.locator('#oc_opened')).toHaveValue('2026-12-12')
  await expect(dlg.locator('.oc-item')).toHaveText(['Turn on e-statements', 'Turn on alerts for deposits, transfers and sign-ins',
    'Set up direct deposit with payroll', 'Enter all notes and terms', 'Set the reminders you need', 'Link your main bank account for transfers'])
  // Save is orange while any opening step is open.
  const save = dlg.getByRole('button', { name: 'Save', exact: true })
  await expect(save).toHaveCSS('background-color', 'rgb(217, 115, 13)')
  await dlg.locator('#oc_estatements').check()
  await save.click()
  await expect(live(page)).toContainText("5 opening steps aren't done")
  await live(page).getByRole('button', { name: 'Finish them' }).click()
  // Back on the checklist, with the tick kept.
  await expect(live(page).locator('#oc_estatements')).toBeChecked()
  await live(page).getByRole('button', { name: 'Save', exact: true }).click()
  await live(page).getByRole('button', { name: 'Save anyway' }).click()
  // Future Reminders: what's ahead, each with a date and its time.
  const fr = live(page)
  await expect(fr.locator('.oc-title')).toHaveText('Future Reminders')
  await expect(fr.locator('.fr-row').first()).toContainText('about')
  await fr.getByRole('button', { name: 'Done' }).click()
  await expect(page.locator('.toast').last()).toContainText('Reminders set for Applied Bank')
  const a = (await store(page, 'accounts.json')).find((x) => x.id === 'a_applied')
  expect(a.status).toBe('open')
  expect(a.dates.opened).toBe('2026-12-12')
  expect(a.stepsDone).toEqual({ estatements: '2026-12-12' })
  // The open steps wait on Today.
  await expect(page.locator('#section-today')).toContainText('Link your main bank account for transfers')
  expect(errors).toEqual([])
})

test('a date changed on Future Reminders stays; Save turns blue once every step is ticked', async ({ page }) => {
  const { errors } = await boot(page)
  await goTab(page, 'offers')
  await offerCard(page, 'Testbank & Trust', 'Me').getByRole('button', { name: 'Open', exact: true }).click()
  await live(page).getByRole('button', { name: 'Approved', exact: true }).click()
  const dlg = live(page)
  await dlg.locator('#oc_opened').waitFor()
  for (const box of await dlg.locator('.oc-item input').all()) await box.check()
  const save = dlg.getByRole('button', { name: 'Save', exact: true })
  await expect(save).not.toHaveCSS('background-color', 'rgb(217, 115, 13)')
  await save.click()
  const fr = live(page)
  await expect(fr.locator('.oc-title')).toHaveText('Future Reminders')
  const close = fr.locator('.fr-row', { hasText: 'close the account' }).locator('input[type=date]')
  await close.fill('2027-06-01')
  await fr.getByRole('button', { name: 'Done' }).click()
  await expect(page.locator('.toast').last()).toContainText('Reminders set for Testbank & Trust')
  const a = (await store(page, 'accounts.json')).find((x) => x.offerId === 'seed_test_02' && x.person === 'Me')
  expect(a.stepDates).toEqual({ close: '2027-06-01' })
  expect(Object.keys(a.stepsDone).sort()).toEqual(['alerts', 'ddSetup', 'documented', 'estatements', 'hub', 'reminders'])
  expect(errors).toEqual([])
})

test('Declined from the checklist records the reason and a retry date', async ({ page }) => {
  const { errors } = await boot(page)
  await goTab(page, 'offers')
  await offerCard(page, 'Fixture Federal Credit Union', 'Sam').getByRole('button', { name: 'Open', exact: true }).click()
  await live(page).getByRole('button', { name: 'Declined', exact: true }).click()
  await live(page).getByRole('button', { name: /ChexSystems/ }).click()
  await expect(page.locator('.toast').last()).toContainText('Fixture Federal Credit Union declined; try again from 05/26/27')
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
  await offerCard(page, 'Fixture Federal Credit Union', 'Me').getByRole('button', { name: 'Open', exact: true }).click()
  const dlg = live(page)
  const warn = dlg.locator('.oc-warn')
  await expect(warn).toBeHidden()
  await dlg.getByLabel("Through my employer's payroll").check()
  await expect(warn).toBeVisible()
  await expect(warn).toContainText('Payroll takes about 21 days to switch')
  expect(errors).toEqual([])
})

test('Later on a Today step brings it back on the day picked', async ({ page }) => {
  const accounts = JSON.parse(fixture('accounts.json'))
  const base = accounts.find((x) => x.status === 'open')
  accounts.push({ ...base, id: 'a_snooze', institution: 'Snooze Bank', person: 'Me', status: 'open', directDepositTotal: 0, minBalance: 0,
    additionalRequirements: '', ddPlan: [], reminders: [], tasks: {}, stepsDone: {},
    dates: { plannedOpen: null, opened: '2026-12-06', firstDD: null, bonusPaidOut: null, closed: null, reopenAfter: null } })
  const { errors } = await boot(page, { 'bb_local_db/accounts.json': JSON.stringify(accounts) }, '2026-12-12T17:00:00Z')
  const card = page.locator('#section-today .card').filter({ has: page.locator('.card-header', { hasText: /^Steps$/ }) })
  const row = card.locator('.list-item:not(.step-soon)', { hasText: 'Turn on e-statements' }).filter({ hasText: 'Snooze Bank' })
  await row.getByRole('button', { name: 'Later' }).click()
  await live(page).getByRole('button', { name: 'Next week' }).click()
  await expect.poll(async () => (await store(page, 'accounts.json')).find((x) => x.id === 'a_snooze').snoozed).toEqual({ estatements: '2026-12-19' })
  await expect(row).toHaveCount(0)
  expect(errors).toEqual([])
})
