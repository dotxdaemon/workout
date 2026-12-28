// ABOUTME: Verifies runtime training-screen behavior for today/edit flows, set logging, and history.
// ABOUTME: Guards rename isolation, scroll resets, history sheet lifecycle, and progression surfacing.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db, listExercises } from '../lib/db'
import { RoutinesScreen } from './RoutinesScreen'

interface RenderHarness {
  host: HTMLDivElement
  nav: HTMLElement | null
  cleanup: () => Promise<void>
}

const mountedScreens = new Map<Root, HTMLElement>()

describe('RoutinesScreen behavior', () => {
  const originalWindowScrollTo = window.scrollTo

  beforeEach(async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
      true
    vi.useRealTimers()
    localStorage.clear()
    document.body.innerHTML = ''
    window.scrollTo = (() => undefined) as typeof window.scrollTo
    const scrollingElement = getDocumentScrollElement()
    scrollingElement.scrollTop = 0
    scrollingElement.scrollTo = (() => undefined) as typeof scrollingElement.scrollTo
    await clearDatabase()
  })

  afterEach(async () => {
    vi.useRealTimers()
    for (const [root, shell] of mountedScreens) await cleanupRender(root, shell)
    document.body.innerHTML = ''
    localStorage.clear()
    window.scrollTo = originalWindowScrollTo
    await clearDatabase()
  })

  it('names the current workout and switches routines from a labeled menu', async () => {
    const harness = await renderScreen({ withBottomNav: true })
    const heading = harness.host.querySelector('h1.training-ledger__title')
    expect(heading?.textContent).toBe('Push')
    expect(harness.host.querySelector('.session-date')?.textContent).toContain('Day 1 of 3')
    expect(harness.host.querySelector('.day-chip')).toBeNull()

    const menuButton = getButtonByText(harness.host, 'Routines')
    await click(menuButton, { timeStamp: 0 })
    const dialog = document.body.querySelector('[role="dialog"]')
    expect(dialog?.getAttribute('aria-label')).toBe('Routines')
    const list = dialog!.querySelector('[aria-label="Select training day"]')!
    const options = Array.from(list.querySelectorAll('button'))
    expect(options.map((option) => option.getAttribute('aria-label'))).toEqual([
      'Day 1: Push',
      'Day 2: Pull',
      'Day 3: Legs',
    ])
    expect(options[0].getAttribute('aria-current')).toBe('true')
    expect(options[1].textContent).toContain('Pull')
    expect(options[1].textContent).toContain('5 exercises')

    await click(options[1])
    await waitFor(
      () => harness.host.querySelector('.training-ledger__title')?.textContent === 'Pull',
      'Choosing a routine did not change the current workout.',
    )
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()
    expect(findExerciseCardByTitle(harness.host, 'Barbell Row')).not.toBeNull()
    await harness.cleanup()
  })

  it('opens routine editing from the routines menu and returns with Done', async () => {
    const harness = await renderScreen({ withBottomNav: true })
    expect(harness.host.querySelector('[aria-label="Training mode"]')).toBeNull()
    await openEditMode(harness.host)
    expect(harness.host.querySelector('.edit-mode')).not.toBeNull()
    expect(harness.host.querySelector('.training-header')?.textContent).toContain(
      '3-day split',
    )
    await click(getButtonByText(harness.host, 'Done'))
    await waitFor(
      () => Boolean(harness.host.querySelector('.train-today')),
      'Done did not return to the workout.',
    )
    await harness.cleanup()
  })

  it('keeps Finish workout after the exercise list and secondary to logging', async () => {
    const harness = await renderScreen()
    const finish = getButtonByText(harness.host, 'Finish workout')
    const entries = harness.host.querySelector('.training-ledger__entries')!
    expect(
      entries.compareDocumentPosition(finish) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(finish.classList.contains('btn--primary')).toBe(false)
    expect(finish.disabled).toBe(true)
    await logSet(harness.host.querySelector('.exercise-card')!, '100', '8')
    expect(finish.disabled).toBe(false)
    await harness.cleanup()
  })

  it('keeps the plan in order and marks the exercise being logged when switching', async () => {
    const harness = await renderScreen()
    const rows = () =>
      Array.from(harness.host.querySelectorAll<HTMLButtonElement>('.exercise-row'))
    const names = () =>
      rows().map((row) => row.querySelector('.exercise-card__name')?.textContent)
    const plan = names()
    expect(plan).toHaveLength(5)
    expect(rows()[0].getAttribute('aria-current')).toBe('true')
    expect(rows()[1].textContent).toContain('3 sets × 6–10 reps')
    await click(rows()[1])
    expect(names()).toEqual(plan)
    expect(rows().filter((row) => row.hasAttribute('aria-current'))).toEqual([rows()[1]])
    expect(harness.host.querySelector('.exercise-card--active h2')?.textContent).toBe(
      plan[1],
    )
    await logSet(harness.host.querySelector('.exercise-card--active')!, '55', '8')
    expect(rows()[1].textContent).toContain('1 of 3 sets today')
    expect(rows()[1].textContent).not.toContain('6–10 reps')
    await harness.cleanup()
  })

  it('shows today progress on collapsed rows and no placeholder without history', async () => {
    const harness = await renderScreen()
    const cards = Array.from(harness.host.querySelectorAll<HTMLElement>('.exercise-card'))
    await flushFrame()
    expect(cards[1].querySelector('.exercise-card__summary')).toBeNull()
    expect(cards[1].textContent).not.toContain('First session')
    expect(cards[1].querySelectorAll('button')).toHaveLength(1)
    await logSet(cards[0], '100', '8')
    await click(cards[1].querySelector('.exercise-card__title-btn')!)
    expect(cards[0].querySelector('.exercise-card__today')?.textContent).toBe(
      '1 of 3 sets today',
    )
    await harness.cleanup()
  })

  it('logs zero load, prevents repeated completion, and autosaves correction without a duplicate', async () => {
    const harness = await renderScreen()
    const card = harness.host.querySelector('.exercise-card') as HTMLElement
    await setInputValue(card.querySelector('input[inputmode="decimal"]')!, '0')
    await setInputValue(card.querySelector('input[inputmode="numeric"]')!, '8')
    const complete = card.querySelector<HTMLButtonElement>('.quick-entry__save')!
    await act(async () => {
      complete.click()
      complete.click()
    })
    await waitForAsync(
      async () => (await db.setEntries.count()) === 1,
      'Zero-load set was not completed.',
    )
    const original = (await readStored(() => db.setEntries.toArray()))[0]
    expect(original.weight).toBe(0)
    expect(card.querySelector('.logged-set--fresh')?.textContent).toContain('Saved')
    expect(card.querySelector('.save-state')?.textContent).toBe('Prefilled from set 1')
    await click(getButtonByAriaLabelPrefix(card, 'Edit set 1 for'))
    await setInputValue(card.querySelector('input[inputmode="numeric"]')!, '9')
    await waitForAsync(
      async () => (await db.setEntries.get(original.id))?.reps === 9,
      'Correction was not autosaved.',
    )
    expect(await readStored(() => db.setEntries.count())).toBe(1)
    await harness.cleanup()
  })

  it('keeps only the selected exercise expanded with visible Weight and Reps labels', async () => {
    const harness = await renderScreen()
    expect(harness.host.querySelectorAll('.quick-entry').length).toBe(1)
    const card = harness.host.querySelector('.exercise-card') as HTMLElement
    expect(card.textContent).toContain('Weight (lb)')
    expect(card.textContent).toContain('Reps')
    const second = harness.host.querySelectorAll('.exercise-card')[1] as HTMLElement
    await click(second.querySelector('.exercise-card__title-btn')!)
    expect(second.querySelector('.quick-entry')).not.toBeNull()
    expect(card.querySelector('.quick-entry')).toBeNull()
    await harness.cleanup()
  })

  it('finishes explicitly and shows the recorded workout as previous performance after reload', async () => {
    const harness = await renderScreen()
    const card = harness.host.querySelector('.exercise-card') as HTMLElement
    await logSet(card, '135', '8')
    await waitForAsync(async () => (await db.setEntries.count()) === 1, 'Set missing.')
    const entry = (await readStored(() => db.setEntries.toArray()))[0]
    await click(getButtonByText(harness.host, 'Finish workout'))
    await waitForAsync(
      async () => Boolean((await db.sessions.get(entry.sessionId))?.endedAt),
      'Workout did not finish.',
    )
    await harness.cleanup()
    const resumed = await renderScreen()
    await waitFor(
      () =>
        (resumed.host.querySelector('.previous-performance')?.textContent ?? '').includes('135 lb'),
      'Previous workout missing after reload.',
    )
    expect(await readStored(() => db.setEntries.count())).toBe(1)
    await resumed.cleanup()
  })

  it('renders today and edit as mutually exclusive screen states', async () => {
    const harness = await renderScreen()

    expect(harness.host.querySelector('.train-today')).not.toBeNull()
    expect(harness.host.querySelector('.edit-mode')).toBeNull()

    await openEditMode(harness.host)
    await waitFor(
      () => Boolean(harness.host.querySelector('.edit-mode')),
      'Edit mode did not appear after tapping Edit.',
    )

    expect(harness.host.querySelector('.train-today')).toBeNull()
    expect(harness.host.querySelector('.day-picker')).not.toBeNull()

    await click(getButtonByText(harness.host, 'Done'))
    await waitFor(
      () => Boolean(harness.host.querySelector('.train-today')),
      'Today mode did not reappear after tapping Today.',
    )

    expect(harness.host.querySelector('.edit-mode')).toBeNull()
    expect(harness.host.querySelector('.day-picker')).toBeNull()

    await harness.cleanup()
  })

  it('organizes Today around a session masthead and a continuous exercise ledger', async () => {
    const harness = await renderScreen()

    expect(harness.host.querySelector('.training-header')).not.toBeNull()
    expect(harness.host.querySelector('.training-ledger')).not.toBeNull()
    expect(
      harness.host.querySelectorAll('.training-ledger .exercise-card').length,
    ).toBeGreaterThan(0)

    await harness.cleanup()
  })

  it('keeps day selection and split editing reachable from the routines menu', async () => {
    const harness = await renderScreen({ withBottomNav: true })
    const header = harness.host.querySelector('.training-header')!

    await click(getButtonByText(header, 'Routines'), { timeStamp: 0 })
    await click(getButtonByAriaLabelPrefix(document.body, 'Day 2: Pull'))
    await waitFor(
      () => harness.host.querySelector('.training-ledger__title')?.textContent === 'Pull',
      'Day selection did not change the current workout.',
    )
    expect(findExerciseCardByTitle(harness.host, 'Barbell Row')).not.toBeNull()
    await click(getButtonByText(header, 'Routines'), { timeStamp: 0 })
    expect(
      getButtonByAriaLabelPrefix(document.body, 'Day 2: Pull').getAttribute('aria-current'),
    ).toBe('true')
    await click(getButtonByText(document.body, 'Edit routines'))
    await waitFor(
      () => Boolean(harness.host.querySelector('.edit-mode')),
      'Edit mode did not open.',
    )

    expect(header.textContent).toContain('3-day split')
    expect(getButtonByText(harness.host, '3 day')).not.toBeNull()
    await click(getButtonByText(harness.host, '4 day'))
    await waitFor(
      () => header.textContent?.includes('4-day split') ?? false,
      'Edit split selection did not update its heading.',
    )
    await click(getButtonByText(header, 'Done'))
    await waitFor(
      () => harness.host.querySelector('.training-ledger__title')?.textContent === 'Pull',
      'Returning to the workout did not restore the active workout.',
    )
    expect(header.textContent).not.toContain('split')
    await harness.cleanup()
  })

  it('keeps removed stats, counters, empty slots, and weight chips out of set entry', async () => {
    const harness = await renderScreen()

    expect(harness.host.querySelector('.training-ledger__stats')).toBeNull()
    expect(harness.host.querySelector('.set-track__count')).toBeNull()
    expect(harness.host.querySelector('.set-slot')).toBeNull()
    expect(harness.host.querySelector('[aria-label^="Adjust "]')).toBeNull()
    expect(harness.host.querySelector('.weight-chip')).toBeNull()

    await harness.cleanup()
  })

  it('keeps an incomplete decimal-weight draft when selecting another exercise and reloading', async () => {
    const harness = await renderScreen()
    const firstCard = harness.host.querySelector('.exercise-card') as HTMLElement
    const weightInput = firstCard.querySelector(
      'input[inputmode="decimal"]',
    ) as HTMLInputElement
    const repsInput = firstCard.querySelector(
      'input[inputmode="numeric"]',
    ) as HTMLInputElement

    await setInputValue(weightInput, '100,25')
    await setInputValue(repsInput, '8')
    const second = harness.host.querySelectorAll('.exercise-card')[1]
    await click(second.querySelector('.exercise-card__title-btn')!)
    expect(await readStored(() => db.setEntries.count())).toBe(0)
    await harness.cleanup()
    const resumed = await renderScreen()
    expect(
      resumed.host.querySelector<HTMLInputElement>('input[inputmode="decimal"]')?.value,
    ).toBe('100.25')
    expect(
      resumed.host.querySelector<HTMLInputElement>('input[inputmode="numeric"]')?.value,
    ).toBe('8')
    expect(await readStored(() => db.setEntries.count())).toBe(0)
    await resumed.cleanup()
  })

  it('defaults the 3-day split to Push as the first training day (Day 1)', async () => {
    const harness = await renderScreen({ withBottomNav: true })

    await waitFor(
      () =>
        harness.host.querySelector('.training-ledger__title')?.textContent?.trim() ===
        'Push',
      'Push did not become the selected training day.',
    )
    expect(harness.host.querySelector('.session-date')?.textContent).toContain('Day 1 of 3')

    await click(getButtonByText(harness.host, 'Routines'), { timeStamp: 0 })
    const options = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>('.routine-option'),
    )
    expect(options.map((option) => option.getAttribute('aria-label'))).toEqual([
      'Day 1: Push',
      'Day 2: Pull',
      'Day 3: Legs',
    ])
    expect(document.body.querySelector('.routine-option--current')).toBe(options[0])

    await harness.cleanup()
  })

  it('shows the day name as the only page heading', async () => {
    const harness = await renderScreen()

    const headings = Array.from(harness.host.querySelectorAll('h1'))
    expect(headings.map((heading) => heading.textContent?.trim())).toEqual(['Push'])

    const routineCard = harness.host.querySelector('.exercise-card')
    expect(routineCard?.querySelector('.exercise-card__group')).toBeNull()
    expect(harness.host.querySelector('.day-chip')).toBeNull()

    await harness.cleanup()
  })

  it('finds an exercise outside the selected routine and logs it in the active session', async () => {
    const harness = await renderScreen()
    await click(getButtonByText(harness.host, 'Add exercise'))
    const searchInput = harness.host.querySelector(
      'input[aria-label="Search exercises"]',
    ) as HTMLInputElement | null

    expect(searchInput).not.toBeNull()
    await setInputValue(searchInput!, 'Back Squat')

    const result = getButtonByText(harness.host, 'Back Squat')
    await click(result)
    await waitFor(
      () => Boolean(findExerciseCardByTitle(harness.host, 'Back Squat')),
      'Selected exercise did not appear.',
    )

    const searchedCard = findExerciseCardByTitle(harness.host, 'Back Squat')
    expect(searchedCard).not.toBeNull()
    expect(
      searchedCard?.querySelector('.exercise-card__group')?.textContent?.trim(),
    ).toBe('Added today')

    await logSet(searchedCard!, '185', '5')
    await waitFor(
      () => searchedCard!.querySelectorAll('.logged-set').length === 1,
      'Searched exercise set did not appear after saving.',
    )

    const exerciseId = searchedCard!.dataset.exerciseId
    const entries = await readStored(() =>
      db.setEntries.where('exerciseId').equals(exerciseId!).toArray(),
    )
    expect(entries).toEqual([
      expect.objectContaining({
        weight: 185,
        reps: 5,
      }),
    ])

    await harness.cleanup()
  })

  it('logs a quick-entry set as a logged row without a success banner', async () => {
    const harness = await renderScreen()
    const firstCard = harness.host.querySelector('.exercise-card') as HTMLElement | null
    expect(firstCard).not.toBeNull()

    await logSet(firstCard!, '95', '8')

    await waitFor(
      () => firstCard!.querySelectorAll('.logged-set').length === 1,
      'Saved set did not appear as a set pill.',
    )

    const track = firstCard!.querySelector('.logged-sets')?.textContent ?? ''
    expect(track).toContain('95')
    expect(track).toContain('8')
    expect(harness.host.querySelector('.banner--success')).toBeNull()
    expect(harness.host.querySelector('.banner--error')).toBeNull()

    await harness.cleanup()
  })

  it('tracks work-set completion from logged sets', async () => {
    const harness = await renderScreen()

    const firstCard = harness.host.querySelector('.exercise-card') as HTMLElement | null
    expect(firstCard).not.toBeNull()

    await logSet(firstCard!, '95', '8')
    await waitFor(
      () => firstCard!.querySelectorAll('.logged-set').length === 1,
      'First logged set did not appear.',
    )

    await logSet(firstCard!, '95', '8')
    await logSet(firstCard!, '95', '8')
    await waitFor(
      () => firstCard!.querySelectorAll('.logged-set').length === 3,
      'Third logged set did not appear.',
    )

    expect(firstCard!.classList.contains('exercise-card--complete')).toBe(true)

    await harness.cleanup()
  })

  it('shows dated actual history and keeps unit-aware strength estimates in a disclosure', async () => {
    const harness = await renderScreen({ withBottomNav: true })

    const daysAgoIso = (days: number, hour: number) => {
      const date = new Date()
      date.setDate(date.getDate() - days)
      date.setHours(hour, 0, 0, 0)
      return date.toISOString()
    }

    let benchId = ''
    await act(async () => {
      const exercises = await readExercises()
      benchId =
        exercises.find((exercise) => exercise.name === 'Barbell Bench Press')?.id ?? ''
      await db.sessions.bulkAdd([
        { id: 'hist-old', startedAt: daysAgoIso(14, 9), endedAt: daysAgoIso(14, 10) },
        { id: 'hist-new', startedAt: daysAgoIso(7, 9), endedAt: daysAgoIso(7, 10) },
      ])
      await db.setEntries.bulkAdd([
        {
          id: 'hist-old-set',
          sessionId: 'hist-old',
          exerciseId: benchId,
          index: 0,
          weight: 185,
          reps: 5,
          isWarmup: false,
          completedAt: daysAgoIso(14, 10),
        },
        {
          id: 'hist-new-set',
          sessionId: 'hist-new',
          exerciseId: benchId,
          index: 0,
          weight: 190,
          reps: 5,
          isWarmup: false,
          completedAt: daysAgoIso(7, 10),
        },
      ])
    })
    expect(benchId).not.toBe('')

    const benchCard = findExerciseCardByTitle(harness.host, 'Barbell Bench Press')
    expect(benchCard).not.toBeNull()
    const historyButton = benchCard!.querySelector(
      'button[aria-label^="Open history for"]',
    ) as HTMLButtonElement | null
    expect(historyButton).not.toBeNull()
    await click(historyButton!)

    await waitFor(
      () => document.body.querySelectorAll('.history-row').length === 2,
      'History rows did not load into the sheet.',
    )
    await waitFor(
      () => Boolean(document.body.querySelector('.history-overview')),
      'History overview strip did not render.',
    )

    const overview = document.body.querySelector('.history-overview')
    expect(overview?.textContent).toContain('Best in shown history')
    expect(overview?.textContent).toContain('190 lb × 5')
    expect(overview?.textContent).toContain('Estimated 1RM 221.67 lb')
    expect(overview?.querySelector('svg.history-overview__spark')).not.toBeNull()
    expect(
      document.body.querySelector<HTMLDetailsElement>('.history-estimates')?.open,
    ).toBe(false)

    const rows = Array.from(document.body.querySelectorAll('.history-row'))
    expect(rows[0].textContent).toContain('190 lb × 5 reps')
    expect(rows[1].textContent).toContain('185 lb × 5 reps')
    expect(rows[0].querySelector('time')?.getAttribute('datetime')).toBe(
      daysAgoIso(7, 10),
    )

    await harness.cleanup()
  })

  it('removes a logged set from its edit action', async () => {
    const harness = await renderScreen()
    const firstCard = harness.host.querySelector('.exercise-card') as HTMLElement | null
    expect(firstCard).not.toBeNull()

    await logSet(firstCard!, '135', '5')
    expect(getButtonByTextOrNull(firstCard!, 'Delete set')).toBeNull()

    await click(getButtonByAriaLabelPrefix(firstCard!, 'Edit set 1 for'))
    expect(firstCard!.querySelector('.entry-caption')?.textContent).toBe('Editing set 1')
    await click(getButtonByText(firstCard!, 'Delete set'))

    await waitFor(
      () => firstCard!.querySelectorAll('.logged-set').length === 0,
      'Logged set was not removed after pressing Delete set.',
    )
    expect(await readStored(() => db.setEntries.count())).toBe(0)

    await harness.cleanup()
  })

  it('uses a finished workout for progression and excludes unfinished performance', async () => {
    const harness = await renderScreen()
    const firstCard = harness.host.querySelector('.exercise-card') as HTMLElement | null
    expect(firstCard).not.toBeNull()

    // Seeded exercises target three work sets; log all three below the rep ceiling.
    await logSet(firstCard!, '100', '6')
    await logSet(firstCard!, '100', '6')
    await logSet(firstCard!, '100', '6')

    await click(getButtonByAriaLabelPrefix(firstCard!, 'Exercise options'))
    expect(getButtonByAriaLabelPrefix(firstCard!, 'Exercise options').getAttribute('aria-expanded')).toBe(
      'true',
    )
    expect(firstCard!.querySelector('.suggestion')).toBeNull()
    await click(getButtonByText(harness.host, 'Finish workout'))

    await waitFor(
      () =>
        harness.host.querySelector('.exercise-card') !== firstCard &&
        (harness.host.querySelector('.previous-performance')?.textContent ?? '').includes('100 lb'),
      'The next workout did not load completed previous performance.',
    )
    const nextCard = harness.host.querySelector<HTMLElement>('.exercise-card')!
    expect(nextCard.querySelector('.suggestion')).toBeNull()
    expect(getButtonByAriaLabelPrefix(nextCard, 'Exercise options').getAttribute('aria-expanded')).toBe(
      'false',
    )
    await click(getButtonByAriaLabelPrefix(nextCard, 'Exercise options'))
    await waitFor(
      () => Boolean(nextCard.querySelector('.suggestion')),
      'Progression suggestion did not surface for the completed workout.',
    )

    expect(nextCard.querySelector('.suggestion')?.textContent).toContain('Keep 100 lb')
    expect(nextCard.querySelector('.suggestion')?.textContent).toContain('7 reps')
    await click(getButtonByAriaLabelPrefix(nextCard, 'Exercise options'))
    expect(nextCard.querySelector('.suggestion')).toBeNull()

    await harness.cleanup()
  })

  it('confirms the saved set on its row and marks the next draft as prefilled', async () => {
    const harness = await renderScreen()
    const firstCard = harness.host.querySelector('.exercise-card') as HTMLElement | null
    expect(firstCard).not.toBeNull()

    const saveButton = firstCard!.querySelector(
      '.quick-entry__save',
    ) as HTMLButtonElement | null
    expect(saveButton?.textContent?.trim()).toBe('Log set')

    await logSet(firstCard!, '100', '8')

    await waitFor(
      () =>
        (firstCard!.querySelector('.logged-set--fresh')?.textContent ?? '').includes(
          'Saved',
        ) &&
        (firstCard!.querySelector('.save-state')?.textContent ?? '').trim() ===
          'Prefilled from set 1',
      'Save action did not surface saved feedback.',
    )

    await harness.cleanup()
  })

  it('keeps history as a labeled action outside the quick-entry fields', async () => {
    const harness = await renderScreen()
    const firstCard = harness.host.querySelector('.exercise-card') as HTMLElement | null
    expect(firstCard).not.toBeNull()

    const historyButton = getButtonByAriaLabelPrefix(firstCard!, 'Open history for')
    expect(historyButton).not.toBeNull()
    expect(firstCard!.querySelector('.quick-entry')?.contains(historyButton)).toBe(false)

    await harness.cleanup()
  })

  it('does not blur the active quick-entry input when saving a set', async () => {
    const harness = await renderScreen()
    const firstCard = harness.host.querySelector('.exercise-card') as HTMLElement | null
    expect(firstCard).not.toBeNull()

    const weightInput = firstCard!.querySelector(
      'input[inputmode="decimal"]',
    ) as HTMLInputElement
    const repsInput = firstCard!.querySelector(
      'input[inputmode="numeric"]',
    ) as HTMLInputElement
    const saveButton = firstCard!.querySelector('.quick-entry__save') as HTMLButtonElement

    await act(async () => {
      repsInput.focus()
    })
    expect(document.activeElement).toBe(repsInput)

    let blurCount = 0
    repsInput.addEventListener('blur', () => {
      blurCount += 1
    })

    await setInputValue(weightInput, '95')
    await setInputValue(repsInput, '8')
    await click(saveButton)

    await waitFor(
      () => firstCard!.querySelectorAll('.logged-set').length === 1,
      'Set was not logged.',
    )

    expect(blurCount).toBe(0)
    await harness.cleanup()
  })

  it('does not scroll the screen area when a valid set is saved', async () => {
    const harness = await renderScreen()
    const firstCard = harness.host.querySelector('.exercise-card') as HTMLElement | null
    expect(firstCard).not.toBeNull()

    // Flush the mount-time scroll-reset frame before observing save-related scrolling.
    await flushFrame()
    const scrollSpy = vi.fn()
    harness.host.scrollTo = scrollSpy as unknown as typeof harness.host.scrollTo

    await logSet(firstCard!, '105', '7')
    await waitFor(
      () => firstCard!.querySelectorAll('.logged-set').length === 1,
      'Set was not logged.',
    )

    expect(scrollSpy).not.toHaveBeenCalled()
    await harness.cleanup()
  })

  it('keeps empty completion errors beside the fields without moving away from the exercise', async () => {
    const harness = await renderScreen()
    const cards = Array.from(
      harness.host.querySelectorAll('.exercise-card'),
    ) as HTMLElement[]
    const lastCard = cards.at(-1)
    expect(lastCard).not.toBeUndefined()
    await click(lastCard!.querySelector('.exercise-card__title-btn')!)
    await flushFrame()

    const saveButton = lastCard!.querySelector('.quick-entry__save') as HTMLButtonElement

    const scrollSpy = vi.fn((options?: ScrollToOptions | number) => {
      if (typeof options === 'object' && typeof options?.top === 'number') {
        harness.host.scrollTop = options.top
      }
    })
    harness.host.scrollTo = scrollSpy as unknown as typeof harness.host.scrollTo
    harness.host.scrollTop = 640

    await click(saveButton)

    await waitFor(
      () =>
        (lastCard!.querySelector('[role="alert"]')?.textContent ?? '').includes(
          'Enter a weight of 0 or more',
        ),
      'Empty save validation error did not render.',
    )

    const weightInput = lastCard!.querySelector(
      'input[inputmode="decimal"]',
    ) as HTMLInputElement
    expect(weightInput.getAttribute('aria-invalid')).toBe('true')

    // Typing clears the inline invalid state.
    await setInputValue(weightInput, '95')
    expect(weightInput.getAttribute('aria-invalid')).toBe(null)

    expect(scrollSpy).not.toHaveBeenCalled()
    expect(harness.host.scrollTop).toBe(640)
    await harness.cleanup()
  })

  it('resets the screen-area scroll when switching modes', async () => {
    const harness = await renderScreen()
    const scrollSpy = vi.fn((options?: ScrollToOptions | number) => {
      if (typeof options === 'object' && typeof options?.top === 'number') {
        harness.host.scrollTop = options.top
      }
    })
    harness.host.scrollTo = scrollSpy as unknown as typeof harness.host.scrollTo

    await openEditMode(harness.host)
    await waitFor(
      () => scrollSpy.mock.calls.length > 0,
      'Scroll reset was not triggered for edit mode.',
    )
    expect(scrollSpy).toHaveBeenCalledWith({ top: 0, left: 0, behavior: 'auto' })

    scrollSpy.mockClear()
    await click(getButtonByText(harness.host, 'Done'))
    await waitFor(
      () => scrollSpy.mock.calls.length > 0,
      'Scroll reset was not triggered for today mode.',
    )
    expect(scrollSpy).toHaveBeenCalledWith({ top: 0, left: 0, behavior: 'auto' })

    await harness.cleanup()
  })

  it('keeps advanced exercise settings hidden until one row is opened', async () => {
    const harness = await renderScreen()
    await openEditMode(harness.host)
    await waitFor(
      () => Boolean(harness.host.querySelector('.edit-mode')),
      'Edit mode did not open.',
    )

    const benchRow = findEditRowByTitle(harness.host, 'Barbell Bench Press')
    expect(benchRow).not.toBeNull()
    expect(benchRow?.textContent).not.toContain('Rep min')
    expect(benchRow?.querySelector('select')).toBeNull()

    await click(getButtonByTextWithin(benchRow!, 'Advanced'))
    await waitFor(
      () =>
        (benchRow?.textContent ?? '').includes('Rep min') &&
        Boolean(benchRow?.querySelector('select')),
      'Advanced exercise settings did not appear after opening a row.',
    )

    expect(benchRow?.textContent).toContain('Rep max')
    expect(benchRow?.textContent).toContain('Work sets')
    expect(benchRow?.textContent).toContain('Increment')

    const overheadRow = findEditRowByTitle(harness.host, 'Overhead Press')
    expect(overheadRow?.textContent).not.toContain('Rep min')

    await harness.cleanup()
  })

  it('closes advanced exercise settings when leaving edit mode and switching routines', async () => {
    const harness = await renderScreen()
    await openEditMode(harness.host)
    await waitFor(
      () => Boolean(harness.host.querySelector('.edit-mode')),
      'Edit mode did not open.',
    )

    const benchRow = findEditRowByTitle(harness.host, 'Barbell Bench Press')
    await click(getButtonByTextWithin(benchRow!, 'Advanced'))
    await waitFor(
      () => (benchRow?.textContent ?? '').includes('Rep min'),
      'Advanced did not open.',
    )

    await click(getButtonByText(harness.host, 'Done'))
    await waitFor(
      () => Boolean(harness.host.querySelector('.train-today')),
      'Today mode did not open.',
    )
    await openEditMode(harness.host)
    await waitFor(
      () => Boolean(harness.host.querySelector('.edit-mode')),
      'Edit mode did not reopen.',
    )

    const reopenedBenchRow = findEditRowByTitle(harness.host, 'Barbell Bench Press')
    expect(reopenedBenchRow?.textContent).not.toContain('Rep min')

    await click(getButtonByText(harness.host, '4 day'))
    await waitFor(
      () => getButtonByTextIncludes(harness.host, 'Day 2') !== null,
      '4-day cards missing.',
    )
    await click(getButtonByTextIncludes(harness.host, 'Day 2')!)
    await waitFor(
      () => Boolean(findEditRowByTitle(harness.host, 'Leg Press')),
      'Day 2 did not render.',
    )

    const legPressRow = findEditRowByTitle(harness.host, 'Leg Press')
    expect(legPressRow?.textContent).not.toContain('Rep min')

    await harness.cleanup()
  })

  it('creates a new exercise on the first add when the text does not match an existing exercise', async () => {
    const harness = await renderScreen()
    const revealedRows: HTMLElement[] = []
    const originalScrollIntoView = window.HTMLElement.prototype.scrollIntoView
    const scrollIntoView = vi.fn(function (this: HTMLElement) {
      revealedRows.push(this)
    })
    window.HTMLElement.prototype.scrollIntoView = scrollIntoView
    await openEditMode(harness.host)

    try {
      await waitFor(
        () => Boolean(harness.host.querySelector('.edit-mode')),
        'Edit mode did not open.',
      )
      const exercisesBefore = await readExercises()

      const uniqueName = `Codex Exercise ${Date.now()}`
      const addInput = harness.host.querySelector(
        'input[placeholder="Add exercise"]',
      ) as HTMLInputElement
      await setInputValue(addInput, uniqueName)
      await click(getButtonByText(harness.host, 'Add'))

      await waitFor(
        () => Boolean(findEditRowByTitle(harness.host, uniqueName)),
        'Added exercise did not appear on the first add.',
      )
      await waitFor(
        () => scrollIntoView.mock.calls.length > 0,
        'Added exercise row was not revealed.',
      )

      expect(revealedRows).toContain(findEditRowByTitle(harness.host, uniqueName))
      const exercisesAfter = await readExercises()
      expect(exercisesAfter).toHaveLength(exercisesBefore.length + 1)
      expect(exercisesAfter.some((exercise) => exercise.name === uniqueName)).toBe(true)
    } finally {
      window.HTMLElement.prototype.scrollIntoView = originalScrollIntoView
      await harness.cleanup()
    }
  })

  it('keeps unsaved exercise drafts when leaving and returning to edit mode', async () => {
    const harness = await renderScreen()
    await openEditMode(harness.host)
    await waitFor(
      () => Boolean(harness.host.querySelector('.edit-mode')),
      'Edit mode did not open.',
    )

    const uniqueName = `Unsaved Probe ${Date.now()}`
    const addInput = harness.host.querySelector(
      'input[placeholder="Add exercise"]',
    ) as HTMLInputElement
    await setInputValue(addInput, uniqueName)
    await click(getButtonByText(harness.host, 'Add'))
    await waitFor(
      () => Boolean(findEditRowByTitle(harness.host, uniqueName)),
      'Draft did not appear.',
    )

    await click(getButtonByText(harness.host, 'Done'))
    await waitFor(
      () => Boolean(harness.host.querySelector('.train-today')),
      'Today mode did not open.',
    )
    await openEditMode(harness.host)
    await waitFor(
      () => Boolean(harness.host.querySelector('.edit-mode')),
      'Edit mode did not reopen.',
    )

    expect(findEditRowByTitle(harness.host, uniqueName)).not.toBeNull()
    await harness.cleanup()
  })

  it('saves routine additions for the next workout while preserving the active plan', async () => {
    const harness = await renderScreen()
    await logSet(harness.host.querySelector('.exercise-card')!, '100', '8')
    const initialIds = Array.from(
      harness.host.querySelectorAll<HTMLElement>('.exercise-card'),
    ).map((card) => card.dataset.exerciseId)
    await openEditMode(harness.host)
    await waitFor(
      () => Boolean(harness.host.querySelector('.edit-mode')),
      'Edit mode did not open.',
    )

    const uniqueName = `Saved Probe ${Date.now()}`
    const addInput = harness.host.querySelector(
      'input[placeholder="Add exercise"]',
    ) as HTMLInputElement
    await setInputValue(addInput, uniqueName)
    await click(getButtonByText(harness.host, 'Add'))
    await waitFor(
      () => Boolean(findEditRowByTitle(harness.host, uniqueName)),
      'Draft did not appear.',
    )

    await click(getButtonByText(harness.host, 'Save routine'))
    await waitFor(
      () => Boolean(harness.host.querySelector('.train-today')),
      'Save did not return to today.',
    )
    expect(findExerciseCardByTitle(harness.host, uniqueName)).toBeNull()
    expect(
      Array.from(harness.host.querySelectorAll<HTMLElement>('.exercise-card')).map(
        (card) => card.dataset.exerciseId,
      ),
    ).toEqual(initialIds)
    await click(getButtonByText(harness.host, 'Finish workout'))
    await waitFor(
      () => Boolean(findExerciseCardByTitle(harness.host, uniqueName)),
      'Saved routine addition was not used for the next workout.',
    )
    await harness.cleanup()
  })

  it('reuses an existing exercise record on an exact-name add', async () => {
    const harness = await renderScreen()
    await openEditMode(harness.host)
    await waitFor(
      () => Boolean(harness.host.querySelector('.edit-mode')),
      'Edit mode did not open.',
    )

    const exercisesBefore = await readExercises()
    const rowsBefore = harness.host.querySelectorAll('.edit-exercise').length
    const addInput = harness.host.querySelector(
      'input[placeholder="Add exercise"]',
    ) as HTMLInputElement

    await setInputValue(addInput, 'bench press')
    await click(getButtonByText(harness.host, 'Add'))

    await waitFor(
      () => harness.host.querySelectorAll('.edit-exercise').length === rowsBefore + 1,
      'Exact-name add did not reuse the existing exercise.',
    )

    const exercisesAfter = await readExercises()
    expect(exercisesAfter).toHaveLength(exercisesBefore.length)
    expect(findEditRowByTitle(harness.host, 'Bench Press')).not.toBeNull()

    await harness.cleanup()
  })

  it('reuses an existing exercise from an inline suggestion', async () => {
    const harness = await renderScreen()
    await openEditMode(harness.host)
    await waitFor(
      () => Boolean(harness.host.querySelector('.edit-mode')),
      'Edit mode did not open.',
    )

    const exercisesBefore = await readExercises()
    const rowsBefore = harness.host.querySelectorAll('.edit-exercise').length
    const addInput = harness.host.querySelector(
      'input[placeholder="Add exercise"]',
    ) as HTMLInputElement

    await setInputValue(addInput, 'bench')
    await waitFor(
      () => getButtonByTextIncludes(harness.host, 'Bench Press') !== null,
      'Inline suggestion did not appear.',
    )
    await click(getButtonByTextIncludes(harness.host, 'Bench Press')!)

    await waitFor(
      () => harness.host.querySelectorAll('.edit-exercise').length === rowsBefore + 1,
      'Selecting a suggestion did not add the exercise.',
    )

    const exercisesAfter = await readExercises()
    expect(exercisesAfter).toHaveLength(exercisesBefore.length)
    await harness.cleanup()
  })

  it('keeps the routine when delete confirmation is canceled', async () => {
    const harness = await renderScreen()
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await openEditMode(harness.host)

    try {
      await waitFor(
        () => Boolean(harness.host.querySelector('.edit-mode')),
        'Edit mode did not open.',
      )
      const nameInput = harness.host.querySelector(
        '.panel label input',
      ) as HTMLInputElement
      const routineName = nameInput?.value ?? ''
      expect(routineName).not.toBe('')

      await click(getButtonByText(harness.host, 'Delete routine'))

      expect(confirmSpy).toHaveBeenCalledTimes(1)
      expect(harness.host.querySelector('.edit-mode')).not.toBeNull()
      expect(
        (harness.host.querySelector('.panel label input') as HTMLInputElement)?.value,
      ).toBe(routineName)
    } finally {
      confirmSpy.mockRestore()
      await harness.cleanup()
    }
  })

  it('does not blur the active edit input when saving a routine', async () => {
    const harness = await renderScreen()
    await openEditMode(harness.host)
    await waitFor(
      () => Boolean(harness.host.querySelector('.edit-mode')),
      'Edit mode did not open.',
    )

    const nameInput = harness.host.querySelector('.panel label input') as HTMLInputElement
    await act(async () => {
      nameInput.focus()
    })
    expect(document.activeElement).toBe(nameInput)

    let blurCount = 0
    nameInput.addEventListener('blur', () => {
      blurCount += 1
    })

    await act(async () => {
      await click(getButtonByText(harness.host, 'Save routine'))
    })
    await waitFor(
      () => Boolean(harness.host.querySelector('.train-today')),
      'Save did not return to today.',
    )

    expect(blurCount).toBe(0)
    await harness.cleanup()
  })

  it('keeps exercise identity and history attached when its name changes', async () => {
    const harness = await renderScreen()
    const exercisesBefore = await readExercises()
    const original = exercisesBefore.find((exercise) => exercise.name === 'Leg Press')!
    const historySet = {
      id: 'rename-history-set',
      sessionId: 'rename-history',
      exerciseId: original.id,
      index: 0,
      weight: 100,
      reps: 8,
      unit: 'lb' as const,
      isWarmup: false,
      completedAt: '2026-09-10T12:30:00Z',
    }
    await act(async () => {
      await db.sessions.put({
        id: 'rename-history',
        startedAt: '2026-09-10T12:00:00Z',
        endedAt: '2026-09-10T13:00:00Z',
      })
      await db.setEntries.put(historySet)
    })
    await openEditMode(harness.host)
    await waitFor(
      () => Boolean(harness.host.querySelector('.edit-mode')),
      'Edit mode did not open.',
    )
    await click(getButtonByText(harness.host, '4 day'))
    await waitFor(
      () => getButtonByTextIncludes(harness.host, 'Day 2') !== null,
      '4-day cards missing.',
    )
    await click(getButtonByTextIncludes(harness.host, 'Day 2')!)
    await waitFor(
      () => Boolean(findEditRowByTitle(harness.host, 'Leg Press')),
      'Day 2 did not render.',
    )

    const legPressRow = findEditRowByTitle(harness.host, 'Leg Press')
    await click(getButtonByTextWithin(legPressRow!, 'Advanced'))
    await waitFor(
      () => Boolean(legPressRow?.querySelector('label input')),
      'Advanced did not open.',
    )

    const nameInput = legPressRow?.querySelector('label input') as HTMLInputElement
    await setInputValue(nameInput, 'Hamstring Curl')
    await click(getButtonByText(harness.host, 'Save routine'))
    await waitFor(
      () => Boolean(harness.host.querySelector('.train-today')),
      'Save did not return to today.',
    )

    expect((await readStored(() => db.exercises.get(original.id)))?.name).toBe(
      'Hamstring Curl',
    )
    expect(await readStored(() => db.exercises.count())).toBe(exercisesBefore.length)
    expect(await readStored(() => db.setEntries.get(historySet.id))).toEqual(historySet)
    const day4 = (await readStored(() => db.routines.toArray())).find(
      (routine) => routine.splitId === '4-day-split' && routine.name.startsWith('Day 4'),
    )!
    expect(day4.exerciseIds).toContain(original.id)
    await harness.cleanup()
  })

  it('keeps two exercise identities distinct when renamed to the same name', async () => {
    const harness = await renderScreen()
    const exercisesBefore = await readExercises()
    const originalId = exercisesBefore.find(
      (exercise) => exercise.name === 'Leg Press',
    )!.id
    const otherId = exercisesBefore.find(
      (exercise) => exercise.name === 'Lying Hamstring Curl',
    )!.id
    await openEditMode(harness.host)
    await waitFor(
      () => Boolean(harness.host.querySelector('.edit-mode')),
      'Edit mode did not open.',
    )
    await click(getButtonByText(harness.host, '4 day'))
    await waitFor(
      () => getButtonByTextIncludes(harness.host, 'Day 2') !== null,
      '4-day cards missing.',
    )
    await click(getButtonByTextIncludes(harness.host, 'Day 2')!)
    await waitFor(
      () => Boolean(findEditRowByTitle(harness.host, 'Leg Press')),
      'Day 2 did not render.',
    )

    const legPressRow = findEditRowByTitle(harness.host, 'Leg Press')
    await click(getButtonByTextWithin(legPressRow!, 'Advanced'))
    await waitFor(
      () => Boolean(legPressRow?.querySelector('label input')),
      'Advanced did not open.',
    )

    const nameInput = legPressRow?.querySelector('label input') as HTMLInputElement
    await setInputValue(nameInput, 'Lying Hamstring Curl')
    await click(getButtonByText(harness.host, 'Save routine'))
    await waitFor(
      () => Boolean(harness.host.querySelector('.train-today')),
      'Save did not return to today.',
    )

    await waitForAsync(async () => {
      const exercises = await readExercises()
      return (
        exercises.filter((exercise) => exercise.name === 'Lying Hamstring Curl')
          .length === 2
      )
    }, 'Renaming to an existing exercise name did not create an isolated record.')
    expect(await readStored(() => db.exercises.count())).toBe(exercisesBefore.length)
    expect((await readStored(() => db.exercises.get(originalId)))?.name).toBe(
      'Lying Hamstring Curl',
    )
    expect((await readStored(() => db.exercises.get(otherId)))?.name).toBe(
      'Lying Hamstring Curl',
    )
    expect(originalId).not.toBe(otherId)

    await harness.cleanup()
  })

  it('opens and closes the history sheet while locking bottom-nav interaction', async () => {
    const harness = await renderScreen({ withBottomNav: true })
    const historyButton = getButtonByAriaLabelPrefix(harness.host, 'Open history for')
    await click(historyButton, { timeStamp: 0 })

    await waitFor(
      () => Boolean(document.body.querySelector('.sheet')),
      'History sheet did not open.',
    )

    const nav = harness.nav
    expect(nav?.style.visibility).toBe('hidden')
    expect(nav?.style.pointerEvents).toBe('none')
    expect(document.body.style.overflow).toBe('')

    const backdrop = document.body.querySelector('.sheet-backdrop') as HTMLDivElement
    await click(backdrop, { timeStamp: 320 })

    await waitFor(
      () => !document.body.querySelector('.sheet'),
      'History sheet did not close.',
    )

    expect(nav?.style.visibility).toBe('')
    expect(nav?.style.pointerEvents).toBe('')
    await harness.cleanup()
  })

  it('explains the empty history state with next-step copy', async () => {
    const harness = await renderScreen({ withBottomNav: true })
    const historyButton = getButtonByAriaLabelPrefix(harness.host, 'Open history for')
    await click(historyButton)

    await waitFor(
      () => Boolean(document.body.querySelector('.sheet')),
      'History sheet did not open.',
    )
    await waitFor(
      () =>
        (document.body.textContent ?? '').includes('No history yet') &&
        (document.body.textContent ?? '').includes(
          'Finish a workout to see its recorded sets here.',
        ),
      'Empty history copy did not render.',
    )

    await harness.cleanup()
  })

  it('starts a routine from the other split through the routines menu', async () => {
    const harness = await renderScreen()
    await click(getButtonByText(harness.host, 'Routines'), { timeStamp: 0 })
    await click(getButtonByText(getDialog(), '4 day'))
    await click(getButtonByAriaLabelPrefix(getDialog(), 'Day 2: Day 2'))
    await waitFor(
      () => dayTitle(harness.host) === 'Shoulders · Legs · Triceps 1',
      'The 4-day routine did not start.',
    )
    expect(harness.host.querySelector('.session-date')?.textContent).toContain('Day 2 of 4')
    expect(findExerciseCardByTitle(harness.host, 'Leg Press')).not.toBeNull()
    await harness.cleanup()
    const reopened = await renderScreen()
    expect(dayTitle(reopened.host)).toBe('Shoulders · Legs · Triceps 1')
    await reopened.cleanup()
  })

  it('dates a workout by when its sets were done, not when its session was opened', async () => {
    await db.sessions.put({ id: 'waiting', startedAt: '2020-01-02T12:00:00.000Z' })
    const today = shortDate(new Date())
    const harness = await renderScreen()
    expect(harness.host.querySelector('.session-date')?.textContent).toContain(today)
    await logSet(harness.host.querySelector('.exercise-card')!, '100', '8')
    await click(getButtonByText(harness.host, 'Finish workout'))
    await waitFor(
      () => Boolean(harness.host.querySelector('.previous-performance__value')),
      'Finished workout did not become the last performance.',
    )
    expect(harness.host.querySelector('.previous-performance')?.textContent).toContain(today)
    await harness.cleanup()
  })

  it('applies saved routine edits to the workout while nothing is logged', async () => {
    const harness = await renderScreen()
    await openEditMode(harness.host)
    await click(getButtonByAriaLabelPrefix(harness.host, 'Remove Lateral Raise'))
    await setInputValue(getAddExerciseInput(harness.host), 'Back Squat')
    await click(getButtonByText(harness.host, 'Add'))
    await click(getButtonByText(harness.host, 'Save routine'))
    await waitFor(
      () => Boolean(findExerciseCardByTitle(harness.host, 'Back Squat')),
      'The saved exercise is missing from the unstarted workout.',
    )
    expect(findExerciseCardByTitle(harness.host, 'Lateral Raise')).toBeNull()
    expect(harness.host.textContent).not.toContain('Added today')
    await harness.cleanup()
  })

  it('keeps the current workout after deleting another routine', async () => {
    const harness = await renderScreen()
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    try {
      await openEditMode(harness.host)
      await click(getButtonByTextIncludes(harness.host.querySelector('.day-picker')!, 'Pull')!)
      await click(getButtonByText(harness.host, 'Delete routine'))
      await waitFor(
        () => Boolean(harness.host.querySelector('.train-today')),
        'Deleting did not return to the workout.',
      )
      expect(dayTitle(harness.host)).toBe('Push')
      expect(harness.host.textContent).not.toContain('Added today')
    } finally {
      confirmSpy.mockRestore()
      await harness.cleanup()
    }
  })

  it('moves to the next routine and keeps logged work when the current routine is deleted', async () => {
    const harness = await renderScreen()
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    try {
      await logSet(harness.host.querySelector('.exercise-card')!, '100', '8')
      await openEditMode(harness.host)
      await click(getButtonByText(harness.host, 'Delete routine'))
      await waitFor(
        () => dayTitle(harness.host) === 'Pull',
        'The next routine did not become current.',
      )
      expect(findExerciseCardByTitle(harness.host, 'Barbell Row')).not.toBeNull()
      expect(findExerciseCardByTitle(harness.host, 'Barbell Bench Press')).not.toBeNull()
      expect(findExerciseCardByTitle(harness.host, 'Overhead Press')).toBeNull()
      await harness.cleanup()
      const reopened = await renderScreen()
      expect(dayTitle(reopened.host)).toBe('Pull')
      expect(findExerciseCardByTitle(reopened.host, 'Barbell Row')).not.toBeNull()
      await reopened.cleanup()
    } finally {
      confirmSpy.mockRestore()
    }
  })

  it('keeps exercises with logged sets visible when the routine changes', async () => {
    const harness = await renderScreen()
    await logSet(harness.host.querySelector('.exercise-card')!, '100', '8')
    await click(getButtonByText(harness.host, 'Routines'), { timeStamp: 0 })
    await click(getButtonByAriaLabelPrefix(getDialog(), 'Day 2'))
    await waitFor(() => dayTitle(harness.host) === 'Pull', 'The routine did not change.')
    expect(findExerciseCardByTitle(harness.host, 'Barbell Bench Press')?.textContent).toContain(
      '1 of 3 sets today',
    )
    expect(findExerciseCardByTitle(harness.host, 'Overhead Press')).toBeNull()
    await harness.cleanup()
  })

  it('asks before unsaved routine edits are discarded', async () => {
    const harness = await renderScreen()
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
    try {
      await openEditMode(harness.host)
      const picker = harness.host.querySelector('.day-picker')!
      await click(getButtonByTextIncludes(picker, 'Pull')!)
      await click(getButtonByTextIncludes(picker, 'Push')!)
      expect(confirmSpy).not.toHaveBeenCalled()
      await click(getButtonByAriaLabelPrefix(harness.host, 'Remove Lateral Raise'))
      await click(getButtonByTextIncludes(picker, 'Pull')!)
      await click(getButtonByText(harness.host, '4 day'))
      await click(getButtonByText(harness.host, 'Create routine'))
      expect(confirmSpy).toHaveBeenCalledTimes(3)
      expect(harness.host.querySelectorAll('.edit-exercise')).toHaveLength(4)
      expect(picker.querySelectorAll('.day-row')).toHaveLength(3)
      confirmSpy.mockReturnValue(true)
      await click(getButtonByTextIncludes(picker, 'Pull')!)
      expect(findEditRowByTitle(harness.host, 'Barbell Row')).not.toBeNull()
    } finally {
      confirmSpy.mockRestore()
      await harness.cleanup()
    }
  })

  it('numbers every day in the routine list and counts one exercise in the singular', async () => {
    const harness = await renderScreen()
    await openEditMode(harness.host)
    await click(getButtonByTextIncludes(harness.host.querySelector('.day-picker')!, 'Legs')!)
    const badges = () =>
      Array.from(harness.host.querySelectorAll('.day-row__badge')).map((badge) =>
        badge.textContent?.trim(),
      )
    expect(badges()).toEqual(['1', '2', '3'])
    for (const name of ['Back Squat', 'Romanian Deadlift', 'Leg Press', 'Leg Curl'])
      await click(getButtonByAriaLabelPrefix(harness.host, `Remove ${name}`))
    await click(getButtonByText(harness.host, 'Save routine'))
    await waitFor(
      () => Boolean(harness.host.querySelector('.train-today')),
      'Saving did not return to the workout.',
    )
    await click(getButtonByText(harness.host, 'Routines'), { timeStamp: 0 })
    await waitFor(
      () =>
        getDialog().querySelectorAll('.routine-option__meta')[2].textContent ===
        '1 exercise',
      'The saved routine did not count one exercise in the singular.',
    )
    await harness.cleanup()
  })

  it('reopens the saved routine after its unsaved edits were discarded', async () => {
    const harness = await renderScreen()
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const nameInput = () =>
      harness.host.querySelector<HTMLInputElement>('.panel label input')!
    try {
      await openEditMode(harness.host)
      await click(getButtonByTextIncludes(harness.host.querySelector('.day-picker')!, 'Pull')!)
      const savedName = nameInput().value
      await setInputValue(nameInput(), 'Discarded name')
      await click(getButtonByText(harness.host, 'Done'))
      expect(confirmSpy).toHaveBeenCalledTimes(1)
      await click(getButtonByText(harness.host, 'Routines'), { timeStamp: 0 })
      await click(getButtonByTextIncludes(getDialog(), 'Pull')!)
      await waitFor(() => dayTitle(harness.host) === 'Pull', 'Pull was not chosen.')
      await openEditMode(harness.host)
      expect(nameInput().value).toBe(savedName)
    } finally {
      confirmSpy.mockRestore()
      await harness.cleanup()
    }
  })

  it('scrolls to the reason when the last routine cannot be deleted', async () => {
    const harness = await renderScreen()
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const scrollCalls: number[] = []
    try {
      for (const nextRoutine of ['Pull', 'Legs']) {
        await openEditMode(harness.host)
        await click(getButtonByText(harness.host, 'Delete routine'))
        await waitFor(
          () => dayTitle(harness.host) === nextRoutine,
          'The next routine did not become current.',
        )
      }
      await openEditMode(harness.host)
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50))
      })
      harness.host.scrollTo = ((options: ScrollToOptions) =>
        scrollCalls.push(options.top ?? 0)) as typeof harness.host.scrollTo
      await click(getButtonByText(harness.host, 'Delete routine'))
      expect(harness.host.querySelector('.banner--error')?.textContent).toContain(
        'Keep at least one routine in this split.',
      )
      expect(scrollCalls).toEqual([0])
    } finally {
      confirmSpy.mockRestore()
      await harness.cleanup()
    }
  })

  it('treats the opening routine as the workout while its plan is still being stored', async () => {
    const sessionWrites = holdSessionWrites()
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
    try {
      const harness = await renderScreen()
      await openEditMode(harness.host)
      await click(getButtonByAriaLabelPrefix(harness.host, 'Remove Lateral Raise'))
      await click(getButtonByText(harness.host, 'Done'))
      expect(confirmSpy).not.toHaveBeenCalled()
      expect(harness.host.querySelector('.train-today')).not.toBeNull()
      await openEditMode(harness.host)
      const picker = harness.host.querySelector('.day-picker')!
      confirmSpy.mockReturnValue(true)
      await click(getButtonByTextIncludes(picker, 'Pull')!)
      await click(getButtonByTextIncludes(picker, 'Push')!)
      await click(getButtonByAriaLabelPrefix(harness.host, 'Remove Lateral Raise'))
      await click(getButtonByText(harness.host, 'Save routine'))
      await sessionWrites.release()
      await waitFor(
        () =>
          Boolean(harness.host.querySelector('.train-today')) &&
          findExerciseCardByTitle(harness.host, 'Lateral Raise') === null,
        'The saved edits did not reach the unstarted workout.',
      )
      await harness.cleanup()
    } finally {
      await sessionWrites.release()
      confirmSpy.mockRestore()
    }
  })

  it('keeps the opening routine as the workout when another is opened in the editor before it is stored', async () => {
    const sessionWrites = holdSessionWrites()
    try {
      const harness = await renderScreen()
      await openEditMode(harness.host)
      await click(getButtonByTextIncludes(harness.host.querySelector('.day-picker')!, 'Pull')!)
      await click(getButtonByText(harness.host, 'Done'))
      expect(dayTitle(harness.host)).toBe('Push')
      await sessionWrites.release()
      await waitForAsync(
        async () => Boolean((await db.sessions.toArray())[0].exerciseIds),
        'The workout plan was not stored.',
      )
      const push = (await db.routines.toArray()).find((routine) => routine.name === 'Push')!
      const [session] = await db.sessions.toArray()
      expect(session.routineId).toBe(push.id)
      expect(session.exerciseIds).toEqual(push.exerciseIds)
      await harness.cleanup()
    } finally {
      await sessionWrites.release()
    }
  })

  it('drops routine-editing messages when returning to the workout', async () => {
    const harness = await renderScreen()
    await openEditMode(harness.host)
    await setInputValue(getAddExerciseInput(harness.host), 'Back Squat')
    await click(getButtonByText(harness.host, 'Add'))
    await waitFor(
      () => Boolean(harness.host.querySelector('.banner')),
      'Adding the exercise did not report a result.',
    )
    await click(getButtonByText(harness.host, 'Done'))
    expect(harness.host.querySelector('.train-today')).not.toBeNull()
    expect(harness.host.querySelector('.banner')).toBeNull()
    await harness.cleanup()
  })

  it('shows the finish confirmation and drops it once the next workout begins', async () => {
    const harness = await renderScreen()
    const scrollCalls: number[] = []
    harness.host.scrollTo = ((options: ScrollToOptions) =>
      scrollCalls.push(options.top ?? 0)) as typeof harness.host.scrollTo
    await logSet(harness.host.querySelector('.exercise-card')!, '100', '8')
    scrollCalls.length = 0
    await click(getButtonByText(harness.host, 'Finish workout'))
    await waitFor(
      () => harness.host.querySelector('.banner')?.textContent?.includes('Workout finished') === true,
      'Finish confirmation did not appear.',
    )
    expect(scrollCalls).toEqual([0])
    await logSet(harness.host.querySelector('.exercise-card')!, '105', '8')
    expect(harness.host.querySelector('.banner')).toBeNull()
    await harness.cleanup()
  })

  it('returns from routine editing while a set correction is still invalid', async () => {
    const harness = await renderScreen()
    const card = harness.host.querySelector<HTMLElement>('.exercise-card')!
    await logSet(card, '100', '8')
    await click(card.querySelector<HTMLElement>('.logged-set__edit')!)
    await setInputValue(card.querySelector('input[inputmode="decimal"]')!, '')
    await openEditMode(harness.host)
    await click(getButtonByText(harness.host, 'Done'))
    expect(harness.host.querySelector('.train-today')).not.toBeNull()
    await waitFor(
      () => harness.host.textContent?.includes('Correction not saved') === true,
      'The pending correction was not shown again.',
    )
    expect(getButtonByText(harness.host, 'Finish workout').disabled).toBe(true)
    await harness.cleanup()
  })

  it('keeps a quarter-step weight increment through an untouched routine save', async () => {
    const harness = await renderScreen()
    const press = (await readExercises()).find((item) => item.name === 'Barbell Bench Press')!
    await harness.cleanup()
    await db.exercises.update(press.id, {
      progressionSettings: { ...press.progressionSettings, weightIncrement: 1.25 },
    })
    const reopened = await renderScreen()
    await openEditMode(reopened.host)
    await click(getButtonByText(reopened.host, 'Save routine'))
    await waitFor(
      () => Boolean(reopened.host.querySelector('.train-today')),
      'Saving did not return to the workout.',
    )
    const saved = (await readExercises()).find((item) => item.id === press.id)!
    expect(saved.progressionSettings.weightIncrement).toBe(1.25)
    await reopened.cleanup()
  })

  it('places the routine list before the actions that save or delete it', async () => {
    const harness = await renderScreen()
    await openEditMode(harness.host)
    const list = harness.host.querySelector('.edit-exercise-list')!
    const follows = (first: Element, second: Element) =>
      Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING)
    const add = getAddExerciseInput(harness.host)
    const save = getButtonByText(harness.host, 'Save routine')
    const remove = getButtonByText(harness.host, 'Delete routine')
    expect(follows(list, add)).toBe(true)
    expect(follows(add, save)).toBe(true)
    expect(follows(save, remove)).toBe(true)
    expect(harness.host.querySelector('.edit-exercise__handle')).toBeNull()
    await harness.cleanup()
  })
})

async function renderScreen(options?: {
  withBottomNav?: boolean
}): Promise<RenderHarness> {
  const shell = document.createElement('div')
  shell.className = 'app-shell'

  const host = document.createElement('div')
  host.className = 'screen-area'
  host.scrollTo = (() => undefined) as typeof host.scrollTo
  shell.append(host)

  let nav: HTMLElement | null = null
  if (options?.withBottomNav) {
    nav = document.createElement('nav')
    nav.className = 'bottom-nav'
    shell.append(nav)
  }

  document.body.append(shell)

  const root = createRoot(host)
  mountedScreens.set(root, shell)
  await act(async () => {
    root.render(<RoutinesScreen />)
  })

  await waitFor(
    () =>
      Boolean(host.querySelector('.exercise-card') || host.querySelector('.empty-state')),
    'Training screen did not finish initial render.',
  )

  return {
    host,
    nav,
    cleanup: async () => {
      await cleanupRender(root, shell)
    },
  }
}

async function cleanupRender(root: Root, shell: HTMLElement): Promise<void> {
  if (!mountedScreens.has(root)) return
  await act(async () => {
    root.unmount()
  })
  mountedScreens.delete(root)
  shell.remove()
}

async function logSet(card: HTMLElement, weight: string, reps: string): Promise<void> {
  if (!card.querySelector('.quick-entry'))
    await click(card.querySelector('.exercise-card__title-btn')!)
  const nextSet = card.querySelector<HTMLButtonElement>('.next-set')
  if (nextSet) await click(nextSet)
  const count = card.querySelectorAll('.logged-set').length
  const weightInput = card.querySelector('input[inputmode="decimal"]') as HTMLInputElement
  const repsInput = card.querySelector('input[inputmode="numeric"]') as HTMLInputElement
  const saveButton = card.querySelector('.quick-entry__save') as HTMLButtonElement
  await waitFor(
    () => saveButton.getAttribute('aria-disabled') !== 'true',
    'Log set stayed guarded after the previous set.',
  )
  await setInputValue(weightInput, weight)
  await setInputValue(repsInput, reps)
  await click(saveButton)
  await waitFor(
    () => card.querySelectorAll('.logged-set').length === count + 1,
    'Completed set did not render.',
  )
}

function holdSessionWrites(): { release: () => Promise<void> } {
  let open: () => void = () => undefined
  const gate = new Promise<void>((resolve) => {
    open = resolve
  })
  let held: PromiseLike<unknown> = Promise.resolve()
  const hold = () => {
    held = Dexie.ignoreTransaction(() =>
      db.transaction('rw', db.sessions, () => Dexie.waitFor(gate)),
    )
  }
  db.sessions.hook('creating', hold)
  return {
    release: async () => {
      open()
      await act(async () => {
        await held
      })
      db.sessions.hook('creating').unsubscribe(hold)
    },
  }
}

async function openEditMode(host: HTMLElement): Promise<void> {
  await click(getButtonByText(host, 'Routines'), { timeStamp: 0 })
  await click(getButtonByText(document.body, 'Edit routines'))
  await waitFor(() => Boolean(host.querySelector('.edit-mode')), 'Edit mode did not open.')
}

function getDialog(): HTMLElement {
  return document.body.querySelector<HTMLElement>('[role="dialog"]')!
}

function dayTitle(host: HTMLElement): string | null | undefined {
  return host.querySelector('.training-ledger__title')?.textContent
}

function shortDate(date: Date): string {
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(date)
}

function getAddExerciseInput(host: HTMLElement): HTMLInputElement {
  return host.querySelector<HTMLInputElement>('input[aria-label="Add exercise"]')!
}

async function click(
  element: HTMLElement,
  options?: { timeStamp?: number },
): Promise<void> {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true })
  if (options?.timeStamp != null) {
    Object.defineProperty(event, 'timeStamp', {
      configurable: true,
      value: options.timeStamp,
    })
  }
  await act(async () => {
    element.dispatchEvent(event)
    await Promise.resolve()
    await new Promise((resolve) => {
      setTimeout(resolve, 0)
    })
  })
}

async function setInputValue(input: HTMLInputElement, value: string): Promise<void> {
  const descriptor = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    'value',
  )
  descriptor?.set?.call(input, value)
  await act(async () => {
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await Promise.resolve()
  })
}

function getDocumentScrollElement(): HTMLElement {
  return (document.scrollingElement ?? document.documentElement) as HTMLElement
}

function getButtonByText(container: ParentNode, label: string): HTMLButtonElement {
  const target = Array.from(container.querySelectorAll('button')).find(
    (button) => button.textContent?.trim().toLowerCase() === label.toLowerCase(),
  )
  if (!target) {
    throw new Error(`Could not find button with text: ${label}`)
  }
  return target as HTMLButtonElement
}

function getButtonByTextOrNull(
  container: ParentNode,
  label: string,
): HTMLButtonElement | null {
  return (
    (Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.trim().toLowerCase() === label.toLowerCase(),
    ) as HTMLButtonElement | undefined) ?? null
  )
}

function getButtonByTextWithin(container: ParentNode, label: string): HTMLButtonElement {
  return getButtonByText(container, label)
}

function getButtonByTextIncludes(
  container: ParentNode,
  labelPart: string,
): HTMLButtonElement | null {
  return (
    (Array.from(container.querySelectorAll('button')).find((button) =>
      (button.textContent ?? '').toLowerCase().includes(labelPart.toLowerCase()),
    ) as HTMLButtonElement | undefined) ?? null
  )
}

function getButtonByAriaLabelPrefix(
  container: ParentNode,
  prefix: string,
): HTMLButtonElement {
  const target = Array.from(container.querySelectorAll('button')).find((button) =>
    (button.getAttribute('aria-label') ?? '').startsWith(prefix),
  )
  if (!target) {
    throw new Error(`Could not find button with aria-label prefix: ${prefix}`)
  }
  return target as HTMLButtonElement
}

function findEditRowByTitle(container: ParentNode, title: string): HTMLElement | null {
  return (
    (Array.from(container.querySelectorAll('.edit-exercise')).find(
      (row) => row.querySelector('.edit-exercise__name')?.textContent?.trim() === title,
    ) as HTMLElement | undefined) ?? null
  )
}

function findExerciseCardByTitle(
  container: ParentNode,
  title: string,
): HTMLElement | null {
  return (
    (Array.from(container.querySelectorAll('.exercise-card')).find(
      (card) => card.querySelector('.exercise-card__name')?.textContent?.trim() === title,
    ) as HTMLElement | undefined) ?? null
  )
}

async function waitFor(
  condition: () => boolean,
  failureMessage: string,
  timeoutMs = 1500,
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (condition()) {
      return
    }
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 0)
      })
    })
  }
  throw new Error(failureMessage)
}

async function waitForAsync(
  condition: () => Promise<boolean>,
  failureMessage: string,
  timeoutMs = 1500,
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    let complete = false
    await act(async () => {
      complete = await condition()
      if (!complete)
        await new Promise((resolve) => {
          setTimeout(resolve, 0)
        })
    })
    if (complete) return
  }
  throw new Error(failureMessage)
}

async function flushFrame(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => resolve())
    })
    await new Promise((resolve) => {
      setTimeout(resolve, 0)
    })
  })
}

async function readExercises() {
  let exercises: Awaited<ReturnType<typeof listExercises>> = []
  await act(async () => {
    exercises = await listExercises()
  })
  return exercises
}

async function readStored<T>(read: () => Promise<T>): Promise<T> {
  let value!: T
  await act(async () => {
    value = await read()
  })
  return value
}

async function clearDatabase(): Promise<void> {
  await db.transaction(
    'rw',
    db.exercises,
    db.routines,
    db.sessions,
    db.setEntries,
    async () => {
      await db.setEntries.clear()
      await db.sessions.clear()
      await db.routines.clear()
      await db.exercises.clear()
    },
  )
}
