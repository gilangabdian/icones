import type { PendingImport } from '../store/custom'
import { customSetsReady, reservedPrefixes, syncCustomSet } from '../data'
import { parseCustomSet, scopeCustomIcon, visibleCustomIcons } from '../data/custom'
import { commitCustomSet, previewCustomSet } from '../store/custom'
import { bags, excludedCollectionIds, favoritedCollectionIds, recentCollectionIds, recentIconIds } from '../store/localstorage'

export function useCustomCollections(onImported?: () => void) {
  const pending = shallowRef<PendingImport>()
  const error = shallowRef<'aliases' | 'conflict' | 'invalid' | 'reserved' | 'storage' | ''>('')
  const busy = shallowRef(false)
  const visible = computed(() => pending.value
    ? visibleCustomIcons(pending.value.set.data)
    : {})
  const preview = computed(() => {
    if (!pending.value)
      return null
    const { data, name } = pending.value.set
    const icons = Object.values(visible.value)
    return {
      name,
      prefix: data.prefix,
      count: icons.length,
      update: pending.value.revision !== undefined,
      samples: icons.slice(0, 5).map((icon, index) => scopeCustomIcon(icon, `ic_preview_${index}_`)),
    }
  })

  async function readFile(file: File) {
    if (busy.value)
      return
    pending.value = undefined
    error.value = ''
    busy.value = true
    try {
      const set = {
        ...parseCustomSet(await file.text(), reservedPrefixes),
        fileSize: file.size,
      }
      try {
        pending.value = await previewCustomSet(set)
      }
      catch {
        error.value = 'storage'
      }
    }
    catch (e) {
      error.value = e instanceof Error && (e.message === 'reserved' || e.message === 'aliases')
        ? e.message
        : 'invalid'
    }
    finally {
      busy.value = false
    }
  }

  async function save(remove?: string) {
    if (busy.value)
      return
    const draft = remove ? undefined : pending.value
    const id = remove ?? draft?.set.data.prefix
    if (!id || reservedPrefixes.has(id))
      return
    busy.value = true
    try {
      await customSetsReady
      if (!await commitCustomSet(id, draft)) {
        if (draft)
          pending.value = undefined
        error.value = 'conflict'
        return
      }
      if (!draft) {
        for (const list of [excludedCollectionIds, favoritedCollectionIds, recentCollectionIds])
          list.value = list.value.filter(key => key !== id)
      }
      for (const list of [bags, recentIconIds]) {
        list.value = list.value.filter((key) => {
          const [prefix, icon] = key.split(':')
          return prefix !== id || Boolean(draft && Object.hasOwn(visible.value, icon))
        })
      }
      syncCustomSet(id)
      pending.value = undefined
      if (draft)
        onImported?.()
    }
    catch {
      error.value = 'storage'
    }
    finally {
      busy.value = false
    }
  }

  return computed(() => ({
    importPreview: preview.value,
    importError: error.value,
    importBusy: busy.value,
    pickFile: readFile,
    cancelImport: () => {
      pending.value = undefined
      error.value = ''
    },
    saveImport: () => void save(),
    removeImport: (id: string) => void save(id),
  }))
}
