import fs from 'fs';
import path from 'path';
import {createHash} from 'crypto';
import {execFileSync} from 'child_process';
import {http} from '../core/HttpClient';
import Logger from '../core/Logger';
import type {DictItem} from '../types';

/**
 * Multica 接入层（Alfred 侧）
 *
 * 只依赖一个个人访问令牌（PAT，`mul_` 前缀）——公司实例开了 SSO，
 * Cookie 方式还要带 CSRF token，Bearer 一把梭。配置来源优先级：
 *   1. 环境变量 MULTICA_TOKEN / MULTICA_BASE_URL / MULTICA_WORKSPACE
 *   2. data/multica.json（gitignored）：{"token": "...", "baseUrl": "...", "workspace": "..."}
 *   3. macOS Keychain：security find-generic-password -s multica-token -w
 */

export interface MulticaConfig {
  baseUrl: string;
  token: string;
  /** 工作区 slug；为空时取账号下第一个工作区 */
  workspace: string | null;
}

const CONFIG_PATH = path.join(__dirname, '../../data/multica.json');
const KEYCHAIN_SERVICE = 'multica-token';
const DEFAULT_BASE_URL = 'https://multica.sankuai.com';

interface AgentLike {
  id: string;
  name: string;
  description?: string | null;
  avatar_url?: string | null;
  archived_at?: string | null;
}

interface SquadLike {
  id: string;
  name: string;
  leader_id?: string;
  member_count?: number;
  avatar_url?: string | null;
  archived_at?: string | null;
}

interface WorkspaceLike {
  id: string;
  name: string;
  slug: string;
}

interface SquadMemberLike {
  member_type: 'agent' | 'member';
  member_id: string;
}

function readConfigFile(): Partial<MulticaConfig> {
  try {
    if (!fs.existsSync(CONFIG_PATH)) return {};
    return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) as Partial<MulticaConfig>;
  } catch (err) {
    Logger.error(`[multica] 读取 ${CONFIG_PATH} 失败`, err as Error);
    return {};
  }
}

function readKeychainToken(): string | null {
  try {
    const out = execFileSync('/usr/bin/security', ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-w'], {
      encoding: 'utf8',
      timeout: 3000,
    }).trim();
    return out || null;
  } catch {
    return null;
  }
}

export function resolveConfig(): MulticaConfig {
  const file = readConfigFile();
  const token = process.env.MULTICA_TOKEN?.trim() || file.token?.trim() || readKeychainToken();
  if (!token) {
    throw new Error(
      '缺少 Multica token：把 PAT 写进 data/multica.json 的 {"token": "mul_..."}，或存 Keychain：security add-generic-password -s multica-token -a you -w <token>'
    );
  }
  return {
    baseUrl: (process.env.MULTICA_BASE_URL || file.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, ''),
    token,
    workspace: process.env.MULTICA_WORKSPACE || file.workspace || null,
  };
}

function headers(config: MulticaConfig, slug?: string): Record<string, string> {
  return {
    Authorization: `Bearer ${config.token}`,
    'Content-Type': 'application/json',
    ...(slug ? {'X-Workspace-Slug': slug} : {}),
  };
}

async function get<T>(config: MulticaConfig, urlPath: string, slug?: string): Promise<T> {
  return http.get<T>(`${config.baseUrl}${urlPath}`, {headers: headers(config, slug), timeout: 15_000});
}

async function post<T>(config: MulticaConfig, urlPath: string, body: unknown, slug: string): Promise<T> {
  return http.post<T>(`${config.baseUrl}${urlPath}`, body, {headers: headers(config, slug), timeout: 20_000});
}

/** 当前账号要操作的工作区（配置优先，否则取第一个）。 */
export async function resolveWorkspace(config: MulticaConfig): Promise<WorkspaceLike> {
  const workspaces = await get<WorkspaceLike[]>(config, '/api/workspaces');
  if (config.workspace) {
    const match = workspaces.find((w) => w.slug === config.workspace);
    if (match) return match;
    throw new Error(`工作区 ${config.workspace} 不存在（有：${workspaces.map((w) => w.slug).join(', ')}）`);
  }
  const first = workspaces[0];
  if (!first) throw new Error('该账号下没有工作区');
  return first;
}

const AVATAR_DIR = path.join(__dirname, '../../data/avatars');
const AVATAR_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const AVATAR_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
};

/**
 * 头像缓存：Alfred 的 item 图标只认本地文件，所以头像要落到 data/avatars/。
 * 失败或遇到 Alfred 不认的格式（webp 等）返回 null，调用方回落到 Multica 图标。
 */
async function avatarIcon(url: string | null | undefined): Promise<{path: string} | null> {
  if (!url) return null;
  try {
    const hash = createHash('sha1').update(url).digest('hex').slice(0, 16);
    fs.mkdirSync(AVATAR_DIR, {recursive: true});
    for (const ext of new Set(Object.values(AVATAR_EXT))) {
      const file = path.join(AVATAR_DIR, `${hash}.${ext}`);
      if (!fs.existsSync(file)) continue;
      if (Date.now() - fs.statSync(file).mtimeMs < AVATAR_MAX_AGE_MS) return {path: file};
      fs.rmSync(file, {force: true});
    }
    const res = await fetch(url, {signal: AbortSignal.timeout(8000)});
    if (!res.ok) return null;
    const contentType = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    const ext = AVATAR_EXT[contentType];
    if (!ext) return null;
    const file = path.join(AVATAR_DIR, `${hash}.${ext}`);
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    return {path: file};
  } catch (err) {
    Logger.error('[multica] 头像缓存失败', err as Error);
    return null;
  }
}

/**
 * 可选指派人：小队在前，独立智能体在后。
 *
 * 小队成员不再单列——和移动端一致，小队才是被指派/唤醒的单位，
 * 队内 agent 很少被单独点名。value 用 `squad:<id>` / `agent:<id>` 编码。
 */
export async function listAssignees(config: MulticaConfig): Promise<DictItem[]> {
  const workspace = await resolveWorkspace(config);
  const slug = workspace.slug;

  const [agents, squads] = await Promise.all([
    get<AgentLike[]>(config, '/api/agents', slug),
    get<SquadLike[]>(config, '/api/squads', slug),
  ]);

  const activeSquads = squads.filter((s) => !s.archived_at);
  const memberships = await Promise.all(
    activeSquads.map(async (squad) => {
      const members = await get<SquadMemberLike[]>(config, `/api/squads/${squad.id}/members`, slug).catch(
        () => [] as SquadMemberLike[]
      );
      return members.filter((m) => m.member_type === 'agent').map((m) => m.member_id);
    })
  );
  const inSquad = new Set(memberships.flat());
  const memberCount = new Map(activeSquads.map((squad, i) => [squad.id, memberships[i]?.length ?? 0]));

  const sortedSquads = [...activeSquads].sort((a, b) => a.name.localeCompare(b.name));
  const standalone = agents
    .filter((agent) => !agent.archived_at && !inSquad.has(agent.id))
    .sort((a, b) => a.name.localeCompare(b.name));

  // 头像要落成本地文件 Alfred 才认；拿不到就回落到功能图标（Multica 图标）
  const [squadAvatars, agentAvatars] = await Promise.all([
    Promise.all(sortedSquads.map((squad) => avatarIcon(squad.avatar_url))),
    Promise.all(standalone.map((agent) => avatarIcon(agent.avatar_url))),
  ]);

  const items: DictItem[] = [
    {name: '不分配', value: '', description: '只建任务，不指派'},
    ...sortedSquads.map((squad, i) => ({
      name: squad.name,
      value: `squad:${squad.id}`,
      description: `小队 · ${memberCount.get(squad.id) ?? squad.member_count ?? 0} 名成员`,
      ...(squadAvatars[i] ? {icon: squadAvatars[i]!} : {}),
    })),
    ...standalone.map((agent, i) => ({
      name: agent.name,
      value: `agent:${agent.id}`,
      description: agent.description || '独立智能体',
      ...(agentAvatars[i] ? {icon: agentAvatars[i]!} : {}),
    })),
  ];
  return items;
}

export interface CreatedIssue {
  id: string;
  identifier: string;
  /** 在 Multica Web 打开该任务的链接 */
  url: string;
}

/** 创建任务并按 value 编码指派（空 value = 不分配）。 */
export async function createIssue(config: MulticaConfig, title: string, assigneeValue: string): Promise<CreatedIssue> {
  const workspace = await resolveWorkspace(config);
  const body: Record<string, unknown> = {title, description: ''};
  if (assigneeValue.startsWith('squad:')) {
    body.assignee_type = 'squad';
    body.assignee_id = assigneeValue.slice('squad:'.length);
  } else if (assigneeValue.startsWith('agent:')) {
    body.assignee_type = 'agent';
    body.assignee_id = assigneeValue.slice('agent:'.length);
  }

  const issue = await post<{id: string; identifier: string}>(config, '/api/issues', body, workspace.slug);
  return {
    id: issue.id,
    identifier: issue.identifier,
    url: `${config.baseUrl}/${workspace.slug}/issue/${issue.id}`,
  };
}
