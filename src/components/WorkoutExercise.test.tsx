// ABOUTME: Tests workout draft recovery and durable correction saving against IndexedDB.
// ABOUTME: Covers pending navigation, concurrent input, and distinct unfinished set values.
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '../lib/db'
import type { Exercise, SetEntry } from '../types'
import { WorkoutExercise } from './WorkoutExercise'

const exercise: Exercise = {
  id: 'exercise',
  name: 'Press',
  unitDefault: 'lb',
  progressionSettings: {
    unit: 'lb',
    repMin: 8,
    repMax: 12,
    workSetsTarget: 3,
    weightIncrement: 5,
  },
}
const completedSet: SetEntry = {
  id: 'completed-set',
  sessionId: 'session',
  exerciseId: exercise.id,
  index: 0,
  weight: 100,
  reps: 8,
  unit: 'lb',
  isWarmup: false,
  completedAt: '2026-09-22T18:00:00.000Z',
}
const storageKey = 'workout-tracker.entry.session.exercise'

describe('WorkoutExercise saving', () => {
  let host: HTMLDivElement
  let root: Root | undefined
  let busy: boolean[]

  beforeEach(async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
      true
    localStorage.clear()
    busy = []
    host = document.createElement('div')
    document.body.append(host)
    await db.setEntries.clear()
    await db.sessions.clear()
    await db.exercises.clear()
    await db.exercises.put(exercise)
    await db.sessions.put({ id: 'session', startedAt: '2026-09-22T18:00:00.000Z' })
    await db.setEntries.put(completedSet)
  })

  afterEach(async () => {
    await act(async () => root?.unmount())
    root = undefined
    host.remove()
    localStorage.clear()
    await db.setEntries.clear()
    await db.sessions.clear()
    await db.exercises.clear()
  })

  async function render(
    sets: SetEntry[] = [completedSet],
    previous = false,
    expanded = true,
    shown: Exercise = exercise,
  ): Promise<void> {
    function Harness() {
      const [entries, setEntries] = useState(sets)
      return (
        <WorkoutExercise
          exercise={shown}
          sessionId="session"
          isExpanded={expanded}
          onToggle={() => undefined}
          sets={entries}
          onChanged={setEntries}
          lastSession={
            previous
              ? {
                  session: {
                    id: 'previous',
                    startedAt: '2026-09-21T18:00:00.000Z',
                    endedAt: '2026-09-21T19:00:00.000Z',
                  },
                  sets: [completedSet],
                }
              : null
          }
          onBusy={(value) => busy.push(value)}
          onOpenHistory={() => undefined}
          onRemoveExercise={() => undefined}
        />
      )
    }
    root = createRoot(host)
    await act(async () => root!.render(<Harness />))
  }

  const reps = () => host.querySelector<HTMLInputElement>('[inputmode="numeric"]')!
  const weight = () => host.querySelector<HTMLInputElement>('[inputmode="decimal"]')!
  const button = (name: string) =>
    Array.from(host.querySelectorAll('button')).find((item) => item.textContent === name)!
  const optionsButton = () =>
    host.querySelector<HTMLButtonElement>('[aria-label="Exercise options for Press"]')!
  const selectCompleted = async () =>
    click(host.querySelector('[aria-label="Edit set 1 for Press"]')!)

  it('confirms the logged set on its row and labels the next set as an unlogged draft', async () => {
    await db.setEntries.clear()
    await render([])
    const draftState = () => host.querySelector('.save-state')?.textContent ?? ''
    const rowText = () =>
      Array.from(host.querySelectorAll('.logged-set')).map((row) => row.textContent ?? '')
    expect(host.querySelector('.entry-caption')?.textContent).toBe('Set 1')
    await change(weight(), '102.5')
    await change(reps(), '8')
    expect(draftState()).toBe('Draft saved')

    await click(button('Log set'))
    await waitUntil(async () => host.querySelector('.entry-caption')?.textContent === 'Set 2')
    expect(weight().value).toBe('102.5')
    expect(reps().value).toBe('8')
    expect(draftState()).toBe('Prefilled from set 1')
    expect(draftState().toLowerCase()).not.toContain('logged')
    expect(rowText()).toHaveLength(1)
    expect(rowText()[0]).toContain('102.5 lb × 8')
    expect(rowText()[0]).toContain('Saved')
    expect(host.querySelector('.logged-set-announcement')?.textContent).toBe('Set 1 saved')

    await waitUntil(async () => button('Log set').getAttribute('aria-disabled') !== 'true')
    await change(reps(), '7')
    expect(draftState()).toBe('Draft saved')
    await click(button('Log set'))
    await waitUntil(async () => host.querySelector('.entry-caption')?.textContent === 'Set 3')
    expect(rowText()[0]).toContain('Logged')
    expect(rowText()[0]).not.toContain('Saved')
    expect(rowText()[1]).toContain('102.5 lb × 7')
    expect(rowText()[1]).toContain('Saved')
    expect(draftState()).toBe('Prefilled from set 2')
    expect(await db.setEntries.count()).toBe(2)

    await act(async () => root!.unmount())
    root = undefined
    const stored = await db.setEntries.toArray()
    await render(stored.sort((a, b) => a.index - b.index))
    expect(host.querySelector('.entry-caption')?.textContent).toBe('Set 3')
    expect(weight().value).toBe('102.5')
    expect(reps().value).toBe('7')
    expect(rowText().every((row) => row.includes('Logged') && !row.includes('Saved'))).toBe(
      true,
    )
    expect(draftState()).toBe('Draft saved')

    await selectCompleted()
    expect(host.querySelector('.entry-caption')?.textContent).toBe('Editing set 1')
    await change(reps(), '9')
    await waitUntil(async () => draftState() === 'Correction saved')
    expect(await db.setEntries.count()).toBe(2)
  })

  it('ignores a repeated tap that lands just after a set is logged', async () => {
    await db.setEntries.clear()
    await render([])
    await change(weight(), '100')
    await change(reps(), '8')
    await click(button('Log set'))
    await waitUntil(async () => host.querySelector('.entry-caption')?.textContent === 'Set 2')
    expect(button('Log set').getAttribute('aria-disabled')).toBe('true')
    await click(button('Log set'))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(await db.setEntries.count()).toBe(1)
    await waitUntil(async () => button('Log set').getAttribute('aria-disabled') !== 'true')
    await click(button('Log set'))
    await waitUntil(async () => (await db.setEntries.count()) === 2)
  })

  it('keeps focus on Log set while the set is being saved', async () => {
    await db.setEntries.clear()
    await render([])
    await change(weight(), '100')
    await change(reps(), '8')
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const held = db.transaction('rw', db.setEntries, () => Dexie.waitFor(gate))
    try {
      await act(async () => button('Log set').focus())
      await click(button('Log set'))
      expect(button('Log set').disabled).toBe(false)
      expect(button('Log set').getAttribute('aria-disabled')).toBe('true')
      expect(document.activeElement).toBe(button('Log set'))
    } finally {
      release!()
      await held
    }
    await waitUntil(async () => (await db.setEntries.count()) === 1)
    expect(document.activeElement).toBe(button('Log set'))
  })

  it('names a first session instead of inventing previous performance', async () => {
    await render([])
    expect(host.querySelector('.previous-performance')?.textContent).toBe('First session')
    await act(async () => root!.unmount())
    root = undefined
    await render([], true)
    const previous = host.querySelector('.previous-performance')?.textContent ?? ''
    expect(previous).toContain('Sep 22')
    expect(previous).toContain('100 lb')
  })

  it('summarizes collapsed rows with today progress or last session, never placeholders', async () => {
    await render([], false, false)
    expect(host.querySelector('.exercise-card__summary')).toBeNull()
    expect(host.textContent).not.toContain('First session')
    expect(host.querySelectorAll('button')).toHaveLength(1)
    expect(host.querySelector('.quick-entry')).toBeNull()
    await act(async () => root!.unmount())
    root = undefined
    await render([], true, false)
    expect(host.querySelector('.exercise-card__last')?.textContent).toBe(
      'Last · 100 lb · 8 reps',
    )
    expect(host.querySelector('.exercise-card__today')).toBeNull()
    await act(async () => root!.unmount())
    root = undefined
    await render([completedSet], true, false)
    expect(host.querySelector('.exercise-card__today')?.textContent).toBe(
      '1 of 3 sets today',
    )
    expect(host.querySelector('.exercise-card__last')).toBeNull()
  })

  it('keeps guidance and management in the exercise header menu', async () => {
    await render([], true)
    expect(host.querySelector('.exercise-card__position')).toBeNull()
    expect(host.querySelector('.suggestion')).toBeNull()
    expect(host.querySelector('textarea')).toBeNull()
    expect(host.querySelector('[aria-label="Open history for Press"]')).not.toBeNull()
    expect(host.querySelector('.quick-entry [aria-controls^="options-"]')).toBeNull()
    const options = optionsButton()
    expect(host.querySelector('.exercise-card__head')?.contains(options)).toBe(true)
    expect(options.getAttribute('aria-expanded')).toBe('false')
    await click(options)
    expect(options.getAttribute('aria-expanded')).toBe('true')
    const panel = host.querySelector('.exercise-options')!
    expect(
      panel.compareDocumentPosition(host.querySelector('.quick-entry')!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(host.querySelector('.suggestion')?.textContent).toBeTruthy()
    expect(host.querySelector('textarea')).not.toBeNull()
    expect(button('Remove from this workout')).toBeDefined()
    await click(options)
    expect(host.querySelector('textarea')).toBeNull()
    expect(host.querySelector('.suggestion')).toBeNull()
  })

  it('adjusts draft reps by one without completing a set and stops at zero', async () => {
    await db.setEntries.clear()
    await render([])
    const increase = host.querySelector<HTMLButtonElement>(
      '[aria-label="Increase reps for Press"]',
    )
    const decrease = host.querySelector<HTMLButtonElement>(
      '[aria-label="Decrease reps for Press"]',
    )
    expect(increase).not.toBeNull()
    expect(decrease).not.toBeNull()
    expect(decrease!.disabled).toBe(true)
    await click(increase!)
    expect(reps().value).toBe('1')
    await act(async () => {
      increase!.click()
      increase!.click()
    })
    expect(reps().value).toBe('3')
    await click(decrease!)
    expect(reps().value).toBe('2')
    await change(reps(), '0')
    expect(decrease!.disabled).toBe(true)
    await change(reps(), '1.5')
    expect(increase!.disabled).toBe(true)
    expect(decrease!.disabled).toBe(true)
    expect(reps().value).toBe('1.5')
    expect(await db.setEntries.count()).toBe(0)
  })

  it('autosaves rep stepper corrections on the same completed set', async () => {
    await render()
    await selectCompleted()
    const increase = host.querySelector<HTMLButtonElement>(
      '[aria-label="Increase reps for Press"]',
    )
    const decrease = host.querySelector<HTMLButtonElement>(
      '[aria-label="Decrease reps for Press"]',
    )
    expect(increase).not.toBeNull()
    expect(decrease).not.toBeNull()
    await click(increase!)
    expect(reps().value).toBe('9')
    expect(busy.at(-1)).toBe(true)
    await waitUntil(async () => (await db.setEntries.get(completedSet.id))?.reps === 9)
    await click(decrease!)
    expect(reps().value).toBe('8')
    await waitUntil(async () => busy.at(-1) === false)
    expect(await db.setEntries.toArray()).toEqual([completedSet])
  })

  it('marks a correction pending before the autosave debounce can allow finishing', async () => {
    await render()
    await selectCompleted()
    await change(reps(), '9')
    expect(busy.at(-1)).toBe(true)
    expect(host.textContent).not.toContain('Saved on this device')
    await waitUntil(async () => (await db.setEntries.get(completedSet.id))?.reps === 9)
    await waitUntil(async () => busy.at(-1) === false)
  })

  it('flushes a valid correction when navigation unmounts the exercise immediately', async () => {
    await render()
    await selectCompleted()
    await change(reps(), '9')
    await act(async () => root!.unmount())
    root = undefined
    await waitUntil(async () => (await db.setEntries.get(completedSet.id))?.reps === 9)
  })

  it('resumes a correction stored before a reload instead of presenting stale saved work', async () => {
    localStorage.setItem(
      storageKey,
      JSON.stringify({ id: completedSet.id, weight: '100', reps: '9', unit: 'lb' }),
    )
    await render()
    await waitUntil(async () => (await db.setEntries.get(completedSet.id))?.reps === 9)
    expect(await db.setEntries.count()).toBe(1)
  })

  it('keeps unfinished set values when selecting a completed set to inspect or correct', async () => {
    await render()
    await change(weight(), '50')
    await change(reps(), '6')
    await selectCompleted()
    expect(host.querySelector('.entry-caption')?.textContent).toBe('Editing set 1')
    await click(button('Done editing'))
    expect(weight().value).toBe('50')
    expect(reps().value).toBe('6')
    expect(await db.setEntries.count()).toBe(1)
  })

  it('saves edits entered while the first completion write is still pending', async () => {
    await db.setEntries.clear()
    await render([])
    await change(weight(), '100')
    await change(reps(), '8')
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const held = db.transaction('rw', db.setEntries, () => Dexie.waitFor(gate))
    try {
      await click(button('Log set'))
      await change(reps(), '9')
    } finally {
      release!()
      await held
    }
    await waitUntil(async () => (await db.setEntries.toArray())[0]?.reps === 9)
    expect(await db.setEntries.count()).toBe(1)
    expect(reps().value).toBe('9')
  })

  it('restores an unfinished draft after reloading while inspecting a completed set', async () => {
    await render()
    await change(weight(), '50')
    await change(reps(), '6')
    await selectCompleted()
    await act(async () => root!.unmount())
    root = undefined
    await render()
    expect(weight().value).toBe('50')
    expect(reps().value).toBe('6')
    await click(button('Log set'))
    await waitUntil(async () => (await db.setEntries.count()) === 2)
    await waitUntil(async () => host.querySelector('.entry-caption')?.textContent === 'Set 3')
    expect(weight().value).toBe('50')
    expect(reps().value).toBe('6')
  })

  it('keeps invalid correction input blocked until the user cancels or supplies a valid value', async () => {
    await render()
    await selectCompleted()
    await change(reps(), '')
    await act(async () =>
      reps().dispatchEvent(new FocusEvent('focusout', { bubbles: true })),
    )
    expect(busy.at(-1)).toBe(true)
    expect(host.querySelector('[role="alert"]')).not.toBeNull()
    await click(button('Cancel correction'))
    expect(reps().value).toBe('8')
    expect(busy.at(-1)).toBe(false)
  })

  it('cancels a focused valid correction before blur can save it', async () => {
    await render()
    await selectCompleted()
    await act(async () => reps().focus())
    await change(reps(), '9')
    await act(async () => {
      button('Cancel correction').focus()
      button('Cancel correction').click()
    })
    expect(reps().value).toBe('8')
    expect((await db.setEntries.get(completedSet.id))?.reps).toBe(8)
    expect(busy.at(-1)).toBe(false)
  })

  it('keeps cancellation pending when its stored correction cannot be cleared', async () => {
    await render()
    await selectCompleted()
    await change(reps(), '9')
    const removeItem = Storage.prototype.removeItem
    const failure = vi
      .spyOn(Storage.prototype, 'removeItem')
      .mockImplementation(function (this: Storage, key: string) {
        if (key === storageKey)
          throw new DOMException('Storage access denied', 'SecurityError')
        removeItem.call(this, key)
      })
    try {
      await click(button('Cancel correction'))
      expect(reps().value).toBe('9')
      expect(busy.at(-1)).toBe(true)
      expect(host.querySelector('[role="alert"]')?.textContent).toContain(
        'could not be cleared',
      )
      expect(host.textContent).not.toContain('Saved on this device')
      expect(JSON.parse(localStorage.getItem(storageKey)!).reps).toBe('9')
      expect((await db.setEntries.get(completedSet.id))?.reps).toBe(8)
    } finally {
      failure.mockRestore()
    }
    await click(button('Cancel correction'))
    expect(reps().value).toBe('8')
    expect(busy.at(-1)).toBe(false)
    expect(localStorage.getItem(storageKey)).toBeNull()
  })

  it('recovers an unfinished stored set and completes it without losing its identity', async () => {
    const unfinished = { ...completedSet, completedAt: undefined, reps: 6 }
    await db.setEntries.put(unfinished)
    await render([unfinished])
    expect(weight().value).toBe('100')
    expect(reps().value).toBe('6')
    await click(button('Log set'))
    await waitUntil(async () =>
      Boolean((await db.setEntries.get(completedSet.id))?.completedAt),
    )
    expect(await db.setEntries.count()).toBe(1)
  })

  it('copies previous values as a draft and guards repeated completion taps', async () => {
    await db.setEntries.clear()
    await render([], true)
    await click(button('Use last'))
    expect(weight().value).toBe('100')
    expect(reps().value).toBe('8')
    expect(await db.setEntries.count()).toBe(0)
    await act(async () => {
      button('Log set').click()
      button('Log set').click()
    })
    await waitUntil(async () => (await db.setEntries.count()) === 1)
    expect(await db.setEntries.count()).toBe(1)
  })

  it('preserves exercise notes using the existing local storage key', async () => {
    localStorage.setItem('workout-tracker.notes.session.exercise', 'Keep the same grip')
    await render()
    await click(optionsButton())
    const notes = host.querySelector<HTMLTextAreaElement>('textarea')!
    expect(notes?.value).toBe('Keep the same grip')
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
        notes,
        'Use a pause',
      )
      notes.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(localStorage.getItem('workout-tracker.notes.session.exercise')).toBe(
      'Use a pause',
    )
  })

  it('retains failed correction values and retries the same set without duplicating it', async () => {
    await render()
    await selectCompleted()
    await db.setEntries.delete(completedSet.id)
    await change(reps(), '9')
    await act(async () =>
      reps().dispatchEvent(new FocusEvent('focusout', { bubbles: true })),
    )
    await waitUntil(async () => host.querySelector('[role="alert"]') !== null)
    expect(reps().value).toBe('9')
    expect(host.textContent).not.toContain('Saved on this device')
    expect(busy.at(-1)).toBe(true)
    await db.setEntries.put(completedSet)
    await click(button('Retry correction'))
    await waitUntil(async () => (await db.setEntries.get(completedSet.id))?.reps === 9)
    expect(await db.setEntries.count()).toBe(1)
  })

  it('keeps finishing blocked until all edits made during a correction write are stored', async () => {
    await render()
    await selectCompleted()
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const held = db.transaction('rw', db.setEntries, () => Dexie.waitFor(gate))
    try {
      await change(reps(), '9')
      await act(async () =>
        reps().dispatchEvent(new FocusEvent('focusout', { bubbles: true })),
      )
      await change(reps(), '10')
      expect(busy.at(-1)).toBe(true)
    } finally {
      release!()
      await held
    }
    await waitUntil(async () => busy.at(-1) === false)
    expect((await db.setEntries.get(completedSet.id))?.reps).toBe(10)
    expect(busy.filter((value) => !value)).toHaveLength(1)
  })

  it('prefills the next set from a corrected weight instead of the mistyped one', async () => {
    await db.setEntries.clear()
    await render([])
    await change(weight(), '1850')
    await change(reps(), '8')
    await click(button('Log set'))
    await waitUntil(async () => host.querySelector('.entry-caption')?.textContent === 'Set 2')
    await selectCompleted()
    await change(weight(), '185')
    await waitUntil(async () => (await db.setEntries.toArray())[0].weight === 185)
    await waitUntil(async () => busy.at(-1) === false)
    await click(button('Done editing'))
    await waitUntil(async () => host.querySelector('.entry-caption')?.textContent === 'Set 2')
    expect(weight().value).toBe('185')
  })

  it('prefills the next set after reloading while a logged set is open for editing', async () => {
    await db.setEntries.clear()
    await render([])
    await change(weight(), '200')
    await change(reps(), '6')
    await click(button('Log set'))
    await waitUntil(async () => host.querySelector('.entry-caption')?.textContent === 'Set 2')
    await selectCompleted()
    const recorded = await db.setEntries.toArray()
    await act(async () => root!.unmount())
    root = undefined
    await render(recorded)
    expect(host.querySelector('.entry-caption')?.textContent).toBe('Set 2')
    expect(weight().value).toBe('200')
    expect(reps().value).toBe('6')
  })

  it('clears the next-set draft when the only logged set is deleted', async () => {
    await db.setEntries.clear()
    await render([])
    await change(weight(), '1850')
    await change(reps(), '8')
    await click(button('Log set'))
    await waitUntil(async () => host.querySelector('.entry-caption')?.textContent === 'Set 2')
    await selectCompleted()
    await click(button('Delete set'))
    await waitUntil(async () => host.querySelector('.entry-caption')?.textContent === 'Set 1')
    expect(await db.setEntries.count()).toBe(0)
    expect(weight().value).toBe('')
    expect(reps().value).toBe('')
  })

  it('restores unfinished drafts in the unit the exercise now uses', async () => {
    const kgExercise: Exercise = {
      ...exercise,
      unitDefault: 'kg',
      progressionSettings: { ...exercise.progressionSettings, unit: 'kg' },
    }
    localStorage.setItem(
      storageKey,
      JSON.stringify({ id: 'draft', weight: '100', reps: '8', unit: 'lb' }),
    )
    await render([], false, true, kgExercise)
    expect(host.textContent).toContain('Weight (kg)')
    expect(weight().value).toBe('45.36')
    await act(async () => root!.unmount())
    localStorage.setItem(
      storageKey,
      JSON.stringify({ id: 'draft', weight: '', reps: '8', unit: 'lb' }),
    )
    await render([], false, true, kgExercise)
    expect(host.textContent).toContain('Weight (kg)')
    expect(weight().value).toBe('')
    await act(async () => root!.unmount())
    localStorage.setItem(
      storageKey,
      JSON.stringify({ id: completedSet.id, weight: '105', reps: '8', unit: 'lb' }),
    )
    await render([completedSet], false, true, kgExercise)
    expect(host.textContent).toContain('Weight (lb)')
    await waitUntil(async () => (await db.setEntries.get(completedSet.id))?.weight === 105)
    expect((await db.setEntries.get(completedSet.id))?.unit).toBe('lb')
  })

  it('saves a pending correction and leaves editing with one Done editing tap', async () => {
    await render()
    await selectCompleted()
    await change(reps(), '9')
    expect(button('Done editing').disabled).toBe(false)
    await act(async () => {
      reps().dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
      button('Done editing').click()
    })
    await waitUntil(async () => host.querySelector('.entry-caption')?.textContent === 'Set 2')
    expect((await db.setEntries.get(completedSet.id))?.reps).toBe(9)
    expect(reps().value).toBe('9')
    expect(busy.at(-1)).toBe(false)
  })

  it('keeps saving corrections after one is typed back to its recorded value', async () => {
    await render()
    await selectCompleted()
    await change(reps(), '9')
    await change(reps(), '8')
    await act(async () =>
      reps().dispatchEvent(new FocusEvent('focusout', { bubbles: true })),
    )
    expect(busy.at(-1)).toBe(false)
    await change(reps(), '10')
    await click(button('Done editing'))
    await waitUntil(async () => host.querySelector('.entry-caption')?.textContent === 'Set 2')
    expect((await db.setEntries.get(completedSet.id))?.reps).toBe(10)
  })

  it('stays on the set when Done editing cannot save its correction', async () => {
    await render()
    await selectCompleted()
    await db.setEntries.delete(completedSet.id)
    await change(reps(), '9')
    await click(button('Done editing'))
    await waitUntil(async () => host.querySelector('[role="alert"]') !== null)
    expect(host.querySelector('.entry-caption')?.textContent).toBe('Editing set 1')
    expect(reps().value).toBe('9')
    expect(busy.at(-1)).toBe(true)
    await change(reps(), '')
    expect(button('Done editing').disabled).toBe(true)
  })

  it('keeps the correction and Use last controls laid out so the page does not jump', async () => {
    await render()
    await selectCompleted()
    expect(button('Cancel correction').disabled).toBe(true)
    await change(reps(), '9')
    expect(button('Cancel correction').disabled).toBe(false)
    await click(button('Cancel correction'))
    await act(async () => root!.unmount())
    await db.setEntries.clear()
    await render([], true)
    expect(button('Use last').style.visibility).toBe('')
    await change(weight(), '1')
    expect(button('Use last').style.visibility).toBe('hidden')
  })

  it('names an unsaved correction on the collapsed row that blocks finishing', async () => {
    localStorage.setItem(
      storageKey,
      JSON.stringify({ id: completedSet.id, weight: '', reps: '8', unit: 'lb' }),
    )
    await render([completedSet], false, false)
    expect(busy.at(-1)).toBe(true)
    expect(host.querySelector('.exercise-card__summary')?.textContent).toBe(
      'Correction not saved',
    )
  })

  it('scrolls the logged sets to the latest one', async () => {
    const width = vi
      .spyOn(HTMLOListElement.prototype, 'scrollWidth', 'get')
      .mockReturnValue(640)
    await render()
    expect(host.querySelector('.logged-sets')!.scrollLeft).toBe(640)
    width.mockReturnValue(780)
    await click(button('Log set'))
    await waitUntil(async () => host.querySelectorAll('.logged-set').length === 2)
    expect(host.querySelector('.logged-sets')!.scrollLeft).toBe(780)
    width.mockRestore()
  })

  describe('on a touch screen', () => {
    beforeEach(() => {
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query === '(pointer: coarse)',
      }))
    })
    afterEach(() => vi.unstubAllGlobals())

    const field = (name: string) =>
      host.querySelector<HTMLInputElement>(`[aria-label="Press ${name}"]`)!
    const pad = () => host.querySelector('.number-pad')
    const focus = async (input: HTMLInputElement) => {
      await act(async () => input.focus())
    }

    it('types weight and reps on the built-in pad instead of the system keyboard', async () => {
      await render([])
      expect(pad()).toBeNull()
      expect(field('weight').inputMode).toBe('none')

      await focus(field('weight'))
      for (const key of ['1', '3', '7', '.', '5']) await click(button(key))
      expect(field('weight').value).toBe('137.5')

      await focus(field('reps'))
      expect(button('.')).toBeUndefined()
      for (const key of ['1', '2']) await click(button(key))
      expect(field('reps').value).toBe('12')

      await click(button('Log set'))
      await waitUntil(async () => (await db.setEntries.count()) === 2)
      expect(await db.setEntries.toArray()).toContainEqual(
        expect.objectContaining({ weight: 137.5, reps: 12 }),
      )
      expect(pad()).toBeNull()
    })

    it('replaces a prefilled value with the first key and erases with delete', async () => {
      await render()
      await focus(field('weight'))
      await click(button('9'))
      expect(field('weight').value).toBe('9')
      await click(button('0'))
      expect(field('weight').value).toBe('90')
      await click(host.querySelector<HTMLButtonElement>('[aria-label="Delete"]')!)
      expect(field('weight').value).toBe('9')
    })

    it('closes the pad when something outside the exercise is touched', async () => {
      await render()
      await focus(field('reps'))
      expect(pad()).not.toBeNull()
      await act(async () => {
        document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
      })
      expect(pad()).toBeNull()
    })
  })
})

async function click(button: HTMLElement): Promise<void> {
  await act(async () => button.click())
}
async function change(input: HTMLInputElement, value: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      input,
      value,
    )
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
async function waitUntil(condition: () => Promise<boolean>): Promise<void> {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    let complete = false
    await act(async () => {
      complete = await condition()
      if (!complete) await new Promise((resolve) => setTimeout(resolve, 10))
    })
    if (complete) return
  }
  throw new Error('Workout save did not reach the expected state.')
}
