<template>
  <div class="invoke-result">
    <!-- 结果头 -->
    <div class="invoke-result__header">
      <!-- 左：状态 + 耗时 + msg -->
      <div class="invoke-result__left">
        <span v-if="invokeError" class="invoke-result__badge invoke-result__badge--error">✗ 失败</span>
        <template v-else-if="parsedResult">
          <span
            class="invoke-result__badge"
            :class="parsedResult.success ? 'invoke-result__badge--success' : 'invoke-result__badge--fail'"
          >{{ parsedResult.success ? '✓ 成功' : '✗ 失败' }}</span>
          <span v-if="!parsedResult.success && parsedResult.code !== null" class="invoke-result__code">code {{ parsedResult.code }}</span>
        </template>
        <span v-if="invokeMs != null" class="invoke-result__ms">{{ invokeMs }}ms</span>
        <span v-if="parsedResult?.msg && !invokeError" class="invoke-result__msg">{{ parsedResult.msg }}</span>
      </div>

      <!-- 右：traceId + 收藏 -->
      <div class="invoke-result__right">
        <ContextItem
          v-if="parsedResult?.traceId"
          context-key="traceId"
          :value="parsedResult.traceId"
          label="TraceId"
          :meta="{ appkey: appkey ?? 'ALL' }"
        >
          <span class="octo-chip octo-chip--amber font-mono" style="font-size:11px">{{ parsedResult.traceId }}</span>
        </ContextItem>

        <!-- inline 收藏区 -->
        <template v-if="saveDraft.active">
          <input
            ref="noteInputRef"
            :value="saveDraft.note"
            class="invoke-save-input"
            placeholder="备注…"
            autocomplete="off"
            spellcheck="false"
            @input="emit('update:draftNote', ($event.target as HTMLInputElement).value)"
            @keydown.enter.prevent="emit('save')"
            @keydown.esc.prevent="emit('cancelSave')"
          />
          <button class="invoke-save-btn invoke-save-btn--confirm" title="保存 (Enter)" @click="emit('save')">↵</button>
          <button class="invoke-save-btn invoke-save-btn--cancel" title="取消 (Esc)" @click="emit('cancelSave')">✕</button>
        </template>
        <!-- ✦ 复制 JSON（有返回数据时可见） -->
        <button
          v-if="parsedResult?.returnStr && !saveDraft.active"
          class="invoke-save-btn"
          :class="{ 'invoke-save-btn--saved': copyResultDone }"
          title="复制返回 JSON"
          @click="emit('copy')"
        >{{ copyResultDone ? '✓ 已复制' : '复制 JSON' }}</button>

        <!-- 收藏区 -->
        <button
          v-if="!saveDraft.active"
          class="invoke-save-btn"
          :class="{ 'invoke-save-btn--saved': saveDraft.saved }"
          :disabled="saveDraft.saved"
          title="收藏此次调用"
          @click="emit('openSave')"
        >{{ saveDraft.saved ? '✓ 已收藏' : '⭐ 收藏' }}</button>
      </div>
    </div>
    <!-- 错误详情 -->
    <div v-if="invokeError" class="invoke-result__error">{{ invokeError }}</div>
    <!-- 返回数据 -->
    <MonacoPreview
      v-else-if="parsedResult?.returnStr"
      :content="parsedResult.returnStr"
      height="480px"
      style="border:none; border-top:1px solid #e2e8f0; border-radius:0;"
    />
  </div>
</template>

<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import ContextItem from '@/components/ContextItem.vue'
import MonacoPreview from '@/components/MonacoPreview.vue'
import type { ParsedInvokeResult } from '@/types/octo'

const props = defineProps<{
  parsedResult:   ParsedInvokeResult | null
  invokeError:    string
  invokeMs:       number | null
  appkey:         string | null
  saveDraft:      { active: boolean; note: string; saved: boolean }
  copyResultDone: boolean
}>()

const emit = defineEmits<{
  copy:              []
  openSave:          []
  save:              []
  cancelSave:        []
  'update:draftNote': [note: string]
}>()

const noteInputRef = ref<HTMLInputElement | null>(null)

watch(() => props.saveDraft.active, async (v) => {
  if (v) {
    await nextTick()
    noteInputRef.value?.focus()
  }
})
</script>

<style scoped>
/* traceId chip（中性灰） */
.octo-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 10px;
  border-radius: 6px;
  font-size: 12px;
  line-height: 1.6;
  border: 1px solid;
  transition: background 0.12s, border-color 0.12s, color 0.12s;
  user-select: none;
  cursor: pointer;
  white-space: nowrap;
}

.octo-chip--amber {
  background: #f1f5f9;
  border-color: #e2e8f0;
  color: #475569;
}
.octo-chip--amber:hover { background: #e8ecf2; border-color: #c8d0db; }

/* 内联调用结果面板 */
.invoke-result {
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  overflow: hidden;
  margin-bottom: 16px;
}
.invoke-result__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 12px;
  background: #f8fafc;
  border-bottom: 1px solid #e2e8f0;
}
.invoke-result__left {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1;
}
.invoke-result__right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.invoke-result__badge {
  font-size: 11px;
  font-weight: 600;
  padding: 1px 7px;
  border-radius: 4px;
  flex-shrink: 0;
}
.invoke-result__badge--success { background: #d1fae5; color: #065f46; }
.invoke-result__badge--fail    { background: #fee2e2; color: #991b1b; }
.invoke-result__badge--error   { background: #fee2e2; color: #991b1b; }
.invoke-result__code {
  font-size: 11px;
  font-family: monospace;
  color: #94a3b8;
  flex-shrink: 0;
}
.invoke-result__ms {
  font-size: 11px;
  color: #cbd5e1;
  flex-shrink: 0;
}
.invoke-result__msg {
  font-size: 11px;
  color: #94a3b8;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.invoke-result__error {
  padding: 12px;
  font-size: 12px;
  color: #dc2626;
  background: #fff5f5;
}

/* ─── 收藏区（结果头部右侧） ──────────────────────────────────── */
.invoke-save-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 11px;
  height: 24px;
  padding: 0 9px;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  background: #fff;
  color: #64748b;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.1s, border-color 0.1s, color 0.1s;
  flex-shrink: 0;
}
.invoke-save-btn:hover { background: #f1f5f9; border-color: #cbd5e1; color: #334155; }
.invoke-save-btn--saved {
  border-color: #e2e8f0;
  background: #f8fafc;
  color: #64748b;
  cursor: default;
}
.invoke-save-btn--confirm {
  border-color: #e2e8f0;
  background: #f8fafc;
  color: #475569;
  padding: 0 8px;
}
.invoke-save-btn--confirm:hover { background: #e2e8f0; border-color: #cbd5e1; color: #1e293b; }
.invoke-save-btn--cancel {
  border-color: #e2e8f0;
  background: transparent;
  color: #94a3b8;
  padding: 0 7px;
}
.invoke-save-btn--cancel:hover { background: #f1f5f9; border-color: #cbd5e1; color: #64748b; }

/* inline 收藏备注输入框 */
.invoke-save-input {
  width: 160px;
  height: 24px;
  padding: 0 8px;
  font-size: 11px;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  background: #f8fafc;
  color: #0f172a;
  outline: none;
  transition: border-color 0.12s, box-shadow 0.12s;
}
.invoke-save-input:focus {
  border-color: #94a3b8;
  box-shadow: 0 0 0 2px rgba(148, 163, 184, 0.12);
}
.invoke-save-input::placeholder { color: #94a3b8; }
</style>
