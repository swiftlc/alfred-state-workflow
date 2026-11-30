import dictService from '../services/dictService';
import {http} from '../core/HttpClient';
import {getLatestSnapshotAny, getAggregatedContexts, expandContexts} from '../services/sensingService';
import features from '../config/features';
import CacheManager from '../core/CacheManager';
import {
  DEFAULT_STATE,
  STATE_HOME,
  STATE_PROGRESS,
  STATE_MANAGE,
  STATE_SELECT_DICT,
  STATE_INPUT,
  STATE_ACTION_MENU,
  STATE_SPLIT_FEATURE,
  STATE_HISTORY_MANAGE,
  STATE_TASK_MANAGE,
  STATE_WORKSPACE_MANAGE,
  STATE_WORKSPACE_SAVE,
  STATE_LOGIN_ENV_SELECT,
  STATE_SENSING_PROGRESS,
  STATE_CONTEXT_VIEW,
  STATE_SHEPHERD_RESULT,
  STATE_SHEPHERD_SEARCH,
  FIELD_QUERY_CACHE_KEY,
  FIELD_QUERY_REFRESH_ACTION,
  FIELD_QUERY_TASK_NAME,
  FIELD_SENSING_SELECTED,
  RERUN_INTERVAL_PROGRESS,
  RERUN_INTERVAL_LOADING,
  RERUN_INTERVAL_COMPLETED,
  RERUN_INTERVAL_TASK_LIST,
  FIELD_CURRENT_DICT,
  FIELD_CURRENT_SELECTED,
  FIELD_SILENT_ON_SUCCESS,
  FIELD_PREFETCH_FEATURE_ID,
  FIELD_PREFETCH_INPUT_INDEX,
  FIELD_PREFETCH_DICT_KEY,
  FIELD_LOGIN_ENV_KEY,
  TASK_PREFETCH_DICT,
  TASK_PREFETCH_OPTIONS,
  FIELD_RELOAD_CACHE_KEY,
  FIELD_RELOAD_LOADING_KEY,
} from '../config/constants';
import DictPinManager from '../core/DictPinManager';
import DictRecentManager from '../core/DictRecentManager';
import TaskManager from '../core/TaskManager';
import HistoryManager from '../core/HistoryManager';
import WorkspaceManager, {WorkspaceManager as WorkspaceManagerClass} from '../core/WorkspaceManager';
import AliasManager from '../core/AliasManager';
import {matchQuery, matchQueryOpts, SPINNERS, makeLoadingOutput, spawnIfNotLoading, stripEmoji} from '../core/utils';
import {startWithCacheCheck} from '../core/persistentQuery';
import Icons, {icon} from '../core/icons';
import type Workflow from '../core/Workflow';
import type {AlfredItem, Context, ContextData, DictItem, Feature, MenuSpec} from '../types';

/** 检查某个功能还缺少哪些字典上下文 */
function getMissingKeys(feature: Feature, data: ContextData): string[] {
  return feature.requiredKeys.filter((key) => !data[key]);
}

/**
 * 格式化字典条目的副标题：value 与 description 相同时只展示一个，否则用双空格拼接
 */
function formatDictSubtitle(item: { value?: string; description?: string }): string {
  return item.value === item.description
    ? (item.value ?? '')
    : [item.value, item.description].filter(Boolean).join('  ');
}

/** 构造 Kafka Topic 展示标签：有描述时显示 "描述（技术名）"，否则直接用名称 */
function buildTopicLabel(topic: DictItem | undefined): string {
  return topic
    ? (topic.description ? `${topic.description}（${topic.name}）` : topic.name)
    : '未选择 Topic';
}

/** 将历史记录的 data 格式化为可读字符串 */
function formatContextInfo(data: ContextData): string {
  if (!data || Object.keys(data).length === 0) return '';
  const parts: string[] = [];
  for (const value of Object.values(data)) {
    const item = value as DictItem | undefined;
    if (item?.name) {
      parts.push(item.name);
    } else if (typeof value === 'string') {
      parts.push(value);
    }
  }
  return parts.length > 0 ? `[${parts.join(', ')}]` : '';
}

export default function registerStates(app: Workflow): void {
  /**
   * 状态：任务进度展示 (progress)
   * 使用 Alfred 的 rerun 特性动态刷新进度
   */
  app.onState(STATE_PROGRESS, async (context, wf) => {
    const jobId = context.jobId ?? '';
    const task = await TaskManager.getTask(jobId);

    if (!task) {
      return [wf.createRerunItem('错误', '找不到任务信息', DEFAULT_STATE, { data: context.data }, {}, Icons.task)];
    }

    if (task.status === 'running') {
      const spinner = SPINNERS[task.spinnerIdx % SPINNERS.length];
      await TaskManager.updateTask(jobId, { spinnerIdx: (task.spinnerIdx ?? 0) + 1 });

      return {
        rerun: RERUN_INTERVAL_PROGRESS,
        items: [
          {
            title: `${spinner} ${task.progress}% - ${task.message}`,
            subtitle: '任务执行中，请稍候... (按回车后台执行，按 Cmd+Enter 取消任务)',
            arg: wf.createItem('', '', 'rerun', { nextState: DEFAULT_STATE, data: context.data }).arg,
            icon: icon('task'),
            valid: true,
            mods: {
              cmd: {
                subtitle: '取消任务',
                arg: wf.createItem('', '', 'cancel_task', { jobId, data: context.data }).arg,
                valid: true,
              },
            },
          } as AlfredItem,
        ],
      };
    }

    const COMPLETED_DISPLAY_MS = wf.taskCompletedDisplayMs;

    if (task.status === 'done' || task.status === 'error' || task.status === 'cancelled') {
      const completedAt = task.completedAt ?? Date.now();
      const elapsed = Date.now() - completedAt;

      const nextState = (context.returnState as string | undefined) ?? DEFAULT_STATE;
      const nextContext: Context = { ...context, state: nextState };
      const fallbackContext: Context = { ...context, state: DEFAULT_STATE };
      const silentOnSuccess = !!(context[FIELD_SILENT_ON_SUCCESS] as boolean | undefined);

      // 成功且静默模式：直接渲染目标状态，不展示成功 item
      if (task.status === 'done' && silentOnSuccess) {
        wf.saveContext(nextContext);
        const handler = wf.states[nextState];
        if (handler) return handler(nextContext, wf);
        return [];
      }

      if (elapsed >= COMPLETED_DISPLAY_MS) {
        if (task.status === 'done') {
          wf.saveContext(nextContext);
          const handler = wf.states[nextState];
          if (handler) return handler(nextContext, wf);
        }
        wf.saveContext(fallbackContext);
        const homeHandler = wf.states[DEFAULT_STATE];
        if (homeHandler) return homeHandler(fallbackContext, wf);
        return [];
      }

      const isSuccess = task.status === 'done';
      const mark = isSuccess ? '✓' : task.status === 'cancelled' ? '–' : '×';
      const title = isSuccess
        ? `${mark} ${task.message || '执行完成'}`
        : task.status === 'cancelled'
          ? `${mark} 任务已取消`
          : `${mark} 执行失败: ${task.message}`;
      const returnLabel = isSuccess ? `返回${nextState === DEFAULT_STATE ? '主菜单' : ''}` : '返回主菜单';
      const returnArg = isSuccess
        ? wf.createRerunItem('', '', nextState, { data: context.data }).arg
        : wf.createRerunItem('', '', DEFAULT_STATE, { data: context.data }).arg;

      return {
        rerun: RERUN_INTERVAL_COMPLETED,
        items: [
          {
            title,
            subtitle: `按回车${returnLabel}`,
            arg: returnArg,
            valid: true,
            icon: { path: Icons.task },
          } as AlfredItem,
        ],
      };
    }

    // 兜底（理论上不会到达）
    return [wf.createRerunItem('返回主菜单', '', DEFAULT_STATE, { data: context.data }, {}, Icons.back)];
  });

  /**
   * 状态：主页 (home)
   */
  app.onState(STATE_HOME, async (context, wf) => {
    const data = context.data ?? {};
    const query = context.query ?? '';
    const items: AlfredItem[] = [];

    // 0. 快捷指令区：仅在 query 以 aliasPrefix 开头时展示
    const aliasPrefix = wf.aliasPrefix;
    if (query.startsWith(aliasPrefix)) {
      const aliasQuery = query.slice(aliasPrefix.length).trim();
      const aliases = await AliasManager.getAll();
      const matchedAliases = aliasQuery
        ? aliases.filter(alias => matchQuery(aliasQuery, alias.alias, alias.title))
        : aliases;

      if (matchedAliases.length === 0) {
        items.push({
          title: aliasQuery ? `未找到快捷指令「${aliasQuery}」` : '暂无快捷指令',
          subtitle: '在功能列表中按 Cmd+Enter 可创建快捷指令',
          valid: false,
          icon: { path: Icons.alias },
        });
      } else {
        for (const alias of matchedAliases) {
          items.push(
            wf.createItem(
              ` ${alias.alias}`,
              alias.subtitle || alias.title,
              'execute_alias',
              { aliasId: alias.id, aliasAction: alias.action, aliasData: alias.data },
              {},
              Icons.alias
            )
          );
        }
      }

      return items;
    }

    // 1. 环境嗅探区：始终评估，不受 query 过滤
    {
      const [latestSnapshot, aggregatedContexts] = await Promise.all([
        getLatestSnapshotAny('clipboard'),
        getAggregatedContexts('clipboard'),
      ]);
      const isParsingNow = latestSnapshot && latestSnapshot.overallStatus !== 'done';
      const flatContexts = expandContexts(aggregatedContexts);

      if (isParsingNow) {
        items.push(wf.createItem(
          '环境解析中...',
          latestSnapshot!.contentPreview ?? '正在识别剪切板内容',
          'go_sensing_progress',
          { data },
          {},
          Icons.context
        ));
      } else if (flatContexts.length > 0) {
        const applyableContexts = flatContexts.filter((c) => {
          const existing = data[c.key] as DictItem | undefined;
          if (!existing) return true;
          return existing.value !== c.value;
        });
        const title = `查看环境解析结果`;
        const summary = (applyableContexts.length > 0 ? applyableContexts : flatContexts)
          .map((c) => `${c.label}: ${c.name}`).join('  ');
        items.push(wf.createItem(title, summary, 'go_sensing_progress', { data }, {}, Icons.context));
      }
    }

    // 2. 历史记录区
    // query 为空时只展示 1 条最近记录（固定的优先），搜索 h/历史 时展开全部
    const history = await HistoryManager.getHistory();
    const pinnedHistory = history.filter((h) => h.isPinned);
    const unpinnedHistory = history.filter((h) => !h.isPinned);
    const isHistoryExpanded = query ? matchQuery(query, '历史', 'h', 'history') : false;
    const displayHistory = isHistoryExpanded
      ? [...pinnedHistory, ...unpinnedHistory]
      : [...pinnedHistory, ...unpinnedHistory.slice(0, wf.maxRecentHistory)];

    for (const record of displayHistory) {
      const title = `${record.isPinned ? '★ ' : ''}历史: ${stripEmoji(record.title)}`;
      const subtitle = formatContextInfo(record.data) || '点击重新执行';

      if (matchQuery(query, title, subtitle)) {
        items.push(
          wf.createItem(
            title,
            subtitle,
            record.action,
            {
              data: record.data,
              copyValue: record.copyValue,
              copyName: record.copyName,
              historyTitle: record.title,
              historySubtitle: record.subtitle,
            },
            {
              cmd: {
                subtitle: record.isPinned ? '取消固定' : '固定此记录',
                action: 'toggle_pin',
                payload: { id: record.id },
              },
            },
            Icons.history
          )
        );
      }
    }

    // 2. 上下文快速查看：输入 c 展开当前上下文条目（仅非内部字段）
    if (query && matchQuery(query, '上下文', 'c', 'context')) {
      const ctxEntries = Object.entries(data).filter(([k]) => !k.startsWith('_'));
      if (ctxEntries.length > 0) {
        ctxEntries.sort(([a], [b]) => a.localeCompare(b));
        for (const [key, value] of ctxEntries) {
          let title: string;
          let subtitle: string;
          let copyValue: string;
          if (value && typeof value === 'object' && 'name'in value) {
            const item = value as DictItem;
            title = `${key}: ${item.name}`;
            subtitle = item.value !== item.name ? `value: ${item.value}` : (item.value ?? '');
            copyValue = item.value ?? '';
          } else if (typeof value === 'string') {
            title = key;
            subtitle = value;
            copyValue = value;
          } else {
            const json = JSON.stringify(value);
            title = key;
            subtitle = json;
            copyValue = json;
          }
          items.push(wf.createItem(title, subtitle, 'copy_value', { copyValue, copyName: key }));
        }
      }
    }

    // 3. 字典选择区
    const dicts = await dictService.getDictionaries();
    for (const dict of dicts) {
      const selected = data[dict.key] as DictItem | undefined;
      const title = selected ? `[${dict.name}] ${selected.name}` : `[${dict.name}] 未选择`;
      const subtitle = selected ? '点击重新选择' : '点击选择';

      if (matchQuery(query, dict.name, selected?.name)) {
        items.push(wf.createRerunItem(title, subtitle, STATE_SELECT_DICT, { dictKey: dict.key, data }, {}, Icons.context));
      }
    }

    // 3. 功能矩阵区：就绪功能在前，缺少上下文的配置项沉底
    const readyItems: AlfredItem[] = [];
    const missingItems: AlfredItem[] = [];

    for (const feature of features) {
      if (feature.type === 'split_by_dict') {
        // 计算有多少个字典项可以执行此 feature
        const availableDicts = dicts.filter((dict) => {
          if (feature.excludeKeys?.includes(dict.key)) return false;
          if (feature.excludeWhen?.(dict)) return false;
          return !!(data[dict.key] as DictItem | undefined);
        });
        if (availableDicts.length === 0) continue;

        const featureIconPath = feature.icon?.path;

        // 只有一个可用字典项时，直接内联展示，无需二级跳转
        if (availableDicts.length === 1) {
          const dict = availableDicts[0]!;
          const selected = data[dict.key] as DictItem;
          const contextData: ContextData = {
            ...data,
            [FIELD_CURRENT_DICT]: dict as unknown as DictItem,
            [FIELD_CURRENT_SELECTED]: selected,
          };
          const featureName = typeof feature.name === 'function' ? feature.name(contextData) : feature.name;
          const featureDescription = typeof feature.description === 'function' ? feature.description(contextData) : feature.description;
          const itemTitle = feature.label ?? (typeof feature.name === 'string' ? feature.name : featureName);
          const itemSubtitle = formatDictSubtitle(selected);

          if (!matchQuery(query, itemTitle, featureName, selected.name, itemSubtitle)) continue;

          if (feature.requiredInputs && feature.requiredInputs.length > 0) {
            readyItems.push(
              wf.createRerunItem(itemTitle, itemSubtitle, STATE_INPUT, {
                data: contextData,
                dictKey: dict.key,
                pendingAction: feature.id,
                inputIndex: 0,
              }, {}, featureIconPath)
            );
          } else {
            readyItems.push(
              wf.createItem(itemTitle, itemSubtitle, feature.action, {
                data: contextData,
                dictKey: dict.key,
                historyTitle: featureName,
                historySubtitle: featureDescription,
                recordHistory: feature.recordHistory !== false,
              }, {}, featureIconPath)
            );
          }
          continue;
        }

        // 多个可用字典项时，聚合为一个入口进入二级菜单
        const entryTitle = feature.label
          ?? (typeof feature.name === 'string' ? feature.name : feature.id);
        const entrySubtitle = availableDicts.map((d) => (data[d.key] as DictItem).name).join(' / ');

        if (!matchQuery(query, entryTitle, entrySubtitle)) continue;

        readyItems.push(
          wf.createRerunItem(entryTitle, entrySubtitle, STATE_SPLIT_FEATURE, {
            data,
            pendingFeatureId: feature.id,
          }, {}, featureIconPath)
        );
        continue;
      }

      if (feature.showWhen) {
        // 查询触发展示模式：仅当 query 包含指定字符串时出现，忽略上下文检查
        const qc = feature.showWhen.queryContains;
        if (!query.toLowerCase().includes(qc.toLowerCase())) continue;
      } else {
        const hasRelevantContext =
          feature.requiredKeys.length === 0 ||
          feature.requiredKeys.some((key) => data[key]) ||
          feature.showAlways === true;
        if (!hasRelevantContext) continue;
        if (typeof feature.condition === 'function' && !feature.condition(data)) continue;
      }

      const featureName = typeof feature.name === 'function' ? feature.name(data) : feature.name;
      const featureDescription =
        typeof feature.description === 'function' ? feature.description(data) : feature.description;

      if (!feature.showWhen && !matchQuery(query, featureName, featureDescription)) continue;

      const featureIconPath = feature.icon?.path;
      const missingKeys = getMissingKeys(feature, data);
      if (missingKeys.length === 0) {
        const allInputsSkipped = (!!feature.requiredInputs?.length &&
          feature.requiredInputs.every(inp => inp.skipIf?.(data) === true)) ||
          feature.skipInputsIf?.(data) === true;
        if (feature.requiredInputs && feature.requiredInputs.length > 0 && !allInputsSkipped) {
          readyItems.push(
            wf.createRerunItem(
              `${featureName}`,
              `${featureDescription}`,
              STATE_INPUT,
              { data, pendingAction: feature.id, inputIndex: 0 },
              {},
              featureIconPath
            )
          );
        } else {
          const featureMods: Record<string, any> = {};
          if (feature.altMod) {
            featureMods.alt = {
              subtitle: feature.altMod.subtitle,
              action: feature.action,
              payload: {
                data: { ...data, ...feature.altMod.dataOverride },
                historyTitle: featureName,
                historySubtitle: featureDescription,
                recordHistory: feature.recordHistory !== false,
              },
            };
          }
          readyItems.push(
            wf.createItem(`${featureName}`, featureDescription, feature.action, {
              data,
              historyTitle: `${featureName}`,
              historySubtitle: featureDescription,
              recordHistory: feature.recordHistory !== false,
            }, featureMods, featureIconPath)
          );
        }
      } else {
        const missingNames = dicts
          .filter((d) => missingKeys.includes(d.key))
          .map((d) => d.name)
          .join(', ');
        missingItems.push(
          wf.createRerunItem(
            `配置: ${featureName}`,
            `缺少上下文: ${missingNames} (点击开始配置)`,
            STATE_SELECT_DICT,
            { dictKey: missingKeys[0], data, pendingAction: feature.id },
            {},
            featureIconPath
          )
        );
      }
    }

    items.push(...readyItems, ...missingItems);

    // 3.5 空状态引导语：无 query、无历史、无任何功能条目时展示
    if (!query && items.length === 0) {
      items.push({
        title: '从选择字典开始',
        subtitle: '选择上方字典后功能列表将自动出现，或输入 > 使用快捷指令',
        valid: false,
        icon: { path: Icons.workflow },
      });
    }

    // 4. 管理中心入口（汇聚所有管理类操作，避免干扰主流程）
    const tasks = await TaskManager.getAllTasks();
    const runningCount = tasks.filter((t) => t.status === 'running').length;
    const manageBadges: string[] = [];
    if (runningCount > 0) manageBadges.push(`${runningCount}个任务运行中`);
    const manageSubtitle = manageBadges.length > 0
      ? `历史 / 任务 / 工作区 / 快捷指令  ·  ${manageBadges.join('  ')}`
      : '历史 / 任务 / 工作区 / 快捷指令';

    if (matchQuery(query, '管理', STATE_MANAGE, '历史', '任务', '工作区', '快捷指令', '缓存', '上下文')) {
      items.push(wf.createRerunItem('管理', manageSubtitle, STATE_MANAGE, { data }, {}, Icons.settings));
    }

    return items;
  });

  /**
   * 状态：管理中心 (manage)
   * 汇聚历史记录、任务中心、工作区、快捷指令、清空上下文、刷新缓存等管理类操作
   */
  app.onState(STATE_MANAGE, async (context, wf) => {
    const query = context.query ?? '';
    const data = context.data ?? {};
    const items: AlfredItem[] = [];

    // 历史记录
    const history = await HistoryManager.getHistory();
    if (matchQuery(query, '历史记录', 'history')) {
      items.push(
        wf.createRerunItem(
          '历史记录',
          `共 ${history.length} 条记录`,
          STATE_HISTORY_MANAGE,
          { data },
          {},
          Icons.history
        )
      );
    }

    // 任务中心
    const tasks = await TaskManager.getAllTasks();
    if (matchQuery(query, '任务中心', 'task')) {
      const runningCount = tasks.filter((t) => t.status === 'running').length;
      const taskTitle = runningCount > 0
        ? `任务中心 (${runningCount} 个运行中)`
        : `任务中心`;
      const taskSubtitle = tasks.length > 0
        ? `共 ${tasks.length} 条任务记录`
        : '暂无后台任务';
      items.push(wf.createRerunItem(taskTitle, taskSubtitle, STATE_TASK_MANAGE, { data }, {}, Icons.task));
    }

    // 工作区管理
    if (matchQuery(query, '工作区', 'workspace')) {
      const workspaces = await WorkspaceManager.getAll();
      const wsSubtitle = workspaces.length > 0
        ? `已保存 ${workspaces.length} 个工作区`
        : '保存当前上下文为工作区，下次一键恢复';
      items.push(
        wf.createRerunItem('工作区管理', wsSubtitle, STATE_WORKSPACE_MANAGE, { data }, {}, Icons.workspace)
      );
    }

    // 查看上下文
    if (Object.keys(data).length > 0 && matchQuery(query, '查看上下文', '上下文', 'context')) {
      const visibleCount = Object.keys(data).filter((k) => !k.startsWith('_')).length;
      const hiddenCount = Object.keys(data).length - visibleCount;
      const subtitle = hiddenCount > 0
        ? `${visibleCount} 个参数，${hiddenCount} 个内部参数`
        : `共 ${visibleCount} 个参数`;
      items.push(
        wf.createRerunItem('查看上下文', subtitle, STATE_CONTEXT_VIEW, { data }, {}, Icons.context)
      );
    }

    // 清空上下文
    if (Object.keys(data).filter((k) => !k.startsWith('_')).length > 0 && matchQuery(query, '清空上下文')) {
      items.push(
        wf.createRerunItem('清空上下文', '清除所有已选择的字典数据，重新开始', DEFAULT_STATE, { data: {} }, {}, Icons.trash)
      );
    }

    // 强制刷新缓存
    if (matchQuery(query, '刷新缓存', 'refresh')) {
      items.push(
        wf.createItem('强制刷新缓存', '清除本地字典缓存并重新获取', 'refresh_cache', { data }, {}, Icons.refresh)
      );
    }

    items.push(wf.createRerunItem('返回', '返回主菜单', DEFAULT_STATE, { data }, {}, Icons.back));
    return items;
  });

  /**
   * 状态：split_by_dict 功能二级展开 (split_feature)
   * 展示某个 split_by_dict feature 下所有字典项的具体操作条目
   */
  app.onState(STATE_SPLIT_FEATURE, async (context, wf) => {
    const query = context.query ?? '';
    const data = context.data ?? {};
    const pendingFeatureId = context['pendingFeatureId'] as string | undefined;
    const items: AlfredItem[] = [];

    const feature = features.find((f) => f.id === pendingFeatureId);
    if (!feature || !pendingFeatureId) {
      const homeHandler = wf.states[DEFAULT_STATE];
      if (homeHandler) return homeHandler({ ...context, state: DEFAULT_STATE, query }, wf);
      return [];
    }

    const dicts = await dictService.getDictionaries();

    for (const dict of dicts) {
      if (feature.excludeKeys?.includes(dict.key)) continue;
      if (feature.excludeWhen?.(dict)) continue;
      const selected = data[dict.key] as DictItem | undefined;
      if (!selected) continue;

      const contextData: ContextData = {
        ...data,
        [FIELD_CURRENT_DICT]: dict as unknown as DictItem,
        [FIELD_CURRENT_SELECTED]: selected,
      };
      const featureName = typeof feature.name === 'function' ? feature.name(contextData) : feature.name;
      const featureDescription =
        typeof feature.description === 'function' ? feature.description(contextData) : feature.description;

      // 展示字典项本身的信息，不重复展示功能名称
      const itemTitle = selected.name;
      const itemSubtitle = formatDictSubtitle(selected);

      if (!matchQuery(query, selected.name, selected.value, selected.description)) continue;

      const featureIconPath = feature.icon?.path;
      if (feature.requiredInputs && feature.requiredInputs.length > 0) {
        items.push(
          wf.createRerunItem(itemTitle, itemSubtitle, STATE_INPUT, {
            data: contextData,
            dictKey: dict.key,
            pendingAction: feature.id,
            inputIndex: 0,
          }, {}, featureIconPath)
        );
      } else {
        items.push(
          wf.createItem(itemTitle, itemSubtitle, feature.action, {
            data: contextData,
            dictKey: dict.key,
            historyTitle: featureName,
            historySubtitle: featureDescription,
            recordHistory: feature.recordHistory !== false,
          }, {}, featureIconPath)
        );
      }
    }

    items.push(wf.createRerunItem('返回', '返回主菜单', DEFAULT_STATE, { data }, {}, Icons.back));
    return items;
  });

  /**
   * 状态：历史记录管理 (history_manage)
   */
  app.onState(STATE_HISTORY_MANAGE, async (context, wf) => {
    const query = context.query ?? '';
    const items: AlfredItem[] = [];
    const history = await HistoryManager.getHistory();

    for (const record of history) {
      const title = `${record.isPinned ? '★ ' : ''}${stripEmoji(record.title)}`;
      const contextInfo = formatContextInfo(record.data);
      const subtitle =
        (contextInfo ? contextInfo + ' ' : '') +
        `[回车]执行 [Cmd]${record.isPinned ? '取消固定' : '固定'} [Alt]删除`;

      if (matchQuery(query, title, record.subtitle)) {
        items.push(
          wf.createItem(
            title,
            subtitle,
            record.action,
            {
              data: record.data,
              copyValue: record.copyValue,
              copyName: record.copyName,
              historyTitle: record.title,
              historySubtitle: record.subtitle,
            },
            {
              cmd: {
                subtitle: record.isPinned ? '取消固定' : '固定此记录',
                action: 'toggle_pin',
                payload: { id: record.id, returnState: STATE_HISTORY_MANAGE },
              },
              alt: {
                subtitle: '删除此记录',
                action: 'delete_history',
                payload: { id: record.id, returnState: STATE_HISTORY_MANAGE },
              },
            },
            Icons.history
          )
        );
      }
    }

    if (history.length > 0 && matchQuery(query, '清空历史')) {
      items.push(wf.createItem('清空所有历史记录', '删除所有未固定的历史记录', 'clear_history', {}, {}, Icons.trash));
    }

    items.push(wf.createRerunItem('返回', '返回主菜单', DEFAULT_STATE, { data: context.data }, {}, Icons.back));
    return items;
  });

  /**
   * 状态：任务管理 (task_manage)
   */
  app.onState(STATE_TASK_MANAGE, async (context, wf) => {
    const query = context.query ?? '';
    const items: AlfredItem[] = [];
    const tasks = await TaskManager.getAllTasks();

    if (tasks.length === 0) {
      return [wf.createRerunItem('暂无后台任务', '按回车返回主菜单', DEFAULT_STATE, { data: context.data })];
    }

    let hasRunning = false;
    let hasDoneOrError = false;

    for (const task of tasks) {
      let taskMark = '·';
      let subtitle = '';
      let action = 'rerun';
      let payload: Record<string, unknown> = { nextState: STATE_PROGRESS, jobId: task.id, data: context.data };
      let mods: Record<string, { subtitle: string; action: string; payload: Record<string, unknown> }> = {};

      if (task.status === 'running') {
        hasRunning = true;
        taskMark = SPINNERS[(task.spinnerIdx ?? 0) % SPINNERS.length]!;
        subtitle = `[运行中] ${task.progress}% - ${task.message} (回车查看进度，Cmd取消)`;
        mods = {
          cmd: {
            subtitle: '取消任务',
            action: 'cancel_task',
            payload: { jobId: task.id, returnState: STATE_TASK_MANAGE },
          },
        };
      } else if (task.status === 'done') {
        hasDoneOrError = true;
        taskMark = '✓';
        subtitle = `[已完成] ${task.message} (回车清除记录)`;
        action = 'clear_task';
        payload = { jobId: task.id, returnState: STATE_TASK_MANAGE };
      } else if (task.status === 'error') {
        hasDoneOrError = true;
        taskMark = '×';
        subtitle = `[失败] ${task.message} (回车清除记录)`;
        action = 'clear_task';
        payload = { jobId: task.id, returnState: STATE_TASK_MANAGE };
      } else if (task.status === 'cancelled') {
        hasDoneOrError = true;
        taskMark = '–';
        subtitle = `[已取消] ${task.message} (回车清除记录)`;
        action = 'clear_task';
        payload = { jobId: task.id, returnState: STATE_TASK_MANAGE };
      }

      const title = `${taskMark} 任务: ${task.name}`;
      if (matchQuery(query, title, subtitle)) {
        items.push(wf.createItem(title, subtitle, action, payload, mods, Icons.task));
      }
    }

    if (hasDoneOrError && matchQuery(query, '清除已完成任务')) {
      items.push(
        wf.createItem('清除所有已结束任务', '清除所有已完成、失败或取消的任务记录', 'clear_all_tasks', {
          returnState: STATE_TASK_MANAGE,
        }, {}, Icons.trash)
      );
    }

    items.push(wf.createRerunItem('返回', '返回主菜单', DEFAULT_STATE, { data: context.data }, {}, Icons.back));
    return hasRunning ? { rerun: RERUN_INTERVAL_TASK_LIST, items } : items;
  });

  /**
   * 状态：选择字典项 (select_dict)
   */
  app.onState(STATE_SELECT_DICT, async (context, wf) => {
    const dictKey = context['dictKey'] as string ?? '';
    const data = context.data ?? {};
    const pendingAction = context.pendingAction;
    const query = context.query ?? '';
    const items: AlfredItem[] = [];

    // dictKey 缺失时（如 esc 后重新打开 Alfred，context 残留了 select_dict 状态），回退到 home
    if (!dictKey) {
      const homeHandler = wf.states[DEFAULT_STATE];
      if (homeHandler) return homeHandler({ ...context, state: DEFAULT_STATE, query }, wf);
      return [];
    }

    // 非阻塞加载：优先读缓存，缓存未命中则展示 loading 并启动后台预加载
    const cached = await dictService.getCachedItems(dictKey, context.data);
    const dicts = await dictService.getDictionaries();

    if (cached === null) {
      const errorKey = `error:dict_items_${dictKey}`;
      const dictName = dicts.find((d) => d.key === dictKey)?.name ?? dictKey;

      // 上次请求失败：展示错误 item，点击可重试
      const errorMsg = await CacheManager.get<string>(errorKey);
      await CacheManager.clear(errorKey);
      if (errorMsg) {
        return [wf.createRerunItem(`加载${dictName}失败`, `${errorMsg}  (回车重试)`, context.state, { data: context.data }, {}, Icons.context)];
      }

      // 缓存未命中且无错误：防重 loading 标记，避免 rerun 轮询期间重复 spawn
      await spawnIfNotLoading(`dict_items_${dictKey}`, () => {
        wf.spawnWorker(TASK_PREFETCH_DICT, { ...context, [FIELD_PREFETCH_DICT_KEY]: dictKey });
      });
      return makeLoadingOutput(`正在加载${dictName}列表...`, '数据加载中，请稍候', Icons.context);
    }

    let dictItems = cached;
    const dictName = dicts.find((d) => d.key === dictKey)?.name ?? dictKey;

    const dictConfig = dicts.find((d) => d.key === dictKey);
    const pinnedMap = await DictPinManager.getAll();
    const recentMap = await DictRecentManager.getRecentMap(dictKey);
    const pinKey = (item: { id?: string; name: string }) => `${dictKey}:${item.id ?? item.name}`;
    const itemKey = (item: { id?: string; name: string }) => item.id ?? item.name;

    // 当前已选中的条目 id/name
    const currentSelected = data[dictKey] as DictItem | undefined;
    const currentKey = currentSelected ? (currentSelected.id ?? currentSelected.name) : null;

    if (query) {
      dictItems = dictItems.filter((item) => matchQuery(query, item.name, item.value));
      dictItems.unshift({ id: `manual_${query}`, name: query, value: query, isManual: true });
    } else {
      // 无搜索词时：已选中 > pin 置顶 > 最近使用时间 > 原始顺序
      dictItems.sort((a, b) => {
        const aKey = itemKey(a);
        const bKey = itemKey(b);
        const aIsCurrent = aKey === currentKey;
        const bIsCurrent = bKey === currentKey;
        if (aIsCurrent && !bIsCurrent) return -1;
        if (!aIsCurrent && bIsCurrent) return 1;

        const aPinned = !!pinnedMap[pinKey(a)];
        const bPinned = !!pinnedMap[pinKey(b)];
        if (aPinned && !bPinned) return -1;
        if (!aPinned && bPinned) return 1;

        const aRecent = recentMap[aKey] ?? 0;
        const bRecent = recentMap[bKey] ?? 0;
        return bRecent - aRecent;
      });
    }

    for (const item of dictItems) {
      const newData: ContextData = { ...data, [dictKey]: item };
      const isPinned = !item.isManual && !!pinnedMap[pinKey(item)];
      const isCurrentlySelected = !item.isManual && itemKey(item) === currentKey;

      // 标题前缀：当前已选 > pin > 普通
      const titlePrefix = isCurrentlySelected ? '✓ ' : isPinned ? '★ ' : '';
      const title = item.isManual ? `手动输入: ${item.name}` : `${titlePrefix}${item.name}`;
      let subtitle = item.isManual
        ? `将 ${item.name} 设置为当前 ${dictName} (手动输入)`
        : formatDictSubtitle(item);

      if (pendingAction) {
        const feature = features.find((f) => f.id === pendingAction);
        if (!feature) continue;

        const featureIconPath = feature.icon?.path;
        const missingKeys = getMissingKeys(feature, newData);
        const featureName = typeof feature.name === 'function' ? feature.name(newData) : feature.name;
        const featureDescription =
          typeof feature.description === 'function' ? feature.description(newData) : feature.description;

        if (missingKeys.length > 0) {
          const nextDictName = dicts.find((d) => d.key === missingKeys[0])?.name ?? missingKeys[0] ?? '';
          subtitle = `(下一步: 选择${nextDictName})`;
          items.push(
            wf.createRerunItem(title, subtitle, STATE_SELECT_DICT, {
              dictKey: missingKeys[0],
              data: newData,
              pendingAction,
            }, {}, featureIconPath)
          );
        } else if (feature.requiredInputs && feature.requiredInputs.length > 0) {
          const nextInput = feature.requiredInputs[0]!;
          subtitle = `(下一步: 输入${nextInput.label})`;
          items.push(
            wf.createRerunItem(title, subtitle, STATE_INPUT, {
              data: newData,
              pendingAction,
              inputIndex: 0,
            }, {}, featureIconPath)
          );
        } else {
          items.push(
            wf.createItem(title, subtitle, feature.action, {
              data: newData,
              historyTitle: `执行: ${featureName}`,
              historySubtitle: featureDescription,
              recordHistory: feature.recordHistory !== false,
            }, {}, featureIconPath)
          );
        }
      } else {
        const canModify = !item.isManual;
        const canDelete = canModify && !dictConfig?.readonly && !!item.id;
        const mods: Record<string, { subtitle: string; action: string; payload: Record<string, unknown> }> = {};
        const hints: string[] = [];

        if (canModify) {
          mods['cmd'] = {
            subtitle: isPinned ? '取消置顶' : '置顶此条目',
            action: 'toggle_pin_dict_item',
            payload: { dictPinKey: pinKey(item), dictKey, data },
          };
          hints.push('[Cmd] ' + (isPinned ? '取消置顶' : '置顶'));
        }
        if (canDelete) {
          mods['alt'] = {
            subtitle: '删除此条目',
            action: 'delete_dict_item',
            payload: { dictItemId: item.id, dictKey, dictItemName: item.name, data },
          };
          hints.push('[Alt] 删除');
        }

        const itemSubtitle = hints.length > 0 ? `${subtitle}  ${hints.join('  ')}` : subtitle;
        // 选择条目时记录最近使用，并跳转 home
        items.push(wf.createItem(title, itemSubtitle, 'select_dict_item', {
          dictKey,
          dictItemKey: itemKey(item),
          data: newData,
        }, mods, Icons.context));
      }
    }

    // 缓存命中时追加「重新加载」item（仅当字典 allowReload !== false）
    if (cached !== null && dictConfig?.allowReload !== false && (!query || matchQuery(query, '重新加载'))) {
      const dictCacheKey = dictService.resolveItemsCacheKey(dictKey, data);
      items.push(
        wf.createItem('重新加载', `清除缓存并重新获取 ${dictName} 列表`, 'reload_cache', {
          state: STATE_SELECT_DICT,
          dictKey,
          data,
          pendingAction,
          [FIELD_RELOAD_CACHE_KEY]: dictCacheKey,
          [FIELD_RELOAD_LOADING_KEY]: `loading:dict_items_${dictKey}`,
        }, {}, Icons.refresh)
      );
    }

    if (matchQuery(query, '返回')) {
      items.push(wf.createRerunItem('返回', '返回主菜单', DEFAULT_STATE, { data }, {}, Icons.back));
    }

    return items;
  });

  /**
   * 状态：手动输入参数 (input_state)
   */
  app.onState(STATE_INPUT, async (context, wf) => {
    let data = context.data ?? {};
    const pendingAction = context.pendingAction;
    let inputIndex = (context.inputIndex as number | undefined) ?? 0;
    const query = context.query ?? '';
    const items: AlfredItem[] = [];

    const feature = features.find((f) => f.id === pendingAction);
    if (!feature || !feature.requiredInputs || !feature.requiredInputs[inputIndex]) {
      return [wf.createRerunItem('错误', '找不到需要输入的配置项', DEFAULT_STATE)];
    }

    // 列表副标题默认「功能名 - 内容」；feature.hideFeatureName 为真时只留内容，
    // 把有限的一行让给真正要看的字段（如 qp 的租户/环境/账号 ID）
    const withFeatureName = (name: string, text: string): string =>
      feature.hideFeatureName ? text : `${name} - ${text}`;
    const bracketFeatureName = (name: string, text: string): string =>
      feature.hideFeatureName ? text : `[${name}] - ${text}`;

    // 跳过满足 skipIf 条件的步骤；autoValue 有值时同样跳过并把值注入 data
    let currentInput = feature.requiredInputs[inputIndex]!;
    for (;;) {
      if (currentInput.skipIf?.(data)) {
        inputIndex++;
        if (!feature.requiredInputs[inputIndex]) {
          return [wf.createItem('▶ 执行', '条件已满足，直接执行', feature.action, { data })];
        }
        currentInput = feature.requiredInputs[inputIndex]!;
        continue;
      }
      const auto = currentInput.autoValue?.(data);
      if (auto && (auto.value || auto.name)) {
        data = { ...data, [currentInput.key]: auto };
        inputIndex++;
        if (!feature.requiredInputs[inputIndex]) {
          // 最后一步被自动填充：回显确认后直接执行
          return [wf.createItem(
            '直接执行',
            `${currentInput.label}: ${auto.name || auto.value}`,
            feature.action,
            { data, historyTitle: `${typeof feature.name === 'function' ? feature.name(data) : feature.name}` }
          )];
        }
        currentInput = feature.requiredInputs[inputIndex]!;
        continue;
      }
      break;
    }

    // 是否为「实际最后一步」：本身是最后一步，或选中候选项后剩余步骤全部会被 skipIf/autoValue 自动跳过
    // （后者让上一步的选项直接渲染为可执行 item，免去「 直接执行」的额外回车）
    // 注意：判定必须基于「假设选中该候选项后的 data」——skipIf/autoValue 可能依赖当前项的值
    const isEffectivelyLastInput = (dataAfterSelect: ContextData): boolean => {
      for (let i = inputIndex + 1; i < feature.requiredInputs!.length; i++) {
        const next = feature.requiredInputs![i]!;
        if (next.skipIf?.(dataAfterSelect)) continue;
        const auto = next.autoValue?.(dataAfterSelect);
        if (auto && (auto.value || auto.name)) continue;
        return false;
      }
      return true;
    };

    if (currentInput.fetchOptions) {
      const featureIconPath = feature.icon?.path;
      const resolvedCacheKey = currentInput.cacheKey?.(data);

      // 有 cacheKey：走非阻塞加载模式
      if (resolvedCacheKey) {
        const cached = await CacheManager.get<DictItem[]>(resolvedCacheKey);

        if (cached === null) {
          // 缓存未命中，启动后台 task 发起请求，自动跳转 progress 状态展示加载进度
          wf.startTask(TASK_PREFETCH_OPTIONS, {
            ...context,
            returnState: STATE_INPUT,
            [FIELD_SILENT_ON_SUCCESS]: true,
            [FIELD_PREFETCH_FEATURE_ID]: pendingAction,
            [FIELD_PREFETCH_INPUT_INDEX]: inputIndex,
          });
          return [];
        }

        // 缓存命中，走正常渲染逻辑
        let options = cached;
        if (query) {
          options = options.filter((opt) => matchQuery(query, opt.name, opt.description));
          if (!currentInput.disableManualInput) {
            options.unshift({ name: query, description: '手动输入', isManual: true });
          }
        }

        if (options.length === 0) {
          if (query) {
            items.push({ title: `未找到匹配的 ${currentInput.label}`, subtitle: '请尝试其他搜索词', valid: false });
          } else {
            // 无搜索词但结果为空，说明接口返回空数据，提供重试入口并清除缓存
            if (resolvedCacheKey) await CacheManager.clear(resolvedCacheKey);
            items.push(
              wf.createRerunItem(
                '加载失败，点击重试',
                `${currentInput.label} 数据为空，点击重新加载`,
                STATE_INPUT,
                { data, pendingAction, inputIndex },
                {},
                featureIconPath
              )
            );
          }
        } else {
          for (const opt of options) {
            const optValue: DictItem = opt.isManual
              ? { name: opt.name, value: opt.name, isManual: true }
              : opt;
            const optIconPath =
              (opt.icon as { path?: string } | undefined)?.path ?? feature.icon?.path;
            const newData: ContextData = { ...data, [currentInput.key]: optValue };
            const title = opt.isManual ? `手动输入: ${opt.name}` : opt.name;
            const subtitle = opt.description ?? `设置为 ${currentInput.label}`;
            const featureName = typeof feature.name === 'function' ? feature.name(newData) : feature.name;
            const featureDescription =
              typeof feature.description === 'function' ? feature.description(newData) : feature.description;

            if (isEffectivelyLastInput(newData) && currentInput.nextState) {
              // 选中末项后先开一层菜单，不直接执行
              items.push(
                wf.createRerunItem(title, withFeatureName(featureName, subtitle), currentInput.nextState, {
                  data: newData,
                  pendingAction,
                }, {}, optIconPath)
              );
            } else if (isEffectivelyLastInput(newData)) {
              items.push(
                wf.createItem(title, bracketFeatureName(featureName, subtitle), feature.action, {
                  data: newData,
                  historyTitle: `${featureName}`,
                  historySubtitle: featureDescription,
                  recordHistory: feature.recordHistory !== false,
                }, {}, optIconPath)
              );
            } else {
              items.push(
                wf.createRerunItem(
                  title,
                  withFeatureName(featureName, subtitle),
                  STATE_INPUT,
                  { data: newData, pendingAction, inputIndex: inputIndex + 1 },
                  {},
                  optIconPath
                )
              );
            }
          }

          // 缓存命中时追加「重新加载」item，仅当 allowReload !== false 且 query 无输入或匹配时展示
          if (currentInput.allowReload !== false && (!query || matchQuery(query, '重新加载'))) {
            items.push(
              wf.createItem('重新加载', `清除缓存并重新获取 ${currentInput.label}`, 'reload_cache', {
                state: STATE_INPUT,
                data,
                pendingAction,
                inputIndex,
                [FIELD_RELOAD_CACHE_KEY]: resolvedCacheKey,
              }, {}, Icons.refresh)
            );
          }
        }
      } else {
        // 无 cacheKey：原有同步阻塞逻辑（向下兼容）
        try {
          let options = await currentInput.fetchOptions(query, data);

          if (query) {
            options = options.filter((opt) => matchQuery(query, opt.name, opt.description));
            if (!currentInput.disableManualInput) {
              options.unshift({ name: query, description: '手动输入', isManual: true });
            }
          }

          if (options.length === 0) {
            items.push({
              title: `未找到匹配的 ${currentInput.label}`,
              subtitle: '请尝试其他搜索词',
              valid: false,
            });
          } else {
            for (const opt of options) {
              const optValue: DictItem = opt.isManual
                ? { name: opt.name, value: opt.name, isManual: true }
                : opt;
              const optIconPath =
                (opt.icon as { path?: string } | undefined)?.path ?? feature.icon?.path;
              const newData: ContextData = { ...data, [currentInput.key]: optValue };
              const title = opt.isManual ? `手动输入: ${opt.name}` : opt.name;
              const subtitle = opt.description ?? `设置为 ${currentInput.label}`;
              const featureName = typeof feature.name === 'function' ? feature.name(newData) : feature.name;
              const featureDescription =
                typeof feature.description === 'function' ? feature.description(newData) : feature.description;

              if (isEffectivelyLastInput(newData) && currentInput.nextState) {
                // 选中末项后先开一层菜单，不直接执行
                items.push(
                  wf.createRerunItem(title, withFeatureName(featureName, subtitle), currentInput.nextState, {
                    data: newData,
                    pendingAction,
                  }, {}, optIconPath)
                );
              } else if (isEffectivelyLastInput(newData)) {
                items.push(
                  wf.createItem(title, bracketFeatureName(featureName, subtitle), feature.action, {
                    data: newData,
                    historyTitle: `${featureName}`,
                    historySubtitle: featureDescription,
                    recordHistory: feature.recordHistory !== false,
                  }, {}, optIconPath)
                );
              } else {
                items.push(
                  wf.createRerunItem(
                    title,
                    withFeatureName(featureName, subtitle),
                    STATE_INPUT,
                    { data: newData, pendingAction, inputIndex: inputIndex + 1 },
                    {},
                    optIconPath
                  )
                );
              }
            }
          }
        } catch (err) {
          items.push(
            wf.createRerunItem(
              '加载失败，点击重试',
              (err as Error).message,
              STATE_INPUT,
              { data, pendingAction, inputIndex },
              {},
              featureIconPath
            )
          );
        }
      }
    } else {
      // 纯手动输入模式
      const featureIconPath = feature.icon?.path;
      if (query) {
        const newData: ContextData = {
          ...data,
          [currentInput.key]: { name: query, value: query, isManual: true },
        };
        const featureName = typeof feature.name === 'function' ? feature.name(newData) : feature.name;
        const featureDescription =
          typeof feature.description === 'function' ? feature.description(newData) : feature.description;

        const preview = currentInput.previewValue?.(query);
        const confirmTitle = preview
          ? `确认输入: ${preview}`
          : `确认输入: ${query}`;

        if (isEffectivelyLastInput(newData)) {
          items.push(
            wf.createItem(confirmTitle, `配置完成，按回车直接执行 [${featureName}]`, feature.action, {
              data: newData,
              historyTitle: `${featureName}`,
              historySubtitle: featureDescription,
              recordHistory: feature.recordHistory !== false,
            }, {}, featureIconPath)
          );
        } else {
          const nextInput = feature.requiredInputs![inputIndex + 1]!;
          items.push(
            wf.createRerunItem(
              confirmTitle,
              `继续配置 ${featureName} (下一步: 输入${nextInput.label})`,
              STATE_INPUT,
              { data: newData, pendingAction, inputIndex: inputIndex + 1 },
              {},
              featureIconPath
            )
          );
        }
      } else {
        items.push({
          title: `请输入 ${currentInput.label}`,
          subtitle: currentInput.placeholder ?? '在搜索框中输入内容后按回车',
          icon: featureIconPath ? { path: featureIconPath } : undefined,
          valid: false,
        });
      }
    }

    // 上一步：inputIndex > 0 时展示，清除从上一步起收集的 data key，回退重新选择
    if (inputIndex > 0) {
      const prevIndex = inputIndex - 1;
      const keysToRemove = feature.requiredInputs!.slice(prevIndex).map((inp) => inp.key);
      const prevData = { ...data };
      for (const k of keysToRemove) delete prevData[k];
      const prevInput = feature.requiredInputs![prevIndex]!;
      items.push(
        wf.createRerunItem(
          `上一步: ${prevInput.label}`,
          `重新选择「${prevInput.label}」`,
          STATE_INPUT,
          { data: prevData, pendingAction, inputIndex: prevIndex },
          {},
          Icons.back
        )
      );
    }

    items.push(wf.createRerunItem('返回', '返回主菜单', DEFAULT_STATE, { data }, {}, Icons.back));
    return items;
  });

  /**
   * 状态：二级动作菜单 (action_menu)
   * 选中一级列表里的一条记录后，由 feature.menu 把「能对它做的事」平铺出来，
   * 一级列表上不再分散快捷键。搜索词仍可过滤菜单项。
   */
  app.onState(STATE_ACTION_MENU, async (context, wf) => {
    const data = context.data ?? {};
    const query = context.query ?? '';
    const pendingAction = context.pendingAction;
    const feature = features.find((f) => f.id === pendingAction);

    if (!feature || typeof feature.menu !== 'function') {
      return [wf.createRerunItem('菜单不可用', '返回主菜单', DEFAULT_STATE, {data})];
    }

    let spec: MenuSpec;
    try {
      spec = await feature.menu(data);
    } catch (err) {
      return [
        wf.createRerunItem(
          '菜单加载失败',
          (err as Error).message,
          DEFAULT_STATE,
          {data},
          {},
          Icons.workflow
        ),
      ];
    }

    const menuIconPath = spec.icon?.path ?? feature.icon?.path;
    const items: AlfredItem[] = [];

    for (const act of spec.items) {
      if (query && !matchQuery(query, act.title, act.subtitle ?? spec.subtitle)) continue;
      items.push(
        wf.createItem(
          act.title,
          act.subtitle ?? spec.subtitle ?? '',
          act.action,
          {
            data,
            pendingAction,
            // 执行完停在菜单上：下次唤起 Alfred 还是这一屏
            state: STATE_ACTION_MENU,
            retainState: true,
            ...(act.payload ?? {}),
            historyTitle: `${spec.title ?? ''} ${act.title}`.trim(),
            historySubtitle: spec.subtitle,
            recordHistory: false,
          },
          {},
          act.icon?.path ?? menuIconPath
        )
      );
    }

    if (items.length === 0) {
      items.push({ title: '没有匹配的动作', subtitle: '换个关键词，或返回列表', valid: false });
    }

    const lastInputIndex = Math.max(0, (feature.requiredInputs?.length ?? 1) - 1);
    items.push(
      wf.createRerunItem(
        '返回列表',
        spec.title ? `${spec.title} · 重新选择` : '重新选择',
        STATE_INPUT,
        { data, pendingAction, inputIndex: lastInputIndex },
        {},
        Icons.back
      )
    );
    items.push(
      wf.createRerunItem('返回主菜单', '回到首页', DEFAULT_STATE, { data }, {}, Icons.back)
    );

    return items;
  });

  /**
   * 状态：工作区管理 (workspace_manage)
   * 展示所有已保存的工作区快照，支持加载和删除
   */
  app.onState(STATE_WORKSPACE_MANAGE, async (context, wf) => {
    const query = context.query ?? '';
    const items: AlfredItem[] = [];
    const workspaces = await WorkspaceManager.getAll();

    // 保存当前上下文为新工作区入口（有上下文数据时才展示）
    const currentData = context.data ?? {};
    const hasData = Object.keys(currentData).filter((k) => !k.startsWith('_')).length > 0;
    if (hasData && matchQuery(query, '保存', '新建', '当前上下文')) {
      const suggestedName = WorkspaceManagerClass.suggestName(currentData);
      items.push(
        wf.createRerunItem(
          '将当前上下文保存为工作区...',
          `当前: ${suggestedName}  (点击进入命名)`,
          STATE_WORKSPACE_SAVE,
          { data: currentData },
          {},
          Icons.workspace
        )
      );
    }

    if (workspaces.length === 0) {
      items.push({
        title: '暂无保存的工作区',
        subtitle: '选择上方「保存当前上下文」来创建第一个工作区',
        valid: false,
        icon: icon('workspace'),
      });
    } else {
      for (const ws of workspaces) {
        const contextSummary = WorkspaceManagerClass.suggestName(ws.data);
        const usageText = ws.usageCount > 0 ? `用了 ${ws.usageCount} 次` : '未使用过';
        const title = stripEmoji(ws.name);
        const subtitle = `${contextSummary}  ·  ${usageText}`;

        if (!matchQuery(query, ws.name, contextSummary)) continue;

        items.push(
          wf.createItem(
            title,
            subtitle,
            'load_workspace',
            { workspaceId: ws.id, data: ws.data },
            {
              alt: {
                subtitle: '删除此工作区',
                action: 'delete_workspace',
                payload: { workspaceId: ws.id, returnState: STATE_WORKSPACE_MANAGE, data: currentData },
              },
            },
            Icons.workspace
          )
        );
      }
    }

    items.push(wf.createRerunItem('返回', '返回主菜单', DEFAULT_STATE, { data: currentData }, {}, Icons.back));
    return items;
  });

  /**
   * 状态：命名并保存工作区 (workspace_save)
   * 用户在搜索框输入工作区名称后回车保存
   */
  app.onState(STATE_WORKSPACE_SAVE, async (context, wf) => {
    const query = context.query ?? '';
    const data = context.data ?? {};
    const items: AlfredItem[] = [];
    const suggestedName = WorkspaceManagerClass.suggestName(data);

    if (query) {
      // 用户已输入名称，展示确认保存选项
      items.push(
        wf.createItem(
          `保存为「${query}」`,
          `将当前上下文快照保存为工作区: ${suggestedName}`,
          'save_workspace',
          { workspaceName: query, data },
          {},
          Icons.workspace
        )
      );

      // 检查是否有同名工作区，给出覆盖提示
      const existing = (await WorkspaceManager.getAll()).find((w) => w.name === query);
      if (existing) {
        items.push({
          title: `已存在同名工作区「${query}」`,
          subtitle: '回车将覆盖原有内容',
          valid: false,
          icon: icon('workspace'),
        });
      }
    } else {
      // 等待用户输入名称
      items.push({
        title: `请输入工作区名称`,
        subtitle: `建议名称: ${suggestedName}  (在搜索框输入后回车保存)`,
        valid: false,
        icon: icon('workspace'),
      });

      // 快速使用建议名称保存
      items.push(
        wf.createItem(
          `使用建议名称「${suggestedName}」保存`,
          '直接回车以建议名称保存工作区',
          'save_workspace',
          { workspaceName: suggestedName, data },
          {},
          Icons.workspace
        )
      );
    }

    items.push(wf.createRerunItem('返回', '返回工作区列表', STATE_WORKSPACE_MANAGE, { data }, {}, Icons.workspace));
    return items;
  });

    // ─── login_env_select：base 环境登录二级菜单 ─────────────────────────────────

  app.onState(STATE_LOGIN_ENV_SELECT, async (context, wf) => {
    const data = context.data ?? {};
    const query = context.query ?? '';
    const tenant = data['tenant'] as import('../types').DictItem | undefined;
    const tenantLabel = tenant?.name ?? '未选择租户';

    const envOptions = [
      { key: 'test_trunk', label: '测试主干登录', description: 'Test 环境 - 主干泳道' },
      { key: 'st',         label: 'ST 登录',     description: 'ST (预发) 环境' },
      { key: 'prod',       label: 'Prod 登录',   description: '线上生产环境' },
    ];

    const items: AlfredItem[] = envOptions
      .filter(({ label, description }) => matchQuery(query, label, description))
      .map(({ key, label, description }) =>
        wf.createItem(label, description, 'exec_login_env', {
          data: { ...data, [FIELD_LOGIN_ENV_KEY]: { name: key, value: key } },
          historyTitle: label,
          historySubtitle: `租户: ${tenantLabel}`,
          recordHistory: true,
        }, {}, Icons.login)
      );

    items.push(wf.createRerunItem('返回', `租户: ${tenantLabel}`, DEFAULT_STATE, { data }, {}, Icons.back));
    return items;
  });

  // ─── 查看上下文 ────────────────────────────────────────────────────────────────

  app.onState(STATE_CONTEXT_VIEW, async (context, wf) => {
    const data = context.data ?? {};
    const query = context.query ?? '';
    const items: AlfredItem[] = [];

    const entries = Object.entries(data);

    if (entries.length === 0) {
      items.push({ title: '上下文为空', subtitle: '当前没有任何上下文数据', valid: false });
    } else {
      // 普通字段（非 _ 开头）排前，内部字段排后
      const sorted = [...entries].sort(([a], [b]) => {
        const aHidden = a.startsWith('_');
        const bHidden = b.startsWith('_');
        if (aHidden !== bHidden) return aHidden ? 1 : -1;
        return a.localeCompare(b);
      });

      for (const [key, value] of sorted) {
        let title: string;
        let subtitle: string;
        let copyValue: string;

        if (value && typeof value === 'object' && 'name'in value) {
          const item = value as DictItem;
          title = `${key}: ${item.name}`;
          subtitle = item.value !== item.name ? `value: ${item.value}` : (item.value ?? '');
          copyValue = item.value ?? '';
        } else if (typeof value === 'string') {
          title = key;
          subtitle = value;
          copyValue = value;
        } else {
          const json = JSON.stringify(value);
          title = key;
          subtitle = json;
          copyValue = json;
        }

        if (!query || matchQuery(query, title, subtitle)) {
          items.push(wf.createItem(title, subtitle, 'copy_value', {
            copyValue,
            copyName: key,
          }));
        }
      }
    }

    items.push(wf.createRerunItem('返回', '返回管理中心', STATE_MANAGE, { data }, {}, Icons.back));
    return items;
  });

  // ─── 环境嗅探进度页 ────────────────────────────────────────────────────────────
  app.onState(STATE_SENSING_PROGRESS, async (context, wf) => {
    const data = (context.data ?? {}) as ContextData;

    // 并行获取：最新快照（检测是否正在解析）+ 有效期内的聚合上下文
    const [latestSnapshot, aggregatedContexts] = await Promise.all([
      getLatestSnapshotAny('clipboard'),
      getAggregatedContexts('clipboard'),
    ]);

    const isParsingNow = latestSnapshot && latestSnapshot.overallStatus !== 'done';

    // 最新剪切板正在解析中：始终展示 loading，不展示之前层级的旧数据
    if (isParsingNow) {
      const spinner = SPINNERS[Math.floor(Date.now() / 300) % SPINNERS.length];
      return {
        rerun: RERUN_INTERVAL_PROGRESS,
        items: [
          {
            title: `${spinner} 环境解析中...`,
            subtitle: (latestSnapshot!.contentPreview ?? '正在识别剪切板内容，请稍候...') + '回车返回主页',
            arg: wf.createItem('', '', 'rerun', { nextState: DEFAULT_STATE, data }).arg,
            icon: { path: Icons.context },
            valid: true,
          } as AlfredItem,
        ],
      };
    }

    const flatContexts = expandContexts(aggregatedContexts);

    // 解析完成但无有效结果
    if (flatContexts.length === 0) {
      return [
        wf.createRerunItem('未检测到有效上下文', '剪切板内容未识别到有效字段', DEFAULT_STATE, { data }, {}, Icons.context),
        wf.createRerunItem('返回主页', '返回', DEFAULT_STATE, { data }, {}, Icons.back),
      ];
    }

    const items: AlfredItem[] = [];

    // 逐项展示聚合结果，点击即注入当前上下文并刷新列表
    for (const ctx of flatContexts) {
      const existingItem = data[ctx.key] as DictItem | undefined;
      const isSameValue = existingItem ? existingItem.value === ctx.value : false;
      const isDiffValue = !!existingItem && !isSameValue;

      if (isSameValue) {
        // 已注入且值相同：展示状态，Enter 停留在当前页
        items.push({
          title: ` ${ctx.label}: ${ctx.name}`,
          subtitle: `已设置  置信度 ${Math.round(ctx.confidence * 100)}%`,
          arg: wf.createItem('', '', 'rerun', { nextState: STATE_SENSING_PROGRESS, data }).arg,
          icon: { path: Icons.context },
          valid: true,
        } as AlfredItem);
      } else {
        // 未设置 or 已有但值不同：点击注入并刷新列表
        const injectedData = { ...data, [ctx.key]: { name: ctx.name, value: ctx.value } as DictItem };
        const subtitle = isDiffValue
          ? `当前已设置: ${existingItem!.name}  置信度 ${Math.round(ctx.confidence * 100)}%  回车覆盖`
          : `置信度 ${Math.round(ctx.confidence * 100)}%  回车注入`;
        items.push(wf.createItem(
          isDiffValue ? `~ ${ctx.label}: ${ctx.name}` : `+ ${ctx.label}: ${ctx.name}`,
          subtitle,
          'inject_sensing_item',
          { data: injectedData },
          {},
          Icons.context
        ));
      }
    }

    // 展示 showInSensing 的 feature：requiredKeys 全部命中嗅探结果时直接入口
    for (const feature of features) {
      if (!feature.showInSensing) continue;
      if (feature.requiredKeys.length === 0) continue;
      const allKeysPresent = feature.requiredKeys.every(key => flatContexts.some(ctx => ctx.key === key));
      if (!allKeysPresent) continue;

      // 将嗅探命中的 requiredKeys 注入 data
      const injectedData: ContextData = { ...data };
      for (const key of feature.requiredKeys) {
        const match = flatContexts.find(ctx => ctx.key === key);
        if (match) injectedData[key] = { name: match.name, value: match.value } as DictItem;
      }

      // 通过 condition 检查（用注入后的 data）
      if (typeof feature.condition === 'function' && !feature.condition(injectedData)) continue;

      const featureName = typeof feature.name === 'function' ? feature.name(injectedData) : feature.name;
      const featureDescription = typeof feature.description === 'function' ? feature.description(injectedData) : feature.description;

      if (feature.requiredInputs && feature.requiredInputs.length > 0) {
        items.push(wf.createRerunItem(
          featureName,
          featureDescription,
          STATE_INPUT,
          { data: injectedData, pendingAction: feature.id, inputIndex: 0 },
          {},
          feature.icon?.path,
        ));
      } else {
        const sensingMods: Record<string, any> = {};
        if (feature.altMod) {
          sensingMods.alt = {
            subtitle: feature.altMod.subtitle,
            action: feature.action,
            payload: {
              data: { ...injectedData, ...feature.altMod.dataOverride },
              historyTitle: featureName,
              historySubtitle: featureDescription,
            },
          };
        }
        items.push(wf.createItem(
          featureName,
          featureDescription,
          feature.action,
          { data: injectedData },
          sensingMods,
          feature.icon?.path,
        ));
      }
    }

    items.push(wf.createRerunItem('返回主页', '返回', DEFAULT_STATE, { data }, {}, Icons.back));
    return items;
  });

  // ─── shepherd_result：Shepherd 接口查询结果展示 ───────────────────────────────

  app.onState(STATE_SHEPHERD_RESULT, async (context, wf) => {
    const data = context.data ?? {};
    const route = (data['route'] as DictItem | undefined)?.value ?? '';
    const cacheKey = (context[FIELD_QUERY_CACHE_KEY] as string | undefined) ?? `shepherd:route:${route}`;
    const refreshAction = (context[FIELD_QUERY_REFRESH_ACTION] as string | undefined) ?? '';
    const taskName = context[FIELD_QUERY_TASK_NAME] as string | undefined;

    interface ShepherdResult {
      apiId: number; apiGroupId: number; apiGroupName: string; apiName: string;
      description: string; requestPath: string; serviceName: string; methodName: string; exactMatch: boolean;
    }

    const results = await CacheManager.get<ShepherdResult[]>(cacheKey);

    if (results === null) {
      if (cacheKey && taskName) {
        await startWithCacheCheck(wf, context, {
          taskName, cacheKey, resultState: STATE_SHEPHERD_RESULT, refreshAction,
        });
      }
      return makeLoadingOutput('正在查询 Shepherd 接口...', route);
    }

    const items: AlfredItem[] = [];

    if (results.length === 0) {
      items.push({ title: '未找到匹配接口', subtitle: `route: ${route}`, valid: false } as AlfredItem);
    } else {
      for (const r of results) {
        const interfaceRef = `${r.serviceName}#${r.methodName}`;
        const shepherdUrl = `https://shepherd.mws-test.sankuai.com/api-detail?api_group_name=${encodeURIComponent(r.apiGroupName)}&api_group_id=${r.apiGroupId}&api_name=${encodeURIComponent(r.apiName)}&api_id=${r.apiId}&group_tab=api-manage`;
        const title = r.exactMatch ? ` ${r.apiName}` : r.apiName;
        const subtitle = r.exactMatch ? (r.description || route) : `${r.requestPath}  ${r.description || ''}`.trim();
        items.push(wf.createItem(
          title,
          subtitle,
          'copy_value',
          { copyValue: interfaceRef, copyName: r.apiName },
          { cmd: { subtitle: `打开 Shepherd: ${r.apiName}`, action: 'open_url', payload: { url: shepherdUrl } } },
          Icons.search,
        ));
      }
    }

    items.push(wf.createItem(
      '重新加载',
      '清除缓存并重新从 Shepherd 查询',
      'reload_cache',
      {
        state: context.state,
        data,
        [FIELD_RELOAD_CACHE_KEY]: cacheKey,
        [FIELD_QUERY_CACHE_KEY]: cacheKey,
        [FIELD_QUERY_REFRESH_ACTION]: refreshAction,
        [FIELD_QUERY_TASK_NAME]: taskName,
      },
      {},
      Icons.refresh,
    ));

    items.push(wf.createRerunItem('返回', route, DEFAULT_STATE, { data }, {}, Icons.back));
    return items;
  });

  // ─── shepherd_search：Shepherd 接口全量搜索结果展示 ───────────────────────────

  const SHEPHERD_SEARCH_MAX_DISPLAY = 50;

  app.onState(STATE_SHEPHERD_SEARCH, async (context, wf) => {
    const query = context.query ?? '';
    const data = context.data ?? {};
    const cacheKey = (context[FIELD_QUERY_CACHE_KEY] as string | undefined) ?? 'shepherd:all_apis';
    const refreshAction = (context[FIELD_QUERY_REFRESH_ACTION] as string | undefined) ?? '';
    const taskName = context[FIELD_QUERY_TASK_NAME] as string | undefined;

    interface ShepherdApiItem {
      id: number; name: string; path: string; description: string; apiGroupId: number; apiGroupName: string;
    }

    const allApis = await CacheManager.get<ShepherdApiItem[]>(cacheKey);

    if (allApis === null) {
      if (cacheKey && taskName) {
        await startWithCacheCheck(wf, context, {
          taskName, cacheKey, resultState: STATE_SHEPHERD_SEARCH, refreshAction,
        });
      }
      return makeLoadingOutput('正在加载 Shepherd 接口列表...', '首次加载需要一段时间');
    }

    const items: AlfredItem[] = [];

    const filtered = query
      ? allApis.filter(api => matchQuery(query, api.name, api.description, api.path, api.apiGroupName))
      : allApis.slice(0, SHEPHERD_SEARCH_MAX_DISPLAY);

    if (filtered.length === 0) {
      items.push({ title: '未找到匹配接口', subtitle: `共 ${allApis.length} 个接口，尝试换个关键词`, valid: false } as AlfredItem);
    } else {
      for (const api of filtered) {
        const shepherdUrl = `https://shepherd.mws-test.sankuai.com/api-detail?api_group_name=${encodeURIComponent(api.apiGroupName)}&api_group_id=${api.apiGroupId}&api_name=${encodeURIComponent(api.name)}&api_id=${api.id}&group_tab=api-manage`;
        const subtitle = [api.path, api.description, api.apiGroupName].filter(Boolean).join('  ');
        items.push(wf.createItem(
          api.name,
          subtitle,
          'shepherd_copy_ref_action',
          { apiGroupName: api.apiGroupName, apiName: api.name },
          { cmd: { subtitle: `打开 Shepherd: ${api.name}`, action: 'open_url', payload: { url: shepherdUrl } } },
          Icons.search,
        ));
      }
      if (!query && allApis.length > SHEPHERD_SEARCH_MAX_DISPLAY) {
        items.push({ title: `... 共 ${allApis.length} 个接口，输入关键词搜索`, subtitle: '支持拼音、多关键词空格交集', valid: false } as AlfredItem);
      }
    }

    items.push(wf.createItem(
      '重新加载',
      `当前共缓存 ${allApis.length} 个接口，重新从 Shepherd 全量拉取`,
      'reload_cache',
      {
        state: context.state,
        data,
        [FIELD_RELOAD_CACHE_KEY]: cacheKey,
        [FIELD_QUERY_CACHE_KEY]: cacheKey,
        [FIELD_QUERY_REFRESH_ACTION]: refreshAction,
        [FIELD_QUERY_TASK_NAME]: taskName,
      },
      {},
      Icons.refresh,
    ));

    items.push(wf.createRerunItem('返回', '返回主菜单', DEFAULT_STATE, { data }, {}, Icons.back));
    return items;
  });

}
