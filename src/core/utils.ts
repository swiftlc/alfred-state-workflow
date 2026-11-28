import {execFileSync, execSync, spawnSync} from 'child_process';
// @ts-ignore – pinyin-match 暂无官方类型声明
import pinyinMatch from 'pinyin-match';
// @ts-ignore – fuzzysort 暂无 @types 包
import fuzzysort from 'fuzzysort';
import CacheManager from './CacheManager';
import {RERUN_INTERVAL_LOADING} from '../config/constants';
import type {AlfredFilterOutput, AlfredItem, ContextData, DictItem, RequiredInput} from '../types';

/** 历史/工作区里存过的老文案可能带 emoji，展示前统一清掉 */
const EMOJI_RE = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{23E9}-\u{23FA}\uFE0F\u200D]/gu;

export function stripEmoji(text: string): string {
  if (!text) return text;
  return text.replace(EMOJI_RE, '').replace(/\s+/g, ' ').trim();
}

export function encodeContext(obj: object): string {
  return Buffer.from(JSON.stringify(obj)).toString('base64');
}

export function decodeContext(str: string): Record<string, unknown> | null {
  if (!str) return null;
  try {
    return JSON.parse(Buffer.from(str, 'base64').toString('utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export interface MatchQueryOptions {
  /** 是否启用模糊搜索，默认 true */
  fuzzy?: boolean;
}

/**
 * 检查查询字符串是否匹配目标字符串
 * 支持拼音、模糊匹配、空格多条件（AND 逻辑）
 */
export function matchQuery(query: string, ...targets: (string | undefined | null)[]): boolean {
  return matchQueryOpts(query, targets);
}

/**
 * 可配置搜索模式的 matchQuery 变体
 * - fuzzy: false → 仅拼音 + 字符串包含
 * - fuzzy: true（默认）→ 拼音 + 模糊匹配
 */
export function matchQueryOpts(
  query: string,
  targets: (string | undefined | null)[],
  options: MatchQueryOptions = {}
): boolean {
  if (!query) return true;

  const { fuzzy = true } = options;
  const terms = query.split(/\s+/).filter((t) => t.trim() !== '');
  if (terms.length === 0) return true;

  const validTargets = targets.filter((t): t is string => t != null && t !== '');
  if (validTargets.length === 0) return false;

  return terms.every((term) =>
    validTargets.some((target) => {
      if (pinyinMatch.match(target, term)) return true;
      if (!fuzzy) return target.toLowerCase().includes(term.toLowerCase());
      const result = fuzzysort.single(term, target) as { score: number } | null;
      return result !== null && result.score > -10000;
    })
  );
}

/**
 * 复制内容到剪切板
 *
 * 走 pbcopy 的 stdin，不拼 shell 命令：密码、引号、$、反引号都原样进入剪贴板，
 * 也不会出现在 `ps` 能看到命令行里。
 */
export function copyToClipboard(text: string): void {
  if (!text) return;
  spawnSync('pbcopy', { input: text });
}

// ─── 填入前台输入框 ────────────────────────────────────────────────────────────

/** 动作执行瞬间跟在 Alfred 后面的进程名，需要等它退下去 */
function isAlfred(app: string): boolean {
  return /^alfred/i.test(app) || app === '' || app === 'Finder';
}

/**
 * 当前前台 App 的显示名。
 * 先用 lsappinfo（不需要辅助功能/自动化授权），失败再退回 System Events。
 */
export function frontmostApp(): string {
  try {
    const asn = execFileSync('lsappinfo', ['front']).toString().trim();
    if (asn) {
      const info = execFileSync('lsappinfo', ['info', '-only', 'name', asn]).toString();
      const m = info.match(/"LSDisplayName"="([^"]+)"/);
      if (m?.[1]) return m[1];
    }
  } catch {
    // lsappinfo 不可用时走下面的兜底
  }
  try {
    return execFileSync('osascript', [
      '-e',
      'tell application "System Events" to get name of first application process whose frontmost is true',
    ]).toString().trim();
  } catch {
    return '';
  }
}

/**
 * 取「用户本来在用的那个 App」。
 * Alfred 选完条目、窗口收起时焦点会短暂停在 Alfred 上，直接取会误判，
 * 所以这里轮询到焦点落到非 Alfred 进程为止（默认最多等 1.2s）。
 */
export function frontmostFocusedApp(timeoutMs = 1200): string {
  const start = Date.now();
  let app = frontmostApp();
  while (isAlfred(app) && Date.now() - start < timeoutMs) {
    sleep(90);
    app = frontmostApp();
  }
  return app;
}

function sleep(ms: number): void {
  // 用 /bin/sleep 而不是 Atomics.wait：后者在部分运行时的主线程上会直接抛错
  spawnSync('sleep', [(ms / 1000).toFixed(2)]);
}

function keystroke(script: string): boolean {
  try {
    execFileSync('osascript', ['-e', `tell application "System Events" to ${script}`]);
    return true;
  } catch {
    // 未授予辅助功能权限时会失败，由调用方降级处理
    return false;
  }
}

export interface PasteResult {
  /** 所有按键是否都发成功 */
  ok: boolean;
  /** 实际粘贴到的前台 App（用于提示） */
  app: string;
  /** 前台是否有可接收按键的 App（Alfred 一直没退焦时为 false） */
  allowed: boolean;
}

/**
 * 依次把文本粘贴到前台输入框。
 * 步骤里的字符串 = 写剪贴板 + ⌘V，'tab' = Tab，'enter' = 回车。
 * 密码只经过剪贴板，不会出现在 osascript 参数里。
 */
export function pasteSequence(steps: (string | 'tab' | 'enter')[]): PasteResult {
  // 不限制应用：用户选「填入」就是要把内容打到他当前的光标处。
  // 唯一的护栏是「Alfred 还没退焦」——那时按键会打回 Alfred 自己，等于白填。
  const app = frontmostFocusedApp();
  if (isAlfred(app)) return {ok: false, app, allowed: false};

  let ok = true;
  for (const step of steps) {
    if (step === 'tab') {
      ok = keystroke('key code 48') && ok;
    } else if (step === 'enter') {
      ok = keystroke('key code 36') && ok;
    } else {
      copyToClipboard(step);
      ok = keystroke('keystroke "v" using command down') && ok;
    }
    sleep(140);
  }
  return {ok, app, allowed: true};
}

/**
 * 发送系统通知
 */
export function sendNotification(message: string, title = 'Alfred Workflow'): void {
  if (!message) return;
  const safeMessage = message.replace(/(["\\])/g, '\\$1');
  const safeTitle = title.replace(/(["\\])/g, '\\$1');
  execSync(`osascript -e 'display notification "${safeMessage}" with title "${safeTitle}"'`);
}

/**
 * 在默认浏览器中打开 URL
 */
export function openUrl(url: string): void {
  if (!url) return;
  const safeUrl = url.replace(/(["\\])/g, '\\$1');
  execSync(`open "${safeUrl}"`);
}

/**
 * 统一调用 fetchOptions，自动处理 cacheKey + cacheTtl 的缓存逻辑。
 * feature 只需编写纯粹的 fetch 函数，无需在内部手写 CacheManager 代码。
 */
export async function resolveOptions(
  input: RequiredInput,
  query: string,
  contextData: ContextData
): Promise<DictItem[]> {
  if (!input.fetchOptions) return [];

  const cacheKey = input.cacheKey?.(contextData);
  const ttl = input.cacheTtl ?? 0; // 默认永不过期，用户主动刷新

  if (cacheKey) {
    return (await CacheManager.get<DictItem[]>(
      cacheKey,
      () => input.fetchOptions!(query, contextData),
      ttl
    )) ?? [];
  }

  return input.fetchOptions(query, contextData);
}

export const SPINNERS = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'] as const;

/**
 * 构造非阻塞加载状态的 AlfredFilterOutput：spinner + 加载中文字 + rerun
 */
export function makeLoadingOutput(title: string, subtitle: string, iconPath?: string): AlfredFilterOutput {
  const spinner = SPINNERS[Math.floor(Date.now() / 200) % SPINNERS.length]!;
  const item: AlfredItem = { title: `${spinner} ${title}`, subtitle, valid: false };
  if (iconPath) item.icon = { path: iconPath };
  return { rerun: RERUN_INTERVAL_LOADING, items: [item] };
}

/**
 * 防重 spawnWorker 守卫：以 `loading:${cacheKey}` 为标志，
 * 确保同一缓存 key 同时只发起一次后台 worker。
 */
export async function spawnIfNotLoading(cacheKey: string, spawn: () => void): Promise<void> {
  const loadingKey = `loading:${cacheKey}`;
  if (!(await CacheManager.get(loadingKey))) {
    await CacheManager.set(loadingKey, true, 60 * 1000);
    spawn();
  }
}

