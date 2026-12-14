<script setup lang="ts">
import { computed } from 'vue'
import {
  backFromTrash,
  deleteCurrent,
  editor,
  newDraft,
  state,
  toast,
  togglePreview,
} from '../state'
import { dirOf } from '../lib/utils'
import EditorToolbar from './EditorToolbar.vue'
import type { MdAction } from './editor/commands'

const hasNote = computed(() => state.view === 'editor' && !!state.note)
const showCrumb = computed(() => hasNote.value || state.view === 'trash')
const crumbPath = computed(() => {
  if (state.view === 'trash') return '回收站'
  const n = state.note
  if (!n) return ''
  return n.draft ? n.dir || state.prefs.dir || 'inbox' : dirOf(n.id)
})
const saveTitle = computed(() => `每 ${state.prefs.autosaveMin} 分钟自动保存，离开本页时立即保存`)

function onNew() {
  newDraft().catch((e: any) => toast('新建失败：' + (e?.message || e)))
}

function onAction(kind: MdAction) {
  editor()?.runAction(kind)
}

function onDelete() {
  void deleteCurrent()
}

function onTogglePreview() {
  void togglePreview()
}

function toggleRail() {
  state.railOpen = !state.railOpen
}
</script>

<template>
  <header class="topbar" id="topbar">
    <button class="icon-btn" id="railToggle" aria-label="打开目录" @click="toggleRail">
      <svg class="i"><use href="#i-menu"></use></svg>
    </button>

    <div class="crumb" id="crumb" :hidden="!showCrumb">
      <span class="dot"></span>
      <span id="crumbPath">{{ crumbPath }}</span>
    </div>
    <div class="grow"></div>

    <EditorToolbar :hidden="!hasNote || state.preview" @action="onAction" />

    <div class="grow"></div>

    <div class="save-state" id="saveState" v-if="hasNote" :data-state="state.saveState" :title="saveTitle" aria-live="polite">
      <span class="dot"></span><span id="saveText">{{ state.saveText }}</span>
    </div>

    <div class="actions" id="actions">
      <button class="icon-btn topbar-new" id="newBtnTop" title="新建笔记（N）" aria-label="新建笔记" @click="onNew">
        <svg class="i"><use href="#i-plus"></use></svg>
      </button>
      <span id="noteActions" :hidden="!hasNote">
        <button class="icon-btn" id="previewBtn" title="预览 / 编辑（Ctrl+E）" aria-label="预览切换" @click="onTogglePreview">
          <svg class="i"><use :href="'#i-' + (state.preview ? 'edit' : 'eye')"></use></svg>
        </button>
        <button class="icon-btn" id="deleteBtn" title="移入回收站" aria-label="移入回收站" @click="onDelete">
          <svg class="i"><use href="#i-trash"></use></svg>
        </button>
      </span>
      <button class="back-btn" id="trashBack" aria-label="返回笔记" @click="backFromTrash()">
        <svg class="i" style="width: 12px; height: 12px; transform: rotate(90deg)"><use href="#i-chev"></use></svg>
        返回笔记
      </button>
    </div>
  </header>
</template>
