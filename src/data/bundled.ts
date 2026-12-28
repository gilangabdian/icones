import info from './collections-info.json'

// A tab can receive local icon IDs before it has restored the corresponding set.
const prefixes = new Set(info.map(set => set.id))

export function isBundledIcon(id: string) {
  const colon = id.indexOf(':')
  return colon > 0 && prefixes.has(id.slice(0, colon)) && /^[a-z0-9-]+$/.test(id.slice(colon + 1))
}
