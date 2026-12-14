<script setup lang="ts">
import type { MdAction } from './editor/commands'

const emit = defineEmits<{ (e: 'action', kind: MdAction): void }>()

function fire(kind: MdAction) {
  emit('action', kind)
}
</script>

<template>
  <div class="md-tools" id="mdTools" aria-label="Markdown 工具">
    <button class="tb" data-md="bold" title="加粗（Ctrl+B）" aria-label="加粗" @mousedown.prevent @click="fire('bold')">
      <b>B</b>
    </button>
    <button class="tb" data-md="italic" title="斜体（Ctrl+I）" aria-label="斜体" @mousedown.prevent @click="fire('italic')">
      <i>I</i>
    </button>
    <button class="tb" data-md="head" title="标题（再点去掉）" aria-label="标题" @mousedown.prevent @click="fire('head')">
      <span class="tb-h">H</span>
    </button>
    <span class="tb-sep"></span>
    <button class="tb" data-md="quote" title="引用" aria-label="引用" @mousedown.prevent @click="fire('quote')">
      <svg class="i"><use href="#i-quote"></use></svg>
    </button>
    <button class="tb" data-md="ul" title="无序列表" aria-label="无序列表" @mousedown.prevent @click="fire('ul')">
      <svg class="i"><use href="#i-ul"></use></svg>
    </button>
    <button class="tb" data-md="ol" title="有序列表" aria-label="有序列表" @mousedown.prevent @click="fire('ol')">
      <span class="tb-mono">1.</span>
    </button>
    <button
      class="tb"
      data-md="code"
      title="代码（有选中且跨行则用代码块）"
      aria-label="代码"
      @mousedown.prevent
      @click="fire('code')"
    >
      <span class="tb-mono">&lt;/&gt;</span>
    </button>
    <span class="tb-sep"></span>
    <button class="tb" data-md="link" title="链接" aria-label="链接" @mousedown.prevent @click="fire('link')">
      <svg class="i"><use href="#i-link"></use></svg>
    </button>
    <button class="tb" data-md="image" title="图片" aria-label="图片" @mousedown.prevent @click="fire('image')">
      <svg class="i"><use href="#i-image"></use></svg>
    </button>
    <button class="tb" data-md="table" title="表格" aria-label="表格" @mousedown.prevent @click="fire('table')">
      <svg class="i"><use href="#i-table"></use></svg>
    </button>
  </div>
</template>
