<script setup lang="ts">
import type { IconifyIcon } from 'iconify-icon'
import type { PropType } from 'vue'
import {
  acquireIconSvg,
  buildCompiledIcon,
  createIconSvg,
  getCompiledIcon,
  mountIconIntoSlot,
  releaseIconSvg,
  requestIconLoad,
} from '../utils/icon-render'

const props = defineProps({
  icon: {
    type: [String, Object] as PropType<string | IconifyIcon>,
    required: true,
  },
  class: {
    type: String,
    default: '',
  },
  outerClass: {
    type: String,
    default: '',
  },
})

const el = ref<HTMLSpanElement>()
let cancelLoad: (() => void) | undefined
let currentSvg: SVGSVGElement | null = null
let currentIconName = ''

function cleanupSvg() {
  cancelLoad?.()
  cancelLoad = undefined
  if (currentSvg) {
    currentSvg.remove()
    if (currentIconName)
      releaseIconSvg(currentIconName, currentSvg)
    currentSvg = null
    currentIconName = ''
  }
}

function hydrate(name: string | IconifyIcon) {
  cleanupSvg()
  const node = el.value
  if (!node)
    return
  // Unsaved, sanitized icons must never enter the named icon cache or node pool.
  if (typeof name !== 'string') {
    const compiled = buildCompiledIcon(name)
    currentSvg = createIconSvg(compiled)
    if (currentSvg)
      mountIconIntoSlot(node, currentSvg, compiled.ratio)
    return
  }
  const compiled = getCompiledIcon(name)
  if (compiled) {
    const svg = acquireIconSvg(name, compiled)
    if (svg) {
      currentSvg = svg
      currentIconName = name
      mountIconIntoSlot(node, svg, compiled.ratio)
      return
    }
  }
  node.classList.add('ic-pending')
  node.style.removeProperty('--icon-ratio')
  cancelLoad = requestIconLoad(name, (loaded) => {
    if (!el.value || props.icon !== name)
      return
    const svg = acquireIconSvg(name, loaded)
    if (svg) {
      currentSvg = svg
      currentIconName = name
      mountIconIntoSlot(el.value, svg, loaded.ratio)
    }
  })
}

onMounted(() => {
  hydrate(props.icon)
})

watch(() => props.icon, (name) => {
  hydrate(name)
})

onBeforeUnmount(() => {
  cleanupSvg()
})
</script>

<template>
  <span
    ref="el"
    class="icon-container ic-slot"
    :class="[props.class, props.outerClass]"
  />
</template>

<style>
.icon-container {
  line-height: 1em !important;
  box-sizing: content-box;
}
</style>
