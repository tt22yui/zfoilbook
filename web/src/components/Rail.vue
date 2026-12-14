<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import {
  allDirPaths,
  createDir,
  foldAll,
  newDraft,
  openDirInput,
  refreshTree,
  state,
  toast,
  toggleTag,
} from '../state'
import NoteTree from './NoteTree.vue'

const showDirInput = ref(false)
const dirName = ref('')
const dirInputRef = ref<HTMLInputElement | null>(null)

const anyOpen = computed(() => allDirPaths(state.roots).some((p) => !state.prefs.collapsed[p]))

watch(
  () => state.dirInputNonce,
  () => {
    showDirInput.value = true
    dirName.value = ''
    nextTick(() => dirInputRef.value?.focus())
  }
)

function onSearch() {
  refreshTree().catch(() => {})
}

function onNew() {
  newDraft().catch((e: any) => toast('新建失败：' + (e?.message || e)))
}

function startDirInput() {
  openDirInput()
}

function finishDir(ok: boolean) {
  if (!showDirInput.value) return
  const v = dirName.value.trim().replace(/^\/+|\/+$/g, '')
  showDirInput.value = false
  dirName.value = ''
  if (!ok || !v) return
  void createDir(v)
}

function toggleSettingsBtn() {
  state.settingsOpen = !state.settingsOpen
}
</script>

<template>
  <aside id="rail" aria-label="目录与笔记">
    <div class="rail-top">
      <div class="rail-brand">
        <svg class="brand-mark" viewBox="0 0 44 44" aria-hidden="true">
          <path d="M6 30 20 4h7L13 30z" fill="currentColor" opacity=".22" />
          <path d="M16 40 30 14h7L23 40z" fill="currentColor" opacity=".55" />
        </svg>
        <b>泽波笔记</b>
      </div>
      <span class="spacer"></span>
      <button
        class="icon-btn"
        id="setBtn"
        title="设置"
        aria-label="设置"
        :aria-expanded="state.settingsOpen ? 'true' : 'false'"
        @click.stop="toggleSettingsBtn"
      >
        <svg class="i"><use href="#i-gear"></use></svg>
      </button>
      <button class="icon-btn rail-close" title="收起" aria-label="收起目录" @click="state.railOpen = false">
        <svg class="i"><use href="#i-x"></use></svg>
      </button>
    </div>

    <div class="rail-search">
      <svg class="i"><use href="#i-search"></use></svg>
      <input
        id="railSearch"
        v-model="state.railSearch"
        type="search"
        placeholder="筛选笔记…"
        aria-label="筛选笔记"
        @input="onSearch"
      />
    </div>

    <div class="rail-new">
      <button class="new-btn" id="newBtn" @click="onNew">
        <svg class="i"><use href="#i-plus"></use></svg>
        新建笔记 <kbd>N</kbd>
      </button>
    </div>

    <div class="rail-scroll">
      <div class="tree-head">
        <span>目录</span>
        <span class="grow"></span>
        <button
          class="mini"
          id="foldAllBtn"
          :title="anyOpen ? '全部折叠 / 全部展开' : '全部折叠 / 全部展开'"
          :aria-label="anyOpen ? '全部折叠' : '全部展开'"
          :data-act="anyOpen ? 'fold' : 'unfold'"
          @click="foldAll()"
        >
          {{ anyOpen ? '收起' : '展开' }}
        </button>
        <button class="mini" id="newDirBtn" @click="startDirInput">
          <svg class="i" style="width:12px;height:12px"><use href="#i-plus"></use></svg>
          目录
        </button>
      </div>

      <div v-if="showDirInput" class="dir-input">
        <svg class="i"><use href="#i-folder"></use></svg>
        <input
          ref="dirInputRef"
          id="newDirInput"
          v-model="dirName"
          placeholder="目录名，可用 / 分层"
          aria-label="新目录名"
          @keydown.enter.prevent="finishDir(true)"
          @keydown.esc.prevent="finishDir(false)"
          @blur="finishDir(true)"
        />
      </div>

      <div id="tree">
        <NoteTree v-if="state.roots.length" :nodes="state.roots" :depth="0" />
        <div v-else class="tree-empty">还没有目录。点右上「+ 目录」建一个。</div>
      </div>
    </div>

    <div class="tag-sect">
      <div class="tree-head">
        <svg class="i" style="width:12px;height:12px"><use href="#i-tag"></use></svg>
        <span>标签</span>
      </div>
      <div class="tag-cloud" id="tagCloud">
        <template v-if="state.tags.length">
          <button
            v-for="t in state.tags"
            :key="t.tag"
            class="tag"
            :data-tag="t.tag"
            :aria-pressed="state.prefs.tag === t.tag ? 'true' : 'false'"
            @click="toggleTag(t.tag)"
          >
            {{ t.tag }}<span class="n">{{ t.count }}</span>
          </button>
        </template>
        <span v-else style="font-size: 11px; color: var(--fg-mute)">暂无标签</span>
      </div>
    </div>
  </aside>
</template>
