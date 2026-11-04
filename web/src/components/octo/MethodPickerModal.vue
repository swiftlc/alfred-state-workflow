<template>
  <n-modal
    :show="show"
    :mask-closable="true"
    :show-icon="false"
    :auto-focus="false"
    transform-origin="center"
    @update:show="v => emit('update:show', v)"
    @after-leave="methodFilter = ''"
  >
    <div class="method-picker-wrap" @keydown.esc="close">
      <div class="method-picker-search">
        <Search :size="18" class="method-picker-search__icon" />
        <input
          ref="inputRef"
          v-model="methodFilter"
          class="method-picker-search__input"
          placeholder="搜索服务 / 方法…"
          autocomplete="off"
          spellcheck="false"
          @keydown.enter="confirmByEnter"
          @keydown.up.prevent="moveCursor(-1)"
          @keydown.down.prevent="moveCursor(1)"
          @keydown.esc="close"
        />
        <span class="method-picker-search__count">{{ filteredMethods.length }} / {{ methods.length }}</span>
        <kbd class="method-picker-search__esc" @click="close">esc</kbd>
      </div>
      <div class="method-picker-list">
        <div v-if="!filteredMethods.length" class="method-picker-empty">暂无匹配方法</div>
        <div
          v-for="(m, idx) in filteredMethods"
          :key="`${m.serviceName}#${m.methodKey}`"
          :ref="el => setItemRef(el, idx)"
          class="method-picker-item"
          :class="{ 'is-active': cursor === idx }"
          @click="confirm(m)"
          @mouseenter="cursor = idx"
        >
          <span class="method-picker-item__icon" :class="{ 'is-selected': isSelected(m) }">
            <Check v-if="isSelected(m)" :size="14" />
            <Zap v-else :size="14" />
          </span>
          <span class="method-picker-item__body">
            <span class="method-picker-item__name">
              <span class="method-picker-item__svc">{{ shortName(m.serviceName) }}#</span>{{ m.methodName }}
            </span>
          </span>
          <CornerDownLeft v-if="cursor === idx" :size="13" class="method-picker-item__enter" />
        </div>
      </div>
    </div>
  </n-modal>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { NModal } from 'naive-ui'
import { Search, Zap, Check, CornerDownLeft } from '@lucide/vue'
import { matchQuery, shortName } from '@/utils/search'
import type { OctoMethodItem } from '@/types/octo'

const props = defineProps<{
  show:     boolean
  methods:  OctoMethodItem[]
  selected: OctoMethodItem | null
}>()

const emit = defineEmits<{
  'update:show': [v: boolean]
  confirm:       [m: OctoMethodItem]
}>()

const methodFilter = ref('')
const cursor        = ref(0)
const inputRef      = ref<HTMLInputElement | null>(null)
const itemRefs      = ref<(HTMLElement | null)[]>([])

const filteredMethods = computed((): OctoMethodItem[] => {
  const q = methodFilter.value.trim()
  if (!q) return props.methods
  return props.methods.filter(m => matchQuery(q, shortName(m.serviceName), m.methodName))
})

function isSelected(m: OctoMethodItem): boolean {
  return props.selected?.serviceName === m.serviceName && props.selected?.methodKey === m.methodKey
}

watch(() => props.show, async (v) => {
  if (v) {
    cursor.value   = filteredMethods.value.findIndex(m => isSelected(m))
    if (cursor.value < 0) cursor.value = 0
    itemRefs.value = []
    await nextTick()
    inputRef.value?.focus()
  }
})

watch(methodFilter, () => {
  cursor.value   = 0
  itemRefs.value = []
})

function close() {
  emit('update:show', false)
}

function setItemRef(el: unknown, idx: number) {
  itemRefs.value[idx] = el as HTMLElement | null
}

function moveCursor(dir: number) {
  const max  = filteredMethods.value.length - 1
  const next = Math.max(0, Math.min(max, cursor.value + dir))
  cursor.value = next
  nextTick(() => itemRefs.value[next]?.scrollIntoView({ block: 'nearest' }))
}

function confirm(m: OctoMethodItem) {
  close()
  emit('confirm', m)
}

function confirmByEnter() {
  const m = filteredMethods.value[cursor.value]
  if (m) confirm(m)
}
</script>

<style scoped>
.method-picker-wrap {
  width: 580px;
  background: #fff;
  border-radius: 14px;
  box-shadow: 0 20px 60px rgba(0,0,0,0.22), 0 0 0 1px rgba(0,0,0,0.06);
  overflow: hidden;
  outline: none;
  align-self: flex-start;
  margin-top: 12vh;
}

.method-picker-search {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 18px;
  height: 58px;
  border-bottom: 1px solid #f1f5f9;
}

.method-picker-search__icon { color: #94a3b8; flex-shrink: 0; }

.method-picker-search__input {
  flex: 1;
  border: none;
  outline: none;
  font-size: 17px;
  font-weight: 400;
  color: #0f172a;
  background: transparent;
  caret-color: var(--color-strong);
}
.method-picker-search__input::placeholder { color: #cbd5e1; }

.method-picker-search__count {
  font-size: 11px;
  color: #94a3b8;
  flex-shrink: 0;
  white-space: nowrap;
}

.method-picker-search__esc {
  font-size: 11px;
  color: #94a3b8;
  background: #f1f5f9;
  border: 1px solid #e2e8f0;
  border-radius: 4px;
  padding: 2px 6px;
  cursor: pointer;
  flex-shrink: 0;
  transition: background 0.1s;
}
.method-picker-search__esc:hover { background: #e2e8f0; }

.method-picker-list {
  max-height: 400px;
  overflow-y: auto;
  padding: 6px 0;
}

.method-picker-empty {
  text-align: center;
  padding: 28px 0;
  color: #94a3b8;
  font-size: 13px;
}

.method-picker-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 9px 16px;
  cursor: pointer;
  transition: background 0.08s;
}
.method-picker-item.is-active { background: var(--color-strong); }
.method-picker-item.is-active .method-picker-item__name { color: #fff; }
.method-picker-item.is-active .method-picker-item__svc  { color: rgba(255,255,255,0.55); }
.method-picker-item.is-active .method-picker-item__icon { color: rgba(255,255,255,0.85); background: rgba(255,255,255,0.15); }
.method-picker-item.is-active .method-picker-item__enter { color: rgba(255,255,255,0.6); }

.method-picker-item__icon {
  width: 32px;
  height: 32px;
  border-radius: 7px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #f1f5f9;
  color: #64748b;
  flex-shrink: 0;
}
.method-picker-item__icon.is-selected { background: var(--color-surface-2); color: var(--color-strong); }

.method-picker-item__body { flex: 1; min-width: 0; }

.method-picker-item__name {
  font-size: 14px;
  font-weight: 500;
  color: #0f172a;
  word-break: break-all;
}

.method-picker-item__svc {
  font-weight: 400;
  color: #94a3b8;
}

.method-picker-item__enter { color: #cbd5e1; flex-shrink: 0; }
</style>
