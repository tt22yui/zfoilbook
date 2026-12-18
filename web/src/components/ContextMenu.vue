<script setup lang="ts">
import { computed } from 'vue'
import { closeNoteCtx, deleteNoteById, duplicateNote, state } from '../state'

const pos = computed(() => {
  const m = state.ctxMenu
  const w = 160
  const h = 86
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768
  return {
    left: Math.max(6, Math.min(m.x, vw - w - 6)) + 'px',
    top: Math.max(6, Math.min(m.y, vh - h - 6)) + 'px',
  }
})

function onCopy() {
  const m = state.ctxMenu
  closeNoteCtx()
  void duplicateNote(m.id, m.dir)
}

function onDelete() {
  const m = state.ctxMenu
  closeNoteCtx()
  void deleteNoteById(m.id)
}
</script>

<template>
  <div
    v-if="state.ctxMenu.show"
    id="noteCtx"
    class="ctx-menu"
    role="menu"
    aria-label="笔记操作"
    :style="pos"
    @mousedown.prevent
    @contextmenu.prevent
  >
    <button class="ctx-item" role="menuitem" data-act="copy" @click="onCopy">
      <svg class="i"><use href="#i-copy"></use></svg>
      <span>复制</span>
    </button>
    <div class="ctx-sep"></div>
    <button class="ctx-item danger" role="menuitem" data-act="delete" @click="onDelete">
      <svg class="i"><use href="#i-trash"></use></svg>
      <span>删除</span>
    </button>
  </div>
</template>
