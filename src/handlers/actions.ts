import {execSync} from 'child_process';
import {copyToClipboard, encodeContext, openUrl, resolveOptions, sendNotification} from '../core/utils';
import SonicConfigManager from '../core/SonicConfigManager';
import CacheManager from '../core/CacheManager';
import DictPinManager from '../core/DictPinManager';
import DictRecentManager from '../core/DictRecentManager';
import {http} from '../core/HttpClient';
import HistoryManager from '../core/HistoryManager';
import TaskManager from '../core/TaskManager';
import WorkspaceManager from '../core/WorkspaceManager';
import AliasManager from '../core/AliasManager';
import Logger from '../core/Logger';
import dictService, {DictService} from '../services/dictService';
import {dismissSnapshot} from '../services/sensingService';
import {
  PROXY_BASE_URL,
  DEFAULT_STATE,
  STATE_SENSING_PROGRESS,
  STATE_SELECT_DICT,
  STATE_TASK_MANAGE,
  STATE_WORKSPACE_MANAGE,
  FIELD_CURRENT_SELECTED,
  FIELD_CURRENT_DICT,
  FIELD_PREFETCH_DICT_KEY,
  FIELD_PREFETCH_FEATURE_ID,
  FIELD_PREFETCH_INPUT_INDEX,
  FIELD_LOGIN_ENV_KEY,
  LOGIN_ENV_CONFIGS,
  LOGIN_TASK_API_URL,
  TASK_PREFETCH_DICT,
  TASK_PREFETCH_OPTIONS,
  TASK_LOGIN,
  TASK_LOGIN_ENV,
  FIELD_QUERY_CACHE_KEY,
  FIELD_RELOAD_CACHE_KEY,
  FIELD_RELOAD_LOADING_KEY,
  TASK_SONIC_DEPLOY,
  TASK_SAPP_LOGIN,
  FIELD_SONIC_MACHINE,
  FIELD_SONIC_PROJECT_ROOT,
  FIELD_SONIC_MODULE,
} from '../config/constants';
import type Workflow from '../core/Workflow';
import type {DictItem} from '../types';


/**
 * 注册所有执行动作
 * 对应 src/config/features.ts 中的 action 字段
 */
export default function registerActions(app: Workflow): void {
  // 后台任务：预加载字典列表数据并写入缓存
  app.onTask(TASK_PREFETCH_DICT, async (task, context) => {
    const dictKey = context[FIELD_PREFETCH_DICT_KEY] as string | undefined;
    if (!dictKey) {
      await task.update(100, '参数缺失');
      return;
    }
    await task.update(10, '正在加载字典数据...');
    const loadingKey = `loading:dict_items_${dictKey}`;
    const errorKey = `error:dict_items_${dictKey}`;
    try {
      const items = await dictService.getDictionaryItems(dictKey, context.data as import('../types').ContextData);
      await CacheManager.clear(errorKey);
      await task.update(100, `已加载 ${items.length} 条数据`);
    } catch (err) {
      // 写入错误信息，不缓存数据，下次进来继续重试
      await CacheManager.set(errorKey, (err as Error).message, 30 * 1000);
    } finally {
      await CacheManager.clear(loadingKey);
    }
  });

  // 后台任务：预加载 fetchOptions 数据并写入缓存
  app.onTask(TASK_PREFETCH_OPTIONS, async (task, context) => {
    const featureId = context[FIELD_PREFETCH_FEATURE_ID] as string | undefined;
    const inputIndex = (context[FIELD_PREFETCH_INPUT_INDEX] as number | undefined) ?? 0;

    const featuresModule = require('../config/features');
    const features = (featuresModule?.default ?? featuresModule) as import('../types').Feature[];
    const feature = features.find((f) => f.id === featureId);
    const currentInput = feature?.requiredInputs?.[inputIndex];

    if (!currentInput?.fetchOptions || !currentInput.cacheKey) {
      await task.update(100, '无需预加载');
      return;
    }

    await task.update(10, '正在加载数据...');
    const result = await resolveOptions(currentInput, '', context.data);
    await task.update(100, `已加载 ${result.length} 条数据`);
  });

  // 动作：清除指定缓存并触发 Alfred 跳回原状态（「重新加载」item 专用）
  app.onAction('reload_cache', async (context, wf) => {
    const cacheKey = context[FIELD_RELOAD_CACHE_KEY] as string | undefined;
    const loadingKey = context[FIELD_RELOAD_LOADING_KEY] as string | undefined;
    if (cacheKey) await CacheManager.clear(cacheKey);
    if (loadingKey) await CacheManager.clear(loadingKey);

    const cleanContext = { ...context };
    delete cleanContext[FIELD_RELOAD_CACHE_KEY];
    delete cleanContext[FIELD_RELOAD_LOADING_KEY];
    delete cleanContext.action;
    wf.triggerAlfred(encodeContext(cleanContext));
  });

  app.onTask(TASK_LOGIN, async (task, context) => {
    const tenant = context.data['tenant'] as DictItem;
    const swimlane = context.data['swimlane'] as DictItem;
    Logger.info('执行后台任务: login_task', context);

    await task.update(10, '登录中...');

    const resp = await http.post<{ success: boolean; data: { code: number; message?: string } }>(
      LOGIN_TASK_API_URL,
      { swimlane: swimlane.value, tenantId: Number(tenant.value) },
      { timeout: 60000 }
    );
    const data = resp.data;

    if (data.code === 0) {
      const targetUrl = `https://${swimlane.value}-sl-qnh.shangou.test.meituan.com/api/v1/sso/loginRedirect`;
      await task.update(100, `登录成功 ${tenant.value} - ${swimlane.value}`);
      await openUrl(targetUrl);
    } else {
      throw new Error(data.message ?? '未知错误');
    }
  });

  app.onTask(TASK_LOGIN_ENV, async (task, context) => {
    const tenant = context.data['tenant'] as DictItem;
    const envKey = (context.data[FIELD_LOGIN_ENV_KEY] as import('../types').DictItem | undefined)?.value;
    const envConfig = envKey ? LOGIN_ENV_CONFIGS[envKey] : undefined;

    if (!envConfig) {
      throw new Error(`未知登录环境: ${envKey ?? '空'}`);
    }

    Logger.info('执行后台任务: login_env_task', { envKey, tenantId: tenant?.value });
    await task.update(10, `登录中（${envConfig.label}）...`);

    const resp = await http.post<{ code: number; message?: string }>(
      PROXY_BASE_URL,
      { tenantId: Number(tenant.value) },
      { headers: { 'x-proxy-dest': envConfig.managementUrl }, timeout: 60000 }
    );

    if (resp.code === 0) {
      await task.update(100, `登录成功（${envConfig.label}）- 租户 ${tenant.value}`);
      await openUrl(envConfig.redirectUrl);
    } else {
      throw new Error(resp.message ?? '未知错误');
    }
  });

  // 后台任务：S App 免密登录全链（pcli qnh tenant switch）
  // spawn 流式读 stdout：CLI 自带 [qnh switch] N/6 阶段行，按阶段推进进度
  app.onTask(TASK_SAPP_LOGIN, async (task, context) => {
    const tenant = context.data['tenant'] as DictItem;
    const tenantId = tenant?.value;
    const tenantName = tenant?.name ?? tenantId;
    if (!tenantId) throw new Error('缺少租户 ID');

    Logger.info('执行后台任务: sapp_login_task', { tenantId });
    await task.update(5, '启动免密登录链路...');

    const { spawn } = await import('child_process');
    const child = spawn('/Users/liucheng/Library/pnpm/bin/pcli', [
      'qnh', 'tenant', 'switch', '--id', String(tenantId), '--app', 'qnhclaw',
    ], {
      // Alfred/worker 的 PATH 不含 sso-auth-cli 等依赖，显式补齐
      env: { ...process.env, PATH: `${process.env.HOME}/.local/bin:/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? ''}` },
    });

    let stdout = '';
    let stderr = '';
    // CLI 阶段行如 "[qnh switch] 2/6 EPassport 签发 etoken" → 阶段 2/6 ≈ 30%
    // pcli 的阶段行 "[qnh switch] N/6 ..." 走 stderr，结果 JSON 走 stdout
    let stageText = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
      stageText += chunk.toString();
      const stageLine = stageText.split('\n').filter((l) => /\[qnh switch\] (\d)\/6/.test(l)).pop();
      if (stageLine) {
        const stage = Number(stageLine.match(/\[qnh switch\] (\d)\/6/)![1]);
        const desc = stageLine.replace(/^\[qnh switch\] \d\/6\s*/, '').slice(0, 40);
        // 阶段 6 是推送，完结统一置 100；这里最多推到 90
        const pct = Math.min(5 + Math.round((stage / 6) * 85), 90);
        task.update(pct, `${desc}（${stage}/6）`);
      }
    });
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString(); });

    const exitCode = await new Promise<number>((resolve) => {
      child.on('close', (code: number | null) => resolve(code ?? -1));
    });

    if (exitCode !== 0) {
      const detail = (stderr || stdout).split('\n').filter(Boolean).pop() ?? `exit ${exitCode}`;
      Logger.error('S App 免密登录失败', null, { tenantId, exitCode, detail: detail.slice(0, 300) });
      throw new Error(detail.slice(0, 150));
    }

    // 末尾 JSON 段解析推送结果
    const jsonStart = stdout.lastIndexOf('{');
    let pushed = false;
    let loginEcho = '';
    if (jsonStart >= 0) {
      try {
        const payload = JSON.parse(stdout.slice(jsonStart)) as {
          push?: { code?: number };
          bizAcct?: { login?: string };
        };
        pushed = payload.push?.code === 200;
        loginEcho = payload.bizAcct?.login ?? '';
      } catch { /* JSON 解析失败不影响成功判定（exitCode 已为 0） */ }
    }
    Logger.info('S App 免密登录成功', { tenantId, pushed, loginEcho });
    await task.update(100, `已推送 iPhone，点通知跳转牵牛花 Claw（租户 ${tenantName}${loginEcho ? ` / ${loginEcho}` : ''}）`);
  });

  // 动作：复制字典值到剪切板
  app.onAction('copy_to_clipboard', async (context) => {
    const currentSelected = context.data[FIELD_CURRENT_SELECTED] as DictItem;
    const currentDict = context.data[FIELD_CURRENT_DICT] as DictItem;

    // 读取字典配置的 copyValue，决定复制内容
    const dicts = await dictService.getDictionaries();
    const dictConfig = dicts.find((d) => d.key === String(currentDict.key ?? currentDict.name));
    const copyMode = dictConfig?.copyValue ?? 'json';

    let textToCopy: string;
    if (typeof copyMode === 'function') {
      textToCopy = copyMode(currentSelected);
    } else if (copyMode === 'value') {
      textToCopy = currentSelected.value ?? '';
    } else {
      textToCopy = JSON.stringify(currentSelected, null, 2);
    }

    copyToClipboard(textToCopy);
    sendNotification(
      `已复制 ${currentDict.name}:${currentSelected.name} 的完整数据`,
      '复制成功'
    );
  });

  // 动作：直接复制 context.copyValue 到剪贴板（通用）
  app.onAction('copy_value', async (context) => {
    const value = context.copyValue ?? '';
    const name = context.copyName ?? '内容';
    copyToClipboard(String(value));
    sendNotification(`已复制: ${name}`, '复制成功');
  });

  // 动作：强制刷新缓存
  app.onAction('refresh_cache', async (context, wf) => {
    await CacheManager.clearAll();
    sendNotification('缓存已清空，下次查询将重新获取数据', '刷新成功');
    wf.triggerAlfred(encodeContext({ state: DEFAULT_STATE, data: context.data }));
  }, { skipContextSave: true });

  // 动作：选择字典条目（记录最近使用，跳转 home）
  app.onAction('select_dict_item', async (context, wf) => {
    const dictKey = context['dictKey'] as string | undefined;
    const dictItemKey = context['dictItemKey'] as string | undefined;
    if (dictKey && dictItemKey) {
      await DictRecentManager.markUsed(dictKey, dictItemKey);
    }
    wf.triggerAlfred(encodeContext({ state: DEFAULT_STATE, data: context.data }));
  });

  // 动作：切换字典条目置顶状态（Cmd+Enter 触发）
  app.onAction('toggle_pin_dict_item', async (context, wf) => {
    const dictPinKey = context['dictPinKey'] as string | undefined;
    const dictKey = context['dictKey'] as string | undefined;

    if (!dictPinKey || !dictKey) return;

    await DictPinManager.toggle(dictPinKey);
    wf.triggerAlfred(encodeContext({ state: STATE_SELECT_DICT, dictKey, data: context.data }));
  });

  // 动作：删除字典条目（Alt+Enter 触发）
  app.onAction('delete_dict_item', async (context, wf) => {
    const dictItemId = context['dictItemId'] as string | undefined;
    const dictKey = context['dictKey'] as string | undefined;
    const dictItemName = context['dictItemName'] as string | undefined;

    if (!dictItemId || !dictKey) {
      sendNotification('缺少必要参数，无法删除', '删除失败');
      return;
    }

    await http.delete(`${PROXY_BASE_URL}/dictionaries/${dictItemId}`);
    await CacheManager.clear(DictService.getCacheKey(dictKey));
    sendNotification(`已删除: ${dictItemName ?? dictItemId}`, '删除成功');
    wf.triggerAlfred(encodeContext({ state: STATE_SELECT_DICT, dictKey, data: context.data }));
  });

  // 动作：固定/取消固定历史记录
  app.onAction('toggle_pin', async (context, wf) => {
    if (context.id) await HistoryManager.togglePin(context.id);
    const nextState = context.returnState ?? DEFAULT_STATE;
    wf.triggerAlfred(encodeContext({ state: nextState, data: context.data }));
  }, { skipContextSave: true });

  // 动作：删除单条历史记录
  app.onAction('delete_history', async (context, wf) => {
    if (context.id) await HistoryManager.deleteHistory(context.id);
    const nextState = context.returnState ?? DEFAULT_STATE;
    wf.triggerAlfred(encodeContext({ state: nextState, data: context.data }));
  }, { skipContextSave: true });

  // 动作：清空所有未固定的历史记录
  app.onAction('clear_history', async (context, wf) => {
    await HistoryManager.clearAll();
    sendNotification('未固定的历史记录已清空');
    wf.triggerAlfred(encodeContext({ state: DEFAULT_STATE, data: context.data }));
  });

  // 动作：打开日志文件
  app.onAction('open_log', async () => {
    const logFile = Logger.getLogFilePath();
    execSync(`open "${logFile}"`);
  });

  // 动作：打开指定 URL
  app.onAction('open_url', async (context) => {
    const url = context.url as string | undefined;
    if (url) openUrl(url);
  });

  // 动作：Shepherd 懒加载接口引用（serviceName#methodName）并复制到剪贴板
  const SHEPHERD_API_DETAIL_TTL = 7 * 24 * 60 * 60 * 1000; // 7 天

  app.onAction('shepherd_copy_ref_action', async (context) => {
    const apiGroupName = context['apiGroupName'] as string | undefined;
    const apiName = context['apiName'] as string | undefined;
    if (!apiGroupName || !apiName) return;

    const cacheKey = `shepherd:api:${apiGroupName}:${apiName}`;
    let interfaceRef = await CacheManager.get<string>(cacheKey);

    if (interfaceRef === null) {
      try {
        const res = await http.proxy<{ code: number; data: { invokerViews?: Array<{ serviceName?: string; methodName?: string }> } }>(
          'GET',
          `https://shepherd.mws-test.sankuai.com/spapi/v1/apis/getApi?group=${encodeURIComponent(apiGroupName)}&api=${encodeURIComponent(apiName)}`,
          { headers: { 'm-appkey': 'fe_mws-shepherd-fe' } }
        );
        const invoker = res?.data?.invokerViews?.[0];
        interfaceRef = (invoker?.serviceName && invoker?.methodName)
          ? `${invoker.serviceName}#${invoker.methodName}`
          : null;
        if (interfaceRef) {
          await CacheManager.set(cacheKey, interfaceRef, SHEPHERD_API_DETAIL_TTL);
        }
      } catch (err) {
        Logger.info(`shepherd_copy_ref_action 失败: ${(err as Error).message}`);
        sendNotification('获取接口详情失败', 'Shepherd');
        return;
      }
    }

    if (interfaceRef) {
      copyToClipboard(interfaceRef);
      sendNotification(`已复制: ${interfaceRef}`, 'Shepherd');
    } else {
      sendNotification(`${apiName} 暂无接口引用信息`, 'Shepherd');
    }
  });

  // 动作：取消后台任务
  app.onAction('cancel_task', async (context, wf) => {
    const jobId = context.jobId;
    if (jobId) {
      await TaskManager.updateTask(jobId, { status: 'cancelled', message: '任务已取消' });
      sendNotification('后台任务已取消');
    }
    const nextState = context.returnState ?? DEFAULT_STATE;
    wf.triggerAlfred(encodeContext({ state: nextState, data: context.data }));
  });

  // 动作：清除单条任务记录
  app.onAction('clear_task', async (context, wf) => {
    const jobId = context.jobId;
    if (jobId) {
      await TaskManager.deleteTask(jobId);
    }
    const nextState = context.returnState ?? STATE_TASK_MANAGE;
    wf.triggerAlfred(encodeContext({ state: nextState, data: context.data }));
  });

  // 动作：清除所有已结束的任务记录
  app.onAction('clear_all_tasks', async (context, wf) => {
    await TaskManager.clearTasks(['done', 'error', 'cancelled']);
    sendNotification('已清除所有结束的任务记录');
    const nextState = context.returnState ?? STATE_TASK_MANAGE;
    wf.triggerAlfred(encodeContext({ state: nextState, data: context.data }));
  });

  // ─── 工作区相关动作 ──────────────────────────────────────────────────────────

  // 动作：加载工作区（恢复上下文快照并回到主页）
  app.onAction('load_workspace', async (context, wf) => {
    const workspaceId = context['workspaceId'] as string | undefined;
    if (!workspaceId) return;

    const workspace = await WorkspaceManager.markUsed(workspaceId);
    if (!workspace) {
      sendNotification('工作区不存在或已被删除', 'Workflow');
      return;
    }

    sendNotification(`已切换到工作区: ${workspace.name}`, 'Workflow');
    wf.triggerAlfred(encodeContext({ state: DEFAULT_STATE, data: workspace.data }));
  });

  // 动作：保存工作区快照
  app.onAction('save_workspace', async (context, wf) => {
    const workspaceName = context['workspaceName'] as string | undefined;
    const data = context.data ?? {};

    if (!workspaceName?.trim()) {
      sendNotification('工作区名称不能为空', 'Workflow');
      return;
    }

    const workspace = await WorkspaceManager.add(workspaceName.trim(), data);
    Logger.info(`保存工作区: ${workspace.name}`, workspace as unknown as object);
    sendNotification(`工作区「${workspace.name}」已保存`, 'Workflow');
    wf.triggerAlfred(encodeContext({ state: STATE_WORKSPACE_MANAGE, data }));
  });

  // 动作：删除工作区
  app.onAction('delete_workspace', async (context, wf) => {
    const workspaceId = context['workspaceId'] as string | undefined;
    if (!workspaceId) return;

    await WorkspaceManager.delete(workspaceId);
    sendNotification('工作区已删除', 'Workflow');
    const nextState = (context.returnState as string | undefined) ?? STATE_WORKSPACE_MANAGE;
    wf.triggerAlfred(encodeContext({ state: nextState, data: context.data }));
  });

  // ─── 快捷指令相关动作 ─────────────────────────────────────────────────────────

  // 动作：执行快捷指令（恢复上下文快照，在当前进程内直接调用绑定的 action handler）
  app.onAction('execute_alias', async (context, wf) => {
    const aliasId = context['aliasId'] as string | undefined;
    const aliasAction = context['aliasAction'] as string | undefined;
    const aliasData = context['aliasData'] as Record<string, unknown> | undefined;

    if (!aliasId || !aliasAction || !aliasData) {
      sendNotification('快捷指令信息不完整', 'Workflow');
      return;
    }

    // 标记别名使用（更新统计）
    const alias = await AliasManager.markUsed(aliasId);

    Logger.info(`执行别名: ${alias?.alias} → ${aliasAction}`, { data: aliasData });

    // 构造还原的上下文，直接调用 runAction 执行目标动作
    // triggerAlfred 走的是 filter 路径，无法触发 action；必须在当前进程内调用
    const aliasContext = encodeContext({
      action: aliasAction,
      data: aliasData,
    });
    await wf.runAction(aliasContext);
  });

  // 动作：进入环境嗅探进度页
  app.onAction('go_sensing_progress', async (context, wf) => {
    wf.triggerAlfred(encodeContext({ state: STATE_SENSING_PROGRESS, data: context.data }));
  });

  // 动作：⌘ 切换 sensing 单项选中状态（context.data 已含更新后的 _sensingSelected）
  app.onAction('toggle_sensing_item', async (context, wf) => {
    wf.triggerAlfred(encodeContext({ state: STATE_SENSING_PROGRESS, data: context.data }));
  }, { skipContextSave: true });

  // 动作：将单个 sensing 检测结果注入上下文并留在当前页
  app.onAction('inject_sensing_item', async (context, wf) => {
    wf.triggerAlfred(encodeContext({ state: STATE_SENSING_PROGRESS, data: context.data }));
  }, { skipContextSave: true });

  // 动作：应用环境嗅探检测到的上下文
  app.onAction('apply_sensing', async (context, wf) => {
    await dismissSnapshot('clipboard');
    wf.triggerAlfred(encodeContext({ state: DEFAULT_STATE, data: context.data }));
  });

  // 任务：Shepherd 全量接口搜索（拉取所有分组 → 并发批量拉取各分组接口）
  const SHEPHERD_CONCURRENCY = 5;

  interface ShepherdGroup {
    id: number;
    name: string;
    description: string;
  }

  interface ShepherdApiItem {
    id: number;
    name: string;
    path: string;
    description: string;
    apiGroupId: number;
    apiGroupName: string;
  }

  app.onTask('shepherd_search_task', async (task, context) => {
    const cacheKey = (context[FIELD_QUERY_CACHE_KEY] as string | undefined) ?? 'shepherd:all_apis';
    Logger.info('shepherd_search_task 开始');

    await task.update(10, '获取所有分组...');

    let groups: ShepherdGroup[] = [];
    try {
      const groupRes = await http.proxy<{ code: number; data: unknown }>(
        'GET',
        'https://shepherd.mws-test.sankuai.com/spapi/v1/groups/list',
        { headers: { 'm-appkey': 'fe_mws-shepherd-fe' } }
      );
      Logger.info('shepherd groups/list raw', groupRes as unknown as object);
      if (groupRes?.code === 0) {
        const d = groupRes.data as Record<string, unknown>;
        if (Array.isArray(groupRes.data)) {
          groups = groupRes.data as ShepherdGroup[];
        } else if (Array.isArray(d?.list)) {
          groups = d.list as ShepherdGroup[];
        } else if (Array.isArray(d?.groups)) {
          groups = d.groups as ShepherdGroup[];
        } else if (Array.isArray(d?.items)) {
          groups = d.items as ShepherdGroup[];
        }
      }
    } catch (err) {
      await CacheManager.set(cacheKey, [], 5 * 60 * 1000);
      await task.update(100, `获取分组失败: ${(err as Error).message}`);
      return;
    }

    Logger.info(`shepherd_search_task 共 ${groups.length} 个分组`);
    await task.update(20, `共 ${groups.length} 个分组，开始拉取接口...`);

    const allApis: ShepherdApiItem[] = [];
    let finished = 0;
    let firstApiLogged = false;

    for (let i = 0; i < groups.length; i += SHEPHERD_CONCURRENCY) {
      const batch = groups.slice(i, i + SHEPHERD_CONCURRENCY);
      await Promise.all(batch.map(async (group) => {
        try {
          const res = await http.proxy<{ code: number; data: unknown }>(
            'GET',
            `https://shepherd.mws-test.sankuai.com/spapi/v1/apis/${group.id}`,
            { headers: { 'm-appkey': 'fe_mws-shepherd-fe' } }
          );
          if (!firstApiLogged) {
            Logger.info(`shepherd apis/${group.id} raw`, res as unknown as object);
            firstApiLogged = true;
          }
          if (res?.code === 0) {
            const d = res.data as Record<string, unknown>;
            type RawApi = { id: number; name: string; path: string; description: string };
            let apiList: RawApi[] = [];
            if (Array.isArray(res.data)) {
              apiList = res.data as RawApi[];
            } else if (Array.isArray(d?.items)) {
              apiList = d.items as RawApi[];
            } else if (Array.isArray(d?.list)) {
              apiList = d.list as RawApi[];
            } else if (Array.isArray(d?.apis)) {
              apiList = d.apis as RawApi[];
            }
            for (const api of apiList) {
              allApis.push({
                id: api.id,
                name: api.name,
                path: api.path,
                description: api.description,
                apiGroupId: group.id,
                apiGroupName: group.name,
              });
            }
          }
        } catch {
          // 单个分组失败不中断全局
        }
        finished++;
      }));
      const pct = 20 + Math.round((finished / groups.length) * 75);
      await task.update(pct, `已处理 ${finished}/${groups.length} 个分组...`);
    }

    await CacheManager.set(cacheKey, allApis);  // 无 TTL，持久缓存
    await task.update(100, `共缓存 ${allApis.length} 个接口`);
  });

  // 任务：Shepherd 接口信息查询
  app.onTask('shepherd_query_task', async (task, context) => {
    const route = (context.data['route'] as DictItem | undefined)?.value ?? '';
    const cacheKey = (context[FIELD_QUERY_CACHE_KEY] as string | undefined) ?? `shepherd:route:${route}`;
    Logger.info(`shepherd_query_task 开始 route=${route}`);

    interface ShepherdSearchItem {
      apiGroupId: number; apiGroupName: string; apiId: number; apiName: string;
      description: string; requestPath: string; remoteServiceName: string; remoteMethodName: string;
    }
    interface ShepherdResult {
      apiId: number; apiGroupId: number; apiGroupName: string; apiName: string;
      description: string; requestPath: string; serviceName: string; methodName: string; exactMatch: boolean;
    }

    await task.update(30, `搜索: ${route}`);

    let rawItems: ShepherdSearchItem[] = [];
    try {
      const res = await http.proxy<{ code: number; data: { items: ShepherdSearchItem[] } }>(
        'GET',
        `https://shepherd.mws-test.sankuai.com/spapi/v1/search/api?conditionType=2&requestPath=${encodeURIComponent(route)}&rangeType=1&cn=1&sn=10&tn=0`,
        { headers: { 'm-appkey': 'fe_mws-shepherd-fe' } }
      );
      if (res?.code === 0 && Array.isArray(res.data?.items)) {
        rawItems = res.data.items;
      }
    } catch (err) {
      await CacheManager.set(cacheKey, [], 5 * 60 * 1000);
      await task.update(100, `搜索失败: ${(err as Error).message}`);
      return;
    }

    // 精准匹配优先，最多 5 条
    const exact = rawItems.filter(i => i.requestPath === route);
    const fuzzy = rawItems.filter(i => i.requestPath !== route);
    const merged = [...exact, ...fuzzy].slice(0, 5);

    const results: ShepherdResult[] = merged.map(i => ({
      apiId: i.apiId,
      apiGroupId: i.apiGroupId,
      apiGroupName: i.apiGroupName,
      apiName: i.apiName,
      description: i.description,
      requestPath: i.requestPath,
      serviceName: i.remoteServiceName,
      methodName: i.remoteMethodName,
      exactMatch: i.requestPath === route,
    }));

    await CacheManager.set(cacheKey, results);  // 无 TTL，持久缓存
    await task.update(100, results.length > 0 ? `找到 ${results.length} 个接口` : `未找到匹配接口`);
  });

  // ─── Sonic 热部署（全自动版）──────────────────────────────────────────────────
  //
  // 完全委托 proxy-server /api/deploy/quick：
  //   ① Finder 路径自动检测项目根目录
  //   ② git diff 获取未提交 Java 文件
  //   ③ OCTO 查询泳道机器
  //   ④ 增量 javac 编译
  //   ⑤ TCP 50666 并发热部署
  // Alfred workflow 只需从 context 取 appkey + swimlane，零表单输入。

  app.onTask(TASK_SONIC_DEPLOY, async (task, context) => {
    const data     = context.data ?? {};
    const appkey   = (data['appkey']   as DictItem | undefined)?.value ?? '';
    const swimlane = (data['swimlane'] as DictItem | undefined)?.value ?? '';

    if (!appkey)   { await task.update(100, 'context 中缺少 appkey');   return; }
    if (!swimlane) { await task.update(100, 'context 中缺少 swimlane'); return; }

    await task.update(10, `检测项目 & 扫描变更文件…`);

    interface QuickDeployResult {
      code: number;
      data?: {
        msg?:             string;
        projectRoot:      string;
        mavenModule:      string;
        javaFiles:        string[];
        deployedClasses:  number;
        machines:         number;
        summary:          string;
        results:          Array<{ host: string; success: boolean; message: string }>;
      };
      msg?: string;
    }

    let resp: QuickDeployResult;
    try {
      resp = await http.post<QuickDeployResult>(
        `${PROXY_BASE_URL}/api/deploy/quick`,
        { appkey, swimlane },
        { timeout: 300_000 },   // 最多等 5 分钟
      );
    } catch (e) {
      await task.update(100, `请求失败: ${(e as Error).message}`);
      return;
    }

    // 无变更文件
    if (resp.data?.msg && !resp.data.javaFiles) {
      await task.update(100, resp.data.msg);
      return;
    }

    if (resp.code !== 0) {
      await task.update(100, `失败: ${resp.msg || '未知错误'}`);
      return;
    }

    const { deployedClasses = 0, machines = 0, summary = '', results = [], javaFiles = [] } = resp.data ?? {};
    await task.update(50, `编译完成，部署 ${deployedClasses} 个 class → ${machines} 台机器…`);

    const ok   = results.filter(r => r.success);
    const fail = results.filter(r => !r.success);

    if (fail.length === 0) {
      const msg = `${javaFiles.length} 个文件 · ${deployedClasses} class · ${ok.length} 台机器`;
      sendNotification('🔥 Sonic 热部署成功', msg);
      await task.update(100, msg);
    } else {
      const failList = fail.map(r => `${r.host}: ${r.message}`).join(' | ');
      sendNotification('⚠️ Sonic 部分失败', summary);
      await task.update(100, `${summary} — ${failList}`);
    }
  });
}

