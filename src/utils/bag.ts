import { isBundledIcon } from '../data/bundled'

/**
 * Read the icon ids from the hash of a shared bag link, like `#mdi:home,carbon:add`.
 * The hash is not sent to the server.
 */
export function parseBagHash(hash: string): string[] {
  let text = hash.replace(/^#/, '')
  try {
    text = decodeURIComponent(text)
  }
  catch {}
  const ids = text
    .split(',')
    .map(id => id.trim())
    .filter(isBundledIcon)
  return Array.from(new Set(ids))
}

export function getBagShareUrl(ids: string[], origin: string) {
  const shared = ids.filter(isBundledIcon)
  return shared.length
    ? `${origin}/bag#${shared.join(',')}`
    : undefined
}
