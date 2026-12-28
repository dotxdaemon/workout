// ABOUTME: Checks the Train layout in a real browser on phones and a laptop.
// ABOUTME: Fails when heading, entry, navigation, palette, or narrow-screen fit rules regress.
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
  await card.locator('input[inputmode="decimal"]').fill('100')
  await card.locator('input[inputmode="numeric"]').fill('8')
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
      canvas: getComputedStyle(document.body).backgroundColor,
      action: getComputedStyle(document.querySelector('.quick-entry__save')).backgroundColor,
      card: cardStyle.backgroundColor,
      tinted: [...document.querySelectorAll('body, .app-shell *')]
        .filter((element) => element.getBoundingClientRect().width > 1)
        .flatMap((element) => {
          const style = getComputedStyle(element)
          const colors = [style.color, style.backgroundColor, style.borderTopColor]
          if (element instanceof SVGElement) {
            colors.push(...[style.fill, style.stroke].filter((paint) => paint.startsWith('rgb')))
          }
          return colors
        })
        .filter((color) => {
          const [red, green, blue, alpha = 1] = color.match(/[\d.]+/g).map(Number)
          return alpha > 0 && Math.max(red, green, blue) - Math.min(red, green, blue) > 24
        }),
      cardInsidePage:
        card.getBoundingClientRect().left >= document.querySelector('.page').getBoundingClientRect().left &&
        card.getBoundingClientRect().right <= document.querySelector('.page').getBoundingClientRect().right,
      gradients: [...document.querySelectorAll('body, .app-shell, .bottom-nav, .exercise-card--active, .btn--primary')].some(
        (element) => getComputedStyle(element).backgroundImage !== 'none',
      ),
      navLabelTransform: getComputedStyle(document.querySelector('.nav-link__label')).textTransform,
      activeNavBackground: activeNav.backgroundColor,
      navTop: nav.top,
      navBottom: nav.bottom,
    }
  })

  checks['workout name is the only page heading'] = metrics.headings.length === 1
  checks['workout title is 44-52px'] = metrics.titleSize >= 44 && metrics.titleSize <= 52
  checks['active exercise title is 22-26px'] = metrics.exerciseSize >= 22 && metrics.exerciseSize <= 26
  checks['entry values are 44-52px'] = metrics.valueSize >= 44 && metrics.valueSize <= 52
  checks['Log set is 56-64px and full width'] = metrics.saveHeight >= 56 && metrics.saveHeight <= 64 && metrics.saveFillsCard
  checks['numbered day chips are gone'] = metrics.dayChips === 0
  checks['one tap logs and prepares Set 2'] = metrics.caption === 'Set 2' && metrics.loggedRows === 1
  checks['Night uses muted lavender for controls, saved sets and artwork'] =
    metrics.action === 'rgb(199, 194, 237)' &&
    metrics.tinted.every((color) => color === metrics.action)
  checks['Log set stands out from its card'] = metrics.action !== metrics.card
  checks['exercise card keeps its corners inside the page'] = metrics.cardInsidePage
  checks['no gradients on shell, nav, card, or primary action'] = !metrics.gradients
  checks['nav labels are sentence case without a filled block'] =
    metrics.navLabelTransform === 'none' && metrics.activeNavBackground === 'rgba(0, 0, 0, 0)'
  checks['bottom nav stays pinned to the viewport bottom'] = Math.abs(metrics.navBottom - 844) < 1

  await card.locator('input[inputmode="decimal"]').fill('1102.5')
  await card.locator('input[inputmode="numeric"]').fill('100')
  checks['long weights and reps fit their fields'] = await card
    .locator('.set-entry__input')
    .evaluateAll((inputs) => inputs.every((input) => input.scrollWidth <= input.clientWidth + 1))

  await page.getByRole('link', { name: 'Settings' }).tap()
  await page.getByRole('tab', { name: 'Day' }).tap()
  await page.getByRole('link', { name: 'Train' }).tap()
  checks['Day uses deep violet controls and a lavender exercise label'] =
    (await card.locator('.quick-entry__save').evaluate((button) => getComputedStyle(button).backgroundColor)) === 'rgb(87, 76, 137)' &&
    (await card.locator('.exercise-kicker').evaluate((label) => getComputedStyle(label).color)) === metrics.action

  const narrow = await open(320, 693)
  const narrowCard = narrow.locator('.exercise-card--active')
  await narrowCard.locator('input[inputmode="decimal"]').fill('102.5')
  await narrowCard.locator('input[inputmode="numeric"]').fill('12')
  await narrowCard.getByRole('button', { name: 'Log set' }).tap()
  await narrow.waitForTimeout(900)
  const clipped = await narrow.evaluate(() =>
    [...document.querySelectorAll('.training-ledger__title, .routine-menu-button, .exercise-card__name, .logged-set__value, .set-entry__input, .quick-entry__save')]
      .filter((element) => {
        const rect = element.getBoundingClientRect()
        return rect.right > innerWidth + 0.5 || element.scrollWidth > element.clientWidth + 1
      })
      .map((element) => element.className),
  )
  checks['320px width fits entry values and logged rows'] = clipped.length === 0
  const weight = await narrowCard.locator('input[inputmode="decimal"]').boundingBox()
  const reps = await narrowCard.locator('input[inputmode="numeric"]').boundingBox()
  checks['320px keeps both fields in one row'] = Math.abs(weight.y - reps.y) < 1 && weight.x < reps.x
  await narrow.locator('.routine-menu-button').tap()
  await narrow.getByRole('tab', { name: '4 day' }).tap()
  await narrow.locator('.routine-option').nth(1).tap()
  const longTitle = narrow.locator('.training-ledger__title')
  await longTitle.filter({ hasText: 'Shoulders' }).waitFor()
  checks['long split names fit in two lines at 320px'] = await longTitle.evaluate((title) =>
    title.clientHeight <= 2 * parseFloat(getComputedStyle(title).lineHeight) + 1 &&
    title.scrollWidth <= title.clientWidth + 1,
  )

  const wide = await open(1366, 768)
  const logger = await wide.locator('.exercise-card--active').boundingBox()
  const logButton = await wide.locator('.quick-entry__save').boundingBox()
  checks['Log set starts fully visible on a laptop'] = logButton.y + logButton.height <= 768
  const next = wide.locator('.exercise-card:not(.exercise-card--active) .exercise-card__title-btn').first()
  const row = await next.boundingBox()
  checks['desktop shows the plan alongside the logger'] =
    row.x > logger.x + logger.width && row.y < logger.y + logger.height
  await next.tap()
  checks['selecting a row updates the logger in place'] =
    (await wide.locator('.exercise-card--active .exercise-card__name').textContent()) === 'Overhead Press' &&
    Math.abs((await wide.locator('.exercise-card--active').boundingBox()).y - logger.y) < 1
  checks['no console warnings or errors'] = problems.length === 0

  console.log('METRICS', JSON.stringify({ ...metrics, tinted: [...new Set(metrics.tinted)] }))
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
