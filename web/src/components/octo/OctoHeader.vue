<template>
  <div class="shrink-0 mb-4">
    <div class="flex items-end justify-between mb-3">
      <div>
        <div class="spec-eyebrow mb-1.5">OCTO / RPC 调试</div>
        <h1 class="text-lg font-semibold text-slate-800 tracking-tight">Octo RPC</h1>
      </div>
      <div class="flex items-center gap-2">
        <!-- ✦ 加载进度：两个步骤明确展示 -->
        <span v-if="nodesLoading || methodsLoading"
              class="flex items-center gap-1.5 text-[11.5px] font-medium px-2.5 py-1 rounded-full"
              style="background:#f1f5f9;color:#64748b">
          <n-spin :size="11" />
          <span>{{ nodesLoading ? '1/2 查询节点' : '2/2 加载方法' }}</span>
        </span>
        <n-button size="tiny" ghost @click="emit('openFavorites')">
          <template #icon><component :is="Star" :size="12" /></template>
          收藏{{ historyCount ? ` (${historyCount})` : '' }}
          <span class="octo-kbd">⌘K</span>
        </n-button>
        <n-button size="tiny" :loading="nodesLoading" :disabled="!appkey" ghost @click="emit('queryNodes')">
          <template #icon><component :is="RefreshCw" :size="12" /></template>
          刷新节点
        </n-button>
      </div>
    </div>

    <!-- 主 chip 行：appkey / 节点 / 接口 -->
    <div class="flex items-center gap-1.5 flex-wrap">
      <ContextItem
        context-key="appkey"
        :value="appkey ?? ''"
        label="Appkey"
        :fetch-items="fetchAppkeyItems"
        custom-edit
        @edit="item => emit('appkeyEdit', item)"
      >
        <span class="octo-chip" :class="appkey ? 'octo-chip--slate' : 'octo-chip--empty'">
          <span class="font-mono">{{ appkey || 'Appkey…' }}</span>
        </span>
      </ContextItem>

      <span class="octo-sep">/</span>

      <template v-if="node">
        <ContextItem
          context-key="node"
          :value="`${node.ip}:${node.port}`"
          label="节点"
          :fetch-items="fetchNodeItems"
          custom-edit
          @action="key => emit('nodeAction', key)"
          @edit="item => emit('nodeEdit', item)"
        >
          <span class="octo-chip octo-chip--emerald">
            <span class="w-1.5 h-1.5 rounded-full bg-emerald-400 flex-shrink-0" />
            <span class="font-mono">{{ node.ip }}:{{ node.port }}</span>
            <span class="text-slate-400">{{ node.name }}</span>
          </span>
        </ContextItem>
      </template>
      <span v-else class="octo-chip octo-chip--empty">
        <n-spin v-if="nodesLoading" :size="10" />
        <span v-else>节点…</span>
      </span>

      <span class="octo-sep">/</span>

      <template v-if="method">
        <ContextItem
          context-key="reference"
          :value="`${method.serviceName}#${method.methodName}`"
          label="接口引用"
          :meta="{ serviceName: method.serviceName, methodName: method.methodName }"
          edit-target="custom"
          @edit:open="emit('openMethodPicker')"
        >
          <span class="octo-chip octo-chip--indigo">
            <span class="text-[color:var(--color-text-faint)] flex-shrink-0">{{ shortName(method.serviceName) }}#</span>
            <span class="font-medium">{{ method.methodName }}</span>
          </span>
        </ContextItem>
      </template>
      <span
        v-else-if="node"
        class="octo-chip octo-chip--empty"
        :class="!methodsLoading && 'octo-chip--clickable'"
        @click="!methodsLoading && emit('openMethodPicker')"
      >
        <n-spin v-if="methodsLoading" :size="10" />
        <span v-else>{{ totalMethodCount ? `方法 (${totalMethodCount})…` : '方法…' }}</span>
      </span>

      <!-- 右侧：泳道偏好 + 节点数 -->
      <div class="ml-auto flex items-center gap-2 flex-shrink-0">
        <!-- 泳道偏好：始终可见，标准 ContextItem 菜单，选项从已加载节点实时派生 -->
        <ContextItem
          context-key="swimlane"
          :value="swimlanePref ?? ''"
          label="泳道偏好"
          :fetch-items="fetchSwimlaneItems"
          custom-edit
          bare
          @edit="item => emit('swimlaneEdit', item)"
        >
          <span class="octo-swim-badge" :class="swimlaneDisplay ? '' : 'octo-swim-badge--empty'">
            <span class="octo-swim-badge__dot" />
            {{ swimlaneDisplay || '泳道…' }}
          </span>
        </ContextItem>
        <span v-if="nodes.length > 0" class="text-xs text-slate-400">{{ nodes.length }} 节点</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { Star, RefreshCw } from '@lucide/vue'
import { NButton, NSpin } from 'naive-ui'
import ContextItem from '@/components/ContextItem.vue'
import { shortName } from '@/utils/search'
import type { FetchItemsFn } from '@/utils/dict'
import type { ContextDataItem } from '@/types'
import type { OctoNode, OctoMethodItem } from '@/types/octo'

const props = defineProps<{
  appkey:          string | null
  node:            OctoNode | null
  method:          OctoMethodItem | null
  swimlanePref:    string | null
  swimlaneDisplay: string | null
  nodes:           OctoNode[]
  nodesLoading:    boolean
  methodsLoading:  boolean
  totalMethodCount: number
  historyCount:    number
  fetchAppkeyItems: FetchItemsFn
}>()

const emit = defineEmits<{
  queryNodes:       []
  openFavorites:     []
  openMethodPicker: []
  appkeyEdit:       [item: ContextDataItem]
  nodeAction:       [key: string]
  nodeEdit:         [item: ContextDataItem]
  swimlaneEdit:     [item: ContextDataItem]
}>()

const fetchNodeItems: FetchItemsFn = () =>
  Promise.resolve(props.nodes.map(n => ({
    id:          `${n.ip}:${n.port}`,
    name:        `${n.ip}:${n.port}`,
    value:       `${n.ip}:${n.port}`,
    description: n.name || '',
    tags:        n.swimlane ? [{ label: n.swimlane, color: 'indigo' as const }] : [],
    pinned:      false,
    lastUsedAt:  0,
  })))

const fetchSwimlaneItems: FetchItemsFn = () => {
  const unique = [...new Set(props.nodes.map(n => n.swimlane).filter((s): s is string => !!s))]
  return Promise.resolve(unique.map(s => ({ id: s, name: s, value: s, description: '', pinned: false, lastUsedAt: 0 })))
}
</script>

<style scoped>
/* ─── 快捷键 badge ── */
.octo-kbd {
  display: inline-flex;
  align-items: center;
  font-size: 10px;
  font-family: monospace;
  color: #94a3b8;
  background: #f1f5f9;
  border: 1px solid #e2e8f0;
  border-radius: 3px;
  padding: 0 4px;
  margin-left: 4px;
  line-height: 1.6;
  letter-spacing: 0;
}

/* ─── 统一 chip 样式 ──────────────────────────────────────────── */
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

.octo-chip--slate {
  background: #f1f5f9;
  border-color: #e2e8f0;
  color: #475569;
}

.octo-chip--slate:hover { background: #e8ecf2; border-color: #c8d0db; }

.octo-chip--emerald {
  background: #f1f5f9;
  border-color: #e2e8f0;
  color: #475569;
}
.octo-chip--emerald:hover { background: #e8ecf2; border-color: #c8d0db; }

.octo-chip--indigo {
  background: #f0f4fc;
  border-color: #b8c4dc;
  color: #3d5a8c;
}
.octo-chip--indigo:hover { background: #e3eaf6; border-color: #a3b2ce; }

/* 空值 / 占位态 */
.octo-chip--empty {
  background: transparent;
  border-style: dashed;
  border-color: #cbd5e1;
  color: #94a3b8;
  cursor: default;
}
.octo-chip--empty.octo-chip--clickable {
  cursor: pointer;
}
.octo-chip--empty.octo-chip--clickable:hover {
  border-color: var(--color-border-strong);
  color: var(--color-strong);
  background: #f5f3ff;
}

.octo-sep {
  color: #cbd5e1;
  font-size: 11px;
  padding: 0 1px;
  flex-shrink: 0;
}

/* 泳道 badge（内联于右侧元信息区） */
.octo-swim-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  padding: 1px 8px 1px 5px;
  border-radius: 10px;
  border: 1px solid #e2e8f0;
  background: #f1f5f9;
  color: #64748b;
  cursor: pointer;
  transition: background 0.1s, border-color 0.1s;
  white-space: nowrap;
}
.octo-swim-badge:hover { background: #e8ecf2; border-color: #c8d0db; }
.octo-swim-badge--empty {
  border-style: dashed;
  border-color: #e2e8f0;
  background: transparent;
  color: #94a3b8;
}
.octo-swim-badge--empty .octo-swim-badge__dot { background: #cbd5e1; }
.octo-swim-badge__dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: #94a3b8;
  flex-shrink: 0;
}
</style>
