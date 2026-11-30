import {iGet} from '../core/internalHttp';
import Icons from '../core/icons';
import type {DictItem, MenuSpec} from '../types';

/**
 * QuickPass（qp）Alfred 数据层
 *
 * 入口 → 四个桶（线上/线下 × 租户/账号）→ 该桶下的记录 → 二级动作菜单。
 * 桶一旦选定，环境就锁死了：列表里不会再混进别的环境。
 * 密码不在列表里传，用到时按 id 单独取。
 */

const ENV_LABEL: Record<string, string> = {
  prod: '线上',
  test: '线下',
  stg: 'ST',
};

const ENV_ORDER = ['prod', 'test', 'stg'];

export function envLabel(env?: string | null): string {
  if (!env) return '未知环境';
  return ENV_LABEL[env] ?? env;
}

export type QpKind = 'account' | 'tenant';

/** 拼接副标题：丢掉空段，统一用「 · 」分隔 */
function joinParts(parts: (string | null | undefined | false)[]): string {
  return parts.filter((p): p is string => !!p).join(' · ');
}

/** 账号 ID 的展示片段（没有就不显示） */
function accountIdText(accountId?: string | null): string | null {
  return accountId ? `ID ${accountId}` : null;
}

/**
 * 租户的展示片段：名称后面跟编号（控制台就是名称 + ID 两行，这里压成一段）
 * 未登记 / 只有编号时退回「租户 <id>」，避免出现「租户 1000108 1000108」这种重复。
 */
function tenantText(name?: string | null, tenantId?: string | null): string | null {
  const id = tenantId ?? '';
  if (name && name !== `租户 ${id}`) return id ? `${name} ${id}` : name;
  if (id) return `租户 ${id}`;
  return name || null;
}

interface ApiAccount {
  id: string;
  label: string;
  username: string;
  password: string;
  env: string;
  system: string;
  tenantId: string | null;
  accountId: string | null;
  tenantName: string | null;
  tags: string[];
  note?: string;
  status: string;
}

interface ApiTenant {
  id: string;
  tenantId: string;
  name: string;
  env: string;
  accountCount: number;
  note?: string;
}

/** 传给 action 的最小行信息（不含密码） */
export interface QpRowRef {
  kind: QpKind;
  id?: string;
  username?: string;
  name: string;
  env: string;
  system?: string;
  tenantId?: string | null;
  tenantName?: string | null;
  /** 业务账号 ID（catx_account_role.account_id），可空 */
  accountId?: string | null;
  note?: string;
  accountCount?: number;
}

function rowIcon(row: {kind: QpKind; env: string}): {path: string} {
  const isTenant = row.kind === 'tenant';
  const isProd = row.env === 'prod';
  if (isTenant) return {path: isProd ? Icons.qpTenantProd : Icons.qpTenantTest};
  return {path: isProd ? Icons.qpAccountProd : Icons.qpAccountTest};
}

/** 拉取账号 + 租户，合并成「租户 → 其账号」的有序行 */
export async function listRows(): Promise<QpRowRef[]> {
  const [accounts, tenants] = await Promise.all([
    iGet<ApiAccount[]>('/api/qp/accounts'),
    iGet<ApiTenant[]>('/api/qp/tenants'),
  ]);

  const active = (accounts ?? []).filter((a) => a.status !== 'retired');
  const groups = new Map<string, {tenant?: ApiTenant; accounts: ApiAccount[]}>();

  for (const t of tenants ?? []) {
    groups.set(`${t.tenantId}|${t.env}`, {tenant: t, accounts: []});
  }
  for (const a of active) {
    const key = `${a.tenantId ?? ''}|${a.env}`;
    if (!groups.has(key)) groups.set(key, {accounts: []});
    groups.get(key)!.accounts.push(a);
  }

  const envOrder = (env: string): number => {
    const i = ENV_ORDER.indexOf(env);
    return i < 0 ? ENV_ORDER.length : i;
  };

  const rows: QpRowRef[] = [];
  const ordered = [...groups.values()]
    .map((g) => {
      const first = g.accounts[0];
      const tenantId = g.tenant?.tenantId ?? first?.tenantId ?? '';
      const name = g.tenant?.name ?? first?.tenantName ?? `租户 ${tenantId}`;
      const env = g.tenant?.env ?? first?.env ?? '';
      return {tenantId, name, env, accounts: g.accounts, note: g.tenant?.note};
    })
    .filter((g) => g.tenantId || g.accounts.length > 0)
    .sort((a, b) => envOrder(a.env) - envOrder(b.env) || a.name.localeCompare(b.name, 'zh'));

  for (const g of ordered) {
    rows.push({
      kind: 'tenant',
      name: g.name,
      env: g.env,
      tenantId: g.tenantId,
      note: g.note,
      accountCount: g.accounts.length,
    });
    for (const a of [...g.accounts].sort((x, y) => x.username.localeCompare(y.username))) {
      rows.push({
        kind: 'account',
        id: a.id,
        username: a.username,
        name: a.username,
        env: a.env,
        system: a.system,
        tenantId: a.tenantId,
        tenantName: a.tenantName ?? g.name,
        accountId: a.accountId,
      });
    }
  }
  return rows;
}

/**
 * 一级菜单：线上租户 / 线下租户 / 线上账号 / 线下账号
 * 只出有数据的桶，数量写在副标题里。
 */
export async function listBuckets(): Promise<DictItem[]> {
  const rows = await listRows();
  const envs = ENV_ORDER.filter((e) => rows.some((r) => r.env === e))
    .concat([...new Set(rows.map((r) => r.env))].filter((e) => !ENV_ORDER.includes(e)));

  const buckets: DictItem[] = [];
  for (const kind of ['tenant', 'account'] as QpKind[]) {
    for (const env of envs) {
      const n = rows.filter((r) => r.kind === kind && r.env === env).length;
      if (n === 0) continue;
      const isTenant = kind === 'tenant';
      buckets.push({
        name: `${envLabel(env)}${isTenant ? '租户' : '账号'}`,
        value: `${env}|${kind}`,
        description: `${envLabel(env)}环境 · ${n} 个${isTenant ? '租户' : '账号'}`,
        icon: rowIcon({kind, env}),
        env,
        kind,
      } as DictItem);
    }
  }
  return buckets;
}

/**
 * 桶里的记录：name = 搜索主键，description 里带租户 / 环境文字 / 系统
 * @param kind 只出账号或只出租户
 * @param env  环境锁死，不传则不过滤
 */
export async function listOptions(kind: QpKind = 'account', env?: string): Promise<DictItem[]> {
  const rows = (await listRows()).filter((r) => r.kind === kind && (!env || r.env === env));

  return rows.map((row) => {
    const icon = rowIcon(row);
    if (row.kind === 'tenant') {
      return {
        name: row.name,
        value: `tenant:${row.tenantId}:${row.env}`,
        description: `租户 · ${envLabel(row.env)} · ${row.accountCount ?? 0} 个账号 · tenant_id ${row.tenantId}`,
        icon,
        kind: row.kind,
        env: row.env,
        tenantId: row.tenantId,
        accountCount: row.accountCount,
        note: row.note,
      } as DictItem;
    }
    return {
      name: row.username!,
      value: row.id!,
      // description 同时是搜索目标：账号 ID 放这里，直接输 ID 就能搜到
      description: joinParts([
        tenantText(row.tenantName, row.tenantId),
        envLabel(row.env),
        accountIdText(row.accountId),
        row.system,
      ]),
      icon,
      kind: row.kind,
      id: row.id,
      username: row.username,
      env: row.env,
      system: row.system,
      tenantId: row.tenantId,
      tenantName: row.tenantName,
      accountId: row.accountId ?? null,
    } as DictItem;
  });
}

function rowRefOf(pick: DictItem | undefined): QpRowRef {
  return {
    kind: (pick?.kind as QpKind) ?? 'account',
    id: pick?.id as string | undefined,
    username: pick?.username as string | undefined,
    name: String(pick?.name ?? ''),
    env: String(pick?.env ?? ''),
    system: pick?.system as string | undefined,
    tenantId: pick?.tenantId as string | null | undefined,
    tenantName: pick?.tenantName as string | null | undefined,
    accountId: pick?.accountId as string | null | undefined,
    accountCount: pick?.accountCount as number | undefined,
    note: pick?.note as string | undefined,
  };
}

/** 选中一条记录后的二级菜单 */
export function buildMenu(pick: DictItem | undefined): MenuSpec {
  const row = rowRefOf(pick);
  const icon = rowIcon(row);

  if (row.kind === 'tenant') {
    const subject = `${row.name} · ${envLabel(row.env)} · tenant_id ${row.tenantId ?? ''}`;
    return {
      title: row.name,
      subtitle: subject,
      icon,
      items: [
        {title: '复制租户名', subtitle: subject, action: 'qp_run', payload: {op: 'copy_tenant_name', row}},
        {title: '复制 tenant_id', subtitle: subject, action: 'qp_run', payload: {op: 'copy_tenant_id', row}},
        {title: '复制完整信息（JSON）', subtitle: `${subject} · 不含账号列表`, action: 'qp_run', payload: {op: 'copy_tenant_json', row}},
        {title: '填入 tenant_id', subtitle: `${subject} · 填到当前光标`, action: 'qp_run', payload: {op: 'fill_tenant_id', row}},
      ],
    };
  }

  const subject = joinParts([
    row.username,
    tenantText(row.tenantName, row.tenantId),
    envLabel(row.env),
    accountIdText(row.accountId),
    row.system,
  ]);
  return {
    title: row.username ?? '',
    subtitle: subject,
    icon,
    items: [
      {title: '复制密码', subtitle: subject, action: 'qp_run', payload: {op: 'copy_password', row}},
      {title: '复制账号', subtitle: subject, action: 'qp_run', payload: {op: 'copy_username', row}},
      {title: '复制账号 ID', subtitle: `${subject} · 只复制 ID 数字`, action: 'qp_run', payload: {op: 'copy_account_id', row}},
      {title: '复制账号/密码', subtitle: `${subject} · 斜杠分隔`, action: 'qp_run', payload: {op: 'copy_both', row}},
      {title: '复制完整信息（JSON）', subtitle: `${subject} · 含租户字段`, action: 'qp_run', payload: {op: 'copy_json', row}},
      {title: '连填账号+密码', subtitle: `${subject} · 账号 → Tab → 密码`, action: 'qp_run', payload: {op: 'fill_both', row}},
      {title: '只填账号', subtitle: `${subject} · 分步登录第一页`, action: 'qp_run', payload: {op: 'fill_user', row}},
      {title: '只填密码', subtitle: `${subject} · 焦点已在密码框`, action: 'qp_run', payload: {op: 'fill_pass', row}},
    ],
  };
}

/** 单条完整记录（复制 JSON 用） */
export async function getAccount(id: string): Promise<ApiAccount | null> {
  const res = await iGet<ApiAccount>(`/api/qp/accounts/${id}`);
  return res ?? null;
}

/** 单独取密码（列表接口不返回密码） */
export async function getPassword(id: string): Promise<string> {
  const res = await iGet<{id: string; password: string}>(`/api/qp/accounts/${id}/secret`);
  return res?.password ?? '';
}
