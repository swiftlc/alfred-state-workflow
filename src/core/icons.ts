import path from 'path';

/** 图标根目录（相对于项目根目录的 assets/icons/） */
const ICONS_DIR = path.join(__dirname, '../../assets/icons');

/**
 * 项目内置图标路径常量
 *
 * Alfred 的 icon.path 支持相对路径（相对于 workflow 根目录）和绝对路径。
 * 此处统一使用绝对路径，确保在任意工作目录下均可正确加载。
 */
const Icons = {
  /** 主 Workflow 入口图标 */
  workflow: path.join(ICONS_DIR, 'workflow.svg'),

  /** 登录 / 认证 */
  login: path.join(ICONS_DIR, 'login.svg'),

  /** 后台任务 / 进度 */
  task: path.join(ICONS_DIR, 'task.svg'),

  /** 历史记录 */
  history: path.join(ICONS_DIR, 'history.svg'),

  /** 插件系统 */
  plugin: path.join(ICONS_DIR, 'plugin.svg'),

  /** 缓存管理 */
  cache: path.join(ICONS_DIR, 'cache.svg'),

  /** 搜索 / 过滤 */
  search: path.join(ICONS_DIR, 'search.svg'),

  /** 上下文 / 字典 */
  context: path.join(ICONS_DIR, 'context.svg'),

  /** 工作区快照 */
  workspace: path.join(ICONS_DIR, 'workspace.svg'),

  /** 智能别名 */
  alias: path.join(ICONS_DIR, 'alias.svg'),

  /** 牵牛花星火 App */
  spark: path.join(ICONS_DIR, 'spark.svg'),

  /** Multica（新建任务） */
  multica: path.join(ICONS_DIR, 'multica.svg'),

  /** 返回 / 上一个 */
  back: path.join(ICONS_DIR, 'back.svg'),

  /** 清空 / 删除 */
  trash: path.join(ICONS_DIR, 'trash.svg'),

  /** 刷新 / 重新加载 */
  refresh: path.join(ICONS_DIR, 'refresh.svg'),

  /** 机器列表（appkey 节点） */
  machines: path.join(ICONS_DIR, 'machines.svg'),

  /** Sonic 热部署 */
  sonic: path.join(ICONS_DIR, 'sonic.svg'),

  /** 管理（滑块） */
  settings: path.join(ICONS_DIR, 'settings.svg'),

  /** 牵牛花（两个跳转入口共用一枚） */
  flower: path.join(ICONS_DIR, 'flower.svg'),
  mobile: path.join(ICONS_DIR, 'mobile.svg'),
  browser: path.join(ICONS_DIR, 'browser.svg'),

  /** 星火：线上 / 测试 */
  sparkProd: path.join(ICONS_DIR, 'spark-prod.svg'),
  sparkTest: path.join(ICONS_DIR, 'spark-test.svg'),

  /** QuickPass 功能入口 */
  qp: path.join(ICONS_DIR, 'qp.svg'),

  /** QuickPass 行图标：账号 / 租户 × 线上 / 测试 */
  qpAccountProd: path.join(ICONS_DIR, 'qp-account-prod.svg'),
  qpAccountTest: path.join(ICONS_DIR, 'qp-account-test.svg'),
  qpTenantProd: path.join(ICONS_DIR, 'qp-tenant-prod.svg'),
  qpTenantTest: path.join(ICONS_DIR, 'qp-tenant-test.svg'),
} as const;

export type IconKey = keyof typeof Icons;

/** 返回 Alfred item icon 对象（{ path } 格式） */
export function icon(key: IconKey): { path: string } {
  return { path: Icons[key] };
}

export default Icons;

