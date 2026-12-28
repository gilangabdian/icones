import { describe, expect, it } from 'vitest'
import { getBagShareUrl, parseBagHash } from '../src/utils/bag'

describe('bag share link', () => {
  it('round-trips the icon ids', () => {
    const ids = ['mdi:home', 'carbon:add']
    const url = new URL(getBagShareUrl(ids, 'https://icones.js.org')!)
    expect(url.pathname).toBe('/bag')
    expect(parseBagHash(url.hash)).toEqual(ids)
  })

  it('drops invalid and duplicate ids', () => {
    expect(parseBagHash('#mdi:home,,bad,mdi:home,%3Cscript%3E,carbon:add')).toEqual(['mdi:home', 'carbon:add'])
  })

  it('excludes local IDs from incoming and outgoing links', () => {
    const origin = 'https://icones.js.org'
    expect(getBagShareUrl(['studio:private'], origin)).toBeUndefined()
    expect(getBagShareUrl(['mdi:home', 'studio:private'], origin)).toBe(`${origin}/bag#mdi:home`)
    expect(parseBagHash('#studio:private,mdi:home')).toEqual(['mdi:home'])
  })

  it('reads encoded hashes', () => {
    expect(parseBagHash('#mdi%3Ahome%2Ccarbon%3Aadd')).toEqual(['mdi:home', 'carbon:add'])
  })
})
