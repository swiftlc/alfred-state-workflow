<template>
  <ContextGroup>
  <div class="flex flex-col overflow-hidden" style="height: 100%">

    <!-- 标题 + chip 行（appkey / 节点 / 接口 / 泳道） -->
    <OctoHeader
      :appkey="appkeyInput"
      :node="currentNode"
      :method="selectedMethod"
      :swimlane-pref="swimlanePreference"
      :swimlane-display="swimlaneDisplay"
      :nodes="allNodes"
      :nodes-loading="nodesLoading"
      :methods-loading="methodsLoading"
      :total-method-count="totalMethodCount"
      :history-count="historyEntries.length"
      :fetch-appkey-items="fetchAppkeyItems"
      @query-nodes="doQueryNodes"
      @open-favorites="openFavoritesModal"
      @open-method-picker="methodPickerVisible = true"
      @appkey-edit="onAppkeyEdit"
      @node-action="handleNodeAction"
      @node-edit="handleNodeEdit"
      @swimlane-edit="onSwimlaneEdit"
    />

    <!-- 方法选择器 Modal -->
    <MethodPickerModal
      v-model:show="methodPickerVisible"
      :methods="allMethods"
      :selected="selectedMethod"
      @confirm="selectMethod"
    />

    <!-- 主体：调用面板 -->
    <div class="flex-1 min-h-0 flex gap-0" style="overflow:hidden">
    <div style="flex:1; overflow-y:auto">
      <template v-if="selectedMethod">

        <!-- 参数编辑器 -->
        <ParamEditorList
          :method="selectedMethod"
          :template-loading="templateLoading"
          :param-values="paramValues"
          :schema-open="schemaOpen"
          :preset-collapsed="presetCollapsed"
          :tenant-id="tenantIdInput"
          :fetch-tenant-items="fetchTenantItems"
          @toggle-schema="toggleSchema"
          @toggle-collapse="i => (presetCollapsed[i] = !presetCollapsed[i])"
          @fill-empty="fillEmpty"
          @tenant-edit="onTenantEdit"
        />

        <!-- 调用按钮 -->
        <div class="flex items-center gap-2 mb-4">
          <n-button :loading="invoking" title="⌘↵" @click="doInvoke">
            调用
            <span class="octo-kbd" style="margin-left:6px">⌘↵</span>
          </n-button>
          <span v-if="invokeMs != null" class="text-xs text-slate-400">{{ invokeMs }}ms</span>
        </div>

        <!-- 内联调用结果 -->
        <InvokeResultPanel
          v-if="invokeResult !== undefined || invokeError"
          :parsed-result="parsedResult"
          :invoke-error="invokeError"
          :invoke-ms="invokeMs"
          :appkey="appkeyInput"
          :save-draft="saveDraft"
          :copy-result-done="copyResultDone"
          @copy="copyResult"
          @open-save="openSaveDraft"
          @save="doSave"
          @cancel-save="cancelSaveDraft"
          @update:draft-note="note => (saveDraft.note = note)"
        />

      </template>

      <!-- ✦ 空状态 -->
      <div v-else class="flex flex-col items-center justify-center h-full select-none">
        <Plug :size="44" class="text-slate-200 mb-4" />
        <p class="text-[13.5px] font-medium text-slate-400 mb-1">选择服务方法开始调用</p>
        <p class="text-xs text-slate-300">输入 Appkey → 选节点 → 选方法 → 调用</p>
      </div>
    </div>

    </div>

  </div>

  <!-- 收藏弹窗 -->
  <OctoFavoritesModal
    :show="favoritesModalOpen"
    :entries="historyEntries"
    :active-entry-id="activeHistoryId"
    @update:show="v => { if (!v) onFavoritesClose() }"
    @restore="restoreFromHistory"
    @remove="historyRemove"
    @update-note="historyUpdateNote"
    @clear="historyClear"
  />

  </ContextGroup>
</template>

<script setup lang="ts">
import { onActivated, onDeactivated, onMounted, reactive, ref, watch, nextTick } from 'vue'
import { NButton, useMessage } from 'naive-ui'
import { Plug } from '@lucide/vue'
import ContextGroup from '@/components/ContextGroup.vue'
import OctoHeader from '@/components/octo/OctoHeader.vue'
import MethodPickerModal from '@/components/octo/MethodPickerModal.vue'
import ParamEditorList from '@/components/octo/ParamEditorList.vue'
import InvokeResultPanel from '@/components/octo/InvokeResultPanel.vue'
import OctoFavoritesModal from '@/components/OctoFavoritesModal.vue'
import { useOctoHistory } from '@/composables/useOctoHistory'
import type { OctoHistoryEntry } from '@/composables/useOctoHistory'
import { useOctoSession } from '@/composables/useOctoSession'
import { useOctoInvoke } from '@/composables/useOctoInvoke'
import type { ContextDataItem } from '@/types'

defineOptions({ name: 'OctoView' })

const message = useMessage()

const invoke = useOctoInvoke({
  getAppkey:  () => appkeyInput.value,
  getTenantId: () => tenantIdInput.value,
  getNode:    () => currentNode.value,
})

const {
  appkeyInput, tenantIdInput, swimlanePreference, swimlaneDisplay,
  nodesLoading, allNodes, currentNode, methodsLoading,
  allMethods, totalMethodCount,
  fetchAppkeyItems, fetchTenantItems,
  saveLs, restoreLs, isCurrentNode, switchNode, doQueryNodes, onSwimlaneEdit,
} = useOctoSession({
  message,
  onReset: () => {
    invoke.resetSelection()
    invoke.clearResult()
  },
})

const {
  selectedMethod, paramValues, schemaOpen, presetCollapsed,
  templateLoading, invoking, invokeResult, invokeError, invokeMs, copyResultDone, parsedResult,
  clearResult, toggleSchema, fillEmpty, copyResult, applyParamPresets, selectMethod, doInvoke,
} = invoke

// ─── 调用历史 ──────────────────────────────────────────────────────────────────

const { entries: historyEntries, save: historySave, remove: historyRemove, clear: historyClear,
        updateNote: historyUpdateNote } = useOctoHistory()

// 收藏弹窗开关
const favoritesModalOpen = ref(false)
let favoritesJustClosed = false

function openFavoritesModal() {
  if (favoritesJustClosed) return
  favoritesModalOpen.value = true
}

function onFavoritesClose() {
  favoritesModalOpen.value = false
  favoritesJustClosed = true
  setTimeout(() => { favoritesJustClosed = false }, 300)
}

// 当前已从历史恢复的条目 id（用于高亮）
const activeHistoryId = ref<string | null>(null)

// inline 收藏草稿状态
const saveDraft = reactive({ active: false, note: '', saved: false })

// 方法选择器
const methodPickerVisible = ref(false)

// ─── ContextItem 编辑回调 ───────────────────────────────────────────────────────

function onAppkeyEdit(item: ContextDataItem) {
  appkeyInput.value = item.value ?? null
}

function onTenantEdit(item: ContextDataItem) {
  tenantIdInput.value = item.value ?? null
  saveLs()
  if (selectedMethod.value) applyParamPresets(selectedMethod.value, true)
}

function handleNodeAction(key: string) {
  if (key === 'machine_jump' && currentNode.value) {
    const { ip, port } = currentNode.value
    // TODO: 跳板机跳转，待实现具体协议（ssh / web terminal）
    message.info(`机器跳转: ${ip}:${port}（待实现）`)
  }
}

function handleNodeEdit(item: ContextDataItem) {
  const [ip, portStr] = (item.value ?? '').split(':')
  const node = allNodes.value.find(n => n.ip === ip && n.port === Number(portStr))
  if (node) switchNode(node)
}

// ─── 自动重查：appkey 变化时重新拉节点 ─────────────────────────────────────────

// watchActive 防止 onMounted restoreLs 时触发
let watchActive = false

watch(appkeyInput, () => {
  if (!watchActive) return
  if (appkeyInput.value) doQueryNodes()
})

// ─── 历史收藏 ──────────────────────────────────────────────────────────────────

function openSaveDraft() {
  saveDraft.active = true
  saveDraft.note   = ''
}

function cancelSaveDraft() {
  saveDraft.active = false
  saveDraft.note   = ''
}

function doSave() {
  const m      = selectedMethod.value
  const appkey = appkeyInput.value?.trim()
  if (!m || !appkey) {
    message.warning('请先完成调用再收藏')
    return
  }

  const savedId = historySave(
    {
      appkey,
      swimlane:    currentNode.value?.swimlane,
      serviceName: m.serviceName,
      methodKey:   m.methodKey,
      methodName:  m.methodName,
      paramTypes:  m.paramTypes,
      paramValues: [...paramValues.value],
      result:      invokeResult.value,
      invokeMs:    invokeMs.value,
      success:     parsedResult.value?.success ?? false,
    },
    saveDraft.note.trim(),
  )
  if (savedId === null) {
    message.warning('所有条目均已置顶，无法保存，请先取消部分置顶')
    return
  }
  saveDraft.active = false
  saveDraft.note   = ''
  saveDraft.saved  = true
  activeHistoryId.value = null
  setTimeout(() => { saveDraft.saved = false }, 1500)
}

// ─── 历史恢复 ──────────────────────────────────────────────────────────────────

async function restoreFromHistory(entry: OctoHistoryEntry) {
  onFavoritesClose()
  activeHistoryId.value = entry.id

  // 1. 如果 appkey 不同 或 节点尚未加载，重新查节点（泳道偏好驱动节点选择）
  if (appkeyInput.value !== entry.appkey || !currentNode.value) {
    appkeyInput.value = entry.appkey
    if (entry.swimlane) swimlanePreference.value = entry.swimlane
    const ok = await doQueryNodes()
    if (!ok) {
      message.warning('节点查询失败，无法恢复调用现场')
      return
    }
  } else if (entry.swimlane && entry.swimlane !== swimlanePreference.value) {
    // appkey 相同但泳道不同：切换泳道偏好并选匹配节点
    swimlanePreference.value = entry.swimlane
    const matched = allNodes.value.find(n => n.swimlane === entry.swimlane)
    if (matched && !isCurrentNode(matched)) await switchNode(matched)
  }

  // 2. 恢复方法 + 参数（不切换具体节点，由当前节点执行）
  const method = allMethods.value.find(
    m => m.serviceName === entry.serviceName && m.methodKey === entry.methodKey,
  )
  if (method) {
    selectedMethod.value = method
    paramValues.value    = [...entry.paramValues]
    Object.keys(schemaOpen).forEach(k => { delete schemaOpen[Number(k)] })
    clearResult()
  } else {
    selectedMethod.value = {
      serviceName: entry.serviceName,
      methodKey:   entry.methodKey,
      methodName:  entry.methodName,
      paramTypes:  entry.paramTypes,
      returnType:  '',
      schema:      null,
    }
    paramValues.value = [...entry.paramValues]
    clearResult()
  }
}

// ─── 初始化 ────────────────────────────────────────────────────────────────────

function onKeydown(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
    e.preventDefault()
    openFavoritesModal()
  }
  // ✦ Cmd+Enter：快速触发调用
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
    if (selectedMethod.value && !invoking.value) {
      e.preventDefault()
      doInvoke()
    }
  }
}

onMounted(async () => {
  restoreLs()
  await nextTick()
  watchActive = true
  if (appkeyInput.value) doQueryNodes()
})

onActivated(() => {
  window.addEventListener('keydown', onKeydown)
})

onDeactivated(() => {
  window.removeEventListener('keydown', onKeydown)
})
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
</style>
