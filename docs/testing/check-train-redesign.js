// ABOUTME: Checks the Train redesign in a real browser at 390x844 and 320x693 against its acceptance criteria.
// ABOUTME: Fails when heading, entry, number pad, navigation, or narrow-screen fit rules regress.
async function main() {
  const baseUrl = process.argv[2] ?? 'http://127.0.0.1:5173/'

  let chromium
  try {
    ;({ chromium } = await import('playwright'))
  } catch {
    throw new Error('Missing `playwright` module. Run `npm install playwright --no-save --no-package-lock` first.')
  }

  const browser = await chromium.launch({ headless: true })
  const problems = []
  const checks = {}

  async function open(width, height) {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true })
    const page = await context.newPage()
    page.on('console', (message) => {
      if (message.type() === 'error' || message.type() === 'warning') problems.push(message.text())
    })
    page.on('pageerror', (error) => problems.push(String(error)))
    await page.goto(`${baseUrl}#/routines`, { waitUntil: 'networkidle' })
    await page.waitForSelector('.exercise-card--active')
    return page
  }

  const page = await open(390, 844)
  const card = page.locator('.exercise-card--active')
  await card.getByRole('textbox', { name: /weight$/ }).fill('100')
  await card.getByRole('textbox', { name: /reps$/ }).fill('8')
  await card.getByRole('button', { name: 'Log set' }).tap()
  await page.waitForTimeout(900)
  const metrics = await page.evaluate(() => {
    const px = (selector, property) => parseFloat(getComputedStyle(document.querySelector(selector))[property])
    const card = document.querySelector('.exercise-card--active')
    const cardStyle = getComputedStyle(card)
    const contentWidth = card.clientWidth - parseFloat(cardStyle.paddingLeft) - parseFloat(cardStyle.paddingRight)
    const save = document.querySelector('.quick-entry__save').getBoundingClientRect()
    const nav = document.querySelector('.bottom-nav').getBoundingClientRect()
    const activeNav = getComputedStyle(document.querySelector('.nav-link--active'))
    return {
      headings: [...document.querySelectorAll('h1')].map((heading) => heading.textContent),
      titleSize: px('.training-ledger__title', 'fontSize'),
      exerciseSize: px('.exercise-card--active .exercise-card__name', 'fontSize'),
      valueSize: px('.set-entry__input', 'fontSize'),
      saveHeight: save.height,
      saveFillsCard: Math.abs(save.width - contentWidth) < 1,
      dayChips: document.querySelectorAll('.day-chip').length,
      caption: document.querySelector('.entry-caption').textContent,
      loggedRows: document.querySelectorAll('.logged-set').length,
      dockBottom: card.getBoundingClientRect().bottom,
      rowsReachable: [...document.querySelectorAll('.exercise-card:not(.exercise-card--active)')].length,
      padOpen: Boolean(document.querySelector('.number-pad')),
      navLabelTransform: getComputedStyle(document.querySelector('.nav-link__label')).textTransform,
      activeNavBackground: activeNav.backgroundColor,
      navTop: nav.top,
      navBottom: nav.bottom,
    }
  })

  checks['workout name is the only page heading'] = metrics.headings.length === 1
  checks['workout title is 32-36px'] = metrics.titleSize >= 32 && metrics.titleSize <= 36
  checks['active exercise title is 20-24px'] = metrics.exerciseSize >= 20 && metrics.exerciseSize <= 24
  checks['entry values are 44-52px'] = metrics.valueSize >= 44 && metrics.valueSize <= 52
  checks['Log set is 56-64px and full width'] = metrics.saveHeight >= 56 && metrics.saveHeight <= 64 && metrics.saveFillsCard
  checks['numbered day chips are gone'] = metrics.dayChips === 0
  checks['one tap logs and prepares Set 2'] = metrics.caption === 'Set 2' && metrics.loggedRows === 1
  checks['logging panel rests on the navigation'] = Math.abs(metrics.dockBottom - metrics.navTop) < 1
  checks['the rest of the workout is listed above it'] = metrics.rowsReachable === 4
  checks['number pad closes after logging'] = !metrics.padOpen
  checks['nav labels are sentence case without a filled block'] =
    metrics.navLabelTransform === 'none' && metrics.activeNavBackground === 'rgba(0, 0, 0, 0)'
  checks['bottom nav stays pinned to the viewport bottom'] = Math.abs(metrics.navBottom - 844) < 1

  const saveTop = () => page.locator('.quick-entry__save').evaluate((button) => button.getBoundingClientRect().top)
  const before = await saveTop()
  await card.getByRole('textbox', { name: /weight$/ }).tap()
  for (const key of ['1', '3', '5']) await card.getByRole('button', { name: key, exact: true }).tap()
  checks['number pad types the weight'] =
    (await card.getByRole('textbox', { name: /weight$/ }).inputValue()) === '135'
  checks['Log set does not move when the number pad opens'] = (await saveTop()) === before
  for (let set = 0; set < 3; set += 1) {
    await page.locator('.quick-entry__save').tap()
    await page.waitForTimeout(900)
  }
  checks['Log set does not move as sets are logged'] = (await saveTop()) === before
  checks['the latest logged set is in view'] = await page
    .locator('.logged-set')
    .last()
    .evaluate((set) => set.getBoundingClientRect().right <= innerWidth)
  await page.locator('.screen-area').evaluate((area) => area.scrollTo(0, area.scrollHeight))
  checks['Finish workout can be scrolled clear of the panel'] = await page.evaluate(
    () =>
      document.querySelector('.finish-workout').getBoundingClientRect().bottom <
      document.querySelector('.exercise-card--active').getBoundingClientRect().top,
  )

  await card.getByRole('textbox', { name: /weight$/ }).fill('1102.5')
  await card.getByRole('textbox', { name: /reps$/ }).fill('100')
  checks['long weights and reps fit their fields'] = await card
    .locator('.set-entry__input')
    .evaluateAll((inputs) => inputs.every((input) => input.scrollWidth <= input.clientWidth + 1))

  const narrow = await open(320, 693)
  const narrowCard = narrow.locator('.exercise-card--active')
  await narrowCard.getByRole('textbox', { name: /weight$/ }).fill('102.5')
  await narrowCard.getByRole('textbox', { name: /reps$/ }).fill('12')
  await narrowCard.getByRole('button', { name: 'Log set' }).tap()
  await narrow.waitForTimeout(900)
  const clipped = await narrow.evaluate(() =>
    [...document.querySelectorAll('.training-ledger__title, .routine-menu-button, .exercise-card__name, .set-entry__input, .quick-entry__save')]
      .filter((element) => {
        const rect = element.getBoundingClientRect()
        return rect.right > innerWidth + 0.5 || element.scrollWidth > element.clientWidth + 1
      })
      .map((element) => element.className),
  )
  checks['320px width fits entry values and logged rows'] = clipped.length === 0
  checks['no console warnings or errors'] = problems.length === 0

  console.log('METRICS', JSON.stringify(metrics))
  console.log('CLIPPED_AT_320', JSON.stringify(clipped))
  console.log('CONSOLE_PROBLEMS', JSON.stringify(problems))
  for (const [name, passed] of Object.entries(checks)) console.log(passed ? 'PASS' : 'FAIL', name)

  await browser.close()
  if (Object.values(checks).some((passed) => !passed)) process.exitCode = 1
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
