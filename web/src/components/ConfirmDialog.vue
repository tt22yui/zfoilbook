<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { closeConfirm, runConfirm, state } from '../state'

const yesRef = ref<HTMLButtonElement | null>(null)

watch(
  () => state.confirm.show,
  (show) => {
    if (!show) return
    setTimeout(() => yesRef.value?.focus(), 40)
  }
)

function onBackdrop(e: MouseEvent) {
  if (e.target === e.currentTarget) closeConfirm()
}

function onNo() {
  closeConfirm()
  nextTick()
}

function onYes() {
  runConfirm()
}
</script>

<template>
  <div
    class="overlay"
    id="confirm"
    :class="{ open: state.confirm.show }"
    role="dialog"
    aria-modal="true"
    aria-label="确认"
    @mousedown="onBackdrop"
  >
    <div class="sheet confirm">
      <p id="confirmText">{{ state.confirm.text || '确定吗？' }}</p>
      <div class="row">
        <button class="plain-btn" id="confirmNo" @click="onNo">取消</button>
        <button
          ref="yesRef"
          class="plain-btn"
          id="confirmYes"
          style="color: #fff; border-color: transparent; background: var(--danger)"
          @click="onYes"
        >
          {{ state.confirm.label || '删除' }}
        </button>
      </div>
    </div>
  </div>
</template>
