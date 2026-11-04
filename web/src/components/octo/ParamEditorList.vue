<template>
  <div>
    <div v-if="templateLoading" class="flex items-center gap-1.5 text-xs text-slate-400 mb-3">
      <n-spin :size="12" />
      自动填充参数模板…
    </div>
    <div v-for="(paramType, i) in method.paramTypes" :key="i" class="mb-4">
      <div class="flex items-center gap-2 mb-1.5">
        <span class="text-xs font-semibold text-slate-700">参数 {{ i + 1 }}</span>
        <span class="font-mono text-[10px] text-slate-400 truncate" :title="paramType">{{ shortName(paramType) }}</span>
        <!-- 预设 badge：左侧 ContextItem 标准菜单，右侧箭头折叠 -->
        <span
          v-if="hasPreset(i)"
          class="param-preset-badge"
          :class="presetCollapsed[i] ? 'param-preset-badge--collapsed' : 'param-preset-badge--open'"
        >
          <ContextItem
            context-key="tenantId"
            :value="tenantId ?? ''"
            label="TenantId"
            :fetch-items="fetchTenantItems"
            custom-edit
            bare
            @edit="item => emit('tenantEdit', item)"
          >
            <span class="param-preset-badge__left">✨ 预设{{ tenantId ? ` · ${tenantId}` : '' }}</span>
          </ContextItem>
          <span
            class="param-preset-badge__arrow"
            :title="presetCollapsed[i] ? '展开' : '折叠'"
            @click.stop="emit('toggleCollapse', i)"
          >{{ presetCollapsed[i] ? '▸' : '▾' }}</span>
        </span>
        <span class="flex-1" />
        <button
          v-if="hasSchema(i) && !presetCollapsed[i]"
          class="text-[10px] text-slate-400 hover:text-slate-600 transition-colors"
          @click="emit('toggleSchema', i)"
        >{{ schemaOpen[i] ? '▾' : '▸' }} Schema</button>
        <button
          v-if="!hasPreset(i)"
          class="text-[10px] text-slate-400 hover:text-slate-600 bg-slate-50 hover:bg-slate-100 px-1.5 py-0.5 rounded transition-colors"
          @click="emit('fillEmpty', i)"
        >填充 {}</button>
      </div>
      <!-- 折叠时只显示紧凑提示 -->
      <div v-if="hasPreset(i) && presetCollapsed[i]" class="param-preset-collapsed">
        {{ shortName(method.paramTypes[i]) }} 已由预设自动注入（Shepherd / Octo 鉴权上下文），点击 ✨ 展开编辑或修改租户
      </div>
      <!-- 展开时显示完整编辑区 -->
      <template v-else>
        <pre
          v-if="schemaOpen[i] && hasSchema(i)"
          class="text-[10px] font-mono bg-slate-50 border border-slate-100 rounded p-2 overflow-auto max-h-44 mb-1.5 leading-relaxed"
        >{{ formatSchema(i) }}</pre>
        <!-- ✦ Monaco JSON 编辑器（语法高亮 + 格式化） -->
        <div class="border border-slate-200 rounded-lg overflow-hidden">
          <LcMonacoEditor
            v-model="paramValues[i]"
            language="json"
            height="140px"
          />
        </div>
      </template>
    </div>

    <div v-if="method.paramTypes.length === 0" class="mb-4 text-xs text-slate-400 italic">
      该方法无需入参
    </div>
  </div>
</template>

<script setup lang="ts">
import { NSpin } from 'naive-ui'
import ContextItem from '@/components/ContextItem.vue'
import LcMonacoEditor from '@/components/LcMonacoEditor.vue'
import { shortName } from '@/utils/search'
import { PARAM_PRESETS } from '@/config/paramPresets'
import type { FetchItemsFn } from '@/utils/dict'
import type { ContextDataItem } from '@/types'
import type { OctoMethodItem } from '@/types/octo'

const props = defineProps<{
  method:           OctoMethodItem
  templateLoading:  boolean
  paramValues:      string[]
  schemaOpen:       Record<number, boolean>
  presetCollapsed:  Record<number, boolean>
  tenantId:         string | null
  fetchTenantItems: FetchItemsFn
}>()

const emit = defineEmits<{
  toggleSchema:  [i: number]
  toggleCollapse: [i: number]
  fillEmpty:     [i: number]
  tenantEdit:    [item: ContextDataItem]
}>()

function hasPreset(i: number): boolean {
  return !!PARAM_PRESETS[shortName(props.method.paramTypes[i] ?? '')]
}

function hasSchema(paramIdx: number): boolean {
  const s = props.method.schema
  if (!s || typeof s !== 'object') return false
  return Object.keys(s as object).length > 0
}

function formatSchema(paramIdx: number): string {
  const schema = props.method.schema
  if (!schema) return ''
  if (Array.isArray(schema)) {
    const entry = schema[paramIdx]
    return JSON.stringify(entry ?? schema, null, 2)
  }
  return JSON.stringify(schema, null, 2)
}
</script>

<style scoped>
/* 预设 badge（左侧 = 改租户，右侧箭头 = 折叠） */
.param-preset-badge {
  display: inline-flex;
  align-items: center;
  font-size: 10px;
  border-radius: 8px;
  user-select: none;
  overflow: hidden;
  flex-shrink: 0;
  border: 1px solid #e2e8f0;
}

.param-preset-badge--collapsed { background: #f1f5f9; color: #64748b; }
.param-preset-badge--open      { background: #f8fafc; color: #475569; border-color: #e2e8f0; }

.param-preset-badge__left {
  padding: 1px 6px 1px 7px;
  cursor: pointer;
  transition: background 0.1s;
}
.param-preset-badge__left:hover { background: rgba(0,0,0,0.05); }

.param-preset-badge__arrow {
  padding: 1px 5px 1px 4px;
  font-size: 9px;
  cursor: pointer;
  border-left: 1px solid currentColor;
  opacity: 0.4;
  transition: opacity 0.1s, background 0.1s;
}
.param-preset-badge__arrow:hover { opacity: 0.8; background: rgba(0,0,0,0.05); }

.param-preset-collapsed {
  font-size: 11px;
  color: #94a3b8;
  padding: 6px 10px;
  background: #f8fafc;
  border: 1px dashed #e2e8f0;
  border-radius: 6px;
  font-style: italic;
}
</style>
