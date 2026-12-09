<script setup lang="ts">
import { OUT_SIZES } from '@/lib/crop'

defineProps<{ disabled?: boolean }>()

/** Output side in px. */
const model = defineModel<number>({ required: true })
</script>

<template>
  <div class="size-select" role="radiogroup" aria-labelledby="size-label">
    <span id="size-label" class="size-label">Output size</span>
    <div class="segmented">
      <label v-for="s in OUT_SIZES" :key="s">
        <input type="radio" name="out-size" :value="s" :checked="model === s" :disabled="disabled" @change="model = s" />
        <span>{{ s }}</span>
      </label>
    </div>
  </div>
</template>
