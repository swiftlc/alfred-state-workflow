<template>
  <div>
    <!-- 页头 -->
    <div class="hdr">
      <div>
        <div class="eyebrow">VAULT / 本地维护</div>
        <h1>账号库</h1>
      </div>
      <div class="acts">
        <button class="btn primary" @click="openAccount()">+ 新增账号</button>
      </div>
    </div>

    <!-- Tabs -->
    <div class="tabs">
      <button class="tab" :class="{ active: tab === 'accounts' }" @click="switchTab('accounts')">
        账号 <span class="count">{{ accounts.length }}</span>
      </button>
      <button class="tab" :class="{ active: tab === 'tenants' }" @click="switchTab('tenants')">
        租户 <span class="count">{{ tenants.length }}</span>
      </button>
    </div>

    <!-- 账号 -->
    <div v-show="tab === 'accounts'">
      <div class="toolbar">
        <div class="search">
          <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
          <input
            v-model="q"
            type="text"
            placeholder="搜索 账号 / 租户 / tenant_id / 业务 / tag　·　空格取交集，支持拼音"
          >
        </div>
        <div class="seg">
          <button :class="{ on: envFilter === 'all' }" @click="envFilter = 'all'">全部</button>
          <button :class="{ on: envFilter === 'prod' }" @click="envFilter = 'prod'">线上</button>
          <button :class="{ on: envFilter === 'test' }" @click="envFilter = 'test'">测试</button>
        </div>
      </div>

      <div class="stats">
        <div class="stat"><div class="k">ACCOUNTS</div><div class="v">{{ stats.accounts }}</div></div>
        <div class="stat"><div class="k">TENANTS</div><div class="v">{{ stats.tenants }}</div></div>
        <div class="stat"><div class="k">未登记租户</div><div class="v">{{ stats.unregistered }}</div></div>
        <div class="stat"><div class="k">密码超 180 天</div><div class="v">{{ stats.oldPwd }}</div></div>
      </div>

      <div class="tbl-wrap">
        <table>
          <colgroup>
            <col style="width:34px"><col style="width:236px"><col style="width:226px"><col style="width:188px">
            <col style="width:58px"><col style="width:118px"><col style="width:158px"><col style="width:88px">
          </colgroup>
          <thead>
            <tr>
              <th><input type="checkbox" :checked="allFilteredSelected" @change="toggleAll(($event.target as HTMLInputElement).checked)"></th>
              <th>账号</th>
              <th>租户</th>
              <th>密码</th>
              <th>环境</th>
              <th>业务</th>
              <th>TAG</th>
              <th style="text-align:right">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="a in filteredAccounts"
              :key="a.id"
              :data-acc="a.id"
              :class="{ retired: a.status === 'retired' }"
            >
              <td><input type="checkbox" :checked="selected.includes(a.id)" @change="toggleSel(a.id, ($event.target as HTMLInputElement).checked)"></td>
              <td>
                <span class="mono user clickable" :title="[a.label, a.note].filter(Boolean).join(' · ')"
                      @click="openAccountPeek(a)">{{ a.username }}</span>
                <div v-if="a.accountId" class="sub">
                  <span class="mono faint-val">ID {{ a.accountId }}</span>
                </div>
              </td>
              <td>
                <template v-if="a.tenantId">
                  <div class="cell-flex">
                    <span v-if="a.tenantName" class="link t-tenant" :title="`查看租户 ${a.tenantName}`"
                          @click="openTenantPeekByAccount(a)">{{ a.tenantName }}</span>
                    <span v-else class="unreg">未登记</span>
                  </div>
                  <div class="sub">
                    <span class="mono faint-val">{{ a.tenantId }}</span>
                  </div>
                </template>
                <span v-else class="dash">—</span>
              </td>
              <td>
                <div class="cell-flex">
                  <span class="pw" :class="{ hide: !shown.includes(a.id) }">{{ shown.includes(a.id) ? a.password : pwdMask }}</span>
                  <button class="icon-btn" title="显示/隐藏" @click="togglePwd(a.id)">
                    <svg viewBox="0 0 24 24"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z" /><circle cx="12" cy="12" r="2.5" /></svg>
                  </button>
                  <button class="icon-btn" title="复制密码" @click="copy(a.password, '已复制密码')">
                    <svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="1" /><path d="M5 15V5a1 1 0 0 1 1-1h10" /></svg>
                  </button>
                </div>
              </td>
              <td><span class="env" :class="a.env" :title="envName(a.env)">{{ envMeta[a.env].label }}</span></td>
              <td><span class="sys">{{ a.system }}</span></td>
              <td><div class="tags"><span v-for="g in a.tags" :key="g" class="tag">{{ g }}</span></div></td>
              <td>
                <div class="row-acts">
                  <button class="icon-btn" title="编辑" @click="openAccount(a)">
                    <svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z" /></svg>
                  </button>
                  <button class="icon-btn" :title="a.status === 'active' ? '停用' : '启用'" @click="toggleRetire(a)">
                    <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" /><path d="M6 6l12 12" /></svg>
                  </button>
                  <button class="icon-btn" title="删除" @click="removeAccount(a)">
                    <svg viewBox="0 0 24 24"><path d="M4 7h16" /><path d="M9 7V4h6v3" /><path d="M6 7l1 13h10l1-13" /></svg>
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
        <div v-if="!loading && !filteredAccounts.length" class="empty">没有匹配的账号</div>
        <div v-if="loading" class="empty">加载中…</div>
      </div>
    </div>

    <!-- 租户 -->
    <div v-show="tab === 'tenants'">
      <div class="toolbar">
        <div class="search">
          <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
          <input v-model="tq" type="text" placeholder="搜索 租户名 / tenant_id / 备注　·　空格取交集，支持拼音">
        </div>
        <div class="seg">
          <button :class="{ on: tenvFilter === 'all' }" @click="tenvFilter = 'all'">全部</button>
          <button :class="{ on: tenvFilter === 'prod' }" @click="tenvFilter = 'prod'">线上</button>
          <button :class="{ on: tenvFilter === 'test' }" @click="tenvFilter = 'test'">测试</button>
        </div>
        <span class="isolation-note">QP 独立租户表 · 与字典 tenant 隔离</span>
        <button class="btn" @click="openTenant()">+ 新增租户</button>
      </div>

      <div class="tbl-wrap">
        <table style="min-width:760px">
          <colgroup>
            <col style="width:34px"><col><col style="width:170px"><col style="width:46px"><col style="width:150px"><col style="width:76px">
          </colgroup>
          <thead>
            <tr>
              <th><input type="checkbox" :checked="allTenantsSelected" @change="toggleAllTenants(($event.target as HTMLInputElement).checked)"></th>
              <th>租户名称 / 备注</th>
              <th>TENANT_ID</th>
              <th>环境</th>
              <th>关联账号</th>
              <th style="text-align:right">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="t in filteredTenants" :key="t.id">
              <td><input type="checkbox" :checked="tenantSelected.includes(t.id)" @change="toggleTenantSel(t.id, ($event.target as HTMLInputElement).checked)"></td>
              <td>
                <span class="t-title">{{ t.name }}</span>
                <span class="t-sub">{{ t.note }}</span>
              </td>
              <td>
                <span class="mono">{{ t.tenantId }}</span>
              </td>
              <td><span class="env" :class="t.env">{{ envMeta[t.env].label }}</span></td>
              <td>
                <span v-if="!t.accountCount" class="dash">—</span>
                <span v-else class="link" :title="`查看 ${t.name} 的账号`" @click="openTenantPeek(t)">{{ t.accountCount }} 个账号</span>
              </td>
              <td>
                <div class="row-acts">
                  <button class="icon-btn" title="编辑" @click="openTenant(t)">
                    <svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z" /></svg>
                  </button>
                  <button class="icon-btn" title="删除" @click="removeTenant(t)">
                    <svg viewBox="0 0 24 24"><path d="M4 7h16" /><path d="M9 7V4h6v3" /><path d="M6 7l1 13h10l1-13" /></svg>
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
        <div v-if="!loading && !filteredTenants.length" class="empty">没有匹配的租户</div>
      </div>
    </div>

    <!-- 批量条 -->
    <div class="bulk" :class="{ show: tab === 'accounts' && selected.length > 0 }">
      <span class="n">已选 <b>{{ selected.length }}</b> 项</span>
      <span class="sep"></span>
      <div class="bulk-menu">
        <button class="b" @click="bulkMenu = bulkMenu === 'tag' ? null : 'tag'">打 TAG</button>
        <div v-if="bulkMenu === 'tag'" class="menu-panel">
          <input v-model="bulkTagText" placeholder="多个用逗号分隔" @keydown.enter="applyBulkTag">
          <button class="btn sm primary" @click="applyBulkTag">应用</button>
        </div>
      </div>
      <div class="bulk-menu">
        <button class="b" @click="bulkMenu = bulkMenu === 'env' ? null : 'env'">改环境</button>
        <div v-if="bulkMenu === 'env'" class="menu-panel">
          <button v-for="m in envChoices" :key="m.value" class="btn sm" @click="applyBulkEnv(m.value)">{{ m.name }}</button>
        </div>
      </div>
      <button class="b" @click="bulkSetStatus('retired')">停用</button>
      <button class="b" @click="bulkSetStatus('active')">启用</button>
      <button class="b" @click="bulkCopy">复制用户名</button>
      <span class="sep"></span>
      <button class="b danger" @click="bulkDelete">删除</button>
    </div>

    <div class="bulk" :class="{ show: tab === 'tenants' && tenantSelected.length > 0 }">
      <span class="n">已选 <b>{{ tenantSelected.length }}</b> 个租户</span>
      <span class="sep"></span>
      <button class="b" @click="copyTenantIds">复制 ID（换行）</button>
      <button class="b" @click="copyTenantNames">复制名称</button>
    </div>

    <!-- 抽屉 -->
    <div class="mask" :class="{ show: drawer.open }" @click="closeDrawer"></div>
    <aside class="drawer" :class="{ show: drawer.open }">
      <div class="dr-head">
        <h2>{{ drawer.mode === 'account' ? (drawer.id ? '编辑账号' : '新增账号') : (drawer.id ? '编辑租户' : '新增租户') }}</h2>
        <button class="icon-btn" @click="closeDrawer">
          <svg viewBox="0 0 24 24"><path d="M5 5l14 14M19 5L5 19" /></svg>
        </button>
      </div>

      <div v-if="drawer.mode === 'account'" class="dr-body">
        <div class="fld">
          <label>标题 *</label>
          <input v-model="form.label" type="text" placeholder="如：正餐·全功能账号">
          <div class="hint">列表里显示的主标题，写清业态与特点</div>
        </div>
        <div class="row2">
          <div class="fld">
            <label>环境 *</label>
            <n-select :value="form.env" size="small" :options="envOptions"
                      @update:value="v => { form.env = asStr(v, 'test'); filterTenantPicker() }" />
          </div>
          <div class="fld">
            <label>系统 *</label>
            <n-select :value="form.system" size="small" filterable tag :options="systemFormOptions"
                      @update:value="v => (form.system = asStr(v))" />
          </div>
        </div>
        <div class="row2">
          <div class="fld">
            <label>用户名 *</label>
            <input v-model="form.username" type="text">
          </div>
          <div class="fld">
            <label>密码 *</label>
            <input v-model="form.password" type="text">
          </div>
        </div>
        <div class="fld">
          <label>ACCOUNT_ID</label>
          <input v-model="form.accountId" type="text" placeholder="catx_account_role.account_id，可空">
        </div>
        <div class="fld">
          <label>TAG</label>
          <input v-model="form.tagsText" type="text" placeholder="正餐, 外卖, 会员">
          <div class="hint">逗号分隔；业态、开通功能、适用场景都写这里，用于检索与筛选</div>
        </div>
        <div class="fld">
          <label>备注</label>
          <textarea v-model="form.note" rows="3" placeholder="这个账号开通了什么、适合测什么能力"></textarea>
        </div>
        <div class="fld">
          <label>租户（1 个，可空）</label>
          <n-select
            :value="tenantValue"
            size="small"
            filterable
            tag
            clearable
            placeholder="选一个租户，或输入还没登记的 tenant_id"
            :options="tenantSelectOptions"
            @update:value="v => (tenantValue = v == null || v === '' ? null : String(v))"
          />
          <div class="hint">
            <template v-if="!tenantValue">不填则列表里显示 —</template>
            <template v-else-if="resolvedTenant">→ {{ resolvedTenant.name }}（{{ envName(resolvedTenant.env) }}）</template>
            <template v-else>
              <span class="unreg">未登记</span> 保存后列表显示「未登记」
              <span class="link" @click="registerTenantFromForm">登记为新租户</span>
            </template>
          </div>
          <div class="hint" style="margin-top:8px">qp 租户表独立维护，和字典里的 tenant 互不影响</div>
        </div>
        <div class="fld">
          <label>状态</label>
          <n-select :value="form.status" size="small" :options="statusFormOptions"
                    @update:value="v => (form.status = asStr(v, 'active'))" />
        </div>
      </div>

      <div v-else class="dr-body">
        <div class="fld">
          <label>租户名称 *</label>
          <input v-model="tenantForm.name" type="text">
        </div>
        <div class="row2">
          <div class="fld">
            <label>TENANT_ID *</label>
            <input v-model="tenantForm.tenantId" type="text">
            <div class="hint">同一环境下唯一</div>
          </div>
          <div class="fld">
            <label>环境 *</label>
            <n-select :value="tenantForm.env" size="small" :options="envOptions"
                      @update:value="v => (tenantForm.env = asStr(v, 'test'))" />
          </div>
        </div>
        <div class="fld">
          <label>备注</label>
          <textarea v-model="tenantForm.note" rows="3"></textarea>
        </div>
        <div v-if="drawer.id" class="fld">
          <label>使用该租户的账号</label>
          <div class="picker" style="height:auto;max-height:180px">
            <div
              v-for="a in accountsForTenant(drawer.id)"
              :key="a.id"
              class="it"
              :title="`查看 ${a.username}`"
              @click="openAccountPeek(a)"
            >
              <span class="mono">{{ a.username }}</span>
              <span class="id">{{ a.accountId ? 'ID ' + a.accountId : envName(a.env) }}</span>
              <span class="go">查看 →</span>
            </div>
            <div v-if="!accountsForTenant(drawer.id).length" class="it muted">暂无账号使用</div>
          </div>
        </div>
      </div>

      <div class="dr-foot">
        <button class="btn" @click="closeDrawer">取消</button>
        <button class="btn primary" :disabled="saving" @click="saveDrawer">{{ saving ? '保存中…' : '保存' }}</button>
      </div>
    </aside>

    <!-- 查看弹窗（账号 / 租户） -->
    <div class="mask peek-mask" :class="{ show: peek.open }" @click="closePeek"></div>
    <div class="peek" :class="{ show: peek.open }">
      <template v-if="peek.mode === 'account' && peek.acc">
        <div class="pk-head">
          <div class="pk-head-main">
            <div class="pk-eyebrow">ACCOUNT</div>
            <div class="pk-title mono">{{ peek.acc.username }}</div>
            <div class="pk-badges">
              <span class="env" :class="peek.acc.env">{{ envName(peek.acc.env) }}</span>
              <span class="sys">{{ peek.acc.system }}</span>
              <span v-if="peek.acc.status === 'retired'" class="pk-retired">已停用</span>
            </div>
          </div>
          <button class="icon-btn" title="关闭" @click="closePeek">
            <svg viewBox="0 0 24 24"><path d="M5 5l14 14M19 5L5 19" /></svg>
          </button>
        </div>
        <div class="pk-body">
          <div class="kv">
            <span class="k">密码</span>
            <span class="v mono">{{ peekShown ? peek.acc.password : pwdMask }}</span>
            <span class="ops">
              <button class="icon-btn" :title="peekShown ? '隐藏' : '显示'" @click="peekShown = !peekShown">
                <svg viewBox="0 0 24 24"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z" /><circle cx="12" cy="12" r="2.5" /></svg>
              </button>
              <button class="icon-btn" title="复制密码" @click="copy(peek.acc.password, '已复制密码')">
                <svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="1" /><path d="M5 15V5a1 1 0 0 1 1-1h10" /></svg>
              </button>
            </span>
          </div>
          <div class="kv">
            <span class="k">ACCOUNT_ID</span>
            <span class="v mono">{{ peek.acc.accountId || '—' }}</span>
            <span class="ops"></span>
          </div>
          <div class="kv">
            <span class="k">租户</span>
            <span class="v">
              <template v-if="peek.acc.tenantId">
                <span v-if="peek.acc.tenantName" class="link" @click="openTenantPeekByAccount(peek.acc)">{{ peek.acc.tenantName }}</span>
                <span v-else class="unreg">未登记</span>
                <span class="mono faint-val">{{ peek.acc.tenantId }}</span>
              </template>
              <span v-else class="dash">—</span>
            </span>
            <span class="ops"></span>
          </div>
          <div class="kv">
            <span class="k">TAG</span>
            <span class="v"><div class="tags"><span v-for="g in peek.acc.tags" :key="g" class="tag">{{ g }}</span><span v-if="!peek.acc.tags.length" class="dash">—</span></div></span>
            <span class="ops"></span>
          </div>
          <div v-if="peek.acc.note" class="kv">
            <span class="k">备注</span>
            <span class="v note">{{ peek.acc.note }}</span>
            <span class="ops"></span>
          </div>
        </div>
        <div class="pk-foot">
          <span class="spacer"></span>
          <button class="btn" @click="closePeek">关闭</button>
          <button class="btn primary" @click="peekEditAccount">编辑账号</button>
        </div>
      </template>

      <template v-else-if="peek.mode === 'tenant' && peek.ten">
        <div class="pk-head">
          <div class="pk-head-main">
            <div class="pk-eyebrow">TENANT</div>
            <div class="pk-title">{{ peek.ten.name }}</div>
            <div class="pk-badges">
              <span class="env" :class="peek.ten.env">{{ envName(peek.ten.env) }}</span>
              <span class="mono faint-val">tenant_id {{ peek.ten.tenantId }}</span>
            </div>
          </div>
          <button class="icon-btn" title="关闭" @click="closePeek">
            <svg viewBox="0 0 24 24"><path d="M5 5l14 14M19 5L5 19" /></svg>
          </button>
        </div>
        <div class="pk-body">
          <div v-if="peek.ten.note" class="kv">
            <span class="k">备注</span><span class="v note">{{ peek.ten.note }}</span><span class="ops"></span>
          </div>
          <div class="pk-section">使用该租户的账号 · {{ accountsForTenant(peek.ten.id).length }}</div>
          <div class="pk-list">
            <div v-for="a in accountsForTenant(peek.ten.id)" :key="a.id" class="pk-row" @click="openAccountPeek(a)">
              <span class="mono">{{ a.username }}</span>
              <span class="mono faint-val">{{ a.accountId ? 'ID ' + a.accountId : '' }}</span>
              <span class="tags"><span v-for="g in a.tags" :key="g" class="tag">{{ g }}</span></span>
              <span class="go">查看 →</span>
            </div>
            <div v-if="!accountsForTenant(peek.ten.id).length" class="pk-row muted">暂无账号使用</div>
          </div>
        </div>
        <div class="pk-foot">
          <span class="spacer"></span>
          <button class="btn" @click="closePeek">关闭</button>
          <button class="btn primary" @click="peekEditTenant">编辑租户</button>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { NSelect, useDialog, useMessage } from 'naive-ui'
import { matchQuery } from '@/utils/search'
import {
  listAccounts, createAccount, updateAccount, deleteAccount, bulkAccounts,
  listTenants, createTenant, updateTenant, deleteTenant,
  type QpAccount, type QpEnv, type QpTenant,
} from '@/api/qp'

const message = useMessage()
const dialog = useDialog()

const envMeta: Record<QpEnv, { label: string; name: string }> = {
  test: { label: '测', name: '测试' },
  stg: { label: '预', name: '预发' },
  prod: { label: '线', name: '线上' },
}
const pwdMask = '••••••••'

const accounts = ref<QpAccount[]>([])
const tenants = ref<QpTenant[]>([])
const loading = ref(false)
const saving = ref(false)

const tab = ref<'accounts' | 'tenants'>('accounts')
const q = ref('')
const shown = ref<string[]>([])
const selected = ref<string[]>([])
const bulkMenu = ref<null | 'tag' | 'env'>(null)
const bulkTagText = ref('')
const envFilter = ref<'all' | 'test' | 'prod'>('all')
const tenvFilter = ref<'all' | 'test' | 'prod'>('all')

const tq = ref('')
const tenantSelected = ref<string[]>([])

const drawer = reactive<{ open: boolean; mode: 'account' | 'tenant'; id: string | null }>({
  open: false, mode: 'account', id: null,
})
const form = reactive({
  label: '', username: '', password: '', env: 'test', system: '',
  tagsText: '', note: '', tenantId: '', accountId: '', status: 'active',
})
const tenantForm = reactive({ name: '', tenantId: '', env: 'test', note: '' })

const envName = (e: string) => envMeta[e as QpEnv]?.name ?? e
const tenantPickerQ = ref('')
const pendingAccount = ref<null | { form: Record<string, string>; tenant: string | null }>(null)

/* ── 统一搜索：一个输入框，环境 / 租户 / tag / 业务 都当普通文本 ───────── */
const tenantValue = ref<string | null>(null)

const stripPunct = (v: string) => v.replace(/[^\u4e00-\u9fa5a-z0-9]/gi, '')
const asStr = (v: string | number | null | undefined, fb = '') => (v == null || v === '' ? fb : String(v))

// 空格分隔多条件，逐词 AND
function matchAllTerms(input: string, ...targets: (string | null | undefined)[]) {
  const terms = input.trim().split(/\s+/).filter(Boolean)
  if (!terms.length) return true
  return terms.every(t => matchQuery(t, ...targets))
}

// 环境只剩 测试 / 线上（预发已从产品里去掉，历史 stg 数据仍能正常显示）
const envOptions = [
  { label: '测试', value: 'test' },
  { label: '线上', value: 'prod' },
]
const envChoices = [
  { value: 'test' as QpEnv, name: '测试' },
  { value: 'prod' as QpEnv, name: '线上' },
]
const statusFormOptions = [
  { label: '在用', value: 'active' },
  { label: '停用', value: 'retired' },
]

/* ── 选项 ─────────────────────────────────────────────── */
const systems = computed(() => Array.from(new Set(accounts.value.map(a => a.system))).sort())
const systemOptions = computed(() => systems.value.length ? systems.value : ['牵牛花商家端', '星火后台'])
const systemFormOptions = computed(() => {
  const list = Array.from(new Set([...systems.value, '牵牛花商家端', '星火后台']))
  return list.map(x => ({ label: x, value: x }))
})
const tenantSelectOptions = computed(() =>
  tenants.value
    .filter(t => t.env === form.env)
    .map(t => ({ label: `${t.name} · ${t.tenantId}`, value: t.tenantId }))
)

const filteredAccounts = computed(() => accounts.value.filter(a => {
  if (envFilter.value !== 'all' && a.env !== envFilter.value) return false
  return matchAllTerms(
    q.value,
    a.username,
    a.label,
    stripPunct(a.label),
    a.note,
    stripPunct(a.note),
    a.system,
    stripPunct(a.system),
    a.accountId,
    a.tenantName,
    a.tenantId,
    a.tags.join(' '),
  )
}))

const filteredTenants = computed(() => tenants.value.filter(t => {
  if (tenvFilter.value !== 'all' && t.env !== tenvFilter.value) return false
  return matchAllTerms(
    tq.value,
    t.name,
    stripPunct(t.name),
    t.tenantId,
    t.note,
    stripPunct(t.note),
  )
}))


const stats = computed(() => {
  const rows = filteredAccounts.value
  const registered = new Set(rows.filter(a => a.tenantRegistered).map(a => `${a.env}:${a.tenantId}`))
  return {
    accounts: rows.length,
    tenants: registered.size,
    unregistered: rows.filter(a => a.tenantId && !a.tenantRegistered).length,
    oldPwd: rows.filter(a => pwdAgeDays(a) > 180).length,
  }
})

const allFilteredSelected = computed(() =>
  filteredAccounts.value.length > 0 && filteredAccounts.value.every(a => selected.value.includes(a.id)))
const allTenantsSelected = computed(() =>
  filteredTenants.value.length > 0 && filteredTenants.value.every(t => tenantSelected.value.includes(t.id)))

const resolvedTenant = computed(() => {
  const tid = (tenantValue.value || '').trim()
  if (!tid) return null
  return tenants.value.find(t => t.tenantId === tid && t.env === form.env) || null
})

function accountsForTenant(tenantRowId: string) {
  const t = tenants.value.find(x => x.id === tenantRowId)
  if (!t) return []
  return accounts.value.filter(a => a.env === t.env && a.tenantId === t.tenantId)
}
/* ── 查看弹窗：不切 tab、不动搜索，就地看详情 ───────────── */
const peek = reactive<{ open: boolean; mode: 'account' | 'tenant'; acc: QpAccount | null; ten: QpTenant | null }>({
  open: false, mode: 'account', acc: null, ten: null,
})
const peekShown = ref(false)

function openAccountPeek(a: QpAccount) {
  peek.mode = 'account'
  peek.acc = a
  peekShown.value = false
  peek.open = true
}
function openTenantPeek(t: QpTenant) {
  peek.mode = 'tenant'
  peek.ten = t
  peek.open = true
}
function openTenantPeekByAccount(a: QpAccount) {
  if (!a.tenantId) return
  const t = tenants.value.find(x => x.env === a.env && x.tenantId === a.tenantId)
  if (!t) { message.info('该账号的租户还没登记'); return }
  openTenantPeek(t)
}
function closePeek() {
  peek.open = false
}
function peekEditAccount() {
  const a = peek.acc
  if (!a) return
  closePeek()
  closeDrawer()
  openAccount(a)
}
function peekEditTenant() {
  const t = peek.ten
  if (!t) return
  closePeek()
  closeDrawer()
  openTenant(t)
}

/* ── 载入 ─────────────────────────────────────────────── */
async function loadAll() {
  loading.value = true
  try {
    const [a, t] = await Promise.all([listAccounts(), listTenants()])
    accounts.value = a
    tenants.value = t
  } catch (e) {
    message.error((e as Error).message)
  } finally {
    loading.value = false
  }
}
onMounted(loadAll)

// 抽屉 / 弹窗打开时锁住下层滚动，避免滚轮穿透；关闭后还原。
// 注意：页面真正的滚动容器不是 body，而是布局里的 div.h-full.overflow-auto，
// 所以要从抽屉往上找第一个 overflow auto/scroll 的祖先，锁它。
let lockedHost: HTMLElement | null = null
let prevHostOverflow = ''
function findScrollHost(start: HTMLElement | null): HTMLElement | null {
  let el: HTMLElement | null = start?.parentElement ?? null
  while (el && el !== document.body && el !== document.documentElement) {
    const ov = getComputedStyle(el).overflowY
    if (ov === 'auto' || ov === 'scroll') return el
    el = el.parentElement
  }
  return null
}
function syncScrollLock() {
  const locked = drawer.open || peek.open
  if (locked) {
    if (!lockedHost) {
      lockedHost = findScrollHost(document.querySelector('.drawer') as HTMLElement | null)
      if (lockedHost) {
        prevHostOverflow = lockedHost.style.overflow
        lockedHost.style.overflow = 'hidden'
      }
    }
    document.body.style.overflow = 'hidden'
  } else {
    if (lockedHost) {
      lockedHost.style.overflow = prevHostOverflow
      lockedHost = null
      prevHostOverflow = ''
    }
    document.body.style.overflow = ''
  }
}
watch(() => drawer.open || peek.open, syncScrollLock)
onUnmounted(syncScrollLock)

/* ── 展示辅助 ─────────────────────────────────────────── */
function pwdAgeDays(a: QpAccount) {
  if (!a.pwdUpdatedAt) return 0
  return Math.floor((Date.now() - new Date(a.pwdUpdatedAt).getTime()) / 86400000)
}
async function copy(text: string, msg: string) {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    document.body.appendChild(ta)
    ta.select()
    document.execCommand('copy')
    ta.remove()
  }
  message.success(msg)
}

/* ── 筛选交互 ─────────────────────────────────────────── */
function switchTab(t: 'accounts' | 'tenants') {
  tab.value = t
  selected.value = []
  tenantSelected.value = []
  bulkMenu.value = null
}
function toggleSel(id: string, on: boolean) {
  selected.value = on ? Array.from(new Set([...selected.value, id])) : selected.value.filter(x => x !== id)
}
function toggleTenantSel(id: string, on: boolean) {
  tenantSelected.value = on
    ? Array.from(new Set([...tenantSelected.value, id]))
    : tenantSelected.value.filter(x => x !== id)
}
function toggleAll(on: boolean) {
  selected.value = on ? filteredAccounts.value.map(a => a.id) : []
}
function toggleAllTenants(on: boolean) {
  tenantSelected.value = on ? filteredTenants.value.map(t => t.id) : []
}
function togglePwd(id: string) {
  shown.value = shown.value.includes(id) ? shown.value.filter(x => x !== id) : [...shown.value, id]
}

/* ── 账号操作 ─────────────────────────────────────────── */
function openAccount(a?: QpAccount) {
  drawer.mode = 'account'
  drawer.id = a?.id ?? null
  drawer.open = true
  bulkMenu.value = null
  Object.assign(form, {
    label: a?.label ?? '',
    username: a?.username ?? '',
    password: a?.password ?? '',
    env: a?.env ?? 'test',
    system: a?.system ?? systemOptions.value[0],
    tagsText: (a?.tags ?? []).join(', '),
    note: a?.note ?? '',
    tenantId: a?.tenantId ?? '',
    accountId: a?.accountId ?? '',
    status: a?.status ?? 'active',
  })
  tenantValue.value = a?.tenantId ?? null
  tenantPickerQ.value = ''
}
function openTenant(t?: QpTenant) {
  drawer.mode = 'tenant'
  drawer.id = t?.id ?? null
  drawer.open = true
  bulkMenu.value = null
  Object.assign(tenantForm, {
    name: t?.name ?? '',
    tenantId: t?.tenantId ?? '',
    env: t?.env ?? 'test',
    note: t?.note ?? '',
  })
}
function closeDrawer() {
  drawer.open = false
  drawer.id = null
}
function filterTenantPicker() {
  // 环境切换后，若当前 tenant_id 在新环境下不存在，保持原值（保存后显示未登记）
  tenantPickerQ.value = ''
}
function registerTenantFromForm() {
  const tid = (tenantValue.value || '').trim()
  if (!tid) return
  // 记住当前账号表单，登记完租户后原样带回
  pendingAccount.value = { form: { ...form }, tenant: tenantValue.value }
  openTenant()
  Object.assign(tenantForm, { name: tid, tenantId: tid, env: form.env, note: '由账号表单登记' })
}

async function saveDrawer() {
  if (saving.value) return
  saving.value = true
  try {
    if (drawer.mode === 'account') {
      if (!form.label.trim() || !form.username.trim() || !form.password) {
        message.warning('标题 / 用户名 / 密码 必填')
        return
      }
      const payload = {
        label: form.label.trim(),
        username: form.username.trim(),
        password: form.password,
        env: form.env as QpEnv,
        system: form.system,
        tenantId: (tenantValue.value || '').trim() || null,
        accountId: form.accountId.trim() || null,
        tags: form.tagsText.split(/[,，]/).map(s => s.trim()).filter(Boolean),
        note: form.note.trim(),
        status: form.status as 'active' | 'retired',
      }
      if (drawer.id) await updateAccount(drawer.id, payload)
      else await createAccount(payload)
      message.success(drawer.id ? '已保存' : '已新增账号')
    } else {
      if (!tenantForm.name.trim() || !tenantForm.tenantId.trim()) {
        message.warning('名称与 tenant_id 必填')
        return
      }
      const payload = {
        name: tenantForm.name.trim(),
        tenantId: tenantForm.tenantId.trim(),
        env: tenantForm.env as QpEnv,
        note: tenantForm.note.trim(),
      }
      if (drawer.id) await updateTenant(drawer.id, payload)
      else await createTenant(payload)
      message.success(drawer.id ? '已保存' : '已新增租户')
    }
    const back = drawer.mode === 'tenant' ? pendingAccount.value : null
    closeDrawer()
    await loadAll()
    if (back) {
      pendingAccount.value = null
      Object.assign(form, back.form)
      tenantValue.value = back.tenant
      drawer.mode = 'account'
      drawer.id = null
      drawer.open = true
      message.info('租户已登记，继续保存账号')
    }
  } catch (e) {
    message.error((e as Error).message)
  } finally {
    saving.value = false
  }
}

async function toggleRetire(a: QpAccount) {
  try {
    await updateAccount(a.id, { status: a.status === 'active' ? 'retired' : 'active' })
    message.success(a.status === 'active' ? `已停用：${a.label}` : `已启用：${a.label}`)
    await loadAll()
  } catch (e) {
    message.error((e as Error).message)
  }
}

function removeAccount(a: QpAccount) {
  dialog.warning({
    title: '删除账号',
    content: `删除「${a.label}」？此操作不可撤销。`,
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: async () => {
      try {
        await deleteAccount(a.id)
        message.success('已删除')
        selected.value = selected.value.filter(x => x !== a.id)
        await loadAll()
      } catch (e) {
        message.error((e as Error).message)
      }
    },
  })
}

function removeTenant(t: QpTenant) {
  dialog.warning({
    title: '删除租户',
    content: t.accountCount
      ? `删除「${t.name}」？${t.accountCount} 个账号的租户会变成「未登记」（账号数据不动）。`
      : `删除「${t.name}」？`,
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: async () => {
      try {
        await deleteTenant(t.id)
        message.success('已删除租户')
        tenantSelected.value = tenantSelected.value.filter(x => x !== t.id)
        await loadAll()
      } catch (e) {
        message.error((e as Error).message)
      }
    },
  })
}

/* ── 批量 ─────────────────────────────────────────────── */
async function applyBulkTag() {
  const tags = bulkTagText.value.split(/[,，]/).map(s => s.trim()).filter(Boolean)
  if (!tags.length) { message.warning('请输入 tag'); return }
  try {
    await bulkAccounts(selected.value, { addTags: tags })
    message.success(`已为 ${selected.value.length} 个账号加 tag：${tags.join('、')}`)
    bulkMenu.value = null
    bulkTagText.value = ''
    selected.value = []
    await loadAll()
  } catch (e) {
    message.error((e as Error).message)
  }
}
async function applyBulkEnv(e: string) {
  const envValue = e as QpEnv
  try {
    await bulkAccounts(selected.value, { env: envValue })
    message.success(`已改环境：${envName(envValue)}（${selected.value.length} 个）`)
    bulkMenu.value = null
    selected.value = []
    await loadAll()
  } catch (e2) {
    message.error((e2 as Error).message)
  }
}
async function bulkSetStatus(status: 'active' | 'retired') {
  try {
    await bulkAccounts(selected.value, { status })
    message.success(`已${status === 'retired' ? '停用' : '启用'} ${selected.value.length} 个账号`)
    selected.value = []
    await loadAll()
  } catch (e) {
    message.error((e as Error).message)
  }
}
async function bulkCopy() {
  const names = accounts.value.filter(a => selected.value.includes(a.id)).map(a => a.username)
  await copy(names.join('\n'), `已复制 ${names.length} 个用户名`)
}
function bulkDelete() {
  dialog.warning({
    title: '批量删除',
    content: `删除选中的 ${selected.value.length} 个账号？此操作不可撤销。`,
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: async () => {
      try {
        const ids = [...selected.value]
        for (const id of ids) await deleteAccount(id)
        message.success(`已删除 ${ids.length} 个账号`)
        selected.value = []
        await loadAll()
      } catch (e) {
        message.error((e as Error).message)
      }
    },
  })
}

/* ── 租户批量 ─────────────────────────────────────────── */
function copyTenantIds() {
  const ids = tenants.value.filter(t => tenantSelected.value.includes(t.id)).map(t => t.tenantId)
  copy(ids.join('\n'), `已复制 ${ids.length} 个 tenant_id`)
}
function copyTenantNames() {
  const names = tenants.value.filter(t => tenantSelected.value.includes(t.id)).map(t => t.name)
  copy(names.join('\n'), `已复制 ${names.length} 个租户名称`)
}
</script>

<style scoped>
.hdr { display:flex; align-items:flex-end; justify-content:space-between; gap:16px; margin-bottom:14px }
.eyebrow{display:inline-flex;align-items:center;gap:7px;font:600 9.5px var(--font-mono);letter-spacing:.12em;color:var(--color-text-faint)}
.eyebrow::before{content:"";width:22px;height:1px;background:var(--color-strong)}
h1{font-size:18px;font-weight:650;letter-spacing:-.02em;margin-top:6px}
.acts{display:flex;gap:8px;align-items:center}

.btn{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 11px;border:1px solid var(--color-border-strong);border-radius:6px;background:var(--color-surface);color:var(--color-text);font-size:12px;font-weight:500}
.btn:hover{background:var(--color-surface-2)}
.btn.primary{background:var(--color-strong);border-color:var(--color-strong);color:#fff}
.btn.primary:hover{filter:brightness(1.06)}
.btn.sm{height:24px;padding:0 8px;font-size:11.5px}
.btn.danger{color:#b42318;border-color:#e6c3bf}
.btn:disabled{opacity:.5;cursor:not-allowed}
.icon-btn{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border:0;background:none;border-radius:4px;color:var(--color-text-faint)}
.icon-btn:hover{background:var(--color-surface-2);color:var(--color-text)}
.icon-btn svg{width:13px;height:13px;stroke:currentColor;fill:none;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}

.tabs{display:flex;gap:2px;border-bottom:1px solid var(--color-border);margin-bottom:12px}
.tab{position:relative;display:flex;align-items:center;gap:7px;padding:8px 12px 9px;border:0;background:none;font-size:12.5px;font-weight:500;color:var(--color-text-muted)}
.tab:hover{color:var(--color-text)}
.tab.active{color:var(--color-text)}
.tab.active::after{content:"";position:absolute;left:10px;right:10px;bottom:-1px;height:2px;background:var(--color-strong);border-radius:2px}
.count{font:600 9.5px var(--font-mono);color:var(--color-text-faint);background:var(--color-surface-2);border:1px solid var(--color-border);border-radius:99px;padding:1px 6px}

.toolbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:8px}
.search{position:relative;flex:1 1 340px;min-width:260px}
.search > input{width:100%;height:30px;padding:0 10px 0 30px;border:1px solid var(--color-border);border-radius:6px;background:var(--color-surface);font-size:12px}
.search > input::placeholder{color:var(--color-text-faint)}
.search > input:focus{outline:none;border-color:var(--color-strong);box-shadow:0 0 0 3px rgba(59,91,219,.10)}
.search > svg{position:absolute;left:9px;top:8px;width:14px;height:14px;stroke:var(--color-text-faint);fill:none;stroke-width:1.8;stroke-linecap:round}
.seg{display:inline-flex;border:1px solid var(--color-border);border-radius:6px;overflow:hidden;background:var(--color-surface)}
.seg button{height:30px;padding:0 12px;border:0;background:none;font-size:12px;color:var(--color-text-muted);border-right:1px solid var(--color-border)}
.seg button:last-child{border-right:0}
.seg button.on{background:var(--color-surface-2);color:var(--color-text);font-weight:600}
.isolation-note{font:600 9.5px var(--font-mono);color:var(--color-text-faint);letter-spacing:.04em}


.stats{display:grid;grid-template-columns:repeat(4,1fr);border:1px solid var(--color-border);border-radius:6px;background:var(--color-surface);margin-bottom:10px;overflow:hidden}
.stat{padding:9px 12px;border-right:1px solid var(--color-border)}
.stat:last-child{border-right:0}
.stat .k{font:600 9px var(--font-mono);letter-spacing:.1em;color:var(--color-text-faint)}
.stat .v{font:650 17px var(--font-mono);letter-spacing:-.02em;margin-top:2px}

.tbl-wrap{border:1px solid var(--color-border);border-radius:6px;background:var(--color-surface);overflow:auto;overscroll-behavior:contain;max-height:calc(100vh - 318px);min-height:240px;scrollbar-gutter:stable}
table{width:100%;min-width:1106px;border-collapse:collapse;table-layout:fixed}
th{position:sticky;top:0;z-index:2;font:600 9.5px var(--font-mono);letter-spacing:.08em;color:var(--color-text-faint);text-align:left;padding:8px 10px;background:var(--color-surface-2);border-bottom:1px solid var(--color-border);white-space:nowrap}
td{padding:7px 10px;border-bottom:1px solid var(--color-border);vertical-align:middle;font-size:12px;line-height:1.45}
tbody tr:last-child td{border-bottom:0}
tbody tr:hover{background:#fafbfc}
tbody tr.retired td{color:var(--color-text-faint)}
tbody tr.retired .t-title{text-decoration:line-through}
.t-title{font-weight:600;font-size:12.5px;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.t-sub{color:var(--color-text-muted);font-size:11px;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.user{font-size:12.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.user.clickable{cursor:pointer}
.user.clickable:hover{text-decoration:underline}
.t-tenant{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
td .sub{margin-top:2px}
.faint-val{font-size:10.5px;color:var(--color-text-faint);letter-spacing:.02em}
.pw{font-family:var(--font-mono);font-size:11.5px;letter-spacing:.04em}
.pw.hide{color:var(--color-text-faint);letter-spacing:.08em}
.cell-flex{display:flex;align-items:center;gap:4px}
.env{display:inline-flex;align-items:center;height:19px;padding:0 6px;border-radius:3px;font:600 10px var(--font-mono);border:1px solid}
.env.test{background:#f5f6f7;border-color:#d8dbe0;color:#656a72}
.env.stg{background:#fff9e7;border-color:#ecd084;color:#805d00}
.env.prod{background:#f2f6ff;border-color:#b9c8e8;color:#1e4fa3}
.sys{font-size:11.5px}
.tags{display:flex;gap:4px;flex-wrap:wrap}
.tag{font:500 10px var(--font-mono);color:var(--color-text-muted);background:var(--color-surface-2);border:1px solid var(--color-border);border-radius:3px;padding:0 5px;line-height:16px}
.link{color:var(--color-strong);cursor:pointer;font-size:11.5px}
.link:hover{text-decoration:underline}
.unreg{display:inline-flex;align-items:center;height:18px;padding:0 5px;border:1px dashed #ecd084;border-radius:3px;background:#fff9e7;color:#8a6a00;font:600 9.5px var(--font-mono);white-space:nowrap}
.dash{color:var(--color-text-faint)}
.row-acts{display:flex;gap:2px;justify-content:flex-end}
tbody tr .icon-btn{opacity:1}
input[type=checkbox]{width:13px;height:13px;accent-color:var(--color-strong);cursor:pointer}
.empty{padding:40px;text-align:center;color:var(--color-text-faint);font-size:12px}
.mono{font-family:var(--font-mono);font-variant-numeric:tabular-nums}

.bulk{position:fixed;left:50%;bottom:26px;transform:translate(-50%,20px);display:flex;align-items:center;gap:10px;padding:8px 12px;background:var(--color-text);color:#fff;border-radius:8px;font-size:12px;opacity:0;pointer-events:none;transition:.16s;z-index:40}
.bulk.show{opacity:1;transform:translate(-50%,0);pointer-events:auto}
.bulk .n{font-family:var(--font-mono);font-size:11px;color:#c9cdd4}
.bulk .b{height:24px;padding:0 9px;border:1px solid rgba(255,255,255,.22);border-radius:5px;background:transparent;color:#fff;font-size:11.5px}
.bulk .b:hover{background:rgba(255,255,255,.1)}
.bulk .b.danger:hover{background:rgba(220,64,51,.35);border-color:rgba(220,64,51,.6)}
.bulk .sep{width:1px;height:16px;background:rgba(255,255,255,.2)}
.bulk-menu{position:relative;flex:0 0 auto}
.menu-panel{position:absolute;bottom:32px;left:50%;transform:translateX(-50%);display:flex;flex-wrap:nowrap;align-items:center;gap:6px;width:max-content;padding:8px;background:var(--color-surface);border:1px solid var(--color-border);border-radius:8px;box-shadow:0 6px 20px rgba(17,25,28,.12);z-index:45}
.menu-panel .btn,.menu-panel input{flex:0 0 auto;white-space:nowrap}
.menu-panel input{height:26px;width:160px;padding:0 8px;border:1px solid var(--color-border);border-radius:5px;font-size:12px}
.menu-panel .btn{background:var(--color-surface);color:var(--color-text)}

.mask{position:fixed;inset:0;background:rgba(17,25,28,.28);opacity:0;pointer-events:none;transition:.16s;z-index:50}
.mask.show{opacity:1;pointer-events:auto}
.drawer{position:fixed;top:0;right:0;bottom:0;width:520px;max-width:92vw;background:var(--color-surface);border-left:1px solid var(--color-border);transform:translateX(100%);transition:transform .18s ease;z-index:60;display:flex;flex-direction:column}
.drawer.show{transform:none}
.dr-head{display:flex;align-items:center;justify-content:space-between;padding:14px 18px;border-bottom:1px solid var(--color-border)}
.dr-head h2{font-size:14px;font-weight:650}
.dr-body{flex:1;overflow:auto;overscroll-behavior:contain;padding:16px 18px}
.dr-foot{display:flex;justify-content:flex-end;gap:8px;padding:12px 18px;border-top:1px solid var(--color-border);background:var(--color-surface-2)}
.fld{margin-bottom:14px}
.fld label{display:block;font:600 9.5px var(--font-mono);letter-spacing:.08em;color:var(--color-text-faint);margin-bottom:5px}
.fld input[type=text],.fld input[type=password],.fld select,.fld textarea{width:100%;height:30px;padding:0 9px;border:1px solid var(--color-border);border-radius:6px;background:var(--color-surface);font-size:12px}
.fld textarea{height:auto;padding:7px 9px;line-height:1.5;resize:vertical}
.fld input:focus,.fld select:focus,.fld textarea:focus{outline:none;border-color:var(--color-strong);box-shadow:0 0 0 3px rgba(59,91,219,.10)}
.fld .hint{font-size:10.5px;color:var(--color-text-faint);margin-top:4px}
.row2{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.picker{border:1px solid var(--color-border);border-radius:6px;height:150px;overflow-y:auto}
.picker .it{display:flex;align-items:center;gap:8px;padding:6px 9px;border-bottom:1px solid var(--color-border);font-size:12px;cursor:pointer}
.picker .it .go{font-size:10.5px;color:var(--color-strong);white-space:nowrap}
.picker .it:last-child{border-bottom:0}
.picker .it:hover{background:var(--color-surface-2)}
.picker .it .id{font-family:var(--font-mono);font-size:10.5px;color:var(--color-text-faint);margin-left:auto}
.picker .it .icon-btn{flex:0 0 auto}
.picker .it.muted{color:var(--color-text-faint);cursor:default}
.picker-search{width:100%;height:28px;margin:8px 0 6px;padding:0 9px;border:1px solid var(--color-border);border-radius:6px;font-size:12px}

/* 查看弹窗 */
.peek-mask{z-index:70}
.peek{position:fixed;left:50%;top:50%;transform:translate(-50%,-46%);width:460px;max-width:92vw;max-height:82vh;display:flex;flex-direction:column;background:var(--color-surface);border:1px solid var(--color-border-strong);border-radius:10px;box-shadow:0 18px 48px rgba(17,25,28,.20);opacity:0;pointer-events:none;transition:.16s;z-index:71}
.peek.show{opacity:1;transform:translate(-50%,-50%);pointer-events:auto}
.pk-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:14px 16px 12px;border-bottom:1px solid var(--color-border)}
.pk-eyebrow{font:600 9px var(--font-mono);letter-spacing:.12em;color:var(--color-text-faint)}
.pk-title{font-size:15px;font-weight:650;letter-spacing:-.01em;margin-top:4px;word-break:break-all}
.pk-badges{display:flex;align-items:center;gap:7px;margin-top:8px;flex-wrap:wrap}
.pk-badges .env{height:20px}
.pk-retired{font:600 10px var(--font-mono);color:#8a6a00;background:#fff9e7;border:1px solid #ecd084;border-radius:3px;padding:0 5px;line-height:18px}
.pk-body{padding:10px 16px 14px;overflow:auto;overscroll-behavior:contain;flex:1}
.kv{display:flex;align-items:flex-start;gap:10px;padding:7px 0;border-bottom:1px dashed var(--color-border)}
.kv:last-child{border-bottom:0}
.kv .k{flex:0 0 78px;font:600 9.5px var(--font-mono);letter-spacing:.06em;color:var(--color-text-faint);padding-top:2px}
.kv .v{flex:1;min-width:0;font-size:12px;line-height:1.5;display:flex;align-items:center;gap:6px;flex-wrap:wrap;word-break:break-all}
.kv .v.note{color:var(--color-text-muted);font-size:11.5px;white-space:pre-wrap}
.kv .ops{flex:0 0 auto;display:flex;gap:2px}
.pk-section{margin:12px 0 6px;font:600 9.5px var(--font-mono);letter-spacing:.08em;color:var(--color-text-faint)}
.pk-list{border:1px solid var(--color-border);border-radius:6px;overflow:hidden}
.pk-row{display:flex;align-items:center;gap:8px;padding:7px 10px;border-bottom:1px solid var(--color-border);font-size:12px;cursor:pointer}
.pk-row:last-child{border-bottom:0}
.pk-row:hover{background:var(--color-surface-2)}
.pk-row .tags{margin-left:auto}
.pk-row .go{font-size:10.5px;color:var(--color-strong);white-space:nowrap}
.pk-row.muted{color:var(--color-text-faint);cursor:default}
.pk-foot{display:flex;align-items:center;gap:8px;padding:11px 16px;border-top:1px solid var(--color-border);background:var(--color-surface-2);border-radius:0 0 10px 10px}
.pk-foot .spacer{flex:1}
</style>
