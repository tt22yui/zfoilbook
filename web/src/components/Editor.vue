<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Vditor from 'vditor'
import {
  bindEditor,
  commit,
  hasPendingEdit,
  onEditorInput,
  removeTag,
  resolvedTheme,
  selectTag,
  state,
  toast,
  addTag,
  type EditorApi,
} from '../state'
import { api as http } from '../api'
import { renderDoc } from '../lib/markdown'
import { fullTime, words } from '../lib/utils'
import { insertImage, runAction, type MdAction, type TableSize } from './editor/commands'

const mountRef = ref<HTMLElement | null>(null)
const tagInput = ref('')
const tagInputRef = ref<HTMLInputElement | null>(null)
const imgPickRef = ref<HTMLInputElement | null>(null)

let vd: Vditor | null = null
let ready = false
let savedImgRange: Range | null = null

const showEditor = computed(() => state.view === 'editor' && !!state.note)
const currentDir = computed(() => {
  const n = state.note
  if (!n) return ''
  return n.dir || state.prefs.dir || 'inbox'
})
const metaCreated = computed(() => (state.note ? fullTime(state.note.created) : '—'))
const metaWords = computed(() => (state.note ? words(state.note.content) : 0))
const previewHTML = computed(() => renderDoc(state.note?.content || ''))

function themePair(t: 'dark' | 'light'): ['dark' | 'classic', string] {
  return t === 'dark' ? ['dark', 'dark'] : ['classic', 'light']
}

function applyTheme() {
  if (!vd || !ready) return
  const [theme, contentTheme] = themePair(resolvedTheme())
  vd.setTheme(theme, contentTheme)
}

function loadNote() {
  if (!vd || !ready) return
  const md = state.note?.content || ''
  vd.setValue(md, true)
  // Lute 回写会做规范化（折叠空行、补末尾换行等）：把规范化后的文本当作当前基线，
  // 避免「刚打开就被判定为有未保存改动」。真正保存时写的是 getValue()。
  if (state.note) {
    const norm = vd.getValue()
    if (state.note.content !== norm) state.note.content = norm
  }
}

const api: EditorApi = {
  getValue() {
    if (vd && ready) {
      try {
        return vd.getValue()
      } catch {
        return state.note?.content || ''
      }
    }
    return state.note?.content || ''
  },
  setValue(v: string) {
    if (vd && ready) vd.setValue(v, true)
  },
  focus() {
    if (vd && ready) vd.focus()
  },
  runAction(kind: string, arg?: TableSize) {
    // 图片按钮：不再插占位地址，直接唤系统相册/文件选择器，选完即上传插入
    if (kind === 'image') {
      openImagePicker()
      return
    }
    if (vd && ready) runAction(vd, kind as MdAction, arg)
  },
  setTheme(t) {
    if (!vd || !ready) return
    const [theme, contentTheme] = themePair(t)
    vd.setTheme(theme, contentTheme)
  },
}

function onEditorFocusOut(e: FocusEvent) {
  if (!ready || !state.note || state.preview) return
  const root = mountRef.value
  if (!root) return
  const next = e.relatedTarget as Node | null
  if (next && root.contains(next)) return
  // 光标离开编辑器即落盘一次（不等切窗口/切后台）
  if (state.dirty || hasPendingEdit()) void commit()
}

onMounted(() => {
  bindEditor(api)
  if (!mountRef.value) return
  mountRef.value.addEventListener('focusout', onEditorFocusOut)
  const theme = resolvedTheme()
  const [vdTheme, contentTheme] = themePair(theme)
  vd = new Vditor(mountRef.value, {
    mode: 'ir',
    cdn: '/vditor',
    value: state.note?.content || '',
    placeholder: '第一行是标题，往下写正文。',
    lang: 'zh_CN',
    icon: 'ant',
    theme: vdTheme,
    cache: { enable: false },
    toolbar: [],
    counter: { enable: false },
    height: 'auto',
    minHeight: 0,
    undoDelay: 800,
    preview: {
      delay: 200,
      maxWidth: 800,
      mode: 'editor',
      // 高亮 / 数学 / 图表等按需加载全部关掉（静态资源离线化，禁 CDN）
      hljs: { enable: false, style: 'github' },
      math: { engine: 'KaTeX', inlineDigit: false, macros: {} },
      markdown: {
        autoSpace: false,
        callout: false,
        gfmAutoLink: true,
        codeBlockPreview: false,
        fixTermTypo: false,
        footnotes: true,
        imageCaption: false,
        linkBase: '',
        linkPrefix: '',
        listStyle: false,
        mark: false,
        mathBlockPreview: false,
        paragraphBeginningSpace: false,
        sanitize: true,
        sub: false,
        sup: false,
        toc: false,
      },
      theme: { current: contentTheme, path: '/vditor/dist/css/content-theme' },
      actions: [],
    },
    link: { isOpen: false },
    image: { isPreview: true },
    hint: { parse: true, delay: 200, emoji: {}, emojiPath: '/vditor/dist/images/emoji', extend: [] },
    upload: {
      url: '/api/upload',
      fieldName: 'file',
      accept: 'image/*',
      max: 20 * 1024 * 1024,
      multiple: true,
      filename: (name: string) => name.replace(/[\\/:*?"<>|]/g, '') || 'image',
    },
    outline: { enable: false, position: 'left' },
    resize: { enable: false },
    input: (value: string) => {
      onEditorInput(value)
    },
    keydown: (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey
      if (!mod || e.altKey) return
      const k = e.key.toLowerCase()
      if (k === 'b') {
        e.preventDefault()
        if (vd) runAction(vd, 'bold')
      } else if (k === 'i') {
        e.preventDefault()
        if (vd) runAction(vd, 'italic')
      } else if (k === 'z' && !e.shiftKey) {
        // Vditor 的撤销快照按 undoDelay 防抖入栈：输入后立刻 Ctrl+Z 时，最新一次编辑
        // 还没入栈，撤销会连同上一次编辑一起回退（多撤一次）。这里先把当前状态
        // 强制压栈，再交给 Vditor 自己做撤销。
        if (vd && ready) {
          try {
            vd.vditor.undo?.addToUndoStack(vd.vditor)
          } catch {
            /* ignore */
          }
        }
      }
    },
    after: () => {
      ready = true
      applyTheme()
      loadNote()
      if (state.note && !state.preview) {
        setTimeout(() => {
          if (!state.preview && state.note) vd?.focus()
        }, 30)
      }
    },
  })
})

watch(
  () => state.docVersion,
  () => {
    if (!ready) return
    loadNote()
  }
)

onBeforeUnmount(() => {
  mountRef.value?.removeEventListener('focusout', onEditorFocusOut)
  bindEditor(null)
  ready = false
  if (vd) {
    vd.destroy()
    vd = null
  }
})

function onPreviewClick(e: MouseEvent) {
  const t = (e.target as HTMLElement).closest('.md-tag') as HTMLElement | null
  if (!t) return
  e.preventDefault()
  const tag = t.dataset.tag || ''
  if (!tag) return
  state.view = 'editor'
  selectTag(tag)
  toast('按标签筛选：#' + tag)
}

function onTagKey(e: KeyboardEvent) {
  const input = tagInputRef.value
  if (e.key === 'Enter') {
    e.preventDefault()
    const v = tagInput.value.trim()
    if (!v) return
    addTag(v)
    tagInput.value = ''
    nextTick(() => tagInputRef.value?.focus())
    return
  }
  if (e.key === 'Backspace' && !tagInput.value) {
    const n = state.note
    if (n && n.tags.length) {
      removeTag(n.tags[n.tags.length - 1])
      nextTick(() => tagInputRef.value?.focus())
    }
  }
}

function pickDir() {
  if (!state.note) return
  state.dirPopOpen = true
}

function openImagePicker() {
  if (!vd || !ready || !state.note) return
  savedImgRange = null
  const el = mountRef.value?.querySelector('.vditor-ir pre.vditor-reset') as HTMLElement | null
  const sel = window.getSelection()
  if (el && sel && sel.rangeCount > 0) {
    const r = sel.getRangeAt(0)
    if (el.contains(r.commonAncestorContainer)) savedImgRange = r.cloneRange()
  }
  imgPickRef.value?.click()
}

function altFromFileName(name: string): string {
  return (name || '').replace(/\.[^.\\/]+$/, '').replace(/[[\]\r\n]/g, ' ').trim() || '图片'
}

async function onPickImages(e: Event) {
  const input = e.target as HTMLInputElement
  const files = Array.from(input.files || [])
  input.value = ''
  if (!files.length || !vd || !ready) return
  // 文件选择器会夺走焦点：还原打开前的光标位置
  vd.focus()
  if (savedImgRange && savedImgRange.startContainer.isConnected) {
    const sel = window.getSelection()
    if (sel) {
      sel.removeAllRanges()
      sel.addRange(savedImgRange)
    }
  }
  savedImgRange = null
  let done = 0
  const errs: string[] = []
  for (const f of files) {
    try {
      const url = await http.uploadImage(f)
      if (insertImage(vd, url, altFromFileName(f.name))) done++
      else errs.push((f.name || '图片') + '：插入失败')
    } catch (err: any) {
      errs.push((f.name || '图片') + '：' + (err?.message || err))
    }
  }
  if (done) toast(`已插入 ${done} 张图片`)
  if (errs.length) toast('图片上传失败 · ' + errs[0])
}
</script>

<template>
  <div class="editor-wrap" id="editorWrap" :hidden="!showEditor">
    <input ref="imgPickRef" id="imgPick" type="file" accept="image/*" multiple hidden @change="onPickImages" />
    <div class="editor">
      <template v-if="state.note">
        <div class="meta-row">
          <button class="dir-pick" id="dirPick" title="移动到其他目录" @click.stop="pickDir">
            <svg class="i"><use href="#i-folder"></use></svg>
            <span>{{ currentDir }}</span>
            <svg class="i" style="width:10px;height:10px;opacity:.5"><use href="#i-chev"></use></svg>
          </button>
          <span class="sep">/</span>
          <span id="metaCreated">{{ metaCreated }}</span>
          <span class="sep">·</span>
          <span id="metaWords">{{ metaWords }} 字</span>
        </div>

        <div class="tag-editor" id="tagEditor">
          <span class="tag" v-for="t in state.note?.tags || []" :key="t">
            {{ t }}
            <button :aria-label="'移除标签 ' + t" @click="removeTag(t)">
              <svg class="i" style="width:11px;height:11px"><use href="#i-x"></use></svg>
            </button>
          </span>
          <input
            ref="tagInputRef"
            id="tagInput"
            v-model="tagInput"
            placeholder="添加标签"
            aria-label="添加标签"
            list="tagSuggest"
            @keydown="onTagKey"
          />
          <datalist id="tagSuggest">
            <option v-for="t in state.tags" :key="t.tag" :value="t.tag"></option>
          </datalist>
        </div>
      </template>

      <!-- 编辑器容器始终挂载：Vditor 实例只建一次，切笔记只换值 -->
      <div class="ed" id="edWrap" :hidden="state.preview">
        <div ref="mountRef" class="ed-vditor" id="edVditor"></div>
      </div>

      <div v-if="state.note" class="md" id="preview" :hidden="!state.preview" @click="onPreviewClick" v-html="previewHTML"></div>

      <div v-if="state.note" class="editor-hint">
        <span><kbd>Ctrl</kbd>+<kbd>K</kbd> 搜索</span>
        <span><kbd>Ctrl</kbd>+<kbd>E</kbd> 预览</span>
        <span><kbd>Ctrl</kbd>+<kbd>S</kbd> 立即保存</span>
        <span>图片按钮选图 / 粘贴截图 → attachments/</span>
      </div>
    </div>
  </div>
</template>
