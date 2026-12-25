/**
 * #194/t211a GPU 我的页(profile)统计场景绑定纯函数(#t211a 卡 §交付)。
 *
 * 定位同 gpu-rss-bindings.ts:视图模型归一、动作常量、派生纯函数、
 * 文案常量、语义节点 id。不 import 任何 DOM/渲染模块(双端可用:
 * node 单测 ESM + 浏览器 IIFE)。唯一跨端引用是共享层
 * src/core/reader/stats.ts 的 formatReadingDuration(纯函数模块,
 * 卡 §要求2「与共享层同源,别自己编新口径」;App.vue L149 同源导入)。
 *
 * 旧 DOM 参照(src/web/app/App.vue @1e71c61,只读):
 * - profile 段 L10817–L10971(统计区,t211a):页头/快捷入口/摘要三格/
 *   加载与错误态/热力/近 7 天/时段/按书排行/最近的阅读;
 * - t211b 四卡:notes-library L10973–11000、note-edit 弹窗 L12835–12849、
 *   profile-entries L11346–11368、auto-task-card L11369–11393、
 *   stats-clear L11394–11409;
 * - 宿主计算/助手 L3596–L3671:PROFILE_RANK_LIMIT=50、visibleStatsBooks、
 *   last7TotalMs、heatWeeks(周日开头补空位)、statsHours(24 补 0)、
 *   statsHoursMax、statsSessions(slice 8)、statsStreak、heatLevel、
 *   heatTitle、hourBarHeight、sessionRange、statsBarHeight、formatStatDate;
 * - shortDuration L2235、compactDuration L3393、formatBytes L3401、
 *   storageQuotaWarning L2350(quota=quota.bytes)、storageProfileSummary L2358、
 *   loadAllNotes L6756、openNoteEditor L6821、saveNoteEdit L6826、
 *   removeNote L6674、jumpAllNote L6799、clearReadingStats L3736。
 * 文案逐字对齐;数字/时间口径逐字对齐。
 */

import { formatReadingDuration } from '../../core/reader/stats'
import { BUILTIN_THEMES, BUILTIN_THEME_NAMES } from '../../core/reader/theme'

/** 主题名单一真源(壳/单测/宿主共用;禁 import DOM 模块,theme.ts 为纯模块)。 */
export { BUILTIN_THEMES, BUILTIN_THEME_NAMES }

/** 时长文案与共享层同源(再导出,单测可断言同口径)。 */
export { formatReadingDuration }

// ---------------------------------------------------------------------------
// 文案常量(旧 App.vue profile 段逐字)
// ---------------------------------------------------------------------------

export const PROFILE_PAGE_TITLE = '阅读足迹'
export const PROFILE_PAGE_SUBTITLE = '读了多久、读了哪本，都在这里'
/** 按书排行默认可见上限(旧 PROFILE_RANK_LIMIT,L3597)。 */
export const PROFILE_RANK_LIMIT = 50
/** 最近的阅读可见条数(旧 statsSessions slice,L3631)。 */
export const PROFILE_SESSION_LIMIT = 8
export const PROFILE_LOADING_TEXT = '统计加载中…'
export const PROFILE_RETRY_LABEL = '重试'
export const PROFILE_HEAT_TITLE = '读过的日子'
/** 热力 role=img aria-label 前缀(旧「近一年阅读热力，连续 N 天」)。 */
export const PROFILE_HEAT_ARIA_PREFIX = '近一年阅读热力，连续'
export const PROFILE_WEEK_TITLE = '近 7 天'
export const PROFILE_HOURS_TITLE = '一天里什么时候读'
export const PROFILE_HOURS_SUB = '0–23 点'
export const PROFILE_HOURS_EMPTY = '读一会儿，这里会按时段亮起来。'
export const PROFILE_HOURS_ARIA = '按小时统计的阅读时长'
export const PROFILE_BOOKS_TITLE = '按书排行'
export const PROFILE_BOOKS_EMPTY = '还没有阅读时长，去书架挑一本吧。'
export const PROFILE_SESSIONS_TITLE = '最近的阅读'
export const PROFILE_SESSIONS_SUB = '按开始时间倒序'
export const PROFILE_SESSIONS_EMPTY = '还没有阅读记录，翻开一本书就有了。'
/** 刷新钮可见文字(旧 stats-refresh 钮)。 */
export const PROFILE_REFRESH_LABEL = '刷新'
/** 摘要三格标签(旧 stats-summary 三格)。 */
export const PROFILE_TILE_TODAY = '今日'
export const PROFILE_TILE_WEEK7 = '最近七天'
export const PROFILE_TILE_TOTAL = '累计'
export const PROFILE_TILE_TODAY_HINT = '只算今天翻过的页'
/** 时段列标签间隔(旧 `hour % 6 === 0 ? hour : ''`)。 */
export const PROFILE_HOUR_LABEL_EVERY = 6

// ---------------------------------------------------------------------------
// #t211b 文案常量(旧 App.vue @1e71c61 四卡逐字)
// ---------------------------------------------------------------------------

/** 笔记与划线卡(旧 notes-library L10973–11000)。 */
export const PROFILE_NOTES_TITLE = '笔记与划线'
export const PROFILE_NOTES_EMPTY = '还没有笔记。阅读时长按选中文字，就能划线或写笔记。'
export const PROFILE_NOTES_REFRESH_LABEL = '刷新'
export const PROFILE_NOTES_REFRESH_BUSY = '加载中…'
export const PROFILE_NOTE_JUMP_LABEL = '原文'
export const PROFILE_NOTE_EDIT_LABEL = '编辑'
export const PROFILE_NOTE_REMOVE_LABEL = '✕'
export const PROFILE_NOTE_REMOVE_TITLE = '删除'
/** 笔记编辑弹窗(旧 L12835–12849)。 */
export const PROFILE_NOTE_EDIT_TITLE = '编辑笔记'
export const PROFILE_NOTE_EDIT_CLOSE_ARIA = '关闭'
export const PROFILE_NOTE_EDIT_PLACEHOLDER = '写点什么…'
export const PROFILE_NOTE_SAVE_LABEL = '保存'
export const PROFILE_NOTE_CANCEL_LABEL = '取消'
/** 设置入口卡(旧 profile-entries L11346–11368)。 */
export const PROFILE_ENTRIES_TITLE = '设置'
export const PROFILE_ENTRIES_SUB = '存储 · 主题 · 关于'
export const PROFILE_STORAGE_LOADING = '存储占用统计中…'
export const PROFILE_STORAGE_LABEL = '存储'
export const PROFILE_AUTO_TASK_BUTTON_LABEL = '自动任务'
export const PROFILE_ABOUT_BUTTON_LABEL = '关于与日志'
/** 自动任务卡(旧 auto-task-card L11369–11393)。 */
export const PROFILE_AUTO_TASK_TITLE = '自动任务'
export const PROFILE_AUTO_TASK_SUB = '页面打开时在前台检查，不常驻后台'
export const PROFILE_AUTO_TASK_ENABLE_LABEL = '启用'
export const PROFILE_AUTO_TASK_RUN_LABEL = '立即执行'
export const PROFILE_AUTO_TASK_RUN_BUSY = '执行中…'
export const PROFILE_AUTO_TASK_INTERVAL_ARIA = '检查间隔'
export const PROFILE_AUTO_TASK_TARGET_ARIA = '任务目标'
/** 清空统计卡(旧 stats-clear L11394–11409,mo-quiet-card)。 */
export const PROFILE_STATS_CLEAR_TITLE = '清空统计'
export const PROFILE_STATS_CLEAR_SUB = '只清空阅读时长，进度和书签都保留'
export const PROFILE_STATS_CLEAR_CONFIRM_TEXT = '确认后会清空全部阅读时长记录。'
export const PROFILE_STATS_CLEAR_CONFIRM_LABEL = '确认清空'
export const PROFILE_STATS_CLEAR_CONFIRM_BUSY = '清空中…'
export const PROFILE_STATS_CLEAR_OPEN_LABEL = '清空统计'
export const PROFILE_STATS_CLEAR_CANCEL_LABEL = '取消'

// -- #t211c 备份卡(旧 App.vue @ed34732 L11002–11120 逐字) ------------------
/** 备份卡标题。 */
export const PROFILE_BACKUP_TITLE = '备份'
/** 备份卡副题。 */
export const PROFILE_BACKUP_SUB = '整包导出 · 一次性下载'
/** 备份内容说明(backup-note)。 */
export const PROFILE_BACKUP_NOTE = '打包书目、进度、书签、笔记、书源、订阅历史与收藏、分组、设置（含朗读与 TXT 目录规则）、主题、替换规则、字典规则、封面和自定义字体。'
/** 无自定义字体提示(backup-no-font;旧 v-if="!customFonts.length")。 */
export const PROFILE_BACKUP_NO_FONT = '本机没有自定义字体，这次备份不会包含字体文件。'
/** 固定下载链接说明(旧 DOM 无 testid 的 muted 行)。 */
export const PROFILE_BACKUP_LINK_NOTE = '备份生成后提供一次性下载链接，10 分钟内有效，只能下载一次。'
/** 备份加密密码输入 placeholder。 */
export const PROFILE_BACKUP_PASSWORD_PLACEHOLDER = '加密密码（留空不加密）'
/** 备份加密密码提示。 */
export const PROFILE_BACKUP_PASSWORD_HINT = '书源含登录 Cookie 时必须设密码'
/** 完整备份钮文案。 */
export const PROFILE_BACKUP_FULL_LABEL = '完整备份'
/** 完整备份钮 busy 文案(旧 backupBusy 两态)。 */
export const PROFILE_BACKUP_FULL_BUSY = '处理中…'
/** 轻量备份钮文案。 */
export const PROFILE_BACKUP_LIGHT_LABEL = '轻量备份'
/** 轻量备份说明。 */
export const PROFILE_BACKUP_LIGHT_HINT = '轻量备份只含书目与阅读进度'
/** 重试钮文案(备份/导入共用,旧两处同文)。 */
export const PROFILE_BACKUP_RETRY_LABEL = '重试'
/** 下载备份钮文案。 */
export const PROFILE_BACKUP_DOWNLOAD_LABEL = '下载备份'
/** 重新生成下载链接钮文案。 */
export const PROFILE_BACKUP_DOWNLOAD_RETRY_LABEL = '重新生成下载链接'
/** 备份失败错误兜底(旧 `{{ backupJob.error || '备份失败，请重试' }}`)。 */
export const PROFILE_BACKUP_ERROR_FALLBACK = '备份失败，请重试'
/** 导入备份钮文案。 */
export const PROFILE_BACKUP_IMPORT_LABEL = '导入备份'
/** 导入备份支持格式说明。 */
export const PROFILE_BACKUP_IMPORT_HINT = '支持墨读备份、阅读备份与旧书架 JSON'
/** 导入密码输入 placeholder。 */
export const PROFILE_BACKUP_IMPORT_PASSWORD_PLACEHOLDER = '加密备份密码（未加密留空）'
/** 导入失败错误兜底(旧 `{{ backupImportJob.error || '导入失败' }}`)。 */
export const PROFILE_BACKUP_IMPORT_ERROR_FALLBACK = '导入失败'
/** 导入预览弹窗 aria-label。 */
export const PROFILE_BACKUP_IMPORT_PREVIEW_TITLE = '导入备份预览'
/** 导入预览弹窗头部标题。 */
export const PROFILE_BACKUP_IMPORT_PREVIEW_HEAD = '导入预览'
/** 导入预览弹窗提示行。 */
export const PROFILE_BACKUP_IMPORT_PREVIEW_NOTE = '先核对账目，点「开始导入」才会写进本机；取消不会改动任何数据。'
/** 开始导入钮文案。 */
export const PROFILE_BACKUP_IMPORT_CONFIRM_LABEL = '开始导入'
/** 开始导入钮 busy 文案(旧 backupImportBusy 两态)。 */
export const PROFILE_BACKUP_IMPORT_CONFIRM_BUSY = '导入中…'
/** 导入预览取消钮文案(dismiss)。 */
export const PROFILE_BACKUP_IMPORT_CANCEL_LABEL = '取消'
/** 导入预览关闭钮 title(✕;旧 title="取消")。 */
export const PROFILE_BACKUP_IMPORT_CLOSE_TITLE = '取消'
/** 未包含前缀(旧 `未包含：{{join('、')}}`)。 */
export const PROFILE_BACKUP_IMPORT_NOT_INCLUDED_PREFIX = '未包含：'

/**
 * 导入预览「补齐设置」键 → 中文标签(旧 BACKUP_IMPORT_SETTING_LABELS @ed34732 L2716–2751 逐字,34 键)。
 * 未知键回退键名本身(旧 backupImportSettingLabel:`LABELS[key] ?? key`)。
 */
export const BACKUP_IMPORT_SETTING_LABELS: Record<string, string> = {
  theme: '主题',
  customThemes: '自定义主题',
  fontId: '字体',
  fontFamily: '字体族',
  fontSize: '字号',
  letterSpacing: '字距',
  lineSpacing: '行距',
  paragraphSpacing: '段距',
  indent: '首行缩进',
  bold: '加粗',
  titleMode: '标题样式',
  titleSize: '标题字号',
  align: '对齐方式',
  compressPunctuation: '标点压缩',
  kinsoku: '避头尾',
  padding: '页边距',
  headerMode: '页眉',
  footerMode: '页脚',
  showHeaderLine: '页眉线',
  showFooterLine: '页脚线',
  dualColumn: '双栏',
  inkMode: '墨水屏',
  pageAnimation: '阅读方式',
  tapZones: '点击区域',
  menuItems: '菜单项',
  autoPageSeconds: '自动滚动',
  ttsVoice: '朗读音色',
  ttsRate: '朗读语速',
  ttsContinuous: '连续朗读',
  replaceRules: '替换规则',
  mediaQuotaBytes: '缓存上限',
  webdavUrl: 'WebDAV 地址',
  webdavUsername: 'WebDAV 用户',
  webdavAllowPrivate: '允许内网地址',
}

// ---------------------------------------------------------------------------
// #t211d WebDAV 卡(旧 App.vue@5a3c335 L11166–11345;文案逐字)
// ---------------------------------------------------------------------------

/** 卡标题(旧 `WebDAV`)。 */
export const PROFILE_WEBDAV_TITLE = 'WebDAV'
/** 已配置(config.url 非空)。 */
export const PROFILE_WEBDAV_CONFIGURED = '已配置'
/** 未配置。 */
export const PROFILE_WEBDAV_UNCONFIGURED = '未配置'
/** 地址说明(muted,恒在)。 */
export const PROFILE_WEBDAV_NOTE = '地址填网盘上的目录，例如 Nextcloud 的 /remote.php/dav/files/账号/墨读/；只支持 http 和 https。'
/** 地址字段 label(旧 mo-webdav-field span)。 */
export const PROFILE_WEBDAV_URL_LABEL = '地址'
/** 账号字段 label。 */
export const PROFILE_WEBDAV_USERNAME_LABEL = '账号'
/** 密码字段 label。 */
export const PROFILE_WEBDAV_PASSWORD_LABEL = '密码'
/** 地址 input placeholder(旧 webdav-url)。 */
export const PROFILE_WEBDAV_URL_PLACEHOLDER = 'https://网盘地址/目录/'
/** 账号 input placeholder(旧 webdav-username)。 */
export const PROFILE_WEBDAV_USERNAME_PLACEHOLDER = '网盘账号'
/** 密码 placeholder(hasPassword 时;旧 `已设置，留空不改`)。 */
export const PROFILE_WEBDAV_PASSWORD_SET_PLACEHOLDER = '已设置，留空不改'
/** 密码 placeholder(未设置时)。 */
export const PROFILE_WEBDAV_PASSWORD_PLACEHOLDER = '网盘密码'
/** 私网 checkbox label(旧 webdav-allow-private)。 */
export const PROFILE_WEBDAV_ALLOW_PRIVATE_LABEL = '允许私网'
/** 私网说明(muted)。 */
export const PROFILE_WEBDAV_PRIVATE_NOTE = '只有自己的 NAS、内网网盘才需要打开；打开后允许访问本机和内网地址，公网地址不用开。'
/** 保存钮文案(saving 两态)。 */
export const PROFILE_WEBDAV_SAVE_LABEL = '保存'
export const PROFILE_WEBDAV_SAVE_BUSY = '保存中…'
/** 测试钮文案(busy 两态)。 */
export const PROFILE_WEBDAV_TEST_LABEL = '测试连通'
export const PROFILE_WEBDAV_TEST_BUSY = '测试中…'
/** 清空配置钮文案。 */
export const PROFILE_WEBDAV_CLEAR_OPEN_LABEL = '清空配置'
/** 清空确认行说明(muted)。 */
export const PROFILE_WEBDAV_CLEAR_CONFIRM_NOTE = '清空会删掉地址、账号、密码和私网开关。'
/** 确认清空钮文案。 */
export const PROFILE_WEBDAV_CLEAR_CONFIRM_LABEL = '确认清空'
/** 清空取消钮文案(旧无 testid;壳 id webdav-clear-cancel)。 */
export const PROFILE_WEBDAV_CLEAR_CANCEL_LABEL = '取消'
/** 测试结果 tag(ok=true)。 */
export const PROFILE_WEBDAV_TEST_OK = '可用'
/** 测试结果 tag(ok=false,soft)。 */
export const PROFILE_WEBDAV_TEST_FAIL = '不可用'
/** 传输区小标题。 */
export const PROFILE_WEBDAV_TRANSFER_TITLE = '备份上传与取回'
/** 传输区说明(muted)。 */
export const PROFILE_WEBDAV_TRANSFER_NOTE = '上传会把当前整包备份写到上面目录的同名文件；取回先校验和预览，确认后才写进本机。'
/** 上传钮文案 + aria-label。 */
export const PROFILE_WEBDAV_UPLOAD_LABEL = '上传备份'
export const PROFILE_WEBDAV_UPLOAD_ARIA = '上传当前备份到 WebDAV'
/** 上传提示缺省(无可用备份)。 */
export const PROFILE_WEBDAV_UPLOAD_NOTE_DEFAULT = '先在上方做一次备份，再上传'
/** 上传提示前缀(旧 `当前备份：${fileName}`)。 */
export const PROFILE_WEBDAV_UPLOAD_NOTE_PREFIX = '当前备份：'
/** 远端文件名 aria + placeholder。 */
export const PROFILE_WEBDAV_DOWNLOAD_NAME_ARIA = '远端文件名'
export const PROFILE_WEBDAV_DOWNLOAD_NAME_PLACEHOLDER = '默认用当前备份的文件名'
/** 取回钮文案 + aria-label。 */
export const PROFILE_WEBDAV_DOWNLOAD_LABEL = '取回备份'
export const PROFILE_WEBDAV_DOWNLOAD_ARIA = '从 WebDAV 取回备份'
/** 加密密码字段 label(旧 mo-webdav-field span)。 */
export const PROFILE_WEBDAV_DOWNLOAD_PASSWORD_LABEL = '加密密码'
/** 加密密码 placeholder(旧 webdav-download-password;与备份卡导入密码同一宿主 ref,由 t211f 同步)。 */
export const PROFILE_WEBDAV_DOWNLOAD_PASSWORD_PLACEHOLDER = '加密备份填写，未加密留空'
/** 取回说明(muted)。 */
export const PROFILE_WEBDAV_DOWNLOAD_NOTE = '只读这个文件名对应的备份，不会列出或改动网盘上的其他文件。'
/** 方向文案(旧 `job.direction === "upload" ? ... : ...`)。 */
export const PROFILE_WEBDAV_DIRECTION_UPLOAD = '上传到 WebDAV'
export const PROFILE_WEBDAV_DIRECTION_DOWNLOAD = '从 WebDAV 取回'
/** running 取消说明(muted)。 */
export const PROFILE_WEBDAV_TRANSFER_CANCEL_NOTE = '取消后临时文件会清掉，远端原有备份不受影响'
/** 覆盖确认行说明(旧 `远端已有 ${fileName}，覆盖会替换旧备份。`)。 */
export const PROFILE_WEBDAV_CONFIRM_NOTE_PREFIX = '远端已有 '
export const PROFILE_WEBDAV_CONFIRM_NOTE_SUFFIX = '，覆盖会替换旧备份。'
/** 确认覆盖钮文案 + aria-label。 */
export const PROFILE_WEBDAV_CONFIRM_LABEL = '确认覆盖'
export const PROFILE_WEBDAV_CONFIRM_ARIA = '确认覆盖远端同名备份'
/** 传输错误兜底(旧 `job.error || "上传下载失败，请重试"`)。 */
export const PROFILE_WEBDAV_TRANSFER_ERROR_FALLBACK = '上传下载失败，请重试'
/** 重试钮文案(failed/cancelled)。 */
export const PROFILE_WEBDAV_RETRY_LABEL = '重试'
/** 传输取消钮文案(running/paused)。 */
export const PROFILE_WEBDAV_TRANSFER_CANCEL_LABEL = '取消'

// ---------------------------------------------------------------------------
// 动作契约(t211a 7 个 + t211b 18 个 + t211c 13 个 + t211d 17 个,共 55)
// ---------------------------------------------------------------------------

export const PROFILE_ACTIONS = [
  // t211a 既有(不变)
  'profile-refresh',
  'stats-retry',
  'stats-more',
  'profile-shortcut-sources',
  'profile-shortcut-storage',
  'profile-shortcut-search',
  'profile-shortcut-rss',
  // t211b 笔记与划线
  'notes-refresh',
  'note-jump',
  'note-edit',
  'note-remove',
  'note-edit-text',
  'note-edit-save',
  'note-edit-cancel',
  // t211b 设置入口/自动任务/清空统计
  'profile-storage',
  'profile-auto-task',
  'profile-about',
  'profile-theme',
  'auto-task-enabled',
  'auto-task-interval',
  'auto-task-target',
  'auto-task-run',
  'stats-clear-open',
  'stats-clear-confirm',
  'stats-clear-cancel',
  // t211c 备份卡(旧备份卡动作口径)
  'backup-start-full',
  'backup-start-light',
  'backup-cancel',
  'backup-retry',
  'backup-download',
  'backup-download-retry',
  'backup-import-start',
  'backup-import-retry',
  'backup-import-cancel',
  // t211c 导入预览弹窗
  'backup-import-confirm',
  'backup-import-dismiss',
  // t211c 密码字段(镜像值经 payload {value} 上抛)
  'backup-password',
  'backup-import-password',
  // t211d WebDAV 卡字段动作(镜像值经 payload {value} 上抛;checkbox 经 {checked})
  'webdav-url', 'webdav-username', 'webdav-password',
  'webdav-download-name', 'webdav-download-password', 'webdav-allow-private',
  // t211d WebDAV 卡交互动作
  'webdav-save', 'webdav-test',
  'webdav-clear-open', 'webdav-clear-confirm', 'webdav-clear-cancel',
  'webdav-upload', 'webdav-download',
  'webdav-transfer-cancel', 'webdav-transfer-confirm',
  'webdav-transfer-dismiss', 'webdav-transfer-retry',
] as const

export type ProfileAction = (typeof PROFILE_ACTIONS)[number]

/**
 * 壳侧回调签名(payload 可选:note-jump/note-edit/note-remove 带 {id},
 * note-edit-text 带 {value},profile-theme 带 {name},auto-task-enabled 带
 * {checked},auto-task-interval/target 带 {value},backup-password/
 * backup-import-password 带 {value},#t211d webdav-url/username/password/
 * download-name/download-password 带 {value},webdav-allow-private 带
 * {checked};其余无 payload)。
 */
export type ProfileActionHandler = (action: ProfileAction, payload?: string) => void

// ---------------------------------------------------------------------------
// 语义节点 id(卡 §要求3;尽量沿用旧 testid 名)
// ---------------------------------------------------------------------------

export const PROFILE_NODE = {
  heading: 'profile-heading',
  sub: 'profile-sub',
  refresh: 'profile-refresh',
  shortcutSources: 'profile-shortcut-sources',
  shortcutStorage: 'profile-shortcut-storage',
  shortcutSearch: 'profile-shortcut-search',
  shortcutRss: 'profile-shortcut-rss',
  statsToday: 'profile-stats-today',
  statsWeek7: 'profile-stats-week7',
  statsTotal: 'profile-stats-total',
  statsLoading: 'profile-stats-loading',
  statsError: 'profile-stats-error',
  statsRetry: 'profile-stats-retry',
  statsHeat: 'profile-stats-heat',
  statsWeek: 'profile-stats-week',
  statsHours: 'profile-stats-hours',
  hourlyEmpty: 'profile-hourly-empty',
  books: 'profile-books',
  /** 排行行:`profile-book-${i}`(i 为可见序号)。 */
  bookPrefix: 'profile-book-',
  booksEmpty: 'profile-books-empty',
  statsMore: 'profile-stats-more',
  sessions: 'profile-sessions',
  /** 会话行:`profile-session-${i}`。 */
  sessionPrefix: 'profile-session-',
  sessionsEmpty: 'profile-sessions-empty',
  // -- #t211b 笔记与划线卡 --------------------------------------------------
  notes: 'profile-notes',
  notesCount: 'profile-notes-count',
  notesRefresh: 'notes-refresh',
  notesError: 'notes-error',
  notesEmpty: 'notes-empty',
  /** 笔记行:`note-row-${i}`(i 为列表序号)。 */
  noteRowPrefix: 'note-row-',
  noteJumpPrefix: 'note-jump-',
  noteEditPrefix: 'note-edit-',
  noteRemovePrefix: 'note-remove-',
  // -- #t211b 笔记编辑弹窗 --------------------------------------------------
  noteEditMask: 'note-edit-mask',
  noteEditClose: 'note-edit-close',
  noteEditQuote: 'note-edit-quote',
  noteEditText: 'note-edit-text',
  noteEditSave: 'note-edit-save',
  noteEditCancel: 'note-edit-cancel',
  // -- #t211b 设置入口卡 ----------------------------------------------------
  entries: 'profile-entries',
  storageSummary: 'profile-storage-summary',
  storageWarning: 'profile-storage-warning',
  profileStorage: 'profile-storage',
  profileAutoTaskBtn: 'profile-auto-task',
  profileAboutButton: 'profile-about-button',
  /** 主题钮:`profile-theme-light/sepia/dark`。 */
  profileThemePrefix: 'profile-theme-',
  profileAbout: 'profile-about',
  // -- #t211b 自动任务卡 ----------------------------------------------------
  autoTaskCard: 'auto-task-card',
  autoTaskEnabled: 'auto-task-enabled',
  autoTaskInterval: 'auto-task-interval',
  autoTaskTarget: 'auto-task-target',
  autoTaskRun: 'auto-task-run',
  autoTaskNotice: 'auto-task-notice',
  autoTaskLast: 'auto-task-last',
  // -- #t211b 清空统计卡 ----------------------------------------------------
  statsClear: 'stats-clear',
  statsClearOpen: 'stats-clear-open',
  statsClearConfirm: 'stats-clear-confirm',
  statsClearCancel: 'stats-clear-cancel',
  // -- #t211c 备份卡 --------------------------------------------------------
  backup: 'profile-backup',
  backupSub: 'backup-sub',
  backupNote: 'backup-note',
  backupLink: 'backup-link',
  backupNoFont: 'backup-no-font',
  backupPassword: 'backup-password',
  backupStartFull: 'backup-start-full',
  backupStartLight: 'backup-start-light',
  backupMessage: 'backup-message',
  backupProgress: 'backup-progress',
  backupStatus: 'backup-status',
  backupStage: 'backup-stage',
  backupSkippedCovers: 'backup-skipped-covers',
  backupError: 'backup-error',
  backupRetry: 'backup-retry',
  backupCancel: 'backup-cancel',
  backupDownload: 'backup-download',
  backupDownloadRetry: 'backup-download-retry',
  backupFileName: 'backup-file-name',
  backupImportStart: 'backup-import-start',
  backupImportPassword: 'backup-import-password',
  backupImportMessage: 'backup-import-message',
  backupImportProgress: 'backup-import-progress',
  backupImportStatus: 'backup-import-status',
  backupImportStage: 'backup-import-stage',
  backupImportError: 'backup-import-error',
  backupImportRetry: 'backup-import-retry',
  backupImportCancel: 'backup-import-cancel',
  // -- #t211c 导入预览弹窗 --------------------------------------------------
  backupImportMask: 'backup-import-mask',
  backupImportPreview: 'backup-import-preview',
  backupImportClose: 'backup-import-close',
  /** 预览列表行:`backup-import-row-${key}`(key 为 books/sources/… 数据键)。 */
  backupImportRowPrefix: 'backup-import-row-',
  backupImportTheme: 'backup-import-theme',
  backupImportCover: 'backup-import-cover',
  backupImportFont: 'backup-import-font',
  backupImportSettings: 'backup-import-settings',
  backupNotIncluded: 'backup-not-included',
  /** 警告行:`backup-import-warning-${i}`(i 为序号)。 */
  backupImportWarningPrefix: 'backup-import-warning-',
  backupImportDismiss: 'backup-import-dismiss',
  backupImportConfirm: 'backup-import-confirm',
  // -- #t211d WebDAV 卡(39 节点;卡 §4) -------------------------------------
  /** 卡容器(name「WebDAV」)。 */
  profileWebdav: 'profile-webdav',
  /** 已配置/未配置(卡头右侧)。 */
  webdavStatus: 'webdav-status',
  /** 地址说明(muted)。 */
  webdavNote: 'webdav-note',
  /** 地址字段(原生 input)。 */
  webdavUrl: 'webdav-url',
  /** 账号字段。 */
  webdavUsername: 'webdav-username',
  /** 密码字段(壳原生字段无 password 类型,不遮罩;台账记录)。 */
  webdavPassword: 'webdav-password',
  /** 私网 checkbox 钮(states.checked;点击上抛 {checked})。 */
  webdavAllowPrivate: 'webdav-allow-private',
  /** 私网说明(muted)。 */
  webdavPrivateNote: 'webdav-private-note',
  /** 保存钮。 */
  webdavSave: 'webdav-save',
  /** 测试钮。 */
  webdavTest: 'webdav-test',
  /** 清空配置钮(!clearOpen 才挂)。 */
  webdavClearOpen: 'webdav-clear-open',
  /** 确认清空钮(clearOpen 才挂)。 */
  webdavClearConfirm: 'webdav-clear-confirm',
  /** 清空取消钮(clearOpen 才挂;旧无 testid)。 */
  webdavClearCancel: 'webdav-clear-cancel',
  /** 测试结果(role status|alert;name=tag+text)。 */
  webdavTestResult: 'webdav-test-result',
  /** 卡错误(role alert;error 非空才挂)。 */
  webdavError: 'webdav-error',
  /** 卡消息(role status;message 非空才挂)。 */
  webdavMessage: 'webdav-message',
  /** 传输区容器(name「备份上传与取回」)。 */
  webdavTransfer: 'webdav-transfer',
  /** 传输区说明(muted)。 */
  webdavTransferNote: 'webdav-transfer-note',
  /** 上传备份钮。 */
  webdavUpload: 'webdav-upload',
  /** 上传提示(muted)。 */
  webdavUploadNote: 'webdav-upload-note',
  /** 远端文件名字段。 */
  webdavDownloadName: 'webdav-download-name',
  /** 取回备份钮。 */
  webdavDownload: 'webdav-download',
  /** 加密密码字段(与备份卡导入密码同一宿主 ref,各自独立动作)。 */
  webdavDownloadPassword: 'webdav-download-password',
  /** 取回说明(muted)。 */
  webdavDownloadNote: 'webdav-download-note',
  /** 传输进度容器(job 非 null 才挂)。 */
  webdavTransferProgress: 'webdav-transfer-progress',
  /** 传输状态 tag。 */
  webdavTransferStatus: 'webdav-transfer-status',
  /** 方向文案(上传到 WebDAV/从 WebDAV 取回)。 */
  webdavTransferDirection: 'webdav-transfer-direction',
  /** 阶段文案(stageText 非空才挂)。 */
  webdavTransferStage: 'webdav-transfer-stage',
  /** 字节数文案(bytesText 非空才挂)。 */
  webdavTransferBytes: 'webdav-transfer-bytes',
  /** 百分比文案(total>0 才挂)。 */
  webdavTransferPercent: 'webdav-transfer-percent',
  /** 取消钮(running)。 */
  webdavTransferCancel: 'webdav-transfer-cancel',
  /** 取消说明(muted,running)。 */
  webdavTransferCancelNote: 'webdav-transfer-cancel-note',
  /** 覆盖确认行容器(paused)。 */
  webdavTransferConfirmRow: 'webdav-transfer-confirm-row',
  /** 覆盖确认行说明(paused;远端已有 ${fileName}…)。 */
  webdavTransferConfirmNote: 'webdav-transfer-confirm-note',
  /** 确认覆盖钮(paused)。 */
  webdavTransferConfirm: 'webdav-transfer-confirm',
  /** 覆盖取消钮(paused;dismiss)。 */
  webdavTransferDismiss: 'webdav-transfer-dismiss',
  /** 传输错误行(failed;role alert)。 */
  webdavTransferError: 'webdav-transfer-error',
  /** 重试钮(failed/cancelled)。 */
  webdavTransferRetry: 'webdav-transfer-retry',
  /** 传输消息(role status;transfer.message 非空才挂)。 */
  webdavTransferMessage: 'webdav-transfer-message',
} as const

// ---------------------------------------------------------------------------
// 视图模型
// ---------------------------------------------------------------------------

export interface ProfileDay {
  /** 本地日期 YYYY-MM-DD。 */
  date: string
  /** 周几标签(旧 day.label,如「一」)。 */
  label: string
  /** 当日阅读毫秒。 */
  ms: number
}

export interface ProfileHeatDay {
  date: string
  ms: number
}

export interface ProfileBook {
  bookId: string
  name: string
  readMs: number
  /** 百分比(旧 `{{book.percent}}%`,宿主已算好)。 */
  percent: number
  chapterTitle: string
  chapterIndex: number
  /** 最后阅读日期 YYYY-MM-DD(可空)。 */
  lastReadAt: string
  deleted: boolean
}

export interface ProfileSession {
  bookId: string
  bookName: string
  /** ISO 开始时间。 */
  start: string
  /** ISO 结束时间。 */
  end: string
  ms: number
  chapterTitle: string
}

export interface ProfileShortcuts {
  sourcesCount: number
  storageBytes: number
  rssUnread: number
}

/**
 * 笔记条目(旧 allNotes 元素;卡 §契约1)。已知字段归一为具体类型,
 * 其余字段原样保留(索引签名承载);id/type 恒有(归一后)。
 */
export interface NoteItem {
  id: string
  type: 'underline' | 'note'
  quote?: string
  content?: string
  bookName?: string
  chapterTitle?: string
  chapterIndex?: number
  updatedAt?: string
  createdAt?: string
  [key: string]: unknown
}

/** 笔记与划线卡状态(宿主 notes.busy/error 口径;error 文案由宿主给)。 */
export interface ProfileNotesState {
  list: NoteItem[]
  busy: boolean
  error: string
}

/** 笔记编辑弹窗状态(旧 openNoteEditor/saveNoteEdit 口径;text 为 textarea 值)。 */
export interface ProfileNoteEditorState {
  open: boolean
  noteId: string
  text: string
  quote: string
  busy: boolean
}

/** 设置入口卡状态(全部由宿主给;storageSummary 缺省按旧 computed 口径算好再传)。 */
export interface ProfileSettingsState {
  storageSummary: string
  quotaWarning: string
  version: string
  dataDir: string
  theme: string
}

/** 自动任务卡状态(旧 autoTask ref 口径)。 */
export interface ProfileAutoTaskState {
  enabled: boolean
  intervalMinutes: number
  target: string
  busy: boolean
  notice: string
  lastAt: string
  lastMessage: string
}

/** 清空统计卡状态(旧 statsClearOpen/statsClearBusy 口径)。 */
export interface ProfileStatsClearState {
  open: boolean
  busy: boolean
}

/**
 * #t211c 备份下载链接(旧 backupDownload ref 口径;宿主生成后回传)。
 * 壳层只判有无(downloadAvailable),url/fileName 由宿主自用。
 */
export interface ProfileBackupDownload {
  url: string
  fileName: string
  expiresAt: number
}

/**
 * #t211c 备份卡状态(旧 backupJob/backupBusy/backupMessage/backupPassword/
 * backupDownload/customFonts 口径)。job 为宿主原始 job 对象引用(非对象归
 * null,保 buildProfileView 幂等);展示文案(running/statusText/stageText/
 * percent/skippedNote/error/fileName/light)全部在 buildProfileView 算好。
 */
export interface ProfileBackupState {
  /** 宿主原始 job(归一后;非对象/缺省 → null)。 */
  job: Record<string, unknown> | null
  busy: boolean
  message: string
  password: string
  download: ProfileBackupDownload | null
  /** 自定义字体数(旧 customFonts.length;0 → 显示无字体提示)。 */
  fontCount: number
  // -- 派生展示(旧 backupStatusText/isBackupRunning/backupStageText/backupPercent/backupCoverNote 口径) --
  hasJob: boolean
  running: boolean
  statusText: string
  stageText: string
  percent: number
  skippedNote: string
  /** failed 态错误文案(job.error 兜底 PROFILE_BACKUP_ERROR_FALLBACK;非 failed 为 '')。 */
  error: string
  fileName: string
  light: boolean
  /** 原始 status 字符串(缺省 '';壳层分支判定用)。 */
  status: string
}

/** #t211c 导入预览列表行(旧 backupImportRows 元素;数值已归一)。 */
export interface ProfileBackupImportRow {
  key: string
  label: string
  added: number
  updated: number
  skipped: number
  total: number
}

/**
 * #t211c 导入备份状态(旧 backupImportJob/backupImportBusy/backupImportUploading/
 * backupImportMessage/backupImportPassword 口径)。previewOpen=paused 且有 preview;
 * 预览内容(rows/themeRow/coverCount/fontCount/settingLabels/notIncluded/warnings)
 * 全部在 buildProfileView 算好,壳层只读。
 */
export interface ProfileBackupImportState {
  job: Record<string, unknown> | null
  busy: boolean
  uploading: boolean
  message: string
  password: string
  // -- 派生展示 --------------------------------------------------------------
  hasJob: boolean
  running: boolean
  statusText: string
  stageText: string
  percent: number
  /** failed 态错误文案(job.error 兜底 PROFILE_BACKUP_IMPORT_ERROR_FALLBACK)。 */
  error: string
  fileName: string
  status: string
  /** preview 对象(非对象/缺省 → null)。 */
  preview: Record<string, unknown> | null
  /** 预览弹窗是否展开(status==='paused' && preview 非 null)。 */
  previewOpen: boolean
  /** 数据行(固定 10 键序;total>0 才保留;数值归一)。 */
  rows: ProfileBackupImportRow[]
  /** 主题行(preview.themes.total>0 才有;否则 null)。 */
  themeRow: { total: number; added: number; skipped: number } | null
  /** 封面数(preview.covers;0 不显示)。 */
  coverCount: number
  /** 字体数(preview.fonts;0 不显示)。 */
  fontCount: number
  /** 补齐设置标签(已知映射,未知回退键名)。 */
  settingLabels: string[]
  /** 未包含项(空串已滤)。 */
  notIncluded: string[]
  /** 警告(空串已滤)。 */
  warnings: string[]
}

/** #t211d WebDAV 配置(宿主 webdavConfig;url 非空即已配置)。 */
export interface ProfileWebdavConfig {
  url: string
  username: string
  hasPassword: boolean
  allowPrivate: boolean
}

/** #t211d WebDAV 草稿(宿主 webdavDraft;password 恒由宿主 reset 决定,壳只镜像透传)。 */
export interface ProfileWebdavDraft {
  url: string
  username: string
  password: string
  allowPrivate: boolean
}

/** #t211d 连通测试结果(宿主 webdavTest;text 由 message/status/elapsedMs 派生)。 */
export interface ProfileWebdavTest {
  ok: boolean
  code: string
  status: number | null
  elapsedMs: number
  message: string
  text: string
}

/** #t211d 最近本地备份摘要(宿主 latestBackup;上传门控依据)。 */
export interface ProfileWebdavLatestBackup {
  status: string
  fileName: string
  id: string
}

/** #t211d 传输 job 派生(raw job 保原引用,幂等锚;怪值安全不抛错)。 */
export interface ProfileWebdavTransferState {
  job: Record<string, unknown> | null
  busy: boolean
  message: string
  // -- 派生展示 --------------------------------------------------------------
  hasJob: boolean
  /** running 或 queued(旧 isWebdavTransferRunning)。 */
  isRunning: boolean
  /** 同 isRunning(语义别名;旧模板两处口径一致)。 */
  running: boolean
  statusText: string
  directionText: string
  stageText: string
  bytesText: string
  percent: number
  /** total>0(百分比与进度条只在此时显示)。 */
  hasTotal: boolean
  /** failed 时错误文案(缺省兜底);其余 ''。 */
  error: string
  paused: boolean
  failed: boolean
  cancelled: boolean
  done: boolean
  /** failed 或 cancelled(重试钮可见)。 */
  retryAvailable: boolean
  fileName: string
  /** paused 确认行文案(远端已有 ${fileName}，覆盖会替换旧备份。);其余 ''。 */
  confirmNote: string
  cancelDisabled: boolean
  confirmDisabled: boolean
  dismissDisabled: boolean
  retryDisabled: boolean
}

/** #t211d WebDAV 卡状态(config/draft/test/clear/transfer 全归一;派生只读)。 */
export interface ProfileWebdavState {
  config: ProfileWebdavConfig | null
  draft: ProfileWebdavDraft
  saving: boolean
  busy: boolean
  message: string
  error: string
  clearOpen: boolean
  test: ProfileWebdavTest | null
  latestBackup: ProfileWebdavLatestBackup | null
  downloadName: string
  downloadPassword: string
  transfer: ProfileWebdavTransferState
  // -- 派生展示 --------------------------------------------------------------
  configured: boolean
  statusText: string
  hasPassword: boolean
  passwordPlaceholder: string
  saveLabel: string
  testLabel: string
  saveDisabled: boolean
  /** busy 或草稿 url 空。 */
  testDisabled: boolean
  uploadNote: string
  uploadDisabled: boolean
  downloadDisabled: boolean
}

/** 宿主传入的原始视图(字段全可选,buildProfileView 归一)。 */
export interface ProfileViewInput {
  busy?: boolean
  error?: string | null
  /** 显式给出时优先;缺省按数据有无推导。 */
  hasStats?: boolean
  todayMs?: number
  totalMs?: number
  last30Ms?: number
  streak?: number
  /** 24 时段毫秒(不足 24 补 0)。 */
  hours?: number[]
  last7Days?: ProfileDay[]
  heat?: ProfileHeatDay[]
  books?: ProfileBook[]
  booksExpanded?: boolean
  sessions?: ProfileSession[]
  shortcuts?: ProfileShortcuts
  // -- #t211b 四卡 -----------------------------------------------------------
  notes?: { list?: unknown; busy?: boolean; error?: string | null }
  noteEditor?: { open?: boolean; noteId?: string; text?: string; quote?: string; busy?: boolean }
  settings?: { storageSummary?: string; quotaWarning?: string; version?: string; dataDir?: string; theme?: string }
  autoTask?: { enabled?: boolean; intervalMinutes?: number; target?: string; busy?: boolean; notice?: string; lastAt?: string; lastMessage?: string }
  statsClear?: { open?: boolean; busy?: boolean }
  // -- #t211c 备份卡 + 导入预览 ----------------------------------------------
  backup?: {
    job?: unknown
    busy?: boolean
    message?: string | null
    password?: string | null
    download?: { url?: string | null; fileName?: string | null; expiresAt?: number | string | null } | null
    fontCount?: number
  }
  backupImport?: {
    job?: unknown
    busy?: boolean
    uploading?: boolean
    message?: string | null
    password?: string | null
  }
  // -- #t211d WebDAV 卡 -------------------------------------------------------
  /** WebDAV 卡(t211d;全可选;config/draft/test/latestBackup/transfer.job 归一稳定)。 */
  webdav?: {
    /** 宿主 webdavConfig(null = 未配置)。 */
    config?: { url?: string | null; username?: string | null; hasPassword?: boolean | null; allowPrivate?: boolean | null } | null
    /** 宿主 webdavDraft(password 恒由宿主 reset 决定,壳只镜像透传)。 */
    draft?: { url?: string | null; username?: string | null; password?: string | null; allowPrivate?: boolean | null } | null
    saving?: boolean | null
    busy?: boolean | null
    message?: string | null
    error?: string | null
    clearOpen?: boolean | null
    /** 宿主 webdavTest(null = 无结果;text 由 message/status/elapsedMs 派生)。 */
    test?: { ok?: boolean | null; code?: string | null; status?: number | null; elapsedMs?: number | null; message?: string | null } | null
    /** 宿主 latestBackup(上传门控依据)。 */
    latestBackup?: { status?: string | null; fileName?: string | null; id?: string | null } | null
    transfer?: { job?: unknown; busy?: boolean | null; message?: string | null }
    /** 远端文件名输入镜像(宿主 webdavDownloadName)。 */
    downloadName?: string | null
    /** 加密密码输入镜像(宿主 webdavImportPassword;与备份卡导入密码同一 ref)。 */
    downloadPassword?: string | null
  }
}

/** 归一后的视图(buildProfileView 输出,字段全具体类型)。 */
export interface ProfileView {
  busy: boolean
  error: string
  hasStats: boolean
  todayMs: number
  totalMs: number
  last30Ms: number
  streak: number
  /** 恒 24 项。 */
  hours: number[]
  last7Days: ProfileDay[]
  heat: ProfileHeatDay[]
  books: ProfileBook[]
  booksExpanded: boolean
  sessions: ProfileSession[]
  shortcuts: ProfileShortcuts
  // -- #t211b 四卡(归一后字段全具体类型) ------------------------------------
  notes: ProfileNotesState
  noteEditor: ProfileNoteEditorState
  settings: ProfileSettingsState
  autoTask: ProfileAutoTaskState
  statsClear: ProfileStatsClearState
  // -- #t211c 备份卡 + 导入预览(归一后字段全具体类型) ------------------------
  backup: ProfileBackupState
  backupImport: ProfileBackupImportState
  // -- #t211d WebDAV 卡(归一后字段全具体类型) --------------------------------
  /** WebDAV 卡(t211d;config/draft/test/transfer 全归一,派生只读)。 */
  webdav: ProfileWebdavState
}

/**
 * 壳契约类型名(与 GpuRssView/GpuSourcesView 约定一致):宿主原始视图。
 * 场景 setProfile/宿主 options.profile 均收此类型(null=无数据)。
 */
export type GpuProfileView = ProfileViewInput

/** 归一视图别名(场景内部 statePublic/geom 消费)。 */
export type NormalizedProfileView = ProfileView

// ---------------------------------------------------------------------------
// 归一
// ---------------------------------------------------------------------------

const num = (v: unknown): number => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

const str = (v: unknown): string => (v == null ? '' : String(v))

/** 非对象(含 null/数组以外的原始值)→ null;对象保留原引用。 */
const asRecord = (v: unknown): Record<string, unknown> | null =>
  v != null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null

/** 文本镜像字段(宿主 v-model 推回,实际恒为字符串):非字符串 → ''(防御怪值)。 */
const textOf = (v: unknown): string => (typeof v === 'string' ? v : '')

/**
 * 宿主原始视图 → 归一视图。缺省安全:无 stats 时 hasStats=false;
 * 数组默认 [];数字 Number()||0(非法归 0);文本 String() 且 null→''。
 * 幂等:buildProfileView(buildProfileView(x)) 与 buildProfileView(x) 深等价。
 */
export function buildProfileView(input: ProfileViewInput | null | undefined): ProfileView {
  const src = input && typeof input === 'object' ? input : {}
  const books: ProfileBook[] = (Array.isArray(src.books) ? src.books : []).map((b) => ({
    bookId: str(b?.bookId),
    name: str(b?.name),
    readMs: num(b?.readMs),
    percent: num(b?.percent),
    chapterTitle: str(b?.chapterTitle),
    chapterIndex: num(b?.chapterIndex),
    lastReadAt: str(b?.lastReadAt),
    deleted: b?.deleted === true,
  }))
  const sessions: ProfileSession[] = (Array.isArray(src.sessions) ? src.sessions : [])
    .filter((s) => s != null && typeof s === 'object')
    .map((s) => ({
      bookId: str(s?.bookId),
      bookName: str(s?.bookName),
      start: str(s?.start),
      end: str(s?.end),
      ms: num(s?.ms),
      chapterTitle: str(s?.chapterTitle),
    }))
  const last7Days: ProfileDay[] = (Array.isArray(src.last7Days) ? src.last7Days : []).map((d) => ({
    date: str(d?.date),
    label: str(d?.label),
    ms: num(d?.ms),
  }))
  const heat: ProfileHeatDay[] = (Array.isArray(src.heat) ? src.heat : []).map((d) => ({
    date: str(d?.date),
    ms: num(d?.ms),
  }))
  const hasStats = typeof src.hasStats === 'boolean'
    ? src.hasStats
    : books.length > 0 || sessions.length > 0 || num(src.totalMs) > 0
  // #t211b 笔记列表:已知字段归一,其余字段原样保留(展开后再覆盖)。
  const notes: ProfileNotesState = {
    list: (Array.isArray(src.notes?.list) ? src.notes!.list : [])
      .filter((n) => n != null && typeof n === 'object')
      .map((n) => ({
        ...(n as Record<string, unknown>),
        id: str((n as NoteItem).id),
        type: (n as NoteItem).type === 'underline' ? 'underline' : 'note',
        quote: str((n as NoteItem).quote),
        content: str((n as NoteItem).content),
        bookName: str((n as NoteItem).bookName),
        chapterTitle: str((n as NoteItem).chapterTitle),
        chapterIndex: (n as NoteItem).chapterIndex == null ? undefined : num((n as NoteItem).chapterIndex),
        updatedAt: str((n as NoteItem).updatedAt),
        createdAt: str((n as NoteItem).createdAt),
      })) as NoteItem[],
    busy: src.notes?.busy === true,
    error: str(src.notes?.error),
  }
  const noteEditor: ProfileNoteEditorState = {
    open: src.noteEditor?.open === true,
    noteId: str(src.noteEditor?.noteId),
    text: str(src.noteEditor?.text),
    quote: str(src.noteEditor?.quote),
    busy: src.noteEditor?.busy === true,
  }
  const settings: ProfileSettingsState = {
    storageSummary: str(src.settings?.storageSummary),
    quotaWarning: str(src.settings?.quotaWarning),
    version: str(src.settings?.version),
    dataDir: str(src.settings?.dataDir),
    theme: str(src.settings?.theme),
  }
  const autoTask: ProfileAutoTaskState = {
    enabled: src.autoTask?.enabled === true,
    intervalMinutes: num(src.autoTask?.intervalMinutes),
    target: str(src.autoTask?.target),
    busy: src.autoTask?.busy === true,
    notice: str(src.autoTask?.notice),
    lastAt: str(src.autoTask?.lastAt),
    lastMessage: str(src.autoTask?.lastMessage),
  }
  const statsClear: ProfileStatsClearState = {
    open: src.statsClear?.open === true,
    busy: src.statsClear?.busy === true,
  }
  // #t211c 备份 job 归一:非对象 → null;对象保留原引用(幂等锚)。
  const backupJob = asRecord(src.backup?.job)
  const backup: ProfileBackupState = {
    job: backupJob,
    busy: src.backup?.busy === true,
    message: textOf(src.backup?.message),
    password: textOf(src.backup?.password),
    download: normalizeBackupDownload(src.backup?.download),
    fontCount: num(src.backup?.fontCount),
    hasJob: backupJob !== null,
    running: profileIsBackupRunning(backupJob),
    statusText: profileBackupStatusText(backupJob),
    stageText: profileBackupStageText(backupJob),
    percent: profileBackupPercent(backupJob),
    skippedNote: profileBackupCoverNote(backupJob),
    error: backupJob !== null && backupJob.status === 'failed'
      ? str(backupJob.error) || PROFILE_BACKUP_ERROR_FALLBACK
      : '',
    fileName: backupJob !== null ? str(backupJob.fileName) : '',
    light: backupJob !== null && Boolean(backupJob.light),
    status: backupJob !== null ? str(backupJob.status) : '',
  }
  // #t211c 导入 job 归一:preview 非对象 → null(预览弹窗不展开)。
  const importJob = asRecord(src.backupImport?.job)
  const importPreview = importJob !== null ? asRecord(importJob.preview) : null
  const importStatus = importJob !== null ? str(importJob.status) : ''
  const backupImport: ProfileBackupImportState = {
    job: importJob,
    busy: src.backupImport?.busy === true,
    uploading: src.backupImport?.uploading === true,
    message: textOf(src.backupImport?.message),
    password: textOf(src.backupImport?.password),
    hasJob: importJob !== null,
    running: profileIsBackupImportRunning(importJob),
    statusText: profileBackupImportStatusText(importJob),
    stageText: profileBackupImportStageText(importJob),
    percent: profileBackupImportPercent(importJob),
    error: importJob !== null && importJob.status === 'failed'
      ? str(importJob.error) || PROFILE_BACKUP_IMPORT_ERROR_FALLBACK
      : '',
    fileName: importJob !== null ? str(importJob.fileName) : '',
    status: importStatus,
    preview: importPreview,
    previewOpen: importStatus === 'paused' && importPreview !== null,
    rows: profileBackupImportRows(importJob),
    themeRow: normalizeBackupThemeRow(importPreview),
    coverCount: importPreview !== null ? num(importPreview.covers) : 0,
    fontCount: importPreview !== null ? num(importPreview.fonts) : 0,
    settingLabels: profileBackupImportSettingLabels(importJob),
    notIncluded: normalizeBackupStringList(importPreview?.notIncluded),
    warnings: normalizeBackupStringList(importPreview?.warnings),
  }
  // -- #t211d WebDAV 卡归一(config/draft/test/latestBackup/transfer 全归一,派生只读) --
  const webdav = normalizeWebdav(src.webdav)
  return {
    busy: src.busy === true,
    error: str(src.error),
    hasStats,
    todayMs: num(src.todayMs),
    totalMs: num(src.totalMs),
    last30Ms: num(src.last30Ms),
    streak: profileStreak(src),
    hours: profileStatsHours(src.hours),
    last7Days,
    heat,
    books,
    booksExpanded: src.booksExpanded === true,
    sessions,
    shortcuts: {
      sourcesCount: num(src.shortcuts?.sourcesCount),
      storageBytes: num(src.shortcuts?.storageBytes),
      rssUnread: num(src.shortcuts?.rssUnread),
    },
    notes,
    noteEditor,
    settings,
    autoTask,
    statsClear,
    backup,
    backupImport,
    webdav,
  }
}

// ---------------------------------------------------------------------------
// 纯函数助手(口径逐字对齐旧 App.vue @c46d098)
// ---------------------------------------------------------------------------

const pad2 = (n: number): string => String(n).padStart(2, '0')

/** 旧 formatStatDate(L3663):同年 M月D日;跨年 YYYY年M月D日;无效/空 —。 */
export function profileStatDate(raw: string): string {
  if (!raw) return '—'
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) return '—'
  const now = new Date()
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日`
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`
}

/** 旧 shortDuration(L2235):柱值/摘要短文案。 */
export function profileShortDuration(ms: number): string {
  const value = Number(ms) || 0
  if (value <= 0) return '0 分'
  if (value < 3_600_000) return `${Math.max(1, Math.round(value / 60_000))} 分`
  const hours = value / 3_600_000
  return hours < 10 ? `${hours.toFixed(1)} 时` : `${Math.round(hours)} 时`
}

/** 旧 compactDuration(L3393):周柱值,0 → 空串。 */
export function profileCompactDuration(ms: number): string {
  if (!ms) return ''
  const minutes = Math.round(ms / 60_000)
  if (minutes < 60) return `${minutes} 分`
  const hours = ms / 3_600_000
  return hours >= 10 ? `${Math.round(hours)} 时` : `${hours.toFixed(1)} 时`
}

/** 旧 formatBytes(L3401):存储快捷入口。 */
export function profileFormatBytes(bytes: number): string {
  const size = Number(bytes) || 0
  if (size < 1024) return `${size} B`
  if (size < 1024 ** 2) return `${(size / 1024).toFixed(1)} KB`
  if (size < 1024 ** 3) return `${(size / 1024 ** 2).toFixed(1)} MB`
  if (size < 1024 ** 4) return `${(size / 1024 ** 3).toFixed(1)} GB`
  return `${(size / 1024 ** 4).toFixed(2)} TB`
}

/**
 * 旧 heatWeeks(L3612):周日开头补空位,按 7 切周;空数组 → []。
 * 元素 null = 补位空格(绘制时画空格子,不进语义/命中)。
 */
export function profileHeatWeeks(days: ProfileHeatDay[]): Array<Array<ProfileHeatDay | null>> {
  if (!Array.isArray(days) || days.length === 0) return []
  const lead = new Date(`${days[0].date}T00:00:00`).getDay()
  const safeLead = Number.isFinite(lead) ? Math.max(0, lead) : 0
  const cells: Array<ProfileHeatDay | null> = Array.from({ length: safeLead }, () => null)
  for (const day of days) cells.push(day)
  while (cells.length % 7 !== 0) cells.push(null)
  const weeks: Array<Array<ProfileHeatDay | null>> = []
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7))
  return weeks
}

/** 旧 heatLevel(L3634):0=0、<10min=1、<30min=2、<60min=3、否则 4。 */
export function profileHeatLevel(ms: number): number {
  if (!ms) return 0
  if (ms < 10 * 60_000) return 1
  if (ms < 30 * 60_000) return 2
  if (ms < 60 * 60_000) return 3
  return 4
}

/** 旧 heatTitle(L3642):`formatStatDate(date) · 时长(>0)/没读`。 */
export function profileHeatTitle(day: { date: string; ms: number }): string {
  const ms = Number(day?.ms) || 0
  return `${profileStatDate(str(day?.date))} · ${ms > 0 ? formatReadingDuration(ms) : '没读'}`
}

/** 旧热力 role=img aria-label:`近一年阅读热力，连续 N 天`。 */
export function profileHeatAria(streak: number): string {
  const v = Number(streak) || 0
  return `${PROFILE_HEAT_ARIA_PREFIX} ${v > 0 ? v : 0} 天`
}

/**
 * 柱高百分比(旧 statsBarHeight L3658 / hourBarHeight L3646 同口径):
 * `round(max(0,ms) / max(1,maxMs) * 100)`;不钳上界(与旧一致,
 * 调用方保证 ms ≤ maxMs;maxMs 缺省按 1 计)。
 */
export function profileBarPercent(ms: number, maxMs: number): number {
  const value = Math.max(0, Number(ms) || 0)
  const max = Math.max(1, Number(maxMs) || 0)
  return Math.round((value / max) * 100)
}

/** 旧 statsHours(L3626):24 补 0,非法归 0,负数归 0。 */
export function profileStatsHours(hours: unknown): number[] {
  const out = new Array<number>(24).fill(0)
  if (!Array.isArray(hours)) return out
  for (let i = 0; i < 24 && i < hours.length; i++) {
    const v = Number(hours[i]) || 0
    out[i] = v > 0 ? v : 0
  }
  return out
}

/** 旧 statsHoursMax(L3630):至少 1(柱高分母)。 */
export function profileStatsHoursMax(hours: number[]): number {
  let max = 0
  if (Array.isArray(hours)) {
    for (const v of hours) max = Math.max(max, Number(v) || 0)
  }
  return Math.max(1, max)
}

/** 旧 visibleStatsBooks(L3600):收起 slice(0,50);展开全给。 */
export function profileVisibleBooks(books: ProfileBook[], expanded: boolean): ProfileBook[] {
  const list = Array.isArray(books) ? books : []
  return expanded ? list.slice() : list.slice(0, PROFILE_RANK_LIMIT)
}

/** 旧 statsSessions(L3631):slice(0,8)。 */
export function profileSessionList(sessions: ProfileSession[] | undefined): ProfileSession[] {
  if (!Array.isArray(sessions)) return []
  return sessions.slice(0, PROFILE_SESSION_LIMIT)
}

/** 旧 statsStreak(L3632):非数/负 → 0。 */
export function profileStreak(stats: { streak?: unknown } | null | undefined): number {
  const v = Number(stats?.streak) || 0
  return v > 0 ? v : 0
}

/** 旧 last7TotalMs(L3607):reduce 求和,非法日归 0。 */
export function profileLast7TotalMs(days: ProfileDay[] | undefined): number {
  if (!Array.isArray(days)) return 0
  return days.reduce((sum, day) => sum + (Number(day?.ms) || 0), 0)
}

/** 周柱分母:max(1, 各日 ms 最大),与旧口径一致。 */
export function profileLast7MaxMs(days: ProfileDay[] | undefined): number {
  let max = 0
  if (Array.isArray(days)) {
    for (const day of days) max = Math.max(max, Number(day?.ms) || 0)
  }
  return Math.max(1, max)
}

/** 摘要 hint「日均可读」分母(旧 `Math.round(last7TotalMs/7)`)。 */
export function profileLast7DailyAvgMs(totalMs: number): number {
  const total = Number(totalMs) || 0
  return total > 0 ? Math.round(total / 7) : 0
}

/** 旧 sessionRange(L3650):`formatStatDate(start) HH:MM–HH:MM`;无效 → ''。 */
export function profileSessionRange(session: { start: string; end: string }): string {
  const s = new Date(str(session?.start))
  const e = new Date(str(session?.end))
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return ''
  return `${profileStatDate(str(session.start))} ${pad2(s.getHours())}:${pad2(s.getMinutes())}–${pad2(e.getHours())}:${pad2(e.getMinutes())}`
}

/** 旧时段列 title:`${hour} 点 ${ms>0?formatReadingDuration(ms):'没读'}`。 */
export function profileHourTitle(hour: number, ms: number): string {
  const value = Number(ms) || 0
  return `${hour} 点 ${value > 0 ? formatReadingDuration(value) : '没读'}`
}

/** 旧周柱 track title:原始 date + 时长(旧 `${day.date} ${formatReadingDuration(day.ms)}`)。 */
export function profileWeekTrackTitle(day: { date: string; ms: number }): string {
  return `${str(day?.date)} ${formatReadingDuration(Number(day?.ms) || 0)}`
}

/** 旧 stats-more aria-label(收起态:`展开其余 N 本`;展开态:`收起其余书目`)。 */
export function profileMoreAriaLabel(totalBooks: number, expanded: boolean): string {
  if (expanded) return '收起其余书目'
  const rest = Math.max(0, (Number(totalBooks) || 0) - PROFILE_RANK_LIMIT)
  return `展开其余 ${rest} 本`
}

/** 旧 stats-more 按钮文字(收起/展开)。 */
export function profileMoreText(expanded: boolean): string {
  return expanded ? '收起' : '展开'
}

/** 快捷入口四钮可见文字(旧 span+b 拼接;数字/单位齐备,语义 name 非空)。 */
export function profileShortcutNames(shortcuts: ProfileShortcuts): {
  sources: string
  storage: string
  search: string
  rss: string
} {
  const s = shortcuts ?? { sourcesCount: 0, storageBytes: 0, rssUnread: 0 }
  return {
    sources: `书源 ${num(s.sourcesCount)} 个`,
    storage: `存储 ${profileFormatBytes(s.storageBytes)}`,
    search: '搜索 找一本书',
    rss: `订阅 ${num(s.rssUnread)} 未读`,
  }
}

/** 摘要格语义名:标签+值+hint 拼接(恒非空;空 name 会使整帧语义中断)。 */
export function profileSummaryTileName(label: string, value: string, hint: string): string {
  return [label, value, hint]
    .map((part) => str(part).trim())
    .filter(Boolean)
    .join(' ')
}

/** 排行行语义名:书名+已删除+时长+占比·章节+最后阅读(恒非空)。 */
export function profileBookItemName(book: ProfileBook): string {
  const name = str(book?.name).trim() || '未命名'
  const duration = formatReadingDuration(num(book?.readMs))
  const deleted = book?.deleted === true ? '，已删除' : ''
  const percent = `${num(book?.percent)}%`
  const chapter = str(book?.chapterTitle).trim() || `第 ${num(book?.chapterIndex) + 1} 章`
  const lastRead = book?.lastReadAt ? `，最后阅读 ${profileStatDate(str(book.lastReadAt))}` : ''
  return `${name}${deleted}，${duration}，${percent} · ${chapter}${lastRead}`
}

/** 会话行语义名:书名+时长+时间范围+章节(恒非空)。 */
export function profileSessionItemName(session: ProfileSession): string {
  const name = str(session?.bookName).trim() || '未知书目'
  const duration = formatReadingDuration(num(session?.ms))
  const range = profileSessionRange(session)
  const chapter = str(session?.chapterTitle).trim()
  return `${name}，${duration}${range ? `，${range}` : ''}${chapter ? ` · ${chapter}` : ''}`
}

// ---------------------------------------------------------------------------
// #t211b 纯函数助手(口径逐字对齐旧 App.vue @1e71c61)
// ---------------------------------------------------------------------------

/**
 * 旧 storageQuotaWarning(L2350):quota 为 0 或 used/quota<0.8 → ''。
 * 注意 quota 口径是 storageUsage.quota.bytes(不是 total.bytes)。
 */
export function profileStorageQuotaWarning(used: unknown, quota: unknown): string {
  const u = Number(used) || 0
  const q = Number(quota) || 0
  if (!q || u / q < 0.8) return ''
  return `媒体缓存已用 ${Math.round((u / q) * 100)}%，接近配额，建议按书清理`
}

/** 旧 storageProfileSummary(L2358):无数据 → 「存储占用统计中…」。 */
export function profileStorageSummary(
  usage: { total?: { bytes?: unknown }; media?: { bytes?: unknown } } | null | undefined,
): string {
  if (!usage) return PROFILE_STORAGE_LOADING
  const total = profileFormatBytes(Number(usage.total?.bytes ?? 0) || 0)
  const media = profileFormatBytes(Number(usage.media?.bytes ?? 0) || 0)
  return `存储占用 ${total}（媒体缓存 ${media}）`
}

/** 主题钮可见文字(旧 `BUILTIN_THEMES[themeName].name`);未知主题 → ''。 */
export function profileThemeName(name: string): string {
  const key = BUILTIN_THEME_NAMES.find((n) => n === name)
  return key ? BUILTIN_THEMES[key].name : ''
}

/** 旧 about 行(L11364):`墨读 v{{version}} · GPL-3.0 · 数据目录 {{dataDir||'—'}}`。 */
export function profileAboutLine(version: unknown, dataDir: unknown): string {
  return `墨读 v${str(version)} · GPL-3.0 · 数据目录 ${str(dataDir) || '—'}`
}

/** 笔记行 tag(旧 `{{note.type==='underline'?'划线':'笔记'}}`)。 */
export function profileNoteLabel(note: NoteItem): string {
  return note?.type === 'underline' ? '划线' : '笔记'
}

/** 笔记引文(旧 `{{note.quote||note.content||'（空）'}}`)。 */
export function profileNoteQuote(note: NoteItem): string {
  return str(note?.quote) || str(note?.content) || '（空）'
}

/** 笔记正文(旧 `v-if="note.type==='note'&&note.content"`:仅笔记且 content 非空)。 */
export function profileNoteBody(note: NoteItem): string {
  return note?.type === 'note' ? str(note?.content) : ''
}

/**
 * 笔记 meta(旧 `{{note.bookName||'未知书目'}} · {{note.chapterTitle||第 N 章}} ·
 * {{formatStatDate(note.updatedAt||note.createdAt)}}`)。
 * 防御性偏离:chapterIndex 非法(旧 Number(undefined)=NaN 会出「第 NaN 章」)归 0。
 */
export function profileNoteMeta(note: NoteItem): string {
  const book = str(note?.bookName) || '未知书目'
  const chapter = str(note?.chapterTitle) || `第 ${profileChapterNo(note?.chapterIndex) + 1} 章`
  const date = profileStatDate(str(note?.updatedAt) || str(note?.createdAt))
  return `${book} · ${chapter} · ${date}`
}

const profileChapterNo = (v: unknown): number => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

/** 笔记行语义名:tag+quote+meta(恒非空;空 name 会使整帧语义中断)。 */
export function profileNoteItemName(note: NoteItem): string {
  return [profileNoteLabel(note), profileNoteQuote(note), profileNoteMeta(note)].join('，')
}

/** 自动任务间隔 7 项(旧 autoTaskIntervalOptions 逐字)。 */
export function profileAutoTaskIntervalOptions(): Array<{ value: number; label: string }> {
  return [
    { value: 15, label: '每 15 分钟' },
    { value: 30, label: '每 30 分钟' },
    { value: 60, label: '每 1 小时' },
    { value: 180, label: '每 3 小时' },
    { value: 360, label: '每 6 小时' },
    { value: 720, label: '每 12 小时' },
    { value: 1440, label: '每天' },
  ]
}

/** 自动任务目标 2 项(旧 autoTaskTargetOptions 逐字)。 */
export function profileAutoTaskTargetOptions(): Array<{ value: string; label: string }> {
  return [
    { value: 'shelf', label: '更新书架目录' },
    { value: 'sources', label: '刷新订阅源' },
  ]
}

/** 间隔下拉选中值文案;未命中选项 → `N 分钟`。 */
export function profileAutoTaskIntervalLabel(minutes: unknown): string {
  const v = Number(minutes) || 0
  const opt = profileAutoTaskIntervalOptions().find((o) => o.value === v)
  return opt ? opt.label : `${v} 分钟`
}

/** 自动任务上次结果行(旧 `上次 {{lastAt}}：{{lastMessage}}`)。 */
export function profileAutoTaskLastText(state: { lastAt?: string; lastMessage?: string } | null | undefined): string {
  return `上次 ${str(state?.lastAt)}：${str(state?.lastMessage)}`
}

/** 笔记刷新钮文字(busy 两态)。 */
export function profileNotesRefreshText(busy: boolean): string {
  return busy ? PROFILE_NOTES_REFRESH_BUSY : PROFILE_NOTES_REFRESH_LABEL
}

/** 立即执行钮文字(busy 两态)。 */
export function profileAutoTaskRunText(busy: boolean): string {
  return busy ? PROFILE_AUTO_TASK_RUN_BUSY : PROFILE_AUTO_TASK_RUN_LABEL
}

/** 编辑弹窗保存钮 disabled 门控(busy 才禁用)。 */
export function profileNoteEditorSaveDisabled(editor: { busy?: boolean } | null | undefined): boolean {
  return editor?.busy === true
}

/** 确认清空钮文字(busy 两态)。 */
export function profileStatsClearConfirmText(busy: boolean): string {
  return busy ? PROFILE_STATS_CLEAR_CONFIRM_BUSY : PROFILE_STATS_CLEAR_CONFIRM_LABEL
}

/**
 * #t211b 值变更事件口径(同 sourcesFieldEmitsValue L346 思路):
 * select 字段(auto-task-interval/target)只认 change;文本字段
 * (note-edit-text textarea)只认 input。失焦派生的 blur/change 记录不上抛,
 * 防幽灵动作(画布点击使 textarea 失焦会派生 blur + change-on-blur)。
 */
export function profileFieldEmitsValue(fieldId: string, type: string): boolean {
  if (fieldId === 'auto-task-interval' || fieldId === 'auto-task-target') return type === 'change'
  return type === 'input'
}

// ---------------------------------------------------------------------------
// #t211c 备份卡/导入预览纯助手(口径逐字镜像 App.vue@ed34732 L2542–2575、
// L2757–2830、L3064)。全部接受 unknown:非对象归 null(与旧 job?. 可选链
// 语义等价),不因怪值抛错。
// ---------------------------------------------------------------------------

/** 旧 isBackupRunning(L2542):status 为 running 或 queued。 */
export function profileIsBackupRunning(job: unknown): boolean {
  const j = asRecord(job)
  return j !== null && (j.status === 'running' || j.status === 'queued')
}

/** 旧 backupStatusText(L2546):全枚举;未知 status 兜底 String(status ?? '')。 */
export function profileBackupStatusText(job: unknown): string {
  const j = asRecord(job)
  if (j === null) return ''
  if (j.status === 'queued') return '排队中'
  if (j.status === 'running') return '备份中'
  if (j.status === 'done') return '已完成'
  if (j.status === 'cancelled') return '已取消'
  return j.status === 'failed' ? '失败' : str(j.status)
}

/** 旧 backupStageText(L2556):stageText 优先;stage 兜底枚举;其它 ''。 */
export function profileBackupStageText(job: unknown): string {
  const j = asRecord(job)
  if (j === null) return ''
  if (j.stageText) return str(j.stageText)
  const stage = str(j.stage)
  if (stage === 'collecting') return '整理数据'
  if (stage === 'covers') return '打包封面'
  if (stage === 'manifest') return '写入清单'
  if (stage === 'packing') return '压缩文件'
  return ''
}

/** 旧 backupPercent(L2567):total 假值 → 0;否则 clamp(round(completed/total*100),0,100)。 */
export function profileBackupPercent(job: unknown): number {
  const j = asRecord(job)
  const total = j !== null ? num(j.total) : 0
  if (!total) return 0
  const done = j !== null ? num(j.completed) : 0
  return Math.max(0, Math.min(100, Math.round((done / total) * 100)))
}

/** 旧 backupCoverNote(L3064):skippedCovers>0 → 提示文案;否则 ''。 */
export function profileBackupCoverNote(job: unknown): string {
  const j = asRecord(job)
  const skipped = j !== null ? num(j.skippedCovers) : 0
  if (!skipped) return ''
  return `有 ${skipped} 张封面因超过 2MB 或取不到未打包`
}

/** 旧 isBackupImportRunning(L2757):status 为 running 或 queued。 */
export function profileIsBackupImportRunning(job: unknown): boolean {
  const j = asRecord(job)
  return j !== null && (j.status === 'running' || j.status === 'queued')
}

/** 旧 backupImportStatusText(L2776):running 按 stage 三分支(upload/preview/其它)。 */
export function profileBackupImportStatusText(job: unknown): string {
  const j = asRecord(job)
  if (j === null) return ''
  if (j.status === 'queued') return '排队中'
  if (j.status === 'running') {
    if (j.stage === 'upload') return '上传中'
    return j.stage === 'preview' ? '校验中' : '导入中'
  }
  if (j.status === 'paused') return '待确认'
  if (j.status === 'done') return '已完成'
  if (j.status === 'cancelled') return '已取消'
  return j.status === 'failed' ? '失败' : str(j.status)
}

/** 旧 backupImportStageText(L2790):stageText 优先;preview/apply 兜底;其它 ''。 */
export function profileBackupImportStageText(job: unknown): string {
  const j = asRecord(job)
  if (j === null) return ''
  if (j.stageText) return str(j.stageText)
  if (j.stage === 'preview') return '正在校验备份'
  if (j.stage === 'apply') return '正在写入数据'
  return ''
}

/** 旧 backupImportPercent(L2797):与 backupPercent 同式。 */
export function profileBackupImportPercent(job: unknown): number {
  const j = asRecord(job)
  const total = j !== null ? num(j.total) : 0
  if (!total) return 0
  const done = j !== null ? num(j.completed) : 0
  return Math.max(0, Math.min(100, Math.round((done / total) * 100)))
}

/** 旧 backupImportRows 的固定 10 键序(L2804)。 */
const PROFILE_BACKUP_IMPORT_ROW_LABELS: Array<[string, string]> = [
  ['books', '书目'],
  ['sources', '书源'],
  ['bookmarks', '书签'],
  ['notes', '笔记'],
  ['progress', '阅读进度'],
  ['groups', '分组'],
  ['dictRules', '字典规则'],
  ['subscriptions', '订阅'],
  ['replaceRules', '替换规则'],
  ['readConfigs', '单书设置'],
]

/**
 * 旧 backupImportRows(L2804):固定 10 键序;行 = {key,label,...preview[key]},
 * 仅保留 total>0。数值归一(旧模板渲染原值,展示等价);key/label 固定为
 * 数据键(不被 preview[key] 展开覆盖,弹窗行节点 id 需要)。
 */
export function profileBackupImportRows(job: unknown): ProfileBackupImportRow[] {
  const j = asRecord(job)
  const preview = j !== null ? asRecord(j.preview) : null
  if (preview === null) return []
  return PROFILE_BACKUP_IMPORT_ROW_LABELS
    .map(([key, label]) => {
      const cell = asRecord(preview[key])
      return {
        key,
        label,
        added: cell !== null ? num(cell.added) : 0,
        updated: cell !== null ? num(cell.updated) : 0,
        skipped: cell !== null ? num(cell.skipped) : 0,
        total: cell !== null ? num(cell.total) : 0,
      }
    })
    .filter((row) => row.total > 0)
}

/** 旧 backupImportSettingLabels(L2824):preview.settings.added 键映射中文标签,未知回退键名。 */
export function profileBackupImportSettingLabels(job: unknown): string[] {
  const j = asRecord(job)
  const preview = j !== null ? asRecord(j.preview) : null
  const settings = preview !== null ? asRecord(preview.settings) : null
  const added = settings !== null && Array.isArray(settings.added) ? settings.added : []
  return added.map((key) => BACKUP_IMPORT_SETTING_LABELS[str(key)] ?? str(key))
}

/** download 块归一:非对象 → null;字段 str/num 归一(幂等)。 */
function normalizeBackupDownload(d: unknown): ProfileBackupDownload | null {
  const o = asRecord(d)
  if (o === null) return null
  return { url: str(o.url), fileName: str(o.fileName), expiresAt: num(o.expiresAt) }
}

/** 主题行归一:preview.themes.total>0 → {total,added,skipped};否则 null(旧 v-if themes?.total)。 */
function normalizeBackupThemeRow(
  preview: Record<string, unknown> | null,
): { total: number; added: number; skipped: number } | null {
  const themes = preview !== null ? asRecord(preview.themes) : null
  if (themes === null) return null
  const total = num(themes.total)
  if (total <= 0) return null
  return { total, added: num(themes.added), skipped: num(themes.skipped) }
}

/** 字符串列表归一:非数组 → [];空串滤掉(防御;旧 v-if ?.length / v-for 渲染)。 */
function normalizeBackupStringList(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  return v.map(str).filter((s) => s.length > 0)
}

// ---------------------------------------------------------------------------
// #t211d WebDAV 卡纯函数与归一(与旧 App.vue@5a3c335 语义逐字对齐)
// ---------------------------------------------------------------------------

/** 测试结果一行(旧 webdavTestText@3157):原因 + 状态码 + 耗时,「 · 」连接;
 *  空 message/0 状态码被 filter(Boolean) 滤掉;null/非对象 → ''。 */
export function profileWebdavTestText(result: unknown): string {
  const r = asRecord(result)
  if (r === null) return ''
  const parts = [str(r.message)]
  if (num(r.status)) parts.push(`HTTP ${str(r.status)}`)
  parts.push(`${num(r.elapsedMs)} ms`)
  return parts.filter(Boolean).join(' · ')
}

/** 传输进行中(旧 isWebdavTransferRunning@3175):running 或 queued;怪值安全。 */
export function profileIsWebdavTransferRunning(job: unknown): boolean {
  const j = asRecord(job)
  return j !== null && (j.status === 'running' || j.status === 'queued')
}

/** 传输状态 tag(旧 webdavTransferStatusText@3179):queued/running(按方向)/paused/
 *  done/cancelled/failed;其余 String(status ?? '');job 非对象 → ''。 */
export function profileWebdavTransferStatusText(job: unknown): string {
  const j = asRecord(job)
  if (j === null) return ''
  if (j.status === 'queued') return '排队中'
  if (j.status === 'running') return j.direction === 'upload' ? '上传中' : '取回中'
  if (j.status === 'paused') return '待确认'
  if (j.status === 'done') return '已完成'
  if (j.status === 'cancelled') return '已取消'
  return j.status === 'failed' ? '失败' : str(j.status)
}

/** 传输百分比(旧 webdavTransferPercent@3189):total≤0 → 0;否则 clamp0-100 四舍五入。 */
export function profileWebdavTransferPercent(job: unknown): number {
  const j = asRecord(job)
  const total = j !== null ? num(j.total) : 0
  if (!total) return 0
  const done = j !== null ? num(j.completed) : 0
  return Math.max(0, Math.min(100, Math.round((done / total) * 100)))
}

/** 字节进度(旧 webdavTransferBytesText@3196):已传 0 → '';有总量「已传 / 总共」,否则只显已传。 */
export function profileWebdavTransferBytesText(job: unknown): string {
  const j = asRecord(job)
  const done = j !== null ? num(j.completed) : 0
  if (!done) return ''
  const total = j !== null ? num(j.total) : 0
  return total ? `${profileFormatBytes(done)} / ${profileFormatBytes(total)}` : profileFormatBytes(done)
}

/** 配置归一:非对象 → null(未配置);字段 str/bool 归一(幂等)。 */
function normalizeWebdavConfig(c: unknown): ProfileWebdavConfig | null {
  const o = asRecord(c)
  if (o === null) return null
  return {
    url: str(o.url),
    username: str(o.username),
    hasPassword: o.hasPassword === true,
    allowPrivate: o.allowPrivate === true,
  }
}

/** 草稿归一:缺省全空;password 恒透传(宿主 reset 决定,壳不猜)。 */
function normalizeWebdavDraft(d: unknown): ProfileWebdavDraft {
  const o = asRecord(d)
  return {
    url: o !== null ? str(o.url) : '',
    username: o !== null ? str(o.username) : '',
    password: o !== null ? str(o.password) : '',
    allowPrivate: o !== null && o.allowPrivate === true,
  }
}

/** 测试结果归一:非对象 → null;text 由归一字段重算(幂等:归一形再归一稳定)。 */
function normalizeWebdavTest(t: unknown): ProfileWebdavTest | null {
  const o = asRecord(t)
  if (o === null) return null
  const status = typeof o.status === 'number' && Number.isFinite(o.status) ? o.status : null
  const elapsedMs = num(o.elapsedMs)
  const message = str(o.message)
  return {
    ok: o.ok === true,
    code: str(o.code),
    status,
    elapsedMs,
    message,
    text: profileWebdavTestText({ message, status, elapsedMs }),
  }
}

/** 最近备份摘要归一:非对象 → null;字段 str(幂等)。 */
function normalizeWebdavLatestBackup(b: unknown): ProfileWebdavLatestBackup | null {
  const o = asRecord(b)
  if (o === null) return null
  return { status: str(o.status), fileName: str(o.fileName), id: str(o.id) }
}

/** 传输 job 派生(旧模板 webdavTransferJob 分支全枚举;job 保原引用作幂等锚)。 */
function normalizeWebdavTransfer(t: unknown): ProfileWebdavTransferState {
  const o = asRecord(t)
  const job = o !== null ? asRecord(o.job) : null
  const busy = o !== null && o.busy === true
  const message = o !== null ? str(o.message) : ''
  const status = job !== null ? str(job.status) : ''
  const isRunning = job !== null && (status === 'running' || status === 'queued')
  const fileName = job !== null ? str(job.fileName) : ''
  const paused = status === 'paused'
  const failed = status === 'failed'
  const cancelled = status === 'cancelled'
  return {
    job: job as Record<string, unknown> | null,
    busy,
    message,
    hasJob: job !== null,
    isRunning,
    running: isRunning,
    statusText: profileWebdavTransferStatusText(job),
    // 旧模板 job.direction === "upload" ? 上传 : 取回;job=null 传输区不渲染 → ''。
    directionText: job === null
      ? ''
      : job.direction === 'upload'
        ? PROFILE_WEBDAV_DIRECTION_UPLOAD
        : PROFILE_WEBDAV_DIRECTION_DOWNLOAD,
    stageText: job !== null ? str(job.stageText) : '',
    bytesText: profileWebdavTransferBytesText(job),
    percent: profileWebdavTransferPercent(job),
    hasTotal: job !== null && num(job.total) > 0,
    error: failed ? str(job?.error) || PROFILE_WEBDAV_TRANSFER_ERROR_FALLBACK : '',
    paused,
    failed,
    cancelled,
    done: status === 'done',
    retryAvailable: failed || cancelled,
    fileName,
    confirmNote: paused ? `${PROFILE_WEBDAV_CONFIRM_NOTE_PREFIX}${fileName}${PROFILE_WEBDAV_CONFIRM_NOTE_SUFFIX}` : '',
    cancelDisabled: busy,
    confirmDisabled: busy,
    dismissDisabled: busy,
    retryDisabled: busy,
  }
}

/** WebDAV 卡整块归一(旧模板 webdav* refs 全枚举;派生只读,怪值安全)。 */
function normalizeWebdav(src: unknown): ProfileWebdavState {
  const o = asRecord(src)
  const config = normalizeWebdavConfig(o?.config)
  const draft = normalizeWebdavDraft(o?.draft)
  const saving = o?.saving === true
  const busy = o?.busy === true
  const message = str(o?.message)
  const error = str(o?.error)
  const clearOpen = o?.clearOpen === true
  const test = normalizeWebdavTest(o?.test)
  const latestBackup = normalizeWebdavLatestBackup(o?.latestBackup)
  const transfer = normalizeWebdavTransfer(o?.transfer)
  const downloadName = str(o?.downloadName)
  const downloadPassword = str(o?.downloadPassword)
  const configured = config !== null && config.url.length > 0
  const hasPassword = config !== null && config.hasPassword
  return {
    config,
    draft,
    saving,
    busy,
    message,
    error,
    clearOpen,
    test,
    latestBackup,
    downloadName,
    downloadPassword,
    transfer,
    configured,
    statusText: configured ? PROFILE_WEBDAV_CONFIGURED : PROFILE_WEBDAV_UNCONFIGURED,
    hasPassword,
    passwordPlaceholder: hasPassword ? PROFILE_WEBDAV_PASSWORD_SET_PLACEHOLDER : PROFILE_WEBDAV_PASSWORD_PLACEHOLDER,
    saveLabel: saving ? PROFILE_WEBDAV_SAVE_BUSY : PROFILE_WEBDAV_SAVE_LABEL,
    testLabel: busy ? PROFILE_WEBDAV_TEST_BUSY : PROFILE_WEBDAV_TEST_LABEL,
    saveDisabled: saving,
    testDisabled: busy || draft.url.length === 0,
    uploadNote: latestBackup !== null && latestBackup.status === 'done' && latestBackup.fileName.length > 0
      ? `${PROFILE_WEBDAV_UPLOAD_NOTE_PREFIX}${latestBackup.fileName}`
      : PROFILE_WEBDAV_UPLOAD_NOTE_DEFAULT,
    uploadDisabled: transfer.busy || transfer.isRunning
      || latestBackup === null || latestBackup.status !== 'done',
    downloadDisabled: transfer.busy || transfer.isRunning,
  }
}
