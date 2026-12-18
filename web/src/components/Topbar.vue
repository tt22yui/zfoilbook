<script setup lang="ts">
import { computed } from 'vue'
import {
  backFromTrash,
  deleteCurrent,
  editor,
  newDraft,
  printNote,
  saveNow,
  state,
  toast,
  togglePreview,
} from '../state'
import EditorToolbar from './EditorToolbar.vue'
import type { MdAction, TableSize } from './editor/commands'

const hasNote = computed(() => state.view === 'editor' && !!state.note)
const showCrumb = computed(() => hasNote.value || state.view === 'trash')
const crumbPath = computed(() => {
  if (state.view === 'trash') return '回收站'
  const n = state.note
  if (!n) return ''
  return n.dir || state.prefs.dir || 'inbox'
})
const saveTitle = computed(() => `每 ${state.prefs.autosaveMin} 分钟自动保存，光标离开编辑器时立即保存`)

// 保存按钮文案随状态切换；宽度由 CSS min-width 固定，避免顶栏工具条左右跳
const saveLabel = computed(() => {
  switch (state.saveState) {
    case 'dirty':
      return '保存'
    case 'saving':
      return '保存中…'
    case 'empty':
      return '空笔记'
    default:
      return '已保存'
  }
})
const saveTip = computed(() => {
  if (state.saveState === 'dirty') return '有未保存改动，点击立即保存'
  if (state.saveState === 'saving') return '正在保存…'
  if (state.saveState === 'empty') return '空笔记 · 不会保存'
  return `${state.saveText}，点击可手动保存；${saveTitle.value}`
})

function onNew() {
  newDraft().catch((e: any) => toast('新建失败：' + (e?.message || e)))
}

function onAction(kind: MdAction, arg?: TableSize) {
  editor()?.runAction(kind, arg)
}

function onSave() {
  void saveNow()
}

function onDelete() {
  void deleteCurrent()
}

function onTogglePreview() {
  void togglePreview()
}

function onPrint() {
  void printNote()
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

    <button
      v-if="hasNote"
      type="button"
      class="save-btn"
      id="saveState"
      :data-state="state.saveState"
      :title="saveTip"
      :aria-label="saveTip"
      aria-live="polite"
      @mousedown.prevent
      @click="onSave"
    >
      <svg class="ic-saved" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.2 4.2L19 6.8"></path></svg>
      <span class="spin" aria-hidden="true"></span>
      <span id="saveText">{{ saveLabel }}</span>
    </button>

    <div class="actions" id="actions">
      <button class="icon-btn topbar-new" id="newBtnTop" title="新建笔记（N）" aria-label="新建笔记" @click="onNew">
        <svg class="i"><use href="#i-plus"></use></svg>
      </button>
      <span id="noteActions" :hidden="!hasNote">
        <button class="icon-btn" id="printBtn" title="打印" aria-label="打印" @click="onPrint">
          <svg class="i"><use href="#i-print"></use></svg>
        </button>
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
