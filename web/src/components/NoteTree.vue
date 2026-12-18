<script setup lang="ts">
import { computed } from 'vue'
import { moveDirTo, moveNoteTo, newDraft, openNote, openNoteCtx, selectDir, state, toast, toggleDir } from '../state'
import type { NoteMeta, TreeNode } from '../types'
import { when } from '../lib/utils'
import { drag, resetDrag } from '../lib/drag'

const props = withDefaults(defineProps<{ nodes: TreeNode[]; depth?: number }>(), { depth: 0 })

const reorderable = computed(() => !state.prefs.tag && !state.railSearch.trim())

function isOpen(node: TreeNode): boolean {
  return !state.prefs.collapsed[node.path]
}

function dirSelected(path: string): boolean {
  return state.prefs.dir === path && !state.selected && state.view !== 'trash'
}

function createIn(path: string) {
  void newDraft(path)
}

function openRow(id: string) {
  state.railOpen = false
  openNote(id).catch((e: any) => toast('打开失败：' + (e?.message || e)))
}

function isRootPath(p: string): boolean {
  return p === 'inbox' || p === 'notes'
}

function parentOf(p: string): string {
  const i = p.lastIndexOf('/')
  return i < 0 ? '' : p.slice(0, i)
}

/* ---------------- 拖拽源 ---------------- */

function onNoteDragStart(e: DragEvent, n: NoteMeta, dir: string, i: number) {
  if (!reorderable.value) {
    e.preventDefault()
    return
  }
  drag.kind = 'note'
  drag.id = n.id
  drag.from = dir
  drag.index = i
  drag.active = true
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', n.id)
  }
}

function onDirDragStart(e: DragEvent, node: TreeNode, i: number) {
  if (!reorderable.value || isRootPath(node.path)) {
    e.preventDefault()
    return
  }
  drag.kind = 'dir'
  drag.id = node.path
  drag.from = parentOf(node.path)
  drag.index = i
  drag.active = true
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', node.path)
  }
}

function onDragEnd() {
  resetDrag()
}

/* ---------------- 拖拽经过 ---------------- */

function onNoteDragOver(e: DragEvent, n: NoteMeta, dir: string, i: number) {
  if (!drag.kind || !reorderable.value) return
  e.preventDefault()
  e.stopPropagation()
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  const pos = e.clientY < r.top + r.height / 2 ? 'before' : 'after'
  drag.overKey = 'n:' + n.id
  drag.overPos = pos
  drag.target = { dir, index: pos === 'before' ? i : i + 1 }
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
}

function onDirDragOver(e: DragEvent, node: TreeNode, i: number) {
  if (!drag.kind || !reorderable.value) return
  // 目录不能拖到自己或自己的子孙上
  if (drag.kind === 'dir' && (node.path === drag.id || node.path.startsWith(drag.id + '/'))) return
  e.preventDefault()
  e.stopPropagation()
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  const rel = (e.clientY - r.top) / r.height
  const root = isRootPath(node.path)
  if (drag.kind === 'note' || root || (rel >= 0.3 && rel <= 0.7)) {
    // 放进该目录顶部
    drag.overKey = 'd:' + node.path
    drag.overPos = 'into'
    drag.target = { dir: node.path, index: 0 }
  } else {
    // 目录在同一父级里前后插入（重排或跨父移动）
    const parent = parentOf(node.path)
    if (!parent) return
    const pos = rel < 0.3 ? 'before' : 'after'
    drag.overKey = 'd:' + node.path
    drag.overPos = pos
    drag.target = { dir: parent, index: pos === 'before' ? i : i + 1 }
  }
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
}

function onEmptyDragOver(e: DragEvent, node: TreeNode) {
  if (!drag.kind || !reorderable.value) return
  if (drag.kind === 'dir' && (node.path === drag.id || node.path.startsWith(drag.id + '/'))) return
  e.preventDefault()
  e.stopPropagation()
  drag.overKey = 'e:' + node.path
  drag.overPos = 'into'
  drag.target = { dir: node.path, index: 0 }
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
}

/* ---------------- 放下 ---------------- */

function onDrop(e: DragEvent) {
  if (!drag.kind || !drag.target) return
  e.preventDefault()
  e.stopPropagation()
  const kind = drag.kind
  const id = drag.id
  const from = drag.from
  const orig = drag.index
  const t = { ...drag.target }
  // 同容器内插入：目标下标是「移除自身前」算的，需要按移除后调整
  let idx = t.index
  if (t.dir === from && orig >= 0 && orig < idx) idx--
  resetDrag()
  if (t.dir === from && idx === orig) return
  if (kind === 'note') void moveNoteTo(id, t.dir, idx)
  else void moveDirTo(id, t.dir, idx)
}
</script>

<template>
  <template v-for="(node, di) in props.nodes" :key="node.path">
    <div
      class="tree-row tree-dir"
      :class="{
        'is-open': isOpen(node),
        'is-dragging': drag.active && drag.kind === 'dir' && drag.id === node.path,
        'drop-before': drag.overKey === 'd:' + node.path && drag.overPos === 'before',
        'drop-after': drag.overKey === 'd:' + node.path && drag.overPos === 'after',
        'drop-into': drag.overKey === 'd:' + node.path && drag.overPos === 'into',
      }"
      :data-dir="node.path"
      :draggable="reorderable && !isRootPath(node.path) ? 'true' : undefined"
      :style="'--d:' + props.depth"
      :aria-selected="dirSelected(node.path) ? 'true' : 'false'"
      @click="selectDir(node.path)"
      @dragstart="onDirDragStart($event, node, di)"
      @dragover="onDirDragOver($event, node, di)"
      @drop="onDrop"
      @dragend="onDragEnd"
    >
      <button
        class="caret"
        :aria-expanded="isOpen(node) ? 'true' : 'false'"
        :aria-label="isOpen(node) ? '折叠' : '展开'"
        @click.stop="toggleDir(node.path)"
      >
        <svg><use href="#i-chev"></use></svg>
      </button>
      <svg class="ficon"><use :href="'#i-' + (isOpen(node) ? 'folder-open' : 'folder')"></use></svg>
      <span class="tname">{{ node.name }}</span>
      <span class="count">{{ node.total }}</span>
      <button
        class="row-add"
        title="在此新建笔记"
        :aria-label="'在 ' + node.path + ' 中新建'"
        @click.stop="createIn(node.path)"
      >
        <svg class="i" style="width:13px;height:13px"><use href="#i-plus"></use></svg>
      </button>
    </div>

    <template v-if="isOpen(node)">
      <button
        v-for="(n, ni) in node.notes"
        :key="n.id"
        class="tree-row tree-note"
        :class="{
          'is-dragging': drag.active && drag.kind === 'note' && drag.id === n.id,
          'drop-before': drag.overKey === 'n:' + n.id && drag.overPos === 'before',
          'drop-after': drag.overKey === 'n:' + n.id && drag.overPos === 'after',
        }"
        :data-id="n.id"
        :draggable="reorderable ? 'true' : undefined"
        :style="'--d:' + (props.depth + 1)"
        :aria-current="state.selected === n.id ? 'true' : undefined"
        @click="openRow(n.id)"
        @contextmenu.prevent.stop="openNoteCtx($event, n, node.path)"
        @dragstart="onNoteDragStart($event, n, node.path, ni)"
        @dragover="onNoteDragOver($event, n, node.path, ni)"
        @drop="onDrop"
        @dragend="onDragEnd"
      >
        <svg class="nicon"><use href="#i-file"></use></svg>
        <span class="tname" :class="{ empty: !n.title || n.title === '无标题' }">{{ n.title || '无标题' }}</span>
        <span class="ttime">{{ when(n.updated) }}</span>
      </button>

      <NoteTree v-if="node.dirs.length" :nodes="node.dirs" :depth="props.depth + 1" />

      <div
        v-if="!node.notes.length && !node.dirs.length"
        class="tree-empty"
        :class="{ 'drop-into': drag.overKey === 'e:' + node.path }"
        :style="'padding-left:' + (16 + (props.depth + 1) * 14) + 'px'"
        @dragover="onEmptyDragOver($event, node)"
        @drop="onDrop"
      >
        空目录
      </div>
    </template>
  </template>
</template>
