import type { CustomSet } from '../data/custom'
import Dexie from 'dexie'

export interface PendingImport {
  set: CustomSet
  revision?: string
}

type StoredSet = CustomSet & { revision?: string }

// Separate from the disposable offline cache.
const db = new Dexie('icones-custom')
db.version(1).stores({ sets: 'data.prefix' })
const customSets = db.table<StoredSet, string>('sets')
export const localSets = new Map<string, StoredSet>()

// Older imports have no revision until their first replacement.
function revision(set?: StoredSet) {
  return set && (set.revision ?? JSON.stringify(set))
}

export async function previewCustomSet(set: CustomSet): Promise<PendingImport> {
  const current = await customSets.get(set.data.prefix)
  return {
    set,
    revision: revision(current),
  }
}

export async function commitCustomSet(id: string, pending?: PendingImport) {
  // Compare against the import preview or the collection shown in the delete dialog.
  const expected = pending
    ? pending.revision
    : revision(localSets.get(id))
  const stored = pending && {
    ...pending.set,
    revision: crypto.getRandomValues(new Uint32Array(4)).join('-'),
  }
  const committed = await db.transaction('rw', customSets, async () => {
    if (revision(await customSets.get(id)) !== expected)
      return false
    if (stored)
      await customSets.put(stored)
    else
      await customSets.delete(id)
    return true
  })
  if (!committed)
    return false
  if (stored)
    localSets.set(id, stored)
  else
    localSets.delete(id)
  return true
}

export async function restoreCustomSets() {
  for (const set of await customSets.toArray())
    localSets.set(set.data.prefix, set)
}
