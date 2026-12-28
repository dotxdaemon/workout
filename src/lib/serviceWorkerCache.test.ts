// ABOUTME: Runs the real public/sw.js fetch handlers against an in-memory Cache API.
// ABOUTME: Guards that failed network responses never replace the cached offline shell or assets.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import indexHtml from '../../index.html?raw'
import manifestSource from '../../public/manifest.webmanifest?raw'
import serviceWorkerSource from '../../public/sw.js?raw'

const origin = 'https://workout.test'

type FetchListener = (event: {
  request: Request
  respondWith: (response: Promise<Response>) => void
  waitUntil: (work: Promise<unknown>) => void
}) => void

type Network = (path: string) => Response | Promise<Response>

function createCacheStorage(fetch: (request: Request | string) => Promise<Response>) {
  const stores = new Map<string, Map<string, Response>>()
  const toKey = (request: Request | string) =>
    new URL(typeof request === 'string' ? request : request.url, origin).href

  const open = async (name: string) => {
    const store = stores.get(name) ?? new Map<string, Response>()
    stores.set(name, store)
    const add = async (request: Request | string) => {
      const response = await fetch(request)
      if (!response.ok) throw new TypeError('Request failed')
      store.set(toKey(request), response)
    }
    return {
      put: async (request: Request | string, response: Response) => {
        store.set(toKey(request), response)
      },
      match: async (request: Request | string) => store.get(toKey(request))?.clone(),
      add,
      addAll: async (requests: string[]) => {
        await Promise.all(requests.map(add))
      },
    }
  }

  return {
    open,
    keys: async () => Array.from(stores.keys()),
    delete: async (name: string) => stores.delete(name),
    match: async (request: Request | string) => {
      for (const store of stores.values()) {
        const response = store.get(toKey(request))
        if (response) return response.clone()
      }
      return undefined
    },
  }
}

function loadServiceWorker(network: Array<Response | Error> | Network) {
  const listeners = new Map<string, FetchListener>()
  let respond = Array.isArray(network)
    ? () => {
        const next = network.shift()
        if (!next || next instanceof Error) throw next ?? new Error('offline')
        return next
      }
    : network
  const fetch = async (request: Request | string) =>
    respond(new URL(typeof request === 'string' ? request : request.url, origin).pathname)
  const caches = createCacheStorage(fetch)
  const self = {
    location: { origin },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
    addEventListener: (type: string, listener: FetchListener) => {
      listeners.set(type, listener)
    },
  }

  new Function('self', 'caches', 'fetch', serviceWorkerSource)(self, caches, fetch)

  const background: Promise<unknown>[] = []
  const waitUntil = (work: Promise<unknown>) => {
    background.push(work)
  }
  const settle = async () => {
    await Promise.all(background.splice(0))
  }
  const install = async () => {
    listeners.get('install')!({ waitUntil } as Parameters<FetchListener>[0])
    await settle()
  }
  const setNetwork = (next: Network) => {
    respond = next
  }

  const request = async (path: string, init: { mode?: string; destination?: string }) => {
    let pending: Promise<Response> | undefined
    listeners.get('fetch')!({
      request: {
        method: 'GET',
        url: new URL(path, origin).href,
        mode: init.mode ?? 'no-cors',
        destination: init.destination ?? '',
      } as Request,
      respondWith: (response) => {
        pending = response
      },
      waitUntil,
    })
    return pending!
  }

  return { caches, request, install, settle, setNetwork }
}

describe('service worker caching', () => {
  let shell: Response

  beforeEach(() => {
    shell = new Response('app shell', { status: 200 })
  })

  it('keeps the cached app shell for offline launch after a navigation returns an error', async () => {
    const worker = loadServiceWorker([
      shell,
      new Response('not found', { status: 404 }),
      new Error('offline'),
    ])

    await worker.request('/', { mode: 'navigate' })
    await worker.settle()
    const failed = await worker.request('/missing', { mode: 'navigate' })
    expect(failed.status).toBe(404)

    const offline = await worker.request('/', { mode: 'navigate' })
    expect(offline.status).toBe(200)
    await expect(offline.text()).resolves.toBe('app shell')
  })

  it('refetches a cache-first asset whose earlier response was an error', async () => {
    const worker = loadServiceWorker([
      new Response('unavailable', { status: 503 }),
      new Response('icon', { status: 200 }),
    ])

    const failed = await worker.request('/icons/icon-192.png', { destination: 'image' })
    expect(failed.status).toBe(503)

    const retried = await worker.request('/icons/icon-192.png', { destination: 'image' })
    expect(retried.status).toBe(200)
    await expect(retried.text()).resolves.toBe('icon')
  })

  describe('launching the cached app', () => {
    const page = (build: string) =>
      `<script type="module" src="/assets/index-${build}.js"></script><link rel="stylesheet" href="/assets/index-${build}.css">`
    const serve =
      (build: string): Network =>
      (path) =>
        path.startsWith('/assets/') && !path.includes(build)
          ? new Response('missing', { status: 404 })
          : new Response(path.startsWith('/assets/') ? `${path} body` : page(build))
    const offline: Network = () => {
      throw new Error('offline')
    }

    afterEach(() => {
      vi.useRealTimers()
    })

    async function expectLaunches(
      worker: ReturnType<typeof loadServiceWorker>,
      build: string,
    ) {
      const shellResponse = await worker.request('/', { mode: 'navigate' })
      await expect(shellResponse.text()).resolves.toBe(page(build))
      for (const [extension, destination] of [
        ['js', 'script'],
        ['css', 'style'],
      ]) {
        const asset = await worker.request(`/assets/index-${build}.${extension}`, {
          destination,
        })
        expect(asset.status).toBe(200)
      }
      await worker.settle()
    }

    it('launches offline right after the service worker is installed', async () => {
      const worker = loadServiceWorker(serve('one'))
      await worker.install()
      worker.setNetwork(offline)
      await expectLaunches(worker, 'one')
    })

    it('caches browser and home screen icons before the first offline launch', async () => {
      const worker = loadServiceWorker(serve('one'))
      await worker.install()
      worker.setNetwork(offline)

      const html = new DOMParser().parseFromString(indexHtml, 'text/html')
      const { icons }: { icons: { src: string }[] } = JSON.parse(manifestSource)
      const paths = new Set(icons.map((icon) => icon.src))
      for (const rel of ['icon', 'apple-touch-icon']) {
        const href = html.querySelector(`link[rel="${rel}"]`)?.getAttribute('href')
        expect(href).toBeTruthy()
        paths.add(href!)
      }
      for (const path of paths) {
        const response = await worker.request(path, { destination: 'image' })
        expect(response.ok).toBe(true)
      }
    })

    it('keeps the previous build launchable when a new build fails to download', async () => {
      const worker = loadServiceWorker(serve('one'))
      await worker.install()
      worker.setNetwork((path) => {
        if (path.startsWith('/assets/')) throw new Error('connection lost')
        return new Response(page('two'))
      })
      await worker.request('/', { mode: 'navigate' })
      await worker.settle()
      worker.setNetwork(offline)
      await expectLaunches(worker, 'one')
    })

    it('stores a new build together with its assets', async () => {
      const worker = loadServiceWorker(serve('one'))
      await worker.install()
      worker.setNetwork(serve('two'))
      await worker.request('/', { mode: 'navigate' })
      await worker.settle()
      worker.setNetwork(offline)
      await expectLaunches(worker, 'two')
    })

    it('opens the cached app when the connection stalls', async () => {
      const worker = loadServiceWorker(serve('one'))
      await worker.install()
      vi.useFakeTimers()
      worker.setNetwork(() => new Promise<Response>(() => {}))
      const launch = worker.request('/', { mode: 'navigate' })
      await vi.advanceTimersByTimeAsync(3000)
      await expect((await launch).text()).resolves.toBe(page('one'))
      const script = await worker.request('/assets/index-one.js', { destination: 'script' })
      expect(script.status).toBe(200)
    })
  })
})
