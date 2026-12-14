<script setup lang="ts">
import { runToastAction, state } from '../state'
</script>

<template>
  <div id="toast" :class="{ show: state.toast.show }" role="status">
    <span>{{ state.toast.msg }}</span>
    <button v-if="state.toast.action" class="act" id="toastAct" @click="runToastAction">
      {{ state.toast.action }}
    </button>
  </div>
</template>
