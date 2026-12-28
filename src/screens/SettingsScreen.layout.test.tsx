// ABOUTME: Verifies settings screen layout, collapsed backup tools, and instant preference writes.
// ABOUTME: Ensures theme and unit changes persist immediately without a separate save button.
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyTheme, readPreferences } from '../lib/preferences'
import { SettingsScreen } from './SettingsScreen'

describe('Settings screen layout', () => {
  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
      true
    document.body.innerHTML = ''
    document.documentElement.removeAttribute('data-theme')
    localStorage.clear()
  })

  afterEach(() => {
    document.body.innerHTML = ''
    document.documentElement.removeAttribute('data-theme')
    localStorage.clear()
  })

  it('keeps defaults visible while collapsing backup and restore tools by default', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    await act(async () => {
      root.render(<SettingsScreen />)
    })

    const defaultsHeading = Array.from(host.querySelectorAll('h2')).find(
      (heading) => heading.textContent?.trim() === 'Logging defaults',
    )
    const dataPanel = host.querySelector('.details') as HTMLDetailsElement | null

    expect(host.querySelector('.page')).not.toBeNull()
    expect(defaultsHeading).not.toBeUndefined()
    expect(dataPanel).not.toBeNull()
    expect(dataPanel?.open).toBe(false)
    expect(host.querySelector('#settings-import-json')).toBeNull()
    expect(host.querySelector('.export-actions')).toBeNull()

    await act(async () => {
      if (dataPanel) {
        dataPanel.open = true
        dataPanel.dispatchEvent(new Event('toggle'))
      }
    })

    expect(host.querySelector('#settings-import-json')).not.toBeNull()
    expect(host.querySelector('.file-button')?.textContent).toContain('Choose JSON file')
    expect(host.querySelector('.file-name')?.textContent).toContain('No file selected')
    expect(host.querySelector('.export-actions')).not.toBeNull()
    expect(host.textContent).toContain('Export log (readable .txt)')

    await act(async () => {
      root.unmount()
    })
  })

  it('applies and persists a theme choice immediately from the settings switch', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    await act(async () => {
      root.render(<SettingsScreen />)
    })

    const dayButton = Array.from(host.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === 'Day',
    )
    expect(dayButton).not.toBeUndefined()

    await act(async () => {
      dayButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
    expect(readPreferences().theme).toBe('light')

    const nightButton = Array.from(host.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === 'Night',
    )
    await act(async () => {
      nightButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    expect(readPreferences().theme).toBe('dark')

    await act(async () => {
      root.unmount()
    })
  })

  it('persists the default unit immediately', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    await act(async () => {
      root.render(<SettingsScreen />)
    })

    expect(readPreferences().defaultUnit).toBe('lb')

    const kgButton = Array.from(host.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === 'kg',
    )
    await act(async () => {
      kgButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    expect(readPreferences().defaultUnit).toBe('kg')

    await act(async () => {
      root.unmount()
    })
  })

  it('keeps the applied preference and reports a full device instead of claiming a failed write applied', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(<SettingsScreen />)
    })
    localStorage.setItem('quota', 'x'.repeat(4_999_995))
    const capture = (event: ErrorEvent) => event.preventDefault()
    window.addEventListener('error', capture)
    try {
      const kg = Array.from(host.querySelectorAll('button')).find(
        (button) => button.textContent?.trim() === 'kg',
      )!
      await act(async () => {
        kg.click()
      })
      expect(kg.getAttribute('aria-selected')).toBe('false')
      expect(host.querySelector('.banner--error')?.textContent).toContain(
        'Preference not saved',
      )
      expect(readPreferences().defaultUnit).toBe('lb')
    } finally {
      window.removeEventListener('error', capture)
      localStorage.removeItem('quota')
      await act(async () => {
        root.unmount()
      })
    }
  })

  it('accepts a weight increment typed one character at a time', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(<SettingsScreen />)
    })
    const input = host.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!
    const type = async (value: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
          input,
          value,
        )
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
    await type('')
    expect(input.value).toBe('')
    expect(readPreferences().defaultWeightIncrement).toBe(5)
    await type('0')
    expect(input.value).toBe('0')
    await type('0.5')
    expect(input.value).toBe('0.5')
    expect(readPreferences().defaultWeightIncrement).toBe(0.5)
    await type('')
    await act(async () => {
      input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    })
    expect(input.value).toBe('0.5')
    await act(async () => {
      root.unmount()
    })
  })

  it('keeps the browser bar color in step with the chosen theme', () => {
    const meta = document.createElement('meta')
    meta.name = 'theme-color'
    document.head.append(meta)
    try {
      applyTheme('light')
      expect(meta.content).toBe('#f6f2fd')
      applyTheme('dark')
      expect(meta.content).toBe('#1b1628')
    } finally {
      meta.remove()
    }
  })
})
