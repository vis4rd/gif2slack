<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

const props = defineProps<{
  loading: boolean
  progress: { loaded: number; total: number } | null
  error: string | null
  notice: string | null
}>()

const emit = defineEmits<{
  'load-url': [url: string]
  'load-file': [file: File]
  cancel: []
}>()

const url = ref('')
const dragging = ref(false)

const percent = computed(() => {
  const p = props.progress
  return p && p.total > 0 ? ` ${Math.round((p.loaded / p.total) * 100)}%` : ''
})

function submit() {
  if (url.value.trim()) emit('load-url', url.value)
}

function pickFile(ev: Event) {
  const input = ev.target as HTMLInputElement
  const file = input.files?.[0]
  if (file) emit('load-file', file)
  input.value = '' // allow picking the same file again
}

// The whole page is a drop target (a missed drop would otherwise navigate away to the file),
// and pasting a copied GIF or link anywhere also works.
function onDragOver(ev: DragEvent) {
  ev.preventDefault()
  dragging.value = true
}
function onDragLeave(ev: DragEvent) {
  if (!ev.relatedTarget) dragging.value = false
}
function onDrop(ev: DragEvent) {
  ev.preventDefault()
  dragging.value = false
  const file = ev.dataTransfer?.files?.[0]
  if (file) {
    emit('load-file', file)
    return
  }
  // Dragging an image out of another page gives its link as text/uri-list
  const link = ev.dataTransfer?.getData('text/uri-list') || ev.dataTransfer?.getData('text/plain')
  if (link && /^https?:\/\//i.test(link.trim())) {
    url.value = link.trim().split('\n')[0]!
    submit()
  }
}
function onPaste(ev: ClipboardEvent) {
  if ((ev.target as HTMLElement | null)?.tagName === 'INPUT') return // normal typing/pasting
  const file = ev.clipboardData?.files?.[0]
  if (file) {
    ev.preventDefault()
    emit('load-file', file)
    return
  }
  const text = ev.clipboardData?.getData('text')?.trim()
  if (text && /^https?:\/\//i.test(text)) {
    ev.preventDefault()
    url.value = text
    submit()
  }
}

onMounted(() => {
  window.addEventListener('dragover', onDragOver)
  window.addEventListener('dragleave', onDragLeave)
  window.addEventListener('drop', onDrop)
  window.addEventListener('paste', onPaste)
})
onBeforeUnmount(() => {
  window.removeEventListener('dragover', onDragOver)
  window.removeEventListener('dragleave', onDragLeave)
  window.removeEventListener('drop', onDrop)
  window.removeEventListener('paste', onPaste)
})
</script>

<template>
  <section class="card" aria-labelledby="step1">
    <h2 id="step1"><span class="step">1</span> Pick a GIF</h2>

    <form class="row" @submit.prevent="submit">
      <input
        v-model="url"
        type="text"
        inputmode="url"
        autocomplete="off"
        spellcheck="false"
        placeholder="Paste a link: 7TV emote, Giphy, or any direct .gif address"
        aria-label="Link to a GIF"
      />
      <button type="submit" class="primary" :disabled="loading || !url.trim()">Load</button>
    </form>

    <label class="drop" :class="{ over: dragging }">
      <input type="file" accept="image/gif" @change="pickFile" />
      <span>…or drop a GIF file anywhere on this page, paste one, or <u>browse</u></span>
    </label>

    <p v-if="loading" class="status" role="status">
      Downloading…{{ percent }}
      <button type="button" class="link" @click="emit('cancel')">Cancel</button>
    </p>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-else-if="notice" class="hint">{{ notice }}</p>
  </section>
</template>
