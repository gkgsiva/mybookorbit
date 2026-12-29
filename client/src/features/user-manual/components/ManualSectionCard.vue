<script setup lang="ts">
import { Info } from '@lucide/vue'
import type { ManualSection } from '../lib/manual'
import ManualRichText from './ManualRichText.vue'

defineProps<{ section: ManualSection }>()
</script>

<template>
  <section
    :id="section.id"
    :aria-labelledby="`${section.id}-title`"
    class="scroll-mt-4 space-y-3 rounded-lg border border-border bg-card p-4 text-sm leading-relaxed text-foreground shadow-xs md:p-6"
  >
    <h2 :id="`${section.id}-title`" class="text-lg font-semibold text-foreground">{{ section.title }}</h2>
    <template v-for="(block, index) in section.blocks" :key="index">
      <h3 v-if="block.kind === 'heading'" class="pt-2 text-sm font-semibold text-foreground"><ManualRichText :content="block.content" /></h3>
      <p v-else-if="block.kind === 'note'" class="flex gap-2 rounded-md border border-primary/30 bg-primary/8 px-3 py-2">
        <Info :size="16" class="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
        <span><ManualRichText :content="block.content" /></span>
      </p>
      <p v-else-if="block.kind === 'paragraph'"><ManualRichText :content="block.content" /></p>
      <ol v-else-if="block.kind === 'steps'" class="list-decimal space-y-1.5 ps-5">
        <li v-for="(item, itemIndex) in block.items" :key="itemIndex"><ManualRichText :content="item" /></li>
      </ol>
      <ul v-else-if="block.kind === 'bullets'" class="list-disc space-y-1.5 ps-5">
        <li v-for="(item, itemIndex) in block.items" :key="itemIndex"><ManualRichText :content="item" /></li>
      </ul>
    </template>
  </section>
</template>
