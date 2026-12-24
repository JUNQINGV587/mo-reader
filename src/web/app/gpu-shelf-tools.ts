/**
 * 书库工具菜单 / 书架工具折的纯逻辑(卡 t206b,规格 #194 / issue #206 第二张)。
 *
 * 本文件只做纯计算与常量,不碰 DOM/WebGL;场景几何与绘制在 gpu-app-shell.ts,
 * 宿主回传字段(GpuShelfView 扩展)在 gpu-shelf-bindings.ts。
 *
 * 稳定 id 约定(语义节点 / 原生输入字段,E2E 与宿主集成共用,不得改名):
 * - 工具菜单:开关 `shelf-tools-toggle`;容器 `shelf-tool-menu`;
 *   菜单项 `shelf-tool-import-local`(导入本地)/ `shelf-tool-manage`(管理)。
 * - 书架工具折:开关 `shelf-toolbox-toggle`;容器 `shelf-toolbox`;
 *   迁移按钮 `shelf-tool-import-meta` / `shelf-tool-export-legado` / `shelf-tool-export-full`;
 *   迁移状态消息 `shelf-tool-transfer-status`;
 *   更多导入 `shelf-tool-import-folder`;网址输入 `shelf-tool-url-input` + 按钮 `shelf-tool-add-url`;
 *   远程地址输入 `shelf-tool-remote-url-input` + 按钮 `shelf-tool-remote-list`;
 *   远程消息 `shelf-tool-remote-message`;远程错误 `shelf-tool-remote-errors`;
 *   本地导入消息 `shelf-tool-local-message`;本地导入错误 `shelf-tool-local-errors`。
 *
 * 语义角色说明(重要):render/ 目录本卡禁改,SemanticRole(ui-semantic.ts)没有
 * menu/menuitem/group——semantic-dom.ts 的 ROLE_MAP 把未知角色回落 'generic'、
 * scrollbox 映射 'group'、dialog 映射 'dialog'。因此菜单容器借用最接近弹窗语义的
 * `dialog`,工具折容器借用 `scrollbox`(DOM role=group),菜单项/按钮用 `button`。
 * 这是刻意的最近映射,id 保持稳定;若日后 render/ 增加 menu 角色,只需改映射处。
 */

/** 工具菜单/工具折新增动作(与 gpu-app-shell.ts 的 GpuShelfAction 新增值一致)。 */
export const SHELF_TOOL_ACTIONS = {
  importLocal: 'import-local',
  importMeta: 'import-meta',
  exportLegado: 'export-legado',
  exportFull: 'export-full',
  importFolder: 'import-folder',
  addUrl: 'add-url',
  importRemoteList: 'import-remote-list',
  toggleTools: 'toggle-tools',
  toggleToolbox: 'toggle-toolbox',
} as const

/** 工具菜单项(语义 id / 文案 / 动作;「管理」复用既有 enter-select,不新增动作)。 */
export interface ShelfToolMenuItem {
  id: string
  label: string
  action: string
}

export const SHELF_TOOL_MENU_ITEMS: readonly ShelfToolMenuItem[] = [
  { id: 'shelf-tool-import-local', label: '导入本地', action: SHELF_TOOL_ACTIONS.importLocal },
  { id: 'shelf-tool-manage', label: '管理', action: 'enter-select' },
]

/** 原生输入字段 id(稳定;场景/mount/冒烟/E2E 共用)。 */
export const SHELF_TOOL_URL_FIELD = 'shelf-tool-url-input'
export const SHELF_TOOL_REMOTE_URL_FIELD = 'shelf-tool-remote-url-input'

/** 工具菜单/书架工具折的宿主回传字段(GpuShelfView 扩展,全部可选)。 */
export interface ShelfToolsFields {
  /** 工具菜单展开态(宿主回传;开关动作 toggle-tools 由宿主翻转)。 */
  toolsOpen?: boolean
  /** 书架工具折展开态(默认收起)。 */
  toolboxOpen?: boolean
  /** 迁移/导入进行中:禁用全部工具按钮(含菜单「导入本地」)。 */
  busy?: boolean
  /** 网址加书输入框当前值(宿主回传;场景内输入先落场景本地镜像)。 */
  importUrl?: string
  /** 远程书单地址输入框当前值。 */
  remoteListUrl?: string
  /** 书架迁移状态消息(可空)。 */
  transferStatus?: string
  /** 远程书单消息(可空)。 */
  remoteMessage?: string
  /** 远程书单错误列表。 */
  remoteErrors?: readonly string[]
  /** 本地导入消息。 */
  localImportMessage?: string
  /** 本地导入错误列表。 */
  localImportErrors?: readonly string[]
}

/** 解析后的工具字段(全部有默认值)。 */
export interface ResolvedShelfTools extends Required<ShelfToolsFields> {}

/** 字段合并:缺省 = 收起/不忙/空串/空列表。 */
export function resolveShelfTools(fields?: ShelfToolsFields | null): ResolvedShelfTools {
  return {
    toolsOpen: fields?.toolsOpen ?? false,
    toolboxOpen: fields?.toolboxOpen ?? false,
    busy: fields?.busy ?? false,
    importUrl: fields?.importUrl ?? '',
    remoteListUrl: fields?.remoteListUrl ?? '',
    transferStatus: fields?.transferStatus ?? '',
    remoteMessage: fields?.remoteMessage ?? '',
    remoteErrors: fields?.remoteErrors ? [...fields.remoteErrors] : [],
    localImportMessage: fields?.localImportMessage ?? '',
    localImportErrors: fields?.localImportErrors ? [...fields.localImportErrors] : [],
  }
}

/** URL 去首尾空白后非空才可提交。 */
export function canSubmitUrl(value?: string | null): boolean {
  return (value ?? '').trim().length > 0
}

/**
 * 工具按钮禁用规则:
 * - busy:禁用全部导入/迁移类按钮(含菜单「导入本地」);「管理」(enter-select)与
 *   两个开关(toggle-tools/toggle-toolbox)不禁用——必须能收起面板;
 * - add-url / import-remote-list:对应 URL trim 后为空时禁用(busy 时同样禁用)。
 */
export function isShelfToolButtonDisabled(action: string, fields?: ShelfToolsFields | null): boolean {
  const tools = resolveShelfTools(fields)
  if (tools.busy) {
    switch (action) {
      case SHELF_TOOL_ACTIONS.importLocal:
      case SHELF_TOOL_ACTIONS.importMeta:
      case SHELF_TOOL_ACTIONS.exportLegado:
      case SHELF_TOOL_ACTIONS.exportFull:
      case SHELF_TOOL_ACTIONS.importFolder:
      case SHELF_TOOL_ACTIONS.addUrl:
      case SHELF_TOOL_ACTIONS.importRemoteList:
        return true
      default:
        return false
    }
  }
  if (action === SHELF_TOOL_ACTIONS.addUrl) return !canSubmitUrl(tools.importUrl)
  if (action === SHELF_TOOL_ACTIONS.importRemoteList) return !canSubmitUrl(tools.remoteListUrl)
  return false
}

/** 工具菜单/工具折全部动作(供宿主 onShelfAction 分发核对)。 */
export const SHELF_TOOL_ALL_ACTIONS: readonly string[] = [
  SHELF_TOOL_ACTIONS.importLocal,
  SHELF_TOOL_ACTIONS.importMeta,
  SHELF_TOOL_ACTIONS.exportLegado,
  SHELF_TOOL_ACTIONS.exportFull,
  SHELF_TOOL_ACTIONS.importFolder,
  SHELF_TOOL_ACTIONS.addUrl,
  SHELF_TOOL_ACTIONS.importRemoteList,
  SHELF_TOOL_ACTIONS.toggleTools,
  SHELF_TOOL_ACTIONS.toggleToolbox,
]
