import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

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

function createTestRouter() {
  const Empty = {
    render: () => null,
  }
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: Empty },
      { path: '/collection/:id', component: Empty },
    ],
  })
}

describe('agent-tools (WebMCP)', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.doUnmock('../src/utils/predict')
    vi.doUnmock('../src/utils/sketch-search')
    vi.doUnmock('../src/store/indexedDB')
    vi.doUnmock('iconify-icon')
    vi.doUnmock('sketch-svg-match')
    stubBrowserGlobals()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  describe('listCollections', () => {
    it('handles null query and ignores missing category or author fields', async () => {
      const { listCollections } = await import('../src/utils/agent-tools')

      const all = listCollections()
      const withNullQuery = listCollections({ query: null as any })
      expect(withNullQuery.total).toBe(all.total)
      expect(withNullQuery.total).toBeGreaterThan(0)

      // Searching for literal "undefined" should not match collections with missing author/category
      const withUndefined = listCollections({ query: 'undefined' })
      for (const c of withUndefined.collections) {
        const text = `${c.id} ${c.name} ${c.category ?? ''} ${c.author ?? ''}`.toLowerCase()
        expect(text).toContain('undefined')
      }
    })
  })

  describe('searchIcons', () => {
    it('recovers after a transient getFullMeta fetch failure', async () => {
      const mockMeta = [
        {
          id: 'lucide',
          name: 'Lucide',
          category: 'UI 24px',
          icons: ['home', 'search'],
        },
        {
          id: 'feather',
          name: 'Feather Icons',
          category: 'Deprecated / Unavailable',
          hidden: true,
          icons: ['home'],
        },
      ]

      let attempts = 0
      const fetchMock = vi.fn(async () => {
        attempts++
        if (attempts === 1 || attempts === 2)
          throw new Error('Network unavailable')
        return {
          ok: true,
          json: async () => mockMeta,
        }
      })
      vi.stubGlobal('fetch', fetchMock)
      vi.doMock('../src/utils/predict', () => ({
        predictWords: vi.fn(async () => []),
      }))

      const { searchIcons } = await import('../src/utils/agent-tools')

      // First call fails for active search
      await expect(searchIcons({ query: 'home' })).rejects.toThrow('Network unavailable')
      // First call also fails for includeDeprecated search
      await expect(searchIcons({ query: 'home', includeDeprecated: true })).rejects.toThrow('Network unavailable')

      // Subsequent calls retry and succeed instead of returning a poison-cached rejection
      const active = await searchIcons({ query: 'home' })
      expect(active.icons).toEqual(['lucide:home'])

      const withDeprecated = await searchIcons({ query: 'home', includeDeprecated: true })
      expect(withDeprecated.icons).toContain('lucide:home')
      expect(withDeprecated.icons).toContain('feather:home')
    })

    it('ranks predicted synonym matches against the predicted word for multi-word queries', async () => {
      const mockMeta = [
        {
          id: 'mdi',
          name: 'Material Design Icons',
          category: 'Material',
          icons: [
            'wallet-search-glass',
            'car-search',
            'map-search',
            'search-web',
            'search',
            'home-outline',
            'my-home-outline-alt',
          ],
        },
      ]
      vi.stubGlobal('fetch', vi.fn(async () => ({
        ok: true,
        json: async () => mockMeta,
      })))
      vi.doMock('../src/utils/predict', () => ({
        predictWords: vi.fn(async (query: string) => {
          if (query === 'magnifying glass') {
            return [
              {
                from: 'magnifying glass',
                word: 'search',
                kind: 'related',
                score: 0.9,
              },
            ]
          }
          if (query === 'house outline') {
            return [
              {
                from: 'house',
                word: 'home',
                kind: 'related',
                score: 0.9,
              },
            ]
          }
          return []
        }),
      }))

      const { searchIcons } = await import('../src/utils/agent-tools')

      const multiWord = await searchIcons({ query: 'magnifying glass' })
      expect(multiWord.icons[0]).toBe('mdi:search')
      expect(multiWord.icons[1]).toBe('mdi:search-web')
      expect(multiWord.icons.indexOf('mdi:search')).toBeLessThan(multiWord.icons.indexOf('mdi:wallet-search-glass'))

      const tokenReplaced = await searchIcons({ query: 'house outline' })
      expect(tokenReplaced.icons[0]).toBe('mdi:home-outline')
    })
  })

  describe('getIcon', () => {
    it('validates icon existence for non-SVG formats while preserving valid icons and aliases', async () => {
      const loadIconMock = vi.fn(async (icon: string) => {
        if (icon === 'lucide:home')
          return { body: '<path d="M0 0"/>', width: 24, height: 24 }
        return Promise.reject(icon)
      })
      vi.doMock('iconify-icon', async (importOriginal) => {
        const actual = await importOriginal<typeof import('iconify-icon')>()
        return {
          ...actual,
          loadIcon: loadIconMock,
        }
      })

      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (url.endsWith('/collections/mdi-meta.json')) {
          return {
            ok: true,
            json: async () => ({
              id: 'mdi',
              name: 'Material Design Icons',
              icons: ['home'],
              categories: {
                Places: ['home'],
              },
            }),
          }
        }
        if (url.endsWith('/collections/lucide-meta.json')) {
          return {
            ok: true,
            json: async () => ({
              id: 'lucide',
              name: 'Lucide',
              icons: ['house'],
              categories: {},
            }),
          }
        }
        return {
          ok: false,
          json: async () => null,
        }
      }))

      const { getIcon } = await import('../src/utils/agent-tools')

      // Valid icon in meta.icons succeeds for non-SVG formats without calling loadIcon
      const urlResult = await getIcon({ id: 'mdi:home', format: 'url' })
      expect(urlResult.code).toBe('https://api.iconify.design/mdi:home.svg')
      expect(urlResult.categories).toEqual(['Places'])
      expect(loadIconMock).not.toHaveBeenCalled()

      // Valid Iconify alias not in meta.icons succeeds via loadIcon fallback
      const aliasResult = await getIcon({ id: 'lucide:home', format: 'unocss' })
      expect(aliasResult.code).toBe('<div class="i-lucide:home" />')
      expect(loadIconMock).toHaveBeenCalledWith('lucide:home')

      // Nonexistent icon fails consistently across all non-SVG formats
      for (const format of [
        'id',
        'url',
        'html',
        'css',
        'unplugin',
        'unocss',
        'unocss-attributify',
      ]) {
        await expect(getIcon({ id: 'mdi:does-not-exist-999', format }))
          .rejects
          .toThrow('Can not load icon "mdi:does-not-exist-999". Check the name with search_icons.')
      }
    })

    it('installs locally cached collection data before calling loadIcon for offline aliases', async () => {
      const installedPrefixes = new Set<string>()
      const loadCollectionMock = vi.fn(async (id: string) => {
        if (id !== 'lucide')
          return undefined
        return {
          id: 'lucide',
          data: {
            prefix: 'lucide',
            icons: {
              house: { body: '<path d="M0 0"/>' },
            },
            aliases: {
              home: { parent: 'house' },
            },
          },
        }
      })
      const addCollectionMock = vi.fn((data: { prefix?: string }) => {
        if (data.prefix)
          installedPrefixes.add(data.prefix)
      })
      const loadIconMock = vi.fn(async (icon: string) => {
        if (icon === 'lucide:home' && installedPrefixes.has('lucide'))
          return { body: '<path d="M0 0"/>', width: 24, height: 24 }
        return Promise.reject(icon)
      })

      vi.doMock('../src/store/indexedDB', () => ({
        loadCollection: loadCollectionMock,
        saveCollection: vi.fn(async () => {}),
        listCachedCollectionIds: vi.fn(async () => []),
        deleteCollection: vi.fn(async () => {}),
        clearCollections: vi.fn(async () => {}),
        loadSketchIndex: vi.fn(async () => null),
        saveSketchIndex: vi.fn(async () => {}),
      }))
      vi.doMock('iconify-icon', async (importOriginal) => {
        const actual = await importOriginal<typeof import('iconify-icon')>()
        return {
          ...actual,
          addCollection: addCollectionMock,
          loadIcon: loadIconMock,
        }
      })

      // Simulate offline fetch failure so getCollectionMeta falls back to IndexedDB
      vi.stubGlobal('fetch', vi.fn(async () => {
        throw new Error('Offline')
      }))

      const { getIcon } = await import('../src/utils/agent-tools')

      const result = await getIcon({ id: 'lucide:home', format: 'unocss' })
      expect(result.code).toBe('<div class="i-lucide:home" />')
      expect(addCollectionMock).toHaveBeenCalledTimes(1)
      expect(loadIconMock).toHaveBeenCalledWith('lucide:home')
    })

    it('rejects missing icons in custom local collections without calling loadIcon or fetch', async () => {
      const loadIconMock = vi.fn(async () => {
        throw new Error('should not call remote loadIcon for local collection')
      })
      const fetchMock = vi.fn(async () => {
        throw new Error('should not fetch for local collection')
      })

      vi.doMock('iconify-icon', async (importOriginal) => {
        const actual = await importOriginal<typeof import('iconify-icon')>()
        return {
          ...actual,
          loadIcon: loadIconMock,
        }
      })
      vi.stubGlobal('fetch', fetchMock)

      const { localSets } = await import('../src/store/custom')
      const { syncCustomSet } = await import('../src/data')
      const { getIcon } = await import('../src/utils/agent-tools')

      localSets.set('studio', {
        name: 'Studio',
        data: {
          prefix: 'studio',
          icons: {
            box: { body: '<path d="M0 0"/>' },
          },
          aliases: {
            mirror: { parent: 'box' },
          },
        },
      })
      syncCustomSet('studio')

      const valid = await getIcon({ id: 'studio:box', format: 'id' })
      expect(valid.code).toBe('studio:box')
      const validAlias = await getIcon({ id: 'studio:mirror', format: 'id' })
      expect(validAlias.code).toBe('studio:mirror')

      for (const format of ['id', 'url', 'html', 'css']) {
        await expect(getIcon({ id: 'studio:missing', format }))
          .rejects
          .toThrow('Can not load icon "studio:missing". Check the name with search_icons.')
      }

      await expect(getIcon({ id: 'studio:box', format: 'unocss' }))
        .rejects
        .toThrow('This format requires a project loader for local collections. Use svg or a component format.')

      expect(loadIconMock).not.toHaveBeenCalled()
      expect(fetchMock).not.toHaveBeenCalled()
    })
  })

  describe('match_icons_by_sketch', () => {
    it('rejects malformed or empty strokes without loading any sketch index', async () => {
      const loadAllSketchIndex = vi.fn(async () => null)
      const loadFavoriteSketchIndex = vi.fn(async () => null)
      const getCollectionSketchIndex = vi.fn(async () => {
        throw new Error('should not be called')
      })

      vi.doMock('../src/utils/sketch-search', async (importOriginal) => {
        const actual = await importOriginal<typeof import('../src/utils/sketch-search')>()
        return {
          ...actual,
          loadAllSketchIndex,
          loadFavoriteSketchIndex,
          getCollectionSketchIndex,
        }
      })

      const { createAgentTools } = await import('../src/utils/agent-tools')
      const router = createTestRouter()
      const sketchTool = createAgentTools(router).find(tool => tool.name === 'match_icons_by_sketch')!

      for (const badStrokes of [
        [],
        [null],
        [{}],
        [
          { points: [] },
        ],
        [
          {
            points: [
              null,
              { x: Number.NaN, y: 0 },
              { x: Number.POSITIVE_INFINITY, y: 1 },
            ],
          },
        ],
      ]) {
        await expect(sketchTool.execute({ strokes: badStrokes }))
          .rejects
          .toThrow('Provide at least one stroke with points.')
      }

      // Unknown collection fails fast before loading any index
      await expect(sketchTool.execute({
        strokes: [
          {
            points: [
              { x: 0, y: 0 },
              { x: 1, y: 1 },
            ],
          },
        ],
        collection: 'unknown-collection-xyz',
      })).rejects.toThrow('Unknown collection "unknown-collection-xyz"')

      expect(loadAllSketchIndex).not.toHaveBeenCalled()
      expect(loadFavoriteSketchIndex).not.toHaveBeenCalled()
      expect(getCollectionSketchIndex).not.toHaveBeenCalled()
    })

    it('sanitizes mixed valid and invalid strokes cleanly', async () => {
      const fakeIndex = [{} as any]
      const expectedMatches = [
        { id: 'lucide:slash', score: 0.92 },
      ]
      const loadAllSketchIndex = vi.fn(async () => fakeIndex)
      const matchMock = vi.fn(() => expectedMatches)
      vi.doMock('../src/utils/sketch-search', async (importOriginal) => {
        const actual = await importOriginal<typeof import('../src/utils/sketch-search')>()
        return {
          ...actual,
          loadAllSketchIndex,
        }
      })
      vi.doMock('sketch-svg-match', async (importOriginal) => {
        const actual = await importOriginal<typeof import('sketch-svg-match')>()
        return {
          ...actual,
          match: matchMock,
        }
      })

      const { createAgentTools } = await import('../src/utils/agent-tools')
      const router = createTestRouter()
      const sketchTool = createAgentTools(router).find(tool => tool.name === 'match_icons_by_sketch')!

      const result = await sketchTool.execute({
        strokes: [
          null,
          {},
          { points: [] },
          {
            points: [
              { x: 0.1, y: 0.1, extra: 'drop' },
              { x: Number.NaN, y: 0.5 },
              { x: 0.9, y: 0.9 },
            ],
          },
        ],
      }) as { collection: string, matches: unknown[], shareUrl?: string }

      expect(result.collection).toBe('all')
      expect(result.matches).toEqual(expectedMatches)
      expect(result.shareUrl).toMatch(/^https:\/\/icones\.js\.org\/collection\/all\?draw=v1\./)
      expect(loadAllSketchIndex).toHaveBeenCalledTimes(1)
      expect(matchMock).toHaveBeenCalledTimes(1)
      expect(matchMock).toHaveBeenCalledWith(
        fakeIndex,
        [
          {
            points: [
              { x: 0.1, y: 0.1 },
              { x: 0.9, y: 0.9 },
            ],
          },
        ],
        {
          limit: 20,
          mirror: false,
          rotate: false,
        },
      )
    })
  })

  describe('registerAgentTools', () => {
    it('registers tools on document.modelContext and converts errors into { error } results', async () => {
      const registered = new Map<string, { execute: (input?: any) => Promise<any> }>()
      vi.stubGlobal('document', {
        modelContext: {
          registerTool: (tool: { name: string, execute: (input?: any) => Promise<any> }) => {
            registered.set(tool.name, tool)
          },
        },
        documentElement: {
          classList: {
            toggle: vi.fn(),
          },
          setAttribute: vi.fn(),
        },
      })

      const { registerAgentTools } = await import('../src/utils/agent-tools')
      registerAgentTools(createTestRouter())
      await Promise.resolve()

      const sketchTool = registered.get('match_icons_by_sketch')
      expect(sketchTool).toBeDefined()
      expect(await sketchTool!.execute({
        strokes: [{}],
      })).toEqual({
        error: 'Provide at least one stroke with points.',
      })
    })
  })
})
