<script setup lang="ts">
import { newDraft, openNote, selectDir, state, toast, toggleDir } from '../state'
import type { TreeNode } from '../types'
import { when } from '../lib/utils'

const props = withDefaults(defineProps<{ nodes: TreeNode[]; depth?: number }>(), { depth: 0 })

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
</script>

<template>
  <template v-for="node in props.nodes" :key="node.path">
    <div
      class="tree-row tree-dir"
      :class="{ 'is-open': isOpen(node) }"
      :data-dir="node.path"
      :style="'--d:' + props.depth"
      :aria-selected="dirSelected(node.path) ? 'true' : 'false'"
      @click="selectDir(node.path)"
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
        v-for="n in node.notes"
        :key="n.id"
        class="tree-row tree-note"
        :data-id="n.id"
        :style="'--d:' + (props.depth + 1)"
        :aria-current="state.selected === n.id ? 'true' : undefined"
        @click="openRow(n.id)"
      >
        <svg class="nicon"><use href="#i-file"></use></svg>
        <span class="tname" :class="{ empty: !n.title || n.title === '无标题' }">{{ n.title || '无标题' }}</span>
        <span class="ttime">{{ when(n.updated) }}</span>
      </button>

      <NoteTree v-if="node.dirs.length" :nodes="node.dirs" :depth="props.depth + 1" />

      <div
        v-if="!node.notes.length && !node.dirs.length"
        class="tree-empty"
        :style="'padding-left:' + (16 + (props.depth + 1) * 14) + 'px'"
      >
        空目录
      </div>
    </template>
  </template>
</template>
