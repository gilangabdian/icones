// @vitest-environment jsdom
import { loadIcon, loadIcons } from 'iconify-icon'
import { describe, expect, it, vi } from 'vitest'
import { customIconSet, parseCustomSet } from '../src/data/custom'
import { commitCustomSet, localSets, previewCustomSet } from '../src/store/custom'
import { requestIconLoad } from '../src/utils/icon-render'
import { getSvg } from '../src/utils/svg/loader'

vi.mock('iconify-icon', async importOriginal => ({
  ...await importOriginal<typeof import('iconify-icon')>(),
  loadIcon: vi.fn(),
  loadIcons: vi.fn(),
}))

const table = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}))
vi.mock('dexie', () => ({
  default: class {
    version() {
      return {
        stores: vi.fn(),
      }
    }

    table() {
      return table
    }

    transaction(_mode: string, _table: unknown, run: () => Promise<boolean>) {
      return run()
    }
  },
}))

function parse(body: string, extra = {}) {
  const icons = {
    box: { body },
  }
  return parseCustomSet(JSON.stringify({ prefix: 'studio', icons, ...extra }), new Set(['mdi']))
}

describe('local icon collections', () => {
  it('resolves aliases and isolates their SVG references', () => {
    const { data } = parse('<defs><linearGradient id="a"/></defs><path fill="url(#a)"/>', {
      aliases: {
        mirror: { parent: 'box', hFlip: true },
        hidden: { parent: 'box', hidden: true },
      },
    })
    const { icons } = customIconSet(data)
    expect(icons.hidden).toBeUndefined()
    expect(icons.mirror.hFlip).toBe(true)
    for (const name of ['box', 'mirror']) {
      expect(icons[name].body).toContain(`id="ic_studio_${name}_a"`)
      expect(icons[name].body).toContain(`url(#ic_studio_${name}_a)`)
    }
  })

  it.each([
    '<script/>',
    '<path onclick="run()"/>',
    '<path fill="url(elsewhere)"/>',
  ])('rejects unsafe SVG %s', (body) => {
    expect(() => parse(body)).toThrow('invalid')
  })

  it('rejects reserved prefixes, cyclic aliases and unsafe metadata', () => {
    expect(() => parse('<path/>', { prefix: 'mdi' })).toThrow('reserved')
    const aliases = {
      loop: { parent: 'loop' },
    }
    expect(() => parse('<path/>', { aliases })).toThrow('aliases')
    const info = { name: '*/marker/*' }
    expect(() => parse('<path/>', { info })).toThrow('invalid')
  })

  it('never sends missing local icon IDs to Iconify', async () => {
    vi.stubGlobal('fetch', vi.fn())
    const cancel = requestIconLoad('studio:box', vi.fn())
    const cancelBundled = requestIconLoad('mdi:home', vi.fn())
    try {
      await Promise.resolve()
      expect(loadIcons).toHaveBeenCalledExactlyOnceWith(['mdi:home'], expect.any(Function))
      await expect(getSvg([], 'studio:box')).rejects.toThrow('Missing local icon')
      expect(loadIcon).not.toHaveBeenCalled()
      expect(fetch).not.toHaveBeenCalled()
    }
    finally {
      cancel()
      cancelBundled()
      vi.unstubAllGlobals()
    }
  })

  it('prevents stale tabs from replacing or deleting a newer import', async () => {
    const set = parse('<path/>')
    const initial = await previewCustomSet(set)
    expect(await commitCustomSet('studio', initial)).toBe(true)
    expect(table.put).toHaveBeenCalledOnce()
    table.put.mockClear()
    table.get.mockResolvedValueOnce(localSets.get('studio'))
    const preview = await previewCustomSet(set)

    table.get.mockResolvedValue({ ...set, revision: 'new' })
    expect(await commitCustomSet('studio', preview)).toBe(false)
    expect(await commitCustomSet('studio')).toBe(false)
    expect(table.put).not.toHaveBeenCalled()
    expect(table.delete).not.toHaveBeenCalled()
  })
})
