import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ALL_CATEGORY_PREVIEW_ICONS,
  ALL_VARIANT_PREVIEW_ICONS,
} from '../src/data/all-filters'
import collectionsInfo from '../src/data/collections-info.json'

function stubBrowserGlobals() {
  const storage = new Map<string, string>()
  const localStorage = {
    get length() { return storage.size },
    clear: () => storage.clear(),
    getItem: (key: string) => storage.get(key) ?? null,
    key: (index: number) => Array.from(storage.keys())[index] ?? null,
    removeItem: (key: string) => storage.delete(key),
    setItem: (key: string, value: string) => storage.set(key, String(value)),
  }
  vi.stubGlobal('Storage', class {})
  vi.stubGlobal('localStorage', localStorage)
  vi.stubGlobal('location', {
    protocol: 'https:',
    origin: 'https://icones.js.org',
    href: 'https://icones.js.org/',
  })
  vi.stubGlobal('window', {
    localStorage,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    matchMedia: vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  })
  vi.stubGlobal('document', {
    createElement: vi.fn(() => ({})),
    documentElement: {
      classList: {
        toggle: vi.fn(),
      },
      setAttribute: vi.fn(),
    },
  })
}

describe('collections integrity', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('prepacks valid, non-hidden sample icons for every collection', () => {
    for (const info of collectionsInfo as any[]) {
      expect(info.sampleIcons?.length, `${info.id} should have sampleIcons`).toBeGreaterThan(0)
      for (const sample of info.sampleIcons) {
        const prepackedIcon = info.prepacked?.icons?.[sample]
        expect(prepackedIcon, `${info.id}:${sample} missing from prepacked`).toBeDefined()
        expect(prepackedIcon.hidden, `${info.id}:${sample} should not be hidden`).not.toBe(true)
      }
    }
  })

  it('has valid, visible preview icons for every active category and universal variant', async () => {
    const active = (collectionsInfo as any[]).filter(c => !c.hidden)
    const activeCategories = Array.from(new Set(active.map(c => c.category).filter(Boolean)))
    const activeById = new Map(active.map(c => [c.id, c]))

    for (const category of activeCategories) {
      const preview = ALL_CATEGORY_PREVIEW_ICONS[category]
      expect(preview, `missing ALL_CATEGORY_PREVIEW_ICONS entry for "${category}"`).toBeDefined()
      const [prefix, name] = preview.split(':')
      const info = activeById.get(prefix)
      expect(info, `unknown or hidden collection "${prefix}" for "${category}"`).toBeDefined()
      expect(info.category, `mismatched category for "${preview}"`).toBe(category)
      const { default: meta } = await import(`../public/collections/${prefix}-meta.json`)
      expect(meta.icons.includes(name), `preview icon "${preview}" missing or hidden`).toBe(true)
    }

    for (const [variant, preview] of Object.entries(ALL_VARIANT_PREVIEW_ICONS)) {
      const [prefix, name] = preview.split(':')
      expect(activeById.has(prefix), `unknown or hidden collection "${prefix}" for "${variant}"`).toBe(true)
      const { default: meta } = await import(`../public/collections/${prefix}-meta.json`)
      expect(meta.icons.includes(name), `variant preview icon "${preview}" missing or hidden`).toBe(true)
    }
  })

  it('uses valid, visible icons and categories in generated llms.txt examples', async () => {
    const { default: llms } = await import('../public/llms.txt?raw')
    const websiteSection = llms.split('## Use the website')[1]?.split('\n## ')[0] ?? ''
    expect(websiteSection.length).toBeGreaterThan(0)

    const active = (collectionsInfo as any[]).filter(c => !c.hidden)
    const activeCategories = new Set(active.map(c => c.category).filter(Boolean))
    const metaCache = new Map<string, { icons: string[], categories?: Record<string, string[]> }>()
    const loadMeta = async (prefix: string) => {
      let meta = metaCache.get(prefix)
      if (!meta) {
        const mod = await import(`../public/collections/${prefix}-meta.json`)
        meta = mod.default
        metaCache.set(prefix, meta!)
      }
      return meta!
    }

    const referencedIcons = new Set<string>()
    for (const match of websiteSection.matchAll(/[?&]icon=([a-z0-9-]+:[a-z0-9-]+)/g))
      referencedIcons.add(match[1])
    for (const match of websiteSection.matchAll(/\/bag#([a-z0-9-:,]+)/g)) {
      for (const id of match[1].split(',').filter(Boolean))
        referencedIcons.add(id)
    }

    expect(referencedIcons.size).toBeGreaterThan(0)
    for (const icon of referencedIcons) {
      const [prefix, name] = icon.split(':')
      const meta = await loadMeta(prefix)
      expect(meta.icons.includes(name), `llms.txt example icon "${icon}" missing or hidden in ${prefix}-meta.json`).toBe(true)
    }

    for (const line of websiteSection.split('\n')) {
      const colMatch = /\/collection\/([a-z0-9-]+)/.exec(line)
      if (!colMatch)
        continue
      const colId = colMatch[1]
      for (const catMatch of line.matchAll(/[?&]category=([^`&\s)]+)/g)) {
        const values = catMatch[1].split(',').map(v => decodeURIComponent(v))
        if (colId === 'all') {
          for (const category of values)
            expect(activeCategories.has(category), `llms.txt example category "${category}" missing from active collections`).toBe(true)
        }
        else if (colId !== 'favorited' && colId !== 'recent') {
          const meta = await loadMeta(colId)
          for (const category of values)
            expect(meta.categories?.[category]?.length, `llms.txt example category "${category}" missing in ${colId}-meta.json`).toBeGreaterThan(0)
        }
      }
    }
  })

  it('shows bundled sets while local storage is pending and updates existing searches after restore', async () => {
    vi.resetModules()
    stubBrowserGlobals()
    const store = await import('../src/store/custom')
    let finish!: () => void
    const pending = new Promise<void>((resolve) => {
      finish = resolve
    })
    vi.spyOn(store, 'restoreCustomSets').mockReturnValue(pending)
    vi.stubGlobal('fetch', vi.fn(async () => ({
      json: async () => [
        {
          id: 'mdi',
          name: 'Material',
          icons: ['home'],
        },
      ],
    })))

    const { enabledCollections, getFullMeta, getCollectionMeta, categories } = await import('../src/data')
    const local = getCollectionMeta('studio')
    const all = await getFullMeta()
    expect(enabledCollections.value.some(c => c.id === 'mdi')).toBe(true)
    expect((await getCollectionMeta('mdi'))?.icons).toEqual(['home'])
    expect(all.map(c => c.id)).toEqual(['mdi'])

    const icons = {
      box: { body: '<path/>' },
    }
    for (const prefix of ['studio', 'studio-extra']) {
      const data = { prefix, icons }
      store.localSets.set(prefix, { name: prefix, data })
    }
    finish()
    expect((await local)?.icons).toEqual(['box'])
    expect(enabledCollections.value[0].id).toBe('studio')
    expect(categories[0]).toBe('Custom')
    expect(all.map(c => c.id)).toEqual(['studio', 'studio-extra', 'mdi'])
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('replaces cached artwork and removes stale local icons without restarting the app', async () => {
    vi.resetModules()
    stubBrowserGlobals()
    const { customSetsReady, syncCustomSet, getCollectionMeta, categories } = await import('../src/data')
    const { localSets } = await import('../src/store/custom')
    const { getCompiledIcon } = await import('../src/utils/icon-render')
    await customSetsReady
    const prefix = 'live-set'
    function save(icons: Record<string, { body: string }>) {
      const data = { prefix, icons }
      localSets.set(prefix, { name: prefix, data })
      syncCustomSet(prefix)
    }
    const box = { body: '<rect width="8" height="8"/>' }
    save({ shape: box, old: box })
    expect(getCompiledIcon('live-set:shape')?.svgHtml).toContain('<rect')
    expect(getCompiledIcon('live-set:old')).toBeTruthy()

    const circle = { body: '<circle r="4"/>' }
    save({ shape: circle })
    expect((await getCollectionMeta(prefix))?.icons).toEqual(['shape'])
    expect(getCompiledIcon('live-set:shape')?.svgHtml).toContain('<circle')
    expect(getCompiledIcon('live-set:old')).toBeNull()

    localSets.delete(prefix)
    syncCustomSet(prefix)
    expect(await getCollectionMeta(prefix)).toBeNull()
    expect(getCompiledIcon('live-set:shape')).toBeNull()
    expect(categories).not.toContain('Custom')
  })

  it('computes collection variants lazily in getCollectionMeta even after getFullMeta', async () => {
    vi.resetModules()
    stubBrowserGlobals()
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => [
        {
          id: 'coolicons',
          name: 'coolicons',
          category: 'UI 24px',
          suffixes: { '': 'Line Regular', 'fill': 'Fill Regular' },
          icons: ['home', 'home-fill'],
        },
      ],
    })))

    const { getFullMeta, getCollectionMeta } = await import('../src/data')
    await getFullMeta()
    const meta = await getCollectionMeta('coolicons')
    expect(meta?.variants).toEqual({
      'Line Regular': ['home'],
      'Fill Regular': ['home-fill'],
    })
  })

  it('keeps collection variants available when getFullMeta runs after getCollectionMeta', async () => {
    vi.resetModules()
    stubBrowserGlobals()

    const cooliconsMeta = {
      id: 'coolicons',
      name: 'coolicons',
      category: 'UI 24px',
      suffixes: { '': 'Line Regular', 'fill': 'Fill Regular' },
      icons: ['home', 'home-fill'],
    }
    const lucideMeta = {
      id: 'lucide',
      name: 'Lucide',
      category: 'UI 24px',
      icons: ['home', 'star'],
    }

    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/collections/coolicons-meta.json')) {
        return {
          ok: true,
          json: async () => ({
            ...cooliconsMeta,
            icons: [...cooliconsMeta.icons],
          }),
        }
      }
      if (url.endsWith('/collections/lucide-meta.json')) {
        return {
          ok: true,
          json: async () => ({
            ...lucideMeta,
            icons: [...lucideMeta.icons],
          }),
        }
      }
      return {
        ok: true,
        json: async () => [
          {
            ...cooliconsMeta,
            icons: [...cooliconsMeta.icons],
          },
          {
            ...lucideMeta,
            icons: [...lucideMeta.icons],
          },
        ],
      }
    }))

    const { getFullMeta, getCollectionMeta } = await import('../src/data')

    const before = await getCollectionMeta('coolicons')
    expect(before?.variants).toEqual({
      'Line Regular': ['home'],
      'Fill Regular': ['home-fill'],
    })
    const lucideBefore = await getCollectionMeta('lucide')
    expect(lucideBefore?.variants).toBeUndefined()

    await getFullMeta()

    const after = await getCollectionMeta('coolicons')
    expect(after?.variants).toEqual({
      'Line Regular': ['home'],
      'Fill Regular': ['home-fill'],
    })
    // Subsequent lookups reuse the cached meta object with variants intact
    expect(await getCollectionMeta('coolicons')).toBe(after)

    const lucideAfter = await getCollectionMeta('lucide')
    expect(lucideAfter?.variants).toBeUndefined()
    expect(await getCollectionMeta('lucide')).toBe(lucideAfter)
  })
})
