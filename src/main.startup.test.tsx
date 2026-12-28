// ABOUTME: Verifies startup side effects that must happen before the app renders.
// ABOUTME: Guards against first-paint regressions for persisted theme preferences.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import indexHtml from '../index.html?raw'
import manifestSource from '../public/manifest.webmanifest?raw'

const renderSpy = vi.fn()
const createRootSpy = vi.fn(() => ({
  render: renderSpy,
}))
const registerAppServiceWorkerSpy = vi.fn()

vi.mock('react-dom/client', () => ({
  createRoot: createRootSpy,
}))

vi.mock('./App', () => ({
  default: () => null,
}))

vi.mock('./lib/serviceWorker', () => ({
  registerAppServiceWorker: registerAppServiceWorkerSpy,
}))

describe('main startup', () => {
  beforeEach(() => {
    vi.resetModules()
    renderSpy.mockReset()
    createRootSpy.mockClear()
    registerAppServiceWorkerSpy.mockClear()
    document.body.innerHTML = '<div id="root"></div>'
    document.documentElement.removeAttribute('data-theme')
    localStorage.clear()
  })

  it('applies the saved theme before the first render', async () => {
    localStorage.setItem(
      'workout-tracker.preferences.v1',
      JSON.stringify({
        defaultUnit: 'lb',
        defaultWeightIncrement: 5,
        restTimerEnabled: true,
        restSeconds: 90,
        theme: 'light',
      }),
    )

    renderSpy.mockImplementation(() => {
      expect(document.documentElement.getAttribute('data-theme')).toBe('light')
    })

    await import('./main')

    expect(createRootSpy).toHaveBeenCalledTimes(1)
    expect(renderSpy).toHaveBeenCalledTimes(1)
    expect(registerAppServiceWorkerSpy).toHaveBeenCalledTimes(1)
  })

  it('paints the saved theme before the app bundle loads', () => {
    const script = indexHtml.match(/<script>([\s\S]*?)<\/script>/)?.[1]
    expect(script).toBeTruthy()
    const key = 'workout-tracker.preferences.v1'
    const run = () => new Function(script!)()
    localStorage.setItem(key, JSON.stringify({ theme: 'light' }))
    run()
    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
    document.documentElement.removeAttribute('data-theme')
    localStorage.setItem(key, '{broken')
    expect(run).not.toThrow()
    expect(document.documentElement.getAttribute('data-theme')).toBeNull()
  })

  it('launches on the same canvas color the app renders', () => {
    const manifest = JSON.parse(manifestSource)
    const themeColor = indexHtml.match(/name="theme-color" content="([^"]+)"/)?.[1]
    expect(themeColor).toBe('#1b1628')
    expect(manifest.background_color).toBe(themeColor)
    expect(manifest.theme_color).toBe(themeColor)
  })
})
