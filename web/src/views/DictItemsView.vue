<template>
  <div>
    <!-- 页头 -->
    <n-page-header :title="dictName" @back="router.back()">
      <template #extra>
        <n-space size="small">
          <n-button v-if="key === 'swimlane'" size="small" :loading="sync.loading" @click="openSyncModal">
            ⇅ 从 FSD 同步
          </n-button>
          <n-button v-if="!isReadonly" type="primary" size="small" @click="openAddModal">
            + 新增条目
          </n-button>
        </n-space>
      </template>
    </n-page-header>

    <!-- 搜索 -->
    <n-input
      v-model:value="searchText"
      placeholder="搜索名称 / Value / 描述..."
      clearable
      style="margin: 16px 0"
    />

    <!-- 条目表格 -->
    <n-data-table
      :columns="columns"
      :data="filteredItems"
      :loading="loading"
      :bordered="false"
      :single-line="false"
      size="small"
      :row-class-name="(row: DictItem) => row.pinned || (row as any).disabled ? 'pinned-row' : ''"
    />

    <!-- 编辑描述 Modal -->
    <n-modal v-model:show="editModal.show" preset="dialog" title="修改描述"
             positive-text="保存" negative-text="取消"
             :positive-loading="editModal.loading"
             @positive-click="submitEdit">
      <n-form style="margin-top: 12px">
        <n-form-item label="Name">
          <n-input v-model:value="editModal.name" :disabled="isReadonly" />
        </n-form-item>
        <n-form-item label="Value">
          <n-input v-model:value="editModal.value" :disabled="isReadonly" />
        </n-form-item>
        <n-form-item label="描述">
          <n-input v-model:value="editModal.description" type="textarea" :rows="3" />
        </n-form-item>
      </n-form>
    </n-modal>

    <!-- 新增条目 Modal（租户带远程搜索） -->
    <n-modal v-model:show="addModal.show" preset="dialog" title="新增条目"
             positive-text="添加" negative-text="取消"
             :positive-loading="addModal.loading"
             @positive-click="submitAdd">
      <n-form style="margin-top: 12px">
        <n-form-item label="Name *">
          <div v-if="key === 'tenant'" class="tenant-search">
            <n-input
              v-model:value="addModal.name"
              placeholder="输入关键词搜索线上租户，或直接手填"
              :loading="tenantSearch.loading"
              @input="onTenantSearchInput"
              @focus="onTenantSearchInput"
            />
            <div v-if="tenantSearch.options.length" class="tenant-search__panel">
              <div
                v-for="opt in tenantSearch.options"
                :key="opt.value"
                class="tenant-search__option"
                @mousedown.prevent="pickTenant(opt)"
              >
                <span>{{ opt.name }}</span>
                <span class="tenant-search__id">{{ opt.value }}</span>
              </div>
            </div>
          </div>
          <n-input v-else v-model:value="addModal.name" placeholder="显示名称" />
        </n-form-item>
        <n-form-item label="Value">
          <n-input v-model:value="addModal.value" placeholder="可选，默认与 Name 相同" />
        </n-form-item>
        <n-form-item label="描述">
          <n-input v-model:value="addModal.description" type="textarea" :rows="2" />
        </n-form-item>
      </n-form>
    </n-modal>

    <!-- 泳道同步 Modal -->
    <n-modal v-model:show="sync.show" preset="dialog" title="从 FSD 同步泳道"
             positive-text="同步选中项" negative-text="取消"
             :positive-loading="sync.loading"
             @positive-click="submitSync">
      <div v-if="!sync.loading && sync.diff.new.length === 0 && sync.diff.updated.length === 0"
           style="padding: 12px 0; color: #9ca3af">
        本地字典已是最新（无新增 / 无更新）。
      </div>
      <template v-else>
        <p v-if="sync.diff.new.length" style="margin: 8px 0 4px; font-weight: 600">
          新增 {{ sync.diff.new.length }} 条
        </p>
        <n-checkbox
          v-for="entry in sync.diff.new"
          :key="entry.value"
          :checked="sync.selected.has(entry.value)"
          :label="`${entry.name} (${entry.value})`"
          style="display: block; margin: 2px 0"
          @update:checked="(v: boolean) => toggleSyncSelect(entry.value, v)"
        />
        <p v-if="sync.diff.updated.length" style="margin: 12px 0 4px; font-weight: 600">
          名称有变化 {{ sync.diff.updated.length }} 条
        </p>
        <n-checkbox
          v-for="entry in sync.diff.updated"
          :key="entry.value"
          :checked="sync.selected.has(entry.value)"
          :label="`${entry.name} (${entry.value})`"
          style="display: block; margin: 2px 0"
          @update:checked="(v: boolean) => toggleSyncSelect(entry.value, v)"
        />
      </template>
    </n-modal>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, h, reactive } from 'vue'
import { Pin } from '@lucide/vue'
import { matchQuery } from '@/utils/search'
import { useRoute, useRouter } from 'vue-router'
import {
  NPageHeader, NDataTable, NInput, NButton, NModal, NForm,
  NFormItem, NSpace, NCheckbox, useMessage, useDialog,
} from 'naive-ui'
import type { DataTableColumns } from 'naive-ui'
import {
  getDicts, getDictItems, createDictItem, updateDictItem,
  deleteDictItem, toggleDictPin, getDictMeta, updateDictItemDescription,
  getRemoteSwimlanes, searchRemoteTenants,
} from '@/api/alfred'
import { READONLY_DICTS } from '@/config/dicts'
import type { DictMeta, DictItem } from '@/types'

type AnyItem = DictItem & { disabled?: boolean }

const route   = useRoute()
const router  = useRouter()
const message = useMessage()
const dialog  = useDialog()

const key       = computed(() => route.params.key as string)
const loading   = ref(false)
const items     = ref<AnyItem[]>([])
const dictMeta  = ref<DictMeta | null>(null)
const searchText = ref('')

const dictName   = computed(() => dictMeta.value?.name ?? key.value)
const isReadonly = computed(() => READONLY_DICTS.some(d => d.key === key.value))


const filteredItems = computed(() => {
  const query = searchText.value.trim()
  if (!query) return items.value
  return items.value.filter(i => matchQuery(query, i.name, i.value, i.description))
})

// ─── 置顶 Toggle ──────────────────────────────────────────────────────────────
async function doTogglePin(item: DictItem) {
  const fullKey = `${key.value}:${item.id}`
  const { pinned } = await toggleDictPin(fullKey)
  item.pinned = pinned
  // 重新排序：置顶的移到前面
  items.value.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    return b.lastUsedAt - a.lastUsedAt
  })
  message.success(pinned ? '已置顶' : '已取消置顶')
}

// ─── appkey 禁用切换（readonly 字典专属能力）──────────────────────────────────
async function toggleAppkeyDisabled(item: AnyItem) {
  try {
    if (item.disabled) {
      // 启用：从禁用名单删除（按 value 找到名单条目 id）
      const disabledList = await getDictItems('appkey_disabled')
      const entry = disabledList.find(d => d.value === item.value)
      if (entry) await deleteDictItem('appkey_disabled', entry.id)
      item.disabled = false
      if (item.description === '已禁用') item.description = ''
      message.success(`已启用 ${item.name}`)
    } else {
      await createDictItem('appkey_disabled', { name: item.name, value: item.value })
      item.disabled = true
      item.description = '已禁用'
      message.success(`已禁用 ${item.name}（Alfred 端将不再展示）`)
    }
  } catch (e) {
    message.error((e as Error).message || '操作失败')
  }
}

// ─── 编辑 Modal ───────────────────────────────────────────────────────────────
const editModal = reactive({
  show: false,
  loading: false,
  id: '',
  name: '',
  value: '',
  description: '',
})

function openEditModal(item: DictItem) {
  Object.assign(editModal, { show: true, id: item.id, name: item.name, value: item.value, description: item.description })
}

async function submitEdit() {
  editModal.loading = true
  try {
    if (isReadonly.value) {
      await updateDictItemDescription(`${key.value}:${editModal.id}`, editModal.description)
      const item = items.value.find(i => i.id === editModal.id)
      if (item) item.description = editModal.description
    } else {
      await updateDictItem(key.value, editModal.id, {
        name: editModal.name,
        value: editModal.value,
        description: editModal.description,
      })
      const item = items.value.find(i => i.id === editModal.id)
      if (item) Object.assign(item, { name: editModal.name, value: editModal.value, description: editModal.description })
    }
    message.success('已保存')
  } catch (e) {
    message.error((e as Error).message || '保存失败')
    return false
  } finally {
    editModal.loading = false
  }
}

// ─── 新增 Modal（租户远程搜索）────────────────────────────────────────────────
const addModal = reactive({ show: false, loading: false, name: '', value: '', description: '' })

const tenantSearch = reactive({
  loading: false,
  options: [] as Array<{ name: string; value: string }>,
  timer: 0 as ReturnType<typeof setTimeout> | 0,
})

function onTenantSearchInput() {
  if (tenantSearch.timer) clearTimeout(tenantSearch.timer)
  tenantSearch.timer = setTimeout(async () => {
    tenantSearch.loading = true
    try {
      tenantSearch.options = await searchRemoteTenants(addModal.name.trim())
    } catch {
      tenantSearch.options = [] // 接口不可用时静默退化为手填
    } finally {
      tenantSearch.loading = false
    }
  }, 300)
}

function pickTenant(opt: { name: string; value: string }) {
  addModal.name = opt.name
  addModal.value = opt.value
  tenantSearch.options = []
}

function openAddModal() {
  Object.assign(addModal, { show: true, name: '', value: '', description: '' })
  tenantSearch.options = []
}

async function submitAdd() {
  if (!addModal.name.trim()) { message.error('Name 不能为空'); return false }
  addModal.loading = true
  try {
    await createDictItem(key.value, {
      name: addModal.name.trim(),
      value: addModal.value.trim() || addModal.name.trim(),
      description: addModal.description,
    })
    message.success('已添加')
    await loadItems()
  } catch (e) {
    message.error((e as Error).message || '添加失败')
    return false
  } finally {
    addModal.loading = false
  }
}

// ─── 删除 ──────────────────────────────────────────────────────────────────────
function doDelete(item: DictItem) {
  dialog.warning({
    title: '确认删除',
    content: `删除「${item.name}」？`,
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: async () => {
      try {
        await deleteDictItem(key.value, item.id)
        items.value = items.value.filter(i => i.id !== item.id)
        message.success('已删除')
      } catch (e) {
        message.error((e as Error).message || '删除失败')
      }
    },
  })
}

// ─── 泳道一键同步（FSD 交付列表 → diff → 手动勾选落库）────────────────────────
const sync = reactive({
  show: false,
  loading: false,
  diff: { new: [] as Array<{ name: string; value: string; description: string }>, updated: [] as Array<{ name: string; value: string; description: string }> },
  selected: new Set<string>(),
})

function toggleSyncSelect(value: string, checked: boolean) {
  if (checked) sync.selected.add(value)
  else sync.selected.delete(value)
}

async function openSyncModal() {
  sync.show = true
  sync.loading = true
  sync.selected = new Set()
  try {
    const [remote, local] = await Promise.all([getRemoteSwimlanes(), getDictItems('swimlane')])
    const localByValue = new Map(local.map(i => [i.value, i]))
    sync.diff.new = remote.filter(r => !localByValue.has(r.value))
      .map(r => ({ name: r.name, value: r.value, description: r.description }))
    sync.diff.updated = remote.filter(r => {
      const existed = localByValue.get(r.value)
      return existed && existed.name !== r.name
    }).map(r => ({ name: r.name, value: r.value, description: r.description }))
    sync.diff.new.forEach(e => sync.selected.add(e.value))
    sync.diff.updated.forEach(e => sync.selected.add(e.value))
  } catch (e) {
    message.error((e as Error).message || 'FSD 泳道拉取失败')
    sync.show = false
  } finally {
    sync.loading = false
  }
}

async function submitSync() {
  if (sync.selected.size === 0) { message.info('未选择任何条目'); return false }
  sync.loading = true
  try {
    const entries = [...sync.diff.new, ...sync.diff.updated]
      .filter(e => sync.selected.has(e.value))
    for (const entry of entries) {
      await createDictItem('swimlane', {
        name: entry.name,
        value: entry.value,
        description: entry.description,
      })
    }
    message.success(`已同步 ${entries.length} 条`)
    await loadItems()
  } catch (e) {
    message.error((e as Error).message || '同步失败')
    return false
  } finally {
    sync.loading = false
  }
}

// ─── 表格列定义 ────────────────────────────────────────────────────────────────
const columns = computed<DataTableColumns<AnyItem>>(() => [
  {
    title: '',
    key: 'pin',
    width: 40,
    render: (row) => h('span', {
      style: `cursor:pointer; display:inline-flex; align-items:center; color:${row.pinned ? '#5b6af0' : '#9ca3af'}`,
      title: row.pinned ? '取消置顶' : '置顶',
      onClick: () => doTogglePin(row),
    }, [h(Pin, { size: 14 })]),
  },
  {
    title: 'Name',
    key: 'name',
    ellipsis: { tooltip: true },
    render: (row) => row.disabled
      ? h('span', { style: 'opacity:0.4; text-decoration:line-through' }, row.name)
      : row.name,
  },
  { title: 'Value', key: 'value', ellipsis: { tooltip: true } },
  {
    title: '描述',
    key: 'description',
    ellipsis: { tooltip: true },
    render: (row) => row.description || h('span', { style: 'opacity:0.3' }, '—'),
  },
  {
    title: '最近使用',
    key: 'lastUsedAt',
    width: 160,
    render: (row) => row.lastUsedAt
      ? new Date(row.lastUsedAt).toLocaleString('zh-CN')
      : h('span', { style: 'opacity:0.3' }, '从未'),
  },
  {
    title: '操作',
    key: 'actions',
    width: key.value === 'appkey' ? 200 : (isReadonly.value ? 100 : 160),
    render: (row) => h(NSpace, { size: 'small' }, {
      default: () => [
        h(NButton, { size: 'tiny', ghost: true, onClick: () => openEditModal(row) }, { default: () => '编辑' }),
        key.value === 'appkey' && h(NButton, {
          size: 'tiny', ghost: true, type: row.disabled ? 'primary' : 'warning',
          onClick: () => toggleAppkeyDisabled(row),
        }, { default: () => row.disabled ? '启用' : '禁用' }),
        !isReadonly.value && h(NButton, {
          size: 'tiny', ghost: true, type: 'error',
          onClick: () => doDelete(row),
        }, { default: () => '删除' }),
      ].filter(Boolean),
    }),
  },
])

// ─── 数据加载 ─────────────────────────────────────────────────────────────────
async function loadItems() {
  loading.value = true
  try { items.value = await getDictItems(key.value) }
  finally { loading.value = false }
}

onMounted(async () => {
  const readonlyConfig = READONLY_DICTS.find(d => d.key === key.value)
  if (readonlyConfig) {
    dictMeta.value = { key: readonlyConfig.key, name: readonlyConfig.name }
    loading.value = true
    try {
      const [fetchedItems, meta] = await Promise.all([
        readonlyConfig.fetchItems(),
        getDictMeta(key.value),
      ])
      items.value = fetchedItems.map(item => ({
        ...item,
        pinned:      meta[item.id]?.pinned ?? false,
        lastUsedAt:  meta[item.id]?.lastUsedAt ?? 0,
        description: meta[item.id]?.description || item.description,
      }))
      items.value.sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
        return b.lastUsedAt - a.lastUsedAt
      })
    } finally { loading.value = false }
  } else {
    const allDicts = await getDicts()
    dictMeta.value = allDicts.find(d => d.key === key.value) ?? null
    await loadItems()
  }
})
</script>

<style scoped>
:deep(.pinned-row td) { background: rgba(91, 106, 240, 0.04); }

.tenant-search { position: relative; width: 100%; }
.tenant-search__panel {
  position: absolute;
  top: 100%;
  left: 0;
  right: 0;
  z-index: 10;
  margin-top: 4px;
  max-height: 240px;
  overflow-y: auto;
  background: var(--n-color, #fff);
  border: 1px solid #e5e7eb;
  border-radius: 6px;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1);
}
.tenant-search__option {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 6px 10px;
  font-size: 13px;
  cursor: pointer;
}
.tenant-search__option:hover { background: rgba(91, 106, 240, 0.06); }
.tenant-search__id { color: #9ca3af; font-family: monospace; }
</style>
