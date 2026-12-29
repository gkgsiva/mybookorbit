<script setup lang="ts">
import type { ManualText } from '../lib/manual'

defineProps<{ content: ManualText[] }>()
</script>

<template>
  <template v-for="(part, index) in content" :key="index">
    <strong v-if="part.bold" class="font-semibold text-foreground">{{ part.text }}</strong>
    <template v-else>{{ part.text }}</template>
  </template>
</template>
