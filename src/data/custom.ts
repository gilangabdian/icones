import type { IconifyJSON } from 'iconify-icon'
import { parseIconSet } from '@iconify/utils/lib/icon-set/parse'
import { validateIconSet } from '@iconify/utils/lib/icon-set/validate'
import { matchIconName } from '@iconify/utils/lib/icon/name'
import { buildIcon, getIcon } from 'iconify-icon'

export interface CustomSet {
  name: string
  fileSize?: number
  data: IconifyJSON
}

function check(condition: unknown): asserts condition {
  if (!condition)
    throw new Error('invalid')
}

export function isCustomIconName(value: unknown): value is string {
  return typeof value === 'string' && /^\w+(?:-\w+)*$/.test(value) && !(value in Object.prototype)
}

const elements = new Set('path g circle rect ellipse line polygon polyline defs linearGradient radialGradient stop clipPath mask'.split(' '))
const attributes = new Set('id d points x y x1 y1 x2 y2 width height cx cy r rx ry fx fy transform fill stroke opacity fill-opacity stroke-opacity fill-rule clip-rule stroke-width stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset vector-effect clip-path mask maskUnits maskContentUnits clipPathUnits gradientUnits gradientTransform offset stop-color stop-opacity color'.split(' '))

// Rebuild only static geometry. Never pass the original markup to an HTML sink or code generator.
export function cleanBody(body: string) {
  check(!body.includes('<!') && !body.includes('<?'))
  const root = new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`, 'image/svg+xml').documentElement
  check(root.tagName === 'svg' && root.children.length)
  function serialize(node: Element, depth: number): string {
    check(depth < 40 && elements.has(node.tagName))
    const attrs = Array.from(node.attributes, ({ name, value }) => {
      check(attributes.has(name) && /^[\w\s.,#%()+-]+$/.test(value))
      if (name === 'id')
        check(/^[\w.-]+$/.test(value))
      if (/url\s*\(/i.test(value))
        check(/^url\(#[\w.-]+\)$/.test(value))
      return ` ${name}="${value}"`
    }).join('')
    const children = Array.from(node.children, child => serialize(child, depth + 1)).join('')
    return children
      ? `<${node.tagName}${attrs}>${children}</${node.tagName}>`
      : `<${node.tagName}${attrs}/>`
  }
  return Array.from(root.children, child => serialize(child, 0)).join('')
}

// Iconify resolves inherited visibility, dimensions, offsets and alias transforms.
export function visibleCustomIcons(data: IconifyJSON) {
  const icons: IconifyJSON['icons'] = {}
  parseIconSet(data, (name, icon) => {
    if (icon && !icon.hidden)
      icons[name] = icon
  })
  return icons
}

// Scope after alias resolution, so a base icon and its mirror can share a sprite.
// Imported markup uses double-quoted attributes and only local url(#...) references.
export function scopeCustomIcon(icon: IconifyJSON['icons'][string], scope: string) {
  if (!icon.body.includes(' id="') && !icon.body.includes('url(#'))
    return icon
  const body = icon.body.replaceAll(' id="', ` id="${scope}`).replaceAll('url(#', `url(#${scope}`)
  return { ...icon, body }
}

// Iconify's global registry cannot remove icons. Keep imports replaceable by prefix.
export const customIcons = new Map<string, IconifyJSON['icons']>()

export function lookupIcon(id: string) {
  const colon = id.indexOf(':')
  const icons = customIcons.get(id.slice(0, colon))
  if (!icons)
    return getIcon(id)
  const name = id.slice(colon + 1)
  return Object.hasOwn(icons, name)
    ? icons[name]
    : null
}

export function customIconSet(data: IconifyJSON): IconifyJSON {
  const icons = visibleCustomIcons(data)
  for (const [name, icon] of Object.entries(icons))
    icons[name] = scopeCustomIcon(icon, `ic_${data.prefix}_${name}_`)
  return { prefix: data.prefix, icons }
}

// The sketch index reads only concrete SVG geometry, without Iconify transforms.
export function customSketchSet(data: IconifyJSON): IconifyJSON {
  const resolved = customIconSet(data)
  for (const [name, icon] of Object.entries(resolved.icons)) {
    const { body, viewBox: [left, top, width, height] } = buildIcon(icon)
    resolved.icons[name] = { body, left, top, width, height }
  }
  return resolved
}

// Iconify constructs a complete ancestry list for every alias during validation.
// Bound the walk before calling it, including for cycles and previously saved sets.
export function hasBoundedAliases(aliases: unknown): boolean {
  if (!aliases || typeof aliases !== 'object')
    return true
  const entries = aliases as Record<string, unknown>
  for (let name of Object.keys(entries)) {
    let depth = 0
    while (Object.hasOwn(entries, name)) {
      if (++depth > 32)
        return false
      const entry = entries[name]
      if (!entry || typeof entry !== 'object' || !('parent' in entry) || typeof entry.parent !== 'string')
        return false
      name = entry.parent
    }
  }
  return true
}

export function validateCustomSet(text: string, reserved: Set<string>): CustomSet {
  const input = JSON.parse(text)
  if (!hasBoundedAliases(input?.aliases))
    throw new Error('aliases')
  const source = validateIconSet(input)
  check(matchIconName.test(source.prefix) && !(source.prefix in Object.prototype) && !source.provider && !Array.isArray(source.icons))
  if (reserved.has(source.prefix))
    throw new Error('reserved')

  const { prefix, icons, aliases, categories } = source
  check(Object.keys(icons).every(isCustomIconName))
  for (const [id, alias] of Object.entries(aliases ?? {}))
    check(isCustomIconName(id) && !icons[id] && isCustomIconName(alias.parent) && !('body' in alias))
  for (const item of [
    source,
    ...Object.values(icons),
    ...Object.values(aliases ?? {}),
  ]) {
    for (const value of [item.width, item.height])
      check(value === undefined || (Number.isFinite(value) && value > 0))
    check([
      item.left,
      item.top,
      'rotate' in item
        ? item.rotate
        : undefined,
    ].every(n => n === undefined || Number.isFinite(n)))
  }
  if (categories) {
    check(typeof categories === 'object' && !Array.isArray(categories))
    for (const [key, names] of Object.entries(categories)) {
      check(!(key in Object.prototype) && !/[<>{}]/.test(key))
      check(Array.isArray(names) && names.every(id => isCustomIconName(id) && (icons[id] || aliases?.[id])))
    }
  }
  const name = source.info?.name?.trim() || prefix
  check(name.length <= 120 && !/[<>{}]/.test(name) && !name.includes('--') && !name.includes('*/'))
  const data: IconifyJSON = { prefix, icons }
  if (aliases)
    data.aliases = aliases
  for (const key of ['width', 'height', 'left', 'top'] as const) {
    if (source[key] !== undefined)
      data[key] = source[key]
  }
  const visible = visibleCustomIcons(data)
  check(Object.keys(visible).length)
  if (categories) {
    data.categories = Object.fromEntries(Object.entries(categories)
      .map(([key, names]) => [
        key,
        names.filter(id => visible[id]),
      ] as const)
      .filter(([, names]) => names.length))
  }
  return { name, data }
}

export function parseCustomSet(text: string, reserved: Set<string>): CustomSet {
  const set = validateCustomSet(text, reserved)
  for (const icon of Object.values(set.data.icons))
    icon.body = cleanBody(icon.body)
  return set
}
