import {execSync} from 'child_process';
import PluginManager from '../core/PluginManager';
import {http} from '../core/HttpClient';
import Logger from '../core/Logger';
import CacheManager from '../core/CacheManager';
import {copyToClipboard, openUrl, sendNotification, encodeContext} from '../core/utils';
import {icon} from '../core/icons';
import {PROXY_BASE_URL, DEFAULT_STATE, FIELD_CURRENT_DICT, FIELD_CURRENT_SELECTED, FIELD_LOGIN_ENV_KEY, LOGIN_ENV_CONFIGS, OCTO_BASE_URL, JUMPER_BASE_URL, CARGO_DEV_BASE_URL, OCTO_INVOKE_URL, TENANT_EMPOWER_APPKEY, TASK_LOGIN, TASK_LOGIN_ENV, STATE_SHEPHERD_RESULT, STATE_SHEPHERD_SEARCH, TASK_SONIC_DEPLOY, TASK_SAPP_LOGIN, FIELD_SONIC_MACHINE, FIELD_SONIC_PROJECT_ROOT, FIELD_SONIC_MODULE} from './constants';
import SonicConfigManager from '../core/SonicConfigManager';
import {createPersistentQueryHandler} from '../core/persistentQuery';
import {iGet} from '../core/internalHttp';
import {resolveQueryDatetime} from '../core/timeUtils';
import dictService, {DictService} from '../services/dictService';
import type {ContextData, DictItem, Feature} from '../types';

export {PROXY_BASE_URL};

/**
 * 构造泳道选择 fetchOptions：空选项 + 当前上下文泳道（如有）
 * @param emptyLabel   空选项名称，如"不过滤（全部消息）"
 * @param emptyDesc    空选项描述
 * @param swimlaneDesc 有泳道时的选项描述，接收 code 参数
 */
function buildSwimlaneOptions(
  emptyLabel: string,
  emptyDesc: string,
  swimlaneDesc: (code: string) => string
): (_query: string, contextData: ContextData) => Promise<DictItem[]> {
  return async (_query, contextData) => {
    const swimlane = contextData['swimlane'] as DictItem | undefined;
    const options: DictItem[] = [{ name: emptyLabel, value: '', description: emptyDesc }];
    if (swimlane?.value || swimlane?.name) {
      const code = swimlane.value ?? swimlane.name;
      options.push({ name: `当前泳道: ${swimlane.name}`, value: code, description: swimlaneDesc(code) });
    }
    return options;
  };
}

/**
 * 功能矩阵配置
 *
 * - id:            唯一标识
 * - name:          功能名称（支持动态函数）
 * - description:   功能描述（支持动态函数）
 * - requiredKeys:  依赖的字典上下文 key 列表
 * - action:        对应执行动作名称（在 handlers/actions.ts 中注册）
 * - type:          split_by_dict 表示对所有已选字典项各生成一个条目
 */
const builtInFeatures: Feature[] = [
  // ─── 星火 App 启动（spark CLI：~/.local/bin/spark）───────────────────────────
  // 交互：选包（test/prod）→ 选环境（test/st/prod）→（test 时选泳道，上下文泳道预选）
  // DevTools 恒开；-u URL 覆盖走终端
  {
    id: 'spark_launch',
    label: '✨ 启动星火',
    name: '✨ 启动星火',
    description: '启动牵牛花星火 App',
    requiredKeys: [],
    icon: icon('spark'),
    recordHistory: false,
    requiredInputs: [
      {
        key: 'spark_app',
        label: 'App 包',
        placeholder: 'test / prod',
        fetchOptions: async () => [
          { name: '牵牛花星火(test)', value: 'test', description: 'test 包' },
          { name: '牵牛花星火', value: 'prod', description: '生产包' },
        ],
      },
      {
        key: 'spark_env',
        label: '环境',
        placeholder: 'test / st / prod',
        fetchOptions: async (_query, contextData) => {
          const ctxLane = contextData['swimlane'] as DictItem | undefined;
          return [
            // test + 上下文有泳道：描述里回显将使用的泳道（autoValue 直达执行）
            { name: 'test', value: 'test', description: ctxLane?.value ? `测试环境 → 泳道: ${ctxLane.name}` : '测试环境（选泳道）' },
            { name: 'st', value: 'st', description: 'ST 预发' },
            { name: 'prod', value: 'prod', description: '生产环境' },
          ];
        },
      },
      {
        key: 'spark_lane',
        label: '泳道',
        placeholder: '选择泳道，或输入泳道 code',
        // 非 test 环境跳过——选 st/prod 后直接执行
        skipIf: (data) => (data['spark_env'] as DictItem | undefined)?.value !== 'test',
        // 上下文有泳道：自动取值（上一步的选项将直接渲染为可执行，无额外回车）
        autoValue: (data) => (data['swimlane'] as DictItem | undefined)?.value
          ? (data['swimlane'] as DictItem)
          : undefined,
        // 无上下文泳道：进本地泳道字典全量选择
        fetchOptions: async () => {
          const lanes = await dictService.getDictionaryItems('swimlane') ?? [];
          const options: DictItem[] = lanes.map((l) => ({
            name: l.name, value: l.value,
          }));
          options.push({ name: '测试主干（不指定泳道）', value: '' });
          return options;
        },
      },
    ],
    action: 'spark_launch_action',
    actionHandler: async (context) => {
      const app = (context.data['spark_app'] as DictItem | undefined)?.value ?? 'test';
      const env = (context.data['spark_env'] as DictItem | undefined)?.value ?? 'test';
      // 泳道优先取输入步收集值；直接执行路径（未过 input_state 的 autoValue 注入）回退上下文泳道
      const lane = (context.data['spark_lane'] as DictItem | undefined)?.value
        ?? ((context.data['swimlane'] as DictItem | undefined)?.value ?? '');

      const args = ['-a', app, '-e', env];
      if (env === 'test' && lane) args.push('-l', lane);

      const label = `包=${app} 环境=${env}${lane ? ` 泳道=${lane}` : ''}`;
      try {
        const { stdout } = await new Promise<{ stdout: string }>((resolve, reject) => {
          const { execFile } = require('child_process') as typeof import('child_process');
          // Alfred 的 Run Script 环境 PATH 不含 ~/.local/bin，必须绝对路径
          execFile('/Users/liucheng/.local/bin/spark', args, { timeout: 30_000 }, (err, out) => err ? reject(err) : resolve({ stdout: String(out) }));
        });
        Logger.info(`spark 启动成功: ${label}`, { stdout: stdout.slice(0, 200) });
      } catch (err) {
        const message = (err as Error).message || String(err);
        Logger.error(`spark 启动失败: ${label}`, null, { message: message.slice(0, 200) });
      }
    },
  },

  // ─── S App 免密登录（pcli qnh tenant switch：绑定 mis→租户→签 etoken→sso-dx URI→Bark 推 iPhone）───
  // 交互同租户登录：requiredKeys 依赖上下文租户；耗时全链走后台任务，CLI stdout 逐行喂阶段进度
  {
    id: 'sapp_free_login',
    label: '📱 S App 免密登录',
    name: '📱 S App 免密登录',
    description: (data: ContextData) => {
      const tenant = data['tenant'] as DictItem | undefined;
      return tenant?.value ? `免密登录 ${tenant.name}` : '选租户免密登录';
    },
    requiredKeys: ['tenant'],
    showAlways: true,
    icon: icon('spark'),
    recordHistory: false,
    action: 'sapp_free_login',
    actionHandler: async (context, wf) => {
      await wf.startTask(TASK_SAPP_LOGIN, context);
    },
  },

  {
    id: 'tenant_swimlane_login',
    name: '🚀租户泳道登录',
    description: '',
    requiredKeys: ['tenant', 'swimlane'],
    action: 'login',
    icon: icon('login'),
    actionHandler: async (context, wf) => {
      await wf.startTask(TASK_LOGIN, context);
    },
  },
  {
    id: 'tenant_base_login',
    name: '🔐 租户 base 登录',
    description: '选择环境（测试主干 / ST / Prod）登录',
    requiredKeys: ['tenant'],
    showAlways: true,
    action: 'login_env',
    icon: icon('login'),
    requiredInputs: [
      {
        key: FIELD_LOGIN_ENV_KEY,
        label: '登录环境',
        placeholder: '请选择登录环境',
        disableManualInput: true,
        fetchOptions: async (): Promise<DictItem[]> =>
          Object.entries(LOGIN_ENV_CONFIGS).map(([key, conf]) => ({
            name: conf.label,
            value: key,
          })),
      },
    ],
    actionHandler: async (context, wf) => {
      await wf.startTask(TASK_LOGIN_ENV, context);
    },
  },
  {
    id: 'jump_qnh_management',
    name: '🌐 牵牛花M端跳转',
    description: '',
    requiredKeys: ['swimlane'],
    action: 'jump_qnh_management',
    type: 'open_url',
    urlTemplate: (data: ContextData) =>
      `https://${(data['swimlane'] as DictItem).value}-sl-management.shangou.test.meituan.com/`,
    icon: icon('search'),
  },
  {
    id: 'jump_qnh',
    name: '🌐 牵牛花跳转',
    description: '',
    requiredKeys: ['swimlane'],
    action: 'jump_qnh',
    type: 'open_url',
    urlTemplate: (data: ContextData) =>
      `https://${(data['swimlane'] as DictItem).value}-sl-qnh.shangou.test.meituan.com/`,
    icon: icon('search'),
  },
  {
    id: 'copy_dict_value',
    label: '📋 复制字典值',
    icon: icon('cache'),
    name: (data: ContextData) =>
      `📋 复制 ${(data[FIELD_CURRENT_DICT] as DictItem | undefined)?.name ?? ''}: ${(data[FIELD_CURRENT_SELECTED] as DictItem | undefined)?.name ?? ''}`,
    description: (data: ContextData) =>
      `将 ${(data[FIELD_CURRENT_DICT] as DictItem | undefined)?.name ?? ''} [${(data[FIELD_CURRENT_SELECTED] as DictItem | undefined)?.name ?? ''}] 复制到剪切板`,
    requiredKeys: [],
    action: 'copy_to_clipboard',
    type: 'split_by_dict',
    recordHistory: false,
  },
  {
    id: 'view_swimlane_machines',
    name: '🖥️ 泳道机器查看',
    description: '查看当前泳道下的机器状态',
    requiredKeys: ['swimlane'],
    icon: icon('task'),
    condition: (data: ContextData) => {
      const swimlane = data['swimlane'] as DictItem | undefined;
      Logger.info('当前泳道信息', swimlane as object ?? {});
      return !!(swimlane?.description);
    },
    requiredInputs: [
      {
        key: 'machine',
        label: '机器',
        placeholder: '请选择机器',
        disableManualInput: true,
        cacheKey: (contextData: ContextData) => {
          const swimlane = contextData['swimlane'] as DictItem | undefined;
          return `swimlane_machines:${swimlane?.description ?? ''}`;
        },
        cacheTtl: 60 * 1000,
        fetchOptions: async (_query: string, contextData: ContextData): Promise<DictItem[]> => {
          const swimlane = contextData['swimlane'] as DictItem;
          const stackUuid = swimlane.description ?? '';
          try {
            const proxyDest = `${CARGO_DEV_BASE_URL}/stack?type=runners_octo_status&stack_uuid=${stackUuid}`;
            const response = await http.proxy<{ data?: Record<string, MachineInfo> }>('GET', proxyDest);
            Logger.info('接口响应', response as object);
            if (response?.data) {
              const machines = Object.values(response.data);
              machines.sort((a, b) => (a.appkey ?? '').localeCompare(b.appkey ?? ''));
              return machines.map((m) => ({
                name: m.appkey ?? '',
                description: `IP: ${m.ip} | 状态: ${m.status} | 节点: ${m.nodeStatus}${m.errMsg ? ' | 错误: ' + m.errMsg : ''}`,
                value: m as unknown as string,
              }));
            }
            return [];
          } catch {
            return [];
          }
        },
      },
    ],
    action: 'view_swimlane_machines_action',
    type: 'open_url',
    urlTemplate: (data: ContextData) => {
      const machine = (data['machine'] as DictItem & { value: MachineInfo }).value;
      return `${JUMPER_BASE_URL}?hostIp=${machine.ip}`;
    },
  },
  {
    id: 'view_appkey_machines',
    name: () => `🖥️ appkey 机器列表`,
    description: (data: ContextData) => {
      const appkey = data['appkey'] as DictItem | undefined;
      return `${appkey ? ` ${appkey.name}` : ''}`;
    },
    requiredKeys: ['appkey'],
    icon: icon('task'),
    requiredInputs: [
      {
        key: 'appkey_node',
        label: '服务节点',
        placeholder: '请选择节点',
        disableManualInput: true,
        cacheKey: (contextData: ContextData) => {
          const appkey = contextData['appkey'] as DictItem | undefined;
          const appkeyValue = appkey?.value ?? appkey?.name ?? '';
          const swimlane = contextData['swimlane'] as DictItem | undefined;
          const swimlaneValue = swimlane?.value ?? swimlane?.name ?? '';
          return `appkey_nodes:${appkeyValue}:test:${swimlaneValue}`;
        },
        cacheTtl: 60 * 1000,
        fetchOptions: async (_query: string, contextData: ContextData): Promise<DictItem[]> => {
          const appkey = contextData['appkey'] as DictItem;
          const appkeyValue = appkey.value ?? appkey.name;
          const ctxSwimlane = (contextData['swimlane'] as DictItem | undefined)?.value
            ?? (contextData['swimlane'] as DictItem | undefined)?.name
            ?? '';
          try {
            const proxyDest = `${OCTO_BASE_URL}/api/octo/v2/thriftcheck/serverNodes?appkey=${appkeyValue}&env=test`;
            const response = await http.proxy<OctoServerNodesResponse>('GET', proxyDest);
            Logger.info('appkey 机器列表响应', response as object);
            if (response?.success && Array.isArray(response.data)) {
              const toItem = (node: OctoServerNode, hit: boolean): DictItem => {
                const statusText = node.status === 0 ? '正常' : `异常(${node.status})`;
                const swimlaneText = node.swimlane || 'default';
                return {
                  name: hit ? `★ ${node.ip} | ${swimlaneText}` : `${node.ip} | ${swimlaneText}`,
                  description: hit ? `⬆ 当前泳道  状态: ${statusText}` : `状态: ${statusText}`,
                  value: node as unknown as string,
                };
              };
              const matched = response.data.filter((n) => ctxSwimlane && n.swimlane === ctxSwimlane);
              const others  = response.data.filter((n) => !ctxSwimlane || n.swimlane !== ctxSwimlane);
              return [
                ...matched.map((n) => toItem(n, true)),
                ...others.map((n) => toItem(n, false)),
              ];
            }
            return [];
          } catch {
            return [];
          }
        },
      },
      {
        key: 'appkey_node_action',
        label: '操作',
        placeholder: '请选择要执行的操作',
        disableManualInput: true,
        fetchOptions: async (): Promise<DictItem[]> => {
          return [
            { name: '🔗 跳转节点', value: 'jump', description: '通过 SSH 跳板机连接该节点' },
            { name: '📋 查看服务方法', value: 'view_methods', description: '查看该节点暴露的 Thrift 服务方法列表' },
          ];
        },
      },
      {
        key: 'appkey_method',
        label: '服务方法',
        placeholder: '请选择要查看的服务方法',
        disableManualInput: true,
        /** 仅在选择了「查看服务方法」时才需要此步骤 */
        skipIf: (contextData) => (contextData['appkey_node_action'] as DictItem | undefined)?.value !== 'view_methods',
        cacheKey: (contextData: ContextData) => {
          const appkey = contextData['appkey'] as DictItem | undefined;
          const node = (contextData['appkey_node'] as DictItem & { value: OctoServerNode } | undefined)?.value;
          const appkeyValue = appkey?.value ?? appkey?.name ?? '';
          return `appkey_methods:${appkeyValue}:${node?.ip ?? ''}:${node?.port ?? ''}`;
        },
        cacheTtl: 60 * 1000,
        fetchOptions: async (_query: string, contextData: ContextData): Promise<DictItem[]> => {
          const appkey = contextData['appkey'] as DictItem;
          const node = (contextData['appkey_node'] as DictItem & { value: OctoServerNode }).value;
          const appkeyValue = appkey.value ?? appkey.name;
          try {
            const proxyDest = `${OCTO_BASE_URL}/api/octo/v2/thriftcheck/serviceMethods?appkey=${appkeyValue}&host=${node.ip}&port=${node.port}&isRequestPort=false`;
            const response = await http.proxy<OctoServiceMethodsResponse>('GET', proxyDest);
            Logger.info('服务方法响应', response as object);
            if (response?.success && response.data) {
              const methods: Array<{ serviceName: string; method: string }> = [];
              for (const [svcClass, methodMap] of Object.entries(response.data)) {
                const serviceName = svcClass.split('.').pop() ?? svcClass;
                for (const methodSignature of Object.keys(methodMap as Record<string, unknown>)) {
                  const methodName = methodSignature.split('(')[0] ?? methodSignature;
                  methods.push({ serviceName, method: methodName });
                }
              }
              methods.sort((a, b) => a.method.localeCompare(b.method));
              return methods.map((m) => ({
                name: m.serviceName,
                description: m.method,
                value: `${m.serviceName}#${m.method}`,
              }));
            }
            return [];
          } catch {
            return [];
          }
        },
      },
    ],
    action: 'view_appkey_machines_action',
    actionHandler: async (context) => {
      const node = (context.data['appkey_node'] as DictItem & { value: OctoServerNode }).value;
      const action = (context.data['appkey_node_action'] as DictItem | undefined)?.value;
      const method = (context.data['appkey_method'] as DictItem | undefined)?.value;

      if (action === 'view_methods' && method) {
        // 已选方法，可扩展：复制方法名、跳转文档等
        copyToClipboard(method);
        sendNotification(`已复制方法: ${method}`, '复制成功');
      } else {
        // 默认：跳转节点
        openUrl(`${JUMPER_BASE_URL}?hostIp=${node.ip}`);
      }
    },
  },
  {
    id: 'query_tenant_poi',
    name: '🏪 查询租户门店',
    description: '查询当前租户下的门店列表',
    requiredKeys: ['tenant'],
    icon: icon('search'),
    requiredInputs: [
      {
        key: 'poi',
        label: '门店',
        placeholder: '请选择门店',
        disableManualInput: true,
        cacheKey: (contextData: ContextData) => {
          const tenant = contextData['tenant'] as DictItem | undefined;
          return `tenant_pois:${tenant?.value ?? ''}`;
        },
        cacheTtl: 24 * 60 * 60 * 1000,
        fetchOptions: async (_query: string, contextData: ContextData): Promise<DictItem[]> => {
          const tenant = contextData['tenant'] as DictItem;
          const tenantId = tenant.value ?? '';
          try {
            const response = await http.post<{ data: { return: string } }>(
              OCTO_INVOKE_URL,
              {
                params: { tenantId: parseInt(tenantId, 10), poiStatus: 1 },
                appkey: TENANT_EMPOWER_APPKEY,
                swimlane: '',
                methodKeyword: 'PoiThriftService#queryPoiInfoListByCondition',
              },
              { headers: { 'Content-Type': 'application/json;charset=UTF-8' } }
            );
            Logger.info('接口响应', response as object);
            const parsed = JSON.parse(response.data.return) as PoiResponse;
            if (parsed?.status?.code === 0 && parsed.poiList) {
              return parsed.poiList.map((poi) => ({
                name: poi.poiName,
                description: `门店ID: ${poi.poiId} | 地址: ${poi.poiAddress ?? '无'}`,
                value: poi as unknown as string,
              }));
            }
            return [];
          } catch (error) {
            Logger.error('获取租户门店列表失败', error as Error);
            return [];
          }
        },
      },
    ],
    action: 'query_tenant_poi_action',
    actionHandler: async (context) => {
      const poi = (context.data['poi'] as DictItem & { value: PoiInfo }).value;
      const poiInfo = JSON.stringify(poi, null, 2);
      copyToClipboard(poiInfo);
      sendNotification(`已复制门店: ${poi.poiName} 的信息`, '复制成功');
    },
  },
  // ─── Trace 查询 ───────────────────────────────────────────────────────────────
  {
    id: 'trace_raptor',
    name: 'Raptor 跳转',
    description: (data: ContextData) => {
      const traceId = (data['traceId'] as DictItem | undefined)?.value ?? '';
      return `测服 | ${traceId} | ⌥ 切换线上`;
    },
    requiredKeys: ['traceId'],
    showInSensing: true,
    icon: icon('search'),
    action: 'trace_raptor_action',
    altMod: {
      subtitle: '⌥ 线上 Raptor 查看调用链',
      dataOverride: { trace_env: { name: '线上', value: 'prod' } as DictItem },
    },
    actionHandler: async (context) => {
      const traceId = (context.data['traceId'] as DictItem)?.value ?? '';
      const env     = (context.data['trace_env'] as DictItem)?.value ?? 'test';
      const domain  = env === 'prod' ? 'raptor.mws.sankuai.com' : 'raptor.mws-test.sankuai.com';
      // condition 值加双引号，防止负号开头的 traceId 被解析异常
      openUrl(`https://${domain}/log/topic/view/com.sankuai.sgshopmgmt.productbiz?searchType=expert&searchGrammar=dsl&condition=${encodeURIComponent(`"${traceId}"`)}`);
    },
  },
  {
    id: 'trace_ai',
    name: 'AI 分析',
    description: (data: ContextData) => {
      const traceId = (data['traceId'] as DictItem | undefined)?.value ?? '';
      return `测服 | ${traceId} | ⌥ 切换线上`;
    },
    requiredKeys: ['traceId'],
    showInSensing: true,
    icon: icon('task'),
    action: 'trace_ai_action',
    altMod: {
      subtitle: '⌥ 线上 AI 分析链路异常',
      dataOverride: { trace_env: { name: '线上', value: 'prod' } as DictItem },
    },
    actionHandler: async (context) => {
      const traceId  = (context.data['traceId'] as DictItem)?.value ?? '';
      const env      = (context.data['trace_env'] as DictItem)?.value ?? 'test';
      const envLabel = env === 'prod' ? '线上环境' : '测试环境';
      const fullPath = `/usr/bin:/bin:/usr/sbin:/sbin:/usr/local/bin:${process.env.PATH ?? ''}`;
      const msg      = `帮我查询 logcenter trace（${envLabel}）：${traceId} 分析错误日志`;
      execSync(`autodx send --to "花椒" --text ${JSON.stringify(msg)}`, { env: { ...process.env, PATH: fullPath } });
      sendNotification('已发送给花椒，等待 AI 分析结果', `[${envLabel}] traceId: ${traceId}`);
    },
  },
  // ─── Shepherd 接口查询 ─────────────────────────────────────────────────────────
  {
    id: 'shepherd_query',
    name: (data: ContextData) => {
      const route = data['route'] as DictItem | undefined;
      return `🛣️ Shepherd 接口查询: ${route?.value ?? ''}`;
    },
    description: '查询 Shepherd 网关接口配置信息',
    requiredKeys: ['route'],
    showInSensing: true,
    icon: icon('search'),
    condition: (data: ContextData) => {
      const route = data['route'] as DictItem | undefined;
      return !!(route?.value?.startsWith('/qnh-gw'));
    },
    action: 'shepherd_query_action',
    actionHandler: createPersistentQueryHandler({
      taskName: 'shepherd_query_task',
      cacheKey: (data) => {
        const route = (data['route'] as DictItem | undefined)?.value ?? '';
        return route ? `shepherd:route:${route}` : '';
      },
      resultState: STATE_SHEPHERD_RESULT,
    }),
  },
  // ─── Shepherd 接口全量搜索 ────────────────────────────────────────────────────
  {
    id: 'shepherd_search',
    name: '🔍 Shepherd 接口搜索',
    description: '全量搜索 Shepherd 网关所有接口（输入 sh 触发）',
    requiredKeys: [],
    showWhen: { queryContains: 'sh' },
    icon: icon('search'),
    action: 'shepherd_search_action',
    actionHandler: createPersistentQueryHandler({
      taskName: 'shepherd_search_task',
      cacheKey: () => 'shepherd:all_apis',
      resultState: STATE_SHEPHERD_SEARCH,
    }),
  },
  // ─── Sonic 热部署（全自动：无表单、无项目目录选择）───────────────────────────
  //
  // 逻辑全部封装在 proxy-server /api/deploy/quick：
  //   ① Finder 路径自动检测项目根目录
  //   ② git diff 获取未提交 Java 文件
  //   ③ OCTO 查询泳道全部机器
  //   ④ 增量 javac 编译
  //   ⑤ TCP 50666 并发热部署

  {
    id: 'sonic_hot_deploy',
    name: '🔥 Sonic 热部署',
    description: (data: ContextData) => {
      const swimlane = (data['swimlane'] as DictItem | undefined)?.value ?? '';
      return swimlane ? `部署未提交 Java 变更 → 泳道 ${swimlane}` : '部署未提交 Java 变更 → 主干';
    },
    requiredKeys: ['appkey', 'swimlane'],
    showAlways: true,   // 缺少依赖时也展示，引导配置
    icon: icon('task'),
    // 无 requiredInputs：全自动，不弹表单
    action: 'sonic_hot_deploy',
    actionHandler: async (context, wf) => {
      await wf.startTask(TASK_SONIC_DEPLOY, context);
    },
  },

];

// ─── 内部类型（仅此文件使用） ──────────────────────────────────────────────────

interface MachineInfo {
  appkey?: string;
  ip: string;
  status: string;
  nodeStatus: string;
  errMsg?: string;
}

/** octo serverNodes 接口返回的单个节点结构 */
interface OctoServerNode {
  appkey: string;
  name: string;
  ip: string;
  port: number;
  version: string;
  /** 0: 正常, 其他: 异常 */
  status: number;
  cell: string;
  swimlane: string;
  properties?: Record<string, string>;
}

interface OctoServerNodesResponse {
  success: boolean;
  code: number;
  data: OctoServerNode[];
}

/** octo serviceMethods 接口响应结构 */
interface OctoServiceMethodsResponse {
  success: boolean;
  code: number;
  data: Record<string, Record<string, number>>;
}

interface PoiInfo {
  poiId: number;
  poiName: string;
  poiAddress?: string;
}

interface PoiResponse {
  status?: { code: number };
  poiList?: PoiInfo[];
}

// 合并内置功能和插件功能
const features: Feature[] = [...builtInFeatures, ...PluginManager.getFeatures()];
export default features;

