/**
 * GPU 应用壳与首页场景(卡 t205a,规格 #194)。
 *
 * 纯 TS:不 import Vue/React;可见文字/图形全部由共享 WebGL2 渲染层绘制
 * (createRenderer/Primitives/UiTextRenderer/FontManager),DOM 只保留
 * SemanticDomLayer 的透明语义节点与原生输入。生产接入(App.vue 切换入口)
 * 由 t205b 负责,本文件不碰 App.vue。
 *
 * 结构:
 * - 纯函数(homeGreeting/homeReadPrompt/homeTodayLabel/homeShortDuration/
 *   homeUpdateLabel/computeGpuAppShellLayout)供单测与 t205b 复用;
 * - GpuAppShellScene:单场景即绘模式,顶栏/导航/首页/提示/弹窗全在 canvas;
 * - mountGpuAppShell:创建渲染器、挂载场景与语义层,返回句柄。
 */

import {
  createRenderer,
  FontManager,
  SemanticDomLayer,
  type RenderInputEvent,
  type RenderScene,
  type RendererState,
  type RendererStatus,
  type RGBA,
  type SceneEnv,
  type SharedRenderer,
  mat3Scale,
} from '../render/index'
import { UiTextRenderer } from '../render/ui-text'
import { DomTextRenderer } from '../render/dom-text'
import { UI_THEMES, type UiRgb, type UiTokens } from '../render/ui-tokens'
import {
  SemanticRegistry,
  type SemanticNode,
  type SemanticRect,
  type SemanticRole,
  type SemanticStates,
} from '../render/ui-semantic'
import { mapClientToLogical } from '../render/coords'
import { coverCrop, imagePhase, type ImagePhase } from '../render/ui-image'
import {
  NativeInputLayer,
  type NativeFieldEventRecord,
  type NativeFieldOption,
  type NativeFieldSpec,
} from '../render/index'
import type { GpuShelfCard, GpuShelfPhase, GpuShelfView } from './gpu-shelf-bindings'
import {
  SHELF_TOOL_ACTIONS,
  SHELF_TOOL_MENU_ITEMS,
  SHELF_TOOL_REMOTE_URL_FIELD,
  SHELF_TOOL_URL_FIELD,
  canSubmitUrl,
  isShelfToolButtonDisabled,
  resolveShelfTools,
  type ShelfToolsFields,
} from './gpu-shelf-tools'
import {
  DETAIL_TOC_SMART_FIELD,
  DETAIL_DOWNLOAD_FROM_FIELD,
  DETAIL_DOWNLOAD_TO_FIELD,
  DETAIL_MEDIA_FROM_FIELD,
  DETAIL_MEDIA_TO_FIELD,
  DETAIL_EXPORT_FONT_FIELD,
  DETAIL_SIMULATE_DATE_FIELD,
  DETAIL_SIMULATE_START_CHAPTER_FIELD,
  DETAIL_SIMULATE_DAILY_FIELD,
  DETAIL_SIMULATE_FIELD_MAP,
  SHEET_HEADER_H,
  clampDetailRangeValue,
  detailDownloadStatusText,
  detailDownloadPercent,
  detailExportPercent,
  detailExportFailedChapters,
  detailExportStatusText,
  detailFormatBytes,
  detailJobRunning,
  detailMediaUnit,
  detailActionBusy,
  detailDockLabel,
  detailSheetLayout,
  detailSwitchErrorText,
  detailSwitchHeadText,
  detailSwitchCandidateKey,
  detailSwitchConfirmDisabled,
  detailSwitchConfirmLabel,
  detailSimulateFieldPayload,
  detailSimulateTogglePayload,
  detailSwitchVisible,
  detailSimulateVisible,
  normalizeSimulateDraft,
  detailMeta1Label,
  detailMeta2Label,
  detailPills,
  detailProgressText,
  detailReadStartLabel,
  detailReadtimeLabel,
  detailTocPage,
  normalizeDetailView,
  type GpuDetailAction,
  type GpuDetailBook,
  type GpuDetailDownloadView,
  type GpuDetailExportView,
  type GpuDetailJob,
  type GpuDetailMediaView,
  type GpuDetailSimulateField,
  type GpuDetailSimulateView,
  type GpuDetailSwitchView,
  type GpuDetailSummary,
  type GpuDetailView,
} from './gpu-detail-bindings'
import {
  SEARCH_KEY_FIELD,
  SEARCH_SCOPE_FIELD,
  normalizeSearchView,
  searchScopeOptions,
  searchScopeLabel,
  searchSubmitDisabled,
  searchProgressText,
  searchAllFailedMessage,
  searchEmptyMessage,
  searchIsAllFailed,
  searchIsEmpty,
  searchFailureCountText,
  searchSkippedMessage,
  searchErrorItemText,
  searchCoverGlyph,
  searchBookMeta2,
  searchBookSourceLabel,
  searchBookAriaLabel,
  searchResultRows,
  SEARCH_RESULT_ROW_HEIGHT,
  SEARCH_RESULT_COVER_WIDTH,
  type GpuSearchAction,
  type GpuSearchBook,
  type GpuSearchError,
  type GpuSearchScopeOption,
  type GpuSearchSkipped,
  type GpuSearchView,
} from './gpu-search-bindings'
import {
  EXPLORE_QUERY_FIELD,
  normalizeExploreView,
  exploreSectionsOf,
  exploreFilterSections,
  exploreTotalSources,
  exploreSubtitle,
  exploreCountLabel,
  exploreSectionCountLabel,
  exploreSourceTitle,
  exploreGroupName,
  exploreVisibleCategories,
  exploreMoreLabel,
  exploreIsActiveCategory,
  exploreRefreshLabel,
  exploreRetryLabel,
  exploreEmptyRetryLabel,
  exploreLoadMoreLabel,
  exploreBooksSubLabel,
  exploreBookMeta,
  exploreBookLastLabel,
  exploreBookSourceLabel,
  exploreBookAriaLabel,
  exploreCoverGlyph,
  exploreNoCategoryText,
  EXPLORE_LOAD_ERROR_TITLE,
  EXPLORE_EMPTY_TITLE,
  EXPLORE_EMPTY_MESSAGE,
  EXPLORE_FILTER_EMPTY_TITLE,
  EXPLORE_FILTER_EMPTY_MESSAGE,
  EXPLORE_BOOKS_ERROR_TITLE,
  EXPLORE_BOOKS_EMPTY_TITLE,
  EXPLORE_BOOKS_EMPTY_MESSAGE,
  exploreHasLoadError,
  exploreMainBranch,
  exploreBookRows,
  type GpuExploreAction,
  type GpuExploreBook,
  type GpuExploreView,
} from './gpu-explore-bindings'
import {
  SOURCE_FILTER_FIELD,
  SOURCE_GROUP_FILTER_FIELD,
  SOURCE_DOMAIN_FILTER_FIELD,
  SOURCE_SORT_FIELD,
  SOURCE_LOGIN_FILTER_FIELD,
  SOURCE_GROUP_NEW_FIELD,
  SOURCE_GROUP_DRAFT_PREFIX,
  SOURCES_SORT_OPTIONS,
  SOURCES_LOGIN_OPTIONS,
  normalizeSourcesView,
  normalizeSourcesSortValue,
  normalizeSourcesLoginValue,
  sourcesGroupFilterOptions,
  sourcesDomainFilterOptions,
  sourcesPageTitle,
  sourcesSubtitle,
  sourcesListCount,
  sourcesEmptyText,
  sourcesBatchCountText,
  sourcesCheckReportText,
  sourcesCheckProblemLine,
  sourcesCheckMoreText,
  sourcesCheckProblemSlice,
  sourcesOnlineReportText,
  sourcesOnlineRowText,
  sourcesOnlineResultLines,
  SOURCES_GROUP_HINT_TEXT,
  sourcesPageInfoText,
  sourcesOnlineCheckLabel,
  sourcesOnlineScopeText,
  sourcesAvatarGlyph,
  sourcesRowDisplayName,
  sourcesRowTypeName,
  sourcesRowAriaLabel,
  sourcesRowLayout,
  sourcesToolbarLayout,
  type SourcesToolbarLayoutResult,
  sourcesBatchLayout,
  sourcesPaginationLayout,
  sourcesFooterLayout,
  sourcesGroupSheetLayout,
  SOURCES_ROW_HEIGHT,
  sourcesTabPayload,
  sourcesFilterPayload,
  sourcesRowPayload,
  sourcesGroupDraftPayload,
  sourcesGroupSavePayload,
  sourcesGroupMovePayload,
  sourcesGroupRemovePayload,
  sourcesGroupNewPayload,
  sourcesPagePayload,
  SOURCE_IMPORT_TEXT_FIELD,
  SOURCE_IMPORT_JS_TEXT_FIELD,
  SOURCE_EDIT_NAME_FIELD,
  SOURCE_EDIT_URL_FIELD,
  SOURCE_EDIT_GROUP_FIELD,
  SOURCE_EDIT_TYPE_FIELD,
  SOURCE_EDIT_ENABLED_FIELD,
  SOURCE_EDIT_EXPLORE_FIELD,
  SOURCE_EDIT_JSON_FIELD,
  SOURCE_DEBUG_TYPE_FIELD,
  SOURCE_DEBUG_INPUT_FIELD,
  SOURCES_TYPE_OPTIONS,
  SOURCES_DEBUG_TYPE_OPTIONS,
  SOURCES_IMPORT_HINT_TEXT,
  SOURCES_QR_HINT_TEXT,
  SOURCES_EDIT_HINT_TEXT,
  SOURCES_DEBUG_HINT_TEXT,
  SOURCES_QR_CAMERA_GAP_TEXT,
  sourcesDebugCountText,
  sourcesDebugHeadText,
  sourcesDebugErrorLabel,
  sourcesDebugErrorText,
  sourcesDebugStackText,
  sourcesDebugText,
  sourcesDebugRequestText,
  sourcesDebugLogsText,
  sourcesDebugFoldLabel,
  sourcesDebugFoldsDefault,
  sourcesValuePayload,
  sourcesImportSheetLayout,
  sourcesQrSheetLayout,
  sourcesEditorLayout,
  sourcesModalFieldGate,
  sourcesFieldEmitsValue,
  DICT_QUERY_FIELD,
  DICT_IMPORT_TEXT_FIELD,
  DICT_EDIT_NAME_FIELD,
  DICT_EDIT_GROUP_FIELD,
  DICT_EDIT_URL_FIELD,
  DICT_EDIT_RULE_FIELD,
  DICT_EDIT_HEADER_FIELD,
  DICT_EDIT_ENABLED_FIELD,
  DICT_HINT_TEXT,
  DICT_EMPTY_TITLE_TEXT,
  DICT_EMPTY_DESC_TEXT,
  DICT_TRIAL_EMPTY_TITLE_TEXT,
  DICT_TRIAL_EMPTY_DESC_TEXT,
  DICT_ADD_LABEL,
  DICT_EXPORT_LABEL,
  DICT_IMPORT_FILE_LABEL,
  DICT_IMPORT_SUBMIT_LABEL,
  DICT_IMPORT_TEXTAREA_PLACEHOLDER,
  DICT_QUERY_PLACEHOLDER,
  DICT_SAVE_LABEL,
  DICT_CANCEL_LABEL,
  sourcesDictSubtitle,
  dictLookupLabel,
  dictTrialHintText,
  dictRuleName,
  dictRowAriaLabel,
  dictResultTabLabel,
  dictResultText,
  dictResultErrorText,
  dictEditorTitle,
  dictImportFilePayload,
  dictRulePayload,
  dictMovePayload,
  dictIdPayload,
  dictRowLayout,
  dictEmptyLayout,
  dictImportLayout,
  dictTrialLayout,
  dictEditorLayout,
  type GpuDictView,
  type GpuDictRule,
  type GpuDictResult,
  type GpuDictEditing,
  type SourcesDictRowLayoutResult,
  type SourcesDictEmptyLayout,
  type SourcesDictImportLayout,
  type SourcesDictTrialLayout,
  type SourcesDictEditorLayout,
  type GpuDebugResult,
  type GpuSourcesDebug,
  type GpuSourcesEditor,
  type GpuSourcesImportSheet,
  type SourcesDebugFolds,
  type GpuSourcesAction,
  type GpuSourcesRow,
  type GpuSourcesSort,
  type GpuSourcesLogin,
  type GpuSourcesView,
} from './gpu-sources-bindings'
import {
  RSS_SEARCH_FIELD,
  RSS_SOURCE_SORT_FIELD,
  RSS_GROUP_DRAFT_PREFIX,
  RSS_FILTER_FIELD,
  RSS_SORT_FIELD,
  RSS_IMPORT_TEXT_FIELD,
  RSS_EDIT_NAME_FIELD,
  RSS_EDIT_GROUP_FIELD,
  RSS_EDIT_URL_FIELD,
  RSS_EDIT_ENABLED_FIELD,
  RSS_SOURCE_SORT_OPTIONS,
  RSS_FILTER_OPTIONS,
  RSS_SORT_OPTIONS,
  normalizeRssView,
  normalizeRssSourceSort,
  normalizeRssFilter,
  normalizeRssSort,
  rssGroupNames,
  rssSourceUnread,
  rssTotalUnread,
  rssVisibleSources,
  filterRssArticles,
  rssArticleDateText,
  rssArticleMetaText,
  rssMainTitleText,
  rssSourceMark,
  rssSourceMeta,
  RSS_PAGE_TITLE,
  rssSubtitle,
  rssRefreshLabel,
  rssPlaceholderTitle,
  rssPlaceholderMessage,
  rssEmptyTitle,
  rssEmptyMessage,
  rssGroupPanelEmptyText,
  rssSideFilterEmptyText,
  rssArticlesEmptyText,
  rssArticlesFilterEmptyText,
  rssArticleLoadingText,
  rssArticleErrorTitle,
  RSS_IMPORT_HINT_TEXT,
  RSS_IMPORT_PLACEHOLDER_TEXT,
  rssEditEnabledLabel,
  rssToolbarLayout,
  rssGroupsLayout,
  rssSourceRowLayout,
  rssArticleRowLayout,
  rssGroupRowLayout,
  rssImportSheetLayout,
  rssArticleSheetLayout,
  rssEditorSheetLayout,
  rssValuePayload,
  rssRowPayload,
  rssGroupDraftPayload,
  rssGroupRenamePayload,
  rssGroupSelectPayload,
  rssFieldEmitsValue,
  rssModalFieldGate,
  str,
  type GpuRssAction,
  type GpuRssSource,
  type GpuRssArticle,
  type GpuRssView,
  type NormalizedRssView,
  type RssRect,
  type RssSourceSort,
  type RssArticleFilter,
  type RssArticleSort,
} from './gpu-rss-bindings'
import {
  BUILTIN_THEME_NAMES,
  buildProfileView,
  formatReadingDuration,
  profileAboutLine,
  profileAutoTaskIntervalOptions,
  profileAutoTaskLastText,
  profileAutoTaskRunText,
  profileAutoTaskTargetOptions,
  profileBarPercent,
  profileBookItemName,
  profileCompactDuration,
  profileFieldEmitsValue,
  profileHeatAria,
  profileHeatLevel,
  profileHeatTitle,
  profileHeatWeeks,
  profileHourTitle,
  profileLast7DailyAvgMs,
  profileLast7MaxMs,
  profileLast7TotalMs,
  profileMoreAriaLabel,
  profileMoreText,
  profileNoteBody,
  profileNoteEditorSaveDisabled,
  profileNoteItemName,
  profileNoteLabel,
  profileNoteMeta,
  profileNoteQuote,
  profileNotesRefreshText,
  profileSessionItemName,
  profileSessionList,
  profileSessionRange,
  profileShortcutNames,
  profileShortDuration,
  profileStatDate,
  profileStatsClearConfirmText,
  profileStatsHours,
  profileStatsHoursMax,
  profileSummaryTileName,
  profileThemeName,
  profileVisibleBooks,
  profileWeekTrackTitle,
  PROFILE_ABOUT_BUTTON_LABEL,
  PROFILE_AUTO_TASK_BUTTON_LABEL,
  PROFILE_AUTO_TASK_ENABLE_LABEL,
  PROFILE_AUTO_TASK_INTERVAL_ARIA,
  PROFILE_AUTO_TASK_RUN_BUSY,
  PROFILE_AUTO_TASK_RUN_LABEL,
  PROFILE_AUTO_TASK_SUB,
  PROFILE_AUTO_TASK_TARGET_ARIA,
  PROFILE_AUTO_TASK_TITLE,
  PROFILE_BACKUP_DOWNLOAD_LABEL,
  PROFILE_BACKUP_DOWNLOAD_RETRY_LABEL,
  PROFILE_BACKUP_ERROR_FALLBACK,
  PROFILE_BACKUP_FULL_BUSY,
  PROFILE_BACKUP_FULL_LABEL,
  PROFILE_BACKUP_IMPORT_CANCEL_LABEL,
  PROFILE_BACKUP_IMPORT_CLOSE_TITLE,
  PROFILE_BACKUP_IMPORT_CONFIRM_BUSY,
  PROFILE_BACKUP_IMPORT_CONFIRM_LABEL,
  PROFILE_BACKUP_IMPORT_ERROR_FALLBACK,
  PROFILE_BACKUP_IMPORT_HINT,
  PROFILE_BACKUP_IMPORT_LABEL,
  PROFILE_BACKUP_IMPORT_NOT_INCLUDED_PREFIX,
  PROFILE_BACKUP_IMPORT_PASSWORD_PLACEHOLDER,
  PROFILE_BACKUP_IMPORT_PREVIEW_HEAD,
  PROFILE_BACKUP_IMPORT_PREVIEW_NOTE,
  PROFILE_BACKUP_IMPORT_PREVIEW_TITLE,
  PROFILE_BACKUP_LIGHT_HINT,
  PROFILE_BACKUP_LIGHT_LABEL,
  PROFILE_BACKUP_LINK_NOTE,
  PROFILE_BACKUP_NO_FONT,
  PROFILE_BACKUP_NOTE,
  PROFILE_BACKUP_PASSWORD_HINT,
  PROFILE_BACKUP_PASSWORD_PLACEHOLDER,
  PROFILE_BACKUP_RETRY_LABEL,
  PROFILE_BACKUP_SUB,
  PROFILE_BACKUP_TITLE,
  // #t211d WebDAV 卡。
  PROFILE_WEBDAV_ALLOW_PRIVATE_LABEL,
  PROFILE_WEBDAV_CLEAR_CANCEL_LABEL,
  PROFILE_WEBDAV_CLEAR_CONFIRM_LABEL,
  PROFILE_WEBDAV_CLEAR_CONFIRM_NOTE,
  PROFILE_WEBDAV_CLEAR_OPEN_LABEL,
  PROFILE_WEBDAV_CONFIRM_ARIA,
  PROFILE_WEBDAV_CONFIRM_LABEL,
  PROFILE_WEBDAV_DOWNLOAD_ARIA,
  PROFILE_WEBDAV_DOWNLOAD_LABEL,
  PROFILE_WEBDAV_DOWNLOAD_NAME_ARIA,
  PROFILE_WEBDAV_DOWNLOAD_NAME_PLACEHOLDER,
  PROFILE_WEBDAV_DOWNLOAD_NOTE,
  PROFILE_WEBDAV_DOWNLOAD_PASSWORD_LABEL,
  PROFILE_WEBDAV_DOWNLOAD_PASSWORD_PLACEHOLDER,
  PROFILE_WEBDAV_NOTE,
  PROFILE_WEBDAV_PASSWORD_LABEL,
  PROFILE_WEBDAV_PASSWORD_PLACEHOLDER,
  PROFILE_WEBDAV_PRIVATE_NOTE,
  PROFILE_WEBDAV_RETRY_LABEL,
  PROFILE_WEBDAV_TEST_FAIL,
  PROFILE_WEBDAV_TEST_OK,
  PROFILE_WEBDAV_TITLE,
  PROFILE_WEBDAV_TRANSFER_CANCEL_LABEL,
  PROFILE_WEBDAV_TRANSFER_CANCEL_NOTE,
  PROFILE_WEBDAV_TRANSFER_NOTE,
  PROFILE_WEBDAV_TRANSFER_TITLE,
  PROFILE_WEBDAV_URL_LABEL,
  PROFILE_WEBDAV_URL_PLACEHOLDER,
  PROFILE_WEBDAV_UPLOAD_ARIA,
  PROFILE_WEBDAV_UPLOAD_LABEL,
  PROFILE_WEBDAV_USERNAME_LABEL,
  PROFILE_WEBDAV_USERNAME_PLACEHOLDER,
  PROFILE_BOOKS_EMPTY,
  PROFILE_BOOKS_TITLE,
  PROFILE_ENTRIES_SUB,
  PROFILE_ENTRIES_TITLE,
  PROFILE_HEAT_TITLE,
  PROFILE_HOURS_ARIA,
  PROFILE_HOURS_EMPTY,
  PROFILE_HOURS_SUB,
  PROFILE_HOURS_TITLE,
  PROFILE_HOUR_LABEL_EVERY,
  PROFILE_LOADING_TEXT,
  PROFILE_NODE,
  PROFILE_NOTE_CANCEL_LABEL,
  PROFILE_NOTE_EDIT_CLOSE_ARIA,
  PROFILE_NOTE_EDIT_LABEL,
  PROFILE_NOTE_EDIT_PLACEHOLDER,
  PROFILE_NOTE_EDIT_TITLE,
  PROFILE_NOTE_JUMP_LABEL,
  PROFILE_NOTE_REMOVE_LABEL,
  PROFILE_NOTE_REMOVE_TITLE,
  PROFILE_NOTE_SAVE_LABEL,
  PROFILE_NOTES_EMPTY,
  PROFILE_NOTES_REFRESH_BUSY,
  PROFILE_NOTES_REFRESH_LABEL,
  PROFILE_NOTES_TITLE,
  PROFILE_PAGE_SUBTITLE,
  PROFILE_PAGE_TITLE,
  PROFILE_REFRESH_LABEL,
  PROFILE_RANK_LIMIT,
  PROFILE_RETRY_LABEL,
  PROFILE_SESSIONS_EMPTY,
  PROFILE_SESSIONS_SUB,
  PROFILE_SESSIONS_TITLE,
  PROFILE_STATS_CLEAR_CANCEL_LABEL,
  PROFILE_STATS_CLEAR_CONFIRM_BUSY,
  PROFILE_STATS_CLEAR_CONFIRM_LABEL,
  PROFILE_STATS_CLEAR_CONFIRM_TEXT,
  PROFILE_STATS_CLEAR_OPEN_LABEL,
  PROFILE_STATS_CLEAR_SUB,
  PROFILE_STATS_CLEAR_TITLE,
  PROFILE_STORAGE_LABEL,
  PROFILE_STORAGE_LOADING,
  PROFILE_TILE_TODAY,
  PROFILE_TILE_TODAY_HINT,
  PROFILE_TILE_TOTAL,
  PROFILE_TILE_WEEK7,
  PROFILE_WEEK_TITLE,
  type GpuProfileView,
  type NormalizedProfileView,
  type NoteItem,
  type ProfileAction,
  type ProfileHeatDay,
} from './gpu-profile-bindings'
import {
  STORAGE_NODE,
  STORAGE_ACTIONS,
  buildStorageView,
  storageQuotaNoteOf,
  STORAGE_PAGE_TITLE,
  STORAGE_PAGE_SUBTITLE,
  STORAGE_REFRESH_LABEL,
  STORAGE_LOADING_TEXT,
  STORAGE_OVERVIEW_TITLE,
  STORAGE_EXPORTS_TITLE,
  STORAGE_EXPORTS_EMPTY,
  STORAGE_DELETE_HINT,
  STORAGE_QUOTA_TITLE,
  STORAGE_QUOTA_HINT,
  STORAGE_QUOTA_UNIT,
  STORAGE_QUOTA_ARIA,
  STORAGE_BOOKS_TITLE,
  STORAGE_BOOKS_EMPTY,
  STORAGE_PINNED_LABEL,
  STORAGE_CLEAR_ALL_TITLE,
  STORAGE_CLEAR_ALL_NOTE,
  STORAGE_CLEAR_ALL_WARN,
  STORAGE_CLEAR_ALL_LABEL,
  STORAGE_CLEAR_MEDIA_TITLE,
  STORAGE_CLEAR_MEDIA_NOTE,
  STORAGE_CLEAR_MEDIA_WARN,
  STORAGE_CLEAR_MEDIA_LABEL,
  STORAGE_CONFIRM_EMPTY_LABEL,
  STORAGE_CONFIRM_DELETE_LABEL,
  STORAGE_DELETE_LABEL,
  STORAGE_CANCEL_LABEL,
  STORAGE_SAVE_LABEL,
  STORAGE_CLEAR_LABEL,
  STORAGE_CONFIRM_CLEAR_LABEL,
  STORAGE_SAVING_LABEL,
  STORAGE_DELETING_LABEL,
  STORAGE_CLEANING_LABEL,
  type GpuStorageAction,
  type GpuStorageView,
} from './gpu-storage-bindings'
import { pickNativeFile } from '../render/native-input'
import jsQR from 'jsqr'
import {
  SHELF_GROUP_NEW_NAME_FIELD,
  SHELF_RULE_ACTIONS,
  SHELF_TXT_RULE_SAMPLE_FIELD,
  addTxtRuleToDraft,
  canAddTxtRule,
  canCreateGroup,
  canTestTxtRules,
  groupNameDraftOf,
  moveGroupRowAt,
  moveTxtRuleAt,
  removeTxtRuleAt,
  resolveShelfGroups,
  resolveShelfRules,
  runTxtRulesPreview,
  shelfGroupNameFieldId,
  shelfTxtRuleFieldId,
  toggleTxtRuleEnabledAt,
  type ShelfGroupRow,
  type TxtTocPreview,
  type TxtTocRule,
} from './gpu-shelf-rules'
import {
  BOOK_EDIT_AUTHOR_FIELD,
  BOOK_EDIT_COVER_FIELD,
  BOOK_EDIT_INTRO_FIELD,
  BOOK_EDIT_NAME_FIELD,
  SHELF_BATCH_ACTIONS,
  SHELF_BATCH_GROUP_FIELD,
  canBookEdit,
  isBatchButtonDisabled,
  isBatchButtonVisible,
  resolveShelfBatch,
  type ResolvedShelfBatch,
  type ShelfBatchFields,
} from './gpu-shelf-batch'

// ---------------------------------------------------------------------------
// #t206b 书库工具箱面板几何(绘制/语义/原生输入共用;纯逻辑在 gpu-shelf-tools.ts)
// ---------------------------------------------------------------------------

export interface ShelfToolboxButtonGeom {
  id: string
  label: string
  rect: SemanticRect
  action: GpuShelfAction | null
  disabled: boolean
}

export interface ShelfToolboxMessageGeom {
  id: string
  role: 'status' | 'alert'
  text: string
  rect: SemanticRect
  size: number
}

/** #t206c TXT 规则行几何(两行制:上行三字段,下行开关+移动+删除)。 */
export interface ShelfRuleRowGeom {
  ruleId: string
  index: number
  nameField: SemanticRect
  patternField: SemanticRect
  flagsField: SemanticRect
  enabled: { id: string; label: string; rect: SemanticRect; checked: boolean }
  up: { id: string; rect: SemanticRect; disabled: boolean }
  down: { id: string; rect: SemanticRect; disabled: boolean }
  remove: { id: string; rect: SemanticRect }
}

/** #t206c TXT 目录规则子块几何(工具折面板内):开关在工具折展开时恒在;内容只在展开时构建。 */
export interface ShelfRulesBlockGeom {
  toggle: { id: string; label: string; rect: SemanticRect; expanded: boolean }
  content: ShelfRulesContentGeom | null
}

/** #t206c TXT 目录规则子块内容几何(展开时构建)。 */
export interface ShelfRulesContentGeom {
  container: SemanticRect
  desc: { text: string; rect: SemanticRect; size: number }
  sampleField: SemanticRect
  rows: ShelfRuleRowGeom[]
  addBtn: { id: string; label: string; rect: SemanticRect; disabled: boolean }
  testBtn: { id: string; label: string; rect: SemanticRect; disabled: boolean }
  saveBtn: { id: string; label: string; rect: SemanticRect; disabled: boolean }
  notice: { id: string; text: string; rect: SemanticRect; size: number } | null
  /** 试切结果:错误一行,或「会切出 N 个标题:」+ 每条标题(命中标签随行)。 */
  preview:
    | { id: string; error: string; rect: SemanticRect; size: number }
    | {
        id: string
        header: string
        lines: Array<{ title: string; tag: string }>
        rect: SemanticRect
        size: number
      }
    | null
}

/** #t206c 分组管理行几何(两行制:上行名称+保存,下行标志+移动+删除)。 */
export interface ShelfGroupRowGeom {
  rowId: string
  index: number
  nameField: SemanticRect
  nameAria: string
  noRefresh: { id: string; label: string; rect: SemanticRect; checked: boolean }
  readOnly: { id: string; label: string; rect: SemanticRect; checked: boolean }
  save: { id: string; rect: SemanticRect }
  up: { id: string; rect: SemanticRect; disabled: boolean }
  down: { id: string; rect: SemanticRect; disabled: boolean }
  remove: { id: string; rect: SemanticRect }
}

/** #t206c 分组管理子块几何(工具折面板内):开关在工具折展开时恒在;内容只在展开时构建。 */
export interface ShelfGroupsBlockGeom {
  toggle: { id: string; label: string; rect: SemanticRect; expanded: boolean }
  content: ShelfGroupsContentGeom | null
}

/** #t206c 分组管理子块内容几何(展开时构建)。 */
export interface ShelfGroupsContentGeom {
  container: SemanticRect
  rows: ShelfGroupRowGeom[]
  newNameField: SemanticRect
  createBtn: { id: string; label: string; rect: SemanticRect; disabled: boolean }
  notice: { id: string; text: string; rect: SemanticRect; size: number } | null
  footer: { text: string; rect: SemanticRect; size: number } | null
}

export interface ShelfToolboxGeom {
  panel: SemanticRect
  labels: Array<{ text: string; rect: SemanticRect; size: number }>
  buttons: ShelfToolboxButtonGeom[]
  fields: { url: SemanticRect | null; remote: SemanticRect | null }
  messages: ShelfToolboxMessageGeom[]
  /** #t206c 两个可折叠子块(开关在工具折展开时恒在;内容只在展开时构建)。 */
  rules: ShelfRulesBlockGeom | null
  groups: ShelfGroupsBlockGeom | null
}

export interface ShelfToolMenuGeom {
  panel: SemanticRect
  items: Array<{ id: string; label: string; rect: SemanticRect }>
}

export interface ShelfToolsGeom {
  toggle: SemanticRect
  menu: ShelfToolMenuGeom | null
  toolboxToggle: SemanticRect
  toolbox: ShelfToolboxGeom | null
}

// ---------------------------------------------------------------------------
// 契约类型(卡 §2)
// ---------------------------------------------------------------------------

export type GpuAppView = 'home' | 'shelf' | 'detail' | 'explore' | 'rss' | 'profile' | 'search' | 'sources' | 'storage'
export type GpuHomePhase = 'loading' | 'ready' | 'empty' | 'error'
export type GpuHomeAction =
  | 'continue' | 'book' | 'stats' | 'all-books' | 'rss' | 'notes' | 'sources'
  | 'empty-sources' | 'retry'

export interface GpuHomeBook {
  id: string
  name: string
  coverUrl?: string
  /** 当前章索引(0 基,非总章数);继续卡显示「第 N+1 章」,更新副标无 chapterLabel 时回退「更新 N 章」(N=round)。 */
  chapterIndex?: number
  chapterLabel?: string
  timeLabel?: string
  percent?: number
  updateLabel?: string
}

export interface GpuHomeStats {
  today: string
  todayDelta: string
  streak: string
  streakFootnote: string
  total: string
  totalFootnote: string
}

export interface GpuHomeLinks {
  rssUnread: number
  notesCount: number
  sourcesCount: number
}

// ---------------------------------------------------------------------------
// 书库契约(卡 t206a §3.2;视图/卡片类型来自 gpu-shelf-bindings.ts)
// ---------------------------------------------------------------------------

export type GpuShelfAction =
  | 'continue' | 'open-book' | 'stats' | 'all-books'
  | 'enter-select' | 'exit-select' | 'select-book' | 'select-all'
  | 'set-state' | 'cycle-sort' | 'cycle-group' | 'toggle-skin'
  | 'batch-pin' | 'batch-unpin' | 'batch-toc' | 'batch-remove'
  | 'reset-filters' | 'empty-sources' | 'retry'
  // #t206b 工具菜单/书架工具折(宿主 handler 名见卡;add-url/import-remote-list
  // 的 URL 值经 payload 传出)。
  | 'import-local' | 'import-meta' | 'export-legado' | 'export-full'
  | 'import-folder' | 'add-url' | 'import-remote-list'
  | 'toggle-tools' | 'toggle-toolbox'
  // #t206c TXT 目录规则/分组管理(值常量在 gpu-shelf-rules.ts SHELF_RULE_ACTIONS;
  // 草稿类动作 payload 带完整草稿 JSON,行级动作 payload 带索引/行 id/字段)。
  | 'toggle-txt-rules' | 'add-txt-rule' | 'remove-txt-rule' | 'move-txt-rule'
  | 'toggle-txt-rule-enabled' | 'test-txt-rules' | 'save-txt-rules'
  | 'toggle-group-manager' | 'save-group' | 'toggle-group-flag'
  | 'move-group' | 'remove-group' | 'create-group'
  // #t206d 批处理条补全 / 书籍信息弹窗(值常量在 gpu-shelf-batch.ts SHELF_BATCH_ACTIONS;
  // batch-group 的 payload=分组名;batch-edit/batch-copy 的 bookId=被操作书 id;
  // save-book-edit 的 payload=BookEditSavePayload JSON;close-book-edit/pick-book-cover 无 payload)。
  | 'batch-group' | 'batch-edit' | 'batch-copy'
  | 'save-book-edit' | 'close-book-edit' | 'pick-book-cover'

/** 书库封面几何卡:整卡命中区 + 封面区 + 当前加载相位。 */
export interface GpuShelfGeomCard {
  id: string
  rect: SemanticRect
  cover: SemanticRect
  coverPhase: ImagePhase
}

/** 视口坐标书库几何(scrollOffset 已减);仅 route==='shelf' 且可布局时非 null。 */
export interface GpuShelfGeomView {
  cards: GpuShelfGeomCard[]
  continueCover: SemanticRect | null
  minis: Array<{ id: string; rect: SemanticRect }>
  /** 至少含 state tabs/sort/group/skin/manage/stats 等可交互控件。 */
  controls: Array<{ id: string; rect: SemanticRect }>
}

export interface GpuHomeView {
  phase: GpuHomePhase
  error?: string
  todayLabel: string
  greeting: string
  readPrompt: string
  continueBook: GpuHomeBook | null
  updates: GpuHomeBook[]
  shelfCount: number
  stats: GpuHomeStats | null
  links: GpuHomeLinks
}

export interface GpuAppShellOptions {
  /** 内部:mountGpuAppShell 注入的宿主容器(DOM 文字层挂载点;调用方无需传)。 */
  container?: HTMLElement
  home: GpuHomeView
  /** 书库视图;传入即启用书库路由(initialRoute 缺省 'home')。 */
  shelf?: GpuShelfView
  /** #t207a 详情视图;route='detail' 的数据源(亦可经 handle.updateDetail 更新)。 */
  detail?: GpuDetailView
  /** #t207a 详情动作回调;open-chapter payload=JSON {id,index}(见 gpu-detail-bindings)。 */
  onDetailAction?(action: GpuDetailAction, payload?: string): void
  /** #t208a 搜索视图;传入即启用搜索路由(initialRoute 缺省 'home')。 */
  search?: GpuSearchView
  /** #t208a 搜索动作回调;payload 见 gpu-search-bindings GpuSearchAction。 */
  onSearchAction?(action: GpuSearchAction, payload?: string): void
  /** #t208b 发现视图;传入即启用发现路由(initialRoute 缺省 'home')。 */
  explore?: GpuExploreView
  /** #t208b 发现动作回调;payload 见 gpu-explore-bindings GpuExploreAction。 */
  onExploreAction?(action: GpuExploreAction, payload?: string): void
  /** #t209a 书源列表视图;传入即启用 sources 路由(initialRoute 缺省 'home')。 */
  sources?: GpuSourcesView
  /** #t209a 书源列表动作回调;payload 见 gpu-sources-bindings GpuSourcesAction。 */
  onSourcesAction?(action: GpuSourcesAction, payload?: string): void
  /** #t210a RSS 订阅视图;传入即启用 rss 路由(initialRoute 缺省 'home')。 */
  rss?: GpuRssView
  /** #t210a RSS 订阅动作回调;payload 见 gpu-rss-bindings GpuRssAction。 */
  onRssAction?(action: GpuRssAction, payload?: string): void
  /** #t211a 阅读足迹视图;传入即启用 profile 路由(initialRoute 缺省 'home')。 */
  profile?: GpuProfileView
  /** #t211a 阅读足迹动作回调;#t211b payload 为 JSON 字符串(见 gpu-profile-bindings PROFILE_ACTIONS)。 */
  onProfileAction?(action: ProfileAction, payload?: string): void
  /** #t211e 存储页视图;传入即启用 storage 路由(initialRoute 缺省 'home')。 */
  storage?: GpuStorageView
  /** #t211e 存储页动作回调;payload 见 gpu-storage-bindings STORAGE_ACTIONS(JSON {name}/{bookId}/{value})。 */
  onStorageAction?(action: GpuStorageAction, payload?: string): void
  /** #t209b 文件选择缝(导入「选择文件」/扫码「选二维码图片」);缺省 pickNativeFile。
   *  冒烟/E2E 注入夹具 File 模拟用户选择;生产路径不变。 */
  onPickFile?(accept: string): Promise<File | null>
  /** 初始路由;'shelf' 但未传 shelf 时回落 'home';'detail'/'search'/'sources'/'rss'/'profile'/'storage' 不依赖 shelf 数据。 */
  initialRoute?: 'home' | 'shelf' | 'detail' | 'search' | 'explore' | 'sources' | 'rss' | 'profile' | 'storage'
  initialScrollOffset?: number
  onNavigate(view: GpuAppView): void
  onHomeAction(action: GpuHomeAction, bookId?: string): void
  /** 书库动作回调;payload 如 set-state 的状态值,bookId 如 open-book/select-book 的书 id。 */
  onShelfAction?(action: GpuShelfAction, payload?: string, bookId?: string): void
  onRefresh?(): void
  /** 顶栏版本胶囊文本(冒烟 fixture 用;缺省不画胶囊)。 */
  version?: string
  /** #t206b 原生输入字段变更回调(mount 层接 NativeInputLayer.setFields)。 */
  onToolFieldsChange?(specs: NativeFieldSpec[]): void
  /** 跨源封面解析钩子(DSH 宿主经 remote 代取);缺省按原地址加载。 */
  resolveImageSrc?(url: string): Promise<string | null>
}

export interface GpuAppDialog {
  id: string
  name: string
  /** 单段正文(按宽自动换行,封顶 8 行);给了 lines 时忽略。 */
  body?: string
  confirmLabel?: string
  cancelLabel?: string
  onConfirm?(): void
  /** #t216b 多行正文:给了即替代 body 自动换行(逐行超宽省略,不再折行)。 */
  lines?: string[]
  /** #t216b 忙碌态(异步确认执行中):确认钮显「处理中…」,确认/取消/额外钮禁用,Escape 不关。 */
  busy?: boolean
  /** #t216b 错误行:正文下方红字(语义节点 dialog-error,role alert)。 */
  error?: string
  /** #t216b 额外动作按钮(如关于的「清空」):按钮行左侧,语义节点 dialog-extra。 */
  extraLabel?: string
  onExtra?(): void
  /** #t216b false 时点确认不自动关(宿主经 updateDialog/closeDialog 驱动异步流);缺省 true(旧行为:先关再回调)。 */
  closeOnConfirm?: boolean
  /** #t216b 隐藏取消钮(信息型对话框如关于只留确认+额外)。 */
  hideCancel?: boolean
}

export interface GpuAppShellLayoutRect {
  x: number
  y: number
  width: number
  height: number
}

export interface GpuAppShellLayout {
  width: number
  height: number
  /** 'side'=桌面左栏(>900);'bottom'=移动底部栏(≤900)。 */
  navMode: 'side' | 'bottom'
  /** ≤720 紧凑档。 */
  compact: boolean
  topbarHeight: number
  bottomNavHeight: number
  sideNavWidth: number
  topbar: GpuAppShellLayoutRect
  nav: GpuAppShellLayoutRect
  /** 主页区(仅这里滚动)。 */
  main: GpuAppShellLayoutRect
  /** 首页内容区(居中,max-width 780)。 */
  homeContent: { left: number; width: number }
  /** 主区列:桌面 1.55fr/1fr;≤900 单列。 */
  homeColumns: { single: boolean; gap: number; leftWidth: number; rightWidth: number }
  hero: { titleFont: number; titleLineHeight: number; searchHeight: number; searchWidth: number }
  continueCover: { width: number; height: number }
  updates: { columns: number; gap: number; stretch: boolean }
  statsLayout: 'stack' | 'row3'
  /** 交互命中最小边长(≥44 口径)。 */
  hitMin: number
  /** 内容高 → 可滚动范围(≥0)。 */
  maxScrollFor(contentHeight: number): number
}

/** #t207a 详情几何视图(内容高度;滚动偏移由场景 scrollOffset 处理)。 */
export interface GpuDetailGeomView {
  contentHeight: number
  /** #t207b 文件 sheet 几何(sheet 未开 null):面板视口 rect、内容可滚高度、当前滚动。 */
  files?: {
    panel: { x: number; y: number; width: number; height: number }
    maxScroll: number
    scroll: number
    /** 原生字段视口 rect(范围起止章/导出字体;仅 sheet 打开且字段已挂时非空)。 */
    fields: Record<string, { x: number; y: number; width: number; height: number }>
  } | null
  /** #t207d 换源弹窗几何(弹窗未开 null):面板视口 rect、内容可滚高度、当前滚动。 */
  switch?: {
    panel: { x: number; y: number; width: number; height: number }
    maxScroll: number
    scroll: number
  } | null
  /** #t207d 模拟阅读弹窗几何(含三个表单字段视口 rect;弹窗未开 null)。 */
  simulate?: {
    panel: { x: number; y: number; width: number; height: number }
    maxScroll: number
    scroll: number
    /** 原生字段视口 rect(起始日期/起始章节/每日章节数)。 */
    fields: Record<string, { x: number; y: number; width: number; height: number }>
  } | null
}

/** #t208a 搜索几何视图(内容高度;滚动偏移由场景 scrollOffset 处理)。 */
export interface GpuSearchGeomView {
  contentHeight: number
}

/** #t208b 发现几何视图(内容高度;滚动偏移由场景 scrollOffset 处理)。 */
export interface GpuExploreGeomView {
  contentHeight: number
}

/** #t209a 书源列表几何内容高度(滚动范围=E2E 滚动回归断言口径)。 */
export interface GpuSourcesGeomView {
  contentHeight: number
}

/** #t210a RSS 订阅几何内容高度(滚动范围=E2E 滚动回归断言口径)。 */
export interface GpuRssGeomView {
  contentHeight: number
}

/** #t211a 阅读足迹几何内容高度(滚动范围=E2E 滚动回归断言口径)。 */
export interface GpuProfileGeomView {
  contentHeight: number
}

/** #t211e 存储页几何内容高度(滚动范围=E2E 滚动回归断言口径)。 */
export interface GpuStorageGeomView {
  contentHeight: number
}

export interface GpuAppShellStateView {
  route: GpuAppView
  home: GpuHomeView
  phase: GpuHomePhase
  /** 书库视图(未传 shelf 时 null)。 */
  shelf: GpuShelfView | null
  shelfPhase: GpuShelfPhase | null
  /** 仅 route==='shelf' 且可布局时非 null(loading/empty/error 可为 null)。 */
  shelfGeom: GpuShelfGeomView | null
  /** #t207a 详情视图(route==='detail' 时非 null;其余路由 null)。 */
  detail: GpuDetailView | null
  /** #t207a 详情几何内容高度;仅 route==='detail' 且可布局时非 null。 */
  detailGeom: GpuDetailGeomView | null
  /** #t208a 搜索视图(未传 search 时 null)。 */
  search: GpuSearchView | null
  /** #t208a 搜索几何内容高度;仅 route==='search' 且可布局时非 null。 */
  searchGeom: GpuSearchGeomView | null
  /** #t208b 发现视图(未传 explore 时 null)。 */
  explore: GpuExploreView | null
  /** #t208b 发现几何内容高度;仅 route==='explore' 且可布局时非 null。 */
  exploreGeom: GpuExploreGeomView | null
  /** #t209a 书源列表视图(未传 sources 时 null)。 */
  sources: GpuSourcesView | null
  /** #t209a 书源列表几何内容高度;仅 route==='sources' 且可布局时非 null。 */
  sourcesGeom: GpuSourcesGeomView | null
  /** #t210a RSS 订阅视图(未传 rss 时 null;normalizeRssView 产物,全字段必填)。 */
  rss: NormalizedRssView | null
  /** #t210a RSS 订阅几何内容高度;仅 route==='rss' 且可布局时非 null。 */
  rssGeom: GpuRssGeomView | null
  /** #t211a 阅读足迹视图(未传 profile 时 null;buildProfileView 产物,全字段必填)。 */
  profile: NormalizedProfileView | null
  /** #t211a 阅读足迹几何内容高度;仅 route==='profile' 且可布局时非 null。 */
  profileGeom: GpuProfileGeomView | null
  /** #t211e 存储页视图(未传 storage 时 null;buildStorageView 产物,全字段必填)。 */
  storage: GpuStorageView | null
  /** #t211e 存储页几何内容高度;仅 route==='storage' 且可布局时非 null。 */
  storageGeom: GpuStorageGeomView | null
  focusId: string | null
  focusRing: { id: string; x: number; y: number; width: number; height: number } | null
  scrollOffset: number
  maxScroll: number
  layout: GpuAppShellLayout
  dialog: { open: boolean; id: string | null }
  toast: { visible: boolean; text: string | null }
  status: { text: string; alert: boolean }
  rendererState: RendererState | null
  webgl2: boolean
  rendererStatus: RendererStatus
  error: string | null
  rootExists: boolean
  version: string
  navMode: 'side' | 'bottom'
  /** 视口坐标首页几何;route==='shelf' 时为 null(不返回残留 home 几何)。 */
  homeGeom: GpuHomeGeomView | null
}

/** 统计卡文本适配诊断(t205a-fix 阻断 3):自适应字号 + 是否仍截断。 */
export interface GpuHomeStatFit {
  label: number
  value: number
  note: number
  truncated: boolean
}

/** 统计卡几何视图项:SemanticRect + id + fit 诊断。 */
export interface GpuHomeGeomStatView extends SemanticRect {
  id: string
  fit: GpuHomeStatFit | null
}

/** 视口坐标几何(scrollOffset 已减),供 E2E 滚动回归断言(t205a 修订 1)。 */
export interface GpuHomeGeomView {
  updateCovers: SemanticRect[]
  stats: GpuHomeGeomStatView[]
  links: SemanticRect[]
  continueCover: SemanticRect | null
}

/** #t206a 书库卡片几何(内容坐标,scrollOffset 未减;phase 由 coverPhaseOf 实时算)。 */
interface ShelfCardGeom {
  id: string
  url: string
  rect: SemanticRect
  cover: SemanticRect
}

/** #t206a 书库整页几何(内容坐标;y 轴随 scrollOffset 平移,rect 不减)。 */
interface ShelfGeomData {
  contentHeight: number
  cards: ShelfCardGeom[]
  continueCover: SemanticRect | null
  minis: Array<{ id: string; rect: SemanticRect; cover: SemanticRect | null }>
  geomControls: Array<{ id: string; rect: SemanticRect }>
  titleTextW: number
  title: {
    kicker: SemanticRect
    heading: SemanticRect
    count: SemanticRect
    manage: SemanticRect | null
    exitSelect: SemanticRect | null
    selectAll: SemanticRect | null
    selectedCount: SemanticRect | null
  }
  batch: Array<{ id: string; label: string; rect: SemanticRect; danger: boolean }> | null
  /** #t206d 批处理条首行:设分组输入框 + 「设分组」按钮(选择模式)。 */
  batchInput: { input: SemanticRect; group: SemanticRect } | null
  bento: {
    continueCard: SemanticRect | null
    continueEmpty: SemanticRect | null
    continueCover: SemanticRect | null
    continueBtn: SemanticRect | null
    minis: Array<{ id: string; rect: SemanticRect; cover: SemanticRect | null }>
    allBooks: SemanticRect | null
    stats: SemanticRect | null
  } | null
  toolbar: {
    tabs: Array<{ id: string; rect: SemanticRect }>
    sort: SemanticRect
    group: SemanticRect
    skin: SemanticRect
  } | null
  state: {
    kind: 'loading' | 'error' | 'empty' | 'nomatch'
    card: SemanticRect | null
    title: SemanticRect | null
    body: SemanticRect | null
    action: SemanticRect | null
  } | null
  /** #t206b 工具菜单/书架工具折几何(开关恒有;菜单/面板随宿主状态可为 null)。 */
  tools: ShelfToolsGeom
}

/** #t207a hero 操作按钮几何条目(dispatch 映射在 rebuild 内按 id 决定)。 */
interface DetailActionGeom {
  id: string
  label: string
  primary: boolean
  disabled: boolean
  rect: SemanticRect
}

/** #t207a 目录行几何条目(卷行不可点,无章节控件)。 */
interface DetailTocRowGeom {
  key: string
  title: string
  isVolume: boolean
  index: number
  current: boolean
  rect: SemanticRect
}

/** #t207a 章节错误卡几何(目录加载失败;与目录行互斥)。 */
interface DetailTocErrorGeom {
  card: SemanticRect
  title: SemanticRect
  retry: SemanticRect
  retryLabel: string
}

/** #t207a 详情整页几何(内容坐标;y 轴随 scrollOffset 平移,rect 不减)。 */
/** #t208a 搜索页几何(内容坐标;drawSearch/语义节点减 scrollOffset 绘制)。 */
interface SearchGeomData {
  contentHeight: number
  heading: SemanticRect
  subtitle: string
  subtitleRect: SemanticRect
  /** 搜索词输入框(原生 input 挂载位;canvas 只画底)。 */
  field: SemanticRect
  /** 清空钮(key 非空才有)。 */
  clear: SemanticRect | null
  submit: SemanticRect
  submitLabel: string
  submitDisabled: boolean
  /** 范围 select(原生挂载位)。 */
  scope: SemanticRect
  /** 精确书名 checkbox(canvas 画;aria-checked)。 */
  exact: SemanticRect
  /** 取消钮(searching 才有)。 */
  cancel: SemanticRect | null
  progressText: string | null
  progressRect: SemanticRect | null
  history: Array<{ id: string; text: string; rect: SemanticRect }>
  /** 历史 kicker「最近搜索」(history 非空才有)。 */
  historyKicker: SemanticRect | null
  /** 落地引导(!searching && !searchFinished && !books)。 */
  landing: { text: string; textRect: SemanticRect; explore: SemanticRect; sources: SemanticRect } | null
  resultsHeading: { heading: SemanticRect; countText: string; countRect: SemanticRect } | null
  results: Array<{
    book: GpuSearchBook
    rect: SemanticRect
    cover: SemanticRect
    textX: number
    textWidth: number
    ariaLabel: string
  }>
  /** StatePanel 三态(failure > allFailed > empty 互斥;null 无面板)。 */
  state: {
    kind: 'failure' | 'allFailed' | 'empty'
    title: string
    message: string
    card: SemanticRect
    titleRect: SemanticRect
    messageRect: SemanticRect
    action: SemanticRect
    actionId: string
    actionLabel: string
    actionDisabled: boolean
  } | null
  /** 失败源/跳过源区(errors||skipped 才有;与 state 面板可并存,同旧 DOM)。
   *  count/toggle 仅 errors 非空时存在(仅 skipped 时只有 skippedText)。 */
  failures: {
    countText: string | null
    countRect: SemanticRect | null
    toggle: SemanticRect | null
    toggleLabel: string
    retry: SemanticRect | null
    items: Array<{ id: string; text: string; rect: SemanticRect }>
    /** 列表容器(failuresOpen 才有;语义 list)。 */
    listRect: SemanticRect | null
    skippedText: string | null
    skippedRect: SemanticRect | null
  } | null
}

/** #t209c 字典分区几何(仅 dict 页签;书源页签 null)。 */
interface SourcesDictGeom {
  /** 提示行 rect(「网址里用 {{key}} 占位…」)。 */
  hint: SemanticRect
  /** 规则列表(行几何+容器;无行时 rows=[]、list=null)。 */
  rows: SourcesDictRowLayoutResult
  /** 规则区空态(有行 → null)。 */
  empty: SourcesDictEmptyLayout | null
  /** 导出钮 rect。 */
  exportRect: SemanticRect
  /** 导入区(textarea+钮+消息行)。 */
  importGeom: SourcesDictImportLayout
  /** 试查区(query+钮+hint+空态/结果)。 */
  trial: SourcesDictTrialLayout
  /** 编辑器卡(editing.open 才有)。 */
  editor: SourcesDictEditorLayout | null
}

/** #t209a 书源列表几何数据(重建产物;绘制/字段/语义共用)。 */
interface SourcesGeomData {
  contentHeight: number
  /** 页头标题 rect(「我的书源」/「字典规则」)。 */
  heading: SemanticRect
  /** 页头副标题 rect(「N 个书源 · 启用 M」;dict 页签为「N 条 · 启用 M」)。 */
  subtitle: SemanticRect
  /** 页签条(书源/字典规则两 tab)。 */
  tabs: { sources: SemanticRect; dict: SemanticRect }
  /** 筛选工具栏(输入+更多钮+三 select+更多行)。 */
  toolbar: {
    filter: SemanticRect
    more: SemanticRect
    moreLabel: string
    selects: { group: SemanticRect; domain: SemanticRect; sort: SemanticRect }
    moreRow: { login: SemanticRect; explore: SemanticRect; check: SemanticRect } | null
  } | null
  /** #t209c 字典分区几何(仅 dict 页签;书源页签 null)。 */
  dict: SourcesDictGeom | null
  /** 批量条(selectedCount>0 才有)。 */
  batch: {
    count: SemanticRect
    countText: string
    buttons: { enable: SemanticRect; disable: SemanticRect; export: SemanticRect; exploreOn: SemanticRect; exploreOff: SemanticRect }
    message: SemanticRect | null
    messageText: string | null
  } | null
  /** 列表卡头计数行(「N 个 · 启用 M」+分组管理钮;dict 页签 null)。 */
  listHeader: { count: SemanticRect; countText: string; manage: SemanticRect } | null
  /** 书源行(堆叠;含子矩形与 4 钮)。 */
  rows: Array<{
    row: GpuSourcesRow
    index: number
    rect: SemanticRect
    avatar: SemanticRect
    select: SemanticRect
    toggle: SemanticRect
    nameX: number
    buttons: { export: SemanticRect; share: SemanticRect; edit: SemanticRect; delete: SemanticRect }
    tags: Array<{ rect: SemanticRect; text: string; id: string }>
    urlRect: SemanticRect | null
    ariaLabel: string
  }>
  /** 分页(pageCount>1 才有)。 */
  pagination: { prev: SemanticRect; info: SemanticRect; infoText: string; next: SemanticRect } | null
  /** 页脚(本页全选+范围+在线检查;dict 页签 null)。 */
  footer: {
    selectPage: SemanticRect
    scope: SemanticRect
    scopeText: string
    onlineCheck: SemanticRect
    onlineCheckLabel: string
  } | null
  /** 空态(无行时;文案+可选动作)。 */
  empty: { text: SemanticRect; action: SemanticRect | null } | null
  /** 检查报告块(checkReport 才有)。 */
  checkReport: {
    card: SemanticRect
    title: SemanticRect
    titleText: string
    lines: Array<{ text: SemanticRect; textStr: string }>
    more: SemanticRect | null
  } | null
  /** 在线报告块(onlineCheckReport 才有)。 */
  onlineReport: {
    card: SemanticRect
    title: SemanticRect
    titleText: string
    lines: Array<{ text: SemanticRect; textStr: string }>
  } | null
  /** 分组管理弹层(groupManager.open 才有;遮罩+面板+行+新建+notice)。 */
  groupSheet: {
    mask: SemanticRect
    panel: SemanticRect
    header: SemanticRect
    close: SemanticRect
    rows: Array<{ id: string; rect: SemanticRect; input: SemanticRect; save: SemanticRect; up: SemanticRect; down: SemanticRect; remove: SemanticRect }>
    newRow: { rect: SemanticRect; input: SemanticRect; create: SemanticRect }
    notice: SemanticRect | null
    /** 说明句 rect(旧 hint <p> 常在)。 */
    hint: SemanticRect
  } | null
  /** #t209b 导入书源弹层(importSheet.open 才有;视口覆盖 sheet)。 */
  importSheet: {
    mask: SemanticRect
    panel: SemanticRect
    header: SemanticRect
    close: SemanticRect
    hint: SemanticRect
    textarea: SemanticRect
    row: { file: SemanticRect; submit: SemanticRect; qr: SemanticRect }
    message: SemanticRect | null
    messageText: string | null
    js: {
      toggle: SemanticRect
      textarea: SemanticRect | null
      submit: SemanticRect | null
      message: SemanticRect | null
      messageText: string | null
    }
  } | null
  /** #t209b 扫码导入弹层(importSheet.qrOpen 才有;视口覆盖 sheet,预览为相机占位)。 */
  qrSheet: {
    mask: SemanticRect
    panel: SemanticRect
    header: SemanticRect
    close: SemanticRect
    preview: SemanticRect
    image: SemanticRect
    status: SemanticRect | null
    statusText: string | null
    hint: SemanticRect
  } | null
  /** #t209b 书源编辑器卡(editor.open 才有;列表之后、整路由滚动流内)。 */
  editor: {
    card: SemanticRect
    title: SemanticRect
    titleText: string
    fields: {
      name: SemanticRect
      url: SemanticRect
      group: SemanticRect
      type: SemanticRect
      enabled: SemanticRect
      explore: SemanticRect
    }
    json: SemanticRect
    actions: { save: SemanticRect; close: SemanticRect }
    hint: SemanticRect
    debug: { type: SemanticRect; input: SemanticRect; run: SemanticRect; hint: SemanticRect }
    report: {
      card: SemanticRect
      head: SemanticRect
      headText: string
      request: SemanticRect | null
      requestText: string | null
      requestBody: { toggle: SemanticRect; toggleText: string; text: SemanticRect | null; textStr: string } | null
      error: {
        line: SemanticRect
        lineText: string
        msg: SemanticRect
        msgText: string
        stackToggle: SemanticRect | null
        stackToggleText: string
        stackText: SemanticRect | null
        stackTextStr: string
      } | null
      logs: { toggle: SemanticRect; toggleText: string; text: SemanticRect | null; textStr: string } | null
      result: { toggle: SemanticRect; toggleText: string; text: SemanticRect | null; textStr: string } | null
      raw: { toggle: SemanticRect; toggleText: string; text: SemanticRect | null; textStr: string } | null
    } | null
  } | null
}

/** #t210a RSS 订阅路由几何(内容坐标;弹层为视口坐标不减 off)。 */
interface RssGeomData {
  contentHeight: number
  /** 页头 h2「今天读什么」(文本常量 RSS_PAGE_TITLE)。 */
  heading: SemanticRect
  /** 副标题(N 个源 · N 篇未读;动态文本)。 */
  subtitle: SemanticRect
  subtitleText: string
  /** 页头右侧钮:刷新全部/分组/导入订阅。 */
  headButtons: { refresh: SemanticRect; groups: SemanticRect; import: SemanticRect }
  /** 分组 chips(全部/各组/未分组)。 */
  groupChips: Array<{ id: string; label: string; rect: SemanticRect }>
  /** 工具栏:搜索 input + 订阅源排序 select。 */
  toolbar: { search: SemanticRect; sort: SemanticRect }
  /** 分组管理面板(groupPanelOpen 才有;内容坐标)。 */
  groupPanel: {
    card: SemanticRect
    emptyText: SemanticRect | null
    emptyTextStr: string
    rows: Array<{ group: string; row: SemanticRect; nameRect: SemanticRect; input: SemanticRect; rename: SemanticRect }>
  } | null
  /** 两列布局(true=单列堆叠)。 */
  columns: { single: boolean; side: SemanticRect; main: SemanticRect }
  /** 左栏订阅源卡(标题/计数/空态/过滤空态/行)。 */
  side: {
    card: SemanticRect
    title: SemanticRect
    titleText: string
    count: SemanticRect
    countText: string
    /** 无订阅源(StatePanel 式;旧 rssSources.length===0)。 */
    empty: {
      card: SemanticRect
      glyph: SemanticRect
      title: SemanticRect
      titleText: string
      message: SemanticRect
      messageText: string
      action: SemanticRect
    } | null
    /** 分组/搜索过滤后为空提示(旧 visibleSources.length===0)。 */
    filterEmpty: SemanticRect | null
    filterEmptyText: string
    rows: Array<{
      source: GpuRssSource
      id: string
      rect: SemanticRect
      active: boolean
      enabledOff: boolean
      mark: SemanticRect
      markText: string
      nameRect: SemanticRect
      nameText: string
      metaRect: SemanticRect
      metaText: string
      unread: SemanticRect | null
      unreadText: string
      buttons: { toggle: SemanticRect; refresh: SemanticRect; edit: SemanticRect; remove: SemanticRect }
      ariaLabel: string
    }>
  }
  /** 右栏主区:占位(无选中源)或文章列表(有选中源)。 */
  mainArea: {
    placeholder: {
      card: SemanticRect
      glyph: SemanticRect
      title: SemanticRect
      titleText: string
      message: SemanticRect
      messageText: string
      action: SemanticRect
      actionText: string
    } | null
    active: {
      card: SemanticRect
      title: SemanticRect
      titleText: string
      meta: SemanticRect
      metaText: string
      refresh: SemanticRect
      markAllRead: SemanticRect
      filter: SemanticRect
      sort: SemanticRect
      /** 加载中文案行(rssBusy;旧 p.muted「加载中…」)。 */
      loading: SemanticRect | null
      loadingText: string
      /** 空态/过滤空态文案行。 */
      emptyText: SemanticRect | null
      emptyTextStr: string
      rows: Array<{
        article: GpuRssArticle
        id: string
        rect: SemanticRect
        read: boolean
        star: SemanticRect
        titleRect: SemanticRect
        titleText: string
        dateRect: SemanticRect
        dateText: string
        ariaLabel: string
      }>
    } | null
  }
  /** 全局消息行(旧 rssMessage;main 区底部)。 */
  message: SemanticRect | null
  messageText: string
  /** 导入弹层(视口坐标;open 才有)。 */
  importSheet: {
    mask: SemanticRect
    panel: SemanticRect
    header: SemanticRect
    headerText: string
    close: SemanticRect
    hint: SemanticRect
    hintStr: string
    textarea: SemanticRect
    file: SemanticRect
    submit: SemanticRect
    submitDisabled: boolean
    message: SemanticRect | null
    messageStr: string
  } | null
  /** 文章弹层(视口坐标;open 才有)。 */
  articleSheet: {
    mask: SemanticRect
    panel: SemanticRect
    header: SemanticRect
    headerText: string
    close: SemanticRect
    meta: SemanticRect
    metaStr: string
    loading: SemanticRect | null
    loadingStr: string
    content: SemanticRect | null
    contentStr: string
    summary: SemanticRect | null
    summaryStr: string
    error: { card: SemanticRect; title: SemanticRect; titleStr: string; message: SemanticRect; messageStr: string; retry: SemanticRect } | null
    favorite: SemanticRect
    favoriteStr: string
    link: SemanticRect | null
  } | null
  /** 编辑弹层(视口坐标;editor 非 null 才有)。 */
  editor: {
    mask: SemanticRect
    panel: SemanticRect
    header: SemanticRect
    headerText: string
    close: SemanticRect
    labels: { name: SemanticRect; group: SemanticRect; url: SemanticRect }
    name: SemanticRect
    group: SemanticRect
    url: SemanticRect
    enabled: SemanticRect
    enabledLabel: SemanticRect
    enabledLabelStr: string
    error: SemanticRect | null
    errorStr: string
    save: SemanticRect
    cancel: SemanticRect
  } | null
}

/** #t211c 导入进度块几何(backup-import-progress;failed=error+retry,running=cancel)。 */
interface ProfileBackupImportProgGeom {
  box: SemanticRect
  status: SemanticRect
  stage: SemanticRect | null
  bar: SemanticRect
  error: SemanticRect | null
  retry: SemanticRect | null
  cancel: SemanticRect | null
}

/** #t211c 备份进度块几何(backup-progress;kind/percent 只画不挂;动作行按状态分)。 */
interface ProfileBackupProgGeom {
  box: SemanticRect
  status: SemanticRect
  stage: SemanticRect | null
  bar: SemanticRect
  skipped: SemanticRect | null
  error: SemanticRect | null
  retry: SemanticRect | null
  cancel: SemanticRect | null
  download: SemanticRect | null
  downloadRetry: SemanticRect | null
  fileName: SemanticRect | null
}

/** #t211d WebDAV 卡几何(卡+三字段+勾选+按钮行+清空确认+测试结果+错误/消息+传输区;
 *  rect 均 main 坐标,绘制时减 scrollOffset;进度子块按状态可空;追加在备份卡之后)。 */
interface ProfileWebdavGeom {
  card: SemanticRect
  title: SemanticRect
  /** 已配置/未配置(卡头右侧)。 */
  status: SemanticRect
  note: SemanticRect
  urlLabel: SemanticRect
  urlField: SemanticRect
  usernameLabel: SemanticRect
  usernameField: SemanticRect
  passwordLabel: SemanticRect
  passwordField: SemanticRect
  /** 允许私网 checkbox 钮(rect 含方框+label)。 */
  allowPrivate: SemanticRect
  /** 私网说明(无条件存在,同旧 DOM L11222;可空仅为几何对称)。 */
  privateNote: SemanticRect | null
  save: SemanticRect
  test: SemanticRect
  /** 清空配置钮(!clearOpen 才在)。 */
  clearOpen: SemanticRect | null
  /** 清空确认行(clearOpen 才在):说明/确认/取消。 */
  confirmNote: SemanticRect | null
  confirm: SemanticRect | null
  cancel: SemanticRect | null
  /** 测试结果行(test 非 null 才在):tag+text。 */
  testResult: SemanticRect | null
  testResultTag: SemanticRect | null
  testResultText: SemanticRect | null
  /** 卡错误(role alert;error 非空才在)。 */
  error: SemanticRect | null
  /** 卡消息(role status;message 非空才在)。 */
  message: SemanticRect | null
  transfer: {
    box: SemanticRect
    title: SemanticRect
    note: SemanticRect
    upload: SemanticRect
    uploadNote: SemanticRect
    downloadNameLabel: SemanticRect
    downloadNameField: SemanticRect
    download: SemanticRect
    downloadPasswordLabel: SemanticRect
    downloadPasswordField: SemanticRect
    downloadNote: SemanticRect
    /** 传输进度(job 非 null 才在;running=cancel,paused=confirm 行,failed/cancelled=retry)。 */
    progress: {
      box: SemanticRect
      status: SemanticRect
      direction: SemanticRect
      stage: SemanticRect | null
      bytes: SemanticRect | null
      percent: SemanticRect | null
      bar: SemanticRect | null
      cancel: SemanticRect | null
      cancelNote: SemanticRect | null
      confirmRow: SemanticRect | null
      confirmNote: SemanticRect | null
      confirm: SemanticRect | null
      dismiss: SemanticRect | null
      error: SemanticRect | null
      /** 重试(failed/cancelled 共用;两态互斥)。 */
      retry: SemanticRect | null
    } | null
    /** 传输消息(transfer.message 非空才在)。 */
    message: SemanticRect | null
  }
}

/** #t211e 存储页几何(单列卡;draw/rebuild 共用;rect 均 main 坐标,绘制时减 scrollOffset)。 */
interface StorageGeomData {
  contentHeight: number
  /** 页头 h2「空间去哪了」。 */
  heading: SemanticRect
  /** 刷新钮(88×36,right)。 */
  refresh: SemanticRect
  /** 副标「文字缓存 · 媒体缓存 · 导出文件」。 */
  subtitle: SemanticRect
  /** 加载行「统计中…」(仅 loading 态)。 */
  loading: SemanticRect | null
  /** 消息行(storageMessage,非空才在)。 */
  message: SemanticRect | null
  /** 配额警告行(非空才在)。 */
  quotaWarning: SemanticRect | null
  /** 占用总览卡(卡头 + 三格;bar 为 track 内填充条)。 */
  overview: {
    card: SemanticRect
    title: SemanticRect
    total: SemanticRect
    items: Array<{ card: SemanticRect; label: SemanticRect; value: SemanticRect; track: SemanticRect; bar: SemanticRect; meta: SemanticRect }>
  }
  /** 导出文件卡(行卡;确认态 hint+confirm+cancel,否则 delete[+reason])。 */
  exports: {
    card: SemanticRect
    title: SemanticRect
    count: SemanticRect
    empty: SemanticRect | null
    rows: Array<{
      card: SemanticRect
      name: SemanticRect
      meta: SemanticRect
      hint: SemanticRect | null
      confirm: SemanticRect | null
      cancel: SemanticRect | null
      del: SemanticRect | null
      reason: SemanticRect | null
    }>
  }
  /** 媒体配额卡(输入框 + 单位 + 保存钮 + 提示)。 */
  quota: {
    card: SemanticRect
    title: SemanticRect
    source: SemanticRect
    note: SemanticRect
    input: SemanticRect
    unit: SemanticRect
    save: SemanticRect
    hint: SemanticRect | null
  }
  /** 按书清理卡(行卡;确认态 confirm+cancel,否则清理钮)。 */
  books: {
    card: SemanticRect
    title: SemanticRect
    count: SemanticRect
    empty: SemanticRect | null
    rows: Array<{
      card: SemanticRect
      name: SemanticRect
      pinned: SemanticRect | null
      text: SemanticRect
      media: SemanticRect
      confirm: SemanticRect | null
      cancel: SemanticRect | null
      clear: SemanticRect | null
    }>
  }
  /** 全部缓存卡(确认态 warn+confirm+cancel,否则清空全部钮)。 */
  clearAll: {
    card: SemanticRect
    title: SemanticRect
    note: SemanticRect
    warn: SemanticRect | null
    confirm: SemanticRect | null
    cancel: SemanticRect | null
    button: SemanticRect
  }
  /** 清空媒体卡(确认态 warn+confirm+cancel,否则清空媒体钮)。 */
  clearMedia: {
    card: SemanticRect
    title: SemanticRect
    note: SemanticRect
    warn: SemanticRect | null
    confirm: SemanticRect | null
    cancel: SemanticRect | null
    button: SemanticRect
  }
}

/** #t211c 阅读足迹几何(单列卡;draw/rebuild 共用;rect 均 main 坐标,绘制时减 scrollOffset)。 */
interface ProfileGeomData {
  contentHeight: number
  /** 页头 h2「阅读足迹」。 */
  heading: SemanticRect
  /** 刷新钮(88×36,right)。 */
  refresh: SemanticRect
  /** 副标「读了多久、读了哪本，都在这里」。 */
  subtitle: SemanticRect
  /** 快捷 4 钮(书源/存储/搜索/订阅),顺序即此。 */
  shortcutRects: SemanticRect[]
  /** 摘要 3 格(今日/最近七天/累计),顺序即此。 */
  tileRects: SemanticRect[]
  /** busy&&!hasStats 时的加载行。 */
  loading: SemanticRect | null
  /** error 卡(含 alert 文本区与重试钮)。 */
  error: { card: SemanticRect; text: SemanticRect; retry: SemanticRect } | null
  /** 热力卡(hasStats 时)。 */
  heat: {
    card: SemanticRect
    title: SemanticRect
    streak: SemanticRect
    cells: Array<{ rect: SemanticRect; day: ProfileHeatDay | null }>
    ariaLabel: string
    legendLow: SemanticRect
    legendCells: SemanticRect[]
    legendHigh: SemanticRect
  } | null
  /** 近 7 天卡。 */
  week: {
    card: SemanticRect
    title: SemanticRect
    last30: SemanticRect
    grid: SemanticRect
    ariaLabel: string
    cols: Array<{ value: SemanticRect; track: SemanticRect; bar: SemanticRect; label: SemanticRect }>
  } | null
  /** 时段卡(24 列;rawMax≤0 时 empty)。 */
  hours: {
    card: SemanticRect
    title: SemanticRect
    sub: SemanticRect
    empty: SemanticRect | null
    grid: SemanticRect | null
    ariaLabel: string
    cols: Array<{ track: SemanticRect; bar: SemanticRect; label: SemanticRect }>
  } | null
  /** 按书排行卡(可见行;more 钮仅 books>50)。 */
  books: {
    card: SemanticRect
    title: SemanticRect
    count: SemanticRect
    list: SemanticRect | null
    empty: SemanticRect | null
    rows: SemanticRect[]
    more: SemanticRect | null
  } | null
  /** 最近会话卡(最多 8 行)。 */
  sessions: {
    card: SemanticRect
    title: SemanticRect
    sub: SemanticRect
    list: SemanticRect | null
    empty: SemanticRect | null
    rows: SemanticRect[]
  } | null
  // -- #t211b 四卡 ------------------------------------------------------------
  /** 笔记与划线卡(行按钮在 rows[i] 内右下角;error/empty 互斥)。 */
  notes: {
    card: SemanticRect
    title: SemanticRect
    count: SemanticRect
    refresh: SemanticRect
    error: SemanticRect | null
    empty: SemanticRect | null
    list: SemanticRect | null
    rows: SemanticRect[]
  } | null
  /** 设置入口卡(存储/自动任务/关于 + 三主题钮 + about 行;warning 可空)。 */
  entries: {
    card: SemanticRect
    title: SemanticRect
    sub: SemanticRect
    summary: SemanticRect
    warning: SemanticRect | null
    storage: SemanticRect
    autoTask: SemanticRect
    aboutButton: SemanticRect
    themes: Array<{ name: string; rect: SemanticRect }>
    about: SemanticRect
  } | null
  /** 自动任务卡(启用 checkbox 钮;interval/target 为原生 select 字段几何;notice/last 互斥可空)。 */
  autoTask: {
    card: SemanticRect
    title: SemanticRect
    sub: SemanticRect
    enable: SemanticRect
    interval: SemanticRect
    target: SemanticRect
    run: SemanticRect
    notice: SemanticRect | null
    last: SemanticRect | null
  } | null
  /** 清空统计卡(未确认=open 钮;确认态=confirmText+confirm+cancel)。 */
  statsClear: {
    card: SemanticRect
    title: SemanticRect
    sub: SemanticRect
    open: SemanticRect | null
    confirmText: SemanticRect | null
    confirm: SemanticRect | null
    cancel: SemanticRect | null
  } | null
  /**
   * #t211c 备份卡(备份 + 导入行;追加在 t211b 四卡之后)。
   * 进度/错误/下载/导入进度节点按状态可空;弹窗几何绘制期另算(drawBackupImportPreview)。
   */
  backup: {
    card: SemanticRect
    title: SemanticRect
    sub: SemanticRect
    /** backup-note(打包内容说明;恒在)。 */
    note: SemanticRect
    /** backup-no-font(fontCount===0 才在)。 */
    noFont: SemanticRect | null
    /** 固定下载链接说明(无 testid 的 muted 行;恒在)。 */
    linkNote: SemanticRect
    /** backup-password 原生字段 rect(kind text;值走壳镜像)。 */
    password: SemanticRect
    passwordHint: SemanticRect
    startFull: SemanticRect
    startLight: SemanticRect
    lightHint: SemanticRect
    /** backup-message(backupMessage 非空才在)。 */
    message: SemanticRect | null
    importStart: SemanticRect
    importHint: SemanticRect
    /** backup-import-password 原生字段 rect。 */
    importPassword: SemanticRect
    /** backup-import-message(非空才在)。 */
    importMessage: SemanticRect | null
    /** backup-import-progress(backupImportJob 非 null 才在;failed=error+retry,running=cancel)。 */
    importProgress: ProfileBackupImportProgGeom | null
    /** backup-progress(backupJob 非 null 才在;kind/percent 只画不挂节点)。 */
    progress: ProfileBackupProgGeom | null
  } | null
  /** #t211d WebDAV 卡(追加在备份卡之后;hasStats/怪值下恒在,随 profile 路由渲染)。 */
  webdav: ProfileWebdavGeom | null
}

/** #t208b StatePanel 式面板几何(标题/文案/动作钮;search buildState 同口径)。 */
interface ExplorePanelGeom {
  card: SemanticRect
  title: string
  titleRect: SemanticRect
  message: string
  messageRect: SemanticRect
  action: SemanticRect
  actionId: string
  actionLabel: string
  actionDisabled: boolean
}

/** #t208b 源卡几何(名称/分组/分类数/错误|无分类|chips 三态互斥)。 */
interface ExploreCardGeom {
  key: string
  card: SemanticRect
  nameText: string
  nameRect: SemanticRect
  groupText: string
  groupRect: SemanticRect
  countText: string
  countRect: SemanticRect
  errorText: string | null
  errorRect: SemanticRect | null
  noCategoryText: string | null
  noCategoryRect: SemanticRect | null
  chips: Array<{ id: string; text: string; rect: SemanticRect; active: boolean; url: string }>
  more: { id: string; label: string; rect: SemanticRect } | null
}

/** #t208b 分组 section 几何(h3 + 「N 个源」+ 源卡列表)。 */
interface ExploreSectionGeom {
  key: string
  titleText: string
  titleRect: SemanticRect
  countText: string
  countRect: SemanticRect
  cards: ExploreCardGeom[]
}

/** #t208b 发现页几何(内容坐标;drawExplore/语义节点减 scrollOffset 绘制)。
 *  分支按旧 DOM App.vue L10273–10443 链:链 A(explore-load-error)独立 v-if,
 *  链 B v-if/else-if 顺序 loading→error-empty→no-sources→list→results。 */
interface ExploreGeomData {
  contentHeight: number
  /** 页头 h2「按分类找书」。 */
  heading: SemanticRect
  /** 页头刷新钮(explore-refresh;disabled=loading)。 */
  refresh: { rect: SemanticRect; label: string; disabled: boolean }
  subtitle: string
  subtitleRect: SemanticRect
  /** 筛选输入框(原生 input 挂载位;仅 list 分支,其余分支 null)。 */
  query: SemanticRect | null
  /** 链 A:有源加载失败(explore-load-error + explore-error-retry)。 */
  loadError: ExplorePanelGeom | null
  /** 链 B①:分类加载中(状态文本「正在加载分类…」,role=status)。 */
  loadingCategories: { text: string; rect: SemanticRect } | null
  /** 链 B②:无源加载失败(explore-load-error-empty + explore-error-retry-empty)。 */
  loadErrorEmpty: ExplorePanelGeom | null
  /** 链 B③:无可发现源(explore-empty:去书源 + 重新检查)。 */
  noSources: {
    card: SemanticRect
    titleRect: SemanticRect
    messageRect: SemanticRect
    goto: SemanticRect
    retry: SemanticRect
    retryLabel: string
    retryDisabled: boolean
  } | null
  /** 链 B④:源列表(工具行「共 N 个源」+ sections + 卡片)。 */
  list: {
    countText: string
    countRect: SemanticRect
    sections: ExploreSectionGeom[]
  } | null
  /** 链 B④ 筛选空态(explore-filter-empty + explore-clear-filter)。 */
  filterEmpty: {
    card: SemanticRect
    titleRect: SemanticRect
    messageRect: SemanticRect
    action: SemanticRect
  } | null
  /** 链 B⑤:分类结果页。 */
  detail: {
    kickerText: string
    kickerRect: SemanticRect
    heading: SemanticRect
    closeCategory: SemanticRect
    subText: string
    subRect: SemanticRect
    /** busy && books 0 → 状态文本「正在加载书目…」(role=status)。 */
    loadingBooks: { text: string; rect: SemanticRect } | null
    /** books.length → 结果行(exploreBookRows 口径;x 已含 cx)。 */
    rows: Array<{
      book: GpuExploreBook
      rect: SemanticRect
      cover: SemanticRect
      textX: number
      textWidth: number
      ariaLabel: string
    }>
    listRect: SemanticRect
    /** exploreError → 书目加载失败(explore-books-error + explore-books-retry)。 */
    booksError: ExplorePanelGeom | null
    /** !busy && books 0 → 这个分类暂时没有书(explore-books-empty + explore-books-empty-retry)。 */
    booksEmpty: ExplorePanelGeom | null
    /** hasMore && !error → 加载更多(explore-more;disabled=busy)。 */
    loadMore: { rect: SemanticRect; label: string; disabled: boolean } | null
    /** !error && books → 「没有更多了」(explore-no-more)。 */
    noMore: { text: string; rect: SemanticRect } | null
  } | null
}

interface DetailGeomData {
  contentHeight: number
  /** loading/empty/error 状态卡(与 hero 互斥;错误卡 danger 描边 + 重试)。 */
  state: {
    kind: 'loading' | 'empty' | 'error'
    card: SemanticRect
    title: SemanticRect | null
    body: SemanticRect | null
    action: SemanticRect | null
    skeleton: SemanticRect[]
  } | null
  hero: {
    cover: SemanticRect
    name: SemanticRect
    nameFont: number
    meta1: SemanticRect
    meta2: SemanticRect
    pills: Array<{ id: string; text: string; rect: SemanticRect }>
    readtime: SemanticRect | null
    actions: DetailActionGeom[]
    simulate: SemanticRect | null
    progress: { bar: SemanticRect; text: SemanticRect | null } | null
  } | null
  /** 「更多」菜单(detailMoreOpen 开;无 scrim,点外/Escape 关;菜单项语义=button)。 */
  menu: { panel: SemanticRect; items: Array<{ id: string; label: string; rect: SemanticRect; disabled: boolean }> } | null
  intro: { toggle: SemanticRect; open: boolean; textRect: SemanticRect | null } | null
  /** #t207b 旧版 PDF 重导入提示(hero 之后、简介之前;控件同注册,文字在此绘制)。 */
  pdfHint: { text: string; rect: SemanticRect } | null
  toc: {
    heading: SemanticRect
    meta: SemanticRect | null
    metaText: string | null
    smart: SemanticRect
    rows: DetailTocRowGeom[]
    loading: SemanticRect | null
    error: DetailTocErrorGeom | null
    expand: SemanticRect | null
    expandLabel: string | null
    more: SemanticRect | null
    moreLabel: string | null
  } | null
  dock: { container: SemanticRect; read: SemanticRect } | null
}

/**
 * #t206d 书籍信息弹窗几何(每帧重算,弹窗展开时非空)。
 * 面板居中遮罩;字段行 label 在上输入框在下;按钮行 选封面/保存/取消;notice 有文案才占位。
 */
interface BookEditGeom {
  panel: SemanticRect
  close: SemanticRect
  /** 标题「书籍信息」与说明文案的绘制位置(仅绘制用,非控件)。 */
  heading: { x: number; y: number }
  desc: { x: number; y: number }
  fields: Array<{
    fieldId: string
    kind: 'input' | 'textarea'
    label: string
    labelPos: { x: number; y: number }
    rect: SemanticRect
  }>
  pick: SemanticRect
  save: SemanticRect
  cancel: SemanticRect
  notice: SemanticRect | null
}

export interface GpuAppShellHandle {
  readonly root: HTMLElement
  statePublic(): GpuAppShellStateView
  /** 数据/阶段变化后重绘;保留滚动位置(内容变短时 clamp)。 */
  updateHome(view: GpuHomeView): void
  /** 更新书库视图;保留当前路由滚动(内容变短时 clamp)。 */
  updateShelf(view: GpuShelfView): void
  /** #t207a 更新详情视图;保留当前路由滚动(内容变短时 clamp)。 */
  updateDetail(view: GpuDetailView): void
  /** #t208a 更新搜索视图;保留当前路由滚动(内容变短时 clamp)。 */
  updateSearch(view: GpuSearchView): void
  /** #t208b 更新发现视图;保留当前路由滚动(内容变短时 clamp)。 */
  updateExplore(view: GpuExploreView): void
  /** #t209a 更新书源列表视图;保留当前路由滚动(内容变短时 clamp)。 */
  updateSources(view: GpuSourcesView): void
  /** #t210a 更新 RSS 订阅视图;保留当前路由滚动(内容变短时 clamp)。 */
  updateRss(view: GpuRssView): void
  /** #t211a 更新阅读足迹视图;保留当前路由滚动(内容变短时 clamp)。 */
  updateProfile(view: GpuProfileView): void
  /** #t211e 更新存储页视图;保留当前路由滚动(内容变短时 clamp)。 */
  updateStorage(view: GpuStorageView): void
  /** #t207b 滚动文件 sheet(钳 [0,maxScroll];sheet 未开/未建几何时忽略)。 */
  scrollFilesTo(offset: number): void
  /** #t207d 滚动换源弹窗(钳 [0,maxScroll];弹窗未开/未建几何时忽略)。 */
  scrollSwitchTo(offset: number): void
  /** #t207d 滚动模拟阅读弹窗(钳 [0,maxScroll];弹窗未开/未建几何时忽略)。 */
  scrollSimulateTo(offset: number): void
  /** 宿主直接切换路由(不回调 onNavigate)。 */
  setRoute(route: 'home' | 'shelf' | 'detail' | 'search' | 'explore' | 'sources' | 'rss' | 'profile' | 'storage'): void
  setStatus(text: string, alert?: boolean): void
  /** 底部居中提示,约 1600ms 自动消失。 */
  showToast(text: string): void
  openDialog(spec: GpuAppDialog): void
  closeDialog(): void
  /** #t216b 原更新对话框(busy/error/正文/额外钮等);保留焦点。无弹窗 no-op。 */
  updateDialog(spec: Partial<GpuAppDialog>): void
  /** #t216b 当前对话框 spec(未开 null);宿主判断是否该更新(如清日志只刷关于弹窗)。 */
  getDialog(): GpuAppDialog | null
  scrollOffset(): number
  /** 设置滚动偏移(clamp 到 [0,maxScroll])。 */
  scrollTo(offset: number): void
  /** #t206e 读场景原生输入字段镜像值(网址/分组名/规则示例/书籍信息草稿等;
   *  fieldId 见 gpu-shelf-*.ts 的 SHELF_*_FIELD / BOOK_EDIT_*_FIELD 常量)。 */
  getShelfFieldValue(fieldId: string): string
  flush(): Promise<void>
  /** 幂等。 */
  destroy(): void
}

// ---------------------------------------------------------------------------
// 纯函数(旧 App 口径,对照 App.vue 的 greeting/readPrompt/todayLabel/
// shortDuration/shelfUpdateLabel;单测断言具体数值)
// ---------------------------------------------------------------------------

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'] as const

/** 旧 App:hour<6 夜深了;<11 早上好;<14 中午好;<18 下午好;else 晚上好。 */
export function homeGreeting(date: Date): string {
  const hour = date.getHours()
  if (hour < 6) return '夜深了'
  if (hour < 11) return '早上好'
  if (hour < 14) return '中午好'
  if (hour < 18) return '下午好'
  return '晚上好'
}

/** 旧 App:18–2 点『今晚读点什么』,其余『今天读点什么』。 */
export function homeReadPrompt(date: Date): string {
  const hour = date.getHours()
  return hour >= 18 || hour < 2 ? '今晚读点什么' : '今天读点什么'
}

/** 旧 App:`M 月 D 日 · 周X`。 */
export function homeTodayLabel(date: Date): string {
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日 · 周${WEEKDAYS[date.getDay()]}`
}

/**
 * 旧 App shortDuration:<=0『0 分』;<1h 取整且至少 1『N 分』;
 * <10h 一位小数『N.N 时』;否则『N 时』。
 */
export function homeShortDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0 分'
  if (ms < 3_600_000) return `${Math.max(1, Math.round(ms / 60_000))} 分`
  const hours = ms / 3_600_000
  if (hours < 10) return `${hours.toFixed(1)} 时`
  return `${Math.round(hours)} 时`
}

/**
 * 更新卡副标:优先『更新 最新章节名』(chapterLabel),否则回退当前章索引 chapterIndex
 * (0 基,近似显示『更新 N 章』N=round;非总章数),否则空串(渲染层再兜底宿主 updateLabel)。
 */
export function homeUpdateLabel(book: GpuHomeBook): string {
  const latest = (book.chapterLabel ?? '').trim()
  if (latest) return `更新 ${latest}`
  if (typeof book.chapterIndex === 'number' && Number.isFinite(book.chapterIndex) && book.chapterIndex > 0) {
    return `更新 ${Math.round(book.chapterIndex)} 章`
  }
  return ''
}

// ---------------------------------------------------------------------------
// 布局纯函数(卡 §3 断点;单测断言具体数值)
// ---------------------------------------------------------------------------

const TOPBAR_HEIGHT = 55
/**
 * 宽屏(侧栏布局,真实宽度 > 900)界面整体放大倍率:布局按 1/zoom 逻辑尺寸计算,
 * 再用绘制变换整体放大(字号/行距/卡片/图标同步等比放大,不会互相叠字)。正文阅读字号不受影响。
 */
const WIDE_UI_ZOOM = 1.2

/** 输入事件坐标按整体放大倍率换算回逻辑坐标(布局/命中测试都是逻辑坐标)。 */
function scaleInputEvent(ev: RenderInputEvent, k: number): RenderInputEvent {
  if (ev.type === 'wheel') {
    return { ...ev, x: ev.x * k, y: ev.y * k, deltaX: ev.deltaX * k, deltaY: ev.deltaY * k }
  }
  return { ...ev, x: ev.x * k, y: ev.y * k }
}
const BOTTOM_NAV_HEIGHT = 60
const SIDE_NAV_WIDTH = 208
const HOME_MAX_WIDTH = 780
const HIT_MIN = 44

export function computeGpuAppShellLayout(
  width: number,
  height: number,
  opts?: { navMode?: 'side' | 'bottom' },
): GpuAppShellLayout {
  const w = Math.max(0, Math.floor(width))
  const h = Math.max(0, Math.floor(height))
  const navMode: 'side' | 'bottom' = opts?.navMode ?? (w > 900 ? 'side' : 'bottom')
  const compact = w <= 720
  const topbar: GpuAppShellLayoutRect = { x: 0, y: 0, width: w, height: TOPBAR_HEIGHT }
  const nav: GpuAppShellLayoutRect =
    navMode === 'side'
      ? { x: 0, y: TOPBAR_HEIGHT, width: SIDE_NAV_WIDTH, height: Math.max(0, h - TOPBAR_HEIGHT) }
      : { x: 0, y: Math.max(0, h - BOTTOM_NAV_HEIGHT), width: w, height: BOTTOM_NAV_HEIGHT }
  const main: GpuAppShellLayoutRect =
    navMode === 'side'
      ? {
          x: SIDE_NAV_WIDTH,
          y: TOPBAR_HEIGHT,
          width: Math.max(0, w - SIDE_NAV_WIDTH),
          height: Math.max(0, h - TOPBAR_HEIGHT),
        }
      : {
          x: 0,
          y: TOPBAR_HEIGHT,
          width: w,
          height: Math.max(0, h - TOPBAR_HEIGHT - BOTTOM_NAV_HEIGHT),
        }
  const pad = navMode === 'side' ? 28 : compact ? 14 : 18
  const avail = Math.max(0, main.width - pad * 2)
  const contentWidth = Math.min(HOME_MAX_WIDTH, avail)
  const contentLeft = main.x + Math.max(0, (main.width - contentWidth) / 2)
  const single = navMode !== 'side'
  const gap = single ? 18 : 30
  const colsTotal = Math.max(0, contentWidth - (single ? 0 : gap))
  const leftWidth = single ? contentWidth : Math.round((colsTotal * 1.55) / 2.55)
  const rightWidth = single ? contentWidth : colsTotal - leftWidth
  const titleFont = compact ? 30 : 40
  const searchHeight = compact ? 42 : 46
  const continueCover = compact
    ? { width: 54, height: 76 }
    : navMode === 'side'
      ? { width: 84, height: 116 }
      : { width: 62, height: 86 }
  return {
    width: w,
    height: h,
    navMode,
    compact,
    topbarHeight: TOPBAR_HEIGHT,
    bottomNavHeight: BOTTOM_NAV_HEIGHT,
    sideNavWidth: SIDE_NAV_WIDTH,
    topbar,
    nav,
    main,
    homeContent: { left: contentLeft, width: contentWidth },
    homeColumns: { single, gap, leftWidth, rightWidth },
    hero: {
      titleFont,
      titleLineHeight: Math.round(titleFont * 1.16),
      searchHeight,
      searchWidth: Math.min(560, contentWidth),
    },
    continueCover,
    updates: compact
      ? { columns: 3, gap: 8, stretch: true }
      : { columns: 3, gap: 14, stretch: false },
    statsLayout: single ? 'row3' : 'stack',
    hitMin: HIT_MIN,
    maxScrollFor(contentHeight: number): number {
      if (!Number.isFinite(contentHeight)) return 0
      return Math.max(0, Math.round(contentHeight - main.height))
    },
  }
}

function sameLayout(a: GpuAppShellLayout, b: GpuAppShellLayout | null): boolean {
  if (!b) return false
  return (
    a.width === b.width &&
    a.height === b.height &&
    a.navMode === b.navMode &&
    a.topbar.width === b.topbar.width &&
    a.topbar.height === b.topbar.height &&
    a.nav.x === b.nav.x &&
    a.nav.y === b.nav.y &&
    a.nav.width === b.nav.width &&
    a.nav.height === b.nav.height &&
    a.main.x === b.main.x &&
    a.main.y === b.main.y &&
    a.main.width === b.main.width &&
    a.main.height === b.main.height
  )
}

// ---------------------------------------------------------------------------
// 颜色/小工具
// ---------------------------------------------------------------------------

const THEME: UiTokens = UI_THEMES.light

function css(rgb: UiRgb): string {
  return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`
}

function rgba(rgb: UiRgb, a = 255): RGBA {
  return [rgb[0], rgb[1], rgb[2], a]
}

const C = {
  paper: css(THEME.paper),
  paper2: css(THEME.paper2),
  ink: css(THEME.ink),
  ink2: css(THEME.ink2),
  ink3: css(THEME.ink3),
  line: css(THEME.line),
  accent: css(THEME.accent),
  accentSoft: css(THEME.accentSoft),
  danger: css(THEME.danger),
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}

function hashString(s: string): number {
  let h = 0
  for (const ch of s) h = (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0
  return h
}

/** 旧 App coverStyle:hsl(hue 24% 44%) 稳定首字封面色。 */
function hslToRgb(h: number, s: number, l: number): UiRgb {
  const c = (1 - Math.abs(2 * l - 1)) * s
  const hp = (((h % 360) + 360) % 360) / 60
  const x = c * (1 - Math.abs((hp % 2) - 1))
  let r = 0
  let g = 0
  let b = 0
  if (hp < 1) [r, g, b] = [c, x, 0]
  else if (hp < 2) [r, g, b] = [x, c, 0]
  else if (hp < 3) [r, g, b] = [0, c, x]
  else if (hp < 4) [r, g, b] = [0, x, c]
  else if (hp < 5) [r, g, b] = [x, 0, c]
  else [r, g, b] = [c, 0, x]
  const m = l - c / 2
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)]
}

/** 导出:E2E 回归用,取封面回退首字底色的确定性 RGB。 */
export function coverTone(name: string): UiRgb {
  return hslToRgb(hashString(name || '?') % 360, 0.24, 0.44)
}

/** 文本装得下判据:与 drawText 截断口径一致(超宽即截断加『…』)——measure ≤ maxWidth - measure('…') 才算完整显示。 */
export function textFits(measure: (t: string, s: number) => number, text: string, fontSize: number, maxWidth: number): boolean {
  if (maxWidth <= 0) return true
  return measure(text, fontSize) <= maxWidth - measure('…', fontSize)
}

/** 超宽自适应缩排:从 baseSize 以 0.5 步进缩小到 textFits 为止,触底 minSize(仍装不下则返回 minSize)。 */
export function fitFontSize(
  measure: (t: string, s: number) => number,
  text: string,
  baseSize: number,
  maxWidth: number,
  minSize = 8.5,
): number {
  let fs = baseSize
  while (fs > minSize && !textFits(measure, text, fs, maxWidth)) fs -= 0.5
  return fs
}

/** 品牌标题布局参数:drawTopbar 的 drawSpaced 与 computeGpuTopbar 的测量共用(视觉/rect 一致,t205a-fix2)。 */
const BRAND_TITLE_TEXT = '首页'
const BRAND_TITLE_X = 60
const BRAND_TITLE_FONT = 20
const BRAND_TITLE_SPACING = BRAND_TITLE_FONT * 0.16

/** 顶栏控件布局视图(单测 seam):rebuildGeometry 与 drawTopbar 共用同一套 rect(t205a-fix2)。 */
export interface GpuTopbarLayout {
  brand: SemanticRect
  search: SemanticRect
  status: SemanticRect
  refresh: SemanticRect
  /** 版本胶囊;null = 空间不足让位(不绘制)。 */
  version: SemanticRect | null
  /** 品牌标题安全区右缘(标题视觉终点 + 12 内边距),drawSpaced 逐字符推进口径。 */
  brandEnd: number
}

/**
 * 顶栏布局纯函数(t205a-fix2 单测 seam):右侧自右向左 刷新 44 → 版本胶囊 → 状态(≤240) → 搜索 44,
 * 左侧为品牌保留 brandEnd + gap 安全区;标题终点用 measure 结果计算,不硬编码。
 * t205a-fix2 修复:搜索固定 44×44 在品牌安全区右侧;版本胶囊放不下即让位(隐藏),
 * 状态右对齐、宽 = 剩余空间(≤240)可压到 0 —— 任何宽度下顶栏控件两两不重叠、不出视口。
 */
export function computeGpuTopbar(opts: {
  width: number
  version: string | null
  measure: (t: string, s: number) => number
  /** 品牌标题文本;缺省 '首页'(旧调用方不变,t206a 书库路由用 '书库')。 */
  title?: string
}): GpuTopbarLayout {
  const refresh: SemanticRect = { x: opts.width - 16 - 44, y: (TOPBAR_HEIGHT - 44) / 2, width: 44, height: 44 }
  // 品牌标题终点按 drawSpaced 逐字符推进口径算(与绘制一致),+12 内边距 = 安全区右缘。
  const brandTitle = (opts.title ?? '').trim() || BRAND_TITLE_TEXT
  let brandEndX = BRAND_TITLE_X
  for (const ch of Array.from(brandTitle)) {
    brandEndX += opts.measure(ch, BRAND_TITLE_FONT) + BRAND_TITLE_SPACING
  }
  const brandEnd = brandEndX + 12
  // 品牌命中区:不缩小旧 130 宽(命中余量),标题实测更宽时随宽。
  const brand: SemanticRect = { x: 12, y: 6, width: Math.max(130, Math.ceil(brandEnd) + 8 - 12), height: 44 }
  const searchMinX = brand.x + brand.width + 8
  const versionW = opts.version ? Math.ceil(opts.measure(opts.version, 10)) + 14 : 0
  // 版本胶囊:放得下(不挤掉搜索 44+gap)才显示,否则让位(隐藏)。
  let version: SemanticRect | null = null
  if (opts.version && refresh.x - 10 - 10 - versionW >= searchMinX + 44 + 10) {
    version = { x: refresh.x - 10 - versionW, y: (TOPBAR_HEIGHT - 18) / 2, width: versionW, height: 18 }
  }
  const statusRight = version ? version.x - 10 : refresh.x - 10
  // 状态:右对齐,宽 = 可用空间(≤240),可压到 0 让位;搜索固定 44×44 在状态左侧、品牌右侧。
  const statusAvail = statusRight - 10 - (searchMinX + 44 + 10)
  const statusW = statusAvail > 0 ? clamp(statusAvail, 0, 240) : 0
  const status: SemanticRect = { x: statusRight - statusW, y: (TOPBAR_HEIGHT - 16) / 2, width: statusW, height: 16 }
  const search: SemanticRect = { x: Math.max(searchMinX, statusRight - statusW - 10 - 44), y: (TOPBAR_HEIGHT - 44) / 2, width: 44, height: 44 }
  return { brand, search, status, refresh, version, brandEnd }
}

/** 命中测试单控件结构约束(GpuAppShell.Control 结构满足)。 */
export interface HitControl {
  id: string
  region: 'home' | 'topbar' | 'nav' | 'dialog'
  rect: SemanticRect
  focusable?: boolean
}

/**
 * 命中测试纯函数(单测 seam):弹窗最上 → 固定区(顶栏/底栏,后声明在上)→ home 区。
 * home 控件受 main 视口矩形裁剪(命中点须落在 main 内,cy=rect.y-scrollOffset),main=null 永不命中;
 * home 区内后声明者在上,命中随 scrollOffset 平移。固定区恒优先于 home(绘制/命中层级:顶栏/底栏在最上)。
 */
export function hitTestControls<T extends HitControl>(
  controls: T[],
  main: SemanticRect | null,
  scrollOffset: number,
  x: number,
  y: number,
): T | null {
  const hitIn = (c: T, cy: number): boolean =>
    x >= c.rect.x && x <= c.rect.x + c.rect.width && y >= cy && y <= cy + c.rect.height
  // 弹窗最上。
  const dialogs = controls.filter((c) => c.region === 'dialog')
  for (let i = dialogs.length - 1; i >= 0; i--) if (hitIn(dialogs[i], dialogs[i].rect.y)) return dialogs[i]
  // 固定区(顶栏/底栏):恒在最上、不受 main 裁剪;后声明在上 → 逆序。
  const fixed = controls.filter((c) => c.region === 'topbar' || c.region === 'nav')
  for (let i = fixed.length - 1; i >= 0; i--) if (hitIn(fixed[i], fixed[i].rect.y)) return fixed[i]
  // home 区:受 main 视口矩形裁剪,main 缺失或命中点在 main 外永不命中;后声明在上 → 逆序。
  if (!main) return null
  if (x < main.x || x > main.x + main.width || y < main.y || y > main.y + main.height) return null
  const home = controls.filter((c) => c.region === 'home')
  for (let i = home.length - 1; i >= 0; i--) {
    const c = home[i]
    if (hitIn(c, c.rect.y - scrollOffset)) return c
  }
  return null
}

/**
 * #t206c 焦点滚入目标 scrollOffset(null = 无需滚动)。单测 seam。
 * 可视内容带 = [main.y + off, main.y + main.height + off](与 hitTestControls 的
 * main 裁剪同口径;视口 y = 内容 y - off)。t205a 旧实现漏 main.y(顶栏高度),
 * 触发提前 55px:点近折线控件时 pointerdown 焦点滚动把它滚离按下点,
 * pointerup 重判失配丢点击(t206c E2E 实测)。
 */
export function focusScrollTarget<T extends { rect: SemanticRect }>(
  c: T,
  main: SemanticRect | null,
  scrollOffset: number,
  margin = 8,
): number | null {
  if (!main) return null
  const viewTop = main.y + scrollOffset
  const viewBottom = viewTop + main.height
  if (c.rect.y < viewTop + margin) return c.rect.y - main.y - margin
  if (c.rect.y + c.rect.height > viewBottom - margin) {
    return c.rect.y + c.rect.height - main.y - main.height + margin
  }
  return null
}

function firstGrapheme(name: string): string {
  return Array.from(name || '书')[0] ?? '书'
}

/** 垂直居中 yTop(字号按 1.2 行高估)。 */
function centerY(boxY: number, boxH: number, fontSize: number): number {
  return boxY + (boxH - fontSize * 1.2) / 2
}

function wrapText(text: string, maxWidth: number, fontSize: number, measure: (t: string, s: number) => number): string[] {
  const lines: string[] = []
  let cur = ''
  for (const ch of Array.from(text)) {
    if (ch === '\n') {
      lines.push(cur)
      cur = ''
      continue
    }
    if (cur && measure(cur + ch, fontSize) > maxWidth) {
      lines.push(cur)
      cur = ch
    } else {
      cur += ch
    }
  }
  if (cur) lines.push(cur)
  return lines.length > 0 ? lines : ['']
}

/** #t216b 单行省略:measure(line) ≤ maxWidth 原样返回;否则逐字符截断,
 *  使「前缀+…」总宽 ≤ maxWidth(与 drawText 的 maxWidth 单行省略口径一致,
 *  ui-text.ts:74-90;但按码点粒度、measure 注入——可单测。绘制侧仍有
 *  drawText maxWidth 兜底,两处截断点收敛)。 */
export function ellipsizeGpuAppDialogLine(
  line: string,
  maxWidth: number,
  measure: (t: string, s: number) => number,
  fontSize = 13,
): string {
  if (measure(line, fontSize) <= maxWidth) return line
  const ellW = measure('…', fontSize)
  let out = ''
  for (const ch of Array.from(line)) {
    if (measure(out + ch, fontSize) + ellW > maxWidth) break
    out += ch
  }
  return out + '…'
}

/** #t216b 对话框正文行策略:lines 模式保行数保序、逐行超宽省略;
 *  body 模式按宽换行、封顶 8 行(旧 drawDialog 口径)。 */
export function computeGpuAppDialogBodyLines(
  spec: { body?: string; lines?: string[] },
  maxTextWidth: number,
  measure: (t: string, s: number) => number,
  fontSize = 13,
): string[] {
  if (spec.lines) return spec.lines.map((l) => ellipsizeGpuAppDialogLine(l, maxTextWidth, measure, fontSize))
  return wrapText(spec.body ?? '', maxTextWidth, fontSize, measure).slice(0, 8)
}

/** #t216b 对话框面板高度:16 顶 + 22 标题 + 10 距 + 行数×20 + (错误行 4 距+20 行高)
 *  + 16 + 44 按钮 + 16 底。无错误行时与旧 drawDialog 公式(124+行数×20)逐项一致,
 *  既有弹窗零像素漂移。 */
export function computeGpuAppDialogPanelHeight(bodyLineCount: number, hasError: boolean): number {
  return 16 + 22 + 10 + bodyLineCount * 20 + (hasError ? 8 + 20 : 0) + 16 + 44 + 16
}

function arc(env: SceneEnv, cx: number, cy: number, r: number, a0: number, a1: number, width: number, color: UiRgb): void {
  const d = env.draw
  const steps = Math.max(8, Math.ceil((Math.abs(a1 - a0) / (Math.PI * 2)) * 24))
  let px = cx + r * Math.cos(a0)
  let py = cy + r * Math.sin(a0)
  for (let i = 1; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps
    const nx = cx + r * Math.cos(a)
    const ny = cy + r * Math.sin(a)
    d.line(px, py, nx, ny, width, rgba(color), 1)
    px = nx
    py = ny
  }
}

type IconKind = 'search' | 'refresh' | 'home' | 'book' | 'compass' | 'rss' | 'person'

// ---------------------------------------------------------------------------
// 场景
// ---------------------------------------------------------------------------

interface Control {
  id: string
  role: SemanticRole
  name: string
  focusable: boolean
  /** 视口坐标(scroll=0 时的内容坐标);home 区控件绘制/命中时减 scrollOffset。 */
  rect: SemanticRect
  /** 'home'=随主页区滚动;其余为固定区。 */
  region: 'home' | 'topbar' | 'nav' | 'dialog'
  action: (() => void) | null
  states?: SemanticStates
}

/** #t207b 文件 sheet 内容绘制 op(内容坐标系:面板内容区左上=(0,0),y 向下;
 *  绘制时整体平移 panel.y+SHEET_HEADER_H-detailFilesScroll,并裁剪到面板可视区)。 */
type SheetOp =
  | { kind: 'text'; text: string; x: number; y: number; size: number; color: string; align?: 'left' | 'center' | 'right'; maxWidth?: number }
  | { kind: 'rect'; x: number; y: number; width: number; height: number; color: RGBA; alpha?: number }
  | { kind: 'roundRect'; x: number; y: number; width: number; height: number; radius: number; color: RGBA; alpha?: number }
  | { kind: 'stroke'; x: number; y: number; width: number; height: number; radius: number; color: UiRgb }
  | { kind: 'line'; x: number; y: number; width: number; color: RGBA }

interface DesiredNode {
  role: SemanticRole
  name: string
  states: SemanticStates
  bounds?: SemanticRect
}

interface HomeGeom {
  contentHeight: number
  kicker?: SemanticRect
  title1?: SemanticRect
  title2?: SemanticRect
  search?: SemanticRect
  continueCard?: SemanticRect
  continueCover?: SemanticRect
  continueBtn?: SemanticRect
  updatesHeading?: SemanticRect
  allBooks?: SemanticRect
  updateCards: { card: SemanticRect; cover: SemanticRect; nameY: number; subY: number }[]
  stats: { id: string; label: string; value: string; note: string; rect: SemanticRect; fit: GpuHomeStatFit | null }[]
  links: { id: string; segments: { text: string; color: string }[]; rect: SemanticRect }[]
  /** loading/empty/error 状态区。 */
  stateCard?: SemanticRect
  stateTitleY?: number
  stateBodyY?: number
  stateBodyLines?: string[]
  stateAction?: SemanticRect
  skeleton?: SemanticRect[]
  loadingTextY?: number
}

const NAV_ITEMS: { id: string; view: GpuAppView; name: string; icon: IconKind }[] = [
  { id: 'nav-home', view: 'home', name: '首页', icon: 'home' },
  { id: 'nav-shelf', view: 'shelf', name: '书库', icon: 'book' },
  { id: 'nav-explore', view: 'explore', name: '发现', icon: 'compass' },
  { id: 'nav-rss', view: 'rss', name: '订阅', icon: 'rss' },
  { id: 'nav-profile', view: 'profile', name: '我的', icon: 'person' },
]

class GpuAppShellScene implements RenderScene {
  readonly id = 'gpu-app-shell'
  readonly registry = new SemanticRegistry()
  private options: GpuAppShellOptions
  private home: GpuHomeView
  /** #t206a 书库:视图/route/滚动/品牌标题/几何/封面相位(卡 §3.2)。 */
  private shelf: GpuShelfView | null
  private route: 'home' | 'shelf' | 'detail' | 'search' | 'explore' | 'sources' | 'rss' | 'profile' | 'storage'
  private homeScroll = 0
  private shelfScroll = 0
  /** #t207a 详情:视图/滚动/菜单与简介开合/目录分页镜像/几何/标题节点。 */
  private detail: GpuDetailView | null
  private detailScroll = 0
  private detailMoreOpen = false
  private detailIntroOpen = false
  private detailTocPages = 1
  private detailTocExpanded = false
  private tocQueryMirror = ''
  /** #t207b 文件 sheet 本地 UI 状态:开合/滚动/面板展开为本地态;
   *  busy/deleting/confirmOpen/进度全部由视图字段驱动(无状态机)。 */
  private detailFilesOpen = false
  private detailFilesScroll = 0
  private detailFilesLayout: { panel: SemanticRect; maxScroll: number } | null = null
  private detailFilesOps: SheetOp[] = []
  /** sheet 原生字段(范围起止章/导出字体)视口 rect;detailFieldSpecs 挂 NativeInputLayer 用。 */
  private detailFilesFieldRects: Record<string, SemanticRect> = {}
  private detailPanelOpen: Record<'download' | 'media' | 'export', boolean> = {
    download: false,
    media: false,
    export: false,
  }
  private detailDownloadScope: 'rest' | 'all' | 'range' = 'rest'
  private detailDownloadFrom = 1
  private detailDownloadTo = 1
  /** #t207b 范围章号钳制上界(目录章数 || book.chapterCount;0=未知,钳 1)。 */
  private detailChapterTotal = 0
  private detailMediaScope: 'current' | 'all' | 'range' = 'current'
  private detailMediaFrom = 1
  private detailMediaTo = 1
  private detailExportFontId = ''
  private detailDeleteConfirm = false
  private detailMediaDeleteConfirm = false
  /** 自动开合边沿(旧 :open 绑定语义:仅边沿变化强制开/合,其余听用户)。 */
  private detailDownloadWasRunning = false
  private detailMediaWasRunning = false
  private detailHadExportJob = false
  private detailGeomData: DetailGeomData | null = null
  private detailHeadingNodes: { id: string; role: SemanticRole; name: string; rect: SemanticRect }[] = []
  /** #t207d 换源/模拟阅读弹窗:全视图驱动(无本地开合开关;关闭一律上抛
   *  close-switch/close-simulate,宿主回声 view.switch/simulate.open=false 才关)。
   *  布局/滚动/ops/字段 rect 与 files sheet 同构。 */
  private detailSwitchScroll = 0
  private detailSimulateScroll = 0
  private detailSwitchLayout: { panel: SemanticRect; maxScroll: number } | null = null
  private detailSimulateLayout: { panel: SemanticRect; maxScroll: number } | null = null
  private detailSwitchOps: SheetOp[] = []
  private detailSimulateOps: SheetOp[] = []
  private detailSimulateFieldRects: Record<string, SemanticRect> = {}
  /** 模拟阅读表单字段镜像(原生 DOM 显示值;开边沿从视图 draft 同步)。 */
  private detailSimulateMirror: Record<GpuDetailSimulateField, string> = {
    startDate: '',
    startChapter: '0',
    dailyChapters: '1',
  }
  /** 两弹窗开边沿检测(开边沿滚回顶)。 */
  private detailSwitchWasOpen = false
  private detailSimulateWasOpen = false
  /** #t208a 搜索:视图/滚动/几何/标题节点/输入镜像(宿主 view 为准,场景只持草稿)。
   *  采纳守卫:lastSearchKeyHost/lastSearchScopeHost 记录上次采纳的宿主值;
   *  宿主值未变时不覆盖本地镜像(防输入中被 stale view 冲掉,沿 t206b 模式)。 */
  private search: GpuSearchView | null
  private searchScroll = 0
  private searchGeomData: SearchGeomData | null = null
  private searchHeadingNodes: { id: string; role: SemanticRole; name: string; rect: SemanticRect }[] = []
  private searchKeyMirror = ''
  private searchScopeMirror = ''
  private lastSearchKeyHost: string | null = null
  private lastSearchScopeHost: string | null = null
  /** #t208b 发现:视图/滚动/几何/标题节点/输入镜像(宿主 view 为准;输入镜像
   *  守卫同搜索 lastSearchKeyHost 模式)。 */
  private explore: GpuExploreView | null
  private exploreScroll = 0
  private exploreGeomData: ExploreGeomData | null = null
  private exploreHeadingNodes: { id: string; role: SemanticRole; name: string; rect: SemanticRect }[] = []
  private exploreQueryMirror = ''
  private lastExploreQueryHost: string | null = null
  /** #t209a 书源列表:视图/滚动/几何/标题节点/输入镜像(宿主 view 为准,场景只持草稿)。
   *  采纳守卫:lastSourcesHost 记录上次采纳的宿主来源 JSON;宿主未变时不覆盖本地镜像
   *  (防输入中被 stale view 冲掉,沿 t208a setSearch 模式)。 */
  private sources: GpuSourcesView | null
  private sourcesScroll = 0
  private sourcesGeomData: SourcesGeomData | null = null
  private sourcesHeadingNodes: { id: string; role: SemanticRole; name: string; rect: SemanticRect }[] = []
  private sourcesFilterMirror = ''
  private sourcesGroupFilterMirror = ''
  private sourcesDomainFilterMirror = ''
  private sourcesSortMirror: GpuSourcesSort = 'name'
  private sourcesLoginMirror: GpuSourcesLogin = 'all'
  private sourcesNewGroupMirror = ''
  private sourcesGroupDrafts: Record<string, string> = {}
  private lastSourcesHost: string | null = null
  /** #t209b 导入弹层文本镜像(旧 importText/sourceJsText;宿主 view 为准,壳持草稿)。 */
  private sourcesImportTextMirror = ''
  private sourcesImportJsTextMirror = ''
  /** #t209b 编辑器字段镜像(旧 editing.*;宿主 view.editor 为准,壳持草稿)。 */
  private sourcesEditNameMirror = ''
  private sourcesEditUrlMirror = ''
  private sourcesEditGroupMirror = ''
  private sourcesEditTypeMirror = 0
  private sourcesEditEnabledMirror = true
  private sourcesEditExploreMirror = false
  private sourcesEditJsonMirror = ''
  /** #t209b 调试区镜像(旧 debugType/debugInput)。 */
  private sourcesDebugTypeMirror: NonNullable<GpuSourcesDebug['type']> = 'search'
  private sourcesDebugInputMirror = ''
  /** #t209b 调试报告折叠状态(壳本地;默认仅解析结果展开,对齐旧 details open)。 */
  private sourcesDebugFolds: SourcesDebugFolds = sourcesDebugFoldsDefault()
  /** #t209c 字典区镜像(宿主 view.dict 为准,壳持草稿;同 t209a/t209b 采纳守卫)。 */
  private dictQueryMirror = ''
  private dictImportTextMirror = ''
  private dictEditNameMirror = ''
  private dictEditGroupMirror = ''
  private dictEditUrlMirror = ''
  private dictEditRuleMirror = ''
  private dictEditHeaderMirror = ''
  /** #t210a RSS 订阅:视图/滚动/几何/标题节点/输入镜像(宿主 view 为准,场景只持草稿)。
   *  采纳守卫:lastRssHost 记录上次采纳的宿主来源 JSON;宿主未变时不覆盖本地镜像
   *  (防输入中被 stale view 冲掉,沿 t209a lastSourcesHost 模式)。 */
  private rss: NormalizedRssView | null
  private rssScroll = 0
  private rssGeomData: RssGeomData | null = null
  private rssHeadingNodes: { id: string; role: SemanticRole; name: string; rect: SemanticRect }[] = []
  private rssQueryMirror = ''
  private rssSourceSortMirror: RssSourceSort = 'updated'
  private rssFilterMirror: RssArticleFilter = 'all'
  private rssSortMirror: RssArticleSort = 'newest'
  private rssGroupDrafts: Record<string, string> = {}
  private rssImportTextMirror = ''
  private rssEditNameMirror = ''
  private rssEditGroupMirror = ''
  private rssEditUrlMirror = ''
  private rssEditEnabledMirror = true
  private lastRssHost: string | null = null
  /** #t211a 阅读足迹:视图/滚动/几何(宿主 view 为准;无输入镜像,统计区只读)。 */
  private profile: NormalizedProfileView | null
  private profileScroll = 0
  private profileGeomData: ProfileGeomData | null = null
  /** #t211e 存储页:视图/滚动/几何(宿主 view 为准;quota-input 镜像与 lastStorageHost 守卫)。 */
  private storage: GpuStorageView | null
  private storageScroll = 0
  private storageGeomData: StorageGeomData | null = null
  private quotaDraftMirror = ''
  private lastStorageHost: string | null = null
  /** #t211b 笔记编辑弹窗:被编辑笔记 id(关闭后焦点回对应触发钮);textarea 镜像;弹窗几何(视口坐标,drawNoteEditor 每帧算)。 */
  private profileEditorNoteId: string | null = null
  private noteEditTextMirror = ''
  private noteEditorGeom: { textarea: SemanticRect } | null = null
  // #t211c 备份密码镜像(值只存壳,不进语义 DOM;宿主回写 v.backup.password / v.backupImport.password)。
  private backupPasswordMirror = ''
  private backupImportPasswordMirror = ''
  // #t211d WebDAV 字段镜像(值只存壳;宿主回写 v.webdav.draft.* / downloadName / downloadPassword)。
  private webdavUrlMirror = ''
  private webdavUsernameMirror = ''
  private webdavPasswordMirror = ''
  private webdavDownloadNameMirror = ''
  private webdavDownloadPasswordMirror = ''
  // #t211c 备份导入预览弹窗几何(绘制期由 drawBackupImportPreview 回填;开/关随 backupImport.previewOpen)。
  private backupImportGeom: {
    mask: SemanticRect
    panel: SemanticRect
    scroll: { y: number; height: number; contentHeight: number }
  } | null = null
  // #t211c 备份导入预览弹窗内滚动(内容超高时;钳 [0,maxScroll])。
  private backupImportScroll = 0
  private backupImportMaxScroll = 0
  private brandTitle: string
  private shelfGeomData: ShelfGeomData | null = null
  private builtRoute: 'home' | 'shelf' | 'detail' | 'search' | 'explore' | 'sources' | 'rss' | 'profile' | 'storage' | null = null
  /** #t206b 工具菜单/工具折展开态镜像(焦点迁移用)+ 输入框本地镜像(原生输入用)。 */
  private prevShelfTools = { toolsOpen: false, toolboxOpen: false, rulesOpen: false, groupsOpen: false }
  private toolsInputs = { importUrl: '', remoteListUrl: '' }
  private lastToolUrls = { importUrl: '', remoteListUrl: '' }
  /**
   * #t206c 规则/分组子块的场景镜像(宿主 view 为准,场景只持输入草稿)。
   * 采纳守卫:lastRulesKey/lastGroupsKey 记录上次采纳的 view 内容 JSON;
   * view 内容未变时不覆盖本地镜像(防输入中被 stale view 冲掉,沿 t206b
   * lastToolUrls 模式)。折叠不清草稿(与旧 DOM 展开即 sync 重置不同,记 gap)。
   */
  private rulesMirror = {
    draft: [] as TxtTocRule[],
    sample: '',
    preview: null as TxtTocPreview | null,
    notice: '',
  }
  private groupMirror = {
    rows: [] as ShelfGroupRow[],
    drafts: {} as Record<string, string>,
  }
  private groupNewName = ''
  private lastRulesKey = ''
  private lastGroupsKey = ''
  /**
   * #t206d 批处理条 / 书籍信息弹窗镜像(宿主 view 为准,场景只持输入草稿)。
   * 采纳守卫:lastBatch / lastBookEdit 记录上次采纳的宿主值;宿主值未变时不覆盖本地
   * 镜像(防输入中被 stale view 冲掉,沿 t206b lastToolUrls / t206c lastRulesKey 模式)。
   * 弹窗开→关转换回收焦点到打开前焦点(bookEditPrevFocus);几何每帧重算存 bookEditGeom。
   */
  private batchGroupMirror = ''
  private lastBatchGroupHost = ''
  private batchResolved: ResolvedShelfBatch = resolveShelfBatch(null)
  private bookEditMirror = { bookId: '', name: '', author: '', intro: '', cover: '' }
  private lastBookEditHost: ShelfBatchFields = {}
  private bookEditOpenSeen = false
  private bookEditPrevFocus: string | null = null
  private bookEditGeom: BookEditGeom | null = null
  private coverPending = new Set<string>()
  private version: string
  private layout: GpuAppShellLayout | null = null
  /** 宽屏界面整体放大倍率(1=未放大);配合 draw 的缩放变换与输入/语义层坐标换算。 */
  private uiZoom = 1
  private geom: HomeGeom | null = null
  private topbarGeom: GpuTopbarLayout | null = null
  private geomDirty = true
  private env: SceneEnv | null = null
  private fonts: FontManager | null = null
  private text: UiTextRenderer | DomTextRenderer | null = null
  /** WebGL 字形图集文字(无上层叠层时的备用/弹层帧使用)。 */
  private webglText: UiTextRenderer | null = null
  /** DOM 文字层(试验:正常页面帧使用;弹层帧切回 WebGL 文字)。 */
  private domText: DomTextRenderer | null = null
  private controls: Control[] = []
  private focusId: string | null = null
  private pressedId: string | null = null
  private pressStart: { x: number; y: number } | null = null
  private pressLast: { x: number; y: number } | null = null
  private pressMoved = false
  private pressScrollable = false
  private shiftHeld = false
  private scrollOffset = 0
  private maxScroll = 0
  private status: { text: string; alert: boolean } = { text: '', alert: false }
  private toast: { text: string } | null = null
  private toastTimer: ReturnType<typeof setTimeout> | null = null
  private dialog: GpuAppDialog | null = null
  /** #t216b 对话框几何(drawDialog 写,buildDesiredNodes 读;弹窗未开 null)。 */
  private dialogPanelRect: SemanticRect | null = null
  private dialogBodyRect: SemanticRect | null = null
  private dialogErrorRect: SemanticRect | null = null
  private prevFocusId: string | null = null
  private destroyed = false
  private semanticSnapshot = new Map<string, DesiredNode>()

  constructor(options: GpuAppShellOptions) {
    this.options = options
    this.home = options.home
    // #t206a:initialRoute='shelf' 仅在传入 shelf 时生效,否则回落 'home'(旧行为)。
    // #t207a:'detail' 不依赖 shelf 数据(view 经 options.detail / updateDetail 传入)。
    this.route =
      options.initialRoute === 'detail'
        ? 'detail'
        : options.shelf && options.initialRoute === 'shelf'
          ? 'shelf'
          : options.search && options.initialRoute === 'search'
            ? 'search'
            : options.explore && options.initialRoute === 'explore'
              ? 'explore'
              : options.sources && options.initialRoute === 'sources'
                ? 'sources'
                : options.rss && options.initialRoute === 'rss'
                  ? 'rss'
                  : options.profile && options.initialRoute === 'profile'
                    ? 'profile'
                    : options.storage && options.initialRoute === 'storage'
                      ? 'storage'
                    : 'home'
    this.shelf = options.shelf ?? null
    this.detail = options.detail ? normalizeDetailView(options.detail) : null
    // #t208a:'search' 不依赖 shelf 数据(view 经 options.search / updateSearch 传入)。
    this.search = options.search ? normalizeSearchView(options.search) : null
    if (this.search) {
      this.searchKeyMirror = this.search.key ?? ''
      this.searchScopeMirror = this.search.scope ?? ''
      this.lastSearchKeyHost = this.search.key ?? ''
      this.lastSearchScopeHost = this.search.scope ?? ''
    }
    // #t208b:'explore' 不依赖 shelf 数据(view 经 options.explore / updateExplore 传入)。
    this.explore = options.explore ? normalizeExploreView(options.explore) : null
    if (this.explore) {
      this.exploreQueryMirror = this.explore.query ?? ''
      this.lastExploreQueryHost = this.explore.query ?? ''
    }
    // #t209a:'sources' 不依赖 shelf 数据(view 经 options.sources / updateSources 传入);
    // 输入镜像初值取宿主视图,守卫记录同源。
    this.sources = options.sources ? normalizeSourcesView(options.sources) : null
    if (this.sources) {
      this.sourcesFilterMirror = this.sources.filter ?? ''
      this.sourcesGroupFilterMirror = this.sources.groupFilter ?? ''
      this.sourcesDomainFilterMirror = this.sources.domainFilter ?? ''
      this.sourcesSortMirror = this.sources.sort ?? 'name'
      this.sourcesLoginMirror = this.sources.loginFilter ?? 'all'
      this.sourcesNewGroupMirror = this.sources.groupManager?.newName ?? ''
      this.sourcesGroupDrafts = {}
      for (const r of this.sources.groupManager?.rows ?? []) this.sourcesGroupDrafts[r.id] = r.draft ?? r.name ?? ''
      this.adoptSourcesSheetMirrors(this.sources)
      this.lastSourcesHost = this.sourcesHostKey(this.sources)
    }
    // #t210a:'rss' 不依赖 shelf 数据(view 经 options.rss / updateRss 传入);
    // 输入镜像初值取宿主视图,守卫记录同源。
    this.rss = options.rss ? normalizeRssView(options.rss) : null
    if (this.rss) {
      this.rssQueryMirror = this.rss.query
      this.rssSourceSortMirror = this.rss.sourceSort
      this.rssFilterMirror = this.rss.filter
      this.rssSortMirror = this.rss.sort
      this.rssGroupDrafts = { ...this.rss.groupDrafts }
      this.rssImportTextMirror = this.rss.importSheet.text
      this.adoptRssEditorMirrors(this.rss)
      this.lastRssHost = this.rssHostKey(this.rss)
    }
    // #t211a:'profile' 不依赖 shelf 数据(view 经 options.profile / updateProfile 传入)。
    this.profile = options.profile ? buildProfileView(options.profile) : null
    // #t211e:'storage' 不依赖 shelf 数据(view 经 options.storage / updateStorage 传入);
    // quota-input 镜像初值取宿主 draft,守卫记录同源(仿 sources/rss 镜像守卫)。
    this.storage = options.storage ? buildStorageView(options.storage) : null
    if (this.storage) {
      this.quotaDraftMirror = String(this.storage.quota.draft)
      this.lastStorageHost = this.storageHostKey(this.storage)
    }
    // #t206c 初始视图若带规则/分组字段,构造期即采纳(与 setShelf 同守卫)。
    if (this.shelf) this.adoptRulesGroups(this.shelf)
    this.brandTitle = this.route === 'detail' ? '详情' : this.route === 'shelf' ? '书库' : this.route === 'search' ? '搜索' : this.route === 'explore' ? '发现' : this.route === 'sources' ? '书源' : this.route === 'rss' ? '订阅' : this.route === 'profile' ? '我的' : this.route === 'storage' ? '存储' : '墨读 首页'
    this.version = options.version ?? ''
    this.scrollOffset = clamp(options.initialScrollOffset ?? 0, 0, Number.MAX_SAFE_INTEGER)
  }

  // -- 对外状态(句柄用) ------------------------------------------------------

  getHome(): GpuHomeView {
    return this.home
  }

  // -------------------------------------------------------------------------
  // #t206a 书库路由与数据
  // -------------------------------------------------------------------------

  getRoute(): 'home' | 'shelf' | 'detail' | 'search' | 'explore' | 'sources' | 'rss' | 'profile' | 'storage' {
    return this.route
  }

  getShelf(): GpuShelfView | null {
    return this.shelf
  }

  getShelfPhase(): GpuShelfPhase | null {
    return this.shelf?.phase ?? null
  }

  /** 视口坐标书库几何;仅 route==='shelf' 且已布局时非 null(scrollOffset 已减)。 */
  getShelfGeom(): GpuShelfGeomView | null {
    const data = this.shelfGeomData
    if (this.route !== 'shelf' || !data) return null
    const off = this.scrollOffset
    return {
      cards: data.cards.map((c) => ({
        id: c.id,
        rect: { ...c.rect, y: c.rect.y - off },
        cover: { ...c.cover, y: c.cover.y - off },
        coverPhase: this.coverPhaseOf(c.id, c.url),
      })),
      continueCover: data.bento?.continueCover
        ? { ...data.bento.continueCover, y: data.bento.continueCover.y - off }
        : null,
      minis: (data.bento?.minis ?? []).map((m) => ({ id: m.id, rect: { ...m.rect, y: m.rect.y - off } })),
      controls: data.geomControls.map((c) => ({ id: c.id, rect: { ...c.rect, y: c.rect.y - off } })),
    }
  }

  /** 更新书库视图(保留当前路由滚动;内容变短时由 rebuild 后 clamp)。 */
  setShelf(view: GpuShelfView): void {
    this.shelf = view
    // #t206b 宿主回传的 URL 字段变化时才重置本地输入镜像(防输入中被 stale view 覆盖)。
    const nextUrl = view.importUrl ?? ''
    const nextRemote = view.remoteListUrl ?? ''
    if (nextUrl !== this.lastToolUrls.importUrl || nextRemote !== this.lastToolUrls.remoteListUrl) {
      this.toolsInputs = { importUrl: nextUrl, remoteListUrl: nextRemote }
      this.lastToolUrls = { importUrl: nextUrl, remoteListUrl: nextRemote }
    }
    // #t206c 规则/分组子块:宿主回传内容变化时才采纳进镜像(同 URL 字段的守卫模式)。
    this.adoptRulesGroups(view)
    // #t206d 批处理条 / 书籍信息弹窗:宿主回传字段变化时才采纳(同守卫模式)。
    this.adoptBatchFields(view)
    this.geomDirty = true
    this.requestFrame()
  }

  /**
   * #t206c 采纳宿主 view 的规则/分组内容进场景镜像。守卫:内容与上次采纳
   * 相同(JSON 键)则不动镜像——原生输入先落镜像,宿主未回传新内容时不冲掉。
   */
  private adoptRulesGroups(view: GpuShelfView): void {
    const rulesView = resolveShelfRules(view)
    const rulesKey = JSON.stringify([
      rulesView.txtRuleDraft,
      rulesView.txtRuleSample,
      rulesView.txtRulePreview,
      rulesView.txtRuleNotice,
    ])
    if (rulesKey !== this.lastRulesKey) {
      this.rulesMirror = {
        draft: [...rulesView.txtRuleDraft],
        sample: rulesView.txtRuleSample,
        preview: rulesView.txtRulePreview,
        notice: rulesView.txtRuleNotice,
      }
      this.lastRulesKey = rulesKey
    }
    const groupsView = resolveShelfGroups(view)
    const groupsKey = JSON.stringify([groupsView.groupRows, groupsView.groupDrafts, groupsView.groupNotice])
    if (groupsKey !== this.lastGroupsKey) {
      this.groupMirror = { rows: [...groupsView.groupRows], drafts: groupsView.groupDrafts }
      this.lastGroupsKey = groupsKey
    }
  }

  /**
   * #t206d 采纳宿主 view 的批处理/弹窗字段进场景镜像。守卫:宿主字段与上次采纳
   * 相同则不动镜像——原生输入先落镜像,宿主未回传新值时不冲掉(沿 t206b/c 模式)。
   * 弹窗开→关转换:回收焦点到打开前焦点(bookEditPrevFocus),清几何;
   * 关→开转换:记当前焦点为打开前焦点。
   */
  private adoptBatchFields(view: GpuShelfView): void {
    const b = resolveShelfBatch(view)
    this.batchResolved = b
    // 设分组输入框:宿主值变化才采纳。
    if (b.batchGroupInput !== this.lastBatchGroupHost) {
      this.batchGroupMirror = b.batchGroupInput
      this.lastBatchGroupHost = b.batchGroupInput
    }
    // 书籍信息弹窗:宿主字段变化才采纳草稿/通知。
    const prev = this.lastBookEditHost
    const changed =
      b.bookEditOpen !== (prev.bookEditOpen ?? false) ||
      b.bookEditBookId !== (prev.bookEditBookId ?? '') ||
      b.bookEditName !== (prev.bookEditName ?? '') ||
      b.bookEditAuthor !== (prev.bookEditAuthor ?? '') ||
      b.bookEditIntro !== (prev.bookEditIntro ?? '') ||
      b.bookEditCover !== (prev.bookEditCover ?? '') ||
      b.bookEditNotice !== (prev.bookEditNotice ?? '')
    if (changed) {
      // 开/关或换书:整份草稿采纳(宿主草稿覆盖镜像)。同书弹窗内宿主字段
      // 变化(如选封面只回 cover/notice):逐字段只采纳变化字段——镜像里的
      // 用户输入(原生 input 事件落镜像,宿主不回传)不得被整份冲掉。
      const prevHost = this.lastBookEditHost
      const full =
        b.bookEditOpen !== (prevHost.bookEditOpen ?? false) ||
        b.bookEditBookId !== (prevHost.bookEditBookId ?? '')
      const m = this.bookEditMirror
      if (full) {
        m.bookId = b.bookEditBookId
        m.name = b.bookEditName
        m.author = b.bookEditAuthor
        m.intro = b.bookEditIntro
        m.cover = b.bookEditCover
      } else {
        if (b.bookEditName !== (prevHost.bookEditName ?? '')) m.name = b.bookEditName
        if (b.bookEditAuthor !== (prevHost.bookEditAuthor ?? '')) m.author = b.bookEditAuthor
        if (b.bookEditIntro !== (prevHost.bookEditIntro ?? '')) m.intro = b.bookEditIntro
        if (b.bookEditCover !== (prevHost.bookEditCover ?? '')) m.cover = b.bookEditCover
      }
      this.lastBookEditHost = {
        bookEditOpen: b.bookEditOpen,
        bookEditBookId: b.bookEditBookId,
        bookEditName: b.bookEditName,
        bookEditAuthor: b.bookEditAuthor,
        bookEditIntro: b.bookEditIntro,
        bookEditCover: b.bookEditCover,
        bookEditNotice: b.bookEditNotice,
      }
    }
    // 开→关转换:回收焦点 + 清几何。关→开转换:记打开前焦点。
    if (b.bookEditOpen && !this.bookEditOpenSeen) {
      this.bookEditPrevFocus = this.focusId
      this.bookEditOpenSeen = true
    } else if (!b.bookEditOpen && this.bookEditOpenSeen) {
      this.bookEditOpenSeen = false
      this.bookEditGeom = null
      const back = this.bookEditPrevFocus
      this.bookEditPrevFocus = null
      if (back) this.setFocus(back)
    }
  }

  /** 宿主直接切换路由(不回调 onNavigate);保留各路由滚动偏移。 */
  setRoute(route: 'home' | 'shelf' | 'detail' | 'search' | 'explore' | 'sources' | 'rss' | 'profile' | 'storage'): void {
    if (route === this.route) return
    if (this.route === 'home') this.homeScroll = this.scrollOffset
    else if (this.route === 'shelf') this.shelfScroll = this.scrollOffset
    else if (this.route === 'search') this.searchScroll = this.scrollOffset
    else if (this.route === 'explore') this.exploreScroll = this.scrollOffset
    else if (this.route === 'sources') this.sourcesScroll = this.scrollOffset
    else if (this.route === 'rss') this.rssScroll = this.scrollOffset
    else if (this.route === 'profile') this.profileScroll = this.scrollOffset
    else if (this.route === 'storage') this.storageScroll = this.scrollOffset
    else this.detailScroll = this.scrollOffset
    this.route = route
    this.brandTitle = route === 'detail' ? '详情' : route === 'shelf' ? '书库' : route === 'search' ? '搜索' : route === 'explore' ? '发现' : route === 'sources' ? '书源' : route === 'rss' ? '订阅' : route === 'profile' ? '我的' : route === 'storage' ? '存储' : '墨读 首页'
    this.scrollOffset =
      route === 'home'
        ? this.homeScroll
        : route === 'shelf'
          ? this.shelfScroll
          : route === 'search'
            ? this.searchScroll
            : route === 'explore'
              ? this.exploreScroll
              : route === 'sources'
                ? this.sourcesScroll
                : route === 'rss'
                  ? this.rssScroll
                  : route === 'profile'
                    ? this.profileScroll
                    : route === 'storage'
                      ? this.storageScroll
                    : this.detailScroll
    if (route !== 'detail') this.detailMoreOpen = false
    this.geomDirty = true
    this.requestFrame()
  }

  /**
   * #t206b 原生输入事件回调(NativeInputLayer.onEvent):把输入框当前值写回本地镜像,
   * 触发重绘与语义同步。值由 mount 层的 onEvent 转发。
   * #t206c 增:规则示例 textarea、规则行 name/pattern/flags、分组行名、新建分组名。
   */
  onNativeFieldEvent(rec: NativeFieldEventRecord): void {
    const v = rec.value ?? ''
    if (rec.fieldId === SHELF_TOOL_URL_FIELD) this.toolsInputs.importUrl = v
    else if (rec.fieldId === SHELF_TOOL_REMOTE_URL_FIELD) this.toolsInputs.remoteListUrl = v
    else if (rec.fieldId === SHELF_TXT_RULE_SAMPLE_FIELD) this.rulesMirror.sample = v
    else if (rec.fieldId === SHELF_GROUP_NEW_NAME_FIELD) this.groupNewName = v
    else if (rec.fieldId.startsWith('shelf-txt-rule-')) {
      // shelf-txt-rule-<ruleId>-name|pattern|flags(ruleId 可含 '-',贪婪匹配到最后一个 -)
      const m = /^shelf-txt-rule-(.+)-(name|pattern|flags)$/.exec(rec.fieldId)
      const rule = m ? this.rulesMirror.draft.find((r) => r.id === m[1]) : undefined
      if (!rule || !m) return
      if (m[2] === 'flags') rule.flags = v.slice(0, 4) // 旧 DOM maxlength=4;NativeFieldSpec 无 maxlength,场景内钳制
      else if (m[2] === 'name') rule.name = v
      else rule.pattern = v
    } else if (rec.fieldId.startsWith('shelf-group-name-')) {
      this.groupMirror.drafts[rec.fieldId.slice('shelf-group-name-'.length)] = v
    } else if (rec.fieldId === SHELF_BATCH_GROUP_FIELD) {
      // #t206d 设分组输入框:只落镜像(字段 rect 静态,值由原生 DOM 显示,不触发重建)。
      this.batchGroupMirror = v
      return
    } else if (
      rec.fieldId === BOOK_EDIT_NAME_FIELD ||
      rec.fieldId === BOOK_EDIT_AUTHOR_FIELD ||
      rec.fieldId === BOOK_EDIT_INTRO_FIELD ||
      rec.fieldId === BOOK_EDIT_COVER_FIELD
    ) {
      // #t206d 书籍信息弹窗四字段:只落镜像(同上,不触发重建)。
      if (rec.fieldId === BOOK_EDIT_NAME_FIELD) this.bookEditMirror.name = v
      else if (rec.fieldId === BOOK_EDIT_AUTHOR_FIELD) this.bookEditMirror.author = v
      else if (rec.fieldId === BOOK_EDIT_INTRO_FIELD) this.bookEditMirror.intro = v
      else this.bookEditMirror.cover = v
      return
    } else if (rec.fieldId === DETAIL_TOC_SMART_FIELD) {
      // #t207a 目录搜索输入:只落镜像,触发重建(过滤结果变化)。
      this.tocQueryMirror = v
    } else if (
      rec.fieldId === DETAIL_DOWNLOAD_FROM_FIELD ||
      rec.fieldId === DETAIL_DOWNLOAD_TO_FIELD ||
      rec.fieldId === DETAIL_MEDIA_FROM_FIELD ||
      rec.fieldId === DETAIL_MEDIA_TO_FIELD ||
      rec.fieldId === DETAIL_EXPORT_FONT_FIELD
    ) {
      // #t207b 文件 sheet 字段:起止章 number(input)→钳制镜像 + 上抛范围变更;
      // 导出字体 select→镜像 + 上抛字体变更(旧 v-model.number + @change 语义)。
      if (rec.fieldId === DETAIL_EXPORT_FONT_FIELD) {
        this.detailExportFontId = v
        this.detailAction('export-font-change', v)
      } else {
        const isMedia = rec.fieldId.startsWith('detail-media-')
        const which = rec.fieldId.endsWith('-to') ? 'to' : 'from'
        const chapters = this.detailChapterTotal || 1
        const parsed = Number.parseInt(v, 10)
        const next = clampDetailRangeValue(Number.isFinite(parsed) ? parsed : 1, chapters)
        if (isMedia) {
          if (which === 'from') this.detailMediaFrom = next
          else this.detailMediaTo = next
          this.detailAction('media-range-change', JSON.stringify({ which, value: next }))
        } else {
          if (which === 'from') this.detailDownloadFrom = next
          else this.detailDownloadTo = next
          this.detailAction('download-range-change', JSON.stringify({ which, value: next }))
        }
      }
    } else if (DETAIL_SIMULATE_FIELD_MAP[rec.fieldId]) {
      // #t207d 模拟阅读字段(起始日期/起始章节/每日章节数):落镜像 + 上抛
      // simulate-field(值钳制在宿主;场景只镜像视图回声)。
      const field = DETAIL_SIMULATE_FIELD_MAP[rec.fieldId]
      this.detailSimulateMirror[field] = v
      this.detailAction('simulate-field', detailSimulateFieldPayload(field, v))
    } else if (rec.fieldId === SEARCH_KEY_FIELD) {
      // #t208a 搜索词输入:落镜像 + 上抛(旧 v-model searchKey);重建几何
      // (清空钮显隐/提交禁用随词变)。
      this.searchKeyMirror = v
      this.searchAction('search-field', JSON.stringify({ key: v }))
    } else if (rec.fieldId === SEARCH_SCOPE_FIELD) {
      // #t208a 范围选择:落镜像 + 上抛(旧 v-model searchScope);重建几何(副标题随范围变)。
      this.searchScopeMirror = v
      this.searchAction('search-scope-change', JSON.stringify({ scope: v }))
    } else if (rec.fieldId === EXPLORE_QUERY_FIELD) {
      // #t208b 发现搜索框:落镜像 + 上抛(旧 v-model keyword);宿主防抖后回传
      // explore.view(结果分支);重建几何(结果分支行数随词变)。
      this.exploreQueryMirror = v
      this.exploreAction('explore-query', JSON.stringify({ query: v }))
    } else if (rec.fieldId === SOURCE_FILTER_FIELD) {
      // #t209a 书源筛选输入:落镜像 + 上抛(旧 v-model sourceFilter);重建几何。
      this.sourcesFilterMirror = v
      if (sourcesFieldEmitsValue(rec.fieldId, rec.type)) this.sourcesAction('sources-filter', sourcesFilterPayload(v))
    } else if (rec.fieldId === SOURCE_GROUP_FILTER_FIELD) {
      // #t209a 分组筛选 select:落镜像 + 上抛(旧 v-model sourceGroupFilter)。
      this.sourcesGroupFilterMirror = v
      if (sourcesFieldEmitsValue(rec.fieldId, rec.type)) this.sourcesAction('sources-group-filter', sourcesFilterPayload(v))
    } else if (rec.fieldId === SOURCE_DOMAIN_FILTER_FIELD) {
      // #t209a 域名筛选 select:落镜像 + 上抛(旧 v-model sourceDomainFilter)。
      this.sourcesDomainFilterMirror = v
      if (sourcesFieldEmitsValue(rec.fieldId, rec.type)) this.sourcesAction('sources-domain-filter', sourcesFilterPayload(v))
    } else if (rec.fieldId === SOURCE_SORT_FIELD) {
      // #t209a 排序 select:落镜像 + 上抛(旧 v-model sourceSort)。
      this.sourcesSortMirror = normalizeSourcesSortValue(v)
      if (sourcesFieldEmitsValue(rec.fieldId, rec.type)) this.sourcesAction('sources-sort', sourcesFilterPayload(v))
    } else if (rec.fieldId === SOURCE_LOGIN_FILTER_FIELD) {
      // #t209a 登录筛选 select:落镜像 + 上抛(旧登录 select)。
      this.sourcesLoginMirror = normalizeSourcesLoginValue(v)
      if (sourcesFieldEmitsValue(rec.fieldId, rec.type)) this.sourcesAction('sources-login-filter', sourcesFilterPayload(v))
    } else if (rec.fieldId === SOURCE_GROUP_NEW_FIELD) {
      // #t209a 新建分组名(分组管理弹层):落镜像 + 上抛(旧 v-model newGroupName)。
      this.sourcesNewGroupMirror = v
      if (sourcesFieldEmitsValue(rec.fieldId, rec.type)) this.sourcesAction('sources-group-new', sourcesGroupNewPayload(v))
    } else if (rec.fieldId.startsWith(SOURCE_GROUP_DRAFT_PREFIX)) {
      // #t209a 分组行草稿输入(完整 id=前缀+分组 id):落草稿镜像 + 上抛(旧 groupDrafts)。
      const gid = rec.fieldId.slice(SOURCE_GROUP_DRAFT_PREFIX.length)
      if (gid) {
        this.sourcesGroupDrafts[gid] = v
        if (sourcesFieldEmitsValue(rec.fieldId, rec.type)) this.sourcesAction('sources-group-draft', sourcesGroupDraftPayload(gid, v))
      }
    } else if (rec.fieldId === SOURCE_IMPORT_TEXT_FIELD) {
      // #t209b 导入弹层 JSON/地址 textarea:落镜像 + 上抛(旧 v-model importText)。
      this.sourcesImportTextMirror = v
      if (sourcesFieldEmitsValue(rec.fieldId, rec.type)) this.sourcesAction('sources-import-text', JSON.stringify({ value: v }))
    } else if (rec.fieldId === SOURCE_IMPORT_JS_TEXT_FIELD) {
      // #t209b JS 导入 textarea:落镜像 + 上抛(旧 v-model sourceJsText)。
      this.sourcesImportJsTextMirror = v
      if (sourcesFieldEmitsValue(rec.fieldId, rec.type)) this.sourcesAction('sources-import-js-text', JSON.stringify({ value: v }))
    } else if (rec.fieldId === SOURCE_EDIT_NAME_FIELD) {
      // #t209b 编辑器名称 input:落镜像 + 上抛(旧 v-model editing.bookSourceName)。
      this.sourcesEditNameMirror = v
      if (sourcesFieldEmitsValue(rec.fieldId, rec.type)) this.sourcesAction('sources-edit-name', JSON.stringify({ value: v }))
    } else if (rec.fieldId === SOURCE_EDIT_URL_FIELD) {
      // #t209b 编辑器地址 input:落镜像 + 上抛(旧 v-model editing.bookSourceUrl)。
      this.sourcesEditUrlMirror = v
      if (sourcesFieldEmitsValue(rec.fieldId, rec.type)) this.sourcesAction('sources-edit-url', JSON.stringify({ value: v }))
    } else if (rec.fieldId === SOURCE_EDIT_GROUP_FIELD) {
      // #t209b 编辑器分组 input:落镜像 + 上抛(旧 v-model editing.group)。
      this.sourcesEditGroupMirror = v
      if (sourcesFieldEmitsValue(rec.fieldId, rec.type)) this.sourcesAction('sources-edit-group', JSON.stringify({ value: v }))
    } else if (rec.fieldId === SOURCE_EDIT_TYPE_FIELD) {
      // #t209b 编辑器类型 select(0-4):落镜像 + 上抛(旧 v-model.number bookSourceType)。
      const n = Number.parseInt(v, 10)
      this.sourcesEditTypeMirror = Number.isFinite(n) ? n : 0
      if (sourcesFieldEmitsValue(rec.fieldId, rec.type)) this.sourcesAction('sources-edit-type', JSON.stringify({ value: this.sourcesEditTypeMirror }))
    } else if (rec.fieldId === SOURCE_EDIT_JSON_FIELD) {
      // #t209b 编辑器 JSON textarea:落镜像 + 上抛(旧 v-model editingJson)。
      this.sourcesEditJsonMirror = v
      if (sourcesFieldEmitsValue(rec.fieldId, rec.type)) this.sourcesAction('sources-edit-json', JSON.stringify({ value: v }))
    } else if (rec.fieldId === SOURCE_DEBUG_TYPE_FIELD) {
      // #t209b 调试类型 select:落镜像 + 上抛(旧 v-model debugType);非法值归 search。
      const dbgType = SOURCES_DEBUG_TYPE_OPTIONS.find((o) => o.value === v)?.value ?? 'search'
      this.sourcesDebugTypeMirror = dbgType
      if (sourcesFieldEmitsValue(rec.fieldId, rec.type)) this.sourcesAction('sources-debug-type', JSON.stringify({ value: dbgType }))
    } else if (rec.fieldId === SOURCE_DEBUG_INPUT_FIELD) {
      // #t209b 调试输入 input:落镜像 + 上抛(旧 v-model debugInput)。
      this.sourcesDebugInputMirror = v
      if (sourcesFieldEmitsValue(rec.fieldId, rec.type)) this.sourcesAction('sources-debug-input', JSON.stringify({ value: v }))
    } else if (rec.fieldId === DICT_QUERY_FIELD) {
      // #t209c 试查词 input:落镜像 + 上抛(旧 v-model dictQuery);Enter 另走 submitDictQuery。
      this.dictQueryMirror = v
      if (sourcesFieldEmitsValue(rec.fieldId, rec.type)) this.sourcesAction('dict-query', JSON.stringify({ value: v }))
    } else if (rec.fieldId === DICT_IMPORT_TEXT_FIELD) {
      // #t209c 导入 textarea:落镜像 + 上抛(旧 v-model dictImportText)。
      this.dictImportTextMirror = v
      if (sourcesFieldEmitsValue(rec.fieldId, rec.type)) this.sourcesAction('dict-import-text', JSON.stringify({ value: v }))
    } else if (rec.fieldId === DICT_EDIT_NAME_FIELD) {
      // #t209c 编辑器名称 input:落镜像 + 上抛(旧 v-model dictEditing.name)。
      this.dictEditNameMirror = v
      if (sourcesFieldEmitsValue(rec.fieldId, rec.type)) this.sourcesAction('dict-edit-name', JSON.stringify({ value: v }))
    } else if (rec.fieldId === DICT_EDIT_GROUP_FIELD) {
      // #t209c 编辑器分组 input:落镜像 + 上抛(旧 v-model dictEditing.group)。
      this.dictEditGroupMirror = v
      if (sourcesFieldEmitsValue(rec.fieldId, rec.type)) this.sourcesAction('dict-edit-group', JSON.stringify({ value: v }))
    } else if (rec.fieldId === DICT_EDIT_URL_FIELD) {
      // #t209c 编辑器地址 input:落镜像 + 上抛(旧 v-model dictEditing.url)。
      this.dictEditUrlMirror = v
      if (sourcesFieldEmitsValue(rec.fieldId, rec.type)) this.sourcesAction('dict-edit-url', JSON.stringify({ value: v }))
    } else if (rec.fieldId === DICT_EDIT_RULE_FIELD) {
      // #t209c 编辑器规则 input:落镜像 + 上抛(旧 v-model dictEditing.rule)。
      this.dictEditRuleMirror = v
      if (sourcesFieldEmitsValue(rec.fieldId, rec.type)) this.sourcesAction('dict-edit-rule', JSON.stringify({ value: v }))
    } else if (rec.fieldId === DICT_EDIT_HEADER_FIELD) {
      // #t209c 编辑器请求头 input:落镜像 + 上抛(旧 v-model dictEditing.header)。
      this.dictEditHeaderMirror = v
      if (sourcesFieldEmitsValue(rec.fieldId, rec.type)) this.sourcesAction('dict-edit-header', JSON.stringify({ value: v }))
    } else if (rec.fieldId === RSS_SEARCH_FIELD) {
      // #t210a RSS 搜索框:落镜像 + 上抛(旧 v-model rssQuery);重建几何。
      this.rssQueryMirror = v
      if (rssFieldEmitsValue(rec.fieldId, rec.type)) this.rssAction('rss-search', rssValuePayload(v))
    } else if (rec.fieldId === RSS_SOURCE_SORT_FIELD) {
      // #t210a 订阅源排序 select:落镜像 + 上抛(旧 v-model rssSourceSort;change only)。
      this.rssSourceSortMirror = normalizeRssSourceSort(v)
      if (rssFieldEmitsValue(rec.fieldId, rec.type)) this.rssAction('rss-source-sort', rssValuePayload(v))
    } else if (rec.fieldId === RSS_FILTER_FIELD) {
      // #t210a 文章筛选 select:落镜像 + 上抛(旧 v-model rssFilter;change only)。
      this.rssFilterMirror = normalizeRssFilter(v)
      if (rssFieldEmitsValue(rec.fieldId, rec.type)) this.rssAction('rss-filter', rssValuePayload(v))
    } else if (rec.fieldId === RSS_SORT_FIELD) {
      // #t210a 文章排序 select:落镜像 + 上抛(旧 v-model rssSort;change only)。
      this.rssSortMirror = normalizeRssSort(v)
      if (rssFieldEmitsValue(rec.fieldId, rec.type)) this.rssAction('rss-sort', rssValuePayload(v))
    } else if (rec.fieldId.startsWith(RSS_GROUP_DRAFT_PREFIX)) {
      // #t210a 分组草稿 input(全 id=前缀+组名):落镜像 + 上抛(旧 rssGroupDraft)。
      const group = rec.fieldId.slice(RSS_GROUP_DRAFT_PREFIX.length)
      if (group) {
        this.rssGroupDrafts[group] = v
        if (rssFieldEmitsValue(rec.fieldId, rec.type)) this.rssAction('rss-group-draft', rssGroupDraftPayload(group, v))
      }
    } else if (rec.fieldId === RSS_IMPORT_TEXT_FIELD) {
      // #t210a 导入弹层 textarea:落镜像 + 上抛(旧 v-model rssImportText)。
      this.rssImportTextMirror = v
      if (rssFieldEmitsValue(rec.fieldId, rec.type)) this.rssAction('rss-import-text', rssValuePayload(v))
    } else if (rec.fieldId === RSS_EDIT_NAME_FIELD) {
      // #t210a 编辑弹层名称 input:落镜像 + 上抛(旧 v-model rssEdit.sourceName)。
      this.rssEditNameMirror = v
      if (rssFieldEmitsValue(rec.fieldId, rec.type)) this.rssAction('rss-edit-name', rssValuePayload(v))
    } else if (rec.fieldId === RSS_EDIT_GROUP_FIELD) {
      // #t210a 编辑弹层分组 input:落镜像 + 上抛(旧 v-model rssEdit.sourceGroup)。
      this.rssEditGroupMirror = v
      if (rssFieldEmitsValue(rec.fieldId, rec.type)) this.rssAction('rss-edit-group', rssValuePayload(v))
    } else if (rec.fieldId === RSS_EDIT_URL_FIELD) {
      // #t210a 编辑弹层订阅地址 input:落镜像 + 上抛(旧 v-model rssEdit.sourceUrl)。
      this.rssEditUrlMirror = v
      if (rssFieldEmitsValue(rec.fieldId, rec.type)) this.rssAction('rss-edit-url', rssValuePayload(v))
    } else if (rec.fieldId === PROFILE_NODE.noteEditText) {
      // #t211b 笔记编辑 textarea:落镜像 + 上抛(旧 v-model noteEditText;只认 input,
      // 失焦派生 blur/change 不上抛,防幽灵动作)。
      this.noteEditTextMirror = v
      if (profileFieldEmitsValue(rec.fieldId, rec.type)) this.profileAction('note-edit-text', JSON.stringify({ value: v }))
    } else if (rec.fieldId === PROFILE_NODE.autoTaskInterval || rec.fieldId === PROFILE_NODE.autoTaskTarget) {
      // #t211b 自动任务 select:只认 change 上抛(值由宿主持有;旧 v-model / v-model.number)。
      if (profileFieldEmitsValue(rec.fieldId, rec.type)) {
        if (rec.fieldId === PROFILE_NODE.autoTaskInterval) {
          const n = Number.parseInt(v, 10)
          this.profileAction('auto-task-interval', JSON.stringify({ value: Number.isFinite(n) ? n : v }))
        } else {
          this.profileAction('auto-task-target', JSON.stringify({ value: v }))
        }
      }
    } else if (rec.fieldId === PROFILE_NODE.backupPassword || rec.fieldId === PROFILE_NODE.backupImportPassword) {
      // #t211c 备份密码 input:落镜像 + 上抛(旧 v-model backupPassword/backupImportPassword;
      // 只认 input,失焦派生 blur/change 不上抛,防幽灵动作)。
      if (rec.fieldId === PROFILE_NODE.backupPassword) this.backupPasswordMirror = v
      else this.backupImportPasswordMirror = v
      if (profileFieldEmitsValue(rec.fieldId, rec.type)) {
        const act = rec.fieldId === PROFILE_NODE.backupPassword ? 'backup-password' : 'backup-import-password'
        this.profileAction(act, JSON.stringify({ value: v }))
      }
    } else if (rec.fieldId === PROFILE_NODE.webdavUrl || rec.fieldId === PROFILE_NODE.webdavUsername
      || rec.fieldId === PROFILE_NODE.webdavPassword || rec.fieldId === PROFILE_NODE.webdavDownloadName
      || rec.fieldId === PROFILE_NODE.webdavDownloadPassword) {
      // #t211d WebDAV input 字段(地址/账号/密码/远端文件名/加密密码;旧 v-model
      // webdavDraft.*/webdavDownloadName/webdavImportPassword):落镜像 + 上抛
      // {value};只认 input,失焦派生 blur/change 不上抛,防幽灵动作。
      if (rec.fieldId === PROFILE_NODE.webdavUrl) this.webdavUrlMirror = v
      else if (rec.fieldId === PROFILE_NODE.webdavUsername) this.webdavUsernameMirror = v
      else if (rec.fieldId === PROFILE_NODE.webdavPassword) this.webdavPasswordMirror = v
      else if (rec.fieldId === PROFILE_NODE.webdavDownloadName) this.webdavDownloadNameMirror = v
      else this.webdavDownloadPasswordMirror = v
      if (profileFieldEmitsValue(rec.fieldId, rec.type)) {
        const act = rec.fieldId === PROFILE_NODE.webdavUrl ? 'webdav-url'
          : rec.fieldId === PROFILE_NODE.webdavUsername ? 'webdav-username'
            : rec.fieldId === PROFILE_NODE.webdavPassword ? 'webdav-password'
              : rec.fieldId === PROFILE_NODE.webdavDownloadName ? 'webdav-download-name'
                : 'webdav-download-password'
        this.profileAction(act, JSON.stringify({ value: v }))
      }
    } else if (rec.fieldId === STORAGE_NODE.quotaInput) {
      // #t211e 媒体配额输入:只落镜像(旧 v-model.number;保存钮点击才上抛
      // quota-save,输入本身不上抛,卡 §4)。
      this.quotaDraftMirror = v
    } else return
    this.geomDirty = true
    this.requestFrame()
  }

  /** #t206b 读某个工具输入框当前值(Enter 提交用;mount 层 keydown 转发)。 */
  getToolFieldValue(fieldId: string): string {
    if (fieldId === SHELF_TOOL_URL_FIELD) return this.toolsInputs.importUrl
    if (fieldId === SHELF_TOOL_REMOTE_URL_FIELD) return this.toolsInputs.remoteListUrl
    if (fieldId === SHELF_GROUP_NEW_NAME_FIELD) return this.groupNewName
    if (fieldId === SEARCH_KEY_FIELD) return this.searchKeyMirror
    if (fieldId === SEARCH_SCOPE_FIELD) return this.searchScopeMirror
    if (fieldId === EXPLORE_QUERY_FIELD) return this.exploreQueryMirror
    // #t209a 书源列表字段。
    if (fieldId === SOURCE_FILTER_FIELD) return this.sourcesFilterMirror
    if (fieldId === SOURCE_GROUP_FILTER_FIELD) return this.sourcesGroupFilterMirror
    if (fieldId === SOURCE_DOMAIN_FILTER_FIELD) return this.sourcesDomainFilterMirror
    if (fieldId === SOURCE_SORT_FIELD) return this.sourcesSortMirror
    if (fieldId === SOURCE_LOGIN_FILTER_FIELD) return this.sourcesLoginMirror
    if (fieldId === SOURCE_GROUP_NEW_FIELD) return this.sourcesNewGroupMirror
    if (fieldId.startsWith(SOURCE_GROUP_DRAFT_PREFIX)) return this.sourcesGroupDrafts[fieldId.slice(SOURCE_GROUP_DRAFT_PREFIX.length)] ?? ''
    // #t209b 导入弹层/编辑器/调试字段。
    if (fieldId === SOURCE_IMPORT_TEXT_FIELD) return this.sourcesImportTextMirror
    if (fieldId === SOURCE_IMPORT_JS_TEXT_FIELD) return this.sourcesImportJsTextMirror
    if (fieldId === SOURCE_EDIT_NAME_FIELD) return this.sourcesEditNameMirror
    if (fieldId === SOURCE_EDIT_URL_FIELD) return this.sourcesEditUrlMirror
    if (fieldId === SOURCE_EDIT_GROUP_FIELD) return this.sourcesEditGroupMirror
    if (fieldId === SOURCE_EDIT_TYPE_FIELD) return String(this.sourcesEditTypeMirror)
    if (fieldId === SOURCE_EDIT_JSON_FIELD) return this.sourcesEditJsonMirror
    if (fieldId === SOURCE_DEBUG_TYPE_FIELD) return this.sourcesDebugTypeMirror
    if (fieldId === SOURCE_DEBUG_INPUT_FIELD) return this.sourcesDebugInputMirror
    // #t209c 字典区字段。
    if (fieldId === DICT_QUERY_FIELD) return this.dictQueryMirror
    if (fieldId === DICT_IMPORT_TEXT_FIELD) return this.dictImportTextMirror
    if (fieldId === DICT_EDIT_NAME_FIELD) return this.dictEditNameMirror
    if (fieldId === DICT_EDIT_GROUP_FIELD) return this.dictEditGroupMirror
    if (fieldId === DICT_EDIT_URL_FIELD) return this.dictEditUrlMirror
    if (fieldId === DICT_EDIT_RULE_FIELD) return this.dictEditRuleMirror
    if (fieldId === DICT_EDIT_HEADER_FIELD) return this.dictEditHeaderMirror
    // #t210a RSS 订阅字段。
    if (fieldId === RSS_SEARCH_FIELD) return this.rssQueryMirror
    if (fieldId === RSS_SOURCE_SORT_FIELD) return this.rssSourceSortMirror
    if (fieldId === RSS_FILTER_FIELD) return this.rssFilterMirror
    if (fieldId === RSS_SORT_FIELD) return this.rssSortMirror
    if (fieldId.startsWith(RSS_GROUP_DRAFT_PREFIX)) return this.rssGroupDrafts[fieldId.slice(RSS_GROUP_DRAFT_PREFIX.length)] ?? ''
    if (fieldId === RSS_IMPORT_TEXT_FIELD) return this.rssImportTextMirror
    if (fieldId === RSS_EDIT_NAME_FIELD) return this.rssEditNameMirror
    if (fieldId === RSS_EDIT_GROUP_FIELD) return this.rssEditGroupMirror
    if (fieldId === RSS_EDIT_URL_FIELD) return this.rssEditUrlMirror
    // #t211b 笔记编辑弹窗 textarea(Enter 不提交,仅镜像读取用)。
    if (fieldId === PROFILE_NODE.noteEditText) return this.noteEditTextMirror
    // #t211c 备份密码字段(镜像读取)。
    if (fieldId === PROFILE_NODE.backupPassword) return this.backupPasswordMirror
    if (fieldId === PROFILE_NODE.backupImportPassword) return this.backupImportPasswordMirror
    // #t211d WebDAV 字段(镜像读取)。
    if (fieldId === PROFILE_NODE.webdavUrl) return this.webdavUrlMirror
    if (fieldId === PROFILE_NODE.webdavUsername) return this.webdavUsernameMirror
    if (fieldId === PROFILE_NODE.webdavPassword) return this.webdavPasswordMirror
    if (fieldId === PROFILE_NODE.webdavDownloadName) return this.webdavDownloadNameMirror
    if (fieldId === PROFILE_NODE.webdavDownloadPassword) return this.webdavDownloadPasswordMirror
    if (fieldId === STORAGE_NODE.quotaInput) return this.quotaDraftMirror
    return ''
  }

  /**
   * #t206c 新建分组名 Enter 提交:trim 非空 → create-group(payload=名字);
   * 乐观清空输入框(旧 DOM 成功后 newGroupName='')。空名不发动作。
   * 返回是否实际创建(挂载层据此清 DOM 字段值,见 onToolFieldKeydown)。
   */
  submitGroupName(): boolean {
    const name = this.groupNewName.trim()
    if (!canCreateGroup(name)) return false
    this.groupNewName = ''
    this.shelfAction(SHELF_RULE_ACTIONS.createGroup, name)
    this.geomDirty = true
    this.requestFrame()
    return true
  }

  /**
   * #t208a 搜索词 Enter 提交:trim 非空 → search-submit(payload={key});
   * 镜像不清(旧 DOM 输入框提交后保留值)。返回是否实际提交。
   */
  submitSearchKey(): boolean {
    const key = this.searchKeyMirror.trim()
    if (!key) return false
    this.searchAction('search-submit', JSON.stringify({ key }))
    this.geomDirty = true
    this.requestFrame()
    return true
  }

  /**
   * #t209a-fix 新建分组名 Enter 提交:trim 非空 → sources-group-create;
   * 镜像清空与货架 submitGroupName 同口径(state 回流会再校正)。返回是否实际提交。
   */
  submitSourcesGroupName(): boolean {
    const name = (this.sourcesNewGroupMirror ?? '').trim()
    if (!name) return false
    this.sourcesNewGroupMirror = ''
    this.sourcesAction('sources-group-create')
    this.geomDirty = true
    this.requestFrame()
    return true
  }

  /**
   * #t209c 试查词 Enter 提交:trim 非空且试查未禁用 → dict-lookup(payload={value});
   * 镜像不清(旧 DOM 输入框提交后保留值)。返回是否实际提交。
   */
  submitDictQuery(): boolean {
    const value = this.dictQueryMirror.trim()
    if (!value) return false
    const dv = this.sources?.dict
    if (dv?.trialBusy === true || dv?.lookupDisabled === true) return false
    this.sourcesAction('dict-lookup')
    this.geomDirty = true
    this.requestFrame()
    return true
  }

  /**
   * #t206b 当前应挂载的原生输入字段(视口坐标)。工具折收起→空数组。
   * 值取本地镜像;mount 层在每次 draw 后 diff 同步到 NativeInputLayer。
   */
  /** #t207a 目录搜索字段规格(仅 route==='detail' 且几何已建;值取本地镜像)。 */
  private detailFieldSpecs(): NativeFieldSpec[] {
    const specs: NativeFieldSpec[] = []
    const gd = this.detailGeomData
    // #t207b 文件 sheet 打开时详情页整体被模罩遮罩:目录搜索原生字段不挂载
    // (NativeInputLayer 是 canvas 之上的 DOM 叠层,不隐藏会穿透 sheet 显示)。
    // #t207d 换源/模拟阅读弹窗打开:同样不挂(遮罩盖住,不穿透显示)。
    if (gd?.toc?.smart && !this.detailFilesOpen && !this.detailSwitchLayout && !this.detailSimulateLayout) {
      const s = gd.toc.smart
      specs.push({
        id: DETAIL_TOC_SMART_FIELD,
        name: '搜索章节或输入章节号',
        kind: 'input',
        x: s.x,
        y: s.y - this.scrollOffset,
        width: s.width,
        height: s.height,
        value: this.tocQueryMirror,
        placeholder: '搜索章节,或输入章节号',
      })
    }
    // #t207b 文件 sheet 字段:视口坐标(NativeInputLayer 不减 scrollOffset);仅 sheet
    // 打开时挂;范围字段只在 scope==='range' 时注册过几何,缺 rect 自然跳过。
    // #t207d 换源/模拟阅读弹窗打开:弹窗遮罩盖住 sheet,字段不挂(防 DOM 穿透遮罩)。
    if (this.detailFilesOpen && this.route === 'detail'
      && !this.detailSwitchLayout && !this.detailSimulateLayout) {
      const fr = this.detailFilesFieldRects
      const fl = this.detailFilesLayout
      // #t207b rect 登记不过滤可视区(滚动定位用),DOM 挂载只挂面板可视区内字段。
      const visTop = fl ? fl.panel.y + SHEET_HEADER_H : Number.NEGATIVE_INFINITY
      const visBottom = fl ? fl.panel.y + fl.panel.height : Number.POSITIVE_INFINITY
      const visible = (rect: SemanticRect): boolean =>
        !(rect.y + rect.height < visTop || rect.y > visBottom)
      const numField = (id: string, value: number, name: string): void => {
        const rect = fr[id]
        if (!rect || !visible(rect)) return
        specs.push({ id, name, kind: 'input', x: rect.x, y: rect.y, width: rect.width, height: rect.height, value: String(value) })
      }
      numField(DETAIL_DOWNLOAD_FROM_FIELD, this.detailDownloadFrom, '起始章')
      numField(DETAIL_DOWNLOAD_TO_FIELD, this.detailDownloadTo, '结束章')
      numField(DETAIL_MEDIA_FROM_FIELD, this.detailMediaFrom, '起始章')
      numField(DETAIL_MEDIA_TO_FIELD, this.detailMediaTo, '结束章')
      const fontRect = fr[DETAIL_EXPORT_FONT_FIELD]
      if (fontRect && visible(fontRect)) {
        const fonts = this.detail?.export?.fonts ?? []
        specs.push({
          id: DETAIL_EXPORT_FONT_FIELD,
          name: '中文字体',
          kind: 'select',
          x: fontRect.x,
          y: fontRect.y,
          width: fontRect.width,
          height: fontRect.height,
          value: this.detailExportFontId,
          options: [{ value: '', label: '未选择' }, ...fonts.map((f) => ({ value: f.id, label: f.name }))],
        })
      }
    }
    // #t207d 模拟阅读弹窗字段:三个文本字段(起始日期/起始章节/每日章节数);仅弹窗打开
    // 时挂;值取本地镜像(detailSimulateMirror,原生字段事件更新;宿主回声再校正)。
    if (this.detailSimulateLayout && this.route === 'detail') {
      const fr = this.detailSimulateFieldRects
      const fl = this.detailSimulateLayout
      // rect 登记不过滤可视区(滚动定位用),DOM 挂载只挂面板可视区内字段。
      const visTop = fl.panel.y + SHEET_HEADER_H
      const visBottom = fl.panel.y + fl.panel.height
      const visible = (rect: SemanticRect): boolean =>
        !(rect.y + rect.height < visTop || rect.y > visBottom)
      const textField = (id: string, value: string, name: string, placeholder?: string): void => {
        const rect = fr[id]
        if (!rect || !visible(rect)) return
        specs.push({
          id, name, kind: 'input',
          x: rect.x, y: rect.y, width: rect.width, height: rect.height,
          value,
          ...(placeholder ? { placeholder } : {}),
        })
      }
      textField(DETAIL_SIMULATE_DATE_FIELD, this.detailSimulateMirror.startDate, '起始日期', 'YYYY-MM-DD')
      textField(DETAIL_SIMULATE_START_CHAPTER_FIELD, this.detailSimulateMirror.startChapter, '起始章节（0 起）')
      textField(DETAIL_SIMULATE_DAILY_FIELD, this.detailSimulateMirror.dailyChapters, '每日章节数')
    }
    return specs
  }

  /** #t208a 范围选项:宿主 scopeOptions 优先;缺省按 scopeGroups/scopeSources 派生。 */
  private searchScopeOptionsDerived(): readonly NativeFieldOption[] {
    const v = this.search
    const opts = v?.scopeOptions
    if (Array.isArray(opts) && opts.length) return opts
    return searchScopeOptions(v?.scopeGroups, v?.scopeSources)
  }

  /** #t208a 搜索字段规格(仅 route==='search' 且几何已建;值取本地镜像)。 */
  private searchFieldSpecs(): NativeFieldSpec[] {
    const sd = this.searchGeomData
    if (!sd) return []
    const off = this.scrollOffset
    // 清空钮在字段右区(46px);原生 input 让出该区,避免不透明字段盖住 canvas 清空钮。
    const clearW = sd.clear ? 46 : 0
    const specs: NativeFieldSpec[] = [
      {
        id: SEARCH_KEY_FIELD,
        name: '搜索书名或作者',
        kind: 'input',
        x: sd.field.x,
        y: sd.field.y - off,
        width: sd.field.width - clearW,
        height: sd.field.height,
        value: this.searchKeyMirror,
        placeholder: '输入书名或作者',
      },
    ]
    specs.push({
      id: SEARCH_SCOPE_FIELD,
      name: '搜索范围',
      kind: 'select',
      x: sd.scope.x,
      y: sd.scope.y - off,
      width: sd.scope.width,
      height: sd.scope.height,
      value: this.searchScopeMirror,
      options: this.searchScopeOptionsDerived(),
    })
    return specs
  }

  /** #t208b 发现字段规格(仅 route==='explore' 且几何已建;值取本地镜像)。 */
  private exploreFieldSpecs(): NativeFieldSpec[] {
    const ed = this.exploreGeomData
    if (!ed || !ed.query) return []
    const off = this.scrollOffset
    return [
      {
        id: EXPLORE_QUERY_FIELD,
        name: '筛选书源分类',
        kind: 'input',
        x: ed.query.x,
        y: ed.query.y - off,
        width: ed.query.width,
        height: ed.query.height,
        value: this.exploreQueryMirror,
        placeholder: '找书源或分类',
      },
    ]
  }

  /** #t209a 书源列表字段规格(仅 route==='sources' 且几何已建;值取本地镜像)。
   *  筛选输入 + 分组/域名/排序三个 select;moreOpen 时加登录 select 与新建分组名;
   *  分组管理弹层开时加行草稿输入与新建分组名(遮罩下的其余原生输入由 mount 层
   *  按字段 id 集合卸载,场景只负责给出在幕字段)。 */
  private sourcesFieldSpecs(): NativeFieldSpec[] {
    const sd = this.sourcesGeomData
    if (!sd) return []
    const v = this.sources
    const off = this.scrollOffset
    // #t209b 模态遮挡口径:模态覆盖层打开时只供给该模态自己的原生字段。
    // NativeInputLayer 的 DOM 浮在 canvas 之上、不参与语义命中;工具栏/列表/编辑器
    // 字段残留会几何盖住模态按钮吞点击(E2E 实测:扫码弹层开时排序 select 盖住
    // 扫码关闭钮中心,点关闭被吞并 focus 上抛 sources-sort)。优先级与 hitTestControls
    // 的 dialog 逆序(后声明在上)一致:扫码 > 导入 > 分组。
    const gate = sourcesModalFieldGate(sd)
    if (gate === 'qr') return []
    // #t209c 字典页签无筛选工具栏(toolbar=null);书源页签工具栏字段照旧。
    const specs: NativeFieldSpec[] = []
    if (gate === null && sd.toolbar) {
      specs.push(
        {
          id: SOURCE_FILTER_FIELD,
          name: '筛选书源',
          kind: 'input',
          x: sd.toolbar.filter.x,
          y: sd.toolbar.filter.y - off,
          width: sd.toolbar.filter.width,
          height: sd.toolbar.filter.height,
          value: this.sourcesFilterMirror,
          placeholder: '筛选名称 / 地址 / 分组',
        },
        {
          id: SOURCE_GROUP_FILTER_FIELD,
          name: '分组筛选',
          kind: 'select',
          x: sd.toolbar.selects.group.x,
          y: sd.toolbar.selects.group.y - off,
          width: sd.toolbar.selects.group.width,
          height: sd.toolbar.selects.group.height,
          value: this.sourcesGroupFilterMirror,
          options: sourcesGroupFilterOptions(v?.groups),
        },
        {
          id: SOURCE_DOMAIN_FILTER_FIELD,
          name: '域名筛选',
          kind: 'select',
          x: sd.toolbar.selects.domain.x,
          y: sd.toolbar.selects.domain.y - off,
          width: sd.toolbar.selects.domain.width,
          height: sd.toolbar.selects.domain.height,
          value: this.sourcesDomainFilterMirror,
          options: sourcesDomainFilterOptions(v?.domains),
        },
        {
          id: SOURCE_SORT_FIELD,
          name: '排序',
          kind: 'select',
          x: sd.toolbar.selects.sort.x,
          y: sd.toolbar.selects.sort.y - off,
          width: sd.toolbar.selects.sort.width,
          height: sd.toolbar.selects.sort.height,
          value: this.sourcesSortMirror,
          options: (v?.sortOptions ?? SOURCES_SORT_OPTIONS).map((o) => ({ value: o.value, label: o.label })),
        },
      )
    }
    // #t209c 字典分区字段:试查词 input + 导入 textarea(无模态时供给;
    // 字典分区无弹层,editor.open 时编辑器字段在滚动流内同口径供给)。
    if (gate === null && sd.dict) {
      specs.push(
        {
          id: DICT_QUERY_FIELD,
          name: '试查词',
          kind: 'input',
          x: sd.dict.trial.query.x,
          y: sd.dict.trial.query.y - off,
          width: sd.dict.trial.query.width,
          height: sd.dict.trial.query.height,
          value: this.dictQueryMirror,
          placeholder: DICT_QUERY_PLACEHOLDER,
        },
        {
          id: DICT_IMPORT_TEXT_FIELD,
          name: '字典 JSON',
          kind: 'textarea',
          x: sd.dict.importGeom.textarea.x,
          y: sd.dict.importGeom.textarea.y - off,
          width: sd.dict.importGeom.textarea.width,
          height: sd.dict.importGeom.textarea.height,
          value: this.dictImportTextMirror,
          placeholder: DICT_IMPORT_TEXTAREA_PLACEHOLDER,
        },
      )
    }
    if (gate === null && sd.toolbar?.moreRow) {
      specs.push({
        id: SOURCE_LOGIN_FILTER_FIELD,
        name: '登录要求',
        kind: 'select',
        x: sd.toolbar.moreRow.login.x,
        y: sd.toolbar.moreRow.login.y - off,
        width: sd.toolbar.moreRow.login.width,
        height: sd.toolbar.moreRow.login.height,
        value: this.sourcesLoginMirror,
        options: SOURCES_LOGIN_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
      })
    }
    // 分组管理弹层:行草稿输入(原生 input)+ 新建分组名(原生 input)。
    // #t209b 门控:仅分组弹层自己打开时供给(无模态时 groupSheet 必为 null)。
    if ((gate === null || gate === 'group') && sd.groupSheet) {
      for (const r of sd.groupSheet.rows) {
        specs.push({
          id: `${SOURCE_GROUP_DRAFT_PREFIX}${r.id}`,
          name: `分组名 ${r.id}`,
          kind: 'input',
          x: r.input.x,
          // 分组管理弹层视口固定(region=dialog 不减 off);原生字段同口径。
          y: r.input.y,
          width: r.input.width,
          height: r.input.height,
          value: this.sourcesGroupDrafts[r.id] ?? '',
          placeholder: '分组名',
        })
      }
      specs.push({
        id: SOURCE_GROUP_NEW_FIELD,
        name: '新建分组',
        kind: 'input',
        x: sd.groupSheet.newRow.input.x,
        y: sd.groupSheet.newRow.input.y,
        width: sd.groupSheet.newRow.input.width,
        height: sd.groupSheet.newRow.input.height,
        value: this.sourcesNewGroupMirror,
        placeholder: '新分组名',
      })
    }
    // #t209b 导入弹层:JSON/地址 textarea + JS textarea(视口固定,region=dialog 不减 off)。
    // #t209b 门控:仅导入弹层自己打开时供给(扫码弹层盖在其上时 gate='qr',整组不供给;
    // 无模态时 importSheet 必为 null)。
    if ((gate === null || gate === 'import') && sd.importSheet) {
      specs.push({
        id: SOURCE_IMPORT_TEXT_FIELD,
        name: '书源 JSON 或地址',
        kind: 'textarea',
        x: sd.importSheet.textarea.x,
        y: sd.importSheet.textarea.y,
        width: sd.importSheet.textarea.width,
        height: sd.importSheet.textarea.height,
        value: this.sourcesImportTextMirror,
        placeholder: 'https://…/sources.json 或 [{"bookSourceUrl":"https://…","bookSourceName":"…"}]',
      })
      if (sd.importSheet.js.textarea) {
        specs.push({
          id: SOURCE_IMPORT_JS_TEXT_FIELD,
          name: 'JS 书源',
          kind: 'textarea',
          x: sd.importSheet.js.textarea.x,
          y: sd.importSheet.js.textarea.y,
          width: sd.importSheet.js.textarea.width,
          height: sd.importSheet.js.textarea.height,
          value: this.sourcesImportJsTextMirror,
          placeholder: 'var bookSource = {"bookSourceName":"…","bookSourceUrl":"https://…"}',
        })
      }
    }
    // #t209c 字典编辑器卡字段(整路由滚动流内,y 减 off;启用是语义钮非原生字段,
    // 见 proof gap——NativeFieldKind 无 checkbox,按 t209b SOURCE_EDIT_ENABLED_FIELD 先例)。
    if (gate === null && sd.dict?.editor) {
      const df = sd.dict.editor.fields
      specs.push(
        {
          id: DICT_EDIT_NAME_FIELD,
          name: '名称',
          kind: 'input',
          x: df.name.x,
          y: df.name.y - off,
          width: df.name.width,
          height: df.name.height,
          value: this.dictEditNameMirror,
          placeholder: '名称',
        },
        {
          id: DICT_EDIT_GROUP_FIELD,
          name: '分组',
          kind: 'input',
          x: df.group.x,
          y: df.group.y - off,
          width: df.group.width,
          height: df.group.height,
          value: this.dictEditGroupMirror,
          placeholder: '分组（可选）',
        },
        {
          id: DICT_EDIT_URL_FIELD,
          name: '地址',
          kind: 'input',
          x: df.url.x,
          y: df.url.y - off,
          width: df.url.width,
          height: df.url.height,
          value: this.dictEditUrlMirror,
          placeholder: '地址，必须含 {{key}}',
        },
        {
          id: DICT_EDIT_RULE_FIELD,
          name: '规则',
          kind: 'input',
          x: df.rule.x,
          y: df.rule.y - off,
          width: df.rule.width,
          height: df.rule.height,
          value: this.dictEditRuleMirror,
          placeholder: '提取规则，如 class.meaning@text',
        },
        {
          id: DICT_EDIT_HEADER_FIELD,
          name: '请求头',
          kind: 'textarea',
          x: df.header.x,
          y: df.header.y - off,
          width: df.header.width,
          height: df.header.height,
          value: this.dictEditHeaderMirror,
          placeholder: '请求头 JSON（可选），如 {"Referer":"https://…"}',
        },
      )
    }
    // #t209b 编辑器卡 + 调试区(整路由滚动流内,y 减 off,与列表字段同口径)。
    // #t209b 门控:编辑器在滚动流内非模态,仅无模态时供给。
    if (gate === null && sd.editor) {
      const f = sd.editor.fields
      specs.push(
        {
          id: SOURCE_EDIT_NAME_FIELD,
          name: '名称',
          kind: 'input',
          x: f.name.x,
          y: f.name.y - off,
          width: f.name.width,
          height: f.name.height,
          value: this.sourcesEditNameMirror,
          placeholder: '名称',
        },
        {
          id: SOURCE_EDIT_URL_FIELD,
          name: '地址',
          kind: 'input',
          x: f.url.x,
          y: f.url.y - off,
          width: f.url.width,
          height: f.url.height,
          value: this.sourcesEditUrlMirror,
          placeholder: '地址',
        },
        {
          id: SOURCE_EDIT_GROUP_FIELD,
          name: '分组',
          kind: 'input',
          x: f.group.x,
          y: f.group.y - off,
          width: f.group.width,
          height: f.group.height,
          value: this.sourcesEditGroupMirror,
          placeholder: '分组',
        },
        {
          id: SOURCE_EDIT_TYPE_FIELD,
          name: '类型',
          kind: 'select',
          x: f.type.x,
          y: f.type.y - off,
          width: f.type.width,
          height: f.type.height,
          value: String(this.sourcesEditTypeMirror),
          options: SOURCES_TYPE_OPTIONS.map((o) => ({ value: String(o.value), label: o.label })),
        },
        {
          id: SOURCE_EDIT_JSON_FIELD,
          name: 'JSON',
          kind: 'textarea',
          x: sd.editor.json.x,
          y: sd.editor.json.y - off,
          width: sd.editor.json.width,
          height: sd.editor.json.height,
          value: this.sourcesEditJsonMirror,
          placeholder: '{}',
        },
        {
          id: SOURCE_DEBUG_TYPE_FIELD,
          name: '调试类型',
          kind: 'select',
          x: sd.editor.debug.type.x,
          y: sd.editor.debug.type.y - off,
          width: sd.editor.debug.type.width,
          height: sd.editor.debug.type.height,
          value: this.sourcesDebugTypeMirror,
          options: SOURCES_DEBUG_TYPE_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
        },
        {
          id: SOURCE_DEBUG_INPUT_FIELD,
          name: '调试输入',
          kind: 'input',
          x: sd.editor.debug.input.x,
          y: sd.editor.debug.input.y - off,
          width: sd.editor.debug.input.width,
          height: sd.editor.debug.input.height,
          value: this.sourcesDebugInputMirror,
          placeholder: '搜索词（默认「测试」）',
        },
      )
    }
    return specs
  }

  getShelfToolFields(): NativeFieldSpec[] {
    // #t207a 详情路由:只挂目录搜索字段(原生输入叠层)。
    if (this.route === 'detail') return this.detailFieldSpecs()
    // #t208a 搜索路由:只挂搜索词/范围字段(原生输入叠层)。
    if (this.route === 'search') return this.searchFieldSpecs()
    // #t208b 发现路由:只挂发现搜索框字段(原生输入叠层)。
    if (this.route === 'explore') return this.exploreFieldSpecs()
    // #t209a 书源路由:挂筛选/分组/域名/排序(+更多行登录/弹层草稿/新建分组名)。
    // #t209b:模态(扫码/导入/分组)打开时只挂该模态自己的字段(sourcesModalFieldGate)。
    if (this.route === 'sources') return this.sourcesFieldSpecs()
    // #t210a RSS 路由:挂搜索/订阅源排序(+文章筛选/排序;弹层打开只挂该弹层字段)。
    if (this.route === 'rss') return this.rssFieldSpecs()
    // #t211b 阅读足迹路由:自动任务两 select;笔记编辑弹窗打开只挂该弹窗 textarea(模态门控)。
    if (this.route === 'profile') return this.profileFieldSpecs()
    if (this.route === 'storage') return this.storageFieldSpecs()
    if (this.route !== 'shelf') return []
    // #t206d 模态展开:只挂弹窗四字段——其余原生输入被遮罩盖住,卸下避免 DOM
    // 浮在遮罩之上(值在镜像里保留,关闭后重挂恢复;旧 DOM 遮罩同遮挡口径)。
    if (this.batchResolved.bookEditOpen) return this.bookEditFieldSpecs()
    const sd = this.shelfGeomData
    const off = this.scrollOffset
    const specs: NativeFieldSpec[] = []
    // #t206d 批处理条「设分组」输入框(选择模式;不依赖工具折)。
    if (sd?.batchInput?.input) {
      specs.push({
        id: SHELF_BATCH_GROUP_FIELD,
        name: '分组名',
        kind: 'input',
        x: sd.batchInput.input.x,
        y: sd.batchInput.input.y - off,
        width: sd.batchInput.input.width,
        height: sd.batchInput.input.height,
        value: this.batchGroupMirror,
        placeholder: '分组名',
      })
    }
    // #t206b/c 工具折字段(仅工具折展开时)。
    const tb = sd?.tools.toolbox
    if (tb) {
    if (tb.fields.url) {
      specs.push({
        id: SHELF_TOOL_URL_FIELD,
        name: '书籍详情页网址',
        kind: 'input',
        x: tb.fields.url.x,
        y: tb.fields.url.y - off,
        width: tb.fields.url.width,
        height: tb.fields.url.height,
        value: this.toolsInputs.importUrl,
        placeholder: '书籍详情页网址',
      })
    }
    if (tb.fields.remote) {
      specs.push({
        id: SHELF_TOOL_REMOTE_URL_FIELD,
        name: '远程 books.json 地址',
        kind: 'input',
        x: tb.fields.remote.x,
        y: tb.fields.remote.y - off,
        width: tb.fields.remote.width,
        height: tb.fields.remote.height,
        value: this.toolsInputs.remoteListUrl,
        placeholder: '远程 books.json 地址',
      })
    }
    // #t206c 规则子块字段:示例 textarea + 每行 name/pattern/flags(值取场景镜像;仅展开时)。
    const rg = tb.rules ? tb.rules.content : null
    if (rg) {
      specs.push({
        id: SHELF_TXT_RULE_SAMPLE_FIELD,
        name: '示例文本',
        kind: 'textarea',
        x: rg.sampleField.x,
        y: rg.sampleField.y - off,
        width: rg.sampleField.width,
        height: rg.sampleField.height,
        value: this.rulesMirror.sample,
        placeholder: '粘贴一段示例文本，点「试切」看哪些行会被当成章节',
      })
      for (const row of rg.rows) {
        specs.push({
          id: shelfTxtRuleFieldId(row.ruleId, 'name'),
          name: '规则名',
          kind: 'input',
          x: row.nameField.x,
          y: row.nameField.y - off,
          width: row.nameField.width,
          height: row.nameField.height,
          value: this.rulesMirror.draft[row.index]?.name ?? '',
          placeholder: '规则名',
        })
        specs.push({
          id: shelfTxtRuleFieldId(row.ruleId, 'pattern'),
          name: '正则',
          kind: 'input',
          x: row.patternField.x,
          y: row.patternField.y - off,
          width: row.patternField.width,
          height: row.patternField.height,
          value: this.rulesMirror.draft[row.index]?.pattern ?? '',
          placeholder: '正则，如 ^【.+】',
        })
        specs.push({
          id: shelfTxtRuleFieldId(row.ruleId, 'flags'),
          name: 'flags',
          kind: 'input',
          x: row.flagsField.x,
          y: row.flagsField.y - off,
          width: row.flagsField.width,
          height: row.flagsField.height,
          value: this.rulesMirror.draft[row.index]?.flags ?? '',
          placeholder: 'i',
        })
      }
    }
    // #t206c 分组子块字段:每行分组名 + 新建分组名(仅展开时)。
    const gg = tb.groups ? tb.groups.content : null
    if (gg) {
      for (const row of gg.rows) {
        specs.push({
          id: shelfGroupNameFieldId(row.rowId),
          name: row.nameAria,
          kind: 'input',
          x: row.nameField.x,
          y: row.nameField.y - off,
          width: row.nameField.width,
          height: row.nameField.height,
          value: groupNameDraftOf(this.groupMirror.rows, this.groupMirror.drafts, row.rowId),
          placeholder: '分组名',
        })
      }
      specs.push({
        id: SHELF_GROUP_NEW_NAME_FIELD,
        name: '新分组名',
        kind: 'input',
        x: gg.newNameField.x,
        y: gg.newNameField.y - off,
        width: gg.newNameField.width,
        height: gg.newNameField.height,
        value: this.groupNewName,
        placeholder: '新分组名',
      })
    }
    }
    return specs
  }

  /**
   * #t210a RSS 订阅字段 spec(仅 route==='rss' 且几何已建;值取本地镜像)。
   * 工具栏:搜索 input + 订阅源排序 select;文章筛选/排序(选中源时,无弹层)。
   * 分组面板草稿 input(内联,非弹层);弹层打开只供给该弹层自己的字段
   * (rssModalFieldGate:editor > article > import,与 hitTestControls 逆序一致)。
   * 弹层字段为视口固定覆盖层,几何已是视口坐标,不减 scrollOffset。
   */
  private rssFieldSpecs(): NativeFieldSpec[] {
    const sd = this.rssGeomData
    if (!sd) return []
    const off = this.scrollOffset
    const gate = rssModalFieldGate(sd)
    const specs: NativeFieldSpec[] = []
    // 工具栏字段(弹层打开时遮罩覆盖,不供给防 DOM 浮在遮罩上吞点击)。
    if (gate === null && sd.toolbar) {
      specs.push(
        {
          id: RSS_SEARCH_FIELD,
          name: '搜索订阅源或文章',
          kind: 'input',
          x: sd.toolbar.search.x,
          y: sd.toolbar.search.y - off,
          width: sd.toolbar.search.width,
          height: sd.toolbar.search.height,
          value: this.rssQueryMirror,
          placeholder: '搜索订阅源或文章',
        },
        {
          id: RSS_SOURCE_SORT_FIELD,
          name: '订阅源排序',
          kind: 'select',
          x: sd.toolbar.sort.x,
          y: sd.toolbar.sort.y - off,
          width: sd.toolbar.sort.width,
          height: sd.toolbar.sort.height,
          value: this.rssSourceSortMirror,
          options: RSS_SOURCE_SORT_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
        },
      )
    }
    // 文章筛选/排序(选中源且无弹层;旧 articles-head 两 select)。
    if (gate === null && sd.mainArea?.active) {
      specs.push(
        {
          id: RSS_FILTER_FIELD,
          name: '文章筛选',
          kind: 'select',
          x: sd.mainArea.active.filter.x,
          y: sd.mainArea.active.filter.y - off,
          width: sd.mainArea.active.filter.width,
          height: sd.mainArea.active.filter.height,
          value: this.rssFilterMirror,
          options: RSS_FILTER_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
        },
        {
          id: RSS_SORT_FIELD,
          name: '文章排序',
          kind: 'select',
          x: sd.mainArea.active.sort.x,
          y: sd.mainArea.active.sort.y - off,
          width: sd.mainArea.active.sort.width,
          height: sd.mainArea.active.sort.height,
          value: this.rssSortMirror,
          options: RSS_SORT_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
        },
      )
    }
    // 分组管理面板草稿 input(内联;无弹层时供给;旧 rssGroupDraft)。
    if (gate === null && sd.groupPanel) {
      for (const r of sd.groupPanel.rows) {
        specs.push({
          id: `${RSS_GROUP_DRAFT_PREFIX}${r.group}`,
          name: `分组名 ${r.group}`,
          kind: 'input',
          x: r.input.x,
          y: r.input.y - off,
          width: r.input.width,
          height: r.input.height,
          value: this.rssGroupDrafts[r.group] ?? '',
          placeholder: r.group,
        })
      }
    }
    // 导入弹层 textarea(视口固定,不减 off)。
    if (gate === 'import' && sd.importSheet) {
      specs.push({
        id: RSS_IMPORT_TEXT_FIELD,
        name: '订阅源 JSON',
        kind: 'textarea',
        x: sd.importSheet.textarea.x,
        y: sd.importSheet.textarea.y,
        width: sd.importSheet.textarea.width,
        height: sd.importSheet.textarea.height,
        value: this.rssImportTextMirror,
        placeholder: RSS_IMPORT_PLACEHOLDER_TEXT,
      })
    }
    // 编辑弹层字段(名称/分组/地址 input;启用是语义钮非原生字段,
    // NativeFieldKind 无 checkbox,按 t209b SOURCE_EDIT_ENABLED_FIELD 先例)。
    if (gate === 'editor' && sd.editor) {
      specs.push(
        {
          id: RSS_EDIT_NAME_FIELD,
          name: '名称',
          kind: 'input',
          x: sd.editor.name.x,
          y: sd.editor.name.y,
          width: sd.editor.name.width,
          height: sd.editor.name.height,
          value: this.rssEditNameMirror,
        },
        {
          id: RSS_EDIT_GROUP_FIELD,
          name: '分组',
          kind: 'input',
          x: sd.editor.group.x,
          y: sd.editor.group.y,
          width: sd.editor.group.width,
          height: sd.editor.group.height,
          value: this.rssEditGroupMirror,
          placeholder: '留空为未分组',
        },
        {
          id: RSS_EDIT_URL_FIELD,
          name: '订阅地址',
          kind: 'input',
          x: sd.editor.url.x,
          y: sd.editor.url.y,
          width: sd.editor.url.width,
          height: sd.editor.url.height,
          value: this.rssEditUrlMirror,
        },
      )
    }
    return specs
  }

  /**
   * #t206d 书籍信息弹窗四字段 spec(intro 为 textarea;值取场景镜像)。
   * 弹窗为视口固定覆盖层(不随列表滚动),几何已是视口坐标,不减 scrollOffset。
   */
  private bookEditFieldSpecs(): NativeFieldSpec[] {
    const beg = this.bookEditGeom
    if (!beg) return []
    return beg.fields.map((f) => ({
      id: f.fieldId,
      name: f.label,
      kind: f.kind,
      x: f.rect.x,
      y: f.rect.y,
      width: f.rect.width,
      height: f.rect.height,
      value:
        f.fieldId === BOOK_EDIT_NAME_FIELD
          ? this.bookEditMirror.name
          : f.fieldId === BOOK_EDIT_AUTHOR_FIELD
            ? this.bookEditMirror.author
            : f.fieldId === BOOK_EDIT_INTRO_FIELD
              ? this.bookEditMirror.intro
              : this.bookEditMirror.cover,
      placeholder:
        f.fieldId === BOOK_EDIT_COVER_FIELD ? 'https://… 或 data:image/…' : f.label,
    }))
  }

  /**
   * #t211b 阅读足迹字段 spec:自动任务 interval/target 两 select(home 区,视口坐标减 off;
   * 值取宿主状态,change 上抛由宿主回传)。笔记编辑弹窗打开时只挂该弹窗 textarea
   * (模态门控——其余原生输入被遮罩盖住,卸下避免 DOM 浮在遮罩之上;值在镜像里保留,
   * 关闭后重挂恢复;bookEdit 弹窗同口径)。弹窗为视口固定覆盖层,几何不减 scrollOffset。
   */
  private profileFieldSpecs(): NativeFieldSpec[] {
    if (this.noteEditorOpen()) {
      const beg = this.noteEditorGeom
      if (!beg) return []
      return [
        {
          id: PROFILE_NODE.noteEditText,
          name: '笔记正文',
          kind: 'textarea',
          x: beg.textarea.x,
          y: beg.textarea.y,
          width: beg.textarea.width,
          height: beg.textarea.height,
          value: this.noteEditTextMirror,
          placeholder: PROFILE_NOTE_EDIT_PLACEHOLDER,
        },
      ]
    }
    // #t211c 备份导入预览弹窗开时只挂弹窗字段(预览弹窗无字段;背景字段一律不挂)。
    if (this.backupImportPreviewOpen()) return []
    const sd = this.profileGeomData
    if (!sd) return []
    const off = this.scrollOffset
    const out: NativeFieldSpec[] = []
    if (sd.autoTask) {
      const at = sd.autoTask
      const v = this.profile
      out.push(
        {
          id: PROFILE_NODE.autoTaskInterval,
          name: PROFILE_AUTO_TASK_INTERVAL_ARIA,
          kind: 'select',
          x: at.interval.x,
          y: at.interval.y - off,
          width: at.interval.width,
          height: at.interval.height,
          value: v ? String(v.autoTask.intervalMinutes) : '',
          options: profileAutoTaskIntervalOptions().map((o) => ({ value: String(o.value), label: o.label })),
        },
        {
          id: PROFILE_NODE.autoTaskTarget,
          name: PROFILE_AUTO_TASK_TARGET_ARIA,
          kind: 'select',
          x: at.target.x,
          y: at.target.y - off,
          width: at.target.width,
          height: at.target.height,
          value: v?.autoTask.target ?? '',
          options: profileAutoTaskTargetOptions().map((o) => ({ value: o.value, label: o.label })),
        },
      )
    }
    // #t211c 备份卡密码字段(kind input;值走壳镜像,只认 input 派生,防 blur 派生幽灵动作)。
    if (sd.backup) {
      const bk = sd.backup
      out.push(
        {
          id: PROFILE_NODE.backupPassword,
          name: PROFILE_BACKUP_PASSWORD_PLACEHOLDER,
          kind: 'input',
          x: bk.password.x,
          y: bk.password.y - off,
          width: bk.password.width,
          height: bk.password.height,
          value: this.backupPasswordMirror,
          placeholder: PROFILE_BACKUP_PASSWORD_PLACEHOLDER,
        },
        {
          id: PROFILE_NODE.backupImportPassword,
          name: PROFILE_BACKUP_IMPORT_PASSWORD_PLACEHOLDER,
          kind: 'input',
          x: bk.importPassword.x,
          y: bk.importPassword.y - off,
          width: bk.importPassword.width,
          height: bk.importPassword.height,
          value: this.backupImportPasswordMirror,
          placeholder: PROFILE_BACKUP_IMPORT_PASSWORD_PLACEHOLDER,
        },
      )
    }
    // #t211d WebDAV 卡字段(kind input;值走壳镜像,只认 input 派生,防 blur 派生幽灵动作;
    // 密码字段壳原生无 password 类型——不遮罩,placeholder 按宿主 hasPassword 两态,台账记录;
    // 坐标随 profile 滚动减 scrollOffset,同其余 profile 字段)。
    if (sd.webdav) {
      const wd = sd.webdav
      out.push(
        {
          id: PROFILE_NODE.webdavUrl,
          name: PROFILE_WEBDAV_URL_LABEL,
          kind: 'input',
          x: wd.urlField.x,
          y: wd.urlField.y - off,
          width: wd.urlField.width,
          height: wd.urlField.height,
          value: this.webdavUrlMirror,
          placeholder: PROFILE_WEBDAV_URL_PLACEHOLDER,
        },
        {
          id: PROFILE_NODE.webdavUsername,
          name: PROFILE_WEBDAV_USERNAME_LABEL,
          kind: 'input',
          x: wd.usernameField.x,
          y: wd.usernameField.y - off,
          width: wd.usernameField.width,
          height: wd.usernameField.height,
          value: this.webdavUsernameMirror,
          placeholder: PROFILE_WEBDAV_USERNAME_PLACEHOLDER,
        },
        {
          id: PROFILE_NODE.webdavPassword,
          name: PROFILE_WEBDAV_PASSWORD_LABEL,
          kind: 'input',
          x: wd.passwordField.x,
          y: wd.passwordField.y - off,
          width: wd.passwordField.width,
          height: wd.passwordField.height,
          value: this.webdavPasswordMirror,
          placeholder: this.profile?.webdav.passwordPlaceholder ?? PROFILE_WEBDAV_PASSWORD_PLACEHOLDER,
        },
        {
          id: PROFILE_NODE.webdavDownloadName,
          name: PROFILE_WEBDAV_DOWNLOAD_NAME_ARIA,
          kind: 'input',
          x: wd.transfer.downloadNameField.x,
          y: wd.transfer.downloadNameField.y - off,
          width: wd.transfer.downloadNameField.width,
          height: wd.transfer.downloadNameField.height,
          value: this.webdavDownloadNameMirror,
          placeholder: PROFILE_WEBDAV_DOWNLOAD_NAME_PLACEHOLDER,
        },
        {
          id: PROFILE_NODE.webdavDownloadPassword,
          name: PROFILE_WEBDAV_DOWNLOAD_PASSWORD_LABEL,
          kind: 'input',
          x: wd.transfer.downloadPasswordField.x,
          y: wd.transfer.downloadPasswordField.y - off,
          width: wd.transfer.downloadPasswordField.width,
          height: wd.transfer.downloadPasswordField.height,
          value: this.webdavDownloadPasswordMirror,
          placeholder: PROFILE_WEBDAV_DOWNLOAD_PASSWORD_PLACEHOLDER,
        },
      )
    }
    return out
  }

  /**
   * #t211e 存储页字段:仅 quota-input(旧 DOM type=number min=0 step=1;
   * NativeFieldSpec 无 number 类型——记 gap,kind:'input',值走壳镜像
   * quotaDraftMirror,只认 input 派生防幽灵动作)。
   */
  private storageFieldSpecs(): NativeFieldSpec[] {
    const sd = this.storageGeomData
    if (!sd) return []
    const off = this.scrollOffset
    return [
      {
        id: STORAGE_NODE.quotaInput,
        name: STORAGE_QUOTA_ARIA,
        kind: 'input',
        x: sd.quota.input.x,
        y: sd.quota.input.y - off,
        width: sd.quota.input.width,
        height: sd.quota.input.height,
        value: this.quotaDraftMirror,
      },
    ]
  }

  /** #t206b 字段集合变化时才回调 mount(key=id|x|y|w|h|value);避免每帧 setFields。 */
  private lastToolFieldsKey = ''
  private syncToolFields(): void {
    const cb = this.options.onToolFieldsChange
    if (!cb) return
    const zoom = this.uiZoom
    const raw = this.getShelfToolFields()
    // 原生输入叠层是 DOM(真实 CSS 坐标):字段位置按整体放大倍率换算。
    const specs =
      zoom === 1 ? raw : raw.map((s) => ({ ...s, x: s.x * zoom, y: s.y * zoom, width: s.width * zoom, height: s.height * zoom }))
    const key = specs.map((s) => `${s.id}|${s.x}|${s.y}|${s.width}|${s.height}|${s.value ?? ''}`).join(';')
    if (key === this.lastToolFieldsKey) return
    this.lastToolFieldsKey = key
    cb(specs)
  }

  getStatus(): { text: string; alert: boolean } {
    return this.status
  }

  getToast(): { text: string } | null {
    return this.toast
  }

  getDialog(): GpuAppDialog | null {
    return this.dialog
  }

  getScrollOffset(): number {
    return this.scrollOffset
  }

  setScrollOffset(offset: number): void {
    this.scrollOffset = clamp(offset, 0, this.maxScroll)
    this.requestFrame()
  }

  getMaxScroll(): number {
    return this.maxScroll
  }

  /** 视口坐标几何(已减 scrollOffset);供 E2E 滚动回归断言(t205a 修订 1)。 */
  getHomeGeom(): GpuHomeGeomView | null {
    const g = this.geom
    if (!g) return null
    const off = this.scrollOffset
    return {
      updateCovers: g.updateCards.map((s) => ({ ...s.cover, y: s.cover.y - off })),
      stats: g.stats.map((s) => ({ ...s.rect, y: s.rect.y - off, id: s.id, fit: s.fit })),
      links: g.links.map((l) => ({ ...l.rect, y: l.rect.y - off })),
      continueCover: g.continueCover ? { ...g.continueCover, y: g.continueCover.y - off } : null,
    }
  }

  getFocusId(): string | null {
    return this.focusId
  }

  getLayout(): GpuAppShellLayout | null {
    return this.layout
  }

  getFocusRing(): { id: string; x: number; y: number; width: number; height: number } | null {
    if (!this.focusId) return null
    const c = this.controls.find((x) => x.id === this.focusId)
    if (!c) return null
    const y = c.region === 'home' ? c.rect.y - this.scrollOffset : c.rect.y
    return { id: c.id, x: c.rect.x, y, width: c.rect.width, height: c.rect.height }
  }

  setHome(view: GpuHomeView): void {
    this.home = view
    this.geomDirty = true
    // 不在此 clampScroll(#194 #212 t212b-fix):本方法经宿主 updateHome 在 rebuildGeometry
    // 之前被调用,此时 this.maxScroll 仍属上一路由几何(explore/search=0、detail=28),
    // 钳制会把 setRoute 刚恢复的 homeScroll 损坏掉(回家滚存丢失)。钳制兜底仍在:
    // draw 在 rebuildGeometry 之后调 clampScroll(),rebuildGeometry 尾部刷新 maxScroll
    // 后按新值钳制——两处都按当前路由的 maxScroll 生效。
    this.requestFrame()
  }

  setStatus(text: string, alert = false): void {
    this.status = { text, alert }
    this.geomDirty = true // 语义 role/name 随状态变,必须重建节点(像素绘制本就每帧读 status)
    this.requestFrame()
  }

  showToast(text: string): void {
    this.toast = { text }
    this.geomDirty = true // toast 节点出现
    if (this.toastTimer) clearTimeout(this.toastTimer)
    this.toastTimer = setTimeout(() => {
      this.toastTimer = null
      if (this.destroyed) return
      this.toast = null
      this.geomDirty = true // toast 节点消失
      this.requestFrame()
    }, 1600)
    this.requestFrame()
  }

  openDialog(spec: GpuAppDialog): void {
    if (!this.dialog) this.prevFocusId = this.focusId
    this.dialog = spec
    this.focusId = 'dialog-confirm'
    this.geomDirty = true // dialog/confirm/cancel 节点出现
    this.requestFrame()
  }

  /** #t216b 对话框焦点陷阱顺序:confirm → extra(有则) → cancel(显示时)。
   *  缺省弹窗(无 extra、显示 cancel)即旧口径 ['dialog-confirm', 'dialog-cancel']。 */
  private dialogFocusOrder(): string[] {
    const d = this.dialog
    if (!d) return []
    const order = ['dialog-confirm']
    if (d.extraLabel) order.push('dialog-extra')
    if (!d.hideCancel) order.push('dialog-cancel')
    return order
  }

  /** #t216b 原更新对话框(busy/error/正文/额外钮等):保留焦点与 prevFocusId,
   *  不重走 openDialog 的焦点捕获。patch 移除当前焦点所在控件(如撤掉 extraLabel
   *  或 hideCancel)时,焦点回 confirm。无弹窗 no-op。 */
  updateDialog(patch: Partial<GpuAppDialog>): void {
    if (!this.dialog) return
    this.dialog = { ...this.dialog, ...patch }
    const valid = this.dialogFocusOrder()
    if (this.focusId && !valid.includes(this.focusId)) this.focusId = 'dialog-confirm'
    this.geomDirty = true // dialog-body/dialog-error 节点随正文/错误变
    this.requestFrame()
  }

  closeDialog(): void {
    if (!this.dialog) return
    this.dialog = null
    this.dialogPanelRect = null
    this.dialogBodyRect = null
    this.dialogErrorRect = null
    this.focusId = this.prevFocusId
    this.prevFocusId = null
    this.geomDirty = true // dialog 节点消失、焦点回原控件
    this.requestFrame()
  }

  /** 动画判定:壳层无持续动画,静止即停帧(静态不重绘)。 */
  isAnimating(): boolean {
    return false
  }

  private requestFrame(): void {
    this.env?.requestFrame()
  }

  private ensureText(env: SceneEnv): void {
    if (!this.text) {
      this.fonts = new FontManager()
      this.webglText = new UiTextRenderer(this.fonts, env.cache)
      const container = this.options.container ?? null
      if (container) {
        const canvas = container.querySelector('canvas')
        this.domText = new DomTextRenderer(this.fonts, { container, canvas })
      }
      this.text = this.domText ?? this.webglText
    }
  }

  /** 当前是否有需要 WebGL 遮罩盖住正文的弹层/toast:有则本帧整帧使用字形图集文字。 */
  private hasTextOverlay(): boolean {
    if (this.dialog) return true
    if (this.toast) return true
    if (this.batchResolved.bookEditOpen) return true
    if (this.noteEditorOpen()) return true
    if (this.backupImportPreviewOpen()) return true
    if (
      this.route === 'detail' &&
      (this.detailFilesOpen || this.detailSwitchLayout || this.detailSimulateLayout)
    ) {
      return true
    }
    return false
  }

  /** 渲染器销毁时卸载 DOM 文字层(与 RenderScene.unmount 接口同口径)。 */
  unmount(): void {
    this.domText?.destroy()
    this.domText = null
    this.webglText = null
    this.text = null
  }

  // -- 输入 ----------------------------------------------------------------

  onInputPrevent(ev: RenderInputEvent): boolean {
    if (ev.type !== 'keydown') return false
    switch (ev.key) {
      case 'Tab':
      case 'Enter':
      case ' ':
      case 'Escape':
      case 'ArrowUp':
      case 'ArrowDown':
      case 'PageUp':
      case 'PageDown':
      case 'Home':
      case 'End':
        return true
      default:
        return false
    }
  }

  onInput(ev: RenderInputEvent): void {
    if (this.destroyed) return
    // 宽屏整体放大时:输入坐标换算回逻辑坐标(布局/几何/命中测试都在逻辑坐标系)。
    if (this.uiZoom !== 1) ev = scaleInputEvent(ev, 1 / this.uiZoom)
    switch (ev.type) {
      case 'pointerdown': {
        // #t206b 工具菜单展开时:菜单外点击 = 关菜单(scrim 语义),吞掉本次点击。
        if (this.shelf?.toolsOpen) {
          const hit0 = this.hitTest(ev.x, ev.y)
          const id0 = hit0?.id ?? null
          const onMenu = id0 === 'shelf-tools-toggle' || SHELF_TOOL_MENU_ITEMS.some((it) => it.id === id0)
          if (!onMenu) {
            this.shelfAction('toggle-tools')
            this.setFocus(null)
            this.pressedId = null
            this.pressStart = null
            this.pressLast = null
            this.pressMoved = false
            this.pressScrollable = false
            break
          }
        }
        // #t207a 详情「更多」菜单展开:菜单外点击关菜单(不吞点击,继续命中背景控件)。
        if (this.route === 'detail' && this.detailMoreOpen) {
          const idD = this.hitTest(ev.x, ev.y)?.id ?? null
          const onMenu =
            idD === 'detail-more' ||
            idD === 'detail-menu' ||
            !!this.detailGeomData?.menu?.items.some((it) => it.id === idD)
          if (!onMenu) {
            this.detailMoreOpen = false
            this.geomDirty = true
          }
        }
        const hit = this.hitTest(ev.x, ev.y)
        this.pressedId = hit?.id ?? null
        this.pressStart = { x: ev.x, y: ev.y }
        this.pressLast = { x: ev.x, y: ev.y }
        this.pressMoved = false
        const m0 = this.layout?.main
        this.pressScrollable =
          !this.dialog &&
          !this.batchResolved.bookEditOpen &&
          !this.noteEditorOpen() &&
          !(this.route === 'detail' && (this.detailFilesOpen || this.detailSwitchLayout || this.detailSimulateLayout)) &&
          !!m0 &&
          ev.x >= m0.x && ev.x <= m0.x + m0.width &&
          ev.y >= m0.y && ev.y <= m0.y + m0.height
        if (hit?.focusable) this.setFocus(hit.id)
        else if (!this.dialog && !this.batchResolved.bookEditOpen && !this.noteEditorOpen()) this.setFocus(null)
        break
      }
      case 'pointermove': {
        if (!this.pressStart || !this.pressLast) break
        const dx = ev.x - this.pressStart.x
        const dy = ev.y - this.pressStart.y
        if (!this.pressMoved && Math.hypot(dx, dy) >= 8) this.pressMoved = true
        if (this.pressMoved && this.pressScrollable) {
          // 指针/触摸拖动滚动:内容跟随手指(上滑 → scrollOffset 增大)。
          const stepY = ev.y - this.pressLast.y
          this.scrollOffset = clamp(this.scrollOffset - stepY, 0, this.maxScroll)
        }
        this.pressLast = { x: ev.x, y: ev.y }
        break
      }
      case 'pointerup': {
        const pressed = this.pressedId
        const moved = this.pressMoved
        this.pressedId = null
        this.pressStart = null
        this.pressLast = null
        this.pressMoved = false
        this.pressScrollable = false
        if (pressed && !moved) {
          const hit = this.hitTest(ev.x, ev.y)
          if (hit && hit.id === pressed) this.activate(pressed)
        }
        break
      }
      case 'wheel': {
        if (this.dialog || this.batchResolved.bookEditOpen || this.noteEditorOpen()) break
        // #t211c 备份导入预览弹窗打开:滚轮滚弹窗(不进 main 滚动;内容超高才可滚)。
        if (this.backupImportPreviewOpen()) {
          this.backupImportScrollBy(ev.deltaY)
          break
        }
        // #t207d 换源/模拟阅读弹窗打开:滚轮滚弹窗(不进 main 滚动)。
        if (this.route === 'detail' && this.detailSwitchLayout) {
          this.detailSwitchScrollBy(ev.deltaY)
          break
        }
        if (this.route === 'detail' && this.detailSimulateLayout) {
          this.detailSimulateScrollBy(ev.deltaY)
          break
        }
        // #t207b 文件 sheet 打开:遮罩盖全屏,滚轮滚 sheet(不进 main 滚动)。
        if (this.route === 'detail' && this.detailFilesOpen) {
          this.detailFilesScrollBy(ev.deltaY)
          break
        }
        // #t209b 书源模态(扫码/导入/分组 sheet)打开:遮罩盖全屏,滚轮不进 main 滚动
        // (与 detail 文件 sheet 同口径);原生字段滚轮由 mount 层转发至此,同样被拦。
        if (this.route === 'sources' && this.sourcesGeomData &&
          (this.sourcesGeomData.qrSheet || this.sourcesGeomData.importSheet || this.sourcesGeomData.groupSheet)) break
        // #t210a RSS 弹层(导入/文章/编辑)打开:遮罩盖全屏,滚轮不进 main 滚动
        // (与书源模态同口径);原生字段滚轮由 mount 层转发至此,同样被拦。
        if (this.route === 'rss' && this.rssGeomData &&
          (this.rssGeomData.importSheet || this.rssGeomData.articleSheet || this.rssGeomData.editor)) break
        const main = this.layout?.main
        if (!main) break
        if (ev.x >= main.x && ev.x <= main.x + main.width && ev.y >= main.y && ev.y <= main.y + main.height) {
          this.scrollOffset = clamp(this.scrollOffset + ev.deltaY, 0, this.maxScroll)
          this.requestFrame()
        }
        break
      }
      case 'keydown': {
        this.shiftHeld = ev.shiftKey ?? false
        this.handleKey(ev.key)
        break
      }
      default:
        break
    }
  }

  private handleKey(key: string): void {
    // #t206d 书籍信息弹窗展开:焦点陷阱只在弹窗四个按钮间循环;Enter/空格激活;
    // Escape 发 close-book-edit(遮罩/✕/取消同路);其余键不进下层(模态)。
    if (this.batchResolved.bookEditOpen) {
      const order = ['book-edit-close', 'book-edit-cover-pick', 'book-edit-save', 'book-edit-cancel']
      if (key === 'Tab') {
        const dir = this.shiftHeld ? -1 : 1
        const idx = this.focusId ? order.indexOf(this.focusId) : -1
        const next = order[(idx + dir + order.length * 2) % order.length]
        this.setFocus(next)
      } else if (key === 'Enter' || key === ' ') {
        if (this.focusId) this.activate(this.focusId)
      } else if (key === 'Escape') {
        this.shelfAction(SHELF_BATCH_ACTIONS.closeBookEdit)
      }
      return
    }
    // #t211b 笔记编辑弹窗展开:焦点陷阱只在弹窗三按钮间循环;Enter/空格激活;
    // Escape 发 note-edit-cancel(遮罩/✕/取消同路);其余键不进下层(模态)。
    if (this.noteEditorOpen()) {
      const order: string[] = [PROFILE_NODE.noteEditClose, PROFILE_NODE.noteEditSave, PROFILE_NODE.noteEditCancel]
      if (key === 'Tab') {
        const dir = this.shiftHeld ? -1 : 1
        const idx = this.focusId ? order.indexOf(this.focusId) : -1
        const next = order[(idx + dir + order.length * 2) % order.length]
        this.setFocus(next)
      } else if (key === 'Enter' || key === ' ') {
        if (this.focusId) this.activate(this.focusId)
      } else if (key === 'Escape') {
        this.profileAction('note-edit-cancel')
      }
      return
    }
    // #t211c 备份导入预览弹窗展开:焦点陷阱只在弹窗三按钮间循环;Enter/空格激活;
    // Escape 发 backup-import-dismiss(遮罩/✕/取消同路);方向键/PageUp/PageDown/Home/End 滚弹窗;其余键不进下层。
    if (this.backupImportPreviewOpen()) {
      const order: string[] = [PROFILE_NODE.backupImportClose, PROFILE_NODE.backupImportDismiss, PROFILE_NODE.backupImportConfirm]
      if (key === 'Tab') {
        const dir = this.shiftHeld ? -1 : 1
        const idx = this.focusId ? order.indexOf(this.focusId) : -1
        const next = order[(idx + dir + order.length * 2) % order.length]
        this.setFocus(next)
      } else if (key === 'Enter' || key === ' ') {
        if (this.focusId) this.activate(this.focusId)
      } else if (key === 'Escape') {
        this.profileAction('backup-import-dismiss')
      } else if (key === 'ArrowDown') {
        this.backupImportScrollBy(48)
      } else if (key === 'ArrowUp') {
        this.backupImportScrollBy(-48)
      } else if (key === 'PageDown') {
        this.backupImportScrollBy((this.backupImportGeom?.panel.height ?? 320) * 0.8)
      } else if (key === 'PageUp') {
        this.backupImportScrollBy(-(this.backupImportGeom?.panel.height ?? 320) * 0.8)
      } else if (key === 'Home') {
        this.backupImportScrollBy(-1e9)
      } else if (key === 'End') {
        this.backupImportScrollBy(1e9)
      }
      return
    }
    // #t207d 换源/模拟阅读弹窗展开(遮罩模态):Escape 关弹窗(遮罩/✕/取消同路);
    // Tab 循环弹窗控件;Enter/空格激活;方向键/PageUp/PageDown/Home/End 滚弹窗;其余键不透传。
    if (this.route === 'detail' && (this.detailSwitchLayout || this.detailSimulateLayout)) {
      const swDlg = Boolean(this.detailSwitchLayout)
      const dlgLayout = swDlg ? this.detailSwitchLayout : this.detailSimulateLayout
      if (key === 'Escape') {
        this.setFocus(null)
        if (swDlg) this.detailCloseSwitch()
        else this.detailCloseSimulate()
        return
      }
      const order = this.controls.filter((c) => c.focusable && c.region === 'dialog').map((c) => c.id)
      if (key === 'Tab') {
        if (order.length) {
          const dir = this.shiftHeld ? -1 : 1
          const idx = this.focusId ? order.indexOf(this.focusId) : -1
          let next: string
          if (idx === -1) next = dir === 1 ? order[0] : order[order.length - 1]
          else next = order[(idx + dir + order.length) % order.length]
          this.setFocus(next)
        }
        return
      }
      if (key === 'Enter' || key === ' ') {
        if (this.focusId) this.activate(this.focusId)
        return
      }
      const scrollDlg = (delta: number): void => {
        if (swDlg) this.detailSwitchScrollBy(delta)
        else this.detailSimulateScrollBy(delta)
      }
      const pageStep = (dlgLayout?.panel.height ?? 320) * 0.8
      if (key === 'ArrowDown') { scrollDlg(48); return }
      if (key === 'ArrowUp') { scrollDlg(-48); return }
      if (key === 'PageDown') { scrollDlg(pageStep); return }
      if (key === 'PageUp') { scrollDlg(-pageStep); return }
      if (key === 'Home') { scrollDlg(-1e9); return }
      if (key === 'End') { scrollDlg(1e9); return }
      return
    }
    // #t207b 文件 sheet 展开(遮罩模态):Escape 关 sheet(遮罩/✕ 同路);Tab 循环
    // sheet 控件;Enter/空格激活;方向键/PageUp/PageDown/Home/End 滚 sheet;其余键不透传。
    if (this.route === 'detail' && this.detailFilesOpen) {
      if (key === 'Escape') {
        this.setFocus(null)
        this.detailCloseFiles()
        return
      }
      const order = this.controls.filter((c) => c.focusable && c.region === 'dialog').map((c) => c.id)
      if (key === 'Tab') {
        if (order.length) {
          const dir = this.shiftHeld ? -1 : 1
          const idx = this.focusId ? order.indexOf(this.focusId) : -1
          let next: string
          if (idx === -1) next = dir === 1 ? order[0] : order[order.length - 1]
          else next = order[(idx + dir + order.length) % order.length]
          this.setFocus(next)
        }
        return
      }
      if (key === 'Enter' || key === ' ') {
        if (this.focusId) this.activate(this.focusId)
        return
      }
      const pageStep = (this.detailFilesLayout?.panel.height ?? 320) * 0.8
      if (key === 'ArrowDown') { this.detailFilesScrollBy(48); return }
      if (key === 'ArrowUp') { this.detailFilesScrollBy(-48); return }
      if (key === 'PageDown') { this.detailFilesScrollBy(pageStep); return }
      if (key === 'PageUp') { this.detailFilesScrollBy(-pageStep); return }
      if (key === 'Home') { this.detailFilesScrollBy(-1e9); return }
      if (key === 'End') { this.detailFilesScrollBy(1e9); return }
      return
    }
    // #t207a 详情「更多」菜单展开:Escape 关菜单(其余键走正常处理)。
    if (this.route === 'detail' && this.detailMoreOpen && key === 'Escape') {
      this.detailMoreOpen = false
      this.setFocus(null)
      this.geomDirty = true
      this.requestFrame()
      return
    }
    if (this.dialog) {
      // 焦点陷阱:Tab/Shift+Tab 只在对话框控件间循环(#t216b:confirm → extra → cancel)。
      const order = this.dialogFocusOrder()
      if (key === 'Tab') {
        const dir = this.shiftHeld ? -1 : 1
        const idx = this.focusId ? order.indexOf(this.focusId) : -1
        const next = order[(idx + dir + order.length * 2) % order.length]
        this.setFocus(next)
      } else if (key === 'Enter') {
        this.activate('dialog-confirm')
      } else if (key === 'Escape') {
        // #t216b:忙碌时不关(对齐旧确认框 closeConfirm 的 busy 守卫)。
        if (!this.dialog.busy) this.closeDialog()
      }
      return
    }
    const focusables = this.controls.filter((c) => c.focusable).map((c) => c.id)
    if (focusables.length === 0) return
    if (key === 'Tab') {
      const dir = this.shiftHeld ? -1 : 1
      const idx = this.focusId ? focusables.indexOf(this.focusId) : -1
      let next: string
      if (idx === -1) next = dir === 1 ? focusables[0] : focusables[focusables.length - 1]
      else next = focusables[(idx + dir + focusables.length) % focusables.length]
      this.setFocus(next)
    } else if (key === 'Enter' || key === ' ') {
      if (this.focusId) this.activate(this.focusId)
    } else if (key === 'ArrowDown') {
      this.scrollBy(48)
    } else if (key === 'ArrowUp') {
      this.scrollBy(-48)
    } else if (key === 'PageDown') {
      this.scrollBy((this.layout?.main.height ?? 0) * 0.8)
    } else if (key === 'PageUp') {
      this.scrollBy(-(this.layout?.main.height ?? 0) * 0.8)
    } else if (key === 'Home') {
      this.scrollOffset = 0
      this.requestFrame()
    } else if (key === 'End') {
      this.scrollOffset = this.maxScroll
      this.requestFrame()
    } else if (key === 'Escape') {
      // #t206b 工具菜单展开时 Escape 先关菜单(外部点击/Escape 两路关闭)。
      if (this.shelf?.toolsOpen) {
        this.shelfAction('toggle-tools')
      } else if (this.toast) {
        this.clearToast()
        this.requestFrame()
      }
    }
  }

  private clearToast(): void {
    this.toast = null
    if (this.toastTimer) {
      clearTimeout(this.toastTimer)
      this.toastTimer = null
    }
  }

  private setFocus(id: string | null): void {
    if (this.focusId === id) return
    this.focusId = id
    if (id) this.scrollFocusIntoView(id)
    this.requestFrame()
  }

  private scrollFocusIntoView(id: string): void {
    const c = this.controls.find((x) => x.id === id)
    const main = this.layout?.main
    if (!c || !main || c.region !== 'home') return
    // #t206c 修复:可视带须含 main.y(顶栏高度,与命中裁剪同口径)——旧实现
    // [off, off+main.height] 整体上移 55px、触发提前:点近折线按钮时
    // pointerdown 焦点滚动把按钮滚离按下点,pointerup 重判失配丢点击。
    const target = focusScrollTarget(c, main, this.scrollOffset)
    if (target === null) return
    this.scrollOffset = clamp(target, 0, this.maxScroll)
    this.requestFrame()
  }

  private scrollBy(delta: number): void {
    this.scrollOffset = clamp(this.scrollOffset + delta, 0, this.maxScroll)
    this.requestFrame()
  }

  private activate(id: string): void {
    const c = this.controls.find((x) => x.id === id)
    if (!c?.action) return
    try {
      c.action()
    } catch {
      // 回调异常隔离:不得打断壳层。
    }
  }

  private hitTest(x: number, y: number): Control | null {
    // 弹窗打开时背景控件不可点。
    const list = this.dialog ? this.controls.filter((c) => c.region === 'dialog') : this.controls
    // 命中层级与绘制层级一致:弹窗最上 → 固定区(顶栏/底栏)→ home 区(受 layout.main 视口矩形裁剪)。
    // 见 hitTestControls 纯函数(单测 seam);修正旧注释「逆序=内容→导航→顶栏」与实际(固定区恒在上)不符。
    return hitTestControls(list, this.layout?.main ?? null, this.scrollOffset, x, y)
  }

  // -- 动作绑定 -------------------------------------------------------------

  private navigate(view: GpuAppView): void {
    try {
      // #t206a:传入 shelf 时支持壳内路由切换(先切本地 route;无 shelf 旧行为仅回调)。
      if (this.options.shelf && (view === 'home' || view === 'shelf')) {
        this.setRoute(view)
      }
      // #t208a:传入 search 时搜索路由本地切换(同一壳同一画布);否则仅回调宿主。
      if (this.options.search && view === 'search') {
        this.setRoute(view)
      }
      // #t208b:传入 explore 时发现路由本地切换(同一壳同一画布);否则仅回调宿主。
      if (this.options.explore && view === 'explore') {
        this.setRoute(view)
      }
      // #t209a:传入 sources 时书源路由本地切换(同一壳同一画布);否则仅回调宿主。
      if (this.options.sources && view === 'sources') {
        this.setRoute(view)
      }
      // #t210a:传入 rss 时订阅路由本地切换(同一壳同一画布);否则仅回调宿主。
      if (this.options.rss && view === 'rss') {
        this.setRoute(view)
      }
      // #t211a:传入 profile 时阅读足迹路由本地切换(同一壳同一画布);否则仅回调宿主。
      if (this.options.profile && view === 'profile') {
        this.setRoute(view)
      }
      // #t211e:传入 storage 时存储路由本地切换(同一壳同一画布);否则仅回调宿主。
      if (this.options.storage && view === 'storage') {
        this.setRoute(view)
      }
      this.options.onNavigate(view)
    } catch {
      /* 隔离 */
    }
  }

  private homeAction(action: GpuHomeAction, bookId?: string): void {
    try {
      this.options.onHomeAction(action, bookId)
    } catch {
      /* 隔离 */
    }
  }

  // -- 绘制 ----------------------------------------------------------------

  draw(env: SceneEnv, _dtMs: number): void {
    if (this.destroyed) return
    this.ensureText(env)
    this.env = env
    // 宽屏(真实宽度 > 900)整体放大:布局按 1/zoom 的逻辑尺寸计算,再整体放大绘制。
    const zoom = env.width > 900 ? WIDE_UI_ZOOM : 1
    this.uiZoom = zoom
    if (this.webglText) this.webglText.glyphZoom = zoom
    if (this.domText) this.domText.glyphZoom = zoom
    const layout = computeGpuAppShellLayout(env.width / zoom, env.height / zoom, zoom !== 1 ? { navMode: 'side' } : undefined)
    const layoutChanged = !sameLayout(layout, this.layout)
    this.layout = layout
    // #t206a:shelf 路由 this.geom 恒 null(不建 home 几何),用 builtRoute 判定避免每帧重建。
    const needRebuild =
      this.geomDirty || layoutChanged || this.builtRoute !== this.route || (this.route === 'home' && !this.geom)
    if (needRebuild) {
      this.rebuildGeometry(layout)
      this.geomDirty = false
    }
    this.clampScroll()
    // 文字后端选择:正常页面用 DOM 文字(系统字体光栅);有弹层/对话框/toast 时整帧切回
    // WebGL 字形图集并隐藏 DOM 文字——DOM 文字层在画布之上,否则会盖住 WebGL 遮罩与面板。
    const useDomText = this.domText !== null && !this.hasTextOverlay()
    if (useDomText) {
      this.text = this.domText
      this.domText!.beginFrame()
    } else {
      this.domText?.clear()
      this.text = this.webglText
    }
    const d = env.draw
    d.rect(0, 0, env.width, env.height, rgba(THEME.paper), 1)
    if (zoom !== 1) d.pushTransform(mat3Scale(zoom, zoom))
    try {
      this.drawTopbar(env, layout)
      this.drawNav(env, layout)
      // 主区滚动内容文字只在 layout.main 内可见(与 d.pushClip(layout.main) 同口径)。
      if (useDomText) this.domText!.setClip(layout.main)
      if (this.route === 'detail') this.drawDetail(env, layout)
      else if (this.route === 'shelf' && this.shelf) this.drawShelf(env, layout)
      else if (this.route === 'search') this.drawSearch(env, layout)
      else if (this.route === 'explore') this.drawExplore(env, layout)
      else if (this.route === 'sources') this.drawSources(env, layout)
      else if (this.route === 'rss') this.drawRss(env, layout)
      else if (this.route === 'profile') this.drawProfile(env, layout)
      else if (this.route === 'storage') this.drawStorage(env, layout)
      else this.drawHome(env, layout)
      if (useDomText) this.domText!.setClip(null)
      // #t207b 文件 sheet 覆盖层(遮罩+面板+内容;详情路由内最后绘制,盖住正文)。
      if (this.route === 'detail' && this.detailFilesOpen && this.detailFilesLayout) this.drawFilesSheet(env, layout)
      // #t207d 换源/模拟阅读弹窗覆盖层(文件 sheet 之后绘制;两者同开时盖住 sheet)。
      if (this.route === 'detail' && this.detailSwitchLayout) this.drawSwitchSheet(env, layout)
      if (this.route === 'detail' && this.detailSimulateLayout) this.drawSimulateSheet(env, layout)
      this.drawToast(env, layout)
      this.drawDialog(env, layout)
      this.drawBookEdit(env, layout)
      // #t211b 笔记编辑弹窗(与书籍信息弹窗同层绘制;弹窗门控在方法内)。
      this.drawNoteEditor(env, layout)
      // #t211c 备份导入预览弹窗(与笔记编辑弹窗同层绘制;弹窗门控在方法内)。
      this.drawBackupImportPreview(env, layout)
      this.syncSemantic()
      // #t206b 原生输入字段同步(工具折展开/几何变化 → mount 层 setFields;key 去抖)。
      this.syncToolFields()
      // 文字批量提交必须在缩放变换栈内(emitTextured 用当前模型矩阵)。
      this.text?.flushQuads(env)
    } finally {
      if (zoom !== 1) d.popTransform()
    }
  }

  private clampScroll(): void {
    this.scrollOffset = clamp(this.scrollOffset, 0, this.maxScroll)
  }

  private rebuildGeometry(layout: GpuAppShellLayout): void {
    const text = this.text
    const controls: Control[] = []
    const home = this.home
    const cx = layout.homeContent.left
    const cw = layout.homeContent.width
    const g: HomeGeom = { contentHeight: 0, updateCards: [], stats: [], links: [] }
    const measure = text ? (t: string, s: number) => text.measure(t, s) : (_t: string, s: number) => s

    // -- 顶栏控件(t205a-fix2:computeGpuTopbar 纯函数 seam,drawTopbar 共用同一套 rect)----
    const topbar = computeGpuTopbar({
      width: layout.width,
      version: this.version,
      measure,
      title: this.route === 'shelf' ? '书库' : this.route === 'detail' ? '详情' : this.route === 'search' ? '搜索' : this.route === 'explore' ? '发现' : this.route === 'sources' ? '书源' : this.route === 'rss' ? '订阅' : undefined,
    })
    this.topbarGeom = topbar
    controls.push({
      id: 'shell-brand', role: 'button', name: this.brandTitle, focusable: true,
      rect: topbar.brand, region: 'topbar',
      action: () => this.navigate('home'),
    })
    // 右侧自右向左:刷新 44 → 版本胶囊 → 状态(≤240) → 搜索 44。
    controls.push({
      id: 'shell-refresh', role: 'button', name: '刷新', focusable: true,
      rect: topbar.refresh, region: 'topbar',
      action: () => {
        try {
          this.options.onRefresh?.()
        } catch {
          /* 隔离 */
        }
      },
    })
    controls.push({
      id: 'shell-status', role: this.status.alert ? 'alert' : 'status',
      name: this.status.text.trim() || '状态', focusable: false,
      rect: topbar.status,
      region: 'topbar', action: null,
    })
    controls.push({
      id: 'shell-search', role: 'button', name: '搜索', focusable: true,
      rect: topbar.search, region: 'topbar', action: () => this.navigate('search'),
    })

    // -- 导航控件 ------------------------------------------------------------
    if (layout.navMode === 'side') {
      NAV_ITEMS.forEach((item, i) => {
        controls.push({
          id: item.id, role: 'button', name: item.name, focusable: true,
          rect: { x: layout.nav.x + 12, y: layout.nav.y + 16 + i * 48, width: layout.nav.width - 24, height: 44 },
          region: 'nav',
          action: () => this.navigate(item.view),
          states: item.view === this.route ? { selected: true } : undefined,
        })
      })
    } else {
      const colW = layout.nav.width / NAV_ITEMS.length
      NAV_ITEMS.forEach((item, i) => {
        controls.push({
          id: item.id, role: 'button', name: item.name, focusable: true,
          rect: { x: layout.nav.x + i * colW, y: layout.nav.y, width: colW, height: layout.nav.height },
          region: 'nav',
          action: () => this.navigate(item.view),
          states: item.view === this.route ? { selected: true } : undefined,
        })
      })
    }

    // #t207a:详情路由——移除 home 专属顶栏控件(详情顶栏不画它们,避免不可见
    // 控件进语义树/命中),再独立构建详情几何。
    if (this.route === 'detail') {
      for (const id of ['shell-brand', 'shell-refresh', 'shell-status', 'shell-search']) {
        const i = controls.findIndex((c) => c.id === id)
        if (i >= 0) controls.splice(i, 1)
      }
      this.rebuildDetailGeometry(layout, controls, measure)
      return
    }

    // #t206a:书库路由——顶栏/导航控件已入 controls;书库几何独立构建,不建 home 几何。
    if (this.route === 'shelf' && this.shelf) {
      this.rebuildShelfGeometry(layout, controls, measure)
      return
    }

    // #t208a:搜索路由——顶栏/导航控件已入 controls;搜索几何独立构建,不建 home 几何。
    if (this.route === 'search') {
      this.rebuildSearchGeometry(layout, controls, measure)
      return
    }

    // #t208b:发现路由——顶栏/导航控件已入 controls;发现几何独立构建,不建 home 几何。
    if (this.route === 'explore') {
      this.rebuildExploreGeometry(layout, controls, measure)
      return
    }

    // #t209a:书源路由——顶栏/导航控件已入 controls;书源几何独立构建,不建 home 几何。
    if (this.route === 'sources') {
      this.rebuildSourcesGeometry(layout, controls, measure)
      return
    }

    // #t210a:RSS 路由——顶栏/导航控件已入 controls;订阅几何独立构建,不建 home 几何。
    if (this.route === 'rss') {
      this.rebuildRssGeometry(layout, controls, measure)
      return
    }

    // #t211a:阅读足迹路由——顶栏/导航控件已入 controls;足迹几何独立构建,不建 home 几何。
    if (this.route === 'profile') {
      this.rebuildProfileGeometry(layout, controls, measure)
      return
    }

    // #t211e:存储路由——顶栏/导航控件已入 controls;存储几何独立构建,不建 home 几何。
    if (this.route === 'storage') {
      this.rebuildStorageGeometry(layout, controls, measure)
      return
    }

    const addHome = (c: Omit<Control, 'region'>): void => {
      controls.push({ ...c, region: 'home' })
    }

    // -- 主页区 --------------------------------------------------------------
    if (home.phase === 'ready') {
      let y = layout.main.y + (layout.navMode === 'side' ? 24 : 16)
      g.kicker = { x: cx, y, width: cw, height: 14 }
      y += 14 + 10
      const lineH = layout.hero.titleLineHeight
      g.title1 = { x: cx, y, width: cw, height: lineH }
      g.title2 = { x: cx, y: y + lineH, width: cw, height: lineH }
      y += lineH * 2 + 18
      g.search = { x: cx, y, width: layout.hero.searchWidth, height: layout.hero.searchHeight }
      addHome({
        id: 'home-search', role: 'button', name: '搜书名、作者，或一句话找书', focusable: true,
        rect: g.search, action: () => this.navigate('search'),
      })
      y += g.search.height
      // 继续卡
      const cb = home.continueBook
      if (cb) {
        y += 18
        const cover = layout.continueCover
        const textBlockH = 13 + 4 + 26 + 4 + 16 + 6 + 5
        const cardH = Math.max(cover.height, textBlockH) + 32
        g.continueCard = { x: cx, y, width: cw, height: cardH }
        g.continueCover = { x: cx + 16, y: y + 16, width: cover.width, height: cover.height }
        const btnW = 53
        g.continueBtn = { x: cx + cw - 16 - btnW, y: y + (cardH - 36) / 2, width: btnW, height: 36 }
        const n = typeof cb.chapterIndex === 'number' ? cb.chapterIndex + 1 : null
        const pct = typeof cb.percent === 'number' ? clamp(Math.round(cb.percent), 0, 100) : 0
        addHome({
          id: 'home-continue', role: 'button',
          name: `接着读 ${cb.name}${n !== null ? `，第 ${n} 章` : ''}，已读 ${pct}%`,
          focusable: true, rect: g.continueCard,
          action: () => this.homeAction('continue', cb.id),
        })
        y += cardH
      }
      // 主区
      y += 26
      const sectionTop = y
      const cols = layout.homeColumns
      const leftX = cx
      const leftW = cols.leftWidth
      const rightX = cols.single ? cx : cx + leftW + cols.gap
      const rightW = cols.rightWidth
      g.updatesHeading = { x: leftX, y: sectionTop, width: leftW, height: 44 }
      const allLabel = `全部 ${home.shelfCount} 本`
      const allW = Math.ceil(measure(allLabel, 12)) + 20
      g.allBooks = { x: leftX + leftW - allW, y: sectionTop, width: allW, height: 44 }
      addHome({
        id: 'home-all-books', role: 'button', name: allLabel, focusable: true,
        rect: g.allBooks, action: () => this.homeAction('all-books'),
      })
      // 更新卡网格(最多 3 本)
      const uGap = layout.updates.gap
      const cardW = layout.updates.stretch
        ? (leftW - uGap * (layout.updates.columns - 1)) / layout.updates.columns
        : Math.min(150, (leftW - uGap * (layout.updates.columns - 1)) / layout.updates.columns)
      const coverH = Math.round((cardW * 4.1) / 3)
      const gridY = sectionTop + 44 + 8
      const updates = home.updates.slice(0, 3)
      updates.forEach((book, i) => {
        const bx = leftX + i * (cardW + uGap)
        const nameY = gridY + coverH + 6
        const subY = nameY + 17
        g.updateCards.push({
          card: { x: bx, y: gridY, width: cardW, height: coverH + 6 + 16 + 3 + 14 },
          cover: { x: bx, y: gridY, width: cardW, height: coverH },
          nameY,
          subY,
        })
        const label = homeUpdateLabel(book) || (book.updateLabel ?? '').trim() || '本地书'
        addHome({
          id: `home-book-${i}`, role: 'button', name: `${book.name}，${label}`, focusable: true,
          rect: g.updateCards[i].card, action: () => this.homeAction('book', book.id),
        })
      })
      const updatesBottom = updates.length > 0 ? gridY + coverH + 6 + 16 + 3 + 14 : sectionTop + 44
      // 统计卡 + 快捷链接(桌面右栏竖排;移动单列三列 grid)
      const stats = home.stats
      const statDefs: { id: string; label: string; value: string; note: string }[] = [
        { id: 'home-today', label: '今天', value: stats?.today ?? '…', note: stats ? stats.todayDelta : '正在统计' },
        { id: 'home-streak', label: '连续', value: stats?.streak ?? '…', note: stats ? stats.streakFootnote : '正在统计' },
        { id: 'home-total', label: '累计', value: stats?.total ?? '…', note: stats ? stats.totalFootnote : '正在统计' },
      ]
      let statsBottom = sectionTop
      if (cols.single) {
        const sy = updatesBottom + 18
        const gapS = 10
        const statW = (leftW - gapS * 2) / 3
        statDefs.forEach((s, i) => {
          const rect: SemanticRect = { x: leftX + i * (statW + gapS), y: sy, width: statW, height: 76 }
          g.stats.push({ ...s, rect, fit: null })
          addHome({
            id: s.id, role: 'button', name: `${s.label} ${s.value}`, focusable: true,
            rect, action: () => this.homeAction('stats'),
          })
        })
        statsBottom = sy + 76
      } else {
        statDefs.forEach((s, i) => {
          const rect: SemanticRect = { x: rightX, y: sectionTop + i * 88, width: rightW, height: 76 }
          g.stats.push({ ...s, rect, fit: null })
          addHome({
            id: s.id, role: 'button', name: `${s.label} ${s.value}`, focusable: true,
            rect, action: () => this.homeAction('stats'),
          })
        })
        statsBottom = sectionTop + 3 * 88 - 12
      }
      // 链接胶囊(自动排布,不溢出)
      const links = home.links
      const linkTexts: { id: string; segs: { text: string; color: string }[]; w: number }[] = [
        {
          id: 'home-link-rss',
          segs: [
            { text: '订阅 ', color: C.ink2 },
            { text: String(links.rssUnread), color: C.accent },
            { text: ' 篇未读', color: C.ink2 },
          ],
          w: 0,
        },
        {
          id: 'home-link-notes',
          segs: [
            { text: '笔记 ', color: C.ink2 },
            { text: String(links.notesCount), color: C.accent },
            { text: ' 条', color: C.ink2 },
          ],
          w: 0,
        },
        {
          id: 'home-link-sources',
          segs: [
            { text: '书源 ', color: C.ink2 },
            { text: String(links.sourcesCount), color: C.accent },
            { text: ' 个', color: C.ink2 },
          ],
          w: 0,
        },
      ]
      for (const lt of linkTexts) {
        lt.w = Math.ceil(lt.segs.reduce((acc, s) => acc + measure(s.text, 12), 0)) + 26
      }
      const linkActions: Record<string, GpuHomeAction> = {
        'home-link-rss': 'rss',
        'home-link-notes': 'notes',
        'home-link-sources': 'sources',
      }
      const pillGap = 10
      const pillH = 44
      const rowStart = cols.single ? leftX : rightX
      const rowW = cols.single ? leftW : rightW
      let px = rowStart
      let py = statsBottom + 18
      let linkRows = 1
      for (const lt of linkTexts) {
        if (px !== rowStart && px + lt.w > rowStart + rowW) {
          py += pillH + pillGap
          px = rowStart
          linkRows++
        }
        const rect: SemanticRect = { x: px, y: py, width: lt.w, height: pillH }
        g.links.push({ id: lt.id, segments: lt.segs, rect })
        addHome({
          id: lt.id, role: 'button', name: lt.segs.map((s) => s.text).join('').trim(), focusable: true,
          rect, action: () => this.homeAction(linkActions[lt.id]),
        })
        px += lt.w + pillGap
      }
      const linksBottom = py + pillH
      const sectionBottom = Math.max(updatesBottom, statsBottom, linksBottom)
      g.contentHeight = sectionBottom - layout.main.y + 24
      this.headingNodes = [
        {
          id: 'home-title', role: 'heading', name: `${home.greeting}，${home.readPrompt}`,
          rect: { x: cx, y: g.title1?.y ?? layout.main.y, width: cw, height: lineH * 2 },
        },
        {
          id: 'home-updates-heading', role: 'heading', name: '书架有更新',
          rect: g.updatesHeading ?? { x: cx, y: layout.main.y, width: cw, height: 20 },
        },
      ]
      void linkRows
    } else if (home.phase === 'loading') {
      // 骨架 + 状态文案(不闪空白)
      let y = layout.main.y + (layout.navMode === 'side' ? 24 : 16)
      g.skeleton = [
        { x: cx, y, width: Math.min(140, cw * 0.4), height: 12 },
        { x: cx, y: y + 26, width: Math.min(300, cw * 0.8), height: 30 },
        { x: cx, y: y + 64, width: Math.min(240, cw * 0.65), height: 30 },
        { x: cx, y: y + 112, width: layout.hero.searchWidth, height: layout.hero.searchHeight },
      ]
      const ty = y + 112 + layout.hero.searchHeight + 24
      g.loadingTextY = ty
      const textW = Math.ceil(measure('正在准备首页…', 13))
      g.stateCard = { x: cx + (cw - textW) / 2 - 16, y: ty - 8, width: textW + 32, height: 32 }
      addHome({
        id: 'home-loading', role: 'status', name: '正在准备首页…', focusable: false,
        rect: g.stateCard, action: null, states: { busy: true },
      })
      g.contentHeight = ty + 32 - layout.main.y + 24
      this.headingNodes = []
    } else {
      // empty / error:居中卡片
      const cardW = Math.min(420, cw)
      const cardH = 190
      const cardX = cx + (cw - cardW) / 2
      const cardY = layout.main.y + Math.max(24, (layout.main.height - cardH) / 2 - 20)
      g.stateCard = { x: cardX, y: cardY, width: cardW, height: cardH }
      g.stateTitleY = cardY + 28
      const isError = home.phase === 'error'
      const title = isError ? '首页加载失败' : '书架还是空的'
      const body = isError
        ? home.error?.trim() || '未知错误'
        : '先在『书源』导入书源，再去『搜索』找一本想读的书。'
      const bodyLines = wrapText(body, cardW - 32, 13, measure)
      g.stateBodyLines = bodyLines.slice(0, 4)
      g.stateBodyY = cardY + 62
      const actionLabel = isError ? '重试' : '去导入书源'
      const actionW = Math.ceil(measure(actionLabel, 13)) + 32
      g.stateAction = { x: cardX + (cardW - actionW) / 2, y: cardY + cardH - 44 - 20, width: actionW, height: 44 }
      addHome({
        id: isError ? 'home-error' : 'home-empty',
        role: isError ? 'alert' : 'status',
        name: title,
        focusable: false,
        rect: g.stateCard,
        action: null,
        states: isError ? { error: true } : undefined,
      })
      addHome({
        id: isError ? 'home-retry' : 'home-empty-sources',
        role: 'button', name: actionLabel, focusable: true,
        rect: g.stateAction,
        action: () => this.homeAction(isError ? 'retry' : 'empty-sources'),
      })
      g.contentHeight = cardY + cardH - layout.main.y + 24
      this.headingNodes = []
    }

    this.geom = g
    this.maxScroll = layout.maxScrollFor(g.contentHeight)
    this.scrollOffset = clamp(this.scrollOffset, 0, this.maxScroll)
    this.controls = controls
    this.builtRoute = this.route
  }

  // -------------------------------------------------------------------------
  // #t206a 书库:几何构建与绘制
  // -------------------------------------------------------------------------

  /** 封面阶段(实时):无 URL→error(立即回退);否则查缓存 imagePhase。 */
  private coverPhaseOf(id: string, url: string): ImagePhase {
    if (!url) return 'error'
    return imagePhase(this.env?.cache.get(`appshelf-cover:${id}:${url}`) ?? null)
  }

  private shelfAction(action: GpuShelfAction, payload?: string, bookId?: string): void {
    try {
      this.options.onShelfAction?.(action, payload, bookId)
    } catch {
      /* 隔离宿主回调异常 */
    }
  }

  /**
   * 书库几何:内容坐标(y 不减 scrollOffset)。视觉顺序:标题区→批处理条(选择态)
   * →bento(ready 且有内容)→工具栏(ready 且 total>0)→内容区;控件注册顺序=焦点顺序。
   */
  private rebuildShelfGeometry(
    layout: GpuAppShellLayout,
    controls: Control[],
    measure: (t: string, s: number) => number,
  ): void {
    const view = this.shelf
    if (!view) return
    const pad = layout.navMode === 'side' ? 28 : layout.compact ? 14 : 18
    const cw = Math.min(1040, Math.max(0, layout.main.width - pad * 2))
    const left = layout.main.x + Math.max(0, (layout.main.width - cw) / 2)
    const compact = layout.compact
    const single = layout.navMode !== 'side'
    const ready = view.phase === 'ready'
    const geomControls: Array<{ id: string; rect: SemanticRect }> = []
    const push = (
      id: string,
      role: SemanticRole,
      name: string,
      rect: SemanticRect,
      action: (() => void) | null,
      states?: SemanticStates,
    ): void => {
      controls.push({ id, role, name, focusable: role === 'button', rect, region: 'home', action, states })
      geomControls.push({ id, rect })
    }

    // -- 标题区 ---------------------------------------------------------------
    const headingFont = compact ? 26 : 32
    const headingH = Math.round(headingFont * 1.2)
    let y = layout.main.y + 24
    const titleTop = y
    const kickerRect: SemanticRect = { x: left, y, width: cw, height: 16 }
    y += 20
    const headingRect: SemanticRect = { x: left, y, width: cw, height: headingH }
    y += headingH + 4
    const countRect: SemanticRect = { x: left, y, width: cw, height: 18 }
    y += 24
    const selectAllLabel = view.selectedCount === view.books.length && view.books.length > 0 ? '取消全选' : '全选'
    const exitW = Math.max(88, Math.ceil(measure('退出管理', 13)) + 32)
    const selectAllW = Math.max(76, Math.ceil(measure(selectAllLabel, 13)) + 32)
    const manageW = Math.max(76, Math.ceil(measure('管理', 13)) + 32)
    // #t206b 「更多」入口:始终在标题区最右;管理态时左移给退出/全选让位
    const moreW = Math.max(76, Math.ceil(measure('更多', 13)) + 32)
    const rightW = view.selecting ? exitW + 10 + selectAllW + 10 + moreW : manageW + 10 + moreW
    const titleTextW = Math.max(80, cw - rightW - 12)
    let selectedCountRect: SemanticRect | null = null
    if (view.selecting) {
      selectedCountRect = { x: left, y, width: cw, height: 16 }
      y += 24
    }
    const titleBottom = Math.max(y, titleTop + 44)
    const btnY = titleTop + Math.max(0, (titleBottom - titleTop - 44) / 2)
    let manageRect: SemanticRect | null = null
    let exitRect: SemanticRect | null = null
    let selectAllRect: SemanticRect | null = null
    const moreRect: SemanticRect = { x: left + cw - moreW, y: btnY, width: moreW, height: 44 }
    if (view.selecting) {
      exitRect = { x: left + cw - moreW - 10 - exitW, y: btnY, width: exitW, height: 44 }
      selectAllRect = { x: left + cw - moreW - 10 - exitW - 10 - selectAllW, y: btnY, width: selectAllW, height: 44 }
    } else {
      manageRect = { x: left + cw - moreW - 10 - manageW, y: btnY, width: manageW, height: 44 }
    }

    // -- #t206b 工具菜单 / 书架工具折 -----------------------------------------
    // 输入框实时值以场景本地镜像为准(原生输入先落镜像;宿主 view 只在提交/复位
    // 时回传 URL 字段)。禁用判定/按钮可用性/菜单项一律读合并后的 tools。
    const toolsBase = resolveShelfTools(view)
    const tools = {
      ...toolsBase,
      importUrl: this.toolsInputs.importUrl,
      remoteListUrl: this.toolsInputs.remoteListUrl,
    }
    const BTN_H0 = 44
    const toolboxToggleRect: SemanticRect = {
      x: left,
      y: titleBottom + 12,
      width: Math.max(112, Math.ceil(measure('书架工具', 13)) + 32),
      height: BTN_H0,
    }
    // 工具折开关行之后 y 推进(标题区→工具折→批处理条/内容区)
    y = toolboxToggleRect.y + BTN_H0 + 12

    // 工具菜单:面板右对齐「更多」下方;菜单项注册在注册区最后(命中最上)
    let menuGeom: ShelfToolMenuGeom | null = null
    if (tools.toolsOpen) {
      const ITEM_H = BTN_H0
      let itemW = 148
      for (const it of SHELF_TOOL_MENU_ITEMS) itemW = Math.max(itemW, Math.ceil(measure(it.label, 13)) + 48)
      const panelW = Math.min(itemW, cw)
      const panelH = SHELF_TOOL_MENU_ITEMS.length * ITEM_H + 12
      const panelX = Math.max(left, moreRect.x + moreRect.width - panelW)
      const panel: SemanticRect = { x: panelX, y: moreRect.y + moreRect.height + 6, width: panelW, height: panelH }
      menuGeom = {
        panel,
        items: SHELF_TOOL_MENU_ITEMS.map((it, i) => ({
          id: it.id,
          label: it.label,
          rect: { x: panel.x + 6, y: panel.y + 6 + i * ITEM_H, width: panelW - 12, height: ITEM_H },
        })),
      }
    }

    // 工具折面板:两节(书架迁移/更多导入)+ 网址行 + 远程行 + 消息行
    let toolboxGeom: ShelfToolboxGeom | null = null
    // #t206c 两个可折叠子块几何(只在工具折打开且子块展开时非 null;注册/绘制/焦点迁移共用)。
    let rulesGeom: ShelfRulesBlockGeom | null = null
    let groupsGeom: ShelfGroupsBlockGeom | null = null
    if (tools.toolboxOpen) {
      const PAD = 12
      const innerW = cw - PAD * 2
      const labels: ShelfToolboxGeom['labels'] = []
      const buttons: ShelfToolboxButtonGeom[] = []
      const messages: ShelfToolboxMessageGeom[] = []
      let py = y + PAD
      const nextRow = (h: number): void => {
        py += h + 8
      }
      const label = (t: string): void => {
        labels.push({ text: t, rect: { x: left + PAD, y: py, width: innerW, height: 14 }, size: 11 })
        nextRow(14)
      }
      const buttonRow = (defs: Array<{ id: string; label: string; action: GpuShelfAction }>): void => {
        let cx = left + PAD
        let rowH = BTN_H0
        for (const d of defs) {
          const w = Math.max(112, Math.ceil(measure(d.label, 13)) + 32)
          if (cx > left + PAD && cx + w > left + cw - PAD) {
            cx = left + PAD
            py += rowH + 8
            rowH = BTN_H0
          }
          buttons.push({
            id: `shelf-tool-${d.id}`,
            label: d.label,
            rect: { x: cx, y: py, width: w, height: BTN_H0 },
            action: d.action,
            disabled: isShelfToolButtonDisabled(d.action, tools),
          })
          cx += w + 8
        }
        py += rowH
      }
      // #t206c 流式行:checkbox/小按钮从左往右排,超宽换行;返回与入参同序的 {id, rect}。
      // check 宽 = 16 方框 + 4 距 + 文本 + 10 边距;btn 默认宽 = max(56, 文本(12px) + 24)。
      const flowCtls = (
        defs: Array<{ id: string; label: string; kind: 'check' | 'btn'; w?: number }>,
        h: number,
      ): Array<{ id: string; rect: SemanticRect }> => {
        const out: Array<{ id: string; rect: SemanticRect }> = []
        let cx = left + PAD
        let rowH = 0
        for (const d of defs) {
          const w =
            d.w ??
            (d.kind === 'check'
              ? 16 + 4 + Math.ceil(measure(d.label, 12)) + 10
              : Math.max(56, Math.ceil(measure(d.label, 12)) + 24))
          if (cx > left + PAD && cx + w > left + cw - PAD) {
            cx = left + PAD
            py += rowH + 8
            rowH = 0
          }
          out.push({ id: d.id, rect: { x: cx, y: py, width: w, height: h } })
          cx += w + 8
          rowH = Math.max(rowH, h)
        }
        py += rowH
        return out
      }
      // 节一:书架迁移(导入书目/导出兼容版/导出全量版;id 见卡 §交付2)
      label('书架迁移')
      buttonRow([
        { id: 'import-meta', label: '导入书目', action: SHELF_TOOL_ACTIONS.importMeta },
        { id: 'export-legado', label: '导出兼容版', action: SHELF_TOOL_ACTIONS.exportLegado },
        { id: 'export-full', label: '导出全量版', action: SHELF_TOOL_ACTIONS.exportFull },
      ])
      if (tools.transferStatus) {
        messages.push({
          id: 'shelf-tool-transfer-status',
          role: 'status',
          text: tools.transferStatus,
          rect: { x: left + PAD, y: py, width: innerW, height: 14 },
          size: 11,
        })
        nextRow(14)
      }
      // 节二:更多导入
      label('更多导入')
      buttonRow([{ id: 'import-folder', label: '导入文件夹', action: SHELF_TOOL_ACTIONS.importFolder }])
      // 网址行:按钮 + 原生输入
      const urlBtnW = Math.max(104, Math.ceil(measure('网址加书', 13)) + 32)
      buttons.push({
        id: 'shelf-tool-add-url',
        label: '网址加书',
        rect: { x: left + PAD, y: py, width: urlBtnW, height: BTN_H0 },
        action: SHELF_TOOL_ACTIONS.addUrl,
        disabled: isShelfToolButtonDisabled(SHELF_TOOL_ACTIONS.addUrl, tools),
      })
      const urlField: SemanticRect = {
        x: left + PAD + urlBtnW + 10,
        y: py,
        width: Math.max(120, innerW - urlBtnW - 10),
        height: BTN_H0,
      }
      nextRow(BTN_H0)
      // 远程行:按钮 + 原生输入(按钮 id 按卡:shelf-tool-remote-list)
      const remoteBtnW = Math.max(128, Math.ceil(measure('导入远程书单', 13)) + 32)
      buttons.push({
        id: 'shelf-tool-remote-list',
        label: '导入远程书单',
        rect: { x: left + PAD, y: py, width: remoteBtnW, height: BTN_H0 },
        action: SHELF_TOOL_ACTIONS.importRemoteList,
        disabled: isShelfToolButtonDisabled(SHELF_TOOL_ACTIONS.importRemoteList, tools),
      })
      const remoteField: SemanticRect = {
        x: left + PAD + remoteBtnW + 10,
        y: py,
        width: Math.max(120, innerW - remoteBtnW - 10),
        height: BTN_H0,
      }
      nextRow(BTN_H0)
      // 消息区:远程信息/错误(≤4 行)、本地导入信息/错误(≤4 行)
      const pushMessage = (id: string, role: 'status' | 'alert', text: string): void => {
        if (!text.trim()) return
        messages.push({ id, role, text, rect: { x: left + PAD, y: py, width: innerW, height: 14 }, size: 11 })
        nextRow(14)
      }
      const pushErrorList = (id: string, list: readonly string[]): void => {
        if (list.length === 0) return
        const shown = list.slice(0, 4)
        const extra = list.length - shown.length
        pushMessage(id, 'alert', extra > 0 ? [...shown, `…另有 ${extra} 条`].join('；') : shown.join('；'))
      }
      pushMessage('shelf-tool-remote-message', 'status', tools.remoteMessage ?? '')
      pushErrorList('shelf-tool-remote-errors', tools.remoteErrors ?? [])
      pushMessage('shelf-tool-local-message', 'status', tools.localImportMessage ?? '')
      pushErrorList('shelf-tool-local-errors', tools.localImportErrors ?? [])

      // -- #t206c 子块一:TXT 目录规则(开关 + 可折叠内容;草稿/示例/预览/通知读场景镜像) ----
      // 宿主拥有持久值与校验;场景只镜像展示 + 乐观编辑(add/remove/move/toggle/test)。
      const rulesOpen = view.txtRulesOpen === true
      const rulesToggleY = py
      const rulesToggleW = Math.max(120, Math.ceil(measure('TXT 目录规则', 13)) + 32 + 16)
      const rulesToggleRect: SemanticRect = { x: left + PAD, y: rulesToggleY, width: rulesToggleW, height: 36 }
      py += 36 + 8
      let rulesContent: ShelfRulesContentGeom | null = null
      if (rulesOpen) {
        const mirror = this.rulesMirror
        const draft = mirror.draft
        // 说明行(旧 DOM 文案:导入 TXT 时按顺序匹配行;内置的「第X章/卷」仍然生效。)
        const descRect: SemanticRect = { x: left + PAD, y: py, width: innerW, height: 14 }
        nextRow(14)
        // 示例 textarea(4 行 ≈ 76px;原生字段,占位文案沿旧 DOM)
        const sampleField: SemanticRect = { x: left + PAD, y: py, width: innerW, height: 76 }
        nextRow(76)
        // 规则行:上行 name/pattern/flags 三字段,下行 启用 + 上移/下移 + 删除
        const rows: ShelfRuleRowGeom[] = []
        const flagsW = 48
        const nameW = Math.max(84, Math.round((innerW - flagsW - 16) * 0.45))
        const patternW = Math.max(80, innerW - nameW - flagsW - 16)
        for (let i = 0; i < draft.length; i++) {
          const rule = draft[i]!
          const nameField: SemanticRect = { x: left + PAD, y: py, width: nameW, height: 40 }
          const patternField: SemanticRect = { x: left + PAD + nameW + 8, y: py, width: patternW, height: 40 }
          const flagsField: SemanticRect = { x: left + PAD + nameW + patternW + 16, y: py, width: flagsW, height: 40 }
          nextRow(40)
          const ctls = flowCtls(
            [
              { id: `shelf-txt-rule-${rule.id}-enabled`, label: '启用', kind: 'check' },
              { id: `shelf-txt-rule-${rule.id}-up`, label: '↑', kind: 'btn', w: 40 },
              { id: `shelf-txt-rule-${rule.id}-down`, label: '↓', kind: 'btn', w: 40 },
              { id: `shelf-txt-rule-${rule.id}-remove`, label: '删除', kind: 'btn' },
            ],
            32,
          )
          rows.push({
            ruleId: rule.id,
            index: i,
            nameField,
            patternField,
            flagsField,
            enabled: { id: ctls[0]!.id, label: '启用', rect: ctls[0]!.rect, checked: rule.enabled },
            up: { id: ctls[1]!.id, rect: ctls[1]!.rect, disabled: i === 0 },
            down: { id: ctls[2]!.id, rect: ctls[2]!.rect, disabled: i === draft.length - 1 },
            remove: { id: ctls[3]!.id, rect: ctls[3]!.rect },
          })
        }
        // 动作行:加规则(满 20 禁用)/试切(示例空禁用)/保存规则(busy 禁用)
        const act = flowCtls(
          [
            { id: 'shelf-txt-rule-add', label: '加规则', kind: 'btn', w: Math.max(88, Math.ceil(measure('加规则', 13)) + 32) },
            { id: 'shelf-txt-rule-test', label: '试切', kind: 'btn', w: Math.max(88, Math.ceil(measure('试切', 13)) + 32) },
            { id: 'shelf-txt-rule-save', label: '保存规则', kind: 'btn', w: Math.max(104, Math.ceil(measure('保存规则', 13)) + 32) },
          ],
          BTN_H0,
        )
        // 通知(校验失败/满上限/保存成功;旧 DOM muted 行)
        let noticeGeom: ShelfRulesContentGeom['notice'] = null
        if (mirror.notice.trim()) {
          noticeGeom = { id: 'shelf-txt-rules-notice', text: mirror.notice, rect: { x: left + PAD, y: py, width: innerW, height: 14 }, size: 11 }
          nextRow(14)
        }
        // 试切预览:error 一行;否则「会切出 N 个标题:」+ 标题行(命中标签:内置/规则 n)
        let previewGeom: ShelfRulesContentGeom['preview'] = null
        const pv = mirror.preview
        if (pv && pv.error) {
          previewGeom = { id: 'shelf-txt-rules-preview', error: pv.error, rect: { x: left + PAD, y: py, width: innerW, height: 14 }, size: 11 }
          nextRow(14)
        } else if (pv) {
          const lines = pv.titles.map((title, i) => ({
            title,
            tag: pv.matchedRules[i] === 0 ? '内置' : `规则 ${pv.matchedRules[i]}`,
          }))
          previewGeom = {
            id: 'shelf-txt-rules-preview',
            header: `会切出 ${pv.titles.length} 个标题：`,
            lines,
            rect: { x: left + PAD, y: py, width: innerW, height: (lines.length + 1) * 16 },
            size: 11,
          }
          nextRow((lines.length + 1) * 16)
        }
        rulesContent = {
          container: { x: left + PAD, y: rulesToggleY, width: innerW, height: py - rulesToggleY },
          desc: { text: '导入 TXT 时按顺序匹配行；内置的「第X章/卷」仍然生效。', rect: descRect, size: 11 },
          sampleField,
          rows,
          addBtn: { id: act[0]!.id, label: '加规则', rect: act[0]!.rect, disabled: !canAddTxtRule(draft) },
          testBtn: { id: act[1]!.id, label: '试切', rect: act[1]!.rect, disabled: !canTestTxtRules(mirror.sample) },
          saveBtn: { id: act[2]!.id, label: '保存规则', rect: act[2]!.rect, disabled: view.txtRuleBusy === true },
          notice: noticeGeom,
          preview: previewGeom,
        }
      }
      rulesGeom = {
        toggle: { id: 'shelf-txt-rules-toggle', label: 'TXT 目录规则', rect: rulesToggleRect, expanded: rulesOpen },
        content: rulesContent,
      }

      // -- #t206c 子块二:分组管理(开关 + 可折叠内容;行值读场景镜像 groupMirror) ----------
      const groupsOpen = view.groupManagerOpen === true
      const groupsToggleY = py
      const groupsToggleW = Math.max(104, Math.ceil(measure('分组管理', 13)) + 32 + 16)
      const groupsToggleRect: SemanticRect = { x: left + PAD, y: groupsToggleY, width: groupsToggleW, height: 36 }
      py += 36 + 8
      let groupsContent: ShelfGroupsContentGeom | null = null
      if (groupsOpen) {
        const rowsMirror = this.groupMirror.rows
        const gRows: ShelfGroupRowGeom[] = []
        for (let i = 0; i < rowsMirror.length; i++) {
          const row = rowsMirror[i]!
          const saveW = Math.max(72, Math.ceil(measure('保存', 13)) + 32)
          const nameField: SemanticRect = { x: left + PAD, y: py, width: Math.max(96, innerW - saveW - 8), height: 40 }
          const saveRect: SemanticRect = { x: left + PAD + innerW - saveW, y: py, width: saveW, height: 40 }
          nextRow(40)
          const ctls = flowCtls(
            [
              { id: `shelf-group-norefresh-${row.id}`, label: '禁刷', kind: 'check' },
              { id: `shelf-group-readonly-${row.id}`, label: '只更新已读', kind: 'check' },
              { id: `shelf-group-up-${row.id}`, label: '↑', kind: 'btn', w: 40 },
              { id: `shelf-group-down-${row.id}`, label: '↓', kind: 'btn', w: 40 },
              { id: `shelf-group-remove-${row.id}`, label: '删除', kind: 'btn' },
            ],
            32,
          )
          gRows.push({
            rowId: row.id,
            index: i,
            nameField,
            nameAria: `分组名 ${row.name}`,
            noRefresh: { id: ctls[0]!.id, label: '禁刷', rect: ctls[0]!.rect, checked: row.noRefresh },
            readOnly: { id: ctls[1]!.id, label: '只更新已读', rect: ctls[1]!.rect, checked: row.readOnly },
            save: { id: `shelf-group-save-${row.id}`, rect: saveRect },
            up: { id: ctls[2]!.id, rect: ctls[2]!.rect, disabled: i === 0 },
            down: { id: ctls[3]!.id, rect: ctls[3]!.rect, disabled: i === rowsMirror.length - 1 },
            remove: { id: ctls[4]!.id, rect: ctls[4]!.rect },
          })
        }
        // 新分组行:名称字段 + 新建按钮(空名禁用;Enter 同效)
        const createW = Math.max(104, Math.ceil(measure('新建分组', 13)) + 32)
        const newNameField: SemanticRect = { x: left + PAD, y: py, width: Math.max(96, innerW - createW - 8), height: 40 }
        const createRect: SemanticRect = { x: left + PAD + innerW - createW, y: py, width: createW, height: 40 }
        nextRow(40)
        // 通知(新建/保存/删除/排序;宿主经 view.groupNotice 回传)
        let gNoticeGeom: ShelfGroupsContentGeom['notice'] = null
        const gNotice = (view.groupNotice ?? '').trim()
        if (gNotice) {
          gNoticeGeom = { id: 'shelf-group-notice', text: gNotice, rect: { x: left + PAD, y: py, width: innerW, height: 14 }, size: 11 }
          nextRow(14)
        }
        // 页脚提示(旧 DOM 文案)
        const footerRect: SemanticRect = { x: left + PAD, y: py, width: innerW, height: 14 }
        nextRow(14)
        groupsContent = {
          container: { x: left + PAD, y: groupsToggleY, width: innerW, height: py - groupsToggleY },
          rows: gRows,
          newNameField,
          createBtn: { id: 'shelf-group-create', label: '新建分组', rect: createRect, disabled: !canCreateGroup(this.groupNewName) },
          notice: gNoticeGeom,
          footer: { text: '「只更新已读」只跳过从没打开过的书；禁刷分组整组跳过。', rect: footerRect, size: 11 },
        }
      }
      groupsGeom = {
        toggle: { id: 'shelf-group-manager-toggle', label: '分组管理', rect: groupsToggleRect, expanded: groupsOpen },
        content: groupsContent,
      }

      const panelH = py + PAD - y
      toolboxGeom = {
        panel: { x: left, y, width: cw, height: panelH },
        labels,
        buttons,
        fields: { url: urlField, remote: remoteField },
        messages,
        rules: rulesGeom,
        groups: groupsGeom,
      }
      // 面板底部推进;内容区起点随之下移
      y += panelH + 12
    }

    // -- 换行排布助手(工具栏/批处理条共用) ------------------------------------
    const BTN_H = 44
    const wrap = (startY: number, widths: number[]): Array<{ x: number; y: number; w: number }> => {
      const out: Array<{ x: number; y: number; w: number }> = []
      let cx = left
      let cy = startY
      for (const w of widths) {
        if (cx > left && cx + w > left + cw) {
          cx = left
          cy += BTN_H + 10
        }
        out.push({ x: cx, y: cy, w })
        cx += w + 10
      }
      return out
    }

    // -- 批处理条(选择态;标题区与内容区之间) ---------------------------------
    // #t206d 顺序照旧 DOM batch-actions:置顶/取消置顶/更新目录/书籍信息/复制信息/移出书架;
    // 复制信息仅恰好 1 本且非紧凑显示(isBatchButtonVisible),其余常显。
    const BATCH_DEFS: Array<{ id: string; label: string; act: GpuShelfAction; danger: boolean }> = [
      { id: 'shelf-batch-pin', label: '置顶', act: 'batch-pin', danger: false },
      { id: 'shelf-batch-unpin', label: '取消置顶', act: 'batch-unpin', danger: false },
      { id: 'shelf-batch-toc', label: '更新目录', act: 'batch-toc', danger: false },
      { id: 'shelf-book-edit', label: '书籍信息', act: 'batch-edit', danger: false },
      { id: 'shelf-book-copy', label: '复制信息', act: 'batch-copy', danger: false },
      { id: 'shelf-batch-remove', label: '移出书架', act: 'batch-remove', danger: true },
    ]
    let batch: ShelfGeomData['batch'] = null
    let batchInput: ShelfGeomData['batchInput'] = null
    if (view.selecting) {
      // #t206d 首行(旧 DOM mo-batch-top):设分组输入框 + 「设分组」按钮;输入框占剩余宽。
      const groupLabel = '设分组'
      const groupW = Math.max(88, Math.ceil(measure(groupLabel, 13)) + 32)
      const inputW = Math.max(120, cw - groupW - 10)
      batchInput = {
        input: { x: left, y, width: inputW, height: BTN_H },
        group: { x: left + inputW + 10, y, width: groupW, height: BTN_H },
      }
      y += BTN_H + 12
      // 动作行:按显隐规则过滤后排布(复制信息随选中数/紧凑态显隐)。
      const visibleDefs = BATCH_DEFS.filter((b) =>
        isBatchButtonVisible(b.id, { selectedCount: view.selectedCount, compact }))
      const placed = wrap(y, visibleDefs.map((b) => Math.max(88, Math.ceil(measure(b.label, 13)) + 32)))
      batch = placed.map((p, i) => {
        const def = visibleDefs[i]!
        return { id: def.id, label: def.label, rect: { x: p.x, y: p.y, width: p.w, height: BTN_H }, danger: def.danger }
      })
      const last = placed[placed.length - 1]!
      y = last.y + BTN_H + 16
    }

    // -- bento(ready 且 books 非空或存在 continueBook) -------------------------
    let bento: ShelfGeomData['bento'] = null
    const showBento = ready && (view.books.length > 0 || !!view.continueBook)
    if (showBento) {
      const coverW = compact ? 60 : 80
      const coverH = compact ? 84 : 112
      const contH = single ? 132 : 160
      const cb = view.continueBook
      const contCard: SemanticRect = { x: left, y, width: single ? cw : Math.max(200, cw - Math.min(300, Math.max(200, Math.round(cw * 0.3))) - 20), height: contH }
      const statsW = Math.min(300, Math.max(200, Math.round(cw * 0.3)))
      const statsRect: SemanticRect = single
        ? { x: left, y: y + contH + 12, width: cw, height: 64 }
        : { x: left + cw - statsW, y, width: statsW, height: contH }
      const covX = contCard.x + (single ? 14 : 16)
      const continueCoverRect: SemanticRect | null = cb
        ? { x: covX, y: contCard.y + (contH - coverH) / 2, width: coverW, height: coverH }
        : null
      const continueBtnRect: SemanticRect | null = cb
        ? { x: contCard.x + contCard.width - 16 - 64, y: contCard.y + (contH - 36) / 2, width: 64, height: 36 }
        : null
      if (single) y += contH + 12 + 64 + 12
      else y += contH + 12
      // 在读 minis(至多 4)+ 全部书籍
      const MINI_W = 76
      const MINI_H = 72
      const minisData = view.inProgress.slice(0, 4)
      const rowAvail = single ? cw : contCard.width
      const allBooksW = Math.max(88, Math.ceil(measure('全部书籍', 12)) + 32)
      let allBooksRect: SemanticRect | null = null
      const minis: Array<{ id: string; rect: SemanticRect; cover: SemanticRect | null }> = []
      if (minisData.length === 0) {
        allBooksRect = { x: left + rowAvail - allBooksW, y, width: allBooksW, height: 44 }
        y += 44 + 16
      } else {
        const minisRowW = minisData.length * MINI_W + (minisData.length - 1) * 10
        const sameRow = minisRowW + 10 + allBooksW <= rowAvail
        minisData.forEach((m, i) => {
          const mx = left + i * (MINI_W + 10)
          minis.push({
            id: `shelf-mini-${m.id}`,
            rect: { x: mx, y, width: MINI_W, height: MINI_H },
            cover: { x: mx + (MINI_W - 36) / 2, y: y + 4, width: 36, height: 48 },
          })
        })
        if (sameRow) {
          allBooksRect = { x: left + rowAvail - allBooksW, y: y + (MINI_H - 44) / 2, width: allBooksW, height: 44 }
          y += MINI_H + 16
        } else {
          y += MINI_H + 10
          allBooksRect = { x: left + rowAvail - allBooksW, y, width: allBooksW, height: 44 }
          y += 44 + 16
        }
      }
      bento = {
        continueCard: cb ? contCard : null,
        continueEmpty: cb ? null : contCard,
        continueCover: continueCoverRect,
        continueBtn: continueBtnRect,
        minis,
        allBooks: allBooksRect,
        stats: statsRect,
      }
    }

    // -- 工具栏(ready 且原始 total>0;即使筛选结果为空) ------------------------
    let toolbarRects: ShelfGeomData['toolbar'] = null
    if (ready && view.total > 0) {
      const sortLabel = `排序 · ${view.sortLabel}`
      const groupLabel = `分组 · ${view.groupLabel}`
      const extraW = [
        Math.max(100, Math.ceil(measure(sortLabel, 12)) + 30),
        Math.max(100, Math.ceil(measure(groupLabel, 12)) + 30),
        Math.max(100, Math.ceil(measure(view.skinLabel, 12)) + 30),
      ]
      const widths = [...view.tabs.map((t) => Math.max(76, Math.ceil(measure(`${t.label} ${t.count}`, 12)) + 28)), ...extraW]
      const placed = wrap(y, widths)
      const tabs = view.tabs.map((t, i) => ({
        id: `shelf-state-${t.id}`,
        rect: { x: placed[i]!.x, y: placed[i]!.y, width: placed[i]!.w, height: BTN_H },
      }))
      const base = view.tabs.length
      toolbarRects = {
        tabs,
        sort: { x: placed[base]!.x, y: placed[base]!.y, width: placed[base]!.w, height: BTN_H },
        group: { x: placed[base + 1]!.x, y: placed[base + 1]!.y, width: placed[base + 1]!.w, height: BTN_H },
        skin: { x: placed[base + 2]!.x, y: placed[base + 2]!.y, width: placed[base + 2]!.w, height: BTN_H },
      }
      const last = placed[placed.length - 1]!
      y = last.y + BTN_H + 16
    }

    // -- 内容区 ----------------------------------------------------------------
    let stateInfo: ShelfGeomData['state'] = null
    const cardsGeom: ShelfCardGeom[] = []
    let contentBottom: number
    if (view.phase === 'loading') {
      const textY = layout.main.y + Math.max(0, (layout.main.height - 20) / 2)
      stateInfo = {
        kind: 'loading',
        card: null,
        title: { x: left, y: textY, width: cw, height: 20 },
        body: null,
        action: null,
      }
      contentBottom = layout.main.y + layout.main.height
    } else if (view.phase === 'error' || view.phase === 'empty' || view.books.length === 0) {
      const kind: 'error' | 'empty' | 'nomatch' =
        view.phase === 'error' ? 'error' : view.phase === 'empty' ? 'empty' : 'nomatch'
      const cardW = Math.min(420, cw)
      const cardX = left + (cw - cardW) / 2
      const cardH = kind === 'empty' ? 168 : 148
      const cardY = layout.main.y + Math.max(24, (layout.main.height - cardH) / 2)
      const card: SemanticRect = { x: cardX, y: cardY, width: cardW, height: cardH }
      const btnLabel = kind === 'error' ? '重试' : kind === 'empty' ? '去导入书源' : '清除筛选'
      const btnW = Math.max(112, Math.ceil(measure(btnLabel, 13)) + 40)
      const action: SemanticRect = { x: cardX + (cardW - btnW) / 2, y: cardY + cardH - 20 - 44, width: btnW, height: 44 }
      if (kind === 'error') {
        stateInfo = { kind, card, title: { x: cardX + 16, y: cardY + 28, width: cardW - 32, height: 40 }, body: null, action }
      } else if (kind === 'empty') {
        stateInfo = {
          kind,
          card,
          title: { x: cardX + 16, y: cardY + 30, width: cardW - 32, height: 24 },
          body: { x: cardX + 16, y: cardY + 62, width: cardW - 32, height: 18 },
          action,
        }
      } else {
        stateInfo = { kind, card, title: { x: cardX + 16, y: cardY + 36, width: cardW - 32, height: 20 }, body: null, action }
      }
      contentBottom = layout.main.y + layout.main.height
    } else {
      if (view.skin === 'grid') {
        const gapCol = compact ? 12 : 18
        const gapRow = compact ? 14 : 22
        const cols = Math.max(1, Math.floor((cw + gapCol) / (132 + gapCol)))
        const cardW = (cw - (cols - 1) * gapCol) / cols
        const coverH = Math.round(cardW * 1.5)
        const cardH = coverH + 101
        view.books.forEach((b, i) => {
          const col = i % cols
          const row = Math.floor(i / cols)
          const rx = left + col * (cardW + gapCol)
          const ry = y + row * (cardH + gapRow)
          cardsGeom.push({
            id: b.id,
            url: (b.coverUrl ?? '').trim(),
            rect: { x: rx, y: ry, width: cardW, height: cardH },
            cover: { x: rx, y: ry, width: cardW, height: coverH },
          })
        })
        const rows = Math.max(1, Math.ceil(view.books.length / cols))
        contentBottom = y + rows * (cardH + gapRow) - gapRow
      } else {
        const rowH = 76
        view.books.forEach((b, i) => {
          const ry = y + i * rowH
          cardsGeom.push({
            id: b.id,
            url: (b.coverUrl ?? '').trim(),
            rect: { x: left, y: ry, width: cw, height: rowH },
            cover: { x: left + 8, y: ry + 9, width: 44, height: 58 },
          })
        })
        contentBottom = y + Math.max(1, view.books.length) * rowH
      }
    }
    const contentHeight = contentBottom - layout.main.y + 24

    // -- 控件注册(焦点顺序:标题区→tabs/sort/group/skin→批处理→bento→卡片) -----
    push('shelf-kicker', 'status', view.todayLabel, { ...kickerRect, width: titleTextW }, null)
    push('shelf-title', 'heading', '我的书架', { ...headingRect, width: titleTextW }, null)
    push('shelf-count', 'status', `${view.total} 本 · ${view.readingCount} 本在读`, { ...countRect, width: titleTextW }, null)
    if (selectedCountRect) push('shelf-selected-count', 'status', `已选 ${view.selectedCount} 本`, selectedCountRect, null)
    if (manageRect) push('shelf-manage', 'button', '管理', manageRect, () => this.shelfAction('enter-select'))
    if (exitRect) push('shelf-exit-select', 'button', '退出管理', exitRect, () => this.shelfAction('exit-select'))
    if (selectAllRect) push('shelf-select-all', 'button', selectAllLabel, selectAllRect, () => this.shelfAction('select-all'))
    // #t206b 「更多」入口 + 书架工具折开关(菜单项注册在状态区之后,命中最上)
    push('shelf-tools-toggle', 'button', '更多', moreRect, () => this.shelfAction('toggle-tools'), tools.toolsOpen ? { expanded: true } : undefined)
    push('shelf-toolbox-toggle', 'button', '书架工具', toolboxToggleRect, () => this.shelfAction('toggle-toolbox'), tools.toolboxOpen ? { expanded: true } : undefined)
    if (toolboxGeom) {
      for (const b of toolboxGeom.buttons) {
        const action = b.action
        push(
          b.id,
          'button',
          b.label,
          b.rect,
          b.disabled || action === null ? null : () => this.shelfAction(action),
          b.disabled ? { disabled: true } : undefined,
        )
      }
      for (const m of toolboxGeom.messages) {
        push(m.id, m.role, m.text, m.rect, null)
      }
      // #t206c 子块注册:TXT 目录规则(容器/开关/说明/示例/规则行/动作/通知/预览)。
      // 草稿类动作(add/remove/move/toggle/test)乐观改场景镜像再上抛 payload.draft;
      // 保存类动作(save)不改镜像,校验/busy/通知由宿主回传。
      // 声明顺序(t206c E2E 实测):hitTestControls home 区逆序遍历、后声明者命中优先;
      // 容器矩形与 toggle 同原点起、覆盖 toggle 行,toggle 若先声明会被容器抢走命中
      // (点 toggle 中心 hitAt=shelf-txt-rules,收起点击无效)。故 toggle 声明在容器与
      // 全部内容之后(if (rg) 块之后);收起态 rg=null 时 toggle 仍独立注册。
      const rulesBlock = toolboxGeom.rules
      const rg = rulesBlock ? rulesBlock.content : null
      if (rg) {
        push('shelf-txt-rules', 'scrollbox', 'TXT 目录规则', rg.container, null)
        push('shelf-txt-rules-desc', 'status', rg.desc.text, rg.desc.rect, null)
        for (const row of rg.rows) {
          push(
            row.enabled.id,
            'button',
            row.enabled.label,
            row.enabled.rect,
            () => {
              const next = toggleTxtRuleEnabledAt(this.rulesMirror.draft, row.index)
              this.rulesMirror.draft = next
              this.shelfAction(SHELF_RULE_ACTIONS.toggleTxtRuleEnabled, JSON.stringify({ draft: next, index: row.index }))
              this.geomDirty = true
              this.requestFrame()
            },
            row.enabled.checked ? { checked: true } : undefined,
          )
          push(
            row.up.id,
            'button',
            '上移',
            row.up.rect,
            row.up.disabled
              ? null
              : () => {
                  const next = moveTxtRuleAt(this.rulesMirror.draft, row.index, -1)
                  this.rulesMirror.draft = next
                  this.shelfAction(SHELF_RULE_ACTIONS.moveTxtRule, JSON.stringify({ draft: next, index: row.index, delta: -1 }))
                  this.geomDirty = true
                  this.requestFrame()
                },
            row.up.disabled ? { disabled: true } : undefined,
          )
          push(
            row.down.id,
            'button',
            '下移',
            row.down.rect,
            row.down.disabled
              ? null
              : () => {
                  const next = moveTxtRuleAt(this.rulesMirror.draft, row.index, +1)
                  this.rulesMirror.draft = next
                  this.shelfAction(SHELF_RULE_ACTIONS.moveTxtRule, JSON.stringify({ draft: next, index: row.index, delta: +1 }))
                  this.geomDirty = true
                  this.requestFrame()
                },
            row.down.disabled ? { disabled: true } : undefined,
          )
          push(
            row.remove.id,
            'button',
            '删除',
            row.remove.rect,
            () => {
              const next = removeTxtRuleAt(this.rulesMirror.draft, row.index)
              this.rulesMirror.draft = next
              this.shelfAction(SHELF_RULE_ACTIONS.removeTxtRule, JSON.stringify({ draft: next, index: row.index }))
              this.geomDirty = true
              this.requestFrame()
            },
          )
        }
        push(
          rg.addBtn.id,
          'button',
          rg.addBtn.label,
          rg.addBtn.rect,
          rg.addBtn.disabled
            ? null
            : () => {
                const { draft, notice } = addTxtRuleToDraft(this.rulesMirror.draft)
                this.rulesMirror.draft = draft
                if (notice) this.rulesMirror.notice = notice
                this.shelfAction(SHELF_RULE_ACTIONS.addTxtRule, JSON.stringify({ draft }))
                this.geomDirty = true
                this.requestFrame()
              },
          rg.addBtn.disabled ? { disabled: true } : undefined,
        )
        push(
          rg.testBtn.id,
          'button',
          rg.testBtn.label,
          rg.testBtn.rect,
          rg.testBtn.disabled
            ? null
            : () => {
                // 本地先跑同一纯函数出预览(即时反馈),再上抛宿主(持久 sample + 回传同值)。
                this.rulesMirror.preview = runTxtRulesPreview(this.rulesMirror.draft, this.rulesMirror.sample)
                this.shelfAction(SHELF_RULE_ACTIONS.testTxtRules, JSON.stringify({ draft: this.rulesMirror.draft, sample: this.rulesMirror.sample }))
                this.geomDirty = true
                this.requestFrame()
              },
          rg.testBtn.disabled ? { disabled: true } : undefined,
        )
        push(
          rg.saveBtn.id,
          'button',
          rg.saveBtn.label,
          rg.saveBtn.rect,
          rg.saveBtn.disabled
            ? null
            : () => {
                this.shelfAction(SHELF_RULE_ACTIONS.saveTxtRules, JSON.stringify({ draft: this.rulesMirror.draft }))
              },
          rg.saveBtn.disabled ? { disabled: true } : undefined,
        )
        if (rg.notice) push(rg.notice.id, 'status', rg.notice.text, rg.notice.rect, null)
        if (rg.preview) {
          const pvNode = rg.preview
          push(
            pvNode.id,
            'status',
            'error' in pvNode
              ? pvNode.error
              : [pvNode.header, ...pvNode.lines.map((l) => `${l.title}（${l.tag}）`)].join('\n'),
            pvNode.rect,
            null,
          )
        }
      }
      if (rulesBlock) {
        push(
          rulesBlock.toggle.id,
          'button',
          rulesBlock.toggle.label,
          rulesBlock.toggle.rect,
          () => this.shelfAction(SHELF_RULE_ACTIONS.toggleTxtRules),
          rulesBlock.toggle.expanded ? { expanded: true } : undefined,
        )
      }
      // #t206c 子块注册:分组管理(容器/开关/行[名+保存+禁刷+只更新已读+移动+删除]/新建/通知/页脚)。
      // 声明顺序:toggle 在容器与内容之后(同规则块——容器覆盖 toggle 行会抢命中)。
      const groupsBlock = toolboxGeom.groups
      const gg = groupsBlock ? groupsBlock.content : null
      if (gg) {
        push('shelf-group-manager', 'scrollbox', '分组管理', gg.container, null)
        for (const row of gg.rows) {
          push(
            row.noRefresh.id,
            'button',
            row.noRefresh.label,
            row.noRefresh.rect,
            () => {
              this.groupMirror.rows = this.groupMirror.rows.map((r) =>
                r.id === row.rowId ? { ...r, noRefresh: !r.noRefresh } : r,
              )
              this.shelfAction(SHELF_RULE_ACTIONS.toggleGroupFlag, JSON.stringify({ rowId: row.rowId, flag: 'noRefresh' }))
              this.geomDirty = true
              this.requestFrame()
            },
            row.noRefresh.checked ? { checked: true } : undefined,
          )
          push(
            row.readOnly.id,
            'button',
            row.readOnly.label,
            row.readOnly.rect,
            () => {
              this.groupMirror.rows = this.groupMirror.rows.map((r) =>
                r.id === row.rowId ? { ...r, readOnly: !r.readOnly } : r,
              )
              this.shelfAction(SHELF_RULE_ACTIONS.toggleGroupFlag, JSON.stringify({ rowId: row.rowId, flag: 'readOnly' }))
              this.geomDirty = true
              this.requestFrame()
            },
            row.readOnly.checked ? { checked: true } : undefined,
          )
          push(
            row.save.id,
            'button',
            '保存',
            row.save.rect,
            () => {
              const name = groupNameDraftOf(this.groupMirror.rows, this.groupMirror.drafts, row.rowId)
              this.shelfAction(SHELF_RULE_ACTIONS.saveGroup, JSON.stringify({ rowId: row.rowId, name }))
            },
          )
          push(
            row.up.id,
            'button',
            '上移',
            row.up.rect,
            row.up.disabled
              ? null
              : () => {
                  this.groupMirror.rows = moveGroupRowAt(this.groupMirror.rows, row.index, -1)
                  this.shelfAction(SHELF_RULE_ACTIONS.moveGroup, JSON.stringify({ index: row.index, delta: -1 }))
                  this.geomDirty = true
                  this.requestFrame()
                },
            row.up.disabled ? { disabled: true } : undefined,
          )
          push(
            row.down.id,
            'button',
            '下移',
            row.down.rect,
            row.down.disabled
              ? null
              : () => {
                  this.groupMirror.rows = moveGroupRowAt(this.groupMirror.rows, row.index, +1)
                  this.shelfAction(SHELF_RULE_ACTIONS.moveGroup, JSON.stringify({ index: row.index, delta: +1 }))
                  this.geomDirty = true
                  this.requestFrame()
                },
            row.down.disabled ? { disabled: true } : undefined,
          )
          push(
            row.remove.id,
            'button',
            '删除',
            row.remove.rect,
            () => {
              this.groupMirror.rows = this.groupMirror.rows.filter((r) => r.id !== row.rowId)
              this.shelfAction(SHELF_RULE_ACTIONS.removeGroup, JSON.stringify({ rowId: row.rowId }))
              this.geomDirty = true
              this.requestFrame()
            },
          )
        }
        push(
          gg.createBtn.id,
          'button',
          gg.createBtn.label,
          gg.createBtn.rect,
          gg.createBtn.disabled ? null : () => this.submitGroupName(),
          gg.createBtn.disabled ? { disabled: true } : undefined,
        )
        if (gg.notice) push(gg.notice.id, 'status', gg.notice.text, gg.notice.rect, null)
        if (gg.footer) push('shelf-group-footer', 'status', gg.footer.text, gg.footer.rect, null)
      }
      if (groupsBlock) {
        push(
          groupsBlock.toggle.id,
          'button',
          groupsBlock.toggle.label,
          groupsBlock.toggle.rect,
          () => this.shelfAction(SHELF_RULE_ACTIONS.toggleGroupManager),
          groupsBlock.toggle.expanded ? { expanded: true } : undefined,
        )
      }
    }
    if (toolbarRects) {
      view.tabs.forEach((t, i) => {
        const tr = toolbarRects!.tabs[i]
        if (!tr) return
        push(tr.id, 'button', `${t.label} ${t.count}`, tr.rect, () => this.shelfAction('set-state', t.id), view.state === t.id ? { selected: true } : undefined)
      })
      push('shelf-sort', 'button', `排序 · ${view.sortLabel}`, toolbarRects.sort, () => this.shelfAction('cycle-sort'))
      push('shelf-group', 'button', `分组 · ${view.groupLabel}`, toolbarRects.group, () => this.shelfAction('cycle-group'))
      push('shelf-skin', 'button', view.skinLabel, toolbarRects.skin, () => this.shelfAction('toggle-skin'))
    }
    if (batch) {
      // #t206d 「设分组」按钮(首行;0 选中或 busy 禁用,旧 DOM 口径)。
      if (batchInput?.group) {
        const groupDis = view.selectedCount === 0 || this.batchResolved.batchBusy
        push(
          'shelf-batch-group',
          'button',
          '设分组',
          batchInput.group,
          groupDis ? null : () => this.shelfAction(SHELF_BATCH_ACTIONS.batchGroup, this.batchGroupMirror.trim()),
          groupDis ? { disabled: true } : undefined,
        )
      }
      // 恰好选中 1 本时的该书 id(书籍信息/复制信息的 bookId)。
      const single = view.selectedCount === 1 ? view.books.find((b) => b.selected) : undefined
      for (const b of batch) {
        const def = BATCH_DEFS.find((x) => x.id === b.id)
        if (!def) continue
        if (b.id === 'shelf-book-edit') {
          const dis = !canBookEdit(view.selectedCount)
          push(
            b.id, 'button', b.label, b.rect,
            dis ? null : () => this.shelfAction(SHELF_BATCH_ACTIONS.batchEdit, undefined, single?.id),
            dis ? { disabled: true } : undefined,
          )
        } else if (b.id === 'shelf-book-copy') {
          // 复制信息无 disabled(旧 DOM 同),bookId 同上。
          push(b.id, 'button', b.label, b.rect, () => this.shelfAction(SHELF_BATCH_ACTIONS.batchCopy, undefined, single?.id))
        } else {
          const dis = isBatchButtonDisabled(b.id, { selectedCount: view.selectedCount, batchBusy: this.batchResolved.batchBusy })
          push(b.id, 'button', b.label, b.rect, dis ? null : () => this.shelfAction(def.act), dis ? { disabled: true } : undefined)
        }
      }
    }
    if (showBento && bento) {
      const cb = view.continueBook
      if (cb && bento.continueCard) {
        push('shelf-continue', 'button', `接着读 ${cb.name}`, bento.continueCard, () => this.shelfAction('continue'))
      } else if (bento.continueEmpty) {
        push('shelf-continue-empty', 'status', '还没有在读的书 从书架挑一本开始读', bento.continueEmpty, null)
      }
      for (const m of bento.minis) {
        const card = view.inProgress.find((c) => `shelf-mini-${c.id}` === m.id)
        const bookId = card?.id
        push(
          m.id,
          'button',
          card?.name ?? m.id,
          m.rect,
          view.selecting ? () => this.shelfAction('select-book', undefined, bookId) : () => this.shelfAction('open-book', undefined, bookId),
        )
      }
      if (bento.allBooks) push('shelf-all-books', 'button', '全部书籍', bento.allBooks, () => this.shelfAction('all-books'))
      if (bento.stats) push('shelf-stats', 'button', '统计', bento.stats, () => this.shelfAction('stats'))
    }
    for (const cg of cardsGeom) {
      const b = view.books.find((bk) => bk.id === cg.id)
      if (!b) continue
      const bookId = b.id
      const name = [b.name, b.author, b.progressText || b.updateLabel].filter((s) => (s ?? '').trim()).join(' · ')
      push(
        `shelf-book-${bookId}`,
        'button',
        name,
        cg.rect,
        view.selecting ? () => this.shelfAction('select-book', undefined, bookId) : () => this.shelfAction('open-book', undefined, bookId),
        b.selected ? { selected: true } : undefined,
      )
    }
    if (stateInfo) {
      if (stateInfo.kind === 'loading' && stateInfo.title) {
        push('shelf-loading', 'status', '正在加载书架…', stateInfo.title, null)
      } else if (stateInfo.kind === 'error' && stateInfo.title && stateInfo.action) {
        push('shelf-error', 'alert', view.error?.trim() || '书架加载失败', stateInfo.title, null, { error: true })
        push('shelf-error-retry', 'button', '重试', stateInfo.action, () => this.shelfAction('retry'))
      } else if (stateInfo.kind === 'empty' && stateInfo.title && stateInfo.body && stateInfo.action) {
        push('shelf-empty-title', 'heading', '书架还是空的', stateInfo.title, null)
        push('shelf-empty-body', 'status', '从书源或本地导入书籍开始阅读', stateInfo.body, null)
        push('shelf-empty-sources', 'button', '去导入书源', stateInfo.action, () => this.shelfAction('empty-sources'))
      } else if (stateInfo.kind === 'nomatch' && stateInfo.title && stateInfo.action) {
        push('shelf-no-match', 'status', '没有符合条件的书', stateInfo.title, null)
        push('shelf-reset-filters', 'button', '清除筛选', stateInfo.action, () => this.shelfAction('reset-filters'))
      }
    }

    // #t206b 工具菜单项:最后注册(home 区逆序命中 → 菜单盖在卡片/内容区之上)。
    // 点击后由宿主关菜单(onShelfAction 上抛,宿主翻转 toolsOpen 后回传)。
    // busy 时「导入本地」禁用(「管理」不受 busy 影响);禁用语义与工具折按钮一致。
    if (menuGeom) {
      for (const it of menuGeom.items) {
        const disabled = it.id === 'shelf-tool-import-local' && tools.busy
        const action = disabled
          ? null
          : it.id === 'shelf-tool-import-local'
            ? () => this.shelfAction('import-local')
            : it.id === 'shelf-tool-manage'
              ? () => this.shelfAction('enter-select')
              : null
        push(it.id, 'button', it.label, it.rect, action, disabled ? { disabled: true } : undefined)
      }
    }

    // #t206b/#t206c 开关焦点迁移:菜单展开且焦点不在菜单内 → 移到第一项;
    // 收起时焦点仍在菜单/工具折/子块内 → 释放(避免焦点指向已移除节点)。
    const prevTools = this.prevShelfTools
    const rulesOpen = view.txtRulesOpen === true
    const groupsOpen = view.groupManagerOpen === true
    if (
      tools.toolsOpen !== prevTools.toolsOpen ||
      tools.toolboxOpen !== prevTools.toolboxOpen ||
      rulesOpen !== prevTools.rulesOpen ||
      groupsOpen !== prevTools.groupsOpen
    ) {
      const toolboxFocusIds = new Set(toolboxGeom ? toolboxGeom.buttons.map((b) => b.id) : [])
      const menuFocusIds = new Set(SHELF_TOOL_MENU_ITEMS.map((it) => it.id))
      // #t206c 子块焦点 id 按前缀匹配:块收起时其几何为 null,收不全 id 集合。
      const inTxtRules = (fid: string): boolean =>
        fid === 'shelf-txt-rules-toggle' || fid === 'shelf-txt-rules' || fid.startsWith('shelf-txt-rule')
      const inGroupMgr = (fid: string): boolean =>
        fid === 'shelf-group-manager-toggle' || fid === 'shelf-group-manager' || fid.startsWith('shelf-group-')
      const fid = this.focusId ?? ''
      if (tools.toolsOpen && !menuFocusIds.has(fid)) {
        this.setFocus(SHELF_TOOL_MENU_ITEMS[0]!.id)
      } else if (!tools.toolsOpen && menuFocusIds.has(fid)) {
        this.setFocus(null)
      } else if (!tools.toolboxOpen && (toolboxFocusIds.has(fid) || inTxtRules(fid) || inGroupMgr(fid))) {
        this.setFocus(null)
      } else if (!rulesOpen && inTxtRules(fid)) {
        this.setFocus(null)
      } else if (!groupsOpen && inGroupMgr(fid)) {
        this.setFocus(null)
      }
      this.prevShelfTools = { toolsOpen: tools.toolsOpen, toolboxOpen: tools.toolboxOpen, rulesOpen, groupsOpen }
    }

    this.shelfGeomData = {
      contentHeight,
      cards: cardsGeom,
      continueCover: bento?.continueCover ?? null,
      minis: bento?.minis ?? [],
      geomControls,
      titleTextW,
      title: {
        kicker: kickerRect,
        heading: headingRect,
        count: countRect,
        manage: manageRect,
        exitSelect: exitRect,
        selectAll: selectAllRect,
        selectedCount: selectedCountRect,
      },
      batch,
      batchInput,
      bento,
      toolbar: toolbarRects,
      state: stateInfo,
      tools: { toggle: moreRect, menu: menuGeom, toolboxToggle: toolboxToggleRect, toolbox: toolboxGeom },
    }
    this.maxScroll = layout.maxScrollFor(contentHeight)
    this.scrollOffset = clamp(this.scrollOffset, 0, this.maxScroll)
    this.controls = controls
    this.builtRoute = this.route
  }

  // -- #t207a 详情路由 ----------------------------------------------------------------

  /** #t207a 宿主更新详情视图:目录分页/展开宿主回声优先,重建几何。 */
  setDetail(view: GpuDetailView): void {
    this.detail = normalizeDetailView(view)
    const pages = this.detail.tocLoadedPages
    if (typeof pages === 'number' && pages >= 1) this.detailTocPages = Math.max(1, Math.floor(pages))
    if (typeof this.detail.tocExpanded === 'boolean') this.detailTocExpanded = this.detail.tocExpanded
    // #t207b 范围章号钳制上界(旧 :max="chapters.length"):目录章数优先,书籍元数据兜底。
    this.detailChapterTotal = view.toc?.length || view.book?.chapterCount || 0
    this.syncDetailFiles(view)
    this.syncDetailDialogs(view)
    this.geomDirty = true
    this.requestFrame()
  }

  /** #t207b 文件 sheet 滚动(宿主/E2E 入口;钳 [0,maxScroll],未开/未建几何忽略)。 */
  setDetailFilesScroll(offset: number): void {
    const fl = this.detailFilesLayout
    if (!fl) return
    this.detailFilesScroll = clamp(offset, 0, fl.maxScroll)
    this.geomDirty = true
    this.requestFrame()
  }

  /** #t207d 换源弹窗滚动(宿主/E2E 入口;钳 [0,maxScroll],未开/未建几何忽略)。 */
  setDetailSwitchScroll(offset: number): void {
    const sl = this.detailSwitchLayout
    if (!sl) return
    this.detailSwitchScroll = clamp(offset, 0, sl.maxScroll)
    this.geomDirty = true
    this.requestFrame()
  }

  /** #t207d 模拟阅读弹窗滚动(宿主/E2E 入口;钳 [0,maxScroll],未开/未建几何忽略)。 */
  setDetailSimulateScroll(offset: number): void {
    const ml = this.detailSimulateLayout
    if (!ml) return
    this.detailSimulateScroll = clamp(offset, 0, ml.maxScroll)
    this.geomDirty = true
    this.requestFrame()
  }

  // -- #t208a 搜索路由 ----------------------------------------------------------------

  /** #t208a 宿主更新搜索视图:采纳守卫(lastSearchKeyHost/lastSearchScopeHost 记录
   *  上次采纳的宿主值;宿主值未变时不覆盖本地草稿,沿 t206b lastToolUrls 模式)。 */
  setSearch(view: GpuSearchView): void {
    const v = normalizeSearchView(view)
    this.search = v
    const key = v.key ?? ''
    if (key !== this.lastSearchKeyHost) {
      this.searchKeyMirror = key
      this.lastSearchKeyHost = key
    }
    const scope = v.scope ?? ''
    if (scope !== this.lastSearchScopeHost) {
      this.searchScopeMirror = scope
      this.lastSearchScopeHost = scope
    }
    this.geomDirty = true
    this.requestFrame()
  }

  getSearchView(): GpuSearchView | null {
    return this.search
  }

  getSearchGeom(): GpuSearchGeomView | null {
    const sd = this.searchGeomData
    return sd ? { contentHeight: sd.contentHeight } : null
  }

  /** #t208a 搜索动作上抛(隔离:宿主回调异常不得打断壳层)。 */
  private searchAction(action: GpuSearchAction, payload?: string): void {
    try {
      this.options.onSearchAction?.(action, payload)
    } catch {
      /* 隔离 */
    }
  }

  /** #t208b 宿主更新发现视图:采纳守卫(lastExploreQueryHost 记录上次采纳的宿主值;
   *  宿主值未变时不覆盖本地草稿,沿 t208a setSearch 模式)。 */
  setExplore(view: GpuExploreView): void {
    const v = normalizeExploreView(view)
    this.explore = v
    if ((v.query ?? '') !== this.lastExploreQueryHost) {
      this.exploreQueryMirror = v.query ?? ''
      this.lastExploreQueryHost = v.query ?? ''
    }
    this.geomDirty = true
    this.requestFrame()
  }

  getExploreView(): GpuExploreView | null {
    return this.explore
  }

  getExploreGeom(): GpuExploreGeomView | null {
    const ed = this.exploreGeomData
    return ed ? { contentHeight: ed.contentHeight } : null
  }

  /** #t208b 发现动作上抛(隔离:宿主回调异常不得打断壳层)。 */
  private exploreAction(action: GpuExploreAction, payload?: string): void {
    try {
      this.options.onExploreAction?.(action, payload)
    } catch {
      /* 隔离 */
    }
  }

  // -- #t209a 书源路由 ----------------------------------------------------------------

  /** #t209b 采纳导入弹层/编辑器字段镜像(宿主指纹变化时调;view 已 normalize)。 */
  private adoptSourcesSheetMirrors(v: GpuSourcesView): void {
    const is = v.importSheet
    this.sourcesImportTextMirror = is?.text ?? ''
    this.sourcesImportJsTextMirror = is?.jsText ?? ''
    const ed = v.editor
    if (ed) {
      this.sourcesEditNameMirror = ed.name ?? ''
      this.sourcesEditUrlMirror = ed.url ?? ''
      this.sourcesEditGroupMirror = ed.group ?? ''
      this.sourcesEditTypeMirror = typeof ed.type === 'number' ? ed.type : 0
      this.sourcesEditEnabledMirror = ed.enabled !== false
      this.sourcesEditExploreMirror = ed.enabledExplore === true
      this.sourcesEditJsonMirror = ed.json ?? ''
      this.sourcesDebugTypeMirror = ed.debug?.type ?? 'search'
      this.sourcesDebugInputMirror = ed.debug?.input ?? ''
    }
  }

  /** #t209a 宿主更新书源列表视图:采纳守卫(lastSourcesHost 记录上次采纳的宿主来源
   *  JSON;宿主输入值未变时不覆盖本地镜像,防输入中被 stale view 冲掉,
   *  沿 t208a setSearch 模式)。 */
  setSources(view: GpuSourcesView): void {
    const v = normalizeSourcesView(view)
    // #t209c sources↔dict 页签切换重置滚动到顶(换页签=新内容从顶展示的标准行为)。
    // t209a/b 书源页 tab 恒 'sources'(无切换),条件不触发,既有行为不变。
    const prevTab = this.sources?.tab
    this.sources = v
    if (v.tab !== prevTab) this.scrollOffset = 0
    const key = this.sourcesHostKey(v)
    if (key !== this.lastSourcesHost) {
      this.sourcesFilterMirror = v.filter ?? ''
      this.sourcesGroupFilterMirror = v.groupFilter ?? ''
      this.sourcesDomainFilterMirror = v.domainFilter ?? ''
      this.sourcesSortMirror = v.sort ?? 'name'
      this.sourcesLoginMirror = v.loginFilter ?? 'all'
      this.sourcesNewGroupMirror = v.groupManager?.newName ?? ''
      this.sourcesGroupDrafts = {}
      for (const r of v.groupManager?.rows ?? []) this.sourcesGroupDrafts[r.id] = r.draft ?? r.name ?? ''
      this.adoptSourcesSheetMirrors(v)
      // #t209c 字典区镜像(宿主 dict 输入值变化才采纳)。
      this.dictQueryMirror = v.dict?.query ?? ''
      this.dictImportTextMirror = v.dict?.importText ?? ''
      const dictEd = v.dict?.editing
      this.dictEditNameMirror = dictEd?.name ?? ''
      this.dictEditGroupMirror = dictEd?.group ?? ''
      this.dictEditUrlMirror = dictEd?.url ?? ''
      this.dictEditRuleMirror = dictEd?.rule ?? ''
      this.dictEditHeaderMirror = dictEd?.header ?? ''
      this.lastSourcesHost = key
    }
    this.geomDirty = true
    this.requestFrame()
  }

  /** 宿主来源指纹:输入相关字段集合(宿主输入值变化才采纳镜像;其余变化不动镜像)。 */
  private sourcesHostKey(v: GpuSourcesView): string {
    return JSON.stringify([
      v.filter ?? '',
      v.groupFilter ?? '',
      v.domainFilter ?? '',
      v.sort ?? 'name',
      v.loginFilter ?? 'all',
      v.groupManager?.newName ?? '',
      (v.groupManager?.rows ?? []).map((r) => [r.id, r.draft ?? '']),
      // #t209b 导入弹层/编辑器/调试输入字段(宿主输入变化才采纳镜像)。
      v.importSheet?.text ?? '',
      v.importSheet?.jsText ?? '',
      v.editor?.name ?? '',
      v.editor?.url ?? '',
      v.editor?.group ?? '',
      typeof v.editor?.type === 'number' ? v.editor.type : '',
      v.editor?.enabled !== false,
      v.editor?.enabledExplore === true,
      v.editor?.json ?? '',
      v.editor?.debug?.type ?? '',
      v.editor?.debug?.input ?? '',
      // #t209c 字典区输入字段(宿主输入变化才采纳镜像)。
      v.dict?.query ?? '',
      v.dict?.importText ?? '',
      v.dict?.editing?.name ?? '',
      v.dict?.editing?.group ?? '',
      v.dict?.editing?.url ?? '',
      v.dict?.editing?.rule ?? '',
      v.dict?.editing?.header ?? '',
    ])
  }

  /** #t210a 宿主更新 RSS 订阅视图:采纳守卫(lastRssHost 记录上次采纳的宿主来源
   *  JSON;宿主输入值未变时不覆盖本地镜像,防输入中被 stale view 冲掉,
   *  沿 t209a setSources 模式)。 */
  setRss(view: GpuRssView): void {
    const v = normalizeRssView(view)
    this.rss = v
    const key = this.rssHostKey(v)
    if (key !== this.lastRssHost) {
      this.rssQueryMirror = v.query
      this.rssSourceSortMirror = v.sourceSort
      this.rssFilterMirror = v.filter
      this.rssSortMirror = v.sort
      this.rssGroupDrafts = { ...v.groupDrafts }
      this.rssImportTextMirror = v.importSheet.text
      this.adoptRssEditorMirrors(v)
      this.lastRssHost = key
    }
    this.geomDirty = true
    this.requestFrame()
  }

  /** #t210a 宿主来源指纹:输入相关字段集合(宿主输入值变化才采纳镜像;其余变化不动镜像)。 */
  private rssHostKey(v: NormalizedRssView): string {
    return JSON.stringify([
      v.query,
      v.sourceSort,
      v.filter,
      v.sort,
      Object.entries(v.groupDrafts),
      v.importSheet.text,
      v.editor?.sourceName ?? '',
      v.editor?.sourceGroup ?? '',
      v.editor?.sourceUrl ?? '',
      v.editor?.enabled !== false,
    ])
  }

  /** #t210a 采纳宿主编辑弹层字段值进镜像(编辑草稿;与 t209b adoptSourcesSheetMirrors 同模式)。 */
  private adoptRssEditorMirrors(v: NormalizedRssView): void {
    const ed = v.editor
    this.rssEditNameMirror = ed?.sourceName ?? ''
    this.rssEditGroupMirror = ed?.sourceGroup ?? ''
    this.rssEditUrlMirror = ed?.sourceUrl ?? ''
    this.rssEditEnabledMirror = ed?.enabled !== false
  }

  getRssView(): NormalizedRssView | null {
    return this.rss
  }

  getRssGeom(): GpuRssGeomView | null {
    const sd = this.rssGeomData
    return sd ? { contentHeight: sd.contentHeight } : null
  }

  /** #t210a RSS 动作上抛(隔离:宿主回调异常不得打断壳层)。 */
  private rssAction(action: GpuRssAction, payload?: string): void {
    try {
      this.options.onRssAction?.(action, payload)
    } catch {
      /* 隔离 */
    }
  }

  /** #t210a 行级动作上抛(payload={id})。 */
  private rssRowAction(action: GpuRssAction, id: string): void {
    this.rssAction(action, rssRowPayload(id))
  }

  /** #t210a 导入弹层「选择文件」:原生文件选择器读文本后上抛 {name,text}(取消不抛)。 */
  private async rssPickImportFile(): Promise<void> {
    try {
      const pick = this.options.onPickFile ?? pickNativeFile
      const file = await pick('application/json,.json')
      if (!file) return
      const text = await file.text()
      this.rssAction('rss-import-file', JSON.stringify({ name: file.name ?? '', text }))
    } catch {
      /* 隔离:读取失败不抛壳外 */
    }
  }

  /** #t211a 更新阅读足迹视图(宿主 updateProfile / options.profile);统计区只读,无输入镜像。
   *  #t211b 笔记编辑弹窗焦点迁移:开→焦点进弹窗关闭钮;关→回对应笔记行的触发钮(编辑钮)。 */
  setProfile(view: GpuProfileView): void {
    const prev = this.profile
    this.profile = buildProfileView(view)
    // #t211c 备份密码镜像无条件随视图同步(宿主回写 v.backup.password / v.backupImport.password;
    // 用户输入时镜像先落,宿主回填后覆盖,保证显示与宿主一致)。
    this.backupPasswordMirror = this.profile.backup.password
    this.backupImportPasswordMirror = this.profile.backupImport.password
    // #t211d WebDAV 字段镜像无条件随视图同步(宿主回写 v.webdav.draft.* / downloadName /
    // downloadPassword;用户输入时镜像先落,宿主回填后覆盖,保证显示与宿主一致)。
    this.webdavUrlMirror = this.profile.webdav.draft.url
    this.webdavUsernameMirror = this.profile.webdav.draft.username
    this.webdavPasswordMirror = this.profile.webdav.draft.password
    this.webdavDownloadNameMirror = this.profile.webdav.downloadName
    this.webdavDownloadPasswordMirror = this.profile.webdav.downloadPassword
    if (this.route === 'profile') {
      const wasOpen = prev?.noteEditor.open === true
      const isOpen = this.profile.noteEditor.open === true
      if (isOpen && !wasOpen) {
        // 打开:记录被编辑笔记 id(关闭后焦点回触发钮),焦点进弹窗。
        this.profileEditorNoteId = this.profile.noteEditor.noteId
        this.noteEditTextMirror = this.profile.noteEditor.text
        this.setFocus(PROFILE_NODE.noteEditClose)
      } else if (!isOpen && wasOpen) {
        // 关闭:焦点回触发钮(该行编辑钮);行已不在列表则回列表头。
        const noteId = this.profileEditorNoteId
        const idx = noteId !== null ? this.profile.notes.list.findIndex((n) => n.id === noteId) : -1
        this.profileEditorNoteId = null
        this.setFocus(idx >= 0 ? `${PROFILE_NODE.noteEditPrefix}${idx}` : null)
      }
      // #t211c 备份导入预览弹窗:开→焦点进弹窗(关闭钮)+滚动回顶;关→焦点回触发钮(导入备份)。
      const bWasOpen = prev?.backupImport.previewOpen === true
      const bIsOpen = this.profile.backupImport.previewOpen === true
      if (bIsOpen && !bWasOpen) {
        this.backupImportScroll = 0
        this.backupImportMaxScroll = 0
        this.setFocus(PROFILE_NODE.backupImportClose)
      } else if (!bIsOpen && bWasOpen) {
        this.backupImportScroll = 0
        this.backupImportMaxScroll = 0
        this.setFocus(PROFILE_NODE.backupImportStart)
      }
    }
    this.geomDirty = true
    this.requestFrame()
  }

  /** #t211b 笔记编辑弹窗是否展开(模态门控:遮罩/滚动/焦点陷阱/字段挂载共用)。 */
  private noteEditorOpen(): boolean {
    return this.profile?.noteEditor.open === true
  }

  /** #t211c 备份导入预览弹窗开(随 backupImport.previewOpen;暂停且预览非空时宿主置 true)。 */
  private backupImportPreviewOpen(): boolean {
    return this.profile?.backupImport.previewOpen === true
  }

  /** #t211c 备份导入预览弹窗内滚动(滚轮/键盘);钳 [0,maxScroll];未开/未建几何时忽略。 */
  private backupImportScrollBy(delta: number): void {
    if (!this.backupImportPreviewOpen() || this.backupImportMaxScroll <= 0) return
    this.backupImportScroll = clamp(this.backupImportScroll + delta, 0, this.backupImportMaxScroll)
    this.geomDirty = true
    this.requestFrame()
  }

  getProfileView(): NormalizedProfileView | null {
    return this.profile
  }

  getProfileGeom(): GpuProfileGeomView | null {
    const sd = this.profileGeomData
    return sd ? { contentHeight: sd.contentHeight } : null
  }

  /** #t211a 阅读足迹动作上抛(隔离:宿主回调异常不得打断壳层);#t211b payload 透传。 */
  private profileAction(action: ProfileAction, payload?: string): void {
    try {
      this.options.onProfileAction?.(action, payload)
    } catch {
      /* 隔离 */
    }
  }

  /**
   * #t211e 存储页守卫键:宿主 draft 变化判别(仿 sourcesHostKey/rssHostKey)。
   * 仅 quota.draft 参与——quota-input 是本页唯一输入镜像;宿主 draft 变化才采纳镜像,
   * 用户正在输入时镜像先落、不被旧 draft 覆盖(卡 §4)。
   */
  private storageHostKey(v: GpuStorageView): string {
    return String(v.quota.draft)
  }

  /** #t211e 存储页视图更新(宿主 storage 推送;quota-input 镜像随宿主 draft 变化采纳)。 */
  setStorage(view: GpuStorageView): void {
    const next = buildStorageView(view)
    const key = this.storageHostKey(next)
    if (key !== this.lastStorageHost) {
      this.quotaDraftMirror = String(next.quota.draft)
      this.lastStorageHost = key
    }
    this.storage = next
    this.geomDirty = true
    this.requestFrame()
  }

  getStorageView(): GpuStorageView | null {
    return this.storage
  }

  getStorageGeom(): GpuStorageGeomView | null {
    const sd = this.storageGeomData
    return sd ? { contentHeight: sd.contentHeight } : null
  }

  /** #t211e 存储页动作上抛(隔离:宿主回调异常不得打断壳层);payload 透传(JSON 字符串)。 */
  private storageAction(action: GpuStorageAction, payload?: string): void {
    try {
      this.options.onStorageAction?.(action, payload)
    } catch {
      /* 隔离 */
    }
  }

  /**
   * #t211e 存储页动作 → Control.action 包装(禁用守卫,卡 §4):
   * disabled 钮点击/Enter/Space 不上抛(action=null 时 activate 直接 return,
   * 不改共享 activate/hitTest——~30 处先例不受影响)。
   */
  private storageControlAction(action: GpuStorageAction, disabled: boolean, payload?: string): (() => void) | null {
    if (disabled) return null
    return () => this.storageAction(action, payload)
  }

  getSourcesView(): GpuSourcesView | null {
    return this.sources
  }

  getSourcesGeom(): GpuSourcesGeomView | null {
    const sd = this.sourcesGeomData
    return sd ? { contentHeight: sd.contentHeight } : null
  }

  /** #t209a 书源动作上抛(隔离:宿主回调异常不得打断壳层)。 */
  private sourcesAction(action: GpuSourcesAction, payload?: string): void {
    try {
      this.options.onSourcesAction?.(action, payload)
    } catch {
      /* 隔离 */
    }
  }

  /** #t209a 行级动作上抛(payload={index,id?};id 空省略)。 */
  private sourcesRowAction(action: GpuSourcesAction, index: number, id?: string): void {
    this.sourcesAction(action, sourcesRowPayload(index, id))
  }

  /** #t209b 调试报告折叠块开合(壳内本地状态;默认仅解析结果展开,其余收起)。 */
  private toggleSourcesDebugFold(kind: keyof SourcesDebugFolds): void {
    this.sourcesDebugFolds = { ...this.sourcesDebugFolds, [kind]: this.sourcesDebugFolds[kind] !== true }
    this.geomDirty = true
    this.requestFrame()
  }

  /** #t209b 导入弹层「选择文件」:原生文件选择器读文本后上抛 {name,text}(取消不抛)。 */
  private async sourcesPickImportFile(): Promise<void> {
    try {
      const pick = this.options.onPickFile ?? pickNativeFile
      const file = await pick('application/json,.json')
      if (!file) return
      const text = await file.text()
      this.sourcesAction('sources-import-file', JSON.stringify({ name: file.name ?? '', text }))
    } catch {
      /* 隔离:读取失败不抛壳外 */
    }
  }

  /** #t209b 扫码弹层「选二维码图片」:jsQR 解码(createImageBitmap+离屏 canvas,
   *  沿 App.vue onQrImagePicked 口径);成功上抛 {text},无码/失败上抛 {error}。 */
  private async sourcesPickQrImage(): Promise<void> {
    try {
      const pick = this.options.onPickFile ?? pickNativeFile
      const file = await pick('image/*')
      if (!file) return
      const bitmap = await createImageBitmap(file)
      const canvas = document.createElement('canvas')
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('无法读取图片')
      ctx.drawImage(bitmap, 0, 0)
      const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height)
      const code = jsQR(data.data, data.width, data.height)
      if (!code?.data) throw new Error('图片里没有识别到二维码')
      this.sourcesAction('sources-qr-image', JSON.stringify({ text: code.data }))
    } catch (error) {
      const msg = error instanceof Error && error.message ? error.message : '识别失败'
      this.sourcesAction('sources-qr-image', JSON.stringify({ error: msg }))
    }
  }

  /**
   * #t207d 换源/模拟阅读弹窗状态同步(setDetail 内)。
   * - 开边沿(关→开)清滚动位置;
   * - simulate.draft 归一化后镜像进输入框值(键入镜像不被重渲染覆盖,与 files 同口径)。
   */
  private syncDetailDialogs(view: GpuDetailView): void {
    const swOpen = view.switch?.open === true
    if (swOpen && !this.detailSwitchWasOpen) this.detailSwitchScroll = 0
    this.detailSwitchWasOpen = swOpen
    const simOpen = view.simulate?.open === true
    if (simOpen && !this.detailSimulateWasOpen) this.detailSimulateScroll = 0
    this.detailSimulateWasOpen = simOpen
    const d = normalizeSimulateDraft(view.simulate?.draft)
    this.detailSimulateMirror = {
      startDate: d.startDate,
      startChapter: String(d.startChapter),
      dailyChapters: String(d.dailyChapters),
    }
  }

  /** #t207b sheet/面板/范围/字体/确认态同步:
   *  - filesOpen 以视图为准(旧 :open 语义;开边沿滚回顶);
   *  - 三面板开合复刻旧 <details :open> 绑定:仅 job「开始运行/消失」边沿强制开/合,
   *    运行中/存在期用户自由开合不被回声打断(wasRunning/hadJob 记边沿);
   *  - scope/from/to/fontId/confirmOpen 仅视图显式提供才同步(缺省保本地乐观值)。 */
  private syncDetailFiles(view: GpuDetailView): void {
    const wasOpen = this.detailFilesOpen
    this.detailFilesOpen = view.filesOpen === true
    if (view.filesOpen && !wasOpen) {
      this.detailFilesScroll = 0
    }
    const dl = view.download
    if (dl) {
      if (dl.scope === 'rest' || dl.scope === 'all' || dl.scope === 'range') this.detailDownloadScope = dl.scope
      if (typeof dl.from === 'number' && Number.isFinite(dl.from)) this.detailDownloadFrom = dl.from
      if (typeof dl.to === 'number' && Number.isFinite(dl.to)) this.detailDownloadTo = dl.to
      if (typeof dl.confirmOpen === 'boolean') this.detailDeleteConfirm = dl.confirmOpen
      const running = detailJobRunning(dl.job)
      if (running !== this.detailDownloadWasRunning) {
        this.detailPanelOpen.download = running
        this.detailDownloadWasRunning = running
      }
    }
    const md = view.media
    if (md) {
      if (md.scope === 'current' || md.scope === 'all' || md.scope === 'range') this.detailMediaScope = md.scope
      if (typeof md.from === 'number' && Number.isFinite(md.from)) this.detailMediaFrom = md.from
      if (typeof md.to === 'number' && Number.isFinite(md.to)) this.detailMediaTo = md.to
      if (typeof md.confirmOpen === 'boolean') this.detailMediaDeleteConfirm = md.confirmOpen
      const running = detailJobRunning(md.job)
      if (running !== this.detailMediaWasRunning) {
        this.detailPanelOpen.media = running
        this.detailMediaWasRunning = running
      }
    }
    const ex = view.export
    if (ex) {
      if (typeof ex.fontId === 'string') this.detailExportFontId = ex.fontId
      const had = Boolean(ex.job)
      if (had !== this.detailHadExportJob) {
        this.detailPanelOpen.export = had
        this.detailHadExportJob = had
      }
    }
  }

  getDetailView(): GpuDetailView | null {
    return this.detail
  }

  getDetailGeom(): GpuDetailGeomView | null {
    const dg = this.detailGeomData
    if (!dg) return null
    const fl = this.detailFilesLayout
    const swl = this.detailSwitchLayout
    const sml = this.detailSimulateLayout
    return {
      contentHeight: dg.contentHeight,
      files: fl
        ? { panel: fl.panel, maxScroll: fl.maxScroll, scroll: this.detailFilesScroll, fields: this.detailFilesFieldRects }
        : null,
      switch: swl
        ? { panel: swl.panel, maxScroll: swl.maxScroll, scroll: this.detailSwitchScroll }
        : null,
      simulate: sml
        ? { panel: sml.panel, maxScroll: sml.maxScroll, scroll: this.detailSimulateScroll, fields: this.detailSimulateFieldRects }
        : null,
    }
  }

  /** #t207a 动作上抛(隔离:宿主回调异常不得打断壳层)。 */
  private detailAction(action: GpuDetailAction, payload?: string): void {
    try {
      this.options.onDetailAction?.(action, payload)
    } catch {
      /* 隔离 */
    }
  }

  private detailBusy(action: string): boolean {
    return detailActionBusy(this.detail, action)
  }

  /**
   * #t207a 详情几何构建(内容坐标)。
   * 布局块顺序:hero → 简介 → 目录 → dock(旧 DOM 详情模板同序);窄屏单列、
   * 宽屏 homeContent 居中限宽(与 home/shelf 同口径)。loading/empty/error 状态卡
   * 与 hero 互斥;目录错误卡与目录行互斥(无行才画错误卡)。
   */
  private rebuildDetailGeometry(
    layout: GpuAppShellLayout,
    controls: Control[],
    measure: (t: string, s: number) => number,
  ): void {
    const view = this.detail
    const cx = layout.homeContent.left
    const cw = layout.homeContent.width
    const compact = layout.compact
    this.detailHeadingNodes = []

    // -- 顶栏:返回 + 文件(固定区;详情顶栏不画品牌/刷新/状态/搜索) --
    controls.push({
      id: 'detail-back', role: 'button', name: '返回书库', focusable: true,
      rect: { x: 8, y: (TOPBAR_HEIGHT - 44) / 2, width: 44, height: 44 },
      region: 'topbar', action: () => this.detailAction('back'),
    })
    controls.push({
      id: 'detail-files', role: 'button', name: '文件', focusable: true,
      rect: { x: layout.width - 56, y: (TOPBAR_HEIGHT - 44) / 2, width: 44, height: 44 },
      region: 'topbar', action: () => this.detailOpenFiles(),
    })

    let y = layout.main.y + (layout.navMode === 'side' ? 24 : 16)
    const phase = view?.phase ?? 'loading'
    const book = view && phase === 'ready' ? view.book ?? null : null

    let state: DetailGeomData['state'] = null
    let hero: DetailGeomData['hero'] = null
    let menu: DetailGeomData['menu'] = null
    let intro: DetailGeomData['intro'] = null
    let pdfHint: DetailGeomData['pdfHint'] = null
    let toc: DetailGeomData['toc'] = null
    let dock: DetailGeomData['dock'] = null

    if (!book) {
      // -- loading / empty / error 状态卡(与 shelf/home 同卡片口径) --
      const kind: 'loading' | 'empty' | 'error' =
        !view || phase === 'loading' ? 'loading' : phase === 'error' ? 'error' : 'empty'
      const cardW = Math.min(420, cw)
      const cardX = cx + (cw - cardW) / 2
      const card: SemanticRect = { x: cardX, y, width: cardW, height: 150 }
      const skeleton: SemanticRect[] = []
      let title: SemanticRect | null = null
      let body: SemanticRect | null = null
      let action: SemanticRect | null = null
      if (kind === 'loading') {
        for (let i = 0; i < 3; i++) {
          skeleton.push({ x: cardX + 24, y: y + 24 + i * 30, width: i === 2 ? cardW - 120 : cardW - 48, height: 14 })
        }
        controls.push({
          id: 'detail-loading', role: 'status', name: '详情加载中…', focusable: false,
          rect: card, region: 'home', action: null, states: { busy: true },
        })
      } else {
        title = { x: cardX + 16, y: y + 24, width: cardW - 32, height: 24 }
        body = { x: cardX + 16, y: y + 58, width: cardW - 32, height: 18 }
        const retryW = 120
        action = { x: cardX + (cardW - retryW) / 2, y: y + 150 - 40 - 16, width: retryW, height: 40 }
        const busyRetry = this.detailBusy('retry-detail')
        if (kind === 'error') {
          controls.push({
            id: 'detail-error', role: 'alert', name: view?.error?.trim() || '详情加载失败', focusable: false,
            rect: title, region: 'home', action: null, states: { error: true },
          })
        } else {
          controls.push({
            id: 'detail-empty', role: 'status', name: '暂无详情', focusable: false,
            rect: title, region: 'home', action: null,
          })
        }
        controls.push({
          id: 'detail-retry', role: 'button', name: '重试', focusable: !busyRetry,
          rect: action, region: 'home',
          action: busyRetry ? null : () => this.detailAction('retry-detail'),
          states: { disabled: busyRetry, busy: busyRetry },
        })
      }
      state = { kind, card, title, body, action, skeleton }
      y += 150 + 24
    } else {
      // -- hero:封面 + 书名 + meta + 标签 + 阅读记录 + 操作 --
      const coverW = compact ? 72 : 96
      const coverH = Math.round(coverW * 1.4)
      const heroTop = y
      const textX = cx + coverW + 16
      const textW = Math.max(0, cw - coverW - 16)
      let ty = heroTop
      const nameFont = compact ? 18 : 21
      const nameH = Math.round(nameFont * 1.3)
      const name: SemanticRect = { x: textX, y: ty, width: textW, height: nameH }
      this.detailHeadingNodes.push({ id: 'detail-book-name', role: 'heading', name: book.name, rect: name })
      ty += nameH + 4
      const meta1: SemanticRect = { x: textX, y: ty, width: textW, height: 18 }
      ty += 20
      const meta2: SemanticRect = { x: textX, y: ty, width: textW, height: 17 }
      ty += 19
      // 标签行(状态/已在书架/PDF · 原版;超宽丢弃)
      const pills: Array<{ id: string; text: string; rect: SemanticRect }> = []
      let px = textX
      for (const p of detailPills(book)) {
        const w = Math.ceil(measure(p.text, 11)) + 16
        if (px + w > textX + textW) break
        pills.push({ id: p.id, text: p.text, rect: { x: px, y: ty, width: w, height: 20 } })
        px += w + 6
      }
      if (pills.length) ty += 24
      // 阅读记录(累计/最后阅读;两者皆无 → 不显示)
      const readtimeText = detailReadtimeLabel(book)
      let readtime: SemanticRect | null = null
      if (readtimeText) {
        readtime = { x: textX, y: ty, width: textW, height: 16 }
        ty += 18
      }
      // 操作按钮(read-start 主按钮;read-text/add-shelf/switch-source 条件显示;
      // 「更多」本地开菜单;busy 禁用由回传字段控制)
      const actionDefs: DetailActionGeom[] = [
        { id: 'read-start', label: detailReadStartLabel(book), primary: true, disabled: this.detailBusy('read-start'), rect: { x: 0, y: 0, width: 0, height: 0 } },
        { id: 'read-text', label: '文本模式', primary: false, disabled: this.detailBusy('read-text'), rect: { x: 0, y: 0, width: 0, height: 0 } },
        { id: 'add-shelf', label: '加入书架', primary: false, disabled: this.detailBusy('add-shelf'), rect: { x: 0, y: 0, width: 0, height: 0 } },
        { id: 'switch-source', label: '换源', primary: false, disabled: this.detailBusy('switch-source'), rect: { x: 0, y: 0, width: 0, height: 0 } },
        { id: 'detail-more', label: '更多', primary: false, disabled: false, rect: { x: 0, y: 0, width: 0, height: 0 } },
      ].filter((a) => {
        if (a.id === 'read-text') return !!book.isPdfReadable
        if (a.id === 'add-shelf') return !book.inShelf
        if (a.id === 'switch-source') return !book.isLocal
        return true
      })
      const dispatchOf: Record<string, GpuDetailAction> = {
        'read-start': 'read-start',
        'read-text': 'read-text',
        'add-shelf': 'add-shelf',
        'switch-source': 'switch-source',
      }
      const btnH = 40
      const gap = 10
      let ax = textX
      let ay = ty
      for (const a of actionDefs) {
        const w = Math.max(56, Math.ceil(measure(a.label, 13)) + 28)
        if (ax !== textX && ax + w > textX + textW) {
          ax = textX
          ay += btnH + gap
        }
        a.rect = { x: ax, y: ay, width: w, height: btnH }
        ax += w + gap
      }
      ty = ay + btnH
      // 模拟标签(simulateEnabled 且已模拟章数 > 0)
      let simulate: SemanticRect | null = null
      if (book.simulateEnabled && (book.simulatedChapters ?? 0) > 0) {
        const label = `模拟至 ${book.simulatedChapters} 章`
        simulate = { x: textX, y: ty, width: Math.ceil(measure(label, 11)) + 16, height: 20 }
        ty += 24
      }
      // 阅读进度(已读 % + 章节名)
      let progress: NonNullable<DetailGeomData['hero']>['progress'] = null
      if (detailProgressText(book)) {
        const bar: SemanticRect = { x: textX, y: ty, width: textW, height: 5 }
        const tr: SemanticRect = { x: textX, y: ty + 9, width: textW, height: 16 }
        progress = { bar, text: tr }
        ty += 27
      }
      const heroH = Math.max(coverH, ty - heroTop)
      hero = {
        cover: { x: cx, y: heroTop, width: coverW, height: coverH },
        name,
        nameFont,
        meta1,
        meta2,
        pills,
        readtime,
        actions: actionDefs,
        simulate,
        progress,
      }
      y = heroTop + heroH + 16

      // -- 「更多」菜单(detailMoreOpen 开;无 scrim;点外/Escape 关在 onInput 守卫;
      //    菜单容器语义=dialog、菜单项=button,见 buildDesiredNodes) --
      if (this.detailMoreOpen) {
        const moreBtn = actionDefs.find((a) => a.id === 'detail-more')
        if (moreBtn) {
          const exportBusy = this.detailBusy('export-txt') || this.detailBusy('export-epub')
          const cacheBusy = this.detailBusy('cache-book')
          const simBusy = this.detailBusy('simulate')
          const itemDefs: Array<{ id: string; label: string; dispatch: GpuDetailAction; disabled: boolean }> = [
            { id: 'detail-simulate', label: '模拟阅读', dispatch: 'simulate', disabled: simBusy },
            { id: 'detail-cache', label: cacheBusy ? '缓存中…' : '缓存 20 章', dispatch: 'cache-book', disabled: cacheBusy },
            { id: 'detail-export-txt', label: exportBusy ? '导出中…' : '导出 TXT', dispatch: 'export-txt', disabled: exportBusy },
            { id: 'detail-export-epub', label: exportBusy ? '导出中…' : '导出 EPUB', dispatch: 'export-epub', disabled: exportBusy },
          ]
          const itemH = 40
          const panelW = 180
          const panelH = itemDefs.length * itemH + 8
          let panelX = moreBtn.rect.x
          if (panelX + panelW > cx + cw) panelX = cx + cw - panelW
          if (panelX < cx) panelX = cx
          const panelY = moreBtn.rect.y + moreBtn.rect.height + 6
          const items = itemDefs.map((it, i) => ({
            id: it.id,
            label: it.label,
            disabled: it.disabled,
            rect: { x: panelX + 4, y: panelY + 4 + i * itemH, width: panelW - 8, height: itemH },
          }))
          menu = { panel: { x: panelX, y: panelY, width: panelW, height: panelH }, items }
          for (let i = 0; i < itemDefs.length; i++) {
            const it = itemDefs[i]
            controls.push({
              id: it.id, role: 'button', name: it.label, focusable: !it.disabled,
              rect: items[i].rect, region: 'home',
              action: it.disabled
                ? null
                : () => {
                    this.detailMoreOpen = false
                    this.geomDirty = true
                    this.detailAction(it.dispatch)
                    this.requestFrame()
                  },
              states: { disabled: it.disabled },
            })
          }
        }
      }

      // -- hero 操作控件注册(在菜单之后,保证菜单项命中层级在 hero 按钮之上无关:
      //    hitTest 按 controls 顺序,菜单项后注册故先命中) --
      for (const a of actionDefs) {
        const isMore = a.id === 'detail-more'
        const dispatch = dispatchOf[a.id]
        controls.push({
          id: a.id, role: 'button', name: a.label, focusable: !a.disabled,
          rect: a.rect, region: 'home',
          action: a.disabled
            ? null
            : isMore
              ? () => {
                  this.detailMoreOpen = !this.detailMoreOpen
                  this.geomDirty = true
                  this.requestFrame()
                }
              : () => this.detailAction(dispatch),
          states: { disabled: a.disabled, expanded: isMore ? this.detailMoreOpen : false },
        })
      }

      // -- #t207b 旧版 PDF 重导入提示(旧 DOM L10596 hero 之后、简介之前;文案由视图驱动) --
      const hintText = view?.pdfReimportHint ?? ''
      if (hintText) {
        const hintH = 20 * wrapText(hintText, cw, 13, measure).length + 20
        const hintRect: SemanticRect = { x: cx, y, width: cw, height: hintH }
        y += hintH + 16
        pdfHint = { text: hintText, rect: hintRect }
        controls.push({
          id: 'pdf-reimport-hint', role: 'status', name: hintText, focusable: false,
          rect: hintRect, region: 'home', action: null,
        })
      }

      // -- 简介(可折叠;introText 非空显示;开合本地 + 上抛 intro-toggle) --
      const introText = (book.intro ?? '').trim()
      if (introText) {
        const toggleW = Math.max(96, Math.ceil(measure('简介', 13)) + 44)
        const toggle: SemanticRect = { x: cx, y, width: toggleW, height: 36 }
        const lines = this.detailIntroOpen ? wrapText(introText, cw - 24, 13, measure) : []
        const textRect: SemanticRect | null = this.detailIntroOpen
          ? { x: cx + 12, y: y + 44, width: cw - 24, height: Math.max(20, lines.length * 20) }
          : null
        intro = { toggle, open: this.detailIntroOpen, textRect }
        controls.push({
          id: 'intro-toggle', role: 'button', name: '简介', focusable: true,
          rect: toggle, region: 'home',
          action: () => {
            this.detailIntroOpen = !this.detailIntroOpen
            this.geomDirty = true
            this.detailAction('intro-toggle')
            this.requestFrame()
          },
          states: { expanded: this.detailIntroOpen },
        })
        y += 36 + (this.detailIntroOpen ? 8 + Math.max(1, lines.length) * 20 : 0) + 22
      }

      // -- 目录块:标题 + 章节数 + 智能搜索 + 行 + 分页/错误 --
      const tocHeading: SemanticRect = { x: cx, y, width: cw, height: 22 }
      this.detailHeadingNodes.push({ id: 'detail-toc-heading', role: 'heading', name: '目录', rect: tocHeading })
      y += 26
      const page = detailTocPage({
        chapters: view?.toc,
        loadedPages: this.detailTocPages,
        expanded: this.detailTocExpanded,
        query: this.tocQueryMirror,
        currentIndex: view?.tocCurrentIndex,
      })
      const metaText = `共 ${page.total} 章` + (this.detailTocExpanded && page.hasMore ? ` · 已显示 ${page.shown}` : '')
      const metaW = Math.ceil(measure(metaText, 12))
      const meta: SemanticRect | null = page.total > 0 ? { x: cx + cw - metaW, y: tocHeading.y + 3, width: metaW, height: 17 } : null
      y += 2
      // 智能搜索(原生输入叠层;字段值取 tocQueryMirror 镜像)
      const smart: SemanticRect = { x: cx, y, width: cw, height: 40 }
      // 语义节点必须在(卡面「toc-smart-input 语义节点必须在」):SemanticRole 无输入
      // 角色,借用 status 承载字段名(ROLE_MAP status→aria role=status;真实输入面是
      // NativeInputLayer 原生输入叠层 data-native-field=DETAIL_TOC_SMART_FIELD,
      // aria-label 同名;借用依据同 gpu-shelf-tools.ts「菜单→dialog」头注释口径)。
      // 不可聚焦不响应动作:点击/键盘输入由原生叠层接管,语义节点只供无障碍树与
      // e2e 查询。节点 id 用卡面命名 toc-smart-input(旧 DOM testid 同名)。
      controls.push({
        id: 'toc-smart-input', role: 'status', name: '搜索章节或输入章节号', focusable: false,
        rect: smart, region: 'home', action: null,
      })
      y += 44
      const rows: DetailTocRowGeom[] = []
      for (const r of page.rows) {
        const h = r.isVolume ? 26 : 40
        const rect: SemanticRect = { x: cx, y, width: cw, height: h }
        rows.push({ key: r.key, title: r.title, isVolume: r.isVolume, index: r.index, current: r.current, rect })
        if (!r.isVolume) {
          controls.push({
            id: `detail-chapter-${r.key}`, role: 'button', name: r.title, focusable: true,
            rect, region: 'home',
            action: () => this.detailAction('open-chapter', JSON.stringify({ id: r.key, index: r.index })),
            states: { selected: r.current },
          })
        }
        y += h + (r.isVolume ? 2 : 4)
      }
      // 目录加载占位(无行才显示)
      let tocLoading: SemanticRect | null = null
      if (view?.tocLoading && rows.length === 0) {
        tocLoading = { x: cx, y, width: cw, height: 32 }
        controls.push({
          id: 'toc-loading', role: 'status', name: '目录加载中…', focusable: false,
          rect: tocLoading, region: 'home', action: null, states: { busy: true },
        })
        y += 36
      }
      // 章节错误卡(无行才显示;重试上抛 retry-chapters)
      let tocError: DetailTocErrorGeom | null = null
      const errText = (view?.tocError ?? '').trim()
      if (errText && rows.length === 0) {
        const cardW = Math.min(420, cw)
        const cardX = cx + (cw - cardW) / 2
        const card: SemanticRect = { x: cardX, y, width: cardW, height: 150 }
        const title: SemanticRect = { x: cardX + 16, y: y + 24, width: cardW - 32, height: 22 }
        const retryW = 120
        const retry: SemanticRect = { x: cardX + (cardW - retryW) / 2, y: y + 150 - 40 - 16, width: retryW, height: 40 }
        const busyRetry = this.detailBusy('retry-chapters')
        tocError = { card, title, retry, retryLabel: busyRetry ? '重试中…' : '重试' }
        controls.push({
          id: 'chapter-error', role: 'alert', name: '本章暂不可读', focusable: false,
          rect: title, region: 'home', action: null, states: { error: true },
        })
        controls.push({
          id: 'chapter-error-retry', role: 'button', name: tocError.retryLabel, focusable: !busyRetry,
          rect: retry, region: 'home',
          action: busyRetry ? null : () => this.detailAction('retry-chapters'),
          states: { disabled: busyRetry, busy: busyRetry },
        })
        y += 150 + 16
      }
      // 展开全部 / 加载更多(查询态不显示分页按钮;场景内乐观推进 + 上抛)
      let tocExpand: SemanticRect | null = null
      let tocExpandLabel: string | null = null
      let tocMore: SemanticRect | null = null
      let tocMoreLabel: string | null = null
      const q = this.tocQueryMirror.trim()
      if (!this.detailTocExpanded && !q && page.hasMore) {
        const w = Math.min(240, cw)
        tocExpand = { x: cx + (cw - w) / 2, y, width: w, height: 40 }
        tocExpandLabel = `查看全部 ${page.total} 章`
        controls.push({
          id: 'toc-expand', role: 'button', name: tocExpandLabel, focusable: true,
          rect: tocExpand, region: 'home',
          action: () => {
            this.detailTocExpanded = true
            this.geomDirty = true
            this.detailAction('toc-expand')
            this.requestFrame()
          },
        })
        y += 48
      } else if (this.detailTocExpanded && page.hasMore) {
        const w = Math.min(280, cw)
        tocMore = { x: cx + (cw - w) / 2, y, width: w, height: 40 }
        tocMoreLabel = `加载更多 还有 ${page.total - page.shown} 章`
        controls.push({
          id: 'toc-more', role: 'button', name: tocMoreLabel, focusable: true,
          rect: tocMore, region: 'home',
          action: () => {
            this.detailTocPages += 1
            this.geomDirty = true
            this.detailAction('toc-more')
            this.requestFrame()
          },
        })
        y += 48
      }
      // -- 底栏 dock(书名 + 进度副文案 + 继续阅读) --
      const readLabel = detailReadStartLabel(book)
      const dockContainer: SemanticRect = { x: cx, y, width: cw, height: 68 }
      const readW = Math.max(96, Math.ceil(measure(readLabel, 14)) + 36)
      const read: SemanticRect = { x: cx + cw - 12 - readW, y: y + 12, width: readW, height: 44 }
      const busyRead = this.detailBusy('read-start')
      dock = { container: dockContainer, read }
      controls.push({
        id: 'detail-dock', role: 'status', name: book.name, focusable: false,
        rect: { x: cx, y, width: Math.max(0, cw - 24 - readW), height: 68 }, region: 'home', action: null,
      })
      controls.push({
        id: 'detail-dock-read', role: 'button', name: readLabel, focusable: !busyRead,
        rect: read, region: 'home',
        action: busyRead ? null : () => this.detailAction('read-start'),
        states: { disabled: busyRead, busy: busyRead },
      })
      y += 68 + 24
      toc = {
        heading: tocHeading,
        meta,
        metaText: metaText || null,
        smart,
        rows,
        loading: tocLoading,
        error: tocError,
        expand: tocExpand,
        expandLabel: tocExpandLabel,
        more: tocMore,
        moreLabel: tocMoreLabel,
      }
    }

    // #t207b 文件 sheet(覆盖层,不占正文流):打开且有书时构建内容 ops/控件/几何。
    this.detailFilesOps = []
    this.detailFilesFieldRects = {}
    this.detailFilesLayout = null
    if (book && this.detailFilesOpen) {
      this.rebuildFilesSheet(layout, controls, measure, view!, book)
    }

    // #t207d 换源/模拟阅读弹窗(覆盖层,不占正文流):视图显式开且有书时构建。
    // 绘制/命中顺序在 files sheet 之后注册 → 同开时弹窗盖 sheet(宿主异常态防御)。
    this.detailSwitchOps = []
    this.detailSimulateOps = []
    this.detailSimulateFieldRects = {}
    this.detailSwitchLayout = null
    this.detailSimulateLayout = null
    const swView = detailSwitchVisible(view, Boolean(book)) ? view!.switch : null
    const simView = detailSimulateVisible(view, Boolean(book)) ? view!.simulate : null
    if (book && swView) this.rebuildSwitchSheet(layout, controls, measure, swView)
    if (book && simView) this.rebuildSimulateSheet(layout, controls, measure, simView)

    const data: DetailGeomData = {
      contentHeight: Math.max(0, y - layout.main.y),
      state,
      hero,
      menu,
      intro,
      pdfHint,
      toc,
      dock,
    }
    this.detailGeomData = data
    this.maxScroll = layout.maxScrollFor(data.contentHeight)
    this.scrollOffset = clamp(this.scrollOffset, 0, this.maxScroll)
    this.controls = controls
    if (this.focusId && !controls.some((c) => c.id === this.focusId)) this.focusId = null
    this.builtRoute = this.route
  }

  /**
   * #t208a 搜索页几何构建(内容坐标;布局块同旧 DOM L10103–10257 口径)。
   * 块序:标题 → 副标题 → hero(字段 + 提交 [+ 清空])→ 选项行(范围 + 精确 + 取消)
   * → 进度 → 历史 → 落地引导 → 结果列表 → 状态面板 → 失败源区(面板与失败区可并存)。
   * 文案/条件全走 gpu-search-bindings;原生 input/select 让出字段区,canvas 不画底。
   */
  private rebuildSearchGeometry(
    layout: GpuAppShellLayout,
    controls: Control[],
    measure: (t: string, s: number) => number,
  ): void {
    const v = this.search
    const cx = layout.homeContent.left
    const cw = layout.homeContent.width
    this.searchHeadingNodes = []
    let y = layout.main.y + (layout.navMode === 'side' ? 24 : 16)

    // -- 标题:h2「找一本书」+ 副标题「在 {scope} 里检索」--
    const heading: SemanticRect = { x: cx, y, width: cw, height: 30 }
    this.searchHeadingNodes.push({ id: 'search-heading', role: 'heading', name: '找一本书', rect: heading })
    y += 34
    const scopeLabel = searchScopeLabel(this.searchScopeMirror, v?.enabledSourceCount ?? 0, v?.sourceNames)
    const subtitle = `在 ${scopeLabel} 里检索`
    const subtitleRect: SemanticRect = { x: cx, y, width: cw, height: 18 }
    y += 26

    // -- hero:字段(原生叠加)+ 提交(主按钮);清空钮仅 key 非空显示 --
    const searching = Boolean(v?.searching)
    const key = this.searchKeyMirror
    const submitLabel = searching ? '搜索中…' : '搜索'
    const submitW = Math.max(96, Math.ceil(measure(submitLabel, 14)) + 36)
    const fieldW = Math.max(140, cw - submitW - 10)
    const field: SemanticRect = { x: cx, y, width: fieldW, height: 48 }
    const submit: SemanticRect = { x: cx + fieldW + 10, y, width: submitW, height: 48 }
    const clear: SemanticRect | null =
      key !== '' ? { x: field.x + field.width - 46, y: field.y + 4, width: 40, height: 40 } : null
    const submitDisabled = searchSubmitDisabled({ ...(v ?? {}), key } as GpuSearchView)
    controls.push({
      id: 'search', role: 'button', name: submitLabel, focusable: true,
      rect: submit, region: 'home',
      states: { disabled: submitDisabled, busy: searching },
      action: () => this.submitSearchKey(),
    })
    // 字段语义节点(SemanticRole 无 searchbox,借 status 承载字段名;同 toc-smart-input 口径)。
    controls.push({
      id: SEARCH_KEY_FIELD, role: 'status', name: '搜索书名或作者', focusable: false,
      rect: field, region: 'home', action: null,
    })
    if (clear) {
      controls.push({
        id: 'search-clear', role: 'button', name: '清空', focusable: true,
        rect: clear, region: 'home',
        action: () => {
          this.searchKeyMirror = ''
          this.geomDirty = true
          this.searchAction('search-clear')
          this.requestFrame()
        },
      })
    }
    y += 48 + 14

    // -- 选项行:范围 select(原生叠加)+ 精确书名 checkbox + 取消(仅 searching) --
    const cancel: SemanticRect | null = searching ? { x: cx + cw - 76, y, width: 76, height: 40 } : null
    const scopeW = Math.min(280, Math.max(160, cw - (searching ? 88 : 0)))
    const scope: SemanticRect = { x: cx, y, width: scopeW, height: 40 }
    controls.push({
      id: SEARCH_SCOPE_FIELD, role: 'status', name: '搜索范围', focusable: false,
      rect: scope, region: 'home', action: null,
    })
    const exactChecked = Boolean(v?.exact)
    const exactTextW = Math.ceil(measure('精确书名', 13))
    const exact: SemanticRect = { x: scope.x + scope.width + 18, y: y + 9, width: 22, height: 22 }
    controls.push({
      id: 'search-exact', role: 'button', name: '精确书名', focusable: true,
      rect: { x: exact.x - 6, y: y - 2, width: 34 + exactTextW, height: 44 },
      region: 'home',
      states: { checked: exactChecked },
      action: () => {
        this.geomDirty = true
        this.searchAction('search-exact-toggle')
        this.requestFrame()
      },
    })
    if (cancel) {
      controls.push({
        id: 'search-cancel', role: 'button', name: '取消', focusable: true,
        rect: cancel, region: 'home',
        action: () => {
          this.geomDirty = true
          this.searchAction('search-cancel')
          this.requestFrame()
        },
      })
    }
    y += 40 + 12

    // -- 进度行(searching 时;宿主 progressText 优先,同旧 DOM) --
    const job = v?.job ?? null
    let progressText: string | null = null
    if (job && searching) {
      progressText = v?.progressText ? String(v.progressText) : searchProgressText(job, v?.books?.length ?? 0)
    }
    let progressRect: SemanticRect | null = null
    if (progressText) {
      progressRect = { x: cx, y, width: cw, height: 18 }
      controls.push({
        id: 'search-progress', role: 'status', name: progressText, focusable: false,
        rect: progressRect, region: 'home', action: null,
      })
      y += 18 + 10
    }

    // -- 最近搜索(history 非空):kicker + chips(超宽换行) --
    const historyRaw = Array.isArray(v?.history) ? v!.history! : []
    const historyItems: SearchGeomData['history'] = []
    let historyKicker: SemanticRect | null = null
    if (historyRaw.length) {
      historyKicker = { x: cx, y, width: cw, height: 16 }
      y += 16 + 6
      let chipX = cx
      historyRaw.forEach((item, i) => {
        const label = String(item ?? '')
        const w = Math.ceil(measure(label, 13)) + 24
        if (historyItems.length && chipX + w > cx + cw) {
          chipX = cx
          y += 32 + 8
        }
        const rect: SemanticRect = { x: chipX, y, width: w, height: 32 }
        historyItems.push({ id: `search-history-${i}`, text: label, rect })
        controls.push({
          id: `search-history-${i}`, role: 'button', name: label, focusable: true,
          rect, region: 'home',
          action: () => {
            this.searchKeyMirror = label
            this.geomDirty = true
            this.searchAction('use-history', JSON.stringify({ key: label }))
            this.requestFrame()
          },
        })
        chipX += w + 8
      })
      y += 32 + 14
    }

    // -- 落地引导(!searching && !searchFinished && !books.length) --
    const books = Array.isArray(v?.books) ? v!.books! : []
    const searchFinished = Boolean(v?.searchFinished)
    let landing: SearchGeomData['landing'] = null
    if (!searching && !searchFinished && books.length === 0) {
      const landingText = '输入书名或作者，一次检索全部启用书源；结果会按来源合并。'
      const lines = wrapText(landingText, cw, 13, measure)
      const textRect: SemanticRect = { x: cx, y, width: cw, height: lines.length * 20 }
      const exploreW = Math.ceil(measure('按分类逛逛', 13)) + 40
      const sourcesW = Math.ceil(measure('管理书源', 13)) + 40
      const linksY = y + lines.length * 20 + 10
      const explore: SemanticRect = { x: cx, y: linksY, width: exploreW, height: 36 }
      const sources: SemanticRect = { x: cx + exploreW + 12, y: linksY, width: sourcesW, height: 36 }
      landing = { text: landingText, textRect, explore, sources }
      controls.push({
        id: 'search-explore', role: 'button', name: '按分类逛逛', focusable: true,
        rect: explore, region: 'home',
        action: () => {
          this.geomDirty = true
          this.searchAction('search-explore')
          this.requestFrame()
        },
      })
      controls.push({
        id: 'search-sources', role: 'button', name: '管理书源', focusable: true,
        rect: sources, region: 'home',
        action: () => {
          this.geomDirty = true
          this.searchAction('search-sources')
          this.requestFrame()
        },
      })
      y = linksY + 36 + 18
    }

    // -- 结果(books.length):标题 + 计数 + 行列表(searchResultRows 与单测共用) --
    let resultsHeading: SearchGeomData['resultsHeading'] = null
    const resultRows: SearchGeomData['results'] = []
    if (books.length) {
      const countText = `${books.length} 本`
      const headW = Math.ceil(measure('搜索结果', 16))
      const headY = y
      const headingRect: SemanticRect = { x: cx, y: headY, width: headW, height: 24 }
      this.searchHeadingNodes.push({ id: 'search-results-heading', role: 'heading', name: '搜索结果', rect: headingRect })
      const countW = Math.ceil(measure(countText, 12))
      resultsHeading = {
        heading: headingRect,
        countText,
        countRect: { x: cx + headW + 10, y: headY + 4, width: countW, height: 17 },
      }
      y += 24 + 8
      // #t208a-fix:searchResultRows 坐标以内容列左缘为原点,必须传 x=cx=homeContent.left
      // (与标题/状态卡同口径)。否则行 rect/cover/textX 停留在相对 x=0,推给 canvas/语义后
      // 被 main clip 裁剪(结果行画到 x=0、文本不渲染;复核 blocking)。传 x 后
      // row.rect/cover/textX 已是绝对坐标,push 处直接使用。
      const laid = searchResultRows({ width: cw, startY: y, count: books.length, x: cx })
      laid.rows.forEach((row, i) => {
        const book = books[i]
        const ariaLabel = searchBookAriaLabel(book)
        resultRows.push({ book, rect: row.rect, cover: row.cover, textX: row.textX, textWidth: row.textWidth, ariaLabel })
        controls.push({
          id: `search-book-${i}`, role: 'button', name: ariaLabel, focusable: true,
          rect: row.rect, region: 'home',
          action: () => {
            this.searchAction('open-book', JSON.stringify({ index: i, bookUrl: book?.bookUrl, origin: book?.origin }))
          },
        })
      })
      y = laid.endY + 24
    }

    // -- 状态面板(failure > allFailed > empty 互斥;文案逐字旧规格) --
    const errors: GpuSearchError[] = Array.isArray(v?.errors) ? v!.errors! : []
    const skipped: GpuSearchSkipped[] = Array.isArray(v?.skipped) ? v!.skipped! : []
    const failure = v?.failure ? String(v.failure) : ''
    const allFailed = searchIsAllFailed(v)
    const emptyState = searchIsEmpty(v)
    const buildState = (
      kind: 'failure' | 'allFailed' | 'empty',
      title: string,
      message: string,
      actionSpec: { id: string; label: string; disabled: boolean; action: GpuSearchAction; payload?: string },
    ): NonNullable<SearchGeomData['state']> => {
      const pad = 20
      const textW = Math.max(120, cw - 64 - pad)
      const msgLines = wrapText(message, textW, 13, measure)
      const msgH = msgLines.length * 20
      const actionW = Math.max(88, Math.ceil(measure(actionSpec.label, 13)) + 32)
      const cardH = 18 + 24 + 6 + msgH + 14 + 40 + pad
      const card: SemanticRect = { x: cx, y, width: cw, height: cardH }
      const titleRect: SemanticRect = { x: cx + 64, y: y + 16, width: textW, height: 24 }
      const messageRect: SemanticRect = { x: cx + 64, y: y + 46, width: textW, height: msgH }
      const action: SemanticRect = { x: cx + pad, y: y + cardH - 60, width: actionW, height: 40 }
      // 面板语义节点(旧 data-testid search-error/search-all-failed/search-no-results 口径)。
      controls.push({
        id: kind === 'failure' ? 'search-error' : kind === 'allFailed' ? 'search-all-failed' : 'search-no-results',
        role: kind === 'empty' ? 'status' : 'alert',
        name: title, focusable: false,
        rect: card, region: 'home', action: null,
      })
      controls.push({
        id: actionSpec.id, role: 'button', name: actionSpec.label, focusable: true,
        rect: action, region: 'home',
        states: { disabled: actionSpec.disabled },
        action: () => {
          this.geomDirty = true
          this.searchAction(actionSpec.action, actionSpec.payload)
          this.requestFrame()
        },
      })
      return {
        kind, title, message, card, titleRect, messageRect, action,
        actionId: actionSpec.id, actionLabel: actionSpec.label, actionDisabled: actionSpec.disabled,
      }
    }
    let state: SearchGeomData['state'] = null
    if (failure) {
      state = buildState('failure', '搜索中断', failure, {
        id: 'search-error-retry', label: searching ? '重试中…' : '重试', disabled: searching, action: 'retry-search',
      })
    } else if (allFailed) {
      state = buildState('allFailed', '没有成功获取书目', searchAllFailedMessage(errors.length), {
        id: 'search-all-failed-retry',
        label: searching ? '重试中…' : '重试失败源',
        disabled: searching || (v?.retryableCount ?? 0) === 0,
        action: 'retry-failed',
      })
    } else if (emptyState) {
      state = buildState('empty', '没有找到相关书籍', searchEmptyMessage(scopeLabel, key), {
        id: 'search-empty-retry', label: searching ? '搜索中…' : '重试', disabled: searching,
        action: 'search-submit', payload: JSON.stringify({ key: key.trim() }),
      })
    }
    if (state) y += state.card.height + 18

    // -- 失败源/跳过源区(errors||skipped;可与状态面板并存,同旧 DOM) --
    let failures: SearchGeomData['failures'] = null
    if (errors.length || skipped.length) {
      const failuresOpen = Boolean(v?.failuresOpen)
      let countText: string | null = null
      let countRect: SemanticRect | null = null
      let toggle: SemanticRect | null = null
      let toggleLabel = ''
      let retry: SemanticRect | null = null
      if (errors.length) {
        countText = searchFailureCountText(errors.length)
        const countW = Math.ceil(measure(countText, 13))
        countRect = { x: cx, y: y + 7, width: countW, height: 18 }
        controls.push({
          id: 'search-failure-count', role: 'status', name: countText, focusable: false,
          rect: countRect, region: 'home', action: null,
        })
        toggleLabel = failuresOpen ? '收起' : '展开'
        const toggleW = Math.ceil(measure(toggleLabel, 12)) + 20
        toggle = { x: cx + countW + 12, y, width: toggleW, height: 32 }
        controls.push({
          id: 'search-failures-toggle', role: 'button', name: toggleLabel, focusable: true,
          rect: toggle, region: 'home',
          states: { expanded: failuresOpen },
          action: () => {
            this.geomDirty = true
            this.searchAction('search-failures-toggle')
            this.requestFrame()
          },
        })
        const retryable = v?.retryableCount ?? 0
        if (!searching && !failure && !allFailed && retryable > 0) {
          const retryW = Math.ceil(measure('重试失败源', 12)) + 20
          retry = { x: toggle.x + toggleW + 8, y, width: retryW, height: 32 }
          controls.push({
            id: 'search-retry', role: 'button', name: '重试失败源', focusable: true,
            rect: retry, region: 'home',
            action: () => {
              this.geomDirty = true
              this.searchAction('retry-failed')
              this.requestFrame()
            },
          })
        }
        y += 32 + 8
      }
      const items: Array<{ id: string; text: string; rect: SemanticRect }> = []
      let listRect: SemanticRect | null = null
      if (errors.length && failuresOpen) {
        let itemY = y
        errors.forEach((err, i) => {
          const itemText = searchErrorItemText(err)
          const lines = wrapText(itemText, cw - 24, 12.5, measure)
          const h = lines.length * 18 + 6
          const rect: SemanticRect = { x: cx + 12, y: itemY, width: cw - 24, height: h }
          items.push({ id: `search-failure-${i}`, text: itemText, rect })
          controls.push({
            id: `search-failure-${i}`, role: 'listitem', name: itemText, focusable: false,
            rect, region: 'home', action: null,
          })
          itemY += h + 2
        })
        listRect = { x: cx, y: y - 2, width: cw, height: Math.max(0, itemY - y) }
        y = itemY + 6
      }
      let skippedText: string | null = null
      let skippedRect: SemanticRect | null = null
      if (skipped.length) {
        skippedText = searchSkippedMessage(skipped)
        const lines = wrapText(skippedText, cw, 12.5, measure)
        skippedRect = { x: cx, y, width: cw, height: lines.length * 18 }
        controls.push({
          id: 'search-skipped', role: 'status', name: skippedText, focusable: false,
          rect: skippedRect, region: 'home', action: null,
        })
        y += lines.length * 18 + 8
      }
      failures = { countText, countRect, toggle, toggleLabel, retry, items, listRect, skippedText, skippedRect }
    }

    const contentHeight = Math.max(0, y - layout.main.y + 24)
    this.searchGeomData = {
      contentHeight,
      heading,
      subtitle,
      subtitleRect,
      field,
      clear,
      submit,
      submitLabel,
      submitDisabled,
      scope,
      exact,
      cancel,
      progressText,
      progressRect,
      history: historyItems,
      historyKicker,
      landing,
      resultsHeading,
      results: resultRows,
      state,
      failures,
    }
    this.maxScroll = layout.maxScrollFor(contentHeight)
    this.scrollOffset = clamp(this.scrollOffset, 0, this.maxScroll)
    this.controls = controls
    if (this.focusId && !controls.some((c) => c.id === this.focusId)) this.focusId = null
    this.builtRoute = this.route
  }

  /** #t208b 发现几何构建(旧 DOM App.vue L10259–10443 唯一口径;分支链同序)。
   *  坐标一律内容列绝对坐标(cx=layout.homeContent.left,t208a-fix 教训)。 */
  private rebuildExploreGeometry(
    layout: GpuAppShellLayout,
    controls: Control[],
    measure: (t: string, s: number) => number,
  ): void {
    this.exploreHeadingNodes = []
    const v = normalizeExploreView(this.explore)
    const cx = layout.homeContent.left
    const cw = layout.homeContent.width
    const sources = v.sources ?? []
    const groups = v.groups ?? []
    const books = v.books ?? []
    const active = v.active ?? null
    const error = String(v.error ?? '')
    const loading = v.loading === true
    const busy = v.busy === true
    const page = typeof v.page === 'number' && v.page > 0 ? v.page : 0
    const hasMore = v.hasMore === true
    const expandedSet = new Set(v.expanded ?? [])
    const queryText = v.query ?? ''

    // -- 分支链(旧 DOM L10273–10374:链 A 独立 v-if;链 B v-if/else-if 顺序) -------
    const showLoadError = !!error && sources.length > 0 && !active
    const showLoadingCategories = loading && groups.length === 0
    const showLoadErrorEmpty = !showLoadingCategories && sources.length === 0 && !!error
    const showNoSources = !showLoadingCategories && !showLoadErrorEmpty && sources.length === 0
    const showList = !showLoadingCategories && !showLoadErrorEmpty && !showNoSources && !active
    const showResults = !showLoadingCategories && !showLoadErrorEmpty && !showNoSources && !!active

    let y = layout.main.y + (layout.navMode === 'side' ? 24 : 16)

    // -- 页头:h2「按分类找书」+ 刷新钮 + 副标 ---------------------------------
    const heading: SemanticRect = { x: cx, y, width: cw, height: 28 }
    this.exploreHeadingNodes.push({ id: 'explore-heading', role: 'heading', name: '按分类找书', rect: heading })
    const refreshLabel = exploreRefreshLabel(loading)
    const refreshW = Math.max(88, Math.ceil(measure(refreshLabel, 13)) + 32)
    const refreshRect: SemanticRect = { x: cx + cw - refreshW, y, width: refreshW, height: 36 }
    controls.push({
      id: 'explore-refresh', role: 'button', name: refreshLabel, focusable: true,
      rect: refreshRect, region: 'home',
      states: { disabled: loading },
      action: () => {
        this.geomDirty = true
        this.exploreAction('explore-refresh')
        this.requestFrame()
      },
    })
    y += 36 + 6
    const subtitle = exploreSubtitle(sources.length)
    const subtitleRect: SemanticRect = { x: cx, y, width: cw, height: 18 }
    y += 18 + 14

    /** StatePanel 式面板(链 A/B②/书目错误/书目空共用;search buildState 同口径)。 */
    const buildPanel = (
      id: string,
      role: 'alert' | 'status',
      title: string,
      message: string,
      actionSpec: { id: string; label: string; disabled: boolean; action: GpuExploreAction; payload?: string } | null,
    ): ExplorePanelGeom => {
      const pad = 20
      const textW = Math.max(120, cw - 64 - pad)
      const msgLines = wrapText(message, textW, 13, measure)
      const msgH = Math.max(20, msgLines.length * 20)
      const actionW = actionSpec ? Math.max(88, Math.ceil(measure(actionSpec.label, 13)) + 32) : 0
      const cardH = actionSpec ? 18 + 24 + 6 + msgH + 14 + 40 + pad : 18 + 24 + 6 + msgH + pad
      const card: SemanticRect = { x: cx, y, width: cw, height: cardH }
      const titleRect: SemanticRect = { x: cx + 64, y: y + 16, width: textW, height: 24 }
      const messageRect: SemanticRect = { x: cx + 64, y: y + 46, width: textW, height: msgH }
      const action: SemanticRect = actionSpec
        ? { x: cx + pad, y: y + cardH - 60, width: actionW, height: 40 }
        : { x: cx + pad, y, width: 0, height: 0 }
      controls.push({
        id, role, name: title, focusable: false, rect: card, region: 'home', action: null,
      })
      if (actionSpec) {
        const spec = actionSpec
        controls.push({
          id: spec.id, role: 'button', name: spec.label, focusable: true,
          rect: action, region: 'home',
          states: { disabled: spec.disabled },
          action: () => {
            this.geomDirty = true
            this.exploreAction(spec.action, spec.payload)
            this.requestFrame()
          },
        })
      }
      y += cardH + 14
      return {
        card,
        title,
        titleRect,
        message,
        messageRect,
        action,
        actionId: actionSpec?.id ?? '',
        actionLabel: actionSpec?.label ?? '',
        actionDisabled: actionSpec?.disabled ?? false,
      }
    }

    // -- 链 A:有源加载失败(explore-load-error + explore-error-retry) --------------
    const loadError = showLoadError
      ? buildPanel('explore-load-error', 'alert', EXPLORE_LOAD_ERROR_TITLE, error, {
          id: 'explore-error-retry',
          label: exploreRetryLabel(loading),
          disabled: loading,
          action: 'explore-retry-groups',
        })
      : null

    // -- 链 B①:分类加载中(状态文本,role=status) ----------------------------------
    let loadingCategories: { text: string; rect: SemanticRect } | null = null
    if (showLoadingCategories) {
      const text = '正在加载分类…'
      const rect: SemanticRect = { x: cx, y, width: cw, height: 20 }
      controls.push({
        id: 'explore-loading', role: 'status', name: text, focusable: false,
        rect, region: 'home', action: null,
      })
      loadingCategories = { text, rect }
      y += 20 + 16
    }

    // -- 链 B②:无源加载失败(explore-load-error-empty) ----------------------------
    const loadErrorEmpty = showLoadErrorEmpty
      ? buildPanel('explore-load-error-empty', 'alert', EXPLORE_LOAD_ERROR_TITLE, error, {
          id: 'explore-error-retry-empty',
          label: exploreRetryLabel(loading),
          disabled: loading,
          action: 'explore-retry-groups',
        })
      : null

    // -- 链 B③:无可发现源(去书源 + 重新检查) -------------------------------------
    let noSources: ExploreGeomData['noSources'] = null
    if (showNoSources) {
      const pad = 20
      const textW = Math.max(120, cw - 64 - pad)
      const msgLines = wrapText(EXPLORE_EMPTY_MESSAGE, textW, 13, measure)
      const msgH = Math.max(20, msgLines.length * 20)
      const gotoLabel = '去书源'
      const retryLabel = exploreEmptyRetryLabel(loading)
      const gotoW = Math.max(88, Math.ceil(measure(gotoLabel, 13)) + 32)
      const retryW = Math.max(88, Math.ceil(measure(retryLabel, 13)) + 32)
      const cardH = 18 + 24 + 6 + msgH + 14 + 40 + pad
      const card: SemanticRect = { x: cx, y, width: cw, height: cardH }
      const titleRect: SemanticRect = { x: cx + 64, y: y + 16, width: textW, height: 24 }
      const messageRect: SemanticRect = { x: cx + 64, y: y + 46, width: textW, height: msgH }
      const goto: SemanticRect = { x: cx + pad, y: y + cardH - 60, width: gotoW, height: 40 }
      const retry: SemanticRect = { x: cx + pad + gotoW + 12, y: y + cardH - 60, width: retryW, height: 40 }
      controls.push({
        id: 'explore-empty', role: 'status', name: EXPLORE_EMPTY_TITLE, focusable: false,
        rect: card, region: 'home', action: null,
      })
      controls.push({
        id: 'explore-goto-sources', role: 'button', name: gotoLabel, focusable: true,
        rect: goto, region: 'home',
        action: () => {
          this.geomDirty = true
          this.exploreAction('explore-goto-sources')
          this.requestFrame()
        },
      })
      controls.push({
        id: 'explore-empty-retry', role: 'button', name: retryLabel, focusable: true,
        rect: retry, region: 'home',
        states: { disabled: loading },
        action: () => {
          this.geomDirty = true
          this.exploreAction('explore-retry-groups')
          this.requestFrame()
        },
      })
      noSources = { card, titleRect, messageRect, goto, retry, retryLabel, retryDisabled: loading }
      y += cardH + 14
    }

    // -- 链 B④:源列表(工具行 + sections + 卡片) ---------------------------------
    let queryField: SemanticRect | null = null
    let list: ExploreGeomData['list'] = null
    let filterEmpty: ExploreGeomData['filterEmpty'] = null
    if (showList) {
      const sectionsAll = exploreSectionsOf(groups)
      const sections = exploreFilterSections(sectionsAll, queryText)
      const total = exploreTotalSources(sections)
      // 工具行:筛选 input(原生叠层)+「共 N 个源」
      const countText = exploreCountLabel(total)
      const countW = Math.ceil(measure(countText, 13)) + 8
      const fieldW = Math.max(120, cw - countW - 12)
      queryField = { x: cx, y, width: fieldW, height: 40 }
      // 字段语义节点(SemanticRole 无 searchbox,借 status 承载字段名;同 search-key 口径)。
      controls.push({
        id: EXPLORE_QUERY_FIELD, role: 'status', name: '筛选书源分类', focusable: false,
        rect: queryField, region: 'home', action: null,
      })
      const countRect: SemanticRect = { x: cx + fieldW + 12, y: y + 10, width: countW, height: 20 }
      y += 40 + 14
      const sectionGeoms: ExploreSectionGeom[] = []
      let cardIndex = 0
      let chipIndex = 0
      for (let si = 0; si < sections.length; si++) {
        const section = sections[si]
        const titleRect: SemanticRect = { x: cx, y, width: Math.max(60, cw - 90), height: 22 }
        const secCountText = exploreSectionCountLabel(section.items.length)
        const secCountW = Math.ceil(measure(secCountText, 13)) + 8
        const secCountRect: SemanticRect = { x: cx + cw - secCountW, y: y + 2, width: secCountW, height: 18 }
        this.exploreHeadingNodes.push({ id: `explore-section-${si}`, role: 'heading', name: section.name, rect: titleRect })
        y += 22 + 8
        const cards: ExploreCardGeom[] = []
        for (const group of section.items) {
          const nameText = exploreSourceTitle(group)
          const groupText = exploreGroupName(group)
          const categories = Array.isArray(group.categories) ? group.categories : []
          const countText = String(categories.length)
          const expanded = expandedSet.has(String(group.source?.bookSourceUrl ?? ''))
          const cardPad = 12
          const innerW = cw - cardPad * 2
          // chips 相对布局(先算内容高,再落卡)
          const visCats = exploreVisibleCategories(group, expanded)
          const moreLabel = exploreMoreLabel(group, expanded)
          type ChipRel = { text: string; url: string; w: number; active: boolean; isMore: boolean }
          const chipRels: ChipRel[] = []
          for (const cat of visCats) {
            const chipW = Math.min(Math.ceil(measure(cat.name, 13)) + 24, innerW)
            chipRels.push({
              text: cat.name,
              url: cat.url,
              w: chipW,
              active: exploreIsActiveCategory(active, group, cat),
              isMore: false,
            })
          }
          if (moreLabel) {
            chipRels.push({ text: moreLabel, url: '', w: Math.min(Math.ceil(measure(moreLabel, 13)) + 24, innerW), active: false, isMore: true })
          }
          // 流式换行(行高 30,间距 8)
          let relX = 0
          let relY = 0
          let rows = 0
          for (const c of chipRels) {
            if (relX > 0 && relX + c.w > innerW) {
              relX = 0
              relY += 30 + 8
              rows++
            }
            relX += c.w + 8
            rows = Math.max(rows, relY > 0 ? rows + 1 : 1)
          }
          const chipsH = chipRels.length === 0 ? 0 : relY + 30
          // 错误/无分类/ chips 三态互斥内容高
          const errText = String(group.error ?? '')
          let contentH: number
          if (errText) {
            const lines = wrapText(errText, innerW, 13, measure)
            contentH = Math.max(18, lines.length * 18)
          } else if (categories.length === 0) {
            contentH = 18
          } else {
            contentH = chipsH
          }
          const cardH = cardPad + 42 + 6 + contentH + cardPad
          const card: SemanticRect = { x: cx, y, width: cw, height: cardH }
          const nameRect: SemanticRect = { x: cx + cardPad, y: y + cardPad, width: innerW - 56, height: 20 }
          const groupRect: SemanticRect = { x: cx + cardPad, y: y + cardPad + 22, width: innerW - 56, height: 16 }
          const cntW = Math.ceil(measure(countText, 13)) + 8
          const cntRect: SemanticRect = { x: cx + cw - cardPad - cntW, y: y + cardPad, width: cntW, height: 18 }
          const contentY = y + cardPad + 42 + 6
          let errorText: string | null = null
          let errorRect: SemanticRect | null = null
          let noCategoryText: string | null = null
          let noCategoryRect: SemanticRect | null = null
          const chips: ExploreCardGeom['chips'] = []
          let more: ExploreCardGeom['more'] = null
          if (errText) {
            errorText = errText
            errorRect = { x: cx + cardPad, y: contentY, width: innerW, height: Math.max(18, contentH) }
          } else if (categories.length === 0) {
            noCategoryText = exploreNoCategoryText
            noCategoryRect = { x: cx + cardPad, y: contentY, width: innerW, height: 18 }
          } else {
            let cx2 = cx + cardPad
            let cy2 = contentY
            for (const c of chipRels) {
              if (cx2 > cx + cardPad && cx2 + c.w > cx + cw - cardPad) {
                cx2 = cx + cardPad
                cy2 += 30 + 8
              }
              const rect: SemanticRect = { x: cx2, y: cy2, width: c.w, height: 30 }
              if (c.isMore) {
                more = { id: `explore-more-categories-${cardIndex}`, label: c.text, rect }
              } else {
                chips.push({ id: `explore-chip-${chipIndex}`, text: c.text, rect, active: c.active, url: c.url })
                chipIndex++
              }
              cx2 += c.w + 8
            }
          }
          controls.push({
            id: `explore-card-${cardIndex}`, role: 'listitem', name: nameText, focusable: false,
            rect: card, region: 'home', action: null,
          })
          for (const chip of chips) {
            controls.push({
              id: chip.id, role: 'button', name: chip.text, focusable: true,
              rect: chip.rect, region: 'home',
              states: { selected: chip.active },
              action: () => {
                this.geomDirty = true
                this.exploreAction('explore-select-category', JSON.stringify({
                  sourceUrl: String(group.source?.bookSourceUrl ?? ''),
                  categoryUrl: chip.url,
                }))
                this.requestFrame()
              },
            })
          }
          if (more) {
            const m = more
            controls.push({
              id: m.id, role: 'button', name: m.label, focusable: true,
              rect: m.rect, region: 'home',
              action: () => {
                this.geomDirty = true
                this.exploreAction('explore-toggle-expand', JSON.stringify({
                  sourceUrl: String(group.source?.bookSourceUrl ?? ''),
                }))
                this.requestFrame()
              },
            })
          }
          cards.push({
            key: `explore-card-${cardIndex}`,
            card,
            nameText,
            nameRect,
            groupText,
            groupRect,
            countText,
            countRect: cntRect,
            errorText,
            errorRect,
            noCategoryText,
            noCategoryRect,
            chips,
            more,
          })
          cardIndex++
          y += cardH + 10
        }
        sectionGeoms.push({
          key: `explore-section-${si}`,
          titleText: section.name,
          titleRect,
          countText: secCountText,
          countRect: secCountRect,
          cards,
        })
        y += 12
      }
      list = { countText, countRect, sections: sectionGeoms }
      // 筛选空态(旧 DOM exploreFilteredSections.length===0 的 StatePanel)
      if (sections.length === 0) {
        const pad = 20
        const textW = Math.max(120, cw - 64 - pad)
        const msgLines = wrapText(EXPLORE_FILTER_EMPTY_MESSAGE, textW, 13, measure)
        const msgH = Math.max(20, msgLines.length * 20)
        const actionW = Math.max(88, Math.ceil(measure('清空筛选', 13)) + 32)
        const cardH = 18 + 24 + 6 + msgH + 14 + 40 + pad
        const card: SemanticRect = { x: cx, y, width: cw, height: cardH }
        const titleRect: SemanticRect = { x: cx + 64, y: y + 16, width: textW, height: 24 }
        const messageRect: SemanticRect = { x: cx + 64, y: y + 46, width: textW, height: msgH }
        const action: SemanticRect = { x: cx + pad, y: y + cardH - 60, width: actionW, height: 40 }
        controls.push({
          id: 'explore-filter-empty', role: 'status', name: EXPLORE_FILTER_EMPTY_TITLE, focusable: false,
          rect: card, region: 'home', action: null,
        })
        controls.push({
          id: 'explore-clear-filter', role: 'button', name: '清空筛选', focusable: true,
          rect: action, region: 'home',
          action: () => {
            this.geomDirty = true
            this.exploreAction('explore-clear-filter')
            this.requestFrame()
          },
        })
        filterEmpty = { card, titleRect, messageRect, action }
        y += cardH + 14
      }
    }

    // -- 链 B⑤:分类结果页 ---------------------------------------------------------
    let detail: ExploreGeomData['detail'] = null
    if (showResults && active) {
      const kickerText = String(active.sourceName ?? '')
      const closeLabel = '换个分类'
      const closeW = Math.max(88, Math.ceil(measure(closeLabel, 13)) + 32)
      const closeRect: SemanticRect = { x: cx + cw - closeW, y, width: closeW, height: 36 }
      const kickerRect: SemanticRect = { x: cx, y, width: Math.max(60, cw - closeW - 12), height: 16 }
      const activeNameRect: SemanticRect = { x: cx, y: y + 18, width: Math.max(60, cw - closeW - 12), height: 26 }
      controls.push({
        id: 'explore-close-category', role: 'button', name: closeLabel, focusable: true,
        rect: closeRect, region: 'home',
        action: () => {
          this.geomDirty = true
          this.exploreAction('explore-close-category')
          this.requestFrame()
        },
      })
      this.exploreHeadingNodes.push({ id: 'explore-active-name', role: 'heading', name: String(active.name ?? ''), rect: activeNameRect })
      y += 48 + 6
      const subText = exploreBooksSubLabel(books.length, page)
      const subRect: SemanticRect = { x: cx, y, width: cw, height: 18 }
      y += 18 + 12

      let loadingBooks: { text: string; rect: SemanticRect } | null = null
      const rows: ExploreGeomData['detail'] extends null ? never : Array<{
        book: GpuExploreBook
        rect: SemanticRect
        cover: SemanticRect
        textX: number
        textWidth: number
        ariaLabel: string
      }> = []
      let listRect: SemanticRect = { x: cx, y, width: cw, height: 0 }
      if (busy && books.length === 0) {
        const text = '正在加载书目…'
        const rect: SemanticRect = { x: cx, y, width: cw, height: 20 }
        controls.push({
          id: 'explore-books-loading', role: 'status', name: text, focusable: false,
          rect, region: 'home', action: null,
        })
        loadingBooks = { text, rect }
        y += 20 + 16
      } else if (books.length > 0) {
        const laid = exploreBookRows({ width: cw, startY: y, count: books.length, x: cx })
        for (let i = 0; i < laid.rows.length; i++) {
          const row = laid.rows[i]
          const book = books[i]
          const ariaLabel = exploreBookAriaLabel(book)
          rows.push({
            book,
            rect: row.rect,
            cover: row.cover,
            textX: row.textX,
            textWidth: row.textWidth,
            ariaLabel,
          })
          controls.push({
            id: `explore-book-${i}`, role: 'button', name: ariaLabel, focusable: true,
            rect: row.rect, region: 'home',
            action: () => {
              this.exploreAction('explore-open-book', JSON.stringify({ index: i, bookUrl: book?.bookUrl, origin: book?.origin }))
            },
          })
        }
        listRect = { x: cx, y, width: cw, height: Math.max(0, laid.endY - y) }
        y = laid.endY + 12
      }

      let booksError: ExplorePanelGeom | null = null
      let booksEmpty: ExplorePanelGeom | null = null
      if (error) {
        booksError = buildPanel('explore-books-error', 'alert', EXPLORE_BOOKS_ERROR_TITLE, error, {
          id: 'explore-books-retry',
          label: exploreRetryLabel(busy),
          disabled: busy,
          action: 'explore-books-retry',
          payload: JSON.stringify({ page: page || 1 }),
        })
      } else if (!busy && books.length === 0) {
        booksEmpty = buildPanel('explore-books-empty', 'status', EXPLORE_BOOKS_EMPTY_TITLE, EXPLORE_BOOKS_EMPTY_MESSAGE, {
          id: 'explore-books-empty-retry',
          label: '重试',
          disabled: busy,
          action: 'explore-books-empty-retry',
          payload: JSON.stringify({ page: page || 1 }),
        })
      }

      let loadMore: { rect: SemanticRect; label: string; disabled: boolean } | null = null
      let noMore: { text: string; rect: SemanticRect } | null = null
      if (hasMore && !error) {
        const label = exploreLoadMoreLabel(busy)
        const w = Math.max(120, Math.ceil(measure(label, 13)) + 32)
        const rect: SemanticRect = { x: cx + Math.round((cw - w) / 2), y, width: w, height: 40 }
        controls.push({
          id: 'explore-more', role: 'button', name: label, focusable: true,
          rect, region: 'home',
          states: { disabled: busy },
          action: () => {
            this.geomDirty = true
            this.exploreAction('explore-load-more', JSON.stringify({ page: page + 1 }))
            this.requestFrame()
          },
        })
        loadMore = { rect, label, disabled: busy }
        y += 40 + 12
      } else if (!error && books.length > 0) {
        const text = '没有更多了'
        const rect: SemanticRect = { x: cx, y, width: cw, height: 18 }
        controls.push({
          id: 'explore-no-more', role: 'status', name: text, focusable: false,
          rect, region: 'home', action: null,
        })
        noMore = { text, rect }
        y += 18 + 12
      }

      detail = {
        kickerText,
        kickerRect,
        heading: activeNameRect,
        closeCategory: closeRect,
        subText,
        subRect,
        loadingBooks,
        rows,
        listRect,
        booksError,
        booksEmpty,
        loadMore,
        noMore,
      }
    }

    const contentHeight = Math.max(0, y - layout.main.y + 8)
    this.exploreGeomData = {
      contentHeight,
      heading,
      refresh: { rect: refreshRect, label: refreshLabel, disabled: loading },
      subtitle,
      subtitleRect,
      query: queryField,
      loadError,
      loadingCategories,
      loadErrorEmpty,
      noSources,
      list,
      filterEmpty,
      detail,
    }
    this.maxScroll = layout.maxScrollFor(contentHeight)
    this.scrollOffset = clamp(this.scrollOffset, 0, this.maxScroll)
    this.controls = controls
    if (this.focusId && !controls.some((c) => c.id === this.focusId)) this.focusId = null
    this.builtRoute = this.route
  }

  // ---------------------------------------------------------------------------
  // #t209a 书源列表(旧 DOM L10293–10533 口径;视图驱动,无本地状态机)
  // ---------------------------------------------------------------------------

  /** #t209a 书源列表几何构建。坐标一律内容列绝对坐标(cx=layout.homeContent.left,
   *  t208a-fix 教训);动作只上抛,开合/选中/计数以宿主回声 view 为准。 */
  /** #t209c 字典导入「选择文件」:原生文件选择器读文本后上抛 dict-import-file
   *  {name,text}(选文件即导入=宿主在 file 事件里直接 importDicts;壳只上抛,
   *  取消不上抛;读取失败隔离)。与 sourcesPickImportFile 同口径。 */
  private async sourcesDictPickImportFile(): Promise<void> {
    try {
      const pick = this.options.onPickFile ?? pickNativeFile
      const file = await pick('application/json,.json')
      if (!file) return
      const text = await file.text()
      this.sourcesAction('dict-import-file', dictImportFilePayload(file.name ?? '', text))
    } catch {
      /* 隔离:读取失败不抛壳外 */
    }
  }

  /**
   * #t209c 字典分区内容构建(提示→列表/空态→导出行→导入区→试查区→编辑器卡)。
   * 容器/列表先声明、行内钮后声明(hitTestControls 后声明者在上;容器后声明会挡
   * 全部行内钮,t209a 教训)。返回几何 + 内容流结束 y。
   */
  private buildSourcesDictSection(
    controls: Control[],
    cx: number,
    cw: number,
    startY: number,
    dict: GpuDictView,
    busy: boolean,
  ): { geom: SourcesDictGeom; endY: number } {
    const rules = dict.rules ?? []
    const n = rules.length
    const enabledCount = dict.enabledCount ?? rules.filter((r) => r.enabled !== false).length
    const importText = dict.importText ?? ''
    const query = dict.query ?? ''
    const results = dict.results ?? []
    const editing = dict.editing ?? null
    const activeResult = dict.activeResult ?? null
    const activeResultKind = activeResult ? (activeResult.ok === true ? 'ok' : 'err') : null
    let y = startY

    // -- 提示行 --
    const hint: SemanticRect = { x: cx, y, width: cw, height: 18 }
    controls.push({
      id: 'dict-hint', role: 'status', name: DICT_HINT_TEXT, focusable: false,
      rect: hint, region: 'home', action: null,
    })
    y += 18 + 12

    // -- 规则列表 / 空态(容器先声明,行内钮后声明) --
    const rowsResult = dictRowLayout({ width: cw, x: cx, startY: y, count: n })
    let emptyGeom: SourcesDictEmptyLayout | null = null
    if (n > 0 && rowsResult.list) {
      controls.push({
        id: 'dict-list', role: 'list', name: `字典列表 ${n} 项`, focusable: false,
        rect: rowsResult.list, region: 'home', action: null,
      })
      for (let i = 0; i < n; i++) {
        const rl = rowsResult.rows[i]
        const rule = rules[i]
        const rowId = rule.id ?? ''
        const ruleName = dictRuleName(rule)
        controls.push({
          id: `dict-row-${i}`, role: 'listitem', name: dictRowAriaLabel(rule), focusable: false,
          rect: rl.rect, region: 'home', action: null,
        })
        controls.push({
          id: `dict-toggle-${i}`, role: 'button', name: ruleName, focusable: true,
          rect: rl.toggle, region: 'home',
          states: { checked: rule.enabled !== false },
          action: () => this.sourcesAction('dict-toggle', dictRulePayload(i, rowId)),
        })
        // #t209c 分组标签按数据建:仅当规则确有非空分组才建节点。dictRowLayout 的 group 是
        // 位置性预留(不反映数据),无分组规则不应有 dict-group 节点(E2E「d3 无分组」口径)。
        if (rl.group && rule.group && rule.group.trim() !== '') {
          controls.push({
            id: `dict-group-${i}`, role: 'status', name: rule.group, focusable: false,
            rect: rl.group, region: 'home', action: null,
          })
        }
        controls.push({
          id: `dict-url-${i}`, role: 'status', name: rule.url ?? '', focusable: false,
          rect: rl.url, region: 'home', action: null,
        })
        controls.push({
          id: `dict-up-${i}`, role: 'button', name: '上移', focusable: true,
          rect: rl.buttons.up, region: 'home',
          states: { disabled: i === 0 },
          action: () => this.sourcesAction('dict-move', dictMovePayload(i, -1)),
        })
        controls.push({
          id: `dict-down-${i}`, role: 'button', name: '下移', focusable: true,
          rect: rl.buttons.down, region: 'home',
          states: { disabled: i === n - 1 },
          action: () => this.sourcesAction('dict-move', dictMovePayload(i, 1)),
        })
        controls.push({
          id: `dict-edit-${i}`, role: 'button', name: '编辑', focusable: true,
          rect: rl.buttons.edit, region: 'home',
          states: { disabled: busy },
          action: () => this.sourcesAction('dict-edit', dictRulePayload(i, rowId)),
        })
        controls.push({
          id: `dict-delete-${i}`, role: 'button', name: '删除', focusable: true,
          rect: rl.buttons.delete, region: 'home',
          states: { disabled: busy },
          action: () => this.sourcesAction('dict-delete', dictRulePayload(i, rowId)),
        })
      }
      y = rowsResult.endY
    } else {
      emptyGeom = dictEmptyLayout({ width: cw, x: cx, startY: y })
      if (emptyGeom) {
        controls.push({
          id: 'dict-empty', role: 'status',
          name: `${DICT_EMPTY_TITLE_TEXT} ${DICT_EMPTY_DESC_TEXT}`, focusable: false,
          rect: emptyGeom.container, region: 'home', action: null,
        })
        controls.push({
          id: 'dict-empty-add', role: 'button', name: DICT_ADD_LABEL, focusable: true,
          rect: emptyGeom.add, region: 'home',
          action: () => this.sourcesAction('dict-add'),
        })
        y = emptyGeom.endY
      }
    }

    // -- 导出钮 --
    const exportRect: SemanticRect = { x: cx, y, width: 88, height: 36 }
    controls.push({
      id: 'dict-export', role: 'button', name: DICT_EXPORT_LABEL, focusable: true,
      rect: exportRect, region: 'home',
      states: { disabled: busy },
      action: () => this.sourcesAction('dict-export'),
    })
    y += 36 + 14

    // -- 导入区(textarea + 选文件/导入钮 + 消息行) --
    const importGeom = dictImportLayout({ width: cw, x: cx, startY: y })
    controls.push({
      id: 'dict-import-text', role: 'status', name: '字典 JSON', focusable: false,
      rect: importGeom.textarea, region: 'home', action: null,
    })
    controls.push({
      id: 'dict-import-file', role: 'button', name: DICT_IMPORT_FILE_LABEL, focusable: true,
      rect: importGeom.file, region: 'home',
      action: () => { void this.sourcesDictPickImportFile() },
    })
    const importDisabled = busy || dict.importEnabled === false || importText.trim() === ''
    controls.push({
      id: 'dict-import-submit', role: 'button', name: DICT_IMPORT_SUBMIT_LABEL, focusable: true,
      rect: importGeom.submit, region: 'home',
      states: { disabled: importDisabled },
      action: () => this.sourcesAction('dict-import-submit'),
    })
    // #t209c 消息行常驻(dict-message 在语义 id 集合内恒在);无导入消息时回退稳定可及名,
    // 避免 SemanticRegistry.upsert 对空 name 抛错(ui-semantic.ts「requires a non-empty name」)。
    controls.push({
      id: 'dict-message', role: 'status',
      name: dict.message && dict.message.trim() !== '' ? dict.message : '导入消息',
      focusable: false, rect: importGeom.message, region: 'home', action: null,
    })
    y = importGeom.endY

    // -- 试查区(query + 试查钮 + hint;空态/结果态) --
    const trialState: 'empty' | 'query' | 'results' =
      enabledCount === 0 ? 'empty' : results.length > 0 ? 'results' : 'query'
    const trial = dictTrialLayout({
      width: cw, x: cx, startY: y, state: trialState,
      resultCount: results.length, activeResultKind,
    })
    controls.push({
      id: 'dict-query', role: 'status', name: '试查词', focusable: false,
      rect: trial.query, region: 'home', action: null,
    })
    const lookupDisabled = dict.trialBusy === true || dict.lookupDisabled === true || query.trim() === ''
    controls.push({
      id: 'dict-lookup', role: 'button', name: dictLookupLabel(dict.trialBusy === true), focusable: true,
      rect: trial.lookup, region: 'home',
      states: { disabled: lookupDisabled },
      action: () => this.sourcesAction('dict-lookup'),
    })
    controls.push({
      id: 'dict-lookup-hint', role: 'status', name: dictTrialHintText(enabledCount), focusable: false,
      rect: trial.hint, region: 'home', action: null,
    })
    if (trialState === 'empty' && trial.empty) {
      controls.push({
        id: 'dict-trial-empty', role: 'status',
        name: `${DICT_TRIAL_EMPTY_TITLE_TEXT} ${DICT_TRIAL_EMPTY_DESC_TEXT}`, focusable: false,
        rect: { x: trial.empty.title.x, y: trial.empty.title.y, width: trial.empty.title.width, height: 44 },
        region: 'home', action: null,
      })
      controls.push({
        id: 'dict-trial-empty-add', role: 'button', name: DICT_ADD_LABEL, focusable: true,
        rect: trial.empty.add, region: 'home',
        action: () => this.sourcesAction('dict-add'),
      })
    } else if (trialState === 'results') {
      if (trial.tabs) {
        controls.push({
          id: 'dict-result-tabs', role: 'tablist', name: '试查结果', focusable: false,
          rect: trial.tabs, region: 'home', action: null,
        })
      }
      const activeId = activeResult?.id ?? dict.activeTab ?? ''
      trial.tabRects.forEach((tr, i) => {
        const res = results[i]
        controls.push({
          id: `dict-result-tab-${i}`, role: 'tab', name: dictResultTabLabel(res), focusable: true,
          rect: tr, region: 'home',
          states: { selected: res != null && res.id != null && res.id === activeId },
          action: () => this.sourcesAction('dict-result-tab', dictIdPayload(res?.id ?? '')),
        })
      })
      if (trial.result) {
        controls.push({
          id: 'dict-result', role: 'status', name: '查询结果', focusable: false,
          rect: trial.result.card, region: 'home', action: null,
        })
        if (trial.result.text) {
          controls.push({
            id: 'dict-result-text', role: 'status', name: dictResultText(activeResult), focusable: false,
            rect: trial.result.text, region: 'home', action: null,
          })
        }
        if (trial.result.copy) {
          controls.push({
            id: 'dict-result-copy', role: 'button', name: '复制', focusable: true,
            rect: trial.result.copy, region: 'home',
            action: () => this.sourcesAction('dict-result-copy', dictIdPayload(activeResult?.id ?? '')),
          })
        }
        if (trial.result.open) {
          controls.push({
            id: 'dict-result-open', role: 'button', name: '打开', focusable: true,
            rect: trial.result.open, region: 'home',
            states: { disabled: !(activeResult?.url ?? '') },
            action: () => this.sourcesAction('dict-result-open', dictIdPayload(activeResult?.id ?? '')),
          })
        }
        if (trial.result.url) {
          controls.push({
            id: 'dict-result-url', role: 'status', name: activeResult?.url ?? '', focusable: false,
            rect: trial.result.url, region: 'home', action: null,
          })
        }
        if (trial.result.error) {
          controls.push({
            id: 'dict-result-error', role: 'status', name: dictResultErrorText(activeResult), focusable: false,
            rect: trial.result.error, region: 'home', action: null,
          })
        }
      }
    }
    y = trial.endY

    // -- 编辑器卡(editing.open 才有) --
    let editorGeom: SourcesDictEditorLayout | null = null
    if (editing?.open === true) {
      editorGeom = dictEditorLayout({ width: cw, x: cx, startY: y })
      if (editorGeom) {
        const ef = editorGeom.fields
        controls.push({
          id: 'dict-editor', role: 'status', name: '字典编辑器', focusable: false,
          rect: editorGeom.card, region: 'home', action: null,
        })
        controls.push({
          id: 'dict-editor-title', role: 'status', name: dictEditorTitle(editing.name), focusable: false,
          rect: editorGeom.title, region: 'home', action: null,
        })
        controls.push({
          id: 'dict-edit-name', role: 'status', name: '名称', focusable: false,
          rect: ef.name, region: 'home', action: null,
        })
        controls.push({
          id: 'dict-edit-group', role: 'status', name: '分组', focusable: false,
          rect: ef.group, region: 'home', action: null,
        })
        controls.push({
          id: 'dict-edit-enabled', role: 'button', name: '启用', focusable: true,
          rect: ef.enabled, region: 'home',
          states: { checked: editing.enabled !== false },
          action: () => this.sourcesAction('dict-edit-enabled'),
        })
        controls.push({
          id: 'dict-edit-url', role: 'status', name: '地址', focusable: false,
          rect: ef.url, region: 'home', action: null,
        })
        controls.push({
          id: 'dict-edit-rule', role: 'status', name: '规则', focusable: false,
          rect: ef.rule, region: 'home', action: null,
        })
        controls.push({
          id: 'dict-edit-header', role: 'status', name: '请求头', focusable: false,
          rect: ef.header, region: 'home', action: null,
        })
        controls.push({
          id: 'dict-save', role: 'button', name: DICT_SAVE_LABEL, focusable: true,
          rect: editorGeom.actions.save, region: 'home',
          states: { disabled: busy },
          action: () => this.sourcesAction('dict-edit-save'),
        })
        controls.push({
          id: 'dict-cancel', role: 'button', name: DICT_CANCEL_LABEL, focusable: true,
          rect: editorGeom.actions.cancel, region: 'home',
          action: () => this.sourcesAction('dict-edit-cancel'),
        })
        y = editorGeom.endY
      } else {
        editorGeom = null
      }
    }

    return {
      geom: { hint, rows: rowsResult, empty: emptyGeom, exportRect, importGeom, trial, editor: editorGeom },
      endY: y,
    }
  }

  private rebuildSourcesGeometry(
    layout: GpuAppShellLayout,
    controls: Control[],
    measure: (t: string, s: number) => number,
  ): void {
    const v = this.sources
    const cx = layout.homeContent.left
    const cw = layout.homeContent.width
    const busy = v?.busy === true
    this.sourcesHeadingNodes = []
    let y = layout.main.y + (layout.navMode === 'side' ? 24 : 16)

    // -- 页头:标题 + 副标题 + 右侧钮(分组/导入书源;旧 L10294–10314 口径)--
    const tab: 'sources' | 'dict' = v?.tab === 'dict' ? 'dict' : 'sources'
    const headingText = sourcesPageTitle(tab)
    const importW = 110
    const groupsW = 76
    const heading: SemanticRect = { x: cx, y, width: Math.max(120, cw - importW - (tab === 'sources' ? groupsW + 8 : 0) - 16), height: 30 }
    this.sourcesHeadingNodes.push({ id: 'sources-heading', role: 'heading', name: headingText, rect: heading })
    controls.push({
      id: 'sources-heading', role: 'heading', name: headingText, focusable: false,
      rect: heading, region: 'home', action: null,
    })
    // 分组钮(仅 sources 页签;旧 sourceGroupOpen=true)。
    if (tab === 'sources') {
      const groupsRect: SemanticRect = { x: cx + cw - importW - 8 - groupsW, y: y - 3, width: groupsW, height: 36 }
      controls.push({
        id: 'sources-open-groups', role: 'button', name: '分组', focusable: true,
        rect: groupsRect, region: 'home',
        action: () => this.sourcesAction('sources-open-groups'),
      })
    }
    // 主按钮(旧 source-open-import:sources→导入书源;dict→新增字典=dict-add;t209d 接线)。
    const importLabel = tab === 'dict' ? '新增字典' : '导入书源'
    controls.push({
      id: 'sources-open-import', role: 'button', name: importLabel, focusable: true,
      rect: { x: cx + cw - importW, y: y - 3, width: importW, height: 36 }, region: 'home',
      states: { disabled: busy },
      action: () => this.sourcesAction(tab === 'dict' ? 'dict-add' : 'sources-open-import'),
    })
    y += 34
    const dictRules = v?.dict?.rules ?? []
    const dictEnabled = v?.dict?.enabledCount ?? dictRules.filter((r) => r.enabled !== false).length
    const subtitleText = tab === 'dict' ? sourcesDictSubtitle(dictRules.length, dictEnabled) : sourcesSubtitle(v?.sourcesCount ?? 0, v?.enabledCount ?? 0)
    const subtitle: SemanticRect = { x: cx, y, width: cw, height: 18 }
    controls.push({
      id: 'sources-subtitle', role: 'status', name: subtitleText, focusable: false,
      rect: subtitle, region: 'home', action: null,
    })
    y += 26

    // -- 页签条:书源 / 字典规则(tablist 容器 + 两个 tab;字典实现留 t209c)--
    const tabW = 96
    const tabH = 36
    const tabSources: SemanticRect = { x: cx, y, width: tabW, height: tabH }
    const tabDict: SemanticRect = { x: cx + tabW + 8, y, width: tabW, height: tabH }
    controls.push({
      id: 'sources-tablist', role: 'tablist', name: '书源分区', focusable: false,
      rect: { x: cx, y, width: tabW * 2 + 8, height: tabH }, region: 'home', action: null,
    })
    controls.push({
      id: 'sources-tab-sources', role: 'tab', name: `书源 ${v?.sourcesCount ?? 0}`, focusable: true,
      rect: tabSources, region: 'home',
      states: { selected: tab === 'sources' },
      action: () => this.sourcesAction('sources-tab', sourcesTabPayload('sources')),
    })
    controls.push({
      id: 'sources-tab-dict', role: 'tab', name: `字典 ${v?.dictCount ?? 0}`, focusable: true,
      rect: tabDict, region: 'home',
      states: { selected: tab === 'dict' },
      action: () => this.sourcesAction('sources-tab', sourcesTabPayload('dict')),
    })
    y += tabH + 14

    // -- #t209c 页签分支:dict 页签构建字典分区;书源页签构建书源内容
    //    (几何变量上提共用;装配在函数尾;dict 时 toolbar/listHeader/footer 为 null)。
    const isDict = tab === 'dict'
    let dictGeom: SourcesDictGeom | null = null
    let tl: SourcesToolbarLayoutResult | null = null
    let moreOpen = false
    let checkReportGeom: SourcesGeomData['checkReport'] = null
    let onlineReportGeom: SourcesGeomData['onlineReport'] = null
    let batchGeom: SourcesGeomData['batch'] = null
    let listHeader: SourcesGeomData['listHeader'] = null
    let rowsGeom: SourcesGeomData['rows'] = []
    let emptyGeom: SourcesGeomData['empty'] = null
    let paginationGeom: SourcesGeomData['pagination'] = null
    let footer: SourcesGeomData['footer'] = null
    if (!isDict) {
    // -- 筛选工具栏(行1 输入+更多筛选;行2 三分组/域名/排序;行3 moreOpen)--
    moreOpen = v?.moreOpen === true
    tl = sourcesToolbarLayout({ width: cw, x: cx, startY: y, moreOpen })
    controls.push({
      id: 'sources-filter', role: 'status', name: '筛选书源', focusable: false,
      rect: tl.filter, region: 'home', action: null,
    })
    controls.push({
      id: 'sources-more-toggle', role: 'button', name: '更多筛选', focusable: true,
      rect: tl.more, region: 'home',
      states: { expanded: moreOpen },
      action: () => this.sourcesAction('sources-more-toggle'),
    })
    const selNames: Array<[keyof typeof tl.selects, string, string]> = [
      ['group', 'sources-group-filter', '分组筛选'],
      ['domain', 'sources-domain-filter', '域名筛选'],
      ['sort', 'sources-sort', '排序'],
    ]
    for (const [key, fieldId, name] of selNames) {
      controls.push({
        id: fieldId, role: 'status', name, focusable: false,
        rect: tl.selects[key], region: 'home', action: null,
      })
    }
    y = tl.filter.y + tl.filter.height + 10
    y = tl.selects.sort.y + tl.selects.sort.height
    if (tl.moreRow) {
      const mr = tl.moreRow
      controls.push({
        id: 'sources-login-filter', role: 'status', name: '登录要求', focusable: false,
        rect: mr.login, region: 'home', action: null,
      })
      controls.push({
        id: 'sources-explore-only', role: 'button', name: '只看有发现的源', focusable: true,
        rect: { x: mr.explore.x - 6, y: mr.explore.y - 6, width: 22 + 6 + Math.ceil(measure('只看有发现的源', 13)), height: 34 },
        region: 'home',
        states: { checked: v?.exploreOnly === true },
        action: () => this.sourcesAction('sources-explore-only'),
      })
      controls.push({
        id: 'sources-check', role: 'button', name: '结构检查', focusable: true,
        rect: mr.check, region: 'home',
        states: { disabled: busy },
        action: () => this.sourcesAction('sources-check'),
      })
      y = mr.login.y + mr.login.height
    } else {
      y = tl.selects.sort.y + tl.selects.sort.height
    }
    y += 14

    // -- 检查报告(checkReport 才有;问题行最多 8 条,余量「…另有 N 个」)--
    checkReportGeom = null
    const report = v?.checkReport
    if (report) {
      const { lines: problemLines, moreCount } = sourcesCheckProblemSlice(report.problems)
      const lines = problemLines.map(sourcesCheckProblemLine)
      const moreN = moreCount
      const titleText = sourcesCheckReportText(report)
      const titleH = 22
      const linesH = lines.length * 18
      const moreH = moreN > 0 ? 18 : 0
      const cardH = 12 + titleH + (lines.length ? linesH + 4 : 0) + moreH + 10
      const card: SemanticRect = { x: cx, y, width: cw, height: cardH }
      const titleRect: SemanticRect = { x: cx + 12, y: y + 10, width: cw - 24, height: titleH }
      const lineRects: Array<{ text: SemanticRect; textStr: string }> = []
      let ly = y + 10 + titleH + 4
      for (const t of lines) {
        const r: SemanticRect = { x: cx + 12, y: ly, width: cw - 24, height: 18 }
        lineRects.push({ text: r, textStr: t })
        ly += 18
      }
      const moreRect: SemanticRect | null = moreN > 0 ? { x: cx + 12, y: ly, width: cw - 24, height: 18 } : null
      checkReportGeom = { card, title: titleRect, titleText, lines: lineRects, more: moreRect }
      controls.push({
        id: 'sources-check-report', role: 'status', name: titleText, focusable: false,
        rect: card, region: 'home', action: null,
      })
      // 逐问题行节点(旧 v-for 前 8 条;与绘制同口径)。
      lineRects.forEach((ln, i) => {
        controls.push({
          id: `sources-check-line-${i}`, role: 'status', name: ln.textStr, focusable: false,
          rect: ln.text, region: 'home', action: null,
        })
      })
      if (moreRect) {
        controls.push({
          id: 'sources-check-more', role: 'status', name: sourcesCheckMoreText(moreN), focusable: false,
          rect: moreRect, region: 'home', action: null,
        })
      }
      y += cardH + 12
    }

    // -- 在线报告(onlineCheckReport 才有;结果行全列,与旧 v-for 同口径)--
    onlineReportGeom = null
    const online = v?.onlineCheckReport
    if (online) {
      const lines = sourcesOnlineResultLines(online.results)
      const titleText = sourcesOnlineReportText(online)
      const titleH = 22
      const linesH = lines.length * 18
      const cardH = 12 + titleH + (lines.length ? linesH + 4 : 0) + 10
      const card: SemanticRect = { x: cx, y, width: cw, height: cardH }
      const titleRect: SemanticRect = { x: cx + 12, y: y + 10, width: cw - 24, height: titleH }
      const lineRects: Array<{ text: SemanticRect; textStr: string }> = []
      let ly = y + 10 + titleH + 4
      for (const t of lines) {
        const r: SemanticRect = { x: cx + 12, y: ly, width: cw - 24, height: 18 }
        lineRects.push({ text: r, textStr: t })
        ly += 18
      }
      onlineReportGeom = { card, title: titleRect, titleText, lines: lineRects }
      controls.push({
        id: 'sources-online-report', role: 'status', name: titleText, focusable: false,
        rect: card, region: 'home', action: null,
      })
      // 逐结果行节点(旧 data-testid="source-online-row";全列与绘制同口径)。
      lineRects.forEach((ln, i) => {
        controls.push({
          id: `sources-online-row-${i}`, role: 'status', name: ln.textStr, focusable: false,
          rect: ln.text, region: 'home', action: null,
        })
      })
      y += cardH + 12
    }

    // -- 批量条(selectedCount>0 才有;busy 时五钮禁用)--
    const selectedCount = v?.selectedCount ?? 0
    batchGeom = null
    if (selectedCount > 0) {
      const bl = sourcesBatchLayout({ width: cw, x: cx, y })
      const countText = sourcesBatchCountText(selectedCount)
      const messageText = v?.message ?? ''
      const cardH = 36 + (messageText ? 42 + 18 : 0) + 10
      const card: SemanticRect = { x: cx, y, width: cw, height: cardH }
      controls.push({
        id: 'sources-batch-card', role: 'status', name: countText, focusable: false,
        rect: card, region: 'home', action: null,
      })
      controls.push({
        id: 'sources-batch-count', role: 'status', name: countText, focusable: false,
        rect: bl.count, region: 'home', action: null,
      })
      const batchButtons: Array<[keyof typeof bl.buttons, string, GpuSourcesAction]> = [
        ['enable', '启用', 'sources-batch-enable'],
        ['disable', '禁用', 'sources-batch-disable'],
        ['export', '导出', 'sources-batch-export'],
        ['exploreOn', '开发现', 'sources-batch-explore-on'],
        ['exploreOff', '关发现', 'sources-batch-explore-off'],
      ]
      const buttons = {} as NonNullable<SourcesGeomData['batch']>['buttons']
      for (const [key, label, action] of batchButtons) {
        buttons[key] = bl.buttons[key]
        controls.push({
          id: action, role: 'button', name: label, focusable: true,
          rect: bl.buttons[key], region: 'home',
          states: { disabled: busy },
          action: () => this.sourcesAction(action),
        })
      }
      const messageRect: SemanticRect | null = messageText ? bl.message : null
      if (messageRect) {
        controls.push({
          id: 'sources-message', role: 'status', name: messageText, focusable: false,
          rect: messageRect, region: 'home', action: null,
        })
      }
      batchGeom = { count: bl.count, countText, buttons, message: messageRect, messageText: messageText || null }
      y += cardH + 12
    }

    // -- 列表卡头:计数 + 分组管理钮 --
    const listCountText = sourcesListCount(v?.filteredCount ?? 0, v?.enabledCount ?? 0)
    const manageW = 108
    const manage: SemanticRect = { x: cx + cw - manageW, y: y - 4, width: manageW, height: 36 }
    listHeader = {
      count: { x: cx, y, width: Math.max(120, cw - manageW - 10), height: 28 },
      countText: listCountText,
      manage,
    }
    controls.push({
      id: 'sources-list-count', role: 'status', name: listCountText, focusable: false,
      rect: listHeader.count, region: 'home', action: null,
    })
    controls.push({
      id: 'sources-manage-groups', role: 'button', name: '分组管理', focusable: true,
      rect: manage, region: 'home',
      action: () => this.sourcesAction('sources-open-groups'),
    })
    y += 44

    // -- 书源行 / 空态 --
    const rows = v?.rows ?? []
    rowsGeom = []
    emptyGeom = null
    if (rows.length === 0) {
      const emptyText = sourcesEmptyText()
      const textRect: SemanticRect = { x: cx, y, width: cw, height: 24 }
      const actionW = 110
      const action: SemanticRect | null =
        tab === 'sources' ? { x: cx + (cw - actionW) / 2, y: y + 34, width: actionW, height: 40 } : null
      emptyGeom = { text: textRect, action }
      controls.push({
        id: 'sources-empty', role: 'status', name: emptyText, focusable: false,
        rect: textRect, region: 'home', action: null,
      })
      if (action) {
        controls.push({
          id: 'sources-empty-import', role: 'button', name: '导入书源', focusable: true,
          rect: action, region: 'home',
          states: { disabled: busy },
          action: () => this.sourcesAction('sources-open-import'),
        })
        y += 34 + 40
      } else {
        y += 24
      }
      y += 16
    } else {
      const rl = sourcesRowLayout({ width: cw, startY: y, count: rows.length, x: cx })
      // 列表容器(语义 list;覆盖全部行)。必须在行控件之前声明:hitTest 后声明者在上,
      // 容器后声明会挡住全部行内勾选/开关/钮(行 rect 被容器覆盖,逆序先命中容器 action=null)。
      controls.push({
        id: 'sources-list', role: 'list', name: `书源列表 ${rows.length} 项`, focusable: false,
        rect: { x: cx, y, width: cw, height: Math.max(0, rl.endY - y) }, region: 'home', action: null,
      })
      rowsGeom = rl.rows.map((r, i) => {
        const row = rows[i] as GpuSourcesRow
        const ariaLabel = sourcesRowAriaLabel(row)
        const index = i
        const rowId = row.id ?? ''
        const displayName = sourcesRowDisplayName(row) || `第 ${i + 1} 项`
        controls.push({
          id: `sources-row-${i}`, role: 'listitem', name: ariaLabel, focusable: false,
          rect: r.rect, region: 'home', action: null,
        })
        controls.push({
          id: `sources-avatar-${i}`, role: 'image', name: sourcesAvatarGlyph(row), focusable: false,
          rect: r.avatar, region: 'home', action: null,
        })
        controls.push({
          id: `sources-select-${i}`, role: 'button', name: '选择书源', focusable: true,
          rect: r.select, region: 'home',
          states: { checked: row.selected === true },
          action: () => this.sourcesRowAction('sources-select', index, rowId || undefined),
        })
        controls.push({
          id: `sources-toggle-${i}`, role: 'button', name: displayName, focusable: true,
          rect: r.toggle, region: 'home',
          states: { checked: row.enabled !== false },
          action: () => this.sourcesRowAction('sources-toggle', index, rowId || undefined),
        })
        const btnDefs: Array<[keyof typeof r.buttons, string, GpuSourcesAction]> = [
          ['export', '导出', 'sources-export'],
          ['share', '分享', 'sources-share'],
          ['edit', '编辑', 'sources-edit'],
          ['delete', '删除', 'sources-delete'],
        ]
        for (const [key, label, action] of btnDefs) {
          controls.push({
            id: `${action}-${i}`,
            role: 'button', name: `${label} ${displayName}`, focusable: true,
            rect: r.buttons[key], region: 'home',
            states: { disabled: busy },
            action: () => this.sourcesRowAction(action, index, rowId || undefined),
          })
        }
        // 标签 chips(旧 group/type/发现/需登录|Cookie tag;有则建节点)。
        const tags: Array<{ rect: SemanticRect; text: string; id: string }> = []
        let tx = r.nameX
        const pushTag = (text: string, id: string): void => {
          const w = Math.ceil(measure(text, 12)) + 12
          const rect: SemanticRect = { x: tx, y: r.rect.y + 32, width: w, height: 16 }
          tags.push({ rect, text, id })
          tx += w + 6
        }
        if (row.group) pushTag(row.group, `sources-group-tag-${i}`)
        pushTag(sourcesRowTypeName(row) || '文本', `sources-type-tag-${i}`)
        if (row.hasExplore === true) pushTag('发现', `sources-explore-tag-${i}`)
        if (row.needsLogin === true) pushTag('需登录', `sources-login-tag-${i}`)
        else if (row.cookie === true) pushTag('Cookie', `sources-cookie-tag-${i}`)
        for (const t of tags) {
          controls.push({
            id: t.id, role: 'status', name: t.text, focusable: false,
            rect: t.rect, region: 'home', action: null,
          })
        }
        // 地址行(旧 mo-url;有地址才建节点)。
        const urlText = row.url || ''
        const urlRect: SemanticRect | null = urlText
          ? { x: r.nameX, y: r.rect.y + 52, width: Math.max(60, r.buttons.export.x - 8 - r.nameX), height: 16 }
          : null
        if (urlRect) {
          controls.push({
            id: `sources-url-${i}`, role: 'status', name: urlText, focusable: false,
            rect: urlRect, region: 'home', action: null,
          })
        }
        return {
          row,
          index,
          rect: r.rect,
          avatar: r.avatar,
          select: r.select,
          toggle: r.toggle,
          nameX: r.nameX,
          buttons: r.buttons,
          tags,
          urlRect,
          ariaLabel,
        }
      })
      y = rl.endY + 8
    }

    // -- 分页(pageCount>1 才有)--
    const page = v?.page ?? 1
    const pageCount = v?.pageCount ?? 1
    paginationGeom = null
    if (pageCount > 1) {
      const pl = sourcesPaginationLayout({ width: cw, x: cx, y })
      const infoText = sourcesPageInfoText(page, pageCount)
      paginationGeom = { prev: pl.prev, info: pl.info, infoText, next: pl.next }
      controls.push({
        id: 'sources-page-prev', role: 'button', name: '上一页', focusable: true,
        rect: pl.prev, region: 'home',
        states: { disabled: busy || page <= 1 },
        action: () => this.sourcesAction('sources-page', sourcesPagePayload(page - 1)),
      })
      controls.push({
        id: 'sources-page-info', role: 'status', name: infoText, focusable: false,
        rect: pl.info, region: 'home', action: null,
      })
      controls.push({
        id: 'sources-page-next', role: 'button', name: '下一页', focusable: true,
        rect: pl.next, region: 'home',
        states: { disabled: busy || page >= pageCount },
        action: () => this.sourcesAction('sources-page', sourcesPagePayload(page + 1)),
      })
      y += 36 + 10
    }

    // -- 页脚:本页全选 + 范围 + 在线检查(标签宽实测传入,scope 排标签后) --
    const fl = sourcesFooterLayout({ width: cw, x: cx, y, selectLabelW: Math.ceil(measure('本页全选', 13)) })
    const scopeText = sourcesOnlineScopeText(v?.onlineCheckScope ?? '')
    const onlineCheckLabel = sourcesOnlineCheckLabel(v?.onlineCheckBusy === true)
    footer = {
      selectPage: fl.selectPage,
      scope: fl.scope,
      scopeText,
      onlineCheck: fl.onlineCheck,
      onlineCheckLabel,
    }
    controls.push({
      id: 'sources-select-page', role: 'button', name: '本页全选', focusable: true,
      rect: { x: fl.selectPage.x - 6, y: fl.selectPage.y - 6, width: 22 + 6 + Math.ceil(measure('本页全选', 13)), height: 34 },
      region: 'home',
      states: { checked: v?.allPageSelected === true, disabled: busy || rows.length === 0 },
      action: () => this.sourcesAction('sources-select-page'),
    })
    controls.push({
      id: 'sources-online-scope', role: 'status', name: scopeText, focusable: false,
      rect: fl.scope, region: 'home', action: null,
    })
    controls.push({
      id: 'sources-online-check', role: 'button', name: onlineCheckLabel, focusable: true,
      rect: fl.onlineCheck, region: 'home',
      states: { disabled: busy || v?.onlineCheckBusy === true || (v?.onlineCheckTargetsCount ?? 0) === 0 },
      action: () => this.sourcesAction('sources-online-check'),
    })
    y += 36 + 16
    } else {
      // -- #t209c 字典分区(dict 页签;提示→列表/空态→导出→导入→试查→编辑器;内容流延续 y)--
      const built = this.buildSourcesDictSection(controls, cx, cw, y, v?.dict ?? {}, busy)
      dictGeom = built.geom
      y = built.endY
    }

    // -- #t209b 书源编辑器卡(editor.open 才有;列表之后、整路由滚动流内;
    //    t209c 字典区将插在列表与本卡之间,布局顺序:列表 → 字典区 → 编辑器)--
    const ed = v?.editor
    let editorGeom: SourcesGeomData['editor'] = null
    if (ed?.open) {
      const el = sourcesEditorLayout({ x: cx, width: cw, startY: y, editor: ed, folds: this.sourcesDebugFolds })
      if (el) {
        const busyEd = v?.busy === true
        const dbg = ed.debug ?? {}
        const dbgBusy = dbg.busy === true
        const runLabel = dbgBusy ? '调试中…' : '调试'
        const edType = typeof ed.type === 'number' ? ed.type : 0
        const typeLabel = SOURCES_TYPE_OPTIONS.find((o) => o.value === edType)?.label ?? '文本'
        const dbgType = dbg.type ?? 'search'
        const dbgTypeLabel = SOURCES_DEBUG_TYPE_OPTIONS.find((o) => o.value === dbgType)?.label ?? '搜索'
        const titleText = ed.title ?? `编辑书源：${ed.name || ed.url || ''}`
        editorGeom = {
          card: el.card,
          title: el.title,
          titleText,
          fields: el.fields,
          json: el.json,
          actions: el.actions,
          hint: el.hint,
          debug: el.debug,
          report: null,
        }
        // 容器 + 标题(旧 h3「编辑书源：…」)。容器先声明,字段/钮后声明→命中优先。
        controls.push({
          id: 'sources-editor', role: 'status', name: titleText, focusable: false,
          rect: el.card, region: 'home', action: null,
        })
        controls.push({
          id: 'sources-editor-title', role: 'heading', name: titleText, focusable: false,
          rect: el.title, region: 'home', action: null,
        })
        // 字段语义节点(输入语义;原生字段同 id 挂叠层,enabled/explore 为 checkbox 钮)。
        controls.push({ id: SOURCE_EDIT_NAME_FIELD, role: 'status', name: '名称', focusable: false, rect: el.fields.name, region: 'home', action: null })
        controls.push({ id: SOURCE_EDIT_URL_FIELD, role: 'status', name: '地址', focusable: false, rect: el.fields.url, region: 'home', action: null })
        controls.push({ id: SOURCE_EDIT_GROUP_FIELD, role: 'status', name: '分组', focusable: false, rect: el.fields.group, region: 'home', action: null })
        controls.push({ id: SOURCE_EDIT_TYPE_FIELD, role: 'status', name: `类型 ${typeLabel}`, focusable: false, rect: el.fields.type, region: 'home', action: null })
        controls.push({
          id: SOURCE_EDIT_ENABLED_FIELD, role: 'button', name: '启用', focusable: true,
          rect: el.fields.enabled, region: 'home',
          states: { checked: ed.enabled !== false },
          action: () => this.sourcesAction('sources-edit-enabled'),
        })
        controls.push({
          id: SOURCE_EDIT_EXPLORE_FIELD, role: 'button', name: '发现', focusable: true,
          rect: el.fields.explore, region: 'home',
          states: { checked: ed.enabledExplore === true },
          action: () => this.sourcesAction('sources-edit-explore'),
        })
        controls.push({ id: SOURCE_EDIT_JSON_FIELD, role: 'status', name: 'JSON', focusable: false, rect: el.json, region: 'home', action: null })
        // 保存/收起(旧无 disabled,与旧一致)。
        controls.push({
          id: 'sources-edit-save', role: 'button', name: '保存', focusable: true,
          rect: el.actions.save, region: 'home',
          action: () => this.sourcesAction('sources-edit-save'),
        })
        controls.push({
          id: 'sources-edit-close', role: 'button', name: '收起', focusable: true,
          rect: el.actions.close, region: 'home',
          action: () => this.sourcesAction('sources-edit-close'),
        })
        controls.push({
          id: 'sources-edit-hint', role: 'status', name: SOURCES_EDIT_HINT_TEXT, focusable: false,
          rect: el.hint, region: 'home', action: null,
        })
        // 调试区(类型 select/输入 input/运行钮;运行 disabled=debugBusy)。
        controls.push({ id: SOURCE_DEBUG_TYPE_FIELD, role: 'status', name: `调试类型 ${dbgTypeLabel}`, focusable: false, rect: el.debug.type, region: 'home', action: null })
        controls.push({ id: SOURCE_DEBUG_INPUT_FIELD, role: 'status', name: '调试输入', focusable: false, rect: el.debug.input, region: 'home', action: null })
        controls.push({
          id: 'sources-debug-run', role: 'button', name: runLabel, focusable: true,
          rect: el.debug.run, region: 'home',
          states: { disabled: dbgBusy || busyEd },
          action: () => this.sourcesAction('sources-debug-run'),
        })
        controls.push({
          id: 'sources-debug-hint', role: 'status', name: SOURCES_DEBUG_HINT_TEXT, focusable: false,
          rect: el.debug.hint, region: 'home', action: null,
        })
        // 报告(result 非空才布局;文本一律绑定纯函数产出)。
        const res = dbg.result
        if (el.report && res && typeof res === 'object') {
          const rp = el.report
          const headText = sourcesDebugHeadText(res)
          const requestText = res.request && typeof res.request === 'object' ? sourcesDebugRequestText(res.request) : null
          const report: NonNullable<NonNullable<SourcesGeomData['editor']>['report']> = {
            card: rp.card,
            head: rp.head,
            headText,
            request: rp.request,
            requestText,
            requestBody: null,
            error: null,
            logs: null,
            result: null,
            raw: null,
          }
          editorGeom.report = report
          controls.push({
            id: 'sources-debug-report', role: 'status', name: '调试报告', focusable: false,
            rect: rp.card, region: 'home', action: null,
          })
          controls.push({
            id: 'sources-debug-head', role: 'status', name: headText, focusable: false,
            rect: rp.head, region: 'home', action: null,
          })
          if (rp.request) {
            controls.push({
              id: 'sources-debug-request', role: 'status', name: requestText ?? '', focusable: false,
              rect: rp.request, region: 'home', action: null,
            })
          }
          // 折叠块:toggle 恒在;展开时挂 text 节点。fold 状态壳本地。
          const fold = (
            kind: keyof SourcesDebugFolds,
            geom: { toggle: SemanticRect; text: SemanticRect | null },
            toggleId: string,
            textId: string,
            textStr: string,
            toggleText: string,
          ): void => {
            controls.push({
              id: toggleId, role: 'button', name: toggleText, focusable: true,
              rect: geom.toggle, region: 'home',
              states: { expanded: this.sourcesDebugFolds[kind] === true },
              action: () => this.toggleSourcesDebugFold(kind),
            })
            if (geom.text) {
              controls.push({
                id: textId, role: 'status', name: textStr, focusable: false,
                rect: geom.text, region: 'home', action: null,
              })
            }
          }
          if (rp.requestBody) {
            const bodyStr = sourcesDebugText(res.request?.body)
            const t = sourcesDebugFoldLabel('requestBody', res)
            report.requestBody = { toggle: rp.requestBody.toggle, toggleText: t, text: rp.requestBody.text, textStr: bodyStr }
            fold('requestBody', rp.requestBody, 'sources-debug-request-body-toggle', 'sources-debug-request-body-text', bodyStr, t)
          }
          if (rp.error) {
            const lineText = sourcesDebugErrorLabel(res)
            const msgText = sourcesDebugErrorText(res.error)
            const stackStr = sourcesDebugStackText(res)
            const stackT = sourcesDebugFoldLabel('stack', res)
            report.error = {
              line: rp.error.line, lineText, msg: rp.error.msg, msgText,
              stackToggle: rp.error.stackToggle, stackToggleText: stackT,
              stackText: rp.error.stackText, stackTextStr: stackStr,
            }
            controls.push({
              id: 'sources-debug-error', role: 'status', name: lineText, focusable: false,
              rect: rp.error.line, region: 'home', action: null,
            })
            if (rp.error.stackToggle) {
              controls.push({
                id: 'sources-debug-stack-toggle', role: 'button', name: stackT, focusable: true,
                rect: rp.error.stackToggle, region: 'home',
                states: { expanded: this.sourcesDebugFolds.stack === true },
                action: () => this.toggleSourcesDebugFold('stack'),
              })
            }
            if (rp.error.stackText) {
              controls.push({
                id: 'sources-debug-stack-text', role: 'status', name: stackStr, focusable: false,
                rect: rp.error.stackText, region: 'home', action: null,
              })
            }
          }
          if (rp.logs) {
            const logsStr = sourcesDebugLogsText(res.logs)
            const t = sourcesDebugFoldLabel('logs', res)
            report.logs = { toggle: rp.logs.toggle, toggleText: t, text: rp.logs.text, textStr: logsStr }
            fold('logs', rp.logs, 'sources-debug-logs-toggle', 'sources-debug-logs-text', logsStr, t)
          }
          if (rp.result) {
            const resultStr = sourcesDebugText(res.result)
            const t = sourcesDebugFoldLabel('result', res)
            report.result = { toggle: rp.result.toggle, toggleText: t, text: rp.result.text, textStr: resultStr }
            fold('result', rp.result, 'sources-debug-result-toggle', 'sources-debug-result-text', resultStr, t)
          }
          if (rp.raw) {
            const rawStr = sourcesDebugText(res.raw)
            const t = sourcesDebugFoldLabel('raw', res)
            report.raw = { toggle: rp.raw.toggle, toggleText: t, text: rp.raw.text, textStr: rawStr }
            fold('raw', rp.raw, 'sources-debug-raw-toggle', 'sources-debug-raw-text', rawStr, t)
          }
        }
        y = el.endY + 16
      }
    }

    // -- 分组管理弹层(groupManager.open 才有;遮罩+面板,视口固定不随滚动;
    //    region='dialog' 不减 off,与 simulate/bookEdit 弹窗同口径)--
    const gm = v?.groupManager
    let groupSheetGeom: SourcesGeomData['groupSheet'] = null
    if (gm?.open) {
      const sheet = sourcesGroupSheetLayout({
        main: layout.main,
        rows: gm.rows ?? [],
        hasNotice: Boolean(gm.notice),
      })
      groupSheetGeom = {
        mask: sheet.mask,
        panel: sheet.panel,
        header: sheet.header,
        close: sheet.close,
        rows: sheet.rows,
        newRow: sheet.newRow,
        notice: sheet.notice,
        hint: sheet.hint,
      }
      // 遮罩(点击关闭;旧 mask @click.self)。
      controls.push({
        id: 'sources-group-mask', role: 'button', name: '关闭', focusable: false,
        rect: sheet.mask, region: 'dialog', action: () => this.sourcesAction('sources-close-groups'),
      })
      // dialog 容器(旧 sheet role=dialog aria-modal aria-label=书源分组)。
      controls.push({
        id: 'sources-group-manager', role: 'dialog', name: '书源分组', focusable: false,
        rect: sheet.panel, region: 'dialog', states: { modal: true }, action: null,
      })
      controls.push({
        id: 'sources-group-close', role: 'button', name: '关闭', focusable: true,
        rect: sheet.close, region: 'dialog',
        states: { modal: true },
        action: () => this.sourcesAction('sources-close-groups'),
      })
      for (let i = 0; i < sheet.rows.length; i++) {
        const sr = sheet.rows[i] as (typeof sheet.rows)[number]
        const gid = sr.id
        const gname = gm.rows?.[i]?.name ?? ''
        controls.push({
          id: `sources-group-row-${i}`, role: 'listitem', name: `书源分组 ${gname}`, focusable: false,
          rect: sr.rect, region: 'dialog', action: null,
        })
        controls.push({
          id: `${SOURCE_GROUP_DRAFT_PREFIX}${gid}`, role: 'status', name: `书源分组 ${gname}`, focusable: false,
          rect: sr.input, region: 'dialog', action: null,
        })
        controls.push({
          id: `sources-group-save-${i}`, role: 'button', name: '保存', focusable: true,
          rect: sr.save, region: 'dialog',
          action: () => this.sourcesAction('sources-group-save', sourcesGroupSavePayload(gid)),
        })
        controls.push({
          id: `sources-group-up-${i}`, role: 'button', name: '上移', focusable: true,
          rect: sr.up, region: 'dialog',
          states: { disabled: gm.rows?.[i]?.canUp === false },
          action: () => this.sourcesAction('sources-group-move', sourcesGroupMovePayload(i, -1)),
        })
        controls.push({
          id: `sources-group-down-${i}`, role: 'button', name: '下移', focusable: true,
          rect: sr.down, region: 'dialog',
          states: { disabled: gm.rows?.[i]?.canDown === false },
          action: () => this.sourcesAction('sources-group-move', sourcesGroupMovePayload(i, 1)),
        })
        controls.push({
          id: `sources-group-remove-${i}`, role: 'button', name: '删除', focusable: true,
          rect: sr.remove, region: 'dialog',
          action: () => this.sourcesAction('sources-group-remove', sourcesGroupRemovePayload(gid)),
        })
      }
      controls.push({
        id: SOURCE_GROUP_NEW_FIELD, role: 'status', name: '新分组名', focusable: false,
        rect: sheet.newRow.input, region: 'dialog', action: null,
      })
      controls.push({
        id: 'sources-group-create', role: 'button', name: '新建分组', focusable: true,
        rect: sheet.newRow.create, region: 'dialog',
        states: { disabled: (this.sourcesNewGroupMirror ?? '').trim() === '' },
        action: () => this.sourcesAction('sources-group-create'),
      })
      if (sheet.notice && gm.notice) {
        controls.push({
          id: 'sources-group-notice', role: 'status', name: gm.notice, focusable: false,
          rect: sheet.notice, region: 'dialog', action: null,
        })
      }
      // 说明句(旧 hint <p> 常在)。
      controls.push({
        id: 'sources-group-hint', role: 'status', name: SOURCES_GROUP_HINT_TEXT, focusable: false,
        rect: sheet.hint, region: 'dialog', action: null,
      })
    }

    // -- #t209b 导入书源弹层(importSheet.open 才有;视口覆盖 sheet,region=dialog,
    //    遮罩覆盖 main→弹层开时 home 内容节点暂停命中,同分组管理弹层口径)--
    const isheet = v?.importSheet
    let importSheetGeom: SourcesGeomData['importSheet'] = null
    if (isheet?.open) {
      const sheet = sourcesImportSheetLayout({ main: layout.main, sheet: isheet })
      const messageText = typeof isheet.message === 'string' && isheet.message !== '' ? isheet.message : null
      const jsMessageText = typeof isheet.jsMessage === 'string' && isheet.jsMessage !== '' ? isheet.jsMessage : null
      importSheetGeom = {
        mask: sheet.mask,
        panel: sheet.panel,
        header: sheet.header,
        close: sheet.close,
        hint: sheet.hint,
        textarea: sheet.textarea,
        row: sheet.row,
        message: sheet.message,
        messageText,
        js: {
          toggle: sheet.js.toggle,
          textarea: sheet.js.textarea,
          submit: sheet.js.submit,
          message: sheet.js.message,
          messageText: jsMessageText,
        },
      }
      // 遮罩(点击关闭;旧 mask @click.self)。
      controls.push({
        id: 'sources-import-mask', role: 'button', name: '关闭', focusable: false,
        rect: sheet.mask, region: 'dialog', action: () => this.sourcesAction('sources-import-close'),
      })
      controls.push({
        id: 'sources-import-sheet', role: 'dialog', name: '导入书源', focusable: false,
        rect: sheet.panel, region: 'dialog', states: { modal: true }, action: null,
      })
      controls.push({
        id: 'sources-import-close', role: 'button', name: '关闭', focusable: true,
        rect: sheet.close, region: 'dialog', states: { modal: true },
        action: () => this.sourcesAction('sources-import-close'),
      })
      controls.push({
        id: 'sources-import-hint', role: 'status', name: SOURCES_IMPORT_HINT_TEXT, focusable: false,
        rect: sheet.hint, region: 'dialog', action: null,
      })
      controls.push({
        id: SOURCE_IMPORT_TEXT_FIELD, role: 'status', name: '书源 JSON 或地址', focusable: false,
        rect: sheet.textarea, region: 'dialog', action: null,
      })
      controls.push({
        id: 'sources-import-file', role: 'button', name: '选择文件', focusable: true,
        rect: sheet.row.file, region: 'dialog',
        action: () => { void this.sourcesPickImportFile() },
      })
      controls.push({
        id: 'sources-import-submit', role: 'button', name: '导入', focusable: true,
        rect: sheet.row.submit, region: 'dialog',
        states: { disabled: busy || (this.sourcesImportTextMirror ?? '').trim() === '' },
        action: () => this.sourcesAction('sources-import-submit'),
      })
      controls.push({
        id: 'sources-import-qr', role: 'button', name: '扫码导入', focusable: true,
        rect: sheet.row.qr, region: 'dialog',
        action: () => this.sourcesAction('sources-qr-open'),
      })
      if (sheet.message && messageText) {
        controls.push({
          id: 'sources-import-message', role: 'status', name: messageText, focusable: false,
          rect: sheet.message, region: 'dialog', action: null,
        })
      }
      // JS 导入折叠(默认收起;旧 details.mo-source-js)。
      controls.push({
        id: 'sources-import-js-toggle', role: 'button', name: 'JS 导入', focusable: true,
        rect: sheet.js.toggle, region: 'dialog',
        states: { expanded: isheet.jsOpen === true },
        action: () => this.sourcesAction('sources-import-js-toggle'),
      })
      if (sheet.js.textarea) {
        controls.push({
          id: SOURCE_IMPORT_JS_TEXT_FIELD, role: 'status', name: 'JS 书源', focusable: false,
          rect: sheet.js.textarea, region: 'dialog', action: null,
        })
      }
      if (sheet.js.submit) {
        controls.push({
          id: 'sources-import-js-submit', role: 'button', name: '解析并导入', focusable: true,
          rect: sheet.js.submit, region: 'dialog',
          states: { disabled: (this.sourcesImportJsTextMirror ?? '').trim() === '' },
          action: () => this.sourcesAction('sources-import-js-submit'),
        })
      }
      if (sheet.js.message && jsMessageText) {
        controls.push({
          id: 'sources-import-js-message', role: 'status', name: jsMessageText, focusable: false,
          rect: sheet.js.message, region: 'dialog', action: null,
        })
      }
    }

    // -- #t209b 扫码导入弹层(importSheet.qrOpen 才有;视口覆盖,预览为相机占位;
    //    后于导入弹层声明→同开时扫码在最上,命中优先)--
    let qrSheetGeom: SourcesGeomData['qrSheet'] = null
    if (isheet?.qrOpen) {
      const hasStatus = typeof isheet.qrStatus === 'string' && isheet.qrStatus !== ''
      const sheet = sourcesQrSheetLayout({ main: layout.main, hasStatus })
      const statusText = hasStatus ? isheet.qrStatus ?? null : null
      qrSheetGeom = {
        mask: sheet.mask,
        panel: sheet.panel,
        header: sheet.header,
        close: sheet.close,
        preview: sheet.preview,
        image: sheet.row.image,
        status: sheet.status,
        statusText,
        hint: sheet.hint,
      }
      controls.push({
        id: 'sources-qr-mask', role: 'button', name: '关闭', focusable: false,
        rect: sheet.mask, region: 'dialog', action: () => this.sourcesAction('sources-qr-close'),
      })
      controls.push({
        id: 'sources-qr-sheet', role: 'dialog', name: '扫码导入', focusable: false,
        rect: sheet.panel, region: 'dialog', states: { modal: true }, action: null,
      })
      controls.push({
        id: 'sources-qr-close', role: 'button', name: '关闭', focusable: true,
        rect: sheet.close, region: 'dialog', states: { modal: true },
        action: () => this.sourcesAction('sources-qr-close'),
      })
      // 相机占位(本卡不做相机取景;画 gap 提示,语义节点同文)。
      controls.push({
        id: 'sources-qr-preview', role: 'status', name: SOURCES_QR_CAMERA_GAP_TEXT, focusable: false,
        rect: sheet.preview, region: 'dialog', action: null,
      })
      controls.push({
        id: 'sources-qr-image', role: 'button', name: '选二维码图片', focusable: true,
        rect: sheet.row.image, region: 'dialog',
        action: () => { void this.sourcesPickQrImage() },
      })
      if (sheet.status && statusText) {
        controls.push({
          id: 'sources-qr-status', role: 'status', name: statusText, focusable: false,
          rect: sheet.status, region: 'dialog', action: null,
        })
      }
      controls.push({
        id: 'sources-qr-hint', role: 'status', name: SOURCES_QR_HINT_TEXT, focusable: false,
        rect: sheet.hint, region: 'dialog', action: null,
      })
    }

    const contentHeight = Math.max(0, y - layout.main.y + 24)
    this.sourcesGeomData = {
      contentHeight,
      heading,
      subtitle,
      tabs: { sources: tabSources, dict: tabDict },
      toolbar: tl
        ? {
            filter: tl.filter,
            more: tl.more,
            moreLabel: moreOpen ? '收起筛选' : '更多筛选',
            selects: tl.selects,
            moreRow: tl.moreRow,
          }
        : null,
      dict: dictGeom,
      batch: batchGeom,
      listHeader,
      rows: rowsGeom,
      pagination: paginationGeom,
      footer,
      empty: emptyGeom,
      checkReport: checkReportGeom,
      onlineReport: onlineReportGeom,
      groupSheet: groupSheetGeom,
      importSheet: importSheetGeom,
      qrSheet: qrSheetGeom,
      editor: editorGeom,
    }
    this.maxScroll = layout.maxScrollFor(contentHeight)
    this.scrollOffset = clamp(this.scrollOffset, 0, this.maxScroll)
    this.controls = controls
    if (this.focusId && !controls.some((c) => c.id === this.focusId)) this.focusId = null
    this.builtRoute = this.route
  }

  // ---------------------------------------------------------------------------
  // #t210a RSS 订阅:几何构建(卡 spec194/票210 t210a)
  // ---------------------------------------------------------------------------

  /** #t210a RSS 订阅几何构建(内容坐标;三弹层视口坐标,沿 sources sheet 口径)。
   *  旧 DOM App.vue L10650–10925:页头 → 分组 chips → 工具栏 → 分组面板 →
   *  两栏(订阅源卡 | 文章区)→ 消息行。 */
  private rebuildRssGeometry(
    layout: GpuAppShellLayout,
    controls: Control[],
    measure: (t: string, s: number) => number,
  ): void {
    const v = this.rss ?? normalizeRssView(null)
    const cx = layout.homeContent.left
    const cw = layout.homeContent.width
    const busy = v.busy === true
    this.rssHeadingNodes = []
    let y = layout.main.y + (layout.navMode === 'side' ? 24 : 16)

    const sources = v.sources
    const visible = rssVisibleSources(sources, { group: v.group, query: v.query, sort: v.sourceSort })
    const activeSource = v.activeSourceId ? (sources.find((s) => s.id === v.activeSourceId) ?? null) : null
    const articles = activeSource ? v.articles : []
    // 旧 rssUnreadCount(App.vue L429–433):有选中源用其文章未读数,否则全源未读合计。
    const unreadCount = activeSource
      ? articles.filter((a) => a.read !== true).length
      : rssTotalUnread(sources)
    void measure

    // -- 页头:h2「今天读什么」+ 副标题 + 右侧三钮(旧 L10651–10669 口径)--
    const refreshW = 112
    const groupsW = 76
    const importW = 112
    const headControlsW = refreshW + 8 + groupsW + 8 + importW
    const headTwoRows = cw - headControlsW - 24 < 120
    const head: SemanticRect = { x: cx, y, width: headTwoRows ? cw : Math.max(120, cw - headControlsW - 24), height: 30 }
    this.rssHeadingNodes.push({ id: 'rss-heading', role: 'heading', name: RSS_PAGE_TITLE, rect: head })
    controls.push({ id: 'rss-heading', role: 'heading', name: RSS_PAGE_TITLE, focusable: false, rect: head, region: 'home', action: null })
    const headBtnY = headTwoRows ? y + 40 : y - 3
    const refreshRect: SemanticRect = { x: cx + cw - refreshW - 8 - groupsW - 8 - importW, y: headBtnY, width: refreshW, height: 36 }
    const groupsRect: SemanticRect = { x: cx + cw - groupsW - 8 - importW, y: headBtnY, width: groupsW, height: 36 }
    const importRect: SemanticRect = { x: cx + cw - importW, y: headBtnY, width: importW, height: 36 }
    controls.push({
      id: 'rss-refresh-all', role: 'button', name: rssRefreshLabel(busy), focusable: true,
      rect: refreshRect, region: 'home',
      states: { disabled: busy },
      action: () => this.rssAction('rss-refresh-all'),
    })
    controls.push({
      id: 'rss-group-manage', role: 'button', name: '分组', focusable: true,
      rect: groupsRect, region: 'home',
      states: { expanded: v.groupPanelOpen === true },
      action: () => this.rssAction('rss-group-toggle'),
    })
    controls.push({
      id: 'rss-open-import', role: 'button', name: '导入订阅', focusable: true,
      rect: importRect, region: 'home',
      action: () => this.rssAction('rss-open-import'),
    })
    y += headTwoRows ? 40 + 36 + 8 : 34
    const subtitleText = rssSubtitle(sources.length, unreadCount)
    const subtitle: SemanticRect = { x: cx, y, width: cw, height: 18 }
    controls.push({ id: 'rss-subtitle', role: 'status', name: subtitleText, focusable: false, rect: subtitle, region: 'home', action: null })
    y += 26

    // -- 分组 chips(旧 rss-groups:全部/各组/未分组;选中态=当前 rssGroup)--
    const groups = rssGroupNames(sources)
    const gl = rssGroupsLayout(cx, y, cw, groups)
    const curGroup = v.group
    controls.push({
      id: 'rss-groups', role: 'list', name: '分组条', focusable: false,
      rect: { x: cx, y, width: cw, height: Math.max(0, gl.endY - y) }, region: 'home', action: null,
    })
    for (const chip of gl.chips) {
      const selected = chip.id === 'all' ? curGroup === '' : chip.id === 'none' ? curGroup === '未分组' : curGroup === chip.label
      controls.push({
        id: chip.id === 'all' ? 'rss-group-all' : chip.id === 'none' ? 'rss-group-none' : `rss-group-${chip.label}`,
        role: 'button', name: chip.label, focusable: true,
        rect: chip.rect, region: 'home',
        states: { selected },
        action: () => this.rssAction('rss-group-select', rssGroupSelectPayload(chip.id === 'all' ? '' : chip.label)),
      })
    }
    y = gl.endY + 14

    // -- 工具栏:搜索 input + 订阅源排序 select(原生字段由 rssFieldSpecs 供给)--
    const tl = rssToolbarLayout(cx, y, cw)
    controls.push({ id: 'rss-search', role: 'status', name: '搜索订阅源或文章', focusable: false, rect: tl.search, region: 'home', action: null })
    controls.push({ id: 'rss-source-sort', role: 'status', name: '订阅源排序', focusable: false, rect: tl.sort, region: 'home', action: null })
    y = tl.endY + 14

    // -- 分组管理面板(仅 groupPanelOpen;旧 L10700–10706:空文案或 组名+草稿输入+改名钮)--
    let groupPanelGeom: RssGeomData['groupPanel'] = null
    if (v.groupPanelOpen === true) {
      const rowH = 40
      const panelH = 12 + (groups.length === 0 ? 18 : groups.length * rowH) + 12
      const card: SemanticRect = { x: cx, y, width: cw, height: panelH }
      if (groups.length === 0) {
        const emptyTextStr = rssGroupPanelEmptyText()
        const et: SemanticRect = { x: cx + 12, y: y + 12, width: Math.max(80, cw - 24), height: 18 }
        controls.push({ id: 'rss-group-panel-empty', role: 'status', name: emptyTextStr, focusable: false, rect: et, region: 'home', action: null })
        groupPanelGeom = { card, emptyText: et, emptyTextStr, rows: [] }
      } else {
        controls.push({ id: 'rss-group-panel', role: 'list', name: '分组管理', focusable: false, rect: card, region: 'home', action: null })
        const rowsGeomPanel: Array<{ group: string; row: SemanticRect; nameRect: SemanticRect; input: SemanticRect; rename: SemanticRect }> = []
        groups.forEach((g, i) => {
          const r = rssGroupRowLayout({ x: cx + 12, y: y + 12 + i * rowH, width: Math.max(160, cw - 24), group: g })
          controls.push({ id: `rss-group-panel-row-${i}`, role: 'listitem', name: g, focusable: false, rect: r.row, region: 'home', action: null })
          controls.push({ id: `rss-group-panel-name-${i}`, role: 'status', name: g, focusable: false, rect: r.nameRect, region: 'home', action: null })
          controls.push({
            id: `rss-group-rename-${i}`, role: 'button', name: `改名 ${g}`, focusable: true,
            rect: r.rename, region: 'home',
            action: () => this.rssAction('rss-group-rename', rssGroupRenamePayload(g)),
          })
          rowsGeomPanel.push({ group: g, row: r.row, nameRect: r.nameRect, input: r.input, rename: r.rename })
        })
        groupPanelGeom = { card, emptyText: null, emptyTextStr: '', rows: rowsGeomPanel }
      }
      y += panelH + 12
    }

    // -- 两栏(home homeColumns 口径:宽屏左右,窄屏上下堆叠)--
    const cols = layout.homeColumns
    const sideX = cx
    const sideW = cols.single ? cw : cols.leftWidth
    const mainX = cols.single ? cx : cx + cols.leftWidth + cols.gap
    const mainW = cols.single ? cw : cols.rightWidth
    const colTop = y

    // ---- 左栏:订阅源卡(标题+计数 / 空态 / 过滤空 / 行)----
    const sidePad = 12
    const sideHeadH = 26
    const rowGap = 6
    const sideRowH = 78
    let sideEmptyGeom: NonNullable<RssGeomData['side']['empty']> = {
      card: { x: 0, y: 0, width: 0, height: 0 },
      glyph: { x: 0, y: 0, width: 0, height: 0 },
      title: { x: 0, y: 0, width: 0, height: 0 },
      titleText: rssEmptyTitle(),
      message: { x: 0, y: 0, width: 0, height: 0 },
      messageText: rssEmptyMessage(),
      action: { x: 0, y: 0, width: 0, height: 0 },
    }
    let sideFilterEmpty: SemanticRect | null = null
    const sideRowsGeom: RssGeomData['side']['rows'] = []
    let sideBodyH = 0
    // #t210a 列表容器必须先于行声明:hitTestControls 后声明者在上,容器后声明会挡住
    // 全部行钮(t209c 同根因教训);rect 先占位,sideBodyH 定稿后回填。
    const sideCtrl: Control = { id: 'rss-side', role: 'list', name: '订阅源', focusable: false, rect: { x: sideX, y: colTop, width: sideW, height: 0 }, region: 'home', action: null }
    controls.push(sideCtrl)
    if (sources.length === 0) {
      // 空态(StatePanel 式:glyph「订」+ 标题 + 文案 + 导入订阅源钮;旧 L10713–10721)。
      sideBodyH = 12 + 44 + 10 + 22 + 6 + 36 + 10 + 40 + 12
      const innerX = sideX + sidePad
      const innerW = sideW - sidePad * 2
      sideEmptyGeom = {
        card: { x: innerX, y: colTop + sidePad + sideHeadH + 8, width: innerW, height: sideBodyH - sidePad * 2 },
        glyph: { x: innerX + (innerW - 44) / 2, y: colTop + sidePad + sideHeadH + 8 + 12, width: 44, height: 44 },
        title: { x: innerX, y: colTop + sidePad + sideHeadH + 8 + 12 + 44 + 10, width: innerW, height: 22 },
        titleText: rssEmptyTitle(),
        message: { x: innerX, y: colTop + sidePad + sideHeadH + 8 + 12 + 44 + 10 + 22 + 6, width: innerW, height: 36 },
        messageText: rssEmptyMessage(),
        action: { x: innerX + (innerW - 110) / 2, y: colTop + sidePad + sideHeadH + 8 + 12 + 44 + 10 + 22 + 6 + 36 + 10, width: 110, height: 40 },
      }
      controls.push({ id: 'rss-empty', role: 'status', name: `${rssEmptyTitle()}。${rssEmptyMessage()}`, focusable: false, rect: sideEmptyGeom.message, region: 'home', action: null })
      controls.push({
        id: 'rss-empty-import', role: 'button', name: '导入订阅源', focusable: true,
        rect: sideEmptyGeom.action, region: 'home',
        action: () => this.rssAction('rss-placeholder-import'),
      })
    } else if (visible.length === 0) {
      // 过滤空(旧 L10722)。
      sideBodyH = 24
      sideFilterEmpty = { x: sideX + sidePad, y: colTop + sidePad + sideHeadH + 8, width: Math.max(80, sideW - sidePad * 2), height: 24 }
      controls.push({ id: 'rss-side-filter-empty', role: 'status', name: rssSideFilterEmptyText(), focusable: false, rect: sideFilterEmpty, region: 'home', action: null })
    } else {
      // 行(旧 L10723–10756:li=主钮区+4 钮;主钮含标记/名/分组/未读徽标)。
      sideBodyH = visible.length * sideRowH + (visible.length - 1) * rowGap
      visible.forEach((s, i) => {
        const r = rssSourceRowLayout({ x: sideX + sidePad, y: colTop + sidePad + sideHeadH + 8 + i * (sideRowH + rowGap), width: Math.max(160, sideW - sidePad * 2), name: s.sourceName, group: s.sourceGroup, unread: rssSourceUnread(s) })
        const id = `rss-source-${i}`
        const active = activeSource?.id != null && activeSource.id === s.id
        const enabledOff = s.enabled === false
        const markText = rssSourceMark(s)
        const nameText = str(s.sourceName) || '（未命名）'
        const metaText = rssSourceMeta(s)
        const unreadText = rssSourceUnread(s) > 0 ? String(rssSourceUnread(s)) : ''
        controls.push({ id, role: 'listitem', name: nameText, focusable: false, rect: r.row, region: 'home', action: null })
        // 装饰 status 节点必须在 main 钮之前声明:hitTestControls 逆序(后声明在上)且不跳 action:null,
        // name/meta/unread 矩形都在 main 的顶部 42 高区域内,若声明在后会遮蔽主按钮点击。
        controls.push({ id: `rss-source-name-${i}`, role: 'status', name: nameText, focusable: false, rect: r.nameRect, region: 'home', action: null })
        controls.push({ id: `rss-source-meta-${i}`, role: 'status', name: metaText, focusable: false, rect: r.metaRect, region: 'home', action: null })
        if (r.unread) {
          controls.push({ id: `rss-source-unread-${i}`, role: 'status', name: `${unreadText} 未读`, focusable: false, rect: r.unread, region: 'home', action: null })
        }
        controls.push({
          id: `rss-source-main-${i}`, role: 'button', name: nameText, focusable: true,
          rect: { x: r.row.x, y: r.row.y, width: r.row.width, height: 42 }, region: 'home',
          states: { selected: active, disabled: enabledOff },
          action: () => this.rssAction('rss-open-source', rssRowPayload(s.id)),
        })
        controls.push({
          id: `rss-source-toggle-${i}`, role: 'button', name: enabledOff ? '启用' : '停用', focusable: true,
          rect: r.buttons.toggle, region: 'home',
          states: { checked: !enabledOff },
          action: () => this.rssAction('rss-toggle-enabled', rssRowPayload(s.id)),
        })
        controls.push({
          id: `rss-source-refresh-${i}`, role: 'button', name: '刷新', focusable: true,
          rect: r.buttons.refresh, region: 'home',
          action: () => this.rssAction('rss-open-source', rssRowPayload(s.id)),
        })
        controls.push({
          id: `rss-source-edit-${i}`, role: 'button', name: '编辑', focusable: true,
          rect: r.buttons.edit, region: 'home',
          action: () => this.rssAction('rss-edit-open', rssRowPayload(s.id)),
        })
        controls.push({
          id: `rss-source-remove-${i}`, role: 'button', name: '删除', focusable: true,
          rect: r.buttons.remove, region: 'home',
          action: () => this.rssAction('rss-remove', rssRowPayload(s.id)),
        })
        sideRowsGeom.push({
          source: s, id, rect: r.row, active, enabledOff,
          mark: r.mark, markText, nameRect: r.nameRect, nameText,
          metaRect: r.metaRect, metaText,
          unread: r.unread, unreadText,
          buttons: r.buttons,
          ariaLabel: `${nameText},${metaText}${enabledOff ? ',已停用' : ''}${unreadText ? `,${unreadText} 未读` : ''}`,
        })
      })
    }
    const sideH = sidePad + sideHeadH + 8 + sideBodyH + sidePad
    const sideCard: SemanticRect = { x: sideX, y: colTop, width: sideW, height: sideH }
    // 窄屏两栏变上下堆叠：右栏(main)必须落在左栏卡之下，否则两张卡重叠。
    const mainTop = cols.single ? colTop + sideH + 16 : colTop
    sideCtrl.rect = sideCard

    // ---- 右栏:文章区(占位或文章卡)----
    let placeholderGeom: NonNullable<RssGeomData['mainArea']['placeholder']> = {
      card: { x: 0, y: 0, width: 0, height: 0 },
      glyph: { x: 0, y: 0, width: 0, height: 0 },
      title: { x: 0, y: 0, width: 0, height: 0 },
      titleText: '',
      message: { x: 0, y: 0, width: 0, height: 0 },
      messageText: '',
      action: { x: 0, y: 0, width: 0, height: 0 },
      actionText: '',
    }
    let activeGeom: NonNullable<RssGeomData['mainArea']['active']> = {
      card: { x: 0, y: 0, width: 0, height: 0 },
      title: { x: 0, y: 0, width: 0, height: 0 },
      titleText: '',
      meta: { x: 0, y: 0, width: 0, height: 0 },
      metaText: '',
      refresh: { x: 0, y: 0, width: 0, height: 0 },
      markAllRead: { x: 0, y: 0, width: 0, height: 0 },
      filter: { x: 0, y: 0, width: 0, height: 0 },
      sort: { x: 0, y: 0, width: 0, height: 0 },
      loading: null,
      loadingText: '',
      emptyText: null,
      emptyTextStr: '',
      rows: [],
    }
    let mainH = 0
    if (!activeSource) {
      // 占位(旧 L10810–10821:图标+标题+副文案+钮「加一个源」/「导入订阅源」)。
      const hasSources = sources.length > 0
      const titleText = rssPlaceholderTitle(hasSources)
      const messageText = rssPlaceholderMessage(hasSources)
      const actionText = hasSources ? '加一个源' : '导入订阅源'
      mainH = 16 + 48 + 10 + 24 + 6 + 40 + 10 + 40 + 16
      const innerX = mainX + 16
      const innerW = mainW - 32
      let py = mainTop + 16
      placeholderGeom = {
        card: { x: mainX, y: mainTop, width: mainW, height: mainH },
        glyph: { x: innerX + (innerW - 48) / 2, y: py, width: 48, height: 48 },
        title: { x: innerX, y: py + 48 + 10, width: innerW, height: 24 },
        titleText,
        message: { x: innerX, y: py + 48 + 10 + 24 + 6, width: innerW, height: 40 },
        messageText,
        action: { x: innerX + (innerW - 110) / 2, y: py + 48 + 10 + 24 + 6 + 40 + 10, width: 110, height: 40 },
        actionText,
      }
      controls.push({
        id: 'rss-placeholder', role: 'status', name: `${titleText}。${messageText}`, focusable: false,
        rect: placeholderGeom.message, region: 'home', action: null,
      })
      controls.push({
        id: 'rss-placeholder-import', role: 'button', name: actionText, focusable: true,
        rect: placeholderGeom.action, region: 'home',
        action: () => this.rssAction('rss-placeholder-import'),
      })
    } else {
      // 文章卡(旧 L10758–10808:头 标题+meta+刷新+全部已读 / 筛选排序 / 状态行 / 文章行)。
      // #t210b-fix: feedTitle/sourceName 双空兜底「未命名订阅源」(旧口径 name 为空)
      const titleText = rssMainTitleText(v.feedTitle, activeSource)
      const metaText = `${articles.length} 篇 · ${unreadCount} 未读`
      const refreshW2 = 72
      const markAllW = 88
      const markAllRect: SemanticRect = { x: mainX + mainW - 12 - markAllW, y: mainTop + 12, width: markAllW, height: 30 }
      const refreshRect2: SemanticRect = { x: markAllRect.x - 8 - refreshW2, y: mainTop + 12, width: refreshW2, height: 30 }
      const titleRect: SemanticRect = { x: mainX + 12, y: mainTop + 12, width: Math.max(80, refreshRect2.x - (mainX + 12) - 8), height: 24 }
      const metaRect: SemanticRect = { x: mainX + 12, y: mainTop + 38, width: Math.max(80, mainW - 24), height: 16 }
      const filterRect: SemanticRect = { x: mainX + 12, y: mainTop + 60, width: 120, height: 32 }
      const sortRect: SemanticRect = { x: filterRect.x + 120 + 12, y: mainTop + 60, width: 120, height: 32 }
      const contentTop = mainTop + 60 + 32 + 10
      let contentH = 0
      let loadingRect: SemanticRect | null = null
      const loadingText = ''
      let emptyRect: SemanticRect | null = null
      let emptyTextStr = ''
      const rowsGeom: NonNullable<RssGeomData['mainArea']['active']>['rows'] = []
      if (busy) {
        // 旧 p.muted「加载中…」(rssBusy)。
        contentH = 18
        loadingRect = { x: mainX + 12, y: contentTop, width: Math.max(80, mainW - 24), height: 18 }
        controls.push({ id: 'rss-articles-loading', role: 'status', name: '加载中…', focusable: false, rect: loadingRect, region: 'home', action: null })
      } else if (articles.length === 0) {
        contentH = 20
        emptyTextStr = rssArticlesEmptyText()
        emptyRect = { x: mainX + 12, y: contentTop, width: Math.max(80, mainW - 24), height: 20 }
        controls.push({ id: 'rss-articles-empty', role: 'status', name: emptyTextStr, focusable: false, rect: emptyRect, region: 'home', action: null })
      } else {
        const visibleArticles = filterRssArticles(articles, { filter: v.filter, sort: v.sort, query: v.query })
        if (visibleArticles.length === 0) {
          contentH = 20
          emptyTextStr = rssArticlesFilterEmptyText()
          emptyRect = { x: mainX + 12, y: contentTop, width: Math.max(80, mainW - 24), height: 20 }
          controls.push({ id: 'rss-articles-filter-empty', role: 'status', name: emptyTextStr, focusable: false, rect: emptyRect, region: 'home', action: null })
        } else {
          const artRowH = 46
          contentH = visibleArticles.length * artRowH + (visibleArticles.length - 1) * rowGap
          visibleArticles.forEach((a, i) => {
            const r = rssArticleRowLayout({ x: mainX + 12, y: contentTop + i * (artRowH + rowGap), width: Math.max(160, mainW - 24), title: a.title, date: a.date, unread: a.read !== true })
            const id = `rss-article-${i}`
            const read = a.read === true
            const titleStr = str(a.title) || '（无标题）'
            // #t210b-fix: 无日期兜底非空(旧口径 date 空且已读时 name 为空)
            const dateStr = rssArticleDateText(a.date, read)
            controls.push({ id, role: 'listitem', name: titleStr, focusable: false, rect: r.row, region: 'home', action: null })
            controls.push({
              id: `rss-article-favorite-${i}`, role: 'button', name: a.favorite === true ? '取消收藏' : '收藏', focusable: true,
              rect: r.star, region: 'home',
              states: { checked: a.favorite === true },
              action: () => this.rssAction('rss-article-favorite', rssRowPayload(a.id)),
            })
            controls.push({
              id: `rss-article-title-${i}`, role: 'button', name: titleStr, focusable: true,
              rect: r.titleRect, region: 'home',
              action: () => this.rssAction('rss-article-open', rssRowPayload(a.id)),
            })
            controls.push({ id: `rss-article-date-${i}`, role: 'status', name: dateStr, focusable: false, rect: r.dateRect, region: 'home', action: null })
            rowsGeom.push({
              article: a, id, rect: r.row, read,
              star: r.star, titleRect: r.titleRect, titleText: titleStr,
              dateRect: r.dateRect, dateText: dateStr,
              ariaLabel: `${titleStr},${dateStr}${a.favorite === true ? ',已收藏' : ''}`,
            })
          })
        }
      }
      mainH = 12 + 24 + 2 + 16 + 6 + 32 + 10 + contentH + 12
      controls.push({ id: 'rss-main-title', role: 'heading', name: titleText, focusable: false, rect: titleRect, region: 'home', action: null })
      this.rssHeadingNodes.push({ id: 'rss-main-title', role: 'heading', name: titleText, rect: titleRect })
      controls.push({ id: 'rss-main-meta', role: 'status', name: metaText, focusable: false, rect: metaRect, region: 'home', action: null })
      controls.push({
        id: 'rss-source-refresh', role: 'button', name: '刷新', focusable: true,
        rect: refreshRect2, region: 'home',
        states: { disabled: busy },
        action: () => this.rssAction('rss-open-source', rssRowPayload(activeSource.id)),
      })
      controls.push({
        id: 'rss-mark-all-read', role: 'button', name: '全部已读', focusable: true,
        rect: markAllRect, region: 'home',
        states: { disabled: busy || articles.length === 0 },
        action: () => this.rssAction('rss-mark-all-read'),
      })
      controls.push({ id: 'rss-filter', role: 'status', name: '文章筛选', focusable: false, rect: filterRect, region: 'home', action: null })
      controls.push({ id: 'rss-sort', role: 'status', name: '文章排序', focusable: false, rect: sortRect, region: 'home', action: null })
      activeGeom = {
        card: { x: mainX, y: mainTop, width: mainW, height: mainH },
        title: titleRect, titleText,
        meta: metaRect, metaText,
        refresh: refreshRect2, markAllRead: markAllRect,
        filter: filterRect, sort: sortRect,
        loading: loadingRect, loadingText: busy ? '加载中…' : '',
        emptyText: emptyRect, emptyTextStr,
        rows: rowsGeom,
      }
    }

    // ---- 消息行(旧 rssMessage;两栏/堆叠底部)----
    const columnsH = cols.single ? sideH + 16 + mainH : Math.max(sideH, mainH)
    let messageRect: SemanticRect | null = null
    const messageText = v.message
    if (messageText) {
      messageRect = { x: cx, y: y + columnsH + 12, width: cw, height: 18 }
      controls.push({ id: 'rss-message', role: 'status', name: messageText, focusable: false, rect: messageRect, region: 'home', action: null })
    }

    const contentHeight = Math.max(0, y + columnsH + (messageRect ? 18 + 12 : 0) - layout.main.y + 24)

    // ---- 三弹层(视口坐标;open 才有)----
    const mainRect: SemanticRect = { x: layout.main.x, y: layout.main.y, width: layout.main.width, height: layout.main.height }
    let importSheetGeom: RssGeomData['importSheet'] = null
    if (v.importSheet.open === true) {
      const il = rssImportSheetLayout({ main: mainRect, hasMessage: v.importSheet.message !== '' })
      const submitDisabled = busy || v.importSheet.text.trim() === ''
      importSheetGeom = {
        mask: il.mask, panel: il.panel,
        header: il.header, headerText: '导入订阅源',
        close: il.close,
        hint: il.hint, hintStr: RSS_IMPORT_HINT_TEXT,
        textarea: il.textarea,
        file: il.row.file, submit: il.row.submit,
        submitDisabled,
        message: il.message, messageStr: v.importSheet.message,
      }
      // 遮罩(点击关闭;旧 mask @click.self)。弹层控件 region:'dialog'(视口坐标,不减 off)。
      controls.push({
        id: 'rss-import-mask', role: 'button', name: '关闭', focusable: false,
        rect: il.mask, region: 'dialog', action: () => this.rssAction('rss-import-close'),
      })
      controls.push({
        id: 'rss-import-sheet', role: 'dialog', name: '导入订阅源', focusable: false,
        rect: il.panel, region: 'dialog', states: { modal: true }, action: null,
      })
      controls.push({ id: 'rss-import-header', role: 'heading', name: '导入订阅源', focusable: false, rect: il.header, region: 'dialog', action: null })
      controls.push({ id: 'rss-import-close', role: 'button', name: '关闭', focusable: true, rect: il.close, region: 'dialog', states: { modal: true }, action: () => this.rssAction('rss-import-close') })
      controls.push({ id: 'rss-import-hint', role: 'status', name: RSS_IMPORT_HINT_TEXT, focusable: false, rect: il.hint, region: 'dialog', action: null })
      controls.push({ id: 'rss-import-text', role: 'status', name: '订阅源 JSON', focusable: false, rect: il.textarea, region: 'dialog', action: null })
      controls.push({ id: 'rss-import-file', role: 'button', name: '选择文件', focusable: true, rect: il.row.file, region: 'dialog', action: () => { void this.rssPickImportFile() } })
      controls.push({
        id: 'rss-import-submit', role: 'button', name: '导入', focusable: true,
        rect: il.row.submit, region: 'dialog',
        states: { disabled: submitDisabled },
        action: () => this.rssAction('rss-import-submit'),
      })
      if (il.message) {
        controls.push({ id: 'rss-import-message', role: 'status', name: v.importSheet.message, focusable: false, rect: il.message, region: 'dialog', action: null })
      }
    }
    let articleSheetGeom: RssGeomData['articleSheet'] = null
    const sheetArticle = v.articleSheet.open === true ? this.rssSheetArticle(v) : null
    if (v.articleSheet.open === true) {
      const art = sheetArticle
      const hasLink = !!art && str(art.link) !== ''
      const hasError = v.articleSheet.error !== ''
      const al = rssArticleSheetLayout({ main: mainRect, hasLink, hasError })
      const titleStr = art ? (str(art.title) || '（无标题）') : '（无标题）'
      const authorStr = art ? str(art.author) : ''
      // #t210b-fix: date/author 双空兜底非空(旧口径双空时 name 为空)
      const metaStr = rssArticleMetaText(art ? art.date : '', authorStr)
      const loadingStr = v.articleSheet.loading === true ? rssArticleLoadingText() : ''
      const contentStr = art && str(art.content) ? str(art.content) : ''
      const summaryStr = art ? (str(art.summary) || '（无摘要）') : '（无摘要）'
      const errorStr = v.articleSheet.error
      const favoriteStr = art?.favorite === true ? '已收藏' : '收藏'
      articleSheetGeom = {
        mask: al.mask, panel: al.panel,
        header: al.header, headerText: titleStr,
        close: al.close,
        meta: al.meta, metaStr,
        loading: al.loading, loadingStr,
        content: contentStr ? al.content : null, contentStr,
        summary: contentStr || v.articleSheet.loading === true ? null : al.summary, summaryStr,
        error: al.error ? { card: al.error.card, title: al.error.title, titleStr: rssArticleErrorTitle(), message: al.error.message, messageStr: errorStr, retry: al.error.retry } : null,
        favorite: al.favorite, favoriteStr,
        link: al.link,
      }
      controls.push({
        id: 'rss-article-mask', role: 'button', name: '关闭', focusable: false,
        rect: al.mask, region: 'dialog', action: () => this.rssAction('rss-article-close'),
      })
      controls.push({
        id: 'rss-article-sheet', role: 'dialog', name: titleStr, focusable: false,
        rect: al.panel, region: 'dialog', states: { modal: true }, action: null,
      })
      controls.push({ id: 'rss-article-header', role: 'heading', name: titleStr, focusable: false, rect: al.header, region: 'dialog', action: null })
      controls.push({ id: 'rss-article-close', role: 'button', name: '关闭', focusable: true, rect: al.close, region: 'dialog', states: { modal: true }, action: () => this.rssAction('rss-article-close') })
      controls.push({ id: 'rss-article-meta', role: 'status', name: metaStr, focusable: false, rect: al.meta, region: 'dialog', action: null })
      if (loadingStr) {
        controls.push({ id: 'rss-article-loading', role: 'status', name: loadingStr, focusable: false, rect: al.loading, region: 'dialog', action: null })
      }
      if (contentStr) {
        controls.push({ id: 'rss-article-content', role: 'status', name: contentStr, focusable: false, rect: al.content, region: 'dialog', action: null })
      } else if (v.articleSheet.loading !== true) {
        controls.push({ id: 'rss-article-summary', role: 'status', name: summaryStr, focusable: false, rect: al.summary, region: 'dialog', action: null })
        if (al.error) {
          controls.push({ id: 'rss-article-error', role: 'alert', name: `${rssArticleErrorTitle()}。${errorStr}`, focusable: false, rect: al.error.card, region: 'dialog', states: { modal: true, error: true }, action: null })
          controls.push({ id: 'rss-article-retry', role: 'button', name: '重试', focusable: true, rect: al.error.retry, region: 'dialog', states: { modal: true }, action: () => this.rssAction('rss-article-retry') })
        }
      }
      controls.push({
        id: 'rss-article-favorite', role: 'button', name: favoriteStr, focusable: true,
        rect: al.favorite, region: 'dialog',
        states: { checked: art?.favorite === true },
        action: () => this.rssAction('rss-article-favorite', rssRowPayload(art?.id)),
      })
      if (al.link) {
        controls.push({ id: 'rss-article-link', role: 'button', name: '原文', focusable: true, rect: al.link, region: 'dialog', action: () => this.rssOpenArticleLink(art?.link) })
      }
    }
    let editorGeom: RssGeomData['editor'] = null
    if (v.editor) {
      const ed = v.editor
      const hasError = str(ed.error) !== ''
      const el = rssEditorSheetLayout({ main: mainRect, hasError })
      editorGeom = {
        mask: el.mask, panel: el.panel,
        header: el.header, headerText: '编辑订阅源',
        close: el.close,
        labels: el.labels,
        name: el.name, group: el.group, url: el.url,
        enabled: el.enabled, enabledLabel: el.enabledLabel, enabledLabelStr: rssEditEnabledLabel(),
        error: el.error, errorStr: str(ed.error),
        save: el.save, cancel: el.cancel,
      }
      controls.push({
        id: 'rss-editor-mask', role: 'button', name: '关闭', focusable: false,
        rect: el.mask, region: 'dialog', action: () => this.rssAction('rss-edit-cancel'),
      })
      controls.push({
        id: 'rss-editor-sheet', role: 'dialog', name: '编辑订阅源', focusable: false,
        rect: el.panel, region: 'dialog', states: { modal: true }, action: null,
      })
      controls.push({ id: 'rss-editor-header', role: 'heading', name: '编辑订阅源', focusable: false, rect: el.header, region: 'dialog', action: null })
      controls.push({ id: 'rss-editor-close', role: 'button', name: '关闭', focusable: true, rect: el.close, region: 'dialog', states: { modal: true }, action: () => this.rssAction('rss-edit-cancel') })
      controls.push({ id: 'rss-edit-name-label', role: 'status', name: '名称', focusable: false, rect: el.labels.name, region: 'dialog', action: null })
      controls.push({ id: 'rss-edit-name', role: 'status', name: '名称输入', focusable: false, rect: el.name, region: 'dialog', action: null })
      controls.push({ id: 'rss-edit-group-label', role: 'status', name: '分组', focusable: false, rect: el.labels.group, region: 'dialog', action: null })
      controls.push({ id: 'rss-edit-group', role: 'status', name: '分组输入', focusable: false, rect: el.group, region: 'dialog', action: null })
      controls.push({ id: 'rss-edit-url-label', role: 'status', name: '订阅地址', focusable: false, rect: el.labels.url, region: 'dialog', action: null })
      controls.push({ id: 'rss-edit-url', role: 'status', name: '订阅地址输入', focusable: false, rect: el.url, region: 'dialog', action: null })
      controls.push({
        id: 'rss-edit-enabled', role: 'button', name: rssEditEnabledLabel(), focusable: true,
        rect: el.enabled, region: 'dialog',
        states: { checked: ed.enabled !== false },
        action: () => this.rssAction('rss-edit-enabled'),
      })
      if (hasError) {
        controls.push({ id: 'rss-edit-error', role: 'alert', name: str(ed.error), focusable: false, rect: el.error as SemanticRect, region: 'dialog', states: { modal: true, error: true }, action: null })
      }
      controls.push({ id: 'rss-edit-save', role: 'button', name: '保存', focusable: true, rect: el.save, region: 'dialog', states: { modal: true }, action: () => this.rssAction('rss-edit-save') })
      controls.push({ id: 'rss-edit-cancel', role: 'button', name: '取消', focusable: true, rect: el.cancel, region: 'dialog', states: { modal: true }, action: () => this.rssAction('rss-edit-cancel') })
    }

    this.rssGeomData = {
      contentHeight,
      heading: head,
      subtitle, subtitleText,
      headButtons: { refresh: refreshRect, groups: groupsRect, import: importRect },
      groupChips: gl.chips.map((c) => ({ id: c.id, label: c.label, rect: c.rect })),
      toolbar: { search: tl.search, sort: tl.sort },
      groupPanel: groupPanelGeom,
      columns: {
        single: cols.single,
        side: sideCard,
        main: activeSource ? activeGeom.card : placeholderGeom.card,
      },
      side: {
        card: sideCard,
        title: { x: sideX + sidePad, y: colTop + sidePad, width: Math.max(60, sideW - sidePad * 2 - 60), height: 22 },
        titleText: '订阅源',
        count: { x: sideX + sideW - sidePad - 56, y: colTop + sidePad + 2, width: 56, height: 18 },
        countText: String(visible.length),
        empty: sources.length === 0 ? sideEmptyGeom : null,
        filterEmpty: sideFilterEmpty,
        filterEmptyText: rssSideFilterEmptyText(),
        rows: sideRowsGeom,
      },
      mainArea: {
        placeholder: activeSource ? null : placeholderGeom,
        active: activeSource ? activeGeom : null,
      },
      message: messageRect,
      messageText,
      importSheet: importSheetGeom,
      articleSheet: articleSheetGeom,
      editor: editorGeom,
    }
    this.maxScroll = layout.maxScrollFor(contentHeight)
    this.scrollOffset = clamp(this.scrollOffset, 0, this.maxScroll)
    this.controls = controls
    if (this.focusId && !controls.some((c) => c.id === this.focusId)) this.focusId = null
    this.builtRoute = this.route
  }

  /**
   * #t211a 阅读足迹几何(单列全宽卡;口径对齐旧 App.vue @c46d098 L10817–10971)。
   * 段落序:页头(标题+刷新)→副标→快捷 4 钮→摘要 3 格→状态(加载/错误/统计主体)。
   * 统计主体:热力卡→近 7 天卡→时段卡→按书排行卡→最近会话卡。
   * 语义节点仅建卡 §33 列出的 id;卡标题/计数 span 只绘制不建节点(避免空 name)。
   */
  private rebuildProfileGeometry(
    layout: GpuAppShellLayout,
    controls: Control[],
    measure: (t: string, s: number) => number,
  ): void {
    const v = this.profile ?? buildProfileView(null)
    const cx = layout.homeContent.left
    const cw = layout.homeContent.width
    const pad = 16
    const cardGap = 14
    void measure
    let y = layout.main.y + (layout.navMode === 'side' ? 24 : 16)

    // -- 页头:h2「阅读足迹」+ 刷新钮(旧 L10817–10825 口径)--
    const refreshW = 88
    const head: SemanticRect = { x: cx, y, width: Math.max(120, cw - refreshW - 12), height: 30 }
    controls.push({ id: PROFILE_NODE.heading, role: 'heading', name: PROFILE_PAGE_TITLE, focusable: false, rect: head, region: 'home', action: null })
    const refreshRect: SemanticRect = { x: cx + cw - refreshW, y: y - 3, width: refreshW, height: 36 }
    controls.push({
      id: PROFILE_NODE.refresh, role: 'button', name: PROFILE_REFRESH_LABEL, focusable: true,
      rect: refreshRect, region: 'home', states: { disabled: v.busy },
      action: () => this.profileAction('profile-refresh'),
    })
    y += 34

    // -- 副标「读了多久、读了哪本，都在这里」--
    const subtitle: SemanticRect = { x: cx, y, width: cw, height: 18 }
    controls.push({ id: PROFILE_NODE.sub, role: 'status', name: PROFILE_PAGE_SUBTITLE, focusable: false, rect: subtitle, region: 'home', action: null })
    y += 26

    // -- 快捷 4 钮(书源/存储/搜索/订阅;旧 L10827–10852 口径)--
    const scGap = 10
    const scW = (cw - scGap * 3) / 4
    const scNames = profileShortcutNames(v.shortcuts)
    const scDefs: Array<{ id: string; name: string; action: ProfileAction }> = [
      { id: PROFILE_NODE.shortcutSources, name: scNames.sources, action: 'profile-shortcut-sources' },
      { id: PROFILE_NODE.shortcutStorage, name: scNames.storage, action: 'profile-shortcut-storage' },
      { id: PROFILE_NODE.shortcutSearch, name: scNames.search, action: 'profile-shortcut-search' },
      { id: PROFILE_NODE.shortcutRss, name: scNames.rss, action: 'profile-shortcut-rss' },
    ]
    const shortcutRects: SemanticRect[] = []
    for (let i = 0; i < scDefs.length; i++) {
      const r: SemanticRect = { x: cx + i * (scW + scGap), y, width: scW, height: 60 }
      shortcutRects.push(r)
      controls.push({ id: scDefs[i].id, role: 'button', name: scDefs[i].name, focusable: true, rect: r, region: 'home', action: () => this.profileAction(scDefs[i].action) })
    }
    y += 60 + cardGap

    // -- 摘要 3 格(今日/最近七天/累计;旧 L10854–10876 口径)--
    const tGap = 10
    const tW = (cw - tGap * 2) / 3
    const last7Total = profileLast7TotalMs(v.last7Days)
    const tileDefs: Array<{ id: string; name: string }> = [
      { id: PROFILE_NODE.statsToday, name: profileSummaryTileName(PROFILE_TILE_TODAY, formatReadingDuration(v.todayMs), PROFILE_TILE_TODAY_HINT) },
      { id: PROFILE_NODE.statsWeek7, name: profileSummaryTileName(PROFILE_TILE_WEEK7, profileShortDuration(last7Total), `日均可读 ${formatReadingDuration(profileLast7DailyAvgMs(last7Total))}`) },
      { id: PROFILE_NODE.statsTotal, name: profileSummaryTileName(PROFILE_TILE_TOTAL, profileShortDuration(v.totalMs), `近 30 天 ${formatReadingDuration(v.last30Ms)}`) },
    ]
    const tileRects: SemanticRect[] = []
    for (let i = 0; i < tileDefs.length; i++) {
      const r: SemanticRect = { x: cx + i * (tW + tGap), y, width: tW, height: 86 }
      tileRects.push(r)
      controls.push({ id: tileDefs[i].id, role: 'status', name: tileDefs[i].name, focusable: false, rect: r, region: 'home', action: null })
    }
    y += 86 + cardGap

    // -- 状态分支(与旧 v-if/v-else-if 链一致):busy&&!hasStats→加载;error→错误卡;hasStats→主体 --
    let loading: SemanticRect | null = null
    let error: ProfileGeomData['error'] = null
    let heat: ProfileGeomData['heat'] = null
    let week: ProfileGeomData['week'] = null
    let hours: ProfileGeomData['hours'] = null
    let books: ProfileGeomData['books'] = null
    let sessions: ProfileGeomData['sessions'] = null

    if (v.busy && !v.hasStats) {
      loading = { x: cx, y, width: cw, height: 22 }
      controls.push({ id: PROFILE_NODE.statsLoading, role: 'status', name: PROFILE_LOADING_TEXT, focusable: false, rect: loading, region: 'home', action: null })
      y += 22 + cardGap
    } else if (v.error) {
      const cardH = 64
      const card: SemanticRect = { x: cx, y, width: cw, height: cardH }
      const textRect: SemanticRect = { x: cx + pad, y: y + 14, width: Math.max(80, cw - pad * 2 - 88), height: 36 }
      const retryRect: SemanticRect = { x: cx + cw - pad - 76, y: y + 14, width: 76, height: 36 }
      error = { card, text: textRect, retry: retryRect }
      controls.push({ id: PROFILE_NODE.statsError, role: 'alert', name: v.error, focusable: false, rect: card, region: 'home', action: null })
      controls.push({ id: PROFILE_NODE.statsRetry, role: 'button', name: PROFILE_RETRY_LABEL, focusable: true, rect: retryRect, region: 'home', action: () => this.profileAction('stats-retry') })
      y += cardH + cardGap
    } else if (v.hasStats) {
      // -- 热力卡(全宽;周为列 7 行;旧 L10880–10905 口径)--
      const cellSize = 14
      const cellGap = 4
      const pitch = cellSize + cellGap
      const allWeeks = profileHeatWeeks(v.heat)
      const maxWeeks = Math.max(1, Math.floor((cw - pad * 2 + cellGap) / pitch))
      const heatWeeks = allWeeks.length > maxWeeks ? allWeeks.slice(allWeeks.length - maxWeeks) : allWeeks
      const headH = 26
      const legendH = 14
      const dayRows = heatWeeks.reduce((max, wk) => Math.max(max, wk.length), 0)
      const gridH = dayRows > 0 ? dayRows * pitch - cellGap : cellSize
      const gridW = heatWeeks.length > 0 ? heatWeeks.length * pitch - cellGap : cellSize
      const cardH = pad + headH + 10 + gridH + 12 + legendH + pad
      const heatCard: SemanticRect = { x: cx, y, width: cw, height: cardH }
      const heatTitleRect: SemanticRect = { x: cx + pad, y: y + pad, width: Math.max(60, cw * 0.5), height: 20 }
      const streakRect: SemanticRect = { x: cx + cw - pad - 130, y: y + pad, width: 130, height: 20 }
      const gx = cx + pad
      const gy = y + pad + headH + 10
      const cells: Array<{ rect: SemanticRect; day: ProfileHeatDay | null }> = []
      heatWeeks.forEach((wk, wi) => {
        wk.forEach((day, di) => {
          cells.push({ rect: { x: gx + wi * pitch, y: gy + di * pitch, width: cellSize, height: cellSize }, day })
        })
      })
      const gridRect: SemanticRect = { x: gx, y: gy, width: Math.max(cellSize, gridW), height: Math.max(cellSize, gridH) }
      const legendY = gy + gridH + 12
      const legendCell = 10
      const legendCellGap = 3
      const legendLow: SemanticRect = { x: gx, y: legendY, width: 16, height: 14 }
      const legendCells: SemanticRect[] = []
      for (let i = 0; i < 5; i++) legendCells.push({ x: gx + 20 + i * (legendCell + legendCellGap), y: legendY, width: legendCell, height: legendCell })
      const legendHigh: SemanticRect = { x: gx + 20 + 5 * (legendCell + legendCellGap), y: legendY, width: 16, height: 14 }
      const heatAria = profileHeatAria(v.streak)
      heat = { card: heatCard, title: heatTitleRect, streak: streakRect, cells, ariaLabel: heatAria, legendLow, legendCells, legendHigh }
      controls.push({ id: PROFILE_NODE.statsHeat, role: 'image', name: heatAria, focusable: false, rect: gridRect, region: 'home', action: null })
      y += cardH + cardGap

      // -- 近 7 天卡(7 列柱;旧 L10907–10930 口径)--
      const last7 = v.last7Days
      const last7Max = profileLast7MaxMs(last7)
      const headH2 = 26
      const valueH = 16
      const trackH = 90
      const labelH = 16
      const colGap = 8
      const colW = (cw - pad * 2 - colGap * 6) / 7
      const gridTop = y + pad + headH2 + 8
      const cardH2 = pad + headH2 + 8 + valueH + 4 + trackH + 4 + labelH + pad
      const weekCard: SemanticRect = { x: cx, y, width: cw, height: cardH2 }
      const weekTitleRect: SemanticRect = { x: cx + pad, y: y + pad, width: Math.max(60, cw * 0.5), height: 20 }
      const last30Rect: SemanticRect = { x: cx + cw - pad - 150, y: y + pad, width: 150, height: 20 }
      const cols: Array<{ value: SemanticRect; track: SemanticRect; bar: SemanticRect; label: SemanticRect }> = []
      for (let i = 0; i < 7; i++) {
        const day = last7[i]
        const colX = cx + pad + i * (colW + colGap)
        const value: SemanticRect = { x: colX, y: gridTop, width: colW, height: valueH }
        const track: SemanticRect = { x: colX, y: gridTop + valueH + 4, width: colW, height: trackH }
        const ms = day ? day.ms : 0
        const pct = profileBarPercent(ms, last7Max)
        const barH = pct > 0 ? Math.max(2, Math.round((trackH * pct) / 100)) : 0
        const bar: SemanticRect = { x: colX, y: track.y + trackH - barH, width: colW, height: barH }
        const label: SemanticRect = { x: colX, y: track.y + trackH + 4, width: colW, height: labelH }
        cols.push({ value, track, bar, label })
      }
      const weekGrid: SemanticRect = { x: cx + pad, y: gridTop, width: cw - pad * 2, height: valueH + 4 + trackH + 4 + labelH }
      const weekAria = `近 7 天阅读 ${formatReadingDuration(profileLast7TotalMs(last7))}`
      week = { card: weekCard, title: weekTitleRect, last30: last30Rect, grid: weekGrid, ariaLabel: weekAria, cols }
      controls.push({ id: PROFILE_NODE.statsWeek, role: 'image', name: weekAria, focusable: false, rect: weekGrid, region: 'home', action: null })
      y += cardH2 + cardGap

      // -- 时段卡(24 列;rawMax≤0→空文案,使 profile-hourly-empty 可达;旧 L10932–10950 口径)--
      const hours24 = v.hours
      const rawMax = hours24.reduce((m, x) => Math.max(m, x), 0)
      const hoursEmptyFlag = rawMax <= 0
      const headH3 = 26
      const hourTrackH = 70
      const hourLabelH = 16
      const cardH3 = pad + headH3 + 8 + (hoursEmptyFlag ? 20 : hourTrackH + 4 + hourLabelH) + pad
      const hoursCard: SemanticRect = { x: cx, y, width: cw, height: cardH3 }
      const hoursTitleRect: SemanticRect = { x: cx + pad, y: y + pad, width: Math.max(60, cw * 0.55), height: 20 }
      const hoursSubRect: SemanticRect = { x: cx + cw - pad - 80, y: y + pad, width: 80, height: 20 }
      let hoursEmptyRect: SemanticRect | null = null
      let hoursGrid: SemanticRect | null = null
      const hourCols: Array<{ track: SemanticRect; bar: SemanticRect; label: SemanticRect }> = []
      if (hoursEmptyFlag) {
        hoursEmptyRect = { x: cx + pad, y: y + pad + headH3 + 8, width: cw - pad * 2, height: 20 }
        controls.push({ id: PROFILE_NODE.hourlyEmpty, role: 'status', name: PROFILE_HOURS_EMPTY, focusable: false, rect: hoursEmptyRect, region: 'home', action: null })
      } else {
        const gridTop3 = y + pad + headH3 + 8
        const colW3 = (cw - pad * 2) / 24
        for (let i = 0; i < 24; i++) {
          const colX = cx + pad + i * colW3
          const track: SemanticRect = { x: colX + colW3 / 2 - 5, y: gridTop3, width: 10, height: hourTrackH }
          const ms = hours24[i]
          const pct = profileBarPercent(ms, rawMax)
          const barH = pct > 0 ? Math.max(2, Math.round((hourTrackH * pct) / 100)) : 0
          const bar: SemanticRect = { x: colX + colW3 / 2 - 5, y: track.y + hourTrackH - barH, width: 10, height: barH }
          const label: SemanticRect = { x: colX, y: track.y + hourTrackH + 4, width: colW3, height: hourLabelH }
          hourCols.push({ track, bar, label })
        }
        hoursGrid = { x: cx + pad, y: gridTop3, width: cw - pad * 2, height: hourTrackH + 4 + hourLabelH }
        controls.push({ id: PROFILE_NODE.statsHours, role: 'image', name: PROFILE_HOURS_ARIA, focusable: false, rect: hoursGrid, region: 'home', action: null })
      }
      hours = { card: hoursCard, title: hoursTitleRect, sub: hoursSubRect, empty: hoursEmptyRect, grid: hoursGrid, ariaLabel: PROFILE_HOURS_ARIA, cols: hourCols }
      y += cardH3 + cardGap

      // -- 按书排行卡(可见行;books>50 才有 more 钮;旧 L10952–10975 口径)--
      const allBooks = v.books
      const visibleBooks = profileVisibleBooks(allBooks, v.booksExpanded)
      const rowH = 56
      const rowGap = 8
      const headH4 = 26
      const listH = visibleBooks.length > 0 ? visibleBooks.length * rowH + (visibleBooks.length - 1) * rowGap : 20
      const moreH = allBooks.length > PROFILE_RANK_LIMIT ? 44 : 0
      const cardH4 = pad + headH4 + 10 + listH + moreH + pad
      const booksCard: SemanticRect = { x: cx, y, width: cw, height: cardH4 }
      const booksTitleRect: SemanticRect = { x: cx + pad, y: y + pad, width: Math.max(60, cw * 0.5), height: 20 }
      const countRect: SemanticRect = { x: cx + cw - pad - 60, y: y + pad, width: 60, height: 20 }
      const listY = y + pad + headH4 + 10
      let booksListRect: SemanticRect | null = null
      let booksEmptyRect: SemanticRect | null = null
      const bookRows: SemanticRect[] = []
      if (allBooks.length === 0) {
        booksEmptyRect = { x: cx + pad, y: listY, width: cw - pad * 2, height: 20 }
        controls.push({ id: PROFILE_NODE.booksEmpty, role: 'status', name: PROFILE_BOOKS_EMPTY, focusable: false, rect: booksEmptyRect, region: 'home', action: null })
      } else {
        booksListRect = { x: cx + pad, y: listY, width: cw - pad * 2, height: listH }
        controls.push({ id: PROFILE_NODE.books, role: 'list', name: PROFILE_BOOKS_TITLE, focusable: false, rect: booksListRect, region: 'home', action: null })
        visibleBooks.forEach((book, i) => {
          const r: SemanticRect = { x: cx + pad, y: listY + i * (rowH + rowGap), width: cw - pad * 2, height: rowH }
          bookRows.push(r)
          controls.push({ id: `${PROFILE_NODE.bookPrefix}${i}`, role: 'listitem', name: profileBookItemName(book), focusable: false, rect: r, region: 'home', action: null })
        })
      }
      let moreRect: SemanticRect | null = null
      if (allBooks.length > PROFILE_RANK_LIMIT) {
        moreRect = { x: cx + (cw - 120) / 2, y: listY + listH + 8, width: 120, height: 36 }
        controls.push({ id: PROFILE_NODE.statsMore, role: 'button', name: profileMoreAriaLabel(allBooks.length, v.booksExpanded), focusable: true, rect: moreRect, region: 'home', states: { expanded: v.booksExpanded }, action: () => this.profileAction('stats-more') })
      }
      books = { card: booksCard, title: booksTitleRect, count: countRect, list: booksListRect, empty: booksEmptyRect, rows: bookRows, more: moreRect }
      y += cardH4 + cardGap

      // -- 最近会话卡(最多 8 行;旧 L10977–11000 口径)--
      const sessList = profileSessionList(v.sessions)
      const sRowH = 48
      const sRowGap = 6
      const headH5 = 26
      const sListH = sessList.length > 0 ? sessList.length * sRowH + (sessList.length - 1) * sRowGap : 20
      const cardH5 = pad + headH5 + 10 + sListH + pad
      const sessCard: SemanticRect = { x: cx, y, width: cw, height: cardH5 }
      const sessTitleRect: SemanticRect = { x: cx + pad, y: y + pad, width: Math.max(60, cw * 0.5), height: 20 }
      const sessSubRect: SemanticRect = { x: cx + cw - pad - 110, y: y + pad, width: 110, height: 20 }
      const listY5 = y + pad + headH5 + 10
      let sessListRect: SemanticRect | null = null
      let sessEmptyRect: SemanticRect | null = null
      const sessRows: SemanticRect[] = []
      if (sessList.length === 0) {
        sessEmptyRect = { x: cx + pad, y: listY5, width: cw - pad * 2, height: 20 }
        controls.push({ id: PROFILE_NODE.sessionsEmpty, role: 'status', name: PROFILE_SESSIONS_EMPTY, focusable: false, rect: sessEmptyRect, region: 'home', action: null })
      } else {
        sessListRect = { x: cx + pad, y: listY5, width: cw - pad * 2, height: sListH }
        controls.push({ id: PROFILE_NODE.sessions, role: 'list', name: PROFILE_SESSIONS_TITLE, focusable: false, rect: sessListRect, region: 'home', action: null })
        sessList.forEach((session, i) => {
          const r: SemanticRect = { x: cx + pad, y: listY5 + i * (sRowH + sRowGap), width: cw - pad * 2, height: sRowH }
          sessRows.push(r)
          controls.push({ id: `${PROFILE_NODE.sessionPrefix}${i}`, role: 'listitem', name: profileSessionItemName(session), focusable: false, rect: r, region: 'home', action: null })
        })
      }
      sessions = { card: sessCard, title: sessTitleRect, sub: sessSubRect, list: sessListRect, empty: sessEmptyRect, rows: sessRows }
      y += cardH5 + cardGap
    }

    // ============ #t211b 四卡(恒定追加,不在统计 v-if 链内;旧 DOM L10973–11000 / L11346–11409 口径) ============

    // -- 笔记与划线卡(error/empty/列表互斥;busy 且 0 条→仅头) --
    const notesList = v.notes.list
    const nHeadH = 36
    const nRefreshW = 64
    const nRowH = 76
    const nRowGap = 8
    const nListH = notesList.length > 0 ? notesList.length * nRowH + (notesList.length - 1) * nRowGap : 0
    const nBodyH = v.notes.error ? 32 : (!v.notes.busy && notesList.length === 0 ? 32 : nListH)
    const notesCard: SemanticRect = { x: cx, y, width: cw, height: pad + nHeadH + nBodyH + pad }
    const nTitleRect: SemanticRect = { x: cx + pad, y: y + pad, width: Math.max(80, Math.floor(cw * 0.4)), height: 22 }
    const nCountRect: SemanticRect = { x: cx + cw - pad - nRefreshW - 10 - 76, y: y + pad + 9, width: 76, height: 20 }
    const nRefreshRect: SemanticRect = { x: cx + cw - pad - nRefreshW, y: y + pad + 2, width: nRefreshW, height: 32 }
    controls.push({ id: PROFILE_NODE.notesCount, role: 'status', name: `${notesList.length} 条`, focusable: false, rect: nCountRect, region: 'home', action: null })
    controls.push({
      id: PROFILE_NODE.notesRefresh, role: 'button', name: profileNotesRefreshText(v.notes.busy),
      focusable: true, rect: nRefreshRect, region: 'home', states: { disabled: v.notes.busy },
      action: () => this.profileAction('notes-refresh'),
    })
    let notesErrorRect: SemanticRect | null = null
    let notesEmptyRect: SemanticRect | null = null
    let notesListRect: SemanticRect | null = null
    const noteRowRects: SemanticRect[] = []
    if (v.notes.error) {
      notesErrorRect = { x: cx + pad, y: y + nHeadH, width: cw - pad * 2, height: 22 }
      controls.push({ id: PROFILE_NODE.notesError, role: 'alert', name: v.notes.error, focusable: false, rect: notesErrorRect, region: 'home', action: null })
    } else if (!v.notes.busy && notesList.length === 0) {
      notesEmptyRect = { x: cx + pad, y: y + nHeadH, width: cw - pad * 2, height: 22 }
      controls.push({ id: PROFILE_NODE.notesEmpty, role: 'status', name: PROFILE_NOTES_EMPTY, focusable: false, rect: notesEmptyRect, region: 'home', action: null })
    } else if (notesList.length > 0) {
      const listY = y + nHeadH
      notesListRect = { x: cx + pad, y: listY, width: cw - pad * 2, height: nListH }
      controls.push({ id: PROFILE_NODE.notes, role: 'list', name: PROFILE_NOTES_TITLE, focusable: false, rect: notesListRect, region: 'home', action: null })
      notesList.forEach((note, i) => {
        const r: SemanticRect = { x: cx + pad, y: listY + i * (nRowH + nRowGap), width: cw - pad * 2, height: nRowH }
        noteRowRects.push(r)
        controls.push({ id: `${PROFILE_NODE.noteRowPrefix}${i}`, role: 'listitem', name: profileNoteItemName(note), focusable: false, rect: r, region: 'home', action: null })
        // 行内按钮(原文/编辑/✕;行右下,右对齐;✕ 语义名「删除」对应旧 title)。
        const bY = r.y + nRowH - 38
        const bRight = r.x + r.width - 12
        const nid = note.id
        controls.push(
          { id: `${PROFILE_NODE.noteJumpPrefix}${i}`, role: 'button', name: PROFILE_NOTE_JUMP_LABEL, focusable: true, rect: { x: bRight - 140, y: bY, width: 48, height: 28 }, region: 'home', action: () => this.profileAction('note-jump', JSON.stringify({ id: nid })) },
          { id: `${PROFILE_NODE.noteEditPrefix}${i}`, role: 'button', name: PROFILE_NOTE_EDIT_LABEL, focusable: true, rect: { x: bRight - 86, y: bY, width: 48, height: 28 }, region: 'home', action: () => this.profileAction('note-edit', JSON.stringify({ id: nid })) },
          { id: `${PROFILE_NODE.noteRemovePrefix}${i}`, role: 'button', name: PROFILE_NOTE_REMOVE_TITLE, focusable: true, rect: { x: bRight - 32, y: bY, width: 32, height: 28 }, region: 'home', action: () => this.profileAction('note-remove', JSON.stringify({ id: nid })) },
        )
      })
    }
    const notes = { card: notesCard, title: nTitleRect, count: nCountRect, refresh: nRefreshRect, error: notesErrorRect, empty: notesEmptyRect, list: notesListRect, rows: noteRowRects }
    y += notesCard.height + cardGap

    // -- 设置入口卡(存储摘要/配额警告/按钮行×2/about 行) --
    const eHeadH = 26
    const eRowH = 22
    const eBtnH = 36
    const eWarn = v.settings.quotaWarning
    const eCardH = pad + eHeadH + 8 + eRowH + (eWarn ? eRowH + 10 : 0) + 12 + eBtnH + 8 + eBtnH + 10 + eRowH + pad
    const entriesCard: SemanticRect = { x: cx, y, width: cw, height: eCardH }
    const eTitleRect: SemanticRect = { x: cx + pad, y: y + pad, width: Math.max(60, Math.floor(cw * 0.3)), height: 20 }
    const eSubRect: SemanticRect = { x: cx + cw - pad - 150, y: y + pad, width: 150, height: 20 }
    let ey = y + pad + eHeadH + 8
    const eSummaryRect: SemanticRect = { x: cx + pad, y: ey, width: cw - pad * 2, height: eRowH }
    // 卡片容器先声明(命中逆序=后声明在上,子控件须压在容器上;与 notes list 同惯例)。
    controls.push({ id: PROFILE_NODE.entries, role: 'status', name: PROFILE_ENTRIES_TITLE, focusable: false, rect: entriesCard, region: 'home', action: null })
    controls.push({ id: PROFILE_NODE.storageSummary, role: 'status', name: v.settings.storageSummary, focusable: false, rect: eSummaryRect, region: 'home', action: null })
    ey += eRowH
    let eWarnRect: SemanticRect | null = null
    if (eWarn) {
      eWarnRect = { x: cx + pad, y: ey + 10, width: cw - pad * 2, height: eRowH }
      controls.push({ id: PROFILE_NODE.storageWarning, role: 'status', name: eWarn, focusable: false, rect: eWarnRect, region: 'home', action: null })
      ey += eRowH + 10
    }
    ey += 12
    const eBtn1Y = ey
    const eStorageRect: SemanticRect = { x: cx + pad, y: eBtn1Y, width: 60, height: eBtnH }
    const eAutoTaskRect: SemanticRect = { x: eStorageRect.x + 70, y: eBtn1Y, width: 92, height: eBtnH }
    const eAboutBtnRect: SemanticRect = { x: eAutoTaskRect.x + 102, y: eBtn1Y, width: 100, height: eBtnH }
    controls.push(
      { id: PROFILE_NODE.profileStorage, role: 'button', name: PROFILE_STORAGE_LABEL, focusable: true, rect: eStorageRect, region: 'home', action: () => this.profileAction('profile-storage') },
      { id: PROFILE_NODE.profileAutoTaskBtn, role: 'button', name: PROFILE_AUTO_TASK_BUTTON_LABEL, focusable: true, rect: eAutoTaskRect, region: 'home', action: () => this.profileAction('profile-auto-task') },
      { id: PROFILE_NODE.profileAboutButton, role: 'button', name: PROFILE_ABOUT_BUTTON_LABEL, focusable: true, rect: eAboutBtnRect, region: 'home', action: () => this.profileAction('profile-about') },
    )
    ey = eBtn1Y + eBtnH + 8
    const eThemeRects: Array<{ name: string; rect: SemanticRect }> = []
    BUILTIN_THEME_NAMES.forEach((name, i) => {
      const rect: SemanticRect = { x: cx + pad + i * 74, y: ey, width: 64, height: eBtnH }
      eThemeRects.push({ name, rect })
      controls.push({
        id: `${PROFILE_NODE.profileThemePrefix}${name}`, role: 'button', name: profileThemeName(name),
        focusable: true, rect, region: 'home', states: { checked: v.settings.theme === name },
        action: () => this.profileAction('profile-theme', JSON.stringify({ name })),
      })
    })
    ey += eBtnH + 10
    const eAboutRect: SemanticRect = { x: cx + pad, y: ey, width: cw - pad * 2, height: eRowH }
    controls.push({ id: PROFILE_NODE.profileAbout, role: 'status', name: profileAboutLine(v.settings.version, v.settings.dataDir), focusable: false, rect: eAboutRect, region: 'home', action: null })
    const entries = { card: entriesCard, title: eTitleRect, sub: eSubRect, summary: eSummaryRect, warning: eWarnRect, storage: eStorageRect, autoTask: eAutoTaskRect, aboutButton: eAboutBtnRect, themes: eThemeRects, about: eAboutRect }
    y += eCardH + cardGap

    // -- 自动任务卡(启用 checkbox 钮;interval/target 原生 select;run 钮;notice/last 互斥) --
    const atHeadH = 26
    const atEnableH = 28
    const atSelLabelH = 16
    const atSelH = 36
    const atRunH = 36
    const atNotice = v.autoTask.notice
    const atLast = !atNotice && v.autoTask.lastMessage ? profileAutoTaskLastText(v.autoTask) : ''
    const atTailH = atNotice || atLast ? 10 + 20 : 0
    const atCardH = pad + atHeadH + 8 + atEnableH + 10 + (atSelLabelH + 4 + atSelH) + 8 + (atSelLabelH + 4 + atSelH) + 12 + atRunH + atTailH + pad
    const atCard: SemanticRect = { x: cx, y, width: cw, height: atCardH }
    const atTitleRect: SemanticRect = { x: cx + pad, y: y + pad, width: Math.max(80, Math.floor(cw * 0.35)), height: 20 }
    const atSubRect: SemanticRect = { x: cx + cw - pad - 190, y: y + pad, width: 190, height: 20 }
    let ay = y + pad + atHeadH + 8
    const atEnableRect: SemanticRect = { x: cx + pad, y: ay, width: 96, height: atEnableH }
    controls.push({ id: PROFILE_NODE.autoTaskCard, role: 'status', name: PROFILE_AUTO_TASK_TITLE, focusable: false, rect: atCard, region: 'home', action: null })
    controls.push({
      id: PROFILE_NODE.autoTaskEnabled, role: 'button', name: PROFILE_AUTO_TASK_ENABLE_LABEL, focusable: true,
      rect: atEnableRect, region: 'home', states: { checked: v.autoTask.enabled },
      action: () => this.profileAction('auto-task-enabled', JSON.stringify({ checked: !v.autoTask.enabled })),
    })
    ay += atEnableH + 10
    const atIntervalRect: SemanticRect = { x: cx + pad, y: ay + atSelLabelH + 4, width: cw - pad * 2, height: atSelH }
    ay += atSelLabelH + 4 + atSelH + 8
    const atTargetRect: SemanticRect = { x: cx + pad, y: ay + atSelLabelH + 4, width: cw - pad * 2, height: atSelH }
    ay += atSelLabelH + 4 + atSelH + 12
    const atRunRect: SemanticRect = { x: cx + cw - pad - 96, y: ay, width: 96, height: atRunH }
    controls.push({
      id: PROFILE_NODE.autoTaskRun, role: 'button', name: profileAutoTaskRunText(v.autoTask.busy),
      focusable: true, rect: atRunRect, region: 'home', states: { disabled: v.autoTask.busy },
      action: () => this.profileAction('auto-task-run'),
    })
    let atNoticeRect: SemanticRect | null = null
    let atLastRect: SemanticRect | null = null
    if (atNotice) {
      atNoticeRect = { x: cx + pad, y: ay + atRunH + 10, width: cw - pad * 2, height: 20 }
      controls.push({ id: PROFILE_NODE.autoTaskNotice, role: 'status', name: atNotice, focusable: false, rect: atNoticeRect, region: 'home', action: null })
    } else if (atLast) {
      atLastRect = { x: cx + pad, y: ay + atRunH + 10, width: cw - pad * 2, height: 20 }
      controls.push({ id: PROFILE_NODE.autoTaskLast, role: 'status', name: atLast, focusable: false, rect: atLastRect, region: 'home', action: null })
    }
    const autoTask = { card: atCard, title: atTitleRect, sub: atSubRect, enable: atEnableRect, interval: atIntervalRect, target: atTargetRect, run: atRunRect, notice: atNoticeRect, last: atLastRect }
    y += atCardH + cardGap

    // -- 清空统计卡(未确认=open 钮;确认态=提示文+确认/取消) --
    const scHeadH = 26
    const scOpen = v.statsClear.open
    const scCardH = pad + scHeadH + 8 + (scOpen ? 22 + 10 + 36 : 36) + pad
    const scCard: SemanticRect = { x: cx, y, width: cw, height: scCardH }
    const scTitleRect: SemanticRect = { x: cx + pad, y: y + pad, width: Math.max(80, Math.floor(cw * 0.35)), height: 20 }
    const scSubRect: SemanticRect = { x: cx + cw - pad - 190, y: y + pad, width: 190, height: 20 }
    let scOpenRect: SemanticRect | null = null
    let scConfirmTextRect: SemanticRect | null = null
    let scConfirmRect: SemanticRect | null = null
    let scCancelRect: SemanticRect | null = null
    controls.push({ id: PROFILE_NODE.statsClear, role: 'status', name: PROFILE_STATS_CLEAR_TITLE, focusable: false, rect: scCard, region: 'home', action: null })
    if (!scOpen) {
      scOpenRect = { x: cx + pad, y: y + pad + scHeadH + 8, width: 100, height: 36 }
      controls.push({ id: PROFILE_NODE.statsClearOpen, role: 'button', name: PROFILE_STATS_CLEAR_OPEN_LABEL, focusable: true, rect: scOpenRect, region: 'home', action: () => this.profileAction('stats-clear-open') })
    } else {
      const scCy0 = y + pad + scHeadH + 8
      scConfirmTextRect = { x: cx + pad, y: scCy0, width: cw - pad * 2, height: 22 }
      const scCy1 = scCy0 + 22 + 10
      scConfirmRect = { x: cx + pad, y: scCy1, width: 100, height: 36 }
      scCancelRect = { x: cx + pad + 110, y: scCy1, width: 72, height: 36 }
      controls.push(
        { id: PROFILE_NODE.statsClearConfirm, role: 'button', name: profileStatsClearConfirmText(v.statsClear.busy), focusable: true, rect: scConfirmRect, region: 'home', states: { disabled: v.statsClear.busy }, action: () => this.profileAction('stats-clear-confirm') },
        { id: PROFILE_NODE.statsClearCancel, role: 'button', name: PROFILE_STATS_CLEAR_CANCEL_LABEL, focusable: true, rect: scCancelRect, region: 'home', states: { disabled: v.statsClear.busy }, action: () => this.profileAction('stats-clear-cancel') },
      )
    }
    const statsClear = { card: scCard, title: scTitleRect, sub: scSubRect, open: scOpenRect, confirmText: scConfirmTextRect, confirm: scConfirmRect, cancel: scCancelRect }
    y += scCardH + cardGap

    // -- #t211c 备份卡(备份 + 导入;追加在 t211b 四卡之后,旧 DOM App.vue L11002–11121) --
    // 段序:head→note→no-font→固定链接说明→密码行→按钮行→message→导入行→导入密码行→
    // 导入 message→导入进度→备份进度(+动作行)。弹窗几何绘制期另算(drawBackupImportPreview)。
    let backupGeom: ProfileGeomData['backup'] = null
    {
      const bk = v.backup
      const bki = v.backupImport
      const bkInnerW = cw - pad * 2
      const bkHeadH = 26
      const bkLineH = 18
      // 文本折行高度(12.5px,行高 18;无内容 → 0)。
      const bkNoteH = wrapText(PROFILE_BACKUP_NOTE, bkInnerW, 12.5, measure).length * bkLineH
      const bkNoFontH = bk.fontCount === 0 ? wrapText(PROFILE_BACKUP_NO_FONT, bkInnerW, 12.5, measure).length * bkLineH : 0
      const bkLinkH = wrapText(PROFILE_BACKUP_LINK_NOTE, bkInnerW, 12.5, measure).length * bkLineH
      const bkMsgH = bk.message ? wrapText(bk.message, bkInnerW, 12.5, measure).length * bkLineH : 0
      const bkImpMsgH = bki.message ? wrapText(bki.message, bkInnerW, 12.5, measure).length * bkLineH : 0
      const bkPwdH = 36
      const bkPwdHintH = bkLineH
      // 按钮宽按文案量出(最小 88,左右各 16 内边距)。
      const bkFullLabel = bk.busy ? PROFILE_BACKUP_FULL_BUSY : PROFILE_BACKUP_FULL_LABEL
      const bkFullW = Math.max(88, Math.ceil(measure(bkFullLabel, 13)) + 32)
      const bkLightW = Math.max(88, Math.ceil(measure(PROFILE_BACKUP_LIGHT_LABEL, 13)) + 32)
      const bkBtnH = 36
      const bkLightHintH = bkLineH
      const bkImportW = Math.max(88, Math.ceil(measure(PROFILE_BACKUP_IMPORT_LABEL, 13)) + 32)
      const bkImportHintH = bkLineH
      const bkImpPwdH = 36
      // 导入进度(含 tag 行/bar/failed 错误+重试|running 取消);备份进度(含 skipped/动作行)。
      const bkImpErrH = bki.status === 'failed' && bki.error ? wrapText(bki.error, bkInnerW, 12.5, measure).length * bkLineH : 0
      const bkImpProgH = bki.hasJob ? 22 + 6 + 8 + (bki.status === 'failed' ? 8 + bkImpErrH + 8 + bkBtnH : bki.running ? 8 + bkBtnH : 0) : 0
      const bkErrH = bk.status === 'failed' && bk.error ? wrapText(bk.error, bkInnerW, 12.5, measure).length * bkLineH : 0
      const bkSkipH = bk.skippedNote ? wrapText(bk.skippedNote, bkInnerW, 12.5, measure).length * bkLineH : 0
      const bkFnH = bk.status === 'done' && bk.fileName ? wrapText(bk.fileName, bkInnerW, 12.5, measure).length * bkLineH : 0
      const bkActH = !bk.hasJob ? 0
        : bk.status === 'failed' ? 8 + bkErrH + 8 + bkBtnH
          : bk.status === 'cancelled' || bk.running ? 8 + bkBtnH
            : bk.status === 'done' ? 8 + bkBtnH + (bkFnH ? 8 + bkFnH : 0) : 0
      const bkProgH = bk.hasJob ? 22 + 6 + 8 + (bkSkipH ? 8 + bkSkipH : 0) + bkActH : 0

      let by = y + pad
      // 标题 + 副题(右对齐一行)。
      const bkTitleRect: SemanticRect = { x: cx + pad, y: by, width: Math.max(80, Math.floor(cw * 0.35)), height: 20 }
      const bkSubRect: SemanticRect = { x: cx + cw - pad - 200, y: by, width: 200, height: 20 }
      by += bkHeadH + 8
      // 打包说明 / 无字体提示 / 固定链接说明(muted 段,恒在;no-font 仅 fontCount===0)。
      const bkNoteRect: SemanticRect = { x: cx + pad, y: by, width: bkInnerW, height: bkNoteH }
      by += bkNoteH
      let bkNoFontRect: SemanticRect | null = null
      if (bk.fontCount === 0) {
        by += 8
        bkNoFontRect = { x: cx + pad, y: by, width: bkInnerW, height: bkNoFontH }
        by += bkNoFontH
      }
      by += 8
      const bkLinkRect: SemanticRect = { x: cx + pad, y: by, width: bkInnerW, height: bkLinkH }
      by += bkLinkH
      // 密码行(原生字段只占几何,值走壳镜像)+ 提示。
      by += 10
      const bkPwdRect: SemanticRect = { x: cx + pad, y: by, width: bkInnerW, height: bkPwdH }
      by += bkPwdH + 4
      const bkPwdHintRect: SemanticRect = { x: cx + pad, y: by, width: bkInnerW, height: bkPwdHintH }
      by += bkPwdHintH
      // 按钮行(完整/轻量)+ 轻量提示。
      by += 10
      const bkFullRect: SemanticRect = { x: cx + pad, y: by, width: bkFullW, height: bkBtnH }
      const bkLightRect: SemanticRect = { x: cx + pad + bkFullW + 10, y: by, width: bkLightW, height: bkBtnH }
      by += bkBtnH + 4
      const bkLightHintRect: SemanticRect = { x: cx + pad, y: by, width: bkInnerW, height: bkLightHintH }
      by += bkLightHintH
      // backup-message(非空才在)。
      let bkMsgRect: SemanticRect | null = null
      if (bkMsgH) {
        by += 10
        bkMsgRect = { x: cx + pad, y: by, width: bkInnerW, height: bkMsgH }
        by += bkMsgH
      }
      // 导入行(按钮 + 提示)+ 导入密码行 + 导入 message。
      by += 10
      const bkImportStartRect: SemanticRect = { x: cx + pad, y: by, width: bkImportW, height: bkBtnH }
      by += bkBtnH + 4
      const bkImportHintRect: SemanticRect = { x: cx + pad, y: by, width: bkInnerW, height: bkImportHintH }
      by += bkImportHintH
      by += 10
      const bkImpPwdRect: SemanticRect = { x: cx + pad, y: by, width: bkInnerW, height: bkImpPwdH }
      by += bkImpPwdH
      let bkImpMsgRect: SemanticRect | null = null
      if (bkImpMsgH) {
        by += 10
        bkImpMsgRect = { x: cx + pad, y: by, width: bkInnerW, height: bkImpMsgH }
        by += bkImpMsgH
      }
      // 导入进度(backup-import-progress;容器=整块,tag/stage/bar/错误/重试/取消)。
      let bkImpProg: ProfileBackupImportProgGeom | null = null
      if (bki.hasJob) {
        by += 10
        const impTagW = Math.ceil(measure(bki.statusText, 11.5)) + 16
        const impStatusRect: SemanticRect = { x: cx + pad, y: by, width: impTagW, height: 22 }
        let impStageRect: SemanticRect | null = null
        if (bki.stageText) {
          impStageRect = { x: cx + pad + impTagW + 10, y: by, width: Math.ceil(measure(bki.stageText, 12.5)), height: 22 }
        }
        const impBoxH = 22 + 6 + 8 + (bki.status === 'failed' ? 8 + bkImpErrH + 8 + bkBtnH : bki.running ? 8 + bkBtnH : 0)
        const impBoxRect: SemanticRect = { x: cx + pad, y: by, width: bkInnerW, height: impBoxH }
        const impBarRect: SemanticRect = { x: cx + pad, y: by + 22 + 6, width: bkInnerW, height: 8 }
        let impErrRect: SemanticRect | null = null
        let impRetryRect: SemanticRect | null = null
        let impCancelRect: SemanticRect | null = null
        let iay = by + 22 + 6 + 8
        if (bki.status === 'failed') {
          iay += 8
          impErrRect = { x: cx + pad, y: iay, width: bkInnerW, height: bkImpErrH }
          iay += bkImpErrH + 8
          impRetryRect = { x: cx + pad, y: iay, width: 88, height: bkBtnH }
        } else if (bki.running) {
          iay += 8
          impCancelRect = { x: cx + pad, y: iay, width: 88, height: bkBtnH }
        }
        bkImpProg = { box: impBoxRect, status: impStatusRect, stage: impStageRect, bar: impBarRect, error: impErrRect, retry: impRetryRect, cancel: impCancelRect }
        by += impBoxH
      }
      // 备份进度(backup-progress;kind/percent 只画不挂节点)。
      let bkProg: ProfileBackupProgGeom | null = null
      if (bk.hasJob) {
        by += 10
        const bkTagW = Math.ceil(measure(bk.statusText, 11.5)) + 16
        const bkStatusRect: SemanticRect = { x: cx + pad, y: by, width: bkTagW, height: 22 }
        let bkStageRect: SemanticRect | null = null
        if (bk.stageText) {
          // stage 跟在 kind 文案后(kind 只画不挂节点;kind 宽按 12.5px 估)。
          const kindW = Math.ceil(measure(bk.light ? PROFILE_BACKUP_LIGHT_LABEL : PROFILE_BACKUP_FULL_LABEL, 12.5))
          bkStageRect = { x: cx + pad + bkTagW + 10 + kindW + 10, y: by, width: Math.ceil(measure(bk.stageText, 12.5)), height: 22 }
        }
        const bkBoxH = 22 + 6 + 8 + (bkSkipH ? 8 + bkSkipH : 0) + bkActH
        const bkBoxRect: SemanticRect = { x: cx + pad, y: by, width: bkInnerW, height: bkBoxH }
        const bkBarRect: SemanticRect = { x: cx + pad, y: by + 22 + 6, width: bkInnerW, height: 8 }
        let bkSkipRect: SemanticRect | null = null
        let bya = by + 22 + 6 + 8
        if (bkSkipH) {
          bya += 8
          bkSkipRect = { x: cx + pad, y: bya, width: bkInnerW, height: bkSkipH }
          bya += bkSkipH
        }
        let bkErrRect: SemanticRect | null = null
        let bkRetryRect: SemanticRect | null = null
        let bkCancelRect: SemanticRect | null = null
        let bkDownloadRect: SemanticRect | null = null
        let bkDownloadRetryRect: SemanticRect | null = null
        let bkFileNameRect: SemanticRect | null = null
        bya += 8
        if (bk.status === 'failed') {
          bkErrRect = { x: cx + pad, y: bya, width: bkInnerW, height: bkErrH }
          bya += bkErrH + 8
          bkRetryRect = { x: cx + pad, y: bya, width: 88, height: bkBtnH }
        } else if (bk.status === 'cancelled' || bk.running) {
          // cancelled:取消语义已过,动作行=retry(重跑);running:cancel(中止)。
          if (bk.status === 'cancelled') {
            bkRetryRect = { x: cx + pad, y: bya, width: 88, height: bkBtnH }
          } else {
            bkCancelRect = { x: cx + pad, y: bya, width: 88, height: bkBtnH }
          }
        } else if (bk.status === 'done') {
          if (bk.download) {
            bkDownloadRect = { x: cx + pad, y: bya, width: 108, height: bkBtnH }
          } else {
            bkDownloadRetryRect = { x: cx + pad, y: bya, width: Math.max(88, Math.ceil(measure(PROFILE_BACKUP_DOWNLOAD_RETRY_LABEL, 13)) + 32), height: bkBtnH }
          }
          if (bkFnH) {
            bkFileNameRect = { x: cx + pad, y: bya + bkBtnH + 8, width: bkInnerW, height: bkFnH }
          }
        }
        bkProg = { box: bkBoxRect, status: bkStatusRect, stage: bkStageRect, bar: bkBarRect, skipped: bkSkipRect, error: bkErrRect, retry: bkRetryRect, cancel: bkCancelRect, download: bkDownloadRect, downloadRetry: bkDownloadRetryRect, fileName: bkFileNameRect }
        by += bkBoxH
      }

      // 控件注册(DOM 序:容器先于子控件,命中取逆序最先注册的后代)。
      const bkCard: SemanticRect = { x: cx, y, width: cw, height: by + pad - y }
      controls.push({ id: PROFILE_NODE.backup, role: 'status', name: PROFILE_BACKUP_TITLE, focusable: false, rect: bkCard, region: 'home', action: null })
      controls.push({ id: PROFILE_NODE.backupSub, role: 'status', name: PROFILE_BACKUP_SUB, focusable: false, rect: bkSubRect, region: 'home', action: null })
      controls.push({ id: PROFILE_NODE.backupNote, role: 'status', name: PROFILE_BACKUP_NOTE, focusable: false, rect: bkNoteRect, region: 'home', action: null })
      controls.push({ id: PROFILE_NODE.backupLink, role: 'status', name: PROFILE_BACKUP_LINK_NOTE, focusable: false, rect: bkLinkRect, region: 'home', action: null })
      if (bkNoFontRect) {
        controls.push({ id: PROFILE_NODE.backupNoFont, role: 'status', name: PROFILE_BACKUP_NO_FONT, focusable: false, rect: bkNoFontRect, region: 'home', action: null })
      }
      controls.push(
        { id: PROFILE_NODE.backupStartFull, role: 'button', name: bk.busy ? PROFILE_BACKUP_FULL_BUSY : PROFILE_BACKUP_FULL_LABEL, focusable: true, rect: bkFullRect, region: 'home', states: { disabled: bk.busy || bk.running }, action: () => this.profileAction('backup-start-full') },
        { id: PROFILE_NODE.backupStartLight, role: 'button', name: PROFILE_BACKUP_LIGHT_LABEL, focusable: true, rect: bkLightRect, region: 'home', states: { disabled: bk.busy || bk.running }, action: () => this.profileAction('backup-start-light') },
      )
      if (bkMsgRect) {
        controls.push({ id: PROFILE_NODE.backupMessage, role: 'status', name: bk.message ?? '', focusable: false, rect: bkMsgRect, region: 'home', action: null })
      }
      controls.push(
        { id: PROFILE_NODE.backupImportStart, role: 'button', name: PROFILE_BACKUP_IMPORT_LABEL, focusable: true, rect: bkImportStartRect, region: 'home', states: { disabled: bki.busy || bki.running }, action: () => this.profileAction('backup-import-start') },
      )
      if (bkImpMsgRect) {
        controls.push({ id: PROFILE_NODE.backupImportMessage, role: 'status', name: bki.message ?? '', focusable: false, rect: bkImpMsgRect, region: 'home', action: null })
      }
      if (bkImpProg) {
        controls.push({ id: PROFILE_NODE.backupImportProgress, role: 'status', name: bki.statusText, focusable: false, rect: bkImpProg.box, region: 'home', action: null })
        controls.push({ id: PROFILE_NODE.backupImportStatus, role: 'status', name: bki.statusText, focusable: false, rect: bkImpProg.status, region: 'home', action: null })
        if (bkImpProg.stage && bki.stageText) {
          controls.push({ id: PROFILE_NODE.backupImportStage, role: 'status', name: bki.stageText, focusable: false, rect: bkImpProg.stage, region: 'home', action: null })
        }
        if (bkImpProg.error) {
          controls.push({ id: PROFILE_NODE.backupImportError, role: 'alert', name: bki.error ?? '', focusable: false, rect: bkImpProg.error, region: 'home', action: null })
        }
        if (bkImpProg.retry) {
          controls.push({ id: PROFILE_NODE.backupImportRetry, role: 'button', name: PROFILE_BACKUP_RETRY_LABEL, focusable: true, rect: bkImpProg.retry, region: 'home', states: { disabled: bki.busy }, action: () => this.profileAction('backup-import-retry') })
        }
        if (bkImpProg.cancel) {
          controls.push({ id: PROFILE_NODE.backupImportCancel, role: 'button', name: PROFILE_BACKUP_IMPORT_CANCEL_LABEL, focusable: true, rect: bkImpProg.cancel, region: 'home', states: { disabled: bki.busy && !bki.uploading }, action: () => this.profileAction('backup-import-cancel') })
        }
      }
      if (bkProg) {
        controls.push({ id: PROFILE_NODE.backupProgress, role: 'status', name: bk.statusText, focusable: false, rect: bkProg.box, region: 'home', action: null })
        controls.push({ id: PROFILE_NODE.backupStatus, role: 'status', name: bk.statusText, focusable: false, rect: bkProg.status, region: 'home', action: null })
        if (bkProg.stage && bk.stageText) {
          controls.push({ id: PROFILE_NODE.backupStage, role: 'status', name: bk.stageText, focusable: false, rect: bkProg.stage, region: 'home', action: null })
        }
        if (bkProg.skipped && bk.skippedNote) {
          controls.push({ id: PROFILE_NODE.backupSkippedCovers, role: 'status', name: bk.skippedNote, focusable: false, rect: bkProg.skipped, region: 'home', action: null })
        }
        if (bkProg.error) {
          controls.push({ id: PROFILE_NODE.backupError, role: 'alert', name: bk.error ?? '', focusable: false, rect: bkProg.error, region: 'home', action: null })
        }
        if (bkProg.retry) {
          controls.push({ id: PROFILE_NODE.backupRetry, role: 'button', name: PROFILE_BACKUP_RETRY_LABEL, focusable: true, rect: bkProg.retry, region: 'home', states: { disabled: bk.busy }, action: () => this.profileAction('backup-retry') })
        }
        if (bkProg.cancel) {
          controls.push({ id: PROFILE_NODE.backupCancel, role: 'button', name: PROFILE_BACKUP_IMPORT_CANCEL_LABEL, focusable: true, rect: bkProg.cancel, region: 'home', states: { disabled: bk.busy }, action: () => this.profileAction('backup-cancel') })
        }
        if (bkProg.download) {
          controls.push({ id: PROFILE_NODE.backupDownload, role: 'button', name: PROFILE_BACKUP_DOWNLOAD_LABEL, focusable: true, rect: bkProg.download, region: 'home', states: { disabled: bk.busy }, action: () => this.profileAction('backup-download') })
        }
        if (bkProg.downloadRetry) {
          controls.push({ id: PROFILE_NODE.backupDownloadRetry, role: 'button', name: PROFILE_BACKUP_DOWNLOAD_RETRY_LABEL, focusable: true, rect: bkProg.downloadRetry, region: 'home', states: { disabled: bk.busy }, action: () => this.profileAction('backup-download-retry') })
        }
        if (bkProg.fileName && bk.fileName) {
          controls.push({ id: PROFILE_NODE.backupFileName, role: 'status', name: bk.fileName, focusable: false, rect: bkProg.fileName, region: 'home', action: null })
        }
      }

      backupGeom = {
        card: bkCard, title: bkTitleRect, sub: bkSubRect, note: bkNoteRect, noFont: bkNoFontRect,
        linkNote: bkLinkRect, password: bkPwdRect, passwordHint: bkPwdHintRect,
        startFull: bkFullRect, startLight: bkLightRect, lightHint: bkLightHintRect, message: bkMsgRect,
        importStart: bkImportStartRect, importHint: bkImportHintRect, importPassword: bkImpPwdRect, importMessage: bkImpMsgRect,
        importProgress: bkImpProg, progress: bkProg,
      }
      y += bkCard.height + cardGap
    }

    // -- #t211d WebDAV 卡(配置 + 测试 + 清空 + 传输;追加在 t211c 备份卡之后,旧 DOM App.vue L11123–11345) --
    // 段序:head→note→地址行→账号行→密码行→允许私网行→私网说明→按钮行(可折行)→
    // 清空确认行(仅 clearOpen)→测试结果行→error→message→传输区(子框)。
    // 原生 input 字段只占几何(值走壳镜像,profileFieldSpecs 挂载);checkbox 为控制钮。
    let webdavGeom: ProfileWebdavGeom | null = null
    {
      const wd = v.webdav
      const wdTr = wd.transfer
      const wdInnerW = cw - pad * 2
      const wdHeadH = 26
      const wdLineH = 18
      const wdLabelH = 16
      const wdFieldH = 36
      const wdBtnH = 36
      const wdBtnGap = 10
      // 折行高度(12.5px,行高 18;无内容 → 0)。
      const wdNoteH = wrapText(PROFILE_WEBDAV_NOTE, wdInnerW, 12.5, measure).length * wdLineH
      // 旧 DOM L11222:私网说明为无条件渲染的 <p class="muted">(无 v-if,不随勾选隐藏)。
      const wdPrivNoteH = wrapText(PROFILE_WEBDAV_PRIVATE_NOTE, wdInnerW, 12.5, measure).length * wdLineH
      const wdTestTag = wd.test ? (wd.test.ok ? PROFILE_WEBDAV_TEST_OK : PROFILE_WEBDAV_TEST_FAIL) : ''
      const wdTestTagW = wd.test ? Math.ceil(measure(wdTestTag, 11.5)) + 16 : 0
      const wdTestTextH = wd.test
        ? Math.max(22, wrapText(wd.test.text, wdInnerW - wdTestTagW - 10, 12.5, measure).length * wdLineH)
        : 0
      const wdErrH = wd.error ? wrapText(wd.error, wdInnerW, 12.5, measure).length * wdLineH : 0
      const wdMsgH = wd.message ? wrapText(wd.message, wdInnerW, 12.5, measure).length * wdLineH : 0
      // 按钮宽按文案量出(最小 88,左右各 16 内边距)。
      const wdSaveW = Math.max(88, Math.ceil(measure(wd.saveLabel, 13)) + 32)
      const wdTestW = Math.max(88, Math.ceil(measure(wd.testLabel, 13)) + 32)
      const wdClearW = Math.max(88, Math.ceil(measure(PROFILE_WEBDAV_CLEAR_OPEN_LABEL, 13)) + 32)
      const wdConfirmW = Math.max(88, Math.ceil(measure(PROFILE_WEBDAV_CLEAR_CONFIRM_LABEL, 13)) + 32)
      const wdCancelW = Math.max(88, Math.ceil(measure(PROFILE_WEBDAV_CLEAR_CANCEL_LABEL, 13)) + 32)
      const wdClearNoteH = wd.clearOpen
        ? wrapText(PROFILE_WEBDAV_CLEAR_CONFIRM_NOTE, wdInnerW, 12.5, measure).length * wdLineH
        : 0
      // 按钮行折行布局(超宽换行,行距 8;返回 id→rect)。
      const layoutBtnRow = (specs: Array<{ id: string; w: number }>, rowY: number): Record<string, SemanticRect> => {
        const rects: Record<string, SemanticRect> = {}
        let row: Array<{ id: string; w: number }> = []
        let rx = 0
        let ri = 0
        const flush = (): void => {
          if (row.length === 0) return
          let x = cx + pad
          for (const b of row) {
            rects[b.id] = { x, y: rowY + ri * (wdBtnH + 8), width: b.w, height: wdBtnH }
            x += b.w + wdBtnGap
          }
          ri += 1
          row = []
          rx = 0
        }
        for (const b of specs) {
          if (row.length > 0 && rx + wdBtnGap + b.w > wdInnerW) flush()
          if (row.length > 0) rx += wdBtnGap
          row.push(b)
          rx += b.w
        }
        flush()
        return rects
      }

      let wy = y + pad
      // 标题 + 已配置/未配置(右对齐一行)。
      const wdTitleRect: SemanticRect = { x: cx + pad, y: wy, width: Math.max(80, Math.floor(cw * 0.35)), height: 20 }
      const wdStatusRect: SemanticRect = { x: cx + cw - pad - 120, y: wy, width: 120, height: 20 }
      wy += wdHeadH + 8
      // 地址说明(muted,恒在)。
      const wdNoteRect: SemanticRect = { x: cx + pad, y: wy, width: wdInnerW, height: wdNoteH }
      wy += wdNoteH + 10
      // 地址/账号/密码行(label 16 + 字段 36;字段为原生,只占几何)。
      const wdUrlLabelRect: SemanticRect = { x: cx + pad, y: wy, width: wdInnerW, height: wdLabelH }
      wy += wdLabelH + 4
      const wdUrlFieldRect: SemanticRect = { x: cx + pad, y: wy, width: wdInnerW, height: wdFieldH }
      wy += wdFieldH + 10
      const wdUserLabelRect: SemanticRect = { x: cx + pad, y: wy, width: wdInnerW, height: wdLabelH }
      wy += wdLabelH + 4
      const wdUserFieldRect: SemanticRect = { x: cx + pad, y: wy, width: wdInnerW, height: wdFieldH }
      wy += wdFieldH + 10
      const wdPwdLabelRect: SemanticRect = { x: cx + pad, y: wy, width: wdInnerW, height: wdLabelH }
      wy += wdLabelH + 4
      const wdPwdFieldRect: SemanticRect = { x: cx + pad, y: wy, width: wdInnerW, height: wdFieldH }
      wy += wdFieldH + 10
      // 允许私网 checkbox 钮(方框+label,rect 96×28 同自动任务启用钮)+ 私网说明。
      const wdPrivRect: SemanticRect = { x: cx + pad, y: wy, width: 220, height: 28 }
      wy += 28
      let wdPrivNoteRect: SemanticRect | null = null
      if (wdPrivNoteH) {
        wdPrivNoteRect = { x: cx + pad, y: wy, width: wdInnerW, height: wdPrivNoteH }
        wy += wdPrivNoteH + 10
      }
      // 按钮行(保存/测试/清空打开;清空确认打开时清空钮让位确认行,不进本行)。
      const wdBtnRects = layoutBtnRow(
        [
          { id: 'save', w: wdSaveW },
          { id: 'test', w: wdTestW },
          ...(wd.clearOpen ? [] : [{ id: 'clear', w: wdClearW }]),
        ],
        wy,
      )
      const wdBtnRowsH = Math.ceil((Object.keys(wdBtnRects).length > 0
        ? (Math.max(...Object.values(wdBtnRects).map((r) => r.y)) - wy + wdBtnH)
        : 0))
      wy += wdBtnRowsH + 10
      // 清空确认行(仅 clearOpen):说明 + 确认/取消按钮行。
      let wdConfirmNoteRect: SemanticRect | null = null
      let wdClearConfirmRect: SemanticRect | null = null
      let wdClearCancelRect: SemanticRect | null = null
      let wdClearRowH = 0
      if (wd.clearOpen) {
        wdConfirmNoteRect = { x: cx + pad, y: wy, width: wdInnerW, height: wdClearNoteH }
        wy += wdClearNoteH + 8
        const clearRects = layoutBtnRow(
          [
            { id: 'confirm', w: wdConfirmW },
            { id: 'cancel', w: wdCancelW },
          ],
          wy,
        )
        wdClearConfirmRect = clearRects.confirm ?? null
        wdClearCancelRect = clearRects.cancel ?? null
        wdClearRowH = Math.max(...Object.values(clearRects).map((r) => r.y)) - wy + wdBtnH
        wy += wdClearRowH + 10
      }
      // 测试结果行(仅 test 非 null):tag + text。
      let wdTestResultRect: SemanticRect | null = null
      let wdTestTagRect: SemanticRect | null = null
      let wdTestTextRect: SemanticRect | null = null
      if (wd.test) {
        wdTestTagRect = { x: cx + pad, y: wy, width: wdTestTagW, height: 22 }
        wdTestTextRect = { x: cx + pad + wdTestTagW + 10, y: wy, width: wdInnerW - wdTestTagW - 10, height: wdTestTextH }
        wdTestResultRect = { x: cx + pad, y: wy, width: wdInnerW, height: wdTestTextH }
        wy += wdTestTextH + 10
      }
      // 卡错误 / 消息(非空才在)。
      let wdErrRect: SemanticRect | null = null
      if (wdErrH) {
        wdErrRect = { x: cx + pad, y: wy, width: wdInnerW, height: wdErrH }
        wy += wdErrH + 10
      }
      let wdMsgRect: SemanticRect | null = null
      if (wdMsgH) {
        wdMsgRect = { x: cx + pad, y: wy, width: wdInnerW, height: wdMsgH }
        wy += wdMsgH + 10
      }
      // 传输区(子框;内边距 14)。
      const wdTp = 14
      const wdIw = wdInnerW - wdTp * 2
      const wdTrNoteH = wrapText(PROFILE_WEBDAV_TRANSFER_NOTE, wdIw, 12.5, measure).length * wdLineH
      const wdUpNoteH = wrapText(wd.uploadNote, wdIw, 12.5, measure).length * wdLineH
      const wdDlNoteH = wrapText(PROFILE_WEBDAV_DOWNLOAD_NOTE, wdIw, 12.5, measure).length * wdLineH
      const wdDlBtnW = Math.max(88, Math.ceil(measure(PROFILE_WEBDAV_DOWNLOAD_LABEL, 13)) + 32)
      // 传输进度子块(job 非 null 才在;running=cancel,paused=confirm 行,failed/cancelled=retry)。
      let wdProgH = 0
      if (wdTr.hasJob) {
        const trTagW = Math.ceil(measure(wdTr.statusText, 11.5)) + 16
        const trDirW = Math.ceil(measure(wdTr.directionText, 12.5))
        const trStageW = wdTr.stageText ? Math.ceil(measure(wdTr.stageText, 12.5)) : 0
        const trBytesW = wdTr.bytesText ? Math.ceil(measure(wdTr.bytesText, 12.5)) : 0
        const trErrH = wdTr.failed ? wrapText(wdTr.error, wdIw, 12.5, measure).length * wdLineH : 0
        const trNoteH = wdTr.running ? wrapText(PROFILE_WEBDAV_TRANSFER_CANCEL_NOTE, wdIw - 98, 12.5, measure).length * wdLineH : 0
        const trConfirmNoteH = wdTr.paused ? wrapText(wdTr.confirmNote, wdIw, 12.5, measure).length * wdLineH : 0
        const trConfirmW = Math.max(88, Math.ceil(measure(PROFILE_WEBDAV_CONFIRM_LABEL, 13)) + 32)
        const trDismissW = Math.max(88, Math.ceil(measure(PROFILE_WEBDAV_TRANSFER_CANCEL_LABEL, 13)) + 32)
        // 状态行高 22;bar 高 8;动作行按状态。
        const trActH = wdTr.running ? Math.max(wdBtnH, trNoteH)
          : wdTr.paused ? trConfirmNoteH + 8 + wdBtnH
            : wdTr.failed ? trErrH + 8 + wdBtnH
              : wdTr.cancelled ? wdBtnH : 0
        const trBoxH = 22 + 6 + 8 + trActH
        wdProgH = trBoxH
      }
      const wdTrMsgH = wdTr.message ? wrapText(wdTr.message, wdIw, 12.5, measure).length * wdLineH : 0
      // 传输框总高。
      const wdTrBoxH = wdTp + 20 + 6 + wdTrNoteH + 10 + wdBtnH + 8 + wdUpNoteH + 10
        + wdLabelH + 4 + wdFieldH + 10 + wdLabelH + 4 + wdFieldH + 8 + wdDlNoteH
        + (wdTr.hasJob ? 10 + wdProgH : 0) + (wdTrMsgH ? 8 + wdTrMsgH : 0) + wdTp
      const wdTrBoxRect: SemanticRect = { x: cx + pad, y: wy, width: wdInnerW, height: wdTrBoxH }
      // 传输框内坐标(相对 wy,内边距 wdTp)。
      let twy = wy + wdTp
      const wdTrTitleRect: SemanticRect = { x: cx + pad + wdTp, y: twy, width: wdIw, height: 20 }
      twy += 20 + 6
      const wdTrNoteRect: SemanticRect = { x: cx + pad + wdTp, y: twy, width: wdIw, height: wdTrNoteH }
      twy += wdTrNoteH + 10
      const wdUpRect: SemanticRect = { x: cx + pad + wdTp, y: twy, width: Math.max(88, Math.ceil(measure(PROFILE_WEBDAV_UPLOAD_LABEL, 13)) + 32), height: wdBtnH }
      twy += wdBtnH + 8
      const wdUpNoteRect: SemanticRect = { x: cx + pad + wdTp, y: twy, width: wdIw, height: wdUpNoteH }
      twy += wdUpNoteH + 10
      const wdDlNameLabelRect: SemanticRect = { x: cx + pad + wdTp, y: twy, width: wdIw, height: wdLabelH }
      twy += wdLabelH + 4
      const wdDlNameFieldRect: SemanticRect = { x: cx + pad + wdTp, y: twy, width: wdIw - wdDlBtnW - 10, height: wdFieldH }
      const wdDlRect: SemanticRect = { x: cx + pad + wdTp + wdIw - wdDlBtnW, y: twy, width: wdDlBtnW, height: wdFieldH }
      twy += wdFieldH + 10
      const wdDlPwdLabelRect: SemanticRect = { x: cx + pad + wdTp, y: twy, width: wdIw, height: wdLabelH }
      twy += wdLabelH + 4
      const wdDlPwdFieldRect: SemanticRect = { x: cx + pad + wdTp, y: twy, width: wdIw, height: wdFieldH }
      twy += wdFieldH + 8
      const wdDlNoteRect: SemanticRect = { x: cx + pad + wdTp, y: twy, width: wdIw, height: wdDlNoteH }
      twy += wdDlNoteH
      // 传输进度(几何与控件同块内计算,job 非 null 才在)。
      let wdTrProgRects: NonNullable<ProfileWebdavGeom['transfer']['progress']> | null = null
      let wdTrMsgRect: SemanticRect | null = null
      if (wdTr.hasJob) {
        twy += 10
        const trTagW2 = Math.ceil(measure(wdTr.statusText, 11.5)) + 16
        const trDirW2 = Math.ceil(measure(wdTr.directionText, 12.5))
        const trStageW2 = wdTr.stageText ? Math.ceil(measure(wdTr.stageText, 12.5)) : 0
        const trBytesW2 = wdTr.bytesText ? Math.ceil(measure(wdTr.bytesText, 12.5)) : 0
        const progStatusRect: SemanticRect = { x: cx + pad + wdTp, y: twy, width: trTagW2, height: 22 }
        const progDirRect: SemanticRect = { x: cx + pad + wdTp + trTagW2 + 10, y: twy, width: trDirW2, height: 22 }
        let progStageRect: SemanticRect | null = null
        let progBytesRect: SemanticRect | null = null
        let sx = cx + pad + wdTp + trTagW2 + 10 + trDirW2 + 10
        if (wdTr.stageText) {
          progStageRect = { x: sx, y: twy, width: trStageW2, height: 22 }
          sx += trStageW2 + 10
        }
        if (wdTr.bytesText) {
          progBytesRect = { x: sx, y: twy, width: trBytesW2, height: 22 }
        }
        const progBarRect: SemanticRect = { x: cx + pad + wdTp, y: twy + 22 + 6, width: wdIw, height: 8 }
        let ay2 = twy + 22 + 6 + 8
        let progCancelRect: SemanticRect | null = null
        let progCancelNoteRect: SemanticRect | null = null
        let progConfirmRowRect: SemanticRect | null = null
        let progConfirmNoteRect: SemanticRect | null = null
        let progConfirmRect: SemanticRect | null = null
        let progDismissRect: SemanticRect | null = null
        let progErrRect: SemanticRect | null = null
        let progRetryRect: SemanticRect | null = null
        if (wdTr.running) {
          progCancelRect = { x: cx + pad + wdTp, y: ay2, width: 88, height: wdBtnH }
          const trNoteH2 = wrapText(PROFILE_WEBDAV_TRANSFER_CANCEL_NOTE, wdIw - 98, 12.5, measure).length * wdLineH
          progCancelNoteRect = { x: cx + pad + wdTp + 98, y: ay2, width: wdIw - 98, height: trNoteH2 }
        } else if (wdTr.paused) {
          // 确认行:说明 + 确认/取消(dismiss)按钮。
          const trConfirmNoteH2 = wrapText(wdTr.confirmNote, wdIw, 12.5, measure).length * wdLineH
          progConfirmNoteRect = { x: cx + pad + wdTp, y: ay2, width: wdIw, height: trConfirmNoteH2 }
          const confBtnY = ay2 + trConfirmNoteH2 + 8
          const trConfirmW2 = Math.max(88, Math.ceil(measure(PROFILE_WEBDAV_CONFIRM_LABEL, 13)) + 32)
          const trDismissW2 = Math.max(88, Math.ceil(measure(PROFILE_WEBDAV_TRANSFER_CANCEL_LABEL, 13)) + 32)
          progConfirmRect = { x: cx + pad + wdTp, y: confBtnY, width: trConfirmW2, height: wdBtnH }
          progDismissRect = { x: cx + pad + wdTp + trConfirmW2 + 10, y: confBtnY, width: trDismissW2, height: wdBtnH }
          progConfirmRowRect = { x: cx + pad + wdTp, y: ay2, width: wdIw, height: trConfirmNoteH2 + 8 + wdBtnH }
          ay2 += trConfirmNoteH2 + 8 + wdBtnH
        } else if (wdTr.failed) {
          const trErrH2 = wrapText(wdTr.error, wdIw, 12.5, measure).length * wdLineH
          progErrRect = { x: cx + pad + wdTp, y: ay2, width: wdIw, height: trErrH2 }
          progRetryRect = { x: cx + pad + wdTp, y: ay2 + trErrH2 + 8, width: 88, height: wdBtnH }
        } else if (wdTr.cancelled) {
          progRetryRect = { x: cx + pad + wdTp, y: ay2, width: 88, height: wdBtnH }
        }
        wdTrProgRects = {
          box: { x: cx + pad + wdTp, y: twy, width: wdIw, height: wdProgH },
          status: progStatusRect,
          direction: progDirRect,
          stage: progStageRect,
          bytes: progBytesRect,
          percent: wdTr.hasTotal ? { x: cx + pad + wdTp + wdIw - 60, y: twy + 22 + 6 - 20, width: 60, height: 18 } : null,
          bar: progBarRect,
          cancel: progCancelRect,
          cancelNote: progCancelNoteRect,
          confirmRow: progConfirmRowRect,
          confirmNote: progConfirmNoteRect,
          confirm: progConfirmRect,
          dismiss: progDismissRect,
          error: progErrRect,
          retry: progRetryRect,
        }
        twy += wdProgH
        if (wdTrMsgH) {
          twy += 8
          wdTrMsgRect = { x: cx + pad + wdTp, y: twy, width: wdIw, height: wdTrMsgH }
        }
      }

      // 控件注册(DOM 序:容器先于子控件,命中取逆序最先注册的后代)。
      // 卡高 = 头部区(y 到 wy)+ 传输框 + 底内边距。
      const wdCardH = (wy - y) + wdTrBoxH + pad
      const wdCardRect: SemanticRect = { x: cx, y, width: cw, height: wdCardH }
      controls.push({ id: PROFILE_NODE.profileWebdav, role: 'status', name: PROFILE_WEBDAV_TITLE, focusable: false, rect: wdCardRect, region: 'home', action: null })
      controls.push({ id: PROFILE_NODE.webdavStatus, role: 'status', name: wd.statusText, focusable: false, rect: wdStatusRect, region: 'home', action: null })
      controls.push({ id: PROFILE_NODE.webdavNote, role: 'status', name: PROFILE_WEBDAV_NOTE, focusable: false, rect: wdNoteRect, region: 'home', action: null })
      controls.push({
        id: PROFILE_NODE.webdavAllowPrivate, role: 'button', name: PROFILE_WEBDAV_ALLOW_PRIVATE_LABEL, focusable: true,
        rect: wdPrivRect, region: 'home', states: { checked: wd.draft.allowPrivate },
        action: () => this.profileAction('webdav-allow-private', JSON.stringify({ checked: !wd.draft.allowPrivate })),
      })
      if (wdPrivNoteRect) {
        controls.push({ id: PROFILE_NODE.webdavPrivateNote, role: 'status', name: PROFILE_WEBDAV_PRIVATE_NOTE, focusable: false, rect: wdPrivNoteRect, region: 'home', action: null })
      }
      if (wdBtnRects.save) {
        controls.push({ id: PROFILE_NODE.webdavSave, role: 'button', name: wd.saveLabel, focusable: true, rect: wdBtnRects.save, region: 'home', states: { disabled: wd.saveDisabled }, action: () => this.profileAction('webdav-save') })
      }
      if (wdBtnRects.test) {
        controls.push({ id: PROFILE_NODE.webdavTest, role: 'button', name: wd.testLabel, focusable: true, rect: wdBtnRects.test, region: 'home', states: { disabled: wd.testDisabled }, action: () => this.profileAction('webdav-test') })
      }
      if (!wd.clearOpen && wdBtnRects.clear) {
        // 旧 DOM:清空钮 disabled=webdavSaving(清空宿主函数置 saving,App.vue L3340–3354)。
        controls.push({ id: PROFILE_NODE.webdavClearOpen, role: 'button', name: PROFILE_WEBDAV_CLEAR_OPEN_LABEL, focusable: true, rect: wdBtnRects.clear, region: 'home', states: { disabled: wd.saving }, action: () => this.profileAction('webdav-clear-open') })
      }
      if (wdClearConfirmRect) {
        controls.push({ id: PROFILE_NODE.webdavClearConfirm, role: 'button', name: PROFILE_WEBDAV_CLEAR_CONFIRM_LABEL, focusable: true, rect: wdClearConfirmRect, region: 'home', states: { disabled: wd.saving }, action: () => this.profileAction('webdav-clear-confirm') })
      }
      if (wdClearCancelRect) {
        // 旧 DOM 取消钮无 disabled(App.vue L11246,仅本地关确认行);壳上抛 webdav-clear-cancel 由宿主置 clearOpen=false。
        controls.push({ id: PROFILE_NODE.webdavClearCancel, role: 'button', name: PROFILE_WEBDAV_CLEAR_CANCEL_LABEL, focusable: true, rect: wdClearCancelRect, region: 'home', action: () => this.profileAction('webdav-clear-cancel') })
      }
      if (wdTestResultRect && wd.test) {
        // 旧 DOM :role="webdavTest.ok ? 'status' : 'alert'";name=tag+text(卡 §4)。
        controls.push({
          id: PROFILE_NODE.webdavTestResult,
          role: wd.test.ok ? 'status' : 'alert',
          name: `${wd.test.ok ? PROFILE_WEBDAV_TEST_OK : PROFILE_WEBDAV_TEST_FAIL} ${wd.test.text}`.trim(),
          focusable: false, rect: wdTestResultRect, region: 'home', action: null,
        })
      }
      if (wdErrRect) {
        controls.push({ id: PROFILE_NODE.webdavError, role: 'alert', name: wd.error, focusable: false, rect: wdErrRect, region: 'home', action: null })
      }
      if (wdMsgRect) {
        controls.push({ id: PROFILE_NODE.webdavMessage, role: 'status', name: wd.message, focusable: false, rect: wdMsgRect, region: 'home', action: null })
      }
      // 传输区。
      controls.push({ id: PROFILE_NODE.webdavTransfer, role: 'status', name: PROFILE_WEBDAV_TRANSFER_TITLE, focusable: false, rect: wdTrBoxRect, region: 'home', action: null })
      controls.push({ id: PROFILE_NODE.webdavTransferNote, role: 'status', name: PROFILE_WEBDAV_TRANSFER_NOTE, focusable: false, rect: wdTrNoteRect, region: 'home', action: null })
      controls.push({ id: PROFILE_NODE.webdavUpload, role: 'button', name: PROFILE_WEBDAV_UPLOAD_LABEL, focusable: true, rect: wdUpRect, region: 'home', states: { disabled: wd.uploadDisabled }, action: () => this.profileAction('webdav-upload') })
      controls.push({ id: PROFILE_NODE.webdavUploadNote, role: 'status', name: wd.uploadNote, focusable: false, rect: wdUpNoteRect, region: 'home', action: null })
      controls.push({ id: PROFILE_NODE.webdavDownload, role: 'button', name: PROFILE_WEBDAV_DOWNLOAD_LABEL, focusable: true, rect: wdDlRect, region: 'home', states: { disabled: wd.downloadDisabled }, action: () => this.profileAction('webdav-download') })
      // 取回说明(muted,旧 webdav-download-note 提示;画布画 + 语义 status,与 upload-note 同路)。
      controls.push({ id: PROFILE_NODE.webdavDownloadNote, role: 'status', name: PROFILE_WEBDAV_DOWNLOAD_NOTE, focusable: false, rect: wdDlNoteRect, region: 'home', action: null })
      if (wdTrProgRects) {
        controls.push({ id: PROFILE_NODE.webdavTransferProgress, role: 'status', name: wdTr.statusText, focusable: false, rect: wdTrProgRects.box, region: 'home', action: null })
        controls.push({ id: PROFILE_NODE.webdavTransferStatus, role: 'status', name: wdTr.statusText, focusable: false, rect: wdTrProgRects.status, region: 'home', action: null })
        controls.push({ id: PROFILE_NODE.webdavTransferDirection, role: 'status', name: wdTr.directionText, focusable: false, rect: wdTrProgRects.direction, region: 'home', action: null })
        if (wdTrProgRects.stage && wdTr.stageText) {
          controls.push({ id: PROFILE_NODE.webdavTransferStage, role: 'status', name: wdTr.stageText, focusable: false, rect: wdTrProgRects.stage, region: 'home', action: null })
        }
        if (wdTrProgRects.bytes && wdTr.bytesText) {
          controls.push({ id: PROFILE_NODE.webdavTransferBytes, role: 'status', name: wdTr.bytesText, focusable: false, rect: wdTrProgRects.bytes, region: 'home', action: null })
        }
        if (wdTrProgRects.percent) {
          controls.push({ id: PROFILE_NODE.webdavTransferPercent, role: 'status', name: `${wdTr.percent}%`, focusable: false, rect: wdTrProgRects.percent, region: 'home', action: null })
        }
        if (wdTrProgRects.cancel) {
          controls.push({ id: PROFILE_NODE.webdavTransferCancel, role: 'button', name: PROFILE_WEBDAV_TRANSFER_CANCEL_LABEL, focusable: true, rect: wdTrProgRects.cancel, region: 'home', states: { disabled: wdTr.cancelDisabled }, action: () => this.profileAction('webdav-transfer-cancel') })
        }
        if (wdTrProgRects.cancelNote) {
          controls.push({ id: PROFILE_NODE.webdavTransferCancelNote, role: 'status', name: PROFILE_WEBDAV_TRANSFER_CANCEL_NOTE, focusable: false, rect: wdTrProgRects.cancelNote, region: 'home', action: null })
        }
        if (wdTrProgRects.confirmRow) {
          controls.push({ id: PROFILE_NODE.webdavTransferConfirmRow, role: 'status', name: wdTr.confirmNote, focusable: false, rect: wdTrProgRects.confirmRow, region: 'home', action: null })
        }
        if (wdTrProgRects.confirmNote) {
          controls.push({ id: PROFILE_NODE.webdavTransferConfirmNote, role: 'status', name: wdTr.confirmNote, focusable: false, rect: wdTrProgRects.confirmNote, region: 'home', action: null })
        }
        if (wdTrProgRects.confirm) {
          controls.push({ id: PROFILE_NODE.webdavTransferConfirm, role: 'button', name: PROFILE_WEBDAV_CONFIRM_LABEL, focusable: true, rect: wdTrProgRects.confirm, region: 'home', states: { disabled: wdTr.confirmDisabled }, action: () => this.profileAction('webdav-transfer-confirm') })
        }
        if (wdTrProgRects.dismiss) {
          controls.push({ id: PROFILE_NODE.webdavTransferDismiss, role: 'button', name: PROFILE_WEBDAV_TRANSFER_CANCEL_LABEL, focusable: true, rect: wdTrProgRects.dismiss, region: 'home', states: { disabled: wdTr.dismissDisabled }, action: () => this.profileAction('webdav-transfer-dismiss') })
        }
        if (wdTrProgRects.error) {
          controls.push({ id: PROFILE_NODE.webdavTransferError, role: 'alert', name: wdTr.error, focusable: false, rect: wdTrProgRects.error, region: 'home', action: null })
        }
        if (wdTrProgRects.retry) {
          controls.push({ id: PROFILE_NODE.webdavTransferRetry, role: 'button', name: PROFILE_WEBDAV_RETRY_LABEL, focusable: true, rect: wdTrProgRects.retry, region: 'home', states: { disabled: wdTr.retryDisabled }, action: () => this.profileAction('webdav-transfer-retry') })
        }
      }
      if (wdTrMsgRect) {
        controls.push({ id: PROFILE_NODE.webdavTransferMessage, role: 'status', name: wdTr.message, focusable: false, rect: wdTrMsgRect, region: 'home', action: null })
      }

      webdavGeom = {
        card: wdCardRect, title: wdTitleRect, status: wdStatusRect, note: wdNoteRect,
        urlLabel: wdUrlLabelRect, urlField: wdUrlFieldRect,
        usernameLabel: wdUserLabelRect, usernameField: wdUserFieldRect,
        passwordLabel: wdPwdLabelRect, passwordField: wdPwdFieldRect,
        allowPrivate: wdPrivRect, privateNote: wdPrivNoteRect,
        save: wdBtnRects.save, test: wdBtnRects.test,
        clearOpen: wdBtnRects.clear ?? null,
        confirmNote: wdConfirmNoteRect, confirm: wdClearConfirmRect, cancel: wdClearCancelRect,
        testResult: wdTestResultRect, testResultTag: wdTestTagRect, testResultText: wdTestTextRect,
        error: wdErrRect, message: wdMsgRect,
        transfer: {
          box: wdTrBoxRect, title: wdTrTitleRect, note: wdTrNoteRect,
          upload: wdUpRect, uploadNote: wdUpNoteRect,
          downloadNameLabel: wdDlNameLabelRect, downloadNameField: wdDlNameFieldRect,
          download: wdDlRect,
          downloadPasswordLabel: wdDlPwdLabelRect, downloadPasswordField: wdDlPwdFieldRect,
          downloadNote: wdDlNoteRect,
          progress: wdTrProgRects,
          message: wdTrMsgRect,
        },
      }
      y += wdCardH + cardGap
    }

    const contentHeight = Math.max(0, y - cardGap - layout.main.y + 24)
    this.profileGeomData = {
      contentHeight,
      heading: head,
      refresh: refreshRect,
      subtitle,
      shortcutRects,
      tileRects,
      loading,
      error,
      heat,
      week,
      hours,
      books,
      sessions,
      notes,
      entries,
      autoTask,
      statsClear,
      backup: backupGeom,
      webdav: webdavGeom,
    }
    this.maxScroll = layout.maxScrollFor(contentHeight)
    this.scrollOffset = clamp(this.scrollOffset, 0, this.maxScroll)
    this.controls = controls
    // #t211b 焦点裁剪豁免:笔记编辑弹窗三钮由 drawNoteEditor 在绘制期 push,重建期尚未进 controls,
    // 开弹窗 setFocus 与 Tab 循环焦点不得被本守卫清掉(模态开时才豁免;其余 id 照常裁剪)。
    // #t211c 同豁免:备份导入预览弹窗三钮(close/dismiss/confirm)绘制期 push。
    const modalFocusOk = (this.noteEditorOpen()
      && (this.focusId === PROFILE_NODE.noteEditClose || this.focusId === PROFILE_NODE.noteEditSave || this.focusId === PROFILE_NODE.noteEditCancel))
      || (this.backupImportPreviewOpen()
        && (this.focusId === PROFILE_NODE.backupImportClose || this.focusId === PROFILE_NODE.backupImportDismiss || this.focusId === PROFILE_NODE.backupImportConfirm))
    if (this.focusId && !modalFocusOk && !controls.some((c) => c.id === this.focusId)) this.focusId = null
    this.builtRoute = this.route
  }

  /**
   * #t211e 存储页几何(单列全宽卡;口径对齐旧 App.vue @cb276c2 L11411–11630)。
   * 段序:页头(标题+刷新)→副标→加载/消息/配额警告行→占用总览卡→导出文件卡→
   * 媒体配额卡→按书清理卡→全部缓存卡→清空媒体卡。
   * 语义节点只建卡 §4 列出的 id(旧 data-testid 口径);disabled 钮 action=null
   * 不上抛(storageControlAction),不改共享 activate(卡 §4 禁用守卫)。
   */
  private rebuildStorageGeometry(
    layout: GpuAppShellLayout,
    controls: Control[],
    measure: (t: string, s: number) => number,
  ): void {
    const v = this.storage ?? buildStorageView(null)
    const cx = layout.homeContent.left
    const cw = layout.homeContent.width
    const pad = 16
    const cardGap = 14
    const innerW = cw - pad * 2
    let y = layout.main.y + (layout.navMode === 'side' ? 24 : 16)

    // -- 页头:h2「空间去哪了」+ 刷新钮(旧 L11413–11421 口径) --
    const refreshW = 88
    const head: SemanticRect = { x: cx, y, width: Math.max(120, cw - refreshW - 12), height: 30 }
    controls.push({ id: STORAGE_NODE.heading, role: 'heading', name: STORAGE_PAGE_TITLE, focusable: false, rect: head, region: 'home', action: null })
    const refreshRect: SemanticRect = { x: cx + cw - refreshW, y: y - 3, width: refreshW, height: 36 }
    controls.push({
      id: STORAGE_NODE.refresh, role: 'button', name: STORAGE_REFRESH_LABEL, focusable: !v.busy,
      rect: refreshRect, region: 'home', states: { disabled: v.busy },
      action: this.storageControlAction('storage-refresh', v.busy),
    })
    y += 34

    // -- 副标「文字缓存 · 媒体缓存 · 导出文件」 --
    const subtitle: SemanticRect = { x: cx, y, width: cw, height: 18 }
    controls.push({ id: STORAGE_NODE.sub, role: 'status', name: STORAGE_PAGE_SUBTITLE, focusable: false, rect: subtitle, region: 'home', action: null })
    y += 26

    // -- 状态行(非空才在,旧 v-if 链):统计中… → storage-message → quota-warning --
    let loading: SemanticRect | null = null
    if (v.loading) {
      loading = { x: cx, y, width: cw, height: 22 }
      controls.push({ id: STORAGE_NODE.loading, role: 'status', name: STORAGE_LOADING_TEXT, focusable: false, rect: loading, region: 'home', action: null })
      y += 22 + cardGap
    }
    let message: SemanticRect | null = null
    if (v.message) {
      const msgH = wrapText(v.message, cw, 13, measure).length * 18
      message = { x: cx, y, width: cw, height: msgH }
      controls.push({ id: STORAGE_NODE.message, role: 'status', name: v.message, focusable: false, rect: message, region: 'home', action: null })
      y += msgH + cardGap
    }
    let quotaWarning: SemanticRect | null = null
    if (v.quotaWarning) {
      const warnH = wrapText(v.quotaWarning, cw, 13, measure).length * 18
      quotaWarning = { x: cx, y, width: cw, height: warnH }
      controls.push({ id: STORAGE_NODE.quotaWarning, role: 'status', name: v.quotaWarning, focusable: false, rect: quotaWarning, region: 'home', action: null })
      y += warnH + cardGap
    }

    // -- 卡「占用总览」(旧 L11427–11455:卡头右 totalText;三格 label/value/bar/meta) --
    const ov = v.overview
    const ovHeadH = 26
    const ovItemH = 64
    const ovCardH = pad + ovHeadH + 8 + ovItemH + pad
    const ovCardY = y
    const ovTitleW = Math.max(72, Math.floor(cw * 0.3))
    let oy = y + pad
    const ovTitle: SemanticRect = { x: cx + pad, y: oy, width: ovTitleW, height: 20 }
    const ovTotal: SemanticRect = { x: cx + pad + ovTitleW + 12, y: oy, width: Math.max(60, innerW - ovTitleW - 12), height: 20 }
    controls.push({ id: STORAGE_NODE.overview, role: 'status', name: STORAGE_OVERVIEW_TITLE, focusable: false, rect: ovTitle, region: 'home', action: null })
    controls.push({ id: STORAGE_NODE.overviewTotal, role: 'status', name: ov.totalText, focusable: false, rect: ovTotal, region: 'home', action: null })
    oy += ovHeadH
    const ovGridGap = 10
    const ovItemW = (innerW - ovGridGap * 2) / 3
    const ovNodeIds = [STORAGE_NODE.overviewText, STORAGE_NODE.overviewMedia, STORAGE_NODE.overviewExports]
    const ovItems: StorageGeomData['overview']['items'] = []
    ov.items.forEach((item, i) => {
      const ix = cx + pad + i * (ovItemW + ovGridGap)
      const itemCard: SemanticRect = { x: ix, y: oy, width: ovItemW, height: ovItemH }
      const label: SemanticRect = { x: ix, y: oy, width: ovItemW, height: 16 }
      const value: SemanticRect = { x: ix, y: oy + 18, width: ovItemW, height: 20 }
      const track: SemanticRect = { x: ix, y: oy + 42, width: ovItemW, height: 4 }
      const bar: SemanticRect = { x: ix, y: oy + 42, width: clamp((ovItemW * item.percent) / 100, 0, ovItemW), height: 4 }
      const meta: SemanticRect = { x: ix, y: oy + 50, width: ovItemW, height: 14 }
      ovItems.push({ card: itemCard, label, value, track, bar, meta })
      controls.push({
        id: ovNodeIds[i] ?? `${STORAGE_NODE.overviewText}-${item.key}`, role: 'status',
        name: `${item.label} ${item.valueText} ${item.metaText}`, focusable: false,
        rect: itemCard, region: 'home', action: null,
      })
    })
    y += ovCardH + cardGap

    // -- 卡「导出文件」(旧 L11456–11500:卡头右 countText;空态/行卡) --
    const ex = v.exports
    const exHeadH = 26
    const exRowH = 90
    const exRowsH = ex.empty ? 20 : ex.rows.length * exRowH + Math.max(0, ex.rows.length - 1) * 2
    const exCardH = pad + exHeadH + 8 + exRowsH + pad
    const exCardY = y
    let ey = y + pad
    const exTitleW = Math.max(72, Math.floor(cw * 0.3))
    const exTitle: SemanticRect = { x: cx + pad, y: ey, width: exTitleW, height: 20 }
    const exCount: SemanticRect = { x: cx + pad + exTitleW + 12, y: ey, width: Math.max(60, innerW - exTitleW - 12), height: 20 }
    controls.push({ id: STORAGE_NODE.exports, role: 'status', name: STORAGE_EXPORTS_TITLE, focusable: false, rect: exTitle, region: 'home', action: null })
    controls.push({ id: STORAGE_NODE.exportsCount, role: 'status', name: ex.countText, focusable: false, rect: exCount, region: 'home', action: null })
    ey += exHeadH
    let exEmpty: SemanticRect | null = null
    const exGeomRows: StorageGeomData['exports']['rows'] = []
    if (ex.empty) {
      exEmpty = { x: cx + pad, y: ey, width: innerW, height: 20 }
      controls.push({ id: STORAGE_NODE.exportsEmpty, role: 'status', name: STORAGE_EXPORTS_EMPTY, focusable: false, rect: exEmpty, region: 'home', action: null })
    } else {
      for (const row of ex.rows) {
        const rowCard: SemanticRect = { x: cx + pad, y: ey, width: innerW, height: exRowH }
        const nameRect: SemanticRect = { x: cx + pad + 8, y: ey + 8, width: innerW - 16, height: 18 }
        const metaRect: SemanticRect = { x: cx + pad + 8, y: ey + 30, width: innerW - 16, height: 16 }
        const btnY = ey + 52
        // rowCard 列表项先声明(容器),行内按钮后声明 → 逆序命中测试中按钮在上(与 drawStorage 先卡后钮同向)。
        controls.push({
          id: `${STORAGE_NODE.exportFilePrefix}${row.name}`, role: 'listitem',
          name: `${row.displayName} ${row.metaText}`.trim(), focusable: false,
          rect: rowCard, region: 'home', action: null,
        })
        let hint: SemanticRect | null = null
        let confirm: SemanticRect | null = null
        let cancel: SemanticRect | null = null
        let del: SemanticRect | null = null
        let reason: SemanticRect | null = null
        if (row.confirming) {
          // 确认态:hint + 确认删除(busy 删除中…) + 取消(旧 L11470–11480)。
          const hintW = Math.min(120, Math.ceil(measure(STORAGE_DELETE_HINT, 12)) + 8)
          hint = { x: cx + pad + 8, y: btnY + 6, width: hintW, height: 18 }
          controls.push({ id: STORAGE_NODE.exportDeleteHint, role: 'status', name: STORAGE_DELETE_HINT, focusable: false, rect: hint, region: 'home', action: null })
          const confirmLabel = row.deleting ? STORAGE_DELETING_LABEL : STORAGE_CONFIRM_DELETE_LABEL
          const confirmW = Math.max(84, Math.ceil(measure(confirmLabel, 13)) + 24)
          confirm = { x: cx + pad + 8 + hintW + 8, y: btnY, width: confirmW, height: 30 }
          controls.push({
            id: `${STORAGE_NODE.exportConfirmPrefix}${row.name}`, role: 'button', name: confirmLabel, focusable: !row.deleting,
            rect: confirm, region: 'home', states: { disabled: row.deleting },
            action: this.storageControlAction('export-delete-confirm', row.deleting, JSON.stringify({ name: row.name })),
          })
          const cancelW = Math.max(56, Math.ceil(measure(STORAGE_CANCEL_LABEL, 13)) + 24)
          cancel = { x: confirm.x + confirmW + 8, y: btnY, width: cancelW, height: 30 }
          controls.push({
            id: `${STORAGE_NODE.exportCancelPrefix}${row.name}`, role: 'button', name: STORAGE_CANCEL_LABEL, focusable: !row.deleting,
            rect: cancel, region: 'home', states: { disabled: row.deleting },
            action: this.storageControlAction('export-delete-cancel', row.deleting, JSON.stringify({ name: row.name })),
          })
        } else {
          const delW = Math.max(56, Math.ceil(measure(STORAGE_DELETE_LABEL, 13)) + 24)
          del = { x: cx + pad + 8, y: btnY, width: delW, height: 30 }
          controls.push({
            id: `${STORAGE_NODE.exportDeletePrefix}${row.name}`, role: 'button', name: STORAGE_DELETE_LABEL, focusable: row.deletable,
            rect: del, region: 'home', states: { disabled: !row.deletable },
            action: this.storageControlAction('export-delete-open', !row.deletable, JSON.stringify({ name: row.name })),
          })
          if (!row.deletable && row.reason) {
            reason = { x: cx + pad + 8 + delW + 8, y: btnY + 6, width: Math.max(40, innerW - 16 - delW - 8), height: 18 }
            controls.push({ id: `${STORAGE_NODE.exportReasonPrefix}${row.name}`, role: 'status', name: row.reason, focusable: false, rect: reason, region: 'home', action: null })
          }
        }
        exGeomRows.push({ card: rowCard, name: nameRect, meta: metaRect, hint, confirm, cancel, del, reason })
        ey += exRowH + 2
      }
    }
    y += exCardH + cardGap

    // -- 卡「媒体配额」(旧 L11501–11525:卡头右 quota-source tag;说明/输入行/保存/提示) --
    const qt = v.quota
    const qtHeadH = 26
    const qtNoteText = storageQuotaNoteOf(qt.currentText)
    const qtNoteH = wrapText(qtNoteText, innerW, 12.5, measure).length * 18
    const qtInputH = 36
    const qtHintH = 18
    const qtCardH = pad + qtHeadH + 8 + qtNoteH + 8 + qtInputH + 4 + qtHintH + pad
    const qtCardY = y
    let qy = y + pad
    const qtTitleW = Math.max(72, Math.floor(cw * 0.3))
    const qtTitle: SemanticRect = { x: cx + pad, y: qy, width: qtTitleW, height: 20 }
    controls.push({ id: STORAGE_NODE.quota, role: 'status', name: STORAGE_QUOTA_TITLE, focusable: false, rect: qtTitle, region: 'home', action: null })
    const qtTagW = Math.ceil(measure(qt.sourceText, 11)) + 16
    const qtSource: SemanticRect = { x: cx + cw - pad - qtTagW, y: qy + 1, width: qtTagW, height: 18 }
    controls.push({ id: STORAGE_NODE.quotaSource, role: 'status', name: qt.sourceText, focusable: false, rect: qtSource, region: 'home', action: null })
    qy += qtHeadH
    const qtNote: SemanticRect = { x: cx + pad, y: qy, width: innerW, height: qtNoteH }
    controls.push({ id: STORAGE_NODE.quotaNote, role: 'status', name: qtNoteText, focusable: false, rect: qtNote, region: 'home', action: null })
    qy += qtNoteH + 8
    // 输入行:quota-input(原生字段几何)+ GB 单位 + 保存钮(payload 取点击时镜像)。
    const qtInputW = clamp(Math.floor(innerW * 0.3), 80, 120)
    const qtInput: SemanticRect = { x: cx + pad, y: qy, width: qtInputW, height: qtInputH }
    const qtUnitW = Math.ceil(measure(STORAGE_QUOTA_UNIT, 13)) + 8
    const qtUnit: SemanticRect = { x: cx + pad + qtInputW + 8, y: qy + 9, width: qtUnitW, height: 18 }
    const qtSaveLabel = qt.saving ? STORAGE_SAVING_LABEL : STORAGE_SAVE_LABEL
    const qtSaveW = Math.max(76, Math.ceil(measure(qtSaveLabel, 13)) + 24)
    const qtSave: SemanticRect = { x: cx + pad + qtInputW + 8 + qtUnitW + 8, y: qy, width: qtSaveW, height: qtInputH }
    controls.push({ id: STORAGE_NODE.quotaUnit, role: 'status', name: STORAGE_QUOTA_UNIT, focusable: false, rect: qtUnit, region: 'home', action: null })
    controls.push({
      id: STORAGE_NODE.quotaSave, role: 'button', name: qtSaveLabel, focusable: !qt.saving,
      rect: qtSave, region: 'home', states: { disabled: qt.saving },
      action: qt.saving ? null : () => this.storageAction('quota-save', JSON.stringify({ value: this.quotaDraftMirror })),
    })
    controls.push({ id: STORAGE_NODE.quotaInput, role: 'status', name: STORAGE_QUOTA_ARIA, focusable: false, rect: qtInput, region: 'home', action: null })
    qy += qtInputH + 4
    const qtHint: SemanticRect = { x: cx + pad, y: qy, width: innerW, height: qtHintH }
    controls.push({ id: STORAGE_NODE.quotaHint, role: 'status', name: STORAGE_QUOTA_HINT, focusable: false, rect: qtHint, region: 'home', action: null })
    y += qtCardH + cardGap

    // -- 卡「按书清理」(旧 L11526–11560:卡头右 countText;空态/行卡) --
    const bk = v.books
    const bkHeadH = 26
    const bkRowH = 108
    const bkRowsH = bk.empty ? 20 : bk.rows.length * bkRowH + Math.max(0, bk.rows.length - 1) * 2
    const bkCardH = pad + bkHeadH + 8 + bkRowsH + pad
    const bkCardY = y
    let by2 = y + pad
    const bkTitleW = Math.max(72, Math.floor(cw * 0.3))
    const bkTitle: SemanticRect = { x: cx + pad, y: by2, width: bkTitleW, height: 20 }
    const bkCount: SemanticRect = { x: cx + pad + bkTitleW + 12, y: by2, width: Math.max(60, innerW - bkTitleW - 12), height: 20 }
    controls.push({ id: STORAGE_NODE.books, role: 'status', name: STORAGE_BOOKS_TITLE, focusable: false, rect: bkTitle, region: 'home', action: null })
    controls.push({ id: STORAGE_NODE.booksCount, role: 'status', name: bk.countText, focusable: false, rect: bkCount, region: 'home', action: null })
    by2 += bkHeadH
    let bkEmpty: SemanticRect | null = null
    const bkGeomRows: StorageGeomData['books']['rows'] = []
    if (bk.empty) {
      bkEmpty = { x: cx + pad, y: by2, width: innerW, height: 20 }
      controls.push({ id: STORAGE_NODE.booksEmpty, role: 'status', name: STORAGE_BOOKS_EMPTY, focusable: false, rect: bkEmpty, region: 'home', action: null })
    } else {
      for (const row of bk.rows) {
        const rowCard: SemanticRect = { x: cx + pad, y: by2, width: innerW, height: bkRowH }
        const tagW = row.pinned ? Math.ceil(measure(STORAGE_PINNED_LABEL, 11)) + 16 : 0
        const nameRect: SemanticRect = { x: cx + pad + 8, y: by2 + 8, width: Math.max(60, innerW - 16 - tagW - (row.pinned ? 6 : 0)), height: 18 }
        const pinnedRect: SemanticRect | null = row.pinned
          ? { x: cx + cw - pad - 8 - tagW, y: by2 + 9, width: tagW, height: 16 }
          : null
        const textRect: SemanticRect = { x: cx + pad + 8, y: by2 + 30, width: innerW - 16, height: 16 }
        const mediaRect: SemanticRect = { x: cx + pad + 8, y: by2 + 48, width: innerW - 16, height: 16 }
        const btnY = by2 + 70
        const bookName = [row.pinned ? STORAGE_PINNED_LABEL : '', row.name, row.textText, row.mediaText].filter(Boolean).join(' ')
        // rowCard 列表项先声明(容器),行内按钮后声明 → 逆序命中测试中按钮在上。
        controls.push({ id: `${STORAGE_NODE.bookPrefix}${row.bookId}`, role: 'listitem', name: bookName, focusable: false, rect: rowCard, region: 'home', action: null })
        let confirm: SemanticRect | null = null
        let cancel: SemanticRect | null = null
        let clear: SemanticRect | null = null
        if (row.confirming) {
          // 确认态:确认清理(busy 清理中…)+ 取消(旧 L11544–11552)。
          const confirmLabel = row.clearing ? STORAGE_CLEANING_LABEL : STORAGE_CONFIRM_CLEAR_LABEL
          const confirmW = Math.max(84, Math.ceil(measure(confirmLabel, 13)) + 24)
          confirm = { x: cx + pad + 8, y: btnY, width: confirmW, height: 30 }
          controls.push({
            id: `${STORAGE_NODE.clearBookConfirmPrefix}${row.bookId}`, role: 'button', name: confirmLabel, focusable: !row.clearing,
            rect: confirm, region: 'home', states: { disabled: row.clearing },
            action: this.storageControlAction('clear-book-confirm', row.clearing, JSON.stringify({ bookId: row.bookId })),
          })
          const cancelW = Math.max(56, Math.ceil(measure(STORAGE_CANCEL_LABEL, 13)) + 24)
          cancel = { x: confirm.x + confirmW + 8, y: btnY, width: cancelW, height: 30 }
          controls.push({
            id: `${STORAGE_NODE.clearBookCancelPrefix}${row.bookId}`, role: 'button', name: STORAGE_CANCEL_LABEL, focusable: !row.clearing,
            rect: cancel, region: 'home', states: { disabled: row.clearing },
            action: this.storageControlAction('clear-book-cancel', row.clearing, JSON.stringify({ bookId: row.bookId })),
          })
        } else {
          const clearW = Math.max(76, Math.ceil(measure(STORAGE_CLEAR_LABEL, 13)) + 24)
          clear = { x: cx + pad + 8, y: btnY, width: clearW, height: 30 }
          controls.push({
            id: `${STORAGE_NODE.clearBookPrefix}${row.bookId}`, role: 'button', name: STORAGE_CLEAR_LABEL, focusable: true,
            rect: clear, region: 'home',
            action: this.storageControlAction('clear-book-open', false, JSON.stringify({ bookId: row.bookId })),
          })
        }
        bkGeomRows.push({ card: rowCard, name: nameRect, pinned: pinnedRect, text: textRect, media: mediaRect, confirm, cancel, clear })
        if (pinnedRect) {
          controls.push({ id: `${STORAGE_NODE.bookPrefix}${row.bookId}${STORAGE_NODE.bookPinnedSuffix}`, role: 'status', name: STORAGE_PINNED_LABEL, focusable: false, rect: pinnedRect, region: 'home', action: null })
        }
        controls.push({ id: `${STORAGE_NODE.bookPrefix}${row.bookId}${STORAGE_NODE.bookTextSuffix}`, role: 'status', name: row.textText, focusable: false, rect: textRect, region: 'home', action: null })
        controls.push({ id: `${STORAGE_NODE.bookPrefix}${row.bookId}${STORAGE_NODE.bookMediaSuffix}`, role: 'status', name: row.mediaText, focusable: false, rect: mediaRect, region: 'home', action: null })
        by2 += bkRowH + 2
      }
    }
    y += bkCardH + cardGap

    // -- 卡「全部缓存」(旧 L11561–11580:确认态 warn+确认+取消,否则清空全部钮) --
    const ca = v.clearAll
    const caHeadH = 26
    const caBtnH = 36
    const caWarnH = ca.open ? wrapText(STORAGE_CLEAR_ALL_WARN, innerW, 12.5, measure).length * 18 : 0
    const caCardH = pad + caHeadH + 8 + (ca.open ? caWarnH + 8 + caBtnH : caBtnH) + pad
    const caCardY = y
    let cy = y + pad
    const caTitleW = Math.max(72, Math.floor(cw * 0.3))
    const caTitle: SemanticRect = { x: cx + pad, y: cy, width: caTitleW, height: 20 }
    const caNote: SemanticRect = { x: cx + pad + caTitleW + 12, y: cy, width: Math.max(60, innerW - caTitleW - 12), height: 20 }
    controls.push({ id: STORAGE_NODE.clearAll, role: 'status', name: STORAGE_CLEAR_ALL_TITLE, focusable: false, rect: caTitle, region: 'home', action: null })
    controls.push({ id: STORAGE_NODE.clearAllNote, role: 'status', name: STORAGE_CLEAR_ALL_NOTE, focusable: false, rect: caNote, region: 'home', action: null })
    cy += caHeadH
    let caWarn: SemanticRect | null = null
    let caConfirm: SemanticRect | null = null
    let caCancel: SemanticRect | null = null
    const caBtnW = Math.max(88, Math.ceil(measure(STORAGE_CLEAR_ALL_LABEL, 13)) + 32)
    const caBtn: SemanticRect = { x: cx + pad, y: cy + (ca.open ? caWarnH + 8 : 0), width: caBtnW, height: caBtnH }
    if (ca.open) {
      caWarn = { x: cx + pad, y: cy, width: innerW, height: caWarnH }
      controls.push({ id: STORAGE_NODE.clearAllCachesWarn, role: 'status', name: STORAGE_CLEAR_ALL_WARN, focusable: false, rect: caWarn, region: 'home', action: null })
      const caConfirmLabel = ca.busy ? STORAGE_CLEANING_LABEL : STORAGE_CONFIRM_EMPTY_LABEL
      const caConfirmW = Math.max(88, Math.ceil(measure(caConfirmLabel, 13)) + 32)
      caConfirm = { x: cx + pad, y: caBtn.y, width: caConfirmW, height: caBtnH }
      controls.push({
        id: STORAGE_NODE.clearAllCachesConfirm, role: 'button', name: caConfirmLabel, focusable: !ca.busy,
        rect: caConfirm, region: 'home', states: { disabled: ca.busy },
        action: this.storageControlAction('clear-all-caches-confirm', ca.busy),
      })
      const caCancelW = Math.max(76, Math.ceil(measure(STORAGE_CANCEL_LABEL, 13)) + 32)
      caCancel = { x: cx + pad + caConfirmW + 10, y: caBtn.y, width: caCancelW, height: caBtnH }
      controls.push({
        id: STORAGE_NODE.clearAllCachesCancel, role: 'button', name: STORAGE_CANCEL_LABEL, focusable: !ca.busy,
        rect: caCancel, region: 'home', states: { disabled: ca.busy },
        action: this.storageControlAction('clear-all-caches-cancel', ca.busy),
      })
    } else {
      controls.push({
        id: STORAGE_NODE.clearAllCaches, role: 'button', name: STORAGE_CLEAR_ALL_LABEL, focusable: true,
        rect: caBtn, region: 'home',
        action: this.storageControlAction('clear-all-caches-open', false),
      })
    }
    y += caCardH + cardGap

    // -- 卡「清空媒体」(旧 L11581–11600:同构;确认态 clear-all-media-confirm/cancel) --
    const cm = v.clearMedia
    const cmHeadH = 26
    const cmBtnH = 36
    const cmWarnH = cm.open ? wrapText(STORAGE_CLEAR_MEDIA_WARN, innerW, 12.5, measure).length * 18 : 0
    const cmCardH = pad + cmHeadH + 8 + (cm.open ? cmWarnH + 8 + cmBtnH : cmBtnH) + pad
    const cmCardY = y
    let my = y + pad
    const cmTitleW = Math.max(72, Math.floor(cw * 0.3))
    const cmTitle: SemanticRect = { x: cx + pad, y: my, width: cmTitleW, height: 20 }
    const cmNote: SemanticRect = { x: cx + pad + cmTitleW + 12, y: my, width: Math.max(60, innerW - cmTitleW - 12), height: 20 }
    controls.push({ id: STORAGE_NODE.clearMedia, role: 'status', name: STORAGE_CLEAR_MEDIA_TITLE, focusable: false, rect: cmTitle, region: 'home', action: null })
    controls.push({ id: STORAGE_NODE.clearMediaNote, role: 'status', name: STORAGE_CLEAR_MEDIA_NOTE, focusable: false, rect: cmNote, region: 'home', action: null })
    my += cmHeadH
    let cmWarn: SemanticRect | null = null
    let cmConfirm: SemanticRect | null = null
    let cmCancel: SemanticRect | null = null
    const cmBtnW = Math.max(88, Math.ceil(measure(STORAGE_CLEAR_MEDIA_LABEL, 13)) + 32)
    const cmBtn: SemanticRect = { x: cx + pad, y: my + (cm.open ? cmWarnH + 8 : 0), width: cmBtnW, height: cmBtnH }
    if (cm.open) {
      cmWarn = { x: cx + pad, y: my, width: innerW, height: cmWarnH }
      controls.push({ id: STORAGE_NODE.clearAllMediaWarn, role: 'status', name: STORAGE_CLEAR_MEDIA_WARN, focusable: false, rect: cmWarn, region: 'home', action: null })
      const cmConfirmLabel = cm.busy ? STORAGE_CLEANING_LABEL : STORAGE_CONFIRM_EMPTY_LABEL
      const cmConfirmW = Math.max(88, Math.ceil(measure(cmConfirmLabel, 13)) + 32)
      cmConfirm = { x: cx + pad, y: cmBtn.y, width: cmConfirmW, height: cmBtnH }
      controls.push({
        id: STORAGE_NODE.clearAllMediaConfirm, role: 'button', name: cmConfirmLabel, focusable: !cm.busy,
        rect: cmConfirm, region: 'home', states: { disabled: cm.busy },
        action: this.storageControlAction('clear-all-media-confirm', cm.busy),
      })
      const cmCancelW = Math.max(76, Math.ceil(measure(STORAGE_CANCEL_LABEL, 13)) + 32)
      cmCancel = { x: cx + pad + cmConfirmW + 10, y: cmBtn.y, width: cmCancelW, height: cmBtnH }
      controls.push({
        id: STORAGE_NODE.clearAllMediaCancel, role: 'button', name: STORAGE_CANCEL_LABEL, focusable: !cm.busy,
        rect: cmCancel, region: 'home', states: { disabled: cm.busy },
        action: this.storageControlAction('clear-all-media-cancel', cm.busy),
      })
    } else {
      controls.push({
        id: STORAGE_NODE.clearAllMedia, role: 'button', name: STORAGE_CLEAR_MEDIA_LABEL, focusable: true,
        rect: cmBtn, region: 'home',
        action: this.storageControlAction('clear-all-media-open', false),
      })
    }
    y += cmCardH + cardGap

    const contentHeight = Math.max(0, y - cardGap - layout.main.y + 24)
    this.storageGeomData = {
      contentHeight,
      heading: head,
      refresh: refreshRect,
      subtitle,
      loading,
      message,
      quotaWarning,
      overview: { card: { x: cx, y: ovCardY, width: cw, height: ovCardH }, title: ovTitle, total: ovTotal, items: ovItems },
      exports: { card: { x: cx, y: exCardY, width: cw, height: exCardH }, title: exTitle, count: exCount, empty: exEmpty, rows: exGeomRows },
      quota: { card: { x: cx, y: qtCardY, width: cw, height: qtCardH }, title: qtTitle, source: qtSource, note: qtNote, input: qtInput, unit: qtUnit, save: qtSave, hint: qtHint },
      books: { card: { x: cx, y: bkCardY, width: cw, height: bkCardH }, title: bkTitle, count: bkCount, empty: bkEmpty, rows: bkGeomRows },
      clearAll: { card: { x: cx, y: caCardY, width: cw, height: caCardH }, title: caTitle, note: caNote, warn: caWarn, confirm: caConfirm, cancel: caCancel, button: caBtn },
      clearMedia: { card: { x: cx, y: cmCardY, width: cw, height: cmCardH }, title: cmTitle, note: cmNote, warn: cmWarn, confirm: cmConfirm, cancel: cmCancel, button: cmBtn },
    }
    this.maxScroll = layout.maxScrollFor(contentHeight)
    this.scrollOffset = clamp(this.scrollOffset, 0, this.maxScroll)
    this.controls = controls
    if (this.focusId && !controls.some((c) => c.id === this.focusId)) this.focusId = null
    this.builtRoute = this.route
  }

  /** #t210a 文章弹层当前文章:宿主经 articleSheet.article 回填(旧 article ref;
   *  点开文章时宿主把该条写入视图,壳层不自行猜测)。 */
  private rssSheetArticle(v: NormalizedRssView): GpuRssArticle | null {
    return v.articleSheet.article
  }

  /** #t210a 「原文」链接:等价旧 DOM <a target=_blank rel=noreferrer>,壳层直接 window.open。 */
  private rssOpenArticleLink(link: unknown): void {
    const href = str(link)
    if (!href) return
    try {
      window.open(href, '_blank', 'noopener,noreferrer')
    } catch {
      /* 隔离 */
    }
  }

  // ---------------------------------------------------------------------------
  // #t207b 文件 sheet(旧 DOM L10275–10602 口径;无状态机,视图驱动)
  // ---------------------------------------------------------------------------

  /** 顶栏「文件」:本地乐观开(滚回顶、收「更多」菜单)+ 上抛 open-files(仅开边沿);
   *  最终开合以宿主回声 filesOpen 为准(setDetail 同步)。 */
  private detailOpenFiles(): void {
    const wasOpen = this.detailFilesOpen
    this.detailFilesOpen = true
    this.detailFilesScroll = 0
    if (this.detailMoreOpen) this.detailMoreOpen = false
    this.geomDirty = true
    if (!wasOpen) this.detailAction('open-files')
    this.requestFrame()
  }

  /** 关 sheet(遮罩/✕/Escape 同一路径):本地乐观关 + 上抛 close-files(仅开边沿)。 */
  private detailCloseFiles(): void {
    if (!this.detailFilesOpen) return
    this.detailFilesOpen = false
    this.detailFilesScroll = 0
    this.geomDirty = true
    this.detailAction('close-files')
    this.requestFrame()
  }

  /** sheet 内滚动(滚轮/键盘);钳 [0,maxScroll]。 */
  private detailFilesScrollBy(delta: number): void {
    const fl = this.detailFilesLayout
    if (!fl || fl.maxScroll <= 0) return
    this.detailFilesScroll = clamp(this.detailFilesScroll + delta, 0, fl.maxScroll)
    this.geomDirty = true
    this.requestFrame()
  }

  /**
   * #t207b 文件 sheet 几何构建。内容按「面板内容坐标」构建(卡片左上=(0,0)),
   * 最后经 detailSheetLayout 平移为视口坐标,并只注册与面板可视区相交的控件
   * (滚动裁剪)。命中顺序(hitTestControls dialog 逆序):遮罩→面板→关闭→内容控件。
   * 原生字段(范围起止章/导出字体)rect 存 detailFilesFieldRects,detailFieldSpecs 挂叠层。
   */
  private rebuildFilesSheet(
    layout: GpuAppShellLayout,
    controls: Control[],
    measure: (t: string, s: number) => number,
    view: GpuDetailView,
    book: GpuDetailBook,
  ): void {
    const panelW = Math.min(560, Math.max(0, layout.width - 32))
    const pad = 20
    const contentW = panelW - pad * 2
    /** 内容坐标(面板内容区左上=(0,0))绘制 op 栈。 */
    const ops: SheetOp[] = []
    /** 内容坐标控件(最后平移+可视区过滤后入 controls)。 */
    const local: { c: Omit<Control, 'rect'>; rect: SemanticRect }[] = []
    /** 内容坐标原生字段 rect。 */
    const fields: [string, SemanticRect][] = []
    let y = 0

    const reg = (
      id: string, role: SemanticRole, name: string, focusable: boolean,
      rect: SemanticRect, action: (() => void) | null, states?: SemanticStates,
    ): void => {
      local.push({ c: { id, role, name, focusable, region: 'dialog', action, states }, rect })
    }

    // -- 按钮绘制(内容坐标;h=36 旧 mo-btn min-height;disabled=paper2@110+ink3) --
    const btn = (def: {
      id: string; label: string; x: number; y: number; w?: number
      disabled?: boolean; action: (() => void) | null
      variant?: 'plain' | 'primary' | 'danger'
      fontSize?: number; states?: SemanticStates; name?: string
    }): SemanticRect => {
      const fontSize = def.fontSize ?? 12
      const w = def.w ?? Math.max(56, Math.ceil(measure(def.label, fontSize)) + 24)
      const h = 36
      const variant = def.variant ?? 'plain'
      if (def.disabled) {
        ops.push({ kind: 'roundRect', x: def.x, y: def.y, width: w, height: h, radius: variant === 'primary' ? 999 : 8, color: rgba(THEME.paper2, 110) })
        ops.push({ kind: 'text', text: def.label, x: def.x + w / 2, y: centerY(def.y, h, fontSize), size: fontSize, color: C.ink3, align: 'center' })
      } else if (variant === 'primary') {
        ops.push({ kind: 'roundRect', x: def.x, y: def.y, width: w, height: h, radius: 999, color: rgba(THEME.accent) })
        ops.push({ kind: 'text', text: def.label, x: def.x + w / 2, y: centerY(def.y, h, fontSize), size: fontSize, color: C.paper, align: 'center' })
      } else if (variant === 'danger') {
        ops.push({ kind: 'roundRect', x: def.x, y: def.y, width: w, height: h, radius: 8, color: rgba(THEME.paper2) })
        ops.push({ kind: 'stroke', x: def.x, y: def.y, width: w, height: h, radius: 8, color: THEME.danger })
        ops.push({ kind: 'text', text: def.label, x: def.x + w / 2, y: centerY(def.y, h, fontSize), size: fontSize, color: C.danger, align: 'center' })
      } else {
        ops.push({ kind: 'roundRect', x: def.x, y: def.y, width: w, height: h, radius: 8, color: rgba(THEME.paper2) })
        ops.push({ kind: 'stroke', x: def.x, y: def.y, width: w, height: h, radius: 8, color: THEME.line })
        ops.push({ kind: 'text', text: def.label, x: def.x + w / 2, y: centerY(def.y, h, fontSize), size: fontSize, color: C.ink2, align: 'center' })
      }
      const r: SemanticRect = { x: def.x, y: def.y, width: w, height: h }
      reg(def.id, 'button', def.name ?? def.label, !def.disabled, r, def.disabled ? null : def.action,
        def.states ?? (def.disabled ? { disabled: true } : undefined))
      return r
    }

    // -- 段落文字(自动换行;返回占用高度) --
    const para = (text: string, x: number, w: number, by: number, opts: { size?: number; color?: string } = {}): number => {
      const size = opts.size ?? 12
      const lines = wrapText(text, w, size, measure)
      for (let i = 0; i < lines.length; i++) {
        ops.push({ kind: 'text', text: lines[i], x, y: by + i * 20, size, color: opts.color ?? C.ink2 })
      }
      return lines.length * 20
    }

    // -- 折叠面板(download/media/export 同构;旧 mo-fold 口径) --
    const panel = (opts: {
      id: string
      title: string
      job: GpuDetailJob | null
      statusText: string
      /** #t207b-fix 折叠头语义文本节点 id(旧 DOM testid;status=job tag,summary=hint)。 */
      statusId?: string
      hint: string
      open: boolean
      /** 体内容构建(卡片局部坐标:x∈[0,contentW],y=0 卡片顶);返回体内容底部 y。 */
      build: (ctx: {
        ops: SheetOp[]
        reg: typeof reg
        field: (id: string, r: SemanticRect) => void
        btn: typeof btn
        para: (text: string, x: number, w: number, by: number, opts?: { size?: number; color?: string }) => number
        radio: (id: string, label: string, checked: boolean, x: number, by: number, action: (() => void) | null) => number
        fieldBox: (id: string, x: number, by: number, w: number, h?: number) => void
        x: number
        w: number
        y: number
      }) => number
      toggle: () => void
    }): void => {
      const headH = 44
      const headY = y
      const bops: SheetOp[] = []
      const blocal: { c: Omit<Control, 'rect'>; rect: SemanticRect }[] = []
      const bfields: [string, SemanticRect][] = []
      const bodyH = opts.open
        ? opts.build({
            ops: bops,
            reg: (id, role, name, focusable, rect, action, states) => {
              blocal.push({ c: { id, role, name, focusable, region: 'dialog', action, states }, rect })
            },
            field: (id, r) => bfields.push([id, r]),
            btn: (def) => {
              const fontSize = def.fontSize ?? 12
              const w = def.w ?? Math.max(56, Math.ceil(measure(def.label, fontSize)) + 24)
              const h = 36
              const variant = def.variant ?? 'plain'
              if (def.disabled) {
                bops.push({ kind: 'roundRect', x: def.x, y: def.y, width: w, height: h, radius: variant === 'primary' ? 999 : 8, color: rgba(THEME.paper2, 110) })
                bops.push({ kind: 'text', text: def.label, x: def.x + w / 2, y: centerY(def.y, h, fontSize), size: fontSize, color: C.ink3, align: 'center' })
              } else if (variant === 'primary') {
                bops.push({ kind: 'roundRect', x: def.x, y: def.y, width: w, height: h, radius: 999, color: rgba(THEME.accent) })
                bops.push({ kind: 'text', text: def.label, x: def.x + w / 2, y: centerY(def.y, h, fontSize), size: fontSize, color: C.paper, align: 'center' })
              } else if (variant === 'danger') {
                bops.push({ kind: 'roundRect', x: def.x, y: def.y, width: w, height: h, radius: 8, color: rgba(THEME.paper2) })
                bops.push({ kind: 'stroke', x: def.x, y: def.y, width: w, height: h, radius: 8, color: THEME.danger })
                bops.push({ kind: 'text', text: def.label, x: def.x + w / 2, y: centerY(def.y, h, fontSize), size: fontSize, color: C.danger, align: 'center' })
              } else {
                bops.push({ kind: 'roundRect', x: def.x, y: def.y, width: w, height: h, radius: 8, color: rgba(THEME.paper2) })
                bops.push({ kind: 'stroke', x: def.x, y: def.y, width: w, height: h, radius: 8, color: THEME.line })
                bops.push({ kind: 'text', text: def.label, x: def.x + w / 2, y: centerY(def.y, h, fontSize), size: fontSize, color: C.ink2, align: 'center' })
              }
              const r: SemanticRect = { x: def.x, y: def.y, width: w, height: h }
              blocal.push({ c: { id: def.id, role: 'button', name: def.name ?? def.label, focusable: !def.disabled, region: 'dialog', action: def.disabled ? null : def.action, states: def.states ?? (def.disabled ? { disabled: true } : undefined) }, rect: r })
              return r
            },
            para: (text, x, w, by, popts = {}) => {
              const size = popts.size ?? 12
              const lines = wrapText(text, w, size, measure)
              for (let i = 0; i < lines.length; i++) {
                bops.push({ kind: 'text', text: lines[i], x, y: by + i * 20, size, color: popts.color ?? C.ink2 })
              }
              return lines.length * 20
            },
            radio: (id, label, checked, x, by, action) => {
              if (checked) {
                bops.push({ kind: 'roundRect', x, y: by, width: 16, height: 16, radius: 8, color: rgba(THEME.paper) })
                bops.push({ kind: 'stroke', x, y: by, width: 16, height: 16, radius: 8, color: THEME.accent })
                bops.push({ kind: 'roundRect', x: x + 4, y: by + 4, width: 8, height: 8, radius: 4, color: rgba(THEME.accent) })
              } else {
                bops.push({ kind: 'roundRect', x, y: by, width: 16, height: 16, radius: 8, color: rgba(THEME.paper) })
                bops.push({ kind: 'stroke', x, y: by, width: 16, height: 16, radius: 8, color: THEME.line })
              }
              const lw = Math.ceil(measure(label, 13))
              bops.push({ kind: 'text', text: label, x: x + 22, y: centerY(by, 16, 13), size: 13, color: C.ink })
              blocal.push({ c: { id, role: 'button', name: label, focusable: true, region: 'dialog', action, states: { checked } }, rect: { x, y: by, width: 22 + lw, height: 20 } })
              return 22 + lw
            },
            fieldBox: (id, x, by, w, h = 32) => {
              bops.push({ kind: 'roundRect', x, y: by, width: w, height: h, radius: 8, color: rgba(THEME.paper) })
              bops.push({ kind: 'stroke', x, y: by, width: w, height: h, radius: 8, color: THEME.line })
              bfields.push([id, { x, y: by, width: w, height: h }])
            },
            x: 18,
            w: contentW - 36,
            y: headH + 12,
          })
        : 0
      const cardH = headH + bodyH + (opts.open ? 14 : 0)
      // -- 卡片底 + 边框(旧 mo-fold:paper2 底 + line 边 + radius) --
      ops.push({ kind: 'roundRect', x: pad, y: headY, width: contentW, height: cardH, radius: 10, color: rgba(THEME.paper2) })
      ops.push({ kind: 'stroke', x: pad, y: headY, width: contentW, height: cardH, radius: 10, color: THEME.line })
      // -- 头部(标题 15 + tag + hint 右对齐;开则分隔线) --
      const titleW = Math.ceil(measure(opts.title, 15))
      ops.push({ kind: 'text', text: opts.title, x: pad + 18, y: headY + 13, size: 15, color: C.ink })
      let rightEdge = pad + contentW - 18
      if (opts.job) {
        const tagW = Math.ceil(measure(opts.statusText, 11)) + 16
        const tagX = pad + 18 + titleW + 8
        ops.push({ kind: 'roundRect', x: tagX, y: headY + 13, width: tagW, height: 18, radius: 999, color: rgba(THEME.accentSoft) })
        ops.push({ kind: 'text', text: opts.statusText, x: tagX + tagW / 2, y: centerY(headY + 13, 18, 11), size: 11, color: C.accent, align: 'center' })
        // #t207b-fix status tag 语义节点(旧 data-testid;role=status 非交互,矩形与绘制同源)
        // #t207b-fix2 矩形 y 与文本顶同源(drawText y=左上角,ui-text.ts:57-63)
        if (opts.statusId) reg(opts.statusId, 'status', opts.statusText, false, { x: tagX, y: centerY(headY + 13, 18, 11), width: tagW, height: 11 }, null)
        rightEdge = tagX + tagW - 8
      }
      if (opts.hint) {
        const hintMaxW = Math.max(0, rightEdge - (pad + 18 + titleW + 8))
        ops.push({ kind: 'text', text: opts.hint, x: rightEdge, y: headY + 15, size: 12, color: C.ink3, align: 'right', maxWidth: hintMaxW })
      }
      if (opts.open) {
        ops.push({ kind: 'line', x: pad + 1, y: headY + headH, width: contentW - 2, color: rgba(THEME.line) })
        for (const op of bops) ops.push({ ...op, x: op.x + pad, y: op.y + headY } as SheetOp)
      }
      // -- 折叠头 toggle(整头部;旧 <summary> 点击开合,纯本地) --
      reg(opts.id, 'button', opts.title, true, { x: pad, y: headY, width: contentW, height: headH }, opts.toggle, { expanded: opts.open })
      for (const { c, rect } of blocal) local.push({ c, rect: { x: rect.x + pad, y: rect.y + headY, width: rect.width, height: rect.height } })
      for (const [id, r] of bfields) fields.push([id, { x: r.x + pad, y: r.y + headY, width: r.width, height: r.height }])
      y += cardH + 12
    }

    // ============================ 内容构建 ============================
    // -- 操作按钮区(旧 L10278–10283;加书架/换源条件,模拟阅读/缓存恒显) --
    const closeThen = (action: GpuDetailAction): (() => void) => () => {
      this.detailFilesOpen = false
      this.detailFilesScroll = 0
      this.geomDirty = true
      this.detailAction(action)
      this.requestFrame()
    }
    let bx = pad
    const actionBtns: { id: string; label: string; disabled?: boolean; action: (() => void) | null }[] = []
    if (!book.inShelf) actionBtns.push({ id: 'files-add-shelf', label: '加入书架', action: closeThen('add-shelf') })
    if (!book.isLocal) actionBtns.push({ id: 'files-switch-source', label: '换源', action: closeThen('switch-source') })
    actionBtns.push({ id: 'files-simulate', label: '模拟阅读', action: closeThen('simulate') })
    actionBtns.push({
      id: 'files-cache', label: view.cacheBusy ? '缓存中…' : '缓存 20 章', disabled: view.cacheBusy,
      action: view.cacheBusy ? null : () => this.detailAction('cache-book'),
    })
    for (const def of actionBtns) {
      const w = Math.max(56, Math.ceil(measure(def.label, 12)) + 24)
      if (bx !== pad && bx + w > pad + contentW) {
        bx = pad
        y += 44
      }
      btn({ ...def, x: bx, y, w })
      bx += w + 8
    }
    y += 36 + 14

    // -- 离线下载面板(视图 download 存在即渲染;旧 origin!=='local' 由宿主决定) --
    const dl = view.download ?? null
    if (dl) {
      const chapterTotal = dl.summary?.total || book.chapterCount || 0
      const summaryText =
        `已下载 ${dl.summary?.downloaded ?? 0}/${chapterTotal} 章 · 占用 ${detailFormatBytes(dl.summary?.bytes ?? 0)}` +
        (dl.summary?.job ? ` · ${detailDownloadStatusText(dl.summary.job)}` : '') +
        (dl.summary?.failed ? ` · 失败 ${dl.summary.failed}` : '') +
        (dl.summary?.skipped ? ` · 跳过 ${dl.summary.skipped}` : '')
      const hint = `已下 ${dl.summary?.downloaded ?? 0} 章 · ${detailFormatBytes(dl.summary?.bytes ?? 0)}`
      // #t207b UI 态读本地镜像(旧 DOM 单 ref 语义):视图回声仅在 syncDetailFiles
      // 显式提供时更新镜像;构建读镜像,避免宿主陈旧视图字段压掉本地乐观值。
      const confirmOpen = this.detailDeleteConfirm
      const scope = this.detailDownloadScope
      const fromV = this.detailDownloadFrom
      const toV = this.detailDownloadTo
      const running = detailJobRunning(dl.job)
      const jobStatus = dl.job?.status ?? ''
      panel({
        id: 'download-panel',
        title: '离线下载',
        job: dl.job ?? null,
        statusText: detailDownloadStatusText(dl.job ?? null),
        statusId: 'download-status',
        hint,
        open: this.detailPanelOpen.download,
        toggle: () => {
          this.detailPanelOpen.download = !this.detailPanelOpen.download
          this.geomDirty = true
          this.requestFrame()
        },
        build: (ctx) => {
          const { btn: b, para: p, radio: r, field: f, fieldBox: fb, x: ix, w: iw } = ctx
          let by = ctx.y
          const sumH = p(summaryText, ix, iw, by)
          // #t207b-fix2 正文摘要段落语义节点(旧 <p class="mo-download-summary"> testid;
          // 矩形与绘制同源;仅面板展开时 build 执行=折叠不画则无节点)
          ctx.reg('download-summary', 'status', summaryText, false, { x: ix, y: by, width: iw, height: sumH }, null)
          by += sumH + 10
          // 删除两步确认(旧 deleteConfirmOpen)
          if (!confirmOpen) {
            b({
              id: 'delete-downloads', label: '删除已下载', x: ix, y: by,
              disabled: Boolean(dl.deleting) || (!dl.summary?.downloaded && !dl.summary?.job),
              action: () => {
                this.detailDeleteConfirm = true
                this.geomDirty = true
                this.detailAction('delete-downloads-open')
                this.requestFrame()
              },
            })
            by += 36 + 10
          } else {
            p('只清文字缓存，书与进度保留', ix, iw, by, { color: C.ink3 })
            by += 20 + 6
            b({
              id: 'delete-downloads-confirm', label: dl.deleting ? '删除中…' : '确认删除', x: ix, y: by,
              variant: 'danger', disabled: Boolean(dl.deleting),
              action: () => {
                this.detailAction('delete-downloads-confirm')
                this.requestFrame()
              },
            })
            b({
              id: 'delete-downloads-cancel', label: '取消', x: ix + 96, y: by, disabled: Boolean(dl.deleting),
              action: () => {
                this.detailDeleteConfirm = false
                this.geomDirty = true
                this.detailAction('delete-downloads-cancel')
                this.requestFrame()
              },
            })
            by += 36 + 10
          }
          // 范围 radio(旧无 testid,id 自定 download-scope-*)
          const scopeDefs: { id: string; label: string; value: 'rest' | 'all' | 'range' }[] = [
            { id: 'download-scope-rest', label: '从当前章到末尾', value: 'rest' },
            { id: 'download-scope-all', label: '整本', value: 'all' },
            { id: 'download-scope-range', label: '指定起止', value: 'range' },
          ]
          let rx = ix
          for (const s of scopeDefs) {
            const w = r(s.id, s.label, scope === s.value, rx, by, () => {
              this.detailDownloadScope = s.value
              this.geomDirty = true
              this.detailAction('download-scope-change', s.value)
              this.requestFrame()
            })
            if (rx !== ix && rx + w > ix + iw) {
              rx = ix
              by += 28
              r(s.id, s.label, scope === s.value, rx, by, () => {
                this.detailDownloadScope = s.value
                this.geomDirty = true
                this.detailAction('download-scope-change', s.value)
                this.requestFrame()
              })
              rx += w + 16
            } else {
              rx += w + 16
            }
          }
          by += 28
          // 指定起止:两个原生 number 字段(旧 aria-label 起始章/结束章)
          if (scope === 'range') {
            const fw = 72
            fb(DETAIL_DOWNLOAD_FROM_FIELD, ix, by, fw)
            ctx.ops.push({ kind: 'text', text: '至', x: ix + fw + 10, y: centerY(by, 32, 12), size: 12, color: C.ink2 })
            fb(DETAIL_DOWNLOAD_TO_FIELD, ix + fw + 28, by, fw)
            by += 32 + 10
          }
          // 开始下载
          b({
            id: 'download-start', label: '开始下载', x: ix, y: by, variant: 'primary',
            disabled: Boolean(dl.busy) || running,
            action: () => {
              const payload = JSON.stringify({
                scope,
                from: scope === 'range' ? fromV : null,
                to: scope === 'range' ? toV : null,
              })
              this.detailAction('download-start', payload)
              this.requestFrame()
            },
          })
          by += 36 + 10
          // 进度(job 存在)
          if (dl.job) {
            const pct = detailDownloadPercent(dl.job)
            ctx.ops.push({ kind: 'roundRect', x: ix, y: by + 4, width: iw, height: 6, radius: 3, color: rgba(THEME.line) })
            if (pct > 0) ctx.ops.push({ kind: 'roundRect', x: ix, y: by + 4, width: Math.max(6, Math.round(iw * pct / 100)), height: 6, radius: 3, color: rgba(THEME.accent) })
            by += 18
            const doneText = `已完成 ${dl.job.completed ?? 0} / ${dl.job.total ?? 0} 章`
            ctx.reg('download-done', 'status', doneText, false, { x: ix, y: by, width: Math.ceil(measure(doneText, 12)), height: 20 }, null)
            ctx.ops.push({ kind: 'text', text: doneText, x: ix, y: by, size: 12, color: C.ink2 })
            let tx = ix + Math.ceil(measure(doneText, 12)) + 12
            const rest = [`失败 ${dl.job.failed ?? 0}`, `跳过 ${dl.job.skipped ?? 0}`, detailFormatBytes(dl.job.bytes ?? 0)]
            for (const seg of rest) {
              const sw = Math.ceil(measure(seg, 12))
              if (tx + sw > ix + iw) {
                tx = ix
                by += 20
              }
              ctx.ops.push({ kind: 'text', text: seg, x: tx, y: by, size: 12, color: C.ink2 })
              tx += sw + 12
            }
            by += 20 + 6
            if (dl.job.error && dl.job.status !== 'paused') {
              by += p(dl.job.error, ix, iw, by, { color: C.ink3 }) + 10
            }
            // 控制按钮(旧 paused/queued/running/failed 条件)
            let jx = ix
            const jobBtn = (id: string, label: string, action: () => void): void => {
              b({ id, label, x: jx, y: by, disabled: Boolean(dl.busy), action })
              jx += Math.max(56, Math.ceil(measure(label, 12)) + 24) + 8
            }
            if (running) jobBtn('download-pause', '暂停', () => { this.detailAction('download-pause'); this.requestFrame() })
            if (jobStatus === 'paused') jobBtn('download-resume', '继续', () => { this.detailAction('download-resume'); this.requestFrame() })
            if (['queued', 'running', 'paused'].includes(jobStatus)) jobBtn('download-cancel', '取消', () => { this.detailAction('download-cancel'); this.requestFrame() })
            if ((dl.job.failed ?? 0) > 0 && !running) jobBtn('download-retry', '重试失败章', () => { this.detailAction('download-retry'); this.requestFrame() })
            if (jx > ix) by += 36 + 10
          }
          return by
        },
      })
    }

    // -- 离线媒体面板(视图 media.kind 存在即渲染;旧 origin!=='local' && mediaSummary?.kind) --
    const md = view.media?.kind ? view.media : null
    if (md) {
      const unit = detailMediaUnit(md.kind)
      const chapterTotal = md.summary?.total || book.chapterCount || 0
      const summaryText =
        `已离线 ${md.summary?.downloaded ?? 0}/${chapterTotal} ${unit} · 占用 ${detailFormatBytes(md.summary?.bytes ?? 0)}` +
        (md.summary?.job ? ` · ${detailDownloadStatusText(md.summary.job)}` : '') +
        (md.summary?.failed ? ` · 失败 ${md.summary.failed}` : '') +
        (md.summary?.skipped ? ` · 跳过 ${md.summary.skipped}` : '')
      const hint = `已离线 ${md.summary?.downloaded ?? 0} ${unit} · ${detailFormatBytes(md.summary?.bytes ?? 0)}`
      // #t207b 同 download:UI 态读本地镜像(视图回声经 syncDetailFiles 落镜像)。
      const confirmOpen = this.detailMediaDeleteConfirm
      const scope = this.detailMediaScope
      const fromV = this.detailMediaFrom
      const toV = this.detailMediaTo
      const running = detailJobRunning(md.job)
      const jobStatus = md.job?.status ?? ''
      panel({
        id: 'media-download-panel',
        title: '离线媒体',
        job: md.job ?? null,
        statusText: detailDownloadStatusText(md.job ?? null),
        statusId: 'media-download-status',
        hint,
        open: this.detailPanelOpen.media,
        toggle: () => {
          this.detailPanelOpen.media = !this.detailPanelOpen.media
          this.geomDirty = true
          this.requestFrame()
        },
        build: (ctx) => {
          const { btn: b, para: p, radio: r, fieldBox: fb, x: ix, w: iw } = ctx
          let by = ctx.y
          const sumH = p(summaryText, ix, iw, by)
          // #t207b-fix2 正文摘要段落语义节点(旧 <p class="mo-download-summary"> testid)
          ctx.reg('media-download-summary', 'status', summaryText, false, { x: ix, y: by, width: iw, height: sumH }, null)
          by += sumH + 10
          if (md.quotaWarning) {
            ctx.reg('media-quota-warning', 'status', md.quotaWarning, false,
              { x: ix, y: by, width: iw, height: 20 * wrapText(md.quotaWarning, iw, 12, measure).length }, null)
            by += p(md.quotaWarning, ix, iw, by, { color: C.ink3 }) + 10
          }
          // 删除两步确认(旧 mediaDeleteConfirmOpen)
          if (!confirmOpen) {
            b({
              id: 'media-delete-downloads', label: '删除离线文件', x: ix, y: by,
              disabled: Boolean(md.deleting) || (!md.summary?.downloaded && !md.summary?.job),
              action: () => {
                this.detailMediaDeleteConfirm = true
                this.geomDirty = true
                this.detailAction('media-delete-open')
                this.requestFrame()
              },
            })
            by += 36 + 10
          } else {
            p('只清媒体文件与索引，书与进度保留', ix, iw, by, { color: C.ink3 })
            by += 20 + 6
            b({
              id: 'media-delete-downloads-confirm', label: md.deleting ? '删除中…' : '确认删除', x: ix, y: by,
              variant: 'danger', disabled: Boolean(md.deleting),
              action: () => {
                this.detailAction('media-delete-confirm')
                this.requestFrame()
              },
            })
            b({
              id: 'media-delete-cancel', label: '取消', x: ix + 96, y: by, disabled: Boolean(md.deleting),
              action: () => {
                this.detailMediaDeleteConfirm = false
                this.geomDirty = true
                this.detailAction('media-delete-cancel')
                this.requestFrame()
              },
            })
            by += 36 + 10
          }
          // 范围 radio(旧 testid media-scope-*)
          const scopeDefs: { id: string; label: string; value: 'current' | 'all' | 'range' }[] = [
            { id: 'media-scope-current', label: '当前章', value: 'current' },
            { id: 'media-scope-all', label: '整本', value: 'all' },
            { id: 'media-scope-range', label: '指定起止', value: 'range' },
          ]
          let rx = ix
          for (const s of scopeDefs) {
            const act = () => {
              this.detailMediaScope = s.value
              this.geomDirty = true
              this.detailAction('media-scope-change', s.value)
              this.requestFrame()
            }
            const w = r(s.id, s.label, scope === s.value, rx, by, act)
            if (rx !== ix && rx + w > ix + iw) {
              rx = ix
              by += 28
              r(s.id, s.label, scope === s.value, rx, by, act)
              rx += w + 16
            } else {
              rx += w + 16
            }
          }
          by += 28
          if (scope === 'range') {
            const fw = 72
            fb(DETAIL_MEDIA_FROM_FIELD, ix, by, fw)
            ctx.ops.push({ kind: 'text', text: '至', x: ix + fw + 10, y: centerY(by, 32, 12), size: 12, color: C.ink2 })
            fb(DETAIL_MEDIA_TO_FIELD, ix + fw + 28, by, fw)
            by += 32 + 10
          }
          b({
            id: 'media-download-start', label: '开始离线下载', x: ix, y: by, variant: 'primary',
            disabled: Boolean(md.busy) || running,
            action: () => {
              const payload = JSON.stringify({
                scope,
                from: scope === 'range' ? fromV : null,
                to: scope === 'range' ? toV : null,
              })
              this.detailAction('media-start', payload)
              this.requestFrame()
            },
          })
          by += 36 + 10
          p('漫画按章保存整章图片；音频与视频保存当个媒体文件。HLS 会按最高码率整章下载；受版权保护（DRM）的会提示无法离线。', ix, iw, by, { color: C.ink3 })
          by += 20 * Math.max(1, wrapText('漫画按章保存整章图片；音频与视频保存当个媒体文件。HLS 会按最高码率整章下载；受版权保护（DRM）的会提示无法离线。', iw, 12, measure).length) + 10
          // 进度(job 存在)
          if (md.job) {
            const pct = detailDownloadPercent(md.job)
            ctx.ops.push({ kind: 'roundRect', x: ix, y: by + 4, width: iw, height: 6, radius: 3, color: rgba(THEME.line) })
            if (pct > 0) ctx.ops.push({ kind: 'roundRect', x: ix, y: by + 4, width: Math.max(6, Math.round(iw * pct / 100)), height: 6, radius: 3, color: rgba(THEME.accent) })
            by += 18
            const doneText = `已完成 ${md.job.completed ?? 0} / ${md.job.total ?? 0} ${unit}`
            ctx.reg('media-download-done', 'status', doneText, false, { x: ix, y: by, width: Math.ceil(measure(doneText, 12)), height: 20 }, null)
            ctx.ops.push({ kind: 'text', text: doneText, x: ix, y: by, size: 12, color: C.ink2 })
            let tx = ix + Math.ceil(measure(doneText, 12)) + 12
            const rest = [`失败 ${md.job.failed ?? 0}`, `跳过 ${md.job.skipped ?? 0}`, detailFormatBytes(md.job.bytes ?? 0)]
            for (const seg of rest) {
              const sw = Math.ceil(measure(seg, 12))
              if (tx + sw > ix + iw) {
                tx = ix
                by += 20
              }
              ctx.ops.push({ kind: 'text', text: seg, x: tx, y: by, size: 12, color: C.ink2 })
              tx += sw + 12
            }
            by += 20 + 6
            if (md.job.error && md.job.status !== 'paused') {
              ctx.reg('media-download-error', 'status', md.job.error, false,
                { x: ix, y: by, width: iw, height: 20 * wrapText(md.job.error, iw, 12, measure).length }, null)
              by += p(md.job.error, ix, iw, by, { color: C.ink3 }) + 10
            }
            let jx = ix
            const jobBtn = (id: string, label: string, action: () => void): void => {
              b({ id, label, x: jx, y: by, disabled: Boolean(md.busy), action })
              jx += Math.max(56, Math.ceil(measure(label, 12)) + 24) + 8
            }
            if (running) jobBtn('media-download-pause', '暂停', () => { this.detailAction('media-pause'); this.requestFrame() })
            if (jobStatus === 'paused') jobBtn('media-download-resume', '继续', () => { this.detailAction('media-resume'); this.requestFrame() })
            if (['queued', 'running', 'paused'].includes(jobStatus)) jobBtn('media-download-cancel', '取消', () => { this.detailAction('media-cancel'); this.requestFrame() })
            if ((md.job.failed ?? 0) > 0 && !running) jobBtn('media-download-retry', '重试失败章', () => { this.detailAction('media-retry'); this.requestFrame() })
            if (jx > ix) by += 36 + 10
          }
          return by
        },
      })
    }

    // -- 导出面板(视图 export 存在即渲染;旧 origin!=='local') --
    const ex = view.export ?? null
    if (ex) {
      const fonts = ex.fonts ?? []
      // #t207b 字体选择读本地镜像(原生 select 变更即落镜像;视图回声经 syncDetailFiles)。
      const fontId = this.detailExportFontId
      const running = detailJobRunning(ex.job)
      const jobStatus = ex.job?.status ?? ''
      const failedText = ex.job ? detailExportFailedChapters(ex.job) : ''
      panel({
        id: 'export-panel',
        title: '导出全本',
        job: ex.job ?? null,
        statusText: detailExportStatusText(ex.job ?? null),
        statusId: 'export-status',
        hint: 'TXT · EPUB · PDF，文件保留 24 小时',
        open: this.detailPanelOpen.export,
        toggle: () => {
          this.detailPanelOpen.export = !this.detailPanelOpen.export
          this.geomDirty = true
          this.requestFrame()
        },
        build: (ctx) => {
          const { btn: b, para: p, fieldBox: fb, x: ix, w: iw } = ctx
          let by = ctx.y
          p('导出 TXT、EPUB 或 PDF 全本，目录多少章都导完；生成的文件保留 24 小时。', ix, iw, by)
          by += 20 * Math.max(1, wrapText('导出 TXT、EPUB 或 PDF 全本，目录多少章都导完；生成的文件保留 24 小时。', iw, 12, measure).length) + 10
          // 字体行(旧「中文字体」+ select;select 走 NativeInputLayer)
          const labelW = Math.ceil(measure('中文字体', 12))
          ctx.ops.push({ kind: 'text', text: '中文字体', x: ix, y: centerY(by, 36, 12), size: 12, color: C.ink2 })
          const selW = Math.min(160, iw - labelW - 8)
          fb(DETAIL_EXPORT_FONT_FIELD, ix + labelW + 8, by, selW, 36)
          by += 36 + 10
          b({
            id: 'export-pdf', label: running && ex.job?.format === 'pdf' ? '导出中…' : '导出 PDF', x: ix, y: by,
            disabled: Boolean(ex.busy) || running,
            action: () => {
              const payload = JSON.stringify({ format: 'pdf', fontId })
              this.detailAction('export-start', payload)
              this.requestFrame()
            },
          })
          by += 36 + 10
          if (!fonts.length) {
            by += p('PDF 需要使用中文字体，请先在阅读设置里上传。', ix, iw, by, { color: C.ink3 }) + 10
          }
          if (ex.message) {
            ctx.reg('export-error', 'status', ex.message, false,
              { x: ix, y: by, width: iw, height: 20 * wrapText(ex.message, iw, 12, measure).length }, null)
            by += p(ex.message, ix, iw, by, { color: C.ink3 }) + 10
          }
          // 进度(job 存在;旧 export 进度无 skipped)
          if (ex.job) {
            const pct = detailExportPercent(ex.job)
            ctx.ops.push({ kind: 'roundRect', x: ix, y: by + 4, width: iw, height: 6, radius: 3, color: rgba(THEME.line) })
            if (pct > 0) ctx.ops.push({ kind: 'roundRect', x: ix, y: by + 4, width: Math.max(6, Math.round(iw * pct / 100)), height: 6, radius: 3, color: rgba(THEME.accent) })
            by += 18
            const doneText = `已完成 ${ex.job.completed ?? 0} / ${ex.job.total ?? 0} 章`
            ctx.reg('export-done', 'status', doneText, false, { x: ix, y: by, width: Math.ceil(measure(doneText, 12)), height: 20 }, null)
            ctx.ops.push({ kind: 'text', text: doneText, x: ix, y: by, size: 12, color: C.ink2 })
            let tx = ix + Math.ceil(measure(doneText, 12)) + 12
            const rest = [`失败 ${ex.job.failed ?? 0}`, detailFormatBytes(ex.job.bytes ?? 0)]
            for (const seg of rest) {
              const sw = Math.ceil(measure(seg, 12))
              if (tx + sw > ix + iw) {
                tx = ix
                by += 20
              }
              ctx.ops.push({ kind: 'text', text: seg, x: tx, y: by, size: 12, color: C.ink2 })
              tx += sw + 12
            }
            by += 20 + 6
            if (failedText) {
              const ft = `未导出章节：${failedText}`
              ctx.reg('export-failed-chapters', 'status', ft, false,
                { x: ix, y: by, width: iw, height: 20 * wrapText(ft, iw, 12, measure).length }, null)
              by += p(ft, ix, iw, by, { color: C.ink3 }) + 10
            }
            if (ex.job.error && ex.job.status !== 'paused') {
              by += p(ex.job.error, ix, iw, by, { color: C.ink3 }) + 10
            }
          }
          if (ex.webdavMessage) {
            ctx.reg('export-webdav-message', 'status', ex.webdavMessage, false,
              { x: ix, y: by, width: iw, height: 20 * wrapText(ex.webdavMessage, iw, 12, measure).length }, null)
            by += p(ex.webdavMessage, ix, iw, by, { color: C.ink3 }) + 10
          }
          // 操作按钮(旧 exportDownload/exportFailedDownload/status 条件)
          let jx = ix
          const jobBtn = (id: string, label: string, action: (() => void) | null, disabled = false): void => {
            b({ id, label, x: jx, y: by, disabled, action })
            jx += Math.max(56, Math.ceil(measure(label, 12)) + 24) + 8
          }
          if (ex.download?.url) {
            jobBtn('export-download', '下载文件', () => {
              const payload = JSON.stringify({ url: ex.download?.url ?? '', fileName: ex.download?.fileName ?? '' })
              this.detailAction('export-download', payload)
              this.requestFrame()
            })
            jobBtn('export-webdav', '上传到 WebDAV', () => {
              this.detailAction('export-webdav')
              this.requestFrame()
            }, Boolean(ex.busy))
          }
          if (ex.failedDownload?.url) {
            jobBtn('export-failed-download', '下载失败清单', () => {
              const payload = JSON.stringify({ url: ex.failedDownload?.url ?? '', fileName: ex.failedDownload?.fileName ?? '' })
              this.detailAction('export-failed-download', payload)
              this.requestFrame()
            })
          }
          if (ex.job) {
            if (['queued', 'running', 'paused'].includes(jobStatus)) {
              jobBtn('export-cancel', '取消', () => {
                this.detailAction('export-cancel')
                this.requestFrame()
              }, Boolean(ex.busy))
            }
            if (!running && jobStatus !== 'done') {
              jobBtn('export-retry', '重新导出', () => {
                const payload = JSON.stringify({ format: ex.job?.format, fontId: ex.job?.fontId ?? '' })
                this.detailAction('export-retry', payload)
                this.requestFrame()
              }, Boolean(ex.busy))
            }
          }
          if (jx > ix) by += 36 + 10
          return by
        },
      })
    }

    // ============================ 收尾(平移/裁剪/注册) ============================
    const contentH = y + 10
    const lay = detailSheetLayout({ width: layout.width, height: layout.height, contentHeight: contentH })
    this.detailFilesLayout = { panel: lay.panel, maxScroll: lay.maxScroll }
    this.detailFilesScroll = clamp(this.detailFilesScroll, 0, lay.maxScroll)
    const dx = lay.panel.x
    const dy = lay.panel.y + SHEET_HEADER_H - this.detailFilesScroll
    const visTop = lay.panel.y + SHEET_HEADER_H
    const visBottom = lay.panel.y + lay.panel.height
    for (const op of ops) this.detailFilesOps.push({ ...op, x: dx + op.x, y: dy + op.y } as SheetOp)
    // 遮罩/面板/关闭(固定坐标,先注册 → 命中优先级低)
    controls.push({
      id: 'files-mask', role: 'button', name: '关闭', focusable: false,
      rect: { x: 0, y: 0, width: layout.width, height: layout.height }, region: 'dialog',
      action: () => this.detailCloseFiles(),
    })
    controls.push({
      id: 'files-sheet', role: 'dialog', name: '文件', focusable: false,
      rect: lay.panel, region: 'dialog', action: null, states: { modal: true },
    })
    const closeW = 40
    controls.push({
      id: 'files-close', role: 'button', name: '关闭', focusable: true,
      rect: { x: lay.panel.x + lay.panel.width - 16 - closeW, y: lay.panel.y + 10, width: closeW, height: closeW },
      region: 'dialog', action: () => this.detailCloseFiles(),
    })
    // 内容控件(后注册 → 命中优先);可视区外跳过
    for (const { c, rect } of local) {
      const vr: SemanticRect = { x: dx + rect.x, y: dy + rect.y, width: rect.width, height: rect.height }
      if (vr.y + vr.height < visTop || vr.y > visBottom) continue
      controls.push({ ...c, rect: vr })
    }
    for (const [id, fr] of fields) {
      const vr: SemanticRect = { x: dx + fr.x, y: dy + fr.y, width: fr.width, height: fr.height }
      // #t207b 字段 rect 不过滤可视区(视口外也登记,E2E/宿主滚动定位用);
      // DOM 挂载在 detailFieldSpecs 按面板可视区过滤。
      this.detailFilesFieldRects[id] = vr
    }
  }

  /** #t207b 文件 sheet 绘制:遮罩 + 投影 + 面板底 + 固定头部(标题/副文案/✕/分隔线)
   *  + 内容区裁剪绘制(ops 已在 rebuildFilesSheet 平移为视口坐标,滚动经重建重译)。 */
  private drawFilesSheet(env: SceneEnv, layout: GpuAppShellLayout): void {
    const fl = this.detailFilesLayout
    if (!fl) return
    const text = this.text!
    const d = env.draw
    const p = fl.panel
    d.rect(0, 0, layout.width, layout.height, rgba(THEME.ink, 82))
    d.rect(p.x + 2, p.y + 6, p.width, p.height, rgba(THEME.ink, 46))
    d.roundRect(p.x, p.y, p.width, p.height, 16, rgba(THEME.paper), 1)
    text.drawText(env, '更多', p.x + 20, p.y + 12, 18, C.ink)
    text.drawText(env, '书籍操作、下载与导出', p.x + 20, p.y + 38, 12, C.ink3)
    const closeRect: SemanticRect = { x: p.x + p.width - 16 - 40, y: p.y + 10, width: 40, height: 40 }
    d.roundRect(closeRect.x, closeRect.y, closeRect.width, closeRect.height, 8, rgba(THEME.paper2), 1)
    text.drawText(env, '✕', closeRect.x + closeRect.width / 2, closeRect.y + 9, 14, C.ink2, { align: 'center' })
    d.line(p.x + 1, p.y + SHEET_HEADER_H, p.x + p.width - 1, p.y + SHEET_HEADER_H, 1, rgba(THEME.line), 1)
    d.pushClip(p.x + 1, p.y + SHEET_HEADER_H + 1, p.width - 2, p.height - SHEET_HEADER_H - 2)
    for (const op of this.detailFilesOps) {
      switch (op.kind) {
        case 'roundRect':
          d.roundRect(op.x, op.y, op.width, op.height, op.radius, op.color, op.alpha ?? 1)
          break
        case 'rect':
          d.rect(op.x, op.y, op.width, op.height, op.color, op.alpha ?? 1)
          break
        case 'stroke':
          this.strokeRoundRect(env, op.x, op.y, op.width, op.height, op.radius, op.color, THEME.paper2)
          break
        case 'line':
          d.line(op.x, op.y, op.x + op.width, op.y, 1, op.color, 1)
          break
        case 'text':
          text.drawText(env, op.text, op.x, op.y, op.size, op.color, {
            align: op.align ?? 'left',
            ...(op.maxWidth != null ? { maxWidth: op.maxWidth } : {}),
          })
          break
      }
    }
    d.popClip()
  }

  // ---------------------------------------------------------------------------
  // #t207d 换源/模拟阅读弹窗(旧 DOM L13515–13602 口径;全视图驱动)
  // ---------------------------------------------------------------------------

  /** 关换源弹窗(遮罩/✕/取消/Escape 同路):只上抛 close-switch;弹窗全视图驱动,
   *  无本地乐观关,宿主回声 view.switch.open=false 才消失。 */
  private detailCloseSwitch(): void {
    this.detailAction('close-switch')
  }

  /** 关模拟阅读弹窗(遮罩/✕/Escape 同路):只上抛 close-simulate(视图驱动)。 */
  private detailCloseSimulate(): void {
    this.detailAction('close-simulate')
  }

  /** 换源弹窗内滚动(滚轮/键盘);钳 [0,maxScroll]。 */
  private detailSwitchScrollBy(delta: number): void {
    const sl = this.detailSwitchLayout
    if (!sl || sl.maxScroll <= 0) return
    this.detailSwitchScroll = clamp(this.detailSwitchScroll + delta, 0, sl.maxScroll)
    this.geomDirty = true
    this.requestFrame()
  }

  /** 模拟阅读弹窗内滚动;钳 [0,maxScroll]。 */
  private detailSimulateScrollBy(delta: number): void {
    const sl = this.detailSimulateLayout
    if (!sl || sl.maxScroll <= 0) return
    this.detailSimulateScroll = clamp(this.detailSimulateScroll + delta, 0, sl.maxScroll)
    this.geomDirty = true
    this.requestFrame()
  }

  /**
   * #t207d 换源弹窗几何构建(与 rebuildFilesSheet 同构:内容坐标 → detailSheetLayout
   * 平移 → 可视区过滤注册)。旧 DOM L13531–13602 口径:loading 段 / 候选列表 + 预览栏
   * (旧双栏 → 单滚动列)+ switch-error + 部分失败文案 + 取消/确认。
   * 候选行 id=switch-candidate-${i}:旧 testid switch-candidate 随 v-for 重复,场景按行
   * 注册唯一 id(与 detail-chapter-${key} 同模式),前缀与旧 testid 一致。
   */
  private rebuildSwitchSheet(
    layout: GpuAppShellLayout,
    controls: Control[],
    measure: (t: string, s: number) => number,
    sw: GpuDetailSwitchView,
  ): void {
    const panelW = Math.min(560, Math.max(0, layout.width - 32))
    const pad = 20
    const contentW = panelW - pad * 2
    const ops: SheetOp[] = []
    const local: { c: Omit<Control, 'rect'>; rect: SemanticRect }[] = []
    let y = 0

    const reg = (
      id: string, role: SemanticRole, name: string, focusable: boolean,
      rect: SemanticRect, action: (() => void) | null, states?: SemanticStates,
    ): void => {
      local.push({ c: { id, role, name, focusable, region: 'dialog', action, states }, rect })
    }

    // -- 段落文字(自动换行;返回占用高度;默认 muted 色) --
    const para = (text: string, x: number, w: number, by: number, opts: { size?: number; color?: string } = {}): number => {
      const size = opts.size ?? 12
      const lines = wrapText(text, w, size, measure)
      for (let i = 0; i < lines.length; i++) {
        ops.push({ kind: 'text', text: lines[i], x, y: by + i * 20, size, color: opts.color ?? C.ink3 })
      }
      return lines.length * 20
    }

    if (sw.loading) {
      // 搜索中:单行 muted 文案(旧 L13541),候选列表隐藏。
      const h = para('正在搜索其他书源…', 0, contentW, y)
      reg('switch-loading', 'status', '正在搜索其他书源…', false, { x: 0, y, width: contentW, height: h }, null)
      y += h + 12
    } else {
      const candidates = sw.candidates ?? []
      if (candidates.length === 0) {
        const h = para('没有找到候选', 0, contentW, y)
        reg('switch-empty', 'status', '没有找到候选', false, { x: 0, y, width: contentW, height: h }, null)
        y += h + 12
      } else {
        const previewKey = sw.previewKey ?? ''
        for (let i = 0; i < candidates.length; i++) {
          const cand = candidates[i]
          const key = detailSwitchCandidateKey(cand)
          const selected = key !== '' && key === previewKey
          const rowH = 82
          // 行背景:选中=accent 软填充 + accent 描边(旧 .on);未选=line 描边。
          if (selected) {
            ops.push({ kind: 'roundRect', x: 0, y, width: contentW, height: rowH, radius: 10, color: rgba(THEME.accentSoft) })
            ops.push({ kind: 'stroke', x: 0, y, width: contentW, height: rowH, radius: 10, color: THEME.accent })
          } else {
            ops.push({ kind: 'stroke', x: 0, y, width: contentW, height: rowH, radius: 10, color: THEME.line })
          }
          ops.push({ kind: 'text', text: cand.name, x: 12, y: y + 6, size: 14, color: C.ink })
          ops.push({ kind: 'text', text: `${cand.author || '未知作者'} · ${cand.sourceName ?? ''}`, x: 12, y: y + 28, size: 12, color: C.ink3 })
          if (cand.latestChapter) {
            ops.push({ kind: 'text', text: `最新：${cand.latestChapter}`, x: 12, y: y + 46, size: 12, color: C.ink3 })
          }
          // 标签(同作者/可能不是同一本/N 章;旧 mo-tag soft):chip 行内排。
          const tags: string[] = []
          if (cand.sameAuthor) tags.push('同作者')
          if (cand.possiblyNotSameBook) tags.push('可能不是同一本')
          if (cand.chapterCount) tags.push(`${cand.chapterCount} 章`)
          if (tags.length > 0) {
            const tagY = cand.latestChapter ? y + 62 : y + 46
            let tagX = 12
            for (const tag of tags) {
              const tw = Math.ceil(measure(tag, 11)) + 16
              ops.push({ kind: 'roundRect', x: tagX, y: tagY, width: tw, height: 18, radius: 999, color: rgba(THEME.accentSoft) })
              ops.push({ kind: 'text', text: tag, x: tagX + tw / 2, y: tagY + 2, size: 11, color: C.ink2, align: 'center' })
              tagX += tw + 6
            }
          }
          reg(`switch-candidate-${i}`, 'button', cand.name, true, { x: 0, y, width: contentW, height: rowH },
            () => {
              this.detailAction('switch-candidate', JSON.stringify({ sourceUrl: cand.sourceUrl, bookUrl: cand.bookUrl }))
              this.requestFrame()
            },
            selected ? { checked: true } : undefined)
          y += rowH + 8
        }
      }

      // 预览栏(旧双栏右栏 → 单列置于列表下方)
      y += 8
      if (sw.previewBusy) {
        const h = para('加载预览…', 0, contentW, y)
        reg('switch-preview-busy', 'status', '加载预览…', false, { x: 0, y, width: contentW, height: h }, null)
        y += h + 12
      } else if (!sw.preview) {
        const h = para('点候选预览目标目录', 0, contentW, y)
        reg('switch-preview-hint', 'status', '点候选预览目标目录', false, { x: 0, y, width: contentW, height: h }, null)
        y += h + 12
      } else {
        const pv = sw.preview
        // h3 书名(heading)
        const titleH = para(pv.book.name, 0, contentW, y, { size: 15, color: C.ink })
        reg('switch-preview-title', 'heading', pv.book.name, false, { x: 0, y, width: contentW, height: titleH }, null)
        y += titleH + 4
        y += para(`${pv.book.author || '未知作者'} · ${pv.book.sourceName ?? ''}`, 0, contentW, y) + 2
        const cc = typeof pv.chapterCount === 'number' ? `${pv.chapterCount} 章` : ''
        y += para(`${cc} · 最新：${pv.latestChapter || '未知'}`, 0, contentW, y) + 2
        if (pv.book.intro) y += para(pv.book.intro, 0, contentW, y, { color: C.ink2 }) + 8
        // 目录预览(heading + 章节行;截 20 行,超出「…还有 N 章」)
        const tocTop = y
        y += para('目录预览', 0, contentW, y) + 4
        const chapters = pv.chapters ?? []
        const shown = chapters.slice(0, 20)
        for (let ci = 0; ci < shown.length; ci++) {
          y += para(`${ci + 1}. ${shown[ci].title}`, 8, contentW - 8, y)
        }
        if (chapters.length > 20) {
          y += para(`…还有 ${chapters.length - 20} 章`, 8, contentW - 8, y)
        }
        reg('switch-preview-toc', 'list', `目录预览（${chapters.length} 章）`, false,
          { x: 0, y: tocTop, width: contentW, height: Math.max(0, y - tocTop) }, null)
      }
    }

    // switch-error(旧 L13586 testid;整板错误文案)
    if (sw.error) {
      const h = para(sw.error, 0, contentW, y)
      reg('switch-error', 'status', sw.error, false, { x: 0, y, width: contentW, height: h }, null)
      y += h + 10
    }
    // 部分书源失败(旧 L13587)
    const errText = detailSwitchErrorText(sw.errors)
    if (errText) {
      const full = `部分书源失败：${errText}`
      const h = para(full, 0, contentW, y)
      reg('switch-partial-errors', 'status', full, false, { x: 0, y, width: contentW, height: h }, null)
      y += h + 10
    }

    // 按钮行(旧 mo-row:取消恒可点;确认 disabled=busy||!preview,文案随 busy)
    const btnH = 36
    const cancelW = Math.max(56, Math.ceil(measure('取消', 12)) + 24)
    const confirmLabel = detailSwitchConfirmLabel(Boolean(sw.busy))
    const confirmW = Math.max(72, Math.ceil(measure(confirmLabel, 12)) + 24)
    const confirmDisabled = detailSwitchConfirmDisabled(sw)
    ops.push({ kind: 'roundRect', x: 0, y, width: cancelW, height: btnH, radius: 8, color: rgba(THEME.paper2) })
    ops.push({ kind: 'stroke', x: 0, y, width: cancelW, height: btnH, radius: 8, color: THEME.line })
    ops.push({ kind: 'text', text: '取消', x: cancelW / 2, y: centerY(y, btnH, 12), size: 12, color: C.ink2, align: 'center' })
    reg('switch-cancel', 'button', '取消', true, { x: 0, y, width: cancelW, height: btnH }, () => {
      this.detailCloseSwitch()
    })
    const cx = contentW - confirmW
    if (confirmDisabled) {
      ops.push({ kind: 'roundRect', x: cx, y, width: confirmW, height: btnH, radius: 999, color: rgba(THEME.paper2, 110) })
      ops.push({ kind: 'text', text: confirmLabel, x: cx + confirmW / 2, y: centerY(y, btnH, 12), size: 12, color: C.ink3, align: 'center' })
    } else {
      ops.push({ kind: 'roundRect', x: cx, y, width: confirmW, height: btnH, radius: 999, color: rgba(THEME.accent) })
      ops.push({ kind: 'text', text: confirmLabel, x: cx + confirmW / 2, y: centerY(y, btnH, 12), size: 12, color: C.paper, align: 'center' })
    }
    reg('switch-confirm', 'button', confirmLabel, !confirmDisabled, { x: cx, y, width: confirmW, height: btnH },
      confirmDisabled ? null : () => {
        this.detailAction('switch-confirm')
        this.requestFrame()
      },
      confirmDisabled ? { disabled: true } : undefined)
    y += btnH + 10

    // ============================ 收尾(平移/裁剪/注册) ============================
    const contentH = y + 10
    const lay = detailSheetLayout({ width: layout.width, height: layout.height, contentHeight: contentH })
    this.detailSwitchLayout = { panel: lay.panel, maxScroll: lay.maxScroll }
    this.detailSwitchScroll = clamp(this.detailSwitchScroll, 0, lay.maxScroll)
    const dx = lay.panel.x
    const dy = lay.panel.y + SHEET_HEADER_H - this.detailSwitchScroll
    const visTop = lay.panel.y + SHEET_HEADER_H
    const visBottom = lay.panel.y + lay.panel.height
    for (const op of ops) this.detailSwitchOps.push({ ...op, x: dx + op.x, y: dy + op.y } as SheetOp)
    // 遮罩/面板/关闭(固定坐标,先注册 → 命中优先级低;内容控件后注册 → 命中优先)
    controls.push({
      id: 'switch-mask', role: 'button', name: '关闭', focusable: false,
      rect: { x: 0, y: 0, width: layout.width, height: layout.height }, region: 'dialog',
      action: () => this.detailCloseSwitch(),
    })
    controls.push({
      id: 'switch-panel', role: 'dialog', name: '换源', focusable: false,
      rect: lay.panel, region: 'dialog', action: null, states: { modal: true },
    })
    const closeW = 40
    controls.push({
      id: 'switch-close', role: 'button', name: '关闭', focusable: true,
      rect: { x: lay.panel.x + lay.panel.width - 16 - closeW, y: lay.panel.y + 10, width: closeW, height: closeW },
      region: 'dialog', action: () => this.detailCloseSwitch(),
    })
    for (const { c, rect } of local) {
      const vr: SemanticRect = { x: dx + rect.x, y: dy + rect.y, width: rect.width, height: rect.height }
      if (vr.y + vr.height < visTop || vr.y > visBottom) continue
      controls.push({ ...c, rect: vr })
    }
  }

  /**
   * #t207d 模拟阅读弹窗几何构建(旧 DOM L13515–13528 口径):复选框行 + 三个表单行
   * (起始日期/起始章节（0 起）/每日章节数)+ 保存(simulate-save)。字段值由视图 draft
   * 镜像驱动(detailSimulateMirror);原生 input 经 detailFieldSpecs 叠层挂载,字段 rect
   * 存 detailSimulateFieldRects(不过滤可视区,供 E2E/宿主滚动定位)。
   */
  private rebuildSimulateSheet(
    layout: GpuAppShellLayout,
    controls: Control[],
    measure: (t: string, s: number) => number,
    sim: GpuDetailSimulateView,
  ): void {
    const panelW = Math.min(560, Math.max(0, layout.width - 32))
    const pad = 20
    const contentW = panelW - pad * 2
    const ops: SheetOp[] = []
    const local: { c: Omit<Control, 'rect'>; rect: SemanticRect }[] = []
    const fields: [string, SemanticRect][] = []
    let y = 0

    const reg = (
      id: string, role: SemanticRole, name: string, focusable: boolean,
      rect: SemanticRect, action: (() => void) | null, states?: SemanticStates,
    ): void => {
      local.push({ c: { id, role, name, focusable, region: 'dialog', action, states }, rect })
    }

    const draft = normalizeSimulateDraft(sim.draft)

    // -- 复选框行(旧 label.mo-switch:checkbox + 文案;整行可点切换;
    //    checked 态视图驱动:勾选状态以视图 draft.enabled 为准,点击只上抛) --
    const cbSize = 18
    const cbY = y + 2
    const checked = draft.enabled
    if (checked) {
      ops.push({ kind: 'roundRect', x: 0, y: cbY, width: cbSize, height: cbSize, radius: 5, color: rgba(THEME.accent) })
      ops.push({ kind: 'text', text: '✓', x: cbSize / 2, y: cbY + 2, size: 12, color: C.paper, align: 'center' })
    } else {
      ops.push({ kind: 'roundRect', x: 0, y: cbY, width: cbSize, height: cbSize, radius: 5, color: rgba(THEME.paper) })
      ops.push({ kind: 'stroke', x: 0, y: cbY, width: cbSize, height: cbSize, radius: 5, color: THEME.line })
    }
    const toggleLabel = '启用模拟阅读（按日期解锁章节）'
    const labelX = cbSize + 8
    const lines = wrapText(toggleLabel, contentW - labelX, 13, measure)
    for (let i = 0; i < lines.length; i++) {
      ops.push({ kind: 'text', text: lines[i], x: labelX, y: y + i * 20, size: 13, color: C.ink2 })
    }
    const rowH = Math.max(cbSize + 4, lines.length * 20)
    reg('simulate-toggle', 'button', toggleLabel, true, { x: 0, y, width: contentW, height: rowH },
      () => {
        this.detailAction('simulate-toggle', detailSimulateTogglePayload(!checked))
        this.requestFrame()
      },
      checked ? { checked: true } : undefined)
    y += rowH + 14

    // -- 表单行(标签列 130px + 字段盒;字段盒绘底,原生 input 叠层盖值) --
    const labelW = 130
    const fieldX = labelW + 8
    const fieldW = contentW - fieldX
    const fieldH = 32
    const fieldRow = (id: string, label: string, value: string): void => {
      ops.push({ kind: 'text', text: label, x: 0, y: centerY(y, fieldH, 13), size: 13, color: C.ink2 })
      reg(`${id}-label`, 'status', label, false, { x: 0, y, width: labelW, height: fieldH }, null)
      ops.push({ kind: 'roundRect', x: fieldX, y, width: fieldW, height: fieldH, radius: 8, color: rgba(THEME.paper) })
      ops.push({ kind: 'stroke', x: fieldX, y, width: fieldW, height: fieldH, radius: 8, color: THEME.line })
      if (value) {
        ops.push({ kind: 'text', text: value, x: fieldX + 10, y: centerY(y, fieldH, 12), size: 12, color: C.ink2, maxWidth: fieldW - 20 })
      }
      fields.push([id, { x: fieldX, y, width: fieldW, height: fieldH }])
      y += fieldH + 10
    }
    fieldRow(DETAIL_SIMULATE_DATE_FIELD, '起始日期', this.detailSimulateMirror.startDate)
    fieldRow(DETAIL_SIMULATE_START_CHAPTER_FIELD, '起始章节（0 起）', this.detailSimulateMirror.startChapter)
    fieldRow(DETAIL_SIMULATE_DAILY_FIELD, '每日章节数', this.detailSimulateMirror.dailyChapters)

    // 保存(旧 simulate-save;busy 禁用)
    const busy = Boolean(sim.busy)
    const btnH = 36
    const saveW = Math.max(72, Math.ceil(measure('保存', 13)) + 24)
    if (busy) {
      ops.push({ kind: 'roundRect', x: 0, y, width: saveW, height: btnH, radius: 999, color: rgba(THEME.paper2, 110) })
      ops.push({ kind: 'text', text: '保存', x: saveW / 2, y: centerY(y, btnH, 13), size: 13, color: C.ink3, align: 'center' })
    } else {
      ops.push({ kind: 'roundRect', x: 0, y, width: saveW, height: btnH, radius: 999, color: rgba(THEME.accent) })
      ops.push({ kind: 'text', text: '保存', x: saveW / 2, y: centerY(y, btnH, 13), size: 13, color: C.paper, align: 'center' })
    }
    reg('simulate-save', 'button', '保存', !busy, { x: 0, y, width: saveW, height: btnH },
      busy ? null : () => {
        this.detailAction('simulate-save')
        this.requestFrame()
      },
      busy ? { disabled: true } : undefined)
    y += btnH + 10

    // ============================ 收尾(平移/裁剪/注册) ============================
    const contentH = y + 10
    const lay = detailSheetLayout({ width: layout.width, height: layout.height, contentHeight: contentH })
    this.detailSimulateLayout = { panel: lay.panel, maxScroll: lay.maxScroll }
    this.detailSimulateScroll = clamp(this.detailSimulateScroll, 0, lay.maxScroll)
    const dx = lay.panel.x
    const dy = lay.panel.y + SHEET_HEADER_H - this.detailSimulateScroll
    const visTop = lay.panel.y + SHEET_HEADER_H
    const visBottom = lay.panel.y + lay.panel.height
    for (const op of ops) this.detailSimulateOps.push({ ...op, x: dx + op.x, y: dy + op.y } as SheetOp)
    controls.push({
      id: 'simulate-mask', role: 'button', name: '关闭', focusable: false,
      rect: { x: 0, y: 0, width: layout.width, height: layout.height }, region: 'dialog',
      action: () => this.detailCloseSimulate(),
    })
    controls.push({
      id: 'simulate-panel', role: 'dialog', name: '模拟阅读', focusable: false,
      rect: lay.panel, region: 'dialog', action: null, states: { modal: true },
    })
    const closeW = 40
    controls.push({
      id: 'simulate-close', role: 'button', name: '关闭', focusable: true,
      rect: { x: lay.panel.x + lay.panel.width - 16 - closeW, y: lay.panel.y + 10, width: closeW, height: closeW },
      region: 'dialog', action: () => this.detailCloseSimulate(),
    })
    for (const { c, rect } of local) {
      const vr: SemanticRect = { x: dx + rect.x, y: dy + rect.y, width: rect.width, height: rect.height }
      if (vr.y + vr.height < visTop || vr.y > visBottom) continue
      controls.push({ ...c, rect: vr })
    }
    for (const [id, fr] of fields) {
      const vr: SemanticRect = { x: dx + fr.x, y: dy + fr.y, width: fr.width, height: fr.height }
      // #t207d 字段 rect 不过滤可视区(E2E/宿主滚动定位用);DOM 挂载在 detailFieldSpecs
      // 按面板可视区过滤。
      this.detailSimulateFieldRects[id] = vr
    }
  }

  /** #t207d 弹窗内容 ops 绘制(与 drawFilesSheet ops 循环同口径)。 */
  private drawSheetOps(env: SceneEnv, ops: SheetOp[]): void {
    const text = this.text!
    const d = env.draw
    for (const op of ops) {
      switch (op.kind) {
        case 'roundRect':
          d.roundRect(op.x, op.y, op.width, op.height, op.radius, op.color, op.alpha ?? 1)
          break
        case 'rect':
          d.rect(op.x, op.y, op.width, op.height, op.color, op.alpha ?? 1)
          break
        case 'stroke':
          this.strokeRoundRect(env, op.x, op.y, op.width, op.height, op.radius, op.color, THEME.paper2)
          break
        case 'line':
          d.line(op.x, op.y, op.x + op.width, op.y, 1, op.color, 1)
          break
        case 'text':
          text.drawText(env, op.text, op.x, op.y, op.size, op.color, {
            align: op.align ?? 'left',
            ...(op.maxWidth != null ? { maxWidth: op.maxWidth } : {}),
          })
          break
      }
    }
  }

  /** #t207d 换源弹窗绘制:遮罩 + 投影 + 面板底 + 固定头部(标题 + 计数 + ✕ + 分隔线)
   *  + 内容区裁剪绘制。 */
  private drawSwitchSheet(env: SceneEnv, layout: GpuAppShellLayout): void {
    const sl = this.detailSwitchLayout
    if (!sl) return
    const text = this.text!
    const d = env.draw
    const p = sl.panel
    d.rect(0, 0, layout.width, layout.height, rgba(THEME.ink, 82))
    d.rect(p.x + 2, p.y + 6, p.width, p.height, rgba(THEME.ink, 46))
    d.roundRect(p.x, p.y, p.width, p.height, 16, rgba(THEME.paper), 1)
    text.drawText(env, '换源', p.x + 20, p.y + 12, 18, C.ink)
    const sw = this.detail?.switch
    const headText = detailSwitchHeadText(Boolean(sw?.loading), (sw?.candidates ?? []).length)
    const titleW = text.measure('换源', 18)
    text.drawText(env, headText, p.x + 20 + titleW + 12, p.y + 16, 12, C.ink3)
    const closeRect: SemanticRect = { x: p.x + p.width - 16 - 40, y: p.y + 10, width: 40, height: 40 }
    d.roundRect(closeRect.x, closeRect.y, closeRect.width, closeRect.height, 8, rgba(THEME.paper2), 1)
    text.drawText(env, '✕', closeRect.x + closeRect.width / 2, closeRect.y + 9, 14, C.ink2, { align: 'center' })
    d.line(p.x + 1, p.y + SHEET_HEADER_H, p.x + p.width - 1, p.y + SHEET_HEADER_H, 1, rgba(THEME.line), 1)
    d.pushClip(p.x + 1, p.y + SHEET_HEADER_H + 1, p.width - 2, p.height - SHEET_HEADER_H - 2)
    this.drawSheetOps(env, this.detailSwitchOps)
    d.popClip()
  }

  /** #t207d 模拟阅读弹窗绘制:遮罩 + 投影 + 面板底 + 固定头部(标题 + ✕ + 分隔线)
   *  + 内容区裁剪绘制。 */
  private drawSimulateSheet(env: SceneEnv, layout: GpuAppShellLayout): void {
    const sl = this.detailSimulateLayout
    if (!sl) return
    const text = this.text!
    const d = env.draw
    const p = sl.panel
    d.rect(0, 0, layout.width, layout.height, rgba(THEME.ink, 82))
    d.rect(p.x + 2, p.y + 6, p.width, p.height, rgba(THEME.ink, 46))
    d.roundRect(p.x, p.y, p.width, p.height, 16, rgba(THEME.paper), 1)
    text.drawText(env, '模拟阅读', p.x + 20, p.y + 12, 18, C.ink)
    const closeRect: SemanticRect = { x: p.x + p.width - 16 - 40, y: p.y + 10, width: 40, height: 40 }
    d.roundRect(closeRect.x, closeRect.y, closeRect.width, closeRect.height, 8, rgba(THEME.paper2), 1)
    text.drawText(env, '✕', closeRect.x + closeRect.width / 2, closeRect.y + 9, 14, C.ink2, { align: 'center' })
    d.line(p.x + 1, p.y + SHEET_HEADER_H, p.x + p.width - 1, p.y + SHEET_HEADER_H, 1, rgba(THEME.line), 1)
    d.pushClip(p.x + 1, p.y + SHEET_HEADER_H + 1, p.width - 2, p.height - SHEET_HEADER_H - 2)
    this.drawSheetOps(env, this.detailSimulateOps)
    d.popClip()
  }

  /** #t207a 详情路由绘制(与 drawShelf 同口径:主区裁剪、文本批量、按压/焦点环)。 */
  private drawDetail(env: SceneEnv, layout: GpuAppShellLayout): void {
    const data = this.detailGeomData
    if (!data) return
    const view = this.detail
    const d = env.draw
    const text = this.text!
    const off = this.scrollOffset
    // 与 drawShelf 同口径:主区文字严格被 layout.main 裁剪。
    text.flushQuads(env)
    d.pushClip(layout.main.x, layout.main.y, layout.main.width, layout.main.height)

    const drawBtn = (
      r: SemanticRect,
      label: string,
      opts: { stroke?: UiRgb; color?: string; fontSize?: number; disabled?: boolean } = {},
    ): void => {
      const fontSize = opts.fontSize ?? 13
      const y0 = r.y - off
      if (opts.disabled) {
        d.roundRect(r.x, y0, r.width, r.height, 10, rgba(THEME.paper2, 110), 1)
        text.drawText(env, label, r.x + r.width / 2, centerY(y0, r.height, fontSize), fontSize, C.ink3, { align: 'center' })
        return
      }
      d.roundRect(r.x, y0, r.width, r.height, 10, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, r.x, y0, r.width, r.height, 10, opts.stroke ?? THEME.line, THEME.paper2)
      text.drawText(env, label, r.x + r.width / 2, centerY(y0, r.height, fontSize), fontSize, opts.color ?? C.ink2, { align: 'center' })
    }
    const drawPrimary = (r: SemanticRect, label: string, opts: { disabled?: boolean; fontSize?: number } = {}): void => {
      const fontSize = opts.fontSize ?? 13
      const y0 = r.y - off
      if (opts.disabled) {
        d.roundRect(r.x, y0, r.width, r.height, 999, rgba(THEME.paper2, 110), 1)
        text.drawText(env, label, r.x + r.width / 2, centerY(y0, r.height, fontSize), fontSize, C.ink3, { align: 'center' })
        return
      }
      d.roundRect(r.x, y0, r.width, r.height, 999, rgba(THEME.accent), 1)
      text.drawText(env, label, r.x + r.width / 2, centerY(y0, r.height, fontSize), fontSize, C.paper, { align: 'center' })
    }
    const drawFieldBg = (fr: SemanticRect): void => {
      const fy = fr.y - off
      d.roundRect(fr.x, fy, fr.width, fr.height, 8, rgba(THEME.paper), 1)
      this.strokeRoundRect(env, fr.x, fy, fr.width, fr.height, 8, THEME.line, THEME.paper)
    }

    // -- 状态卡(loading 骨架 / empty / error) --
    const st = data.state
    if (st) {
      const cy = st.card.y - off
      d.rect(st.card.x + 1, cy + 3, st.card.width, st.card.height, rgba(THEME.ink, 26))
      d.roundRect(st.card.x, cy, st.card.width, st.card.height, 12, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, st.card.x, cy, st.card.width, st.card.height, 12, st.kind === 'error' ? THEME.danger : THEME.line, THEME.paper2)
      if (st.kind === 'loading') {
        for (const s of st.skeleton) {
          d.roundRect(s.x, s.y - off, s.width, s.height, 7, rgba(THEME.line, 170), 1)
        }
        text.drawText(env, '详情加载中…', st.card.x + st.card.width / 2, cy + st.card.height - 30, 12.5, C.ink3, { align: 'center' })
      } else {
        if (st.title) {
          const titleText = st.kind === 'error' ? view?.error?.trim() || '详情加载失败' : '暂无详情'
          text.drawText(env, titleText, st.title.x + st.title.width / 2, st.title.y - off, st.kind === 'error' ? 15 : 18, st.kind === 'error' ? C.danger : C.ink, { align: 'center', maxWidth: st.title.width, weight: 600 })
        }
        if (st.body && st.kind === 'empty') {
          text.drawText(env, '该书籍暂无详情信息', st.body.x + st.body.width / 2, st.body.y - off, 12.5, C.ink2, { align: 'center', maxWidth: st.body.width })
        }
        if (st.action) {
          drawPrimary(st.action, '重试', { disabled: this.detailBusy('retry-detail') })
        }
      }
    }

    // -- hero --
    const hero = data.hero
    const book = hero ? view?.book ?? null : null
    if (hero && book) {
      this.drawShelfCover(env, `detail:${book.id || book.name}`, book.name, book.coverUrl, { ...hero.cover, y: hero.cover.y - off }, Math.round(hero.cover.width * 0.26))
      text.drawText(env, book.name, hero.name.x, hero.name.y - off, hero.nameFont, C.ink, { maxWidth: hero.name.width, weight: 600 })
      const m1 = detailMeta1Label(book)
      text.drawText(env, m1, hero.meta1.x, hero.meta1.y - off, 12.5, C.ink2, { maxWidth: hero.meta1.width })
      if (book.rating) {
        const m1w = text.measure(m1, 12.5)
        text.drawText(env, ` · ${book.rating}`, hero.meta1.x + m1w, hero.meta1.y - off, 12.5, C.accent, { maxWidth: Math.max(0, hero.meta1.width - m1w) })
      }
      text.drawText(env, detailMeta2Label(book), hero.meta2.x, hero.meta2.y - off, 12, C.ink3, { maxWidth: hero.meta2.width })
      for (const p of hero.pills) {
        d.roundRect(p.rect.x, p.rect.y - off, p.rect.width, p.rect.height, 999, rgba(THEME.accentSoft), 1)
        // 盒宽已按文本 sizing(ceil(measure)+16);maxWidth 取整盒宽——留 8 会小于省略号宽(≈11),
        // 末字必被裁并补「…」(t207a 复核 blocking)。
        text.drawText(env, p.text, p.rect.x + p.rect.width / 2, centerY(p.rect.y - off, p.rect.height, 11), 11, C.accent, { align: 'center', maxWidth: p.rect.width })
      }
      if (hero.readtime) {
        const rt = detailReadtimeLabel(book)
        if (rt) text.drawText(env, rt, hero.readtime.x, hero.readtime.y - off, 11.5, C.ink3, { maxWidth: hero.readtime.width })
      }
      for (const a of hero.actions) {
        if (a.id === 'detail-more') drawBtn(a.rect, a.label, { color: C.ink })
        else if (a.primary) drawPrimary(a.rect, a.label, { disabled: a.disabled })
        else drawBtn(a.rect, a.label, { disabled: a.disabled })
      }
      if (hero.simulate) {
        const label = `模拟至 ${book.simulatedChapters ?? 0} 章`
        d.roundRect(hero.simulate.x, hero.simulate.y - off, hero.simulate.width, hero.simulate.height, 999, rgba(THEME.accentSoft), 1)
        // 同 pill:盒宽按文本 sizing,maxWidth 取整盒宽,避免省略号判据裁掉末字。
        text.drawText(env, label, hero.simulate.x + hero.simulate.width / 2, centerY(hero.simulate.y - off, hero.simulate.height, 11), 11, C.accent, { align: 'center', maxWidth: hero.simulate.width })
      }
      if (hero.progress) {
        const pct = typeof book.progress?.percent === 'number' ? clamp(book.progress.percent, 0, 100) : 0
        const bar = hero.progress.bar
        d.roundRect(bar.x, bar.y - off, bar.width, bar.height, 999, rgba(THEME.line, 170), 1)
        if (pct > 0) d.roundRect(bar.x, bar.y - off, Math.max(5, (bar.width * pct) / 100), bar.height, 999, rgba(THEME.accent), 1)
        const ptext = detailProgressText(book)
        if (hero.progress.text && ptext) text.drawText(env, ptext, hero.progress.text.x, hero.progress.text.y - off, 11.5, C.ink2, { maxWidth: hero.progress.text.width })
      }
    }

    // -- 简介 --
    // -- 旧版 PDF 重导入提示(hero 之后、简介之前) --
    if (data.pdfHint) {
      const lines = wrapText(data.pdfHint.text, data.pdfHint.rect.width, 13, (t, s) => text.measure(t, s))
      for (let i = 0; i < lines.length; i++) {
        text.drawText(env, lines[i], data.pdfHint.rect.x, data.pdfHint.rect.y - off + i * 20, 13, C.ink3, { maxWidth: data.pdfHint.rect.width })
      }
    }
    if (data.intro) {
      const it = data.intro
      drawBtn(it.toggle, `简介${it.open ? ' ▲' : ' ▼'}`, { color: C.ink })
      if (it.open && it.textRect && book?.intro) {
        const lines = wrapText(book.intro.trim(), it.textRect.width, 13, (t, s) => text.measure(t, s))
        for (let i = 0; i < lines.length; i++) {
          text.drawText(env, lines[i], it.textRect.x, it.textRect.y - off + i * 20, 13, C.ink2, { maxWidth: it.textRect.width })
        }
      }
    }

    // -- 目录块 --
    const toc = data.toc
    if (toc) {
      text.drawText(env, '目录', toc.heading.x, toc.heading.y - off, 16, C.ink, { weight: 600 })
      if (toc.meta && toc.metaText) {
        text.drawText(env, toc.metaText, toc.meta.x + toc.meta.width, toc.meta.y - off, 12, C.ink3, { align: 'right' })
      }
      drawFieldBg(toc.smart)
      for (const r of toc.rows) {
        if (r.isVolume) {
          text.drawText(env, r.title, r.rect.x + 4, r.rect.y - off + 4, 12, C.ink3, { maxWidth: r.rect.width - 8 })
        } else if (r.current) {
          d.roundRect(r.rect.x, r.rect.y - off, r.rect.width, r.rect.height, 8, rgba(THEME.accentSoft), 1)
          const capW = 40
          const capX = r.rect.x + r.rect.width - capW - 10
          const capY = r.rect.y - off + (r.rect.height - 20) / 2
          d.roundRect(capX, capY, capW, 20, 999, rgba(THEME.accent), 1)
          text.drawText(env, '当前', capX + capW / 2, centerY(capY, 20, 11), 11, C.paper, { align: 'center' })
          text.drawText(env, r.title, r.rect.x + 12, centerY(r.rect.y - off, r.rect.height, 13), 13, C.accent, { maxWidth: r.rect.width - capW - 34 })
        } else {
          text.drawText(env, r.title, r.rect.x + 12, centerY(r.rect.y - off, r.rect.height, 13), 13, C.ink2, { maxWidth: r.rect.width - 24 })
        }
      }
      if (toc.loading) {
        text.drawText(env, '目录加载中…', toc.loading.x + toc.loading.width / 2, centerY(toc.loading.y - off, toc.loading.height, 12.5), 12.5, C.ink3, { align: 'center' })
      }
      if (toc.error) {
        const e = toc.error
        const ey = e.card.y - off
        d.rect(e.card.x + 1, ey + 3, e.card.width, e.card.height, rgba(THEME.ink, 26))
        d.roundRect(e.card.x, ey, e.card.width, e.card.height, 12, rgba(THEME.paper2), 1)
        this.strokeRoundRect(env, e.card.x, ey, e.card.width, e.card.height, 12, THEME.danger, THEME.paper2)
        text.drawText(env, '本章暂不可读', e.title.x + e.title.width / 2, e.title.y - off, 15, C.danger, { align: 'center', maxWidth: e.title.width })
        drawBtn(e.retry, e.retryLabel, { disabled: this.detailBusy('retry-chapters') })
      }
      if (toc.expand && toc.expandLabel) drawBtn(toc.expand, toc.expandLabel)
      if (toc.more && toc.moreLabel) drawBtn(toc.more, toc.moreLabel)
    }

    // -- 底栏 dock --
    if (data.dock && book) {
      const dc = data.dock
      const dy = dc.container.y - off
      d.roundRect(dc.container.x, dy, dc.container.width, dc.container.height, 12, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, dc.container.x, dy, dc.container.width, dc.container.height, 12, THEME.line, THEME.paper2)
      const maxTextW = Math.max(0, dc.container.width - 32 - dc.read.width - 12)
      text.drawText(env, book.name, dc.container.x + 16, dy + 14, 14, C.ink, { maxWidth: maxTextW })
      text.drawText(env, detailDockLabel(book), dc.container.x + 16, dy + 37, 11.5, C.ink2, { maxWidth: maxTextW })
      drawPrimary(dc.read, detailReadStartLabel(book), { disabled: this.detailBusy('read-start'), fontSize: 14 })
    }

    // -- 「更多」菜单(最上层;scrim 无,点外关闭在 onInput 守卫) --
    const menu = data.menu
    if (menu) {
      const mp = menu.panel
      const mpy = mp.y - off
      d.rect(mp.x + 1, mpy + 3, mp.width, mp.height, rgba(THEME.ink, 26))
      d.roundRect(mp.x, mpy, mp.width, mp.height, 10, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, mp.x, mpy, mp.width, mp.height, 10, THEME.line, THEME.paper2)
      for (const it of menu.items) drawBtn(it.rect, it.label, { color: C.ink, disabled: it.disabled })
    }
    this.drawPressedAndRing(env, 'home')
    text.flushQuads(env)
    d.popClip()
  }

  /**
   * #t208a 搜索页绘制(与 drawDetail 同口径:正文文字一律严格裁剪到 layout.main)。
   * 原生 input/select 让出字段区(不画底);清空钮/精确 checkbox/状态面板/失败区画在 canvas。
   */
  private drawSearch(env: SceneEnv, layout: GpuAppShellLayout): void {
    const data = this.searchGeomData
    if (!data) return
    const d = env.draw
    const text = this.text!
    const off = this.scrollOffset
    text.flushQuads(env)
    d.pushClip(layout.main.x, layout.main.y, layout.main.width, layout.main.height)

    const drawBtn = (
      r: SemanticRect,
      label: string,
      opts: { stroke?: UiRgb; color?: string; fontSize?: number; disabled?: boolean } = {},
    ): void => {
      const fontSize = opts.fontSize ?? 13
      const y0 = r.y - off
      if (opts.disabled) {
        d.roundRect(r.x, y0, r.width, r.height, 10, rgba(THEME.paper2, 110), 1)
        text.drawText(env, label, r.x + r.width / 2, centerY(y0, r.height, fontSize), fontSize, C.ink3, { align: 'center' })
        return
      }
      d.roundRect(r.x, y0, r.width, r.height, 10, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, r.x, y0, r.width, r.height, 10, opts.stroke ?? THEME.line, THEME.paper2)
      text.drawText(env, label, r.x + r.width / 2, centerY(y0, r.height, fontSize), fontSize, opts.color ?? C.ink2, { align: 'center' })
    }
    const drawPrimary = (r: SemanticRect, label: string, opts: { disabled?: boolean; fontSize?: number } = {}): void => {
      const fontSize = opts.fontSize ?? 14
      const y0 = r.y - off
      if (opts.disabled) {
        d.roundRect(r.x, y0, r.width, r.height, 999, rgba(THEME.paper2, 110), 1)
        text.drawText(env, label, r.x + r.width / 2, centerY(y0, r.height, fontSize), fontSize, C.ink3, { align: 'center' })
        return
      }
      d.roundRect(r.x, y0, r.width, r.height, 999, rgba(THEME.accent), 1)
      text.drawText(env, label, r.x + r.width / 2, centerY(y0, r.height, fontSize), fontSize, C.paper, { align: 'center' })
    }

    // -- 标题区(语义节点由 buildDesiredNodes 挂 searchHeadingNodes,减 off) --
    text.drawText(env, '找一本书', data.heading.x, centerY(data.heading.y - off, data.heading.height, 22), 22, C.ink, { weight: 600 })
    text.drawText(env, data.subtitle, data.subtitleRect.x, centerY(data.subtitleRect.y - off, data.subtitleRect.height, 13), 13, C.ink3)

    // -- 提交钮(主按钮)+ 清空钮(仅 key 非空;✕ 两线交叉) --
    drawPrimary(data.submit, data.submitLabel, { disabled: data.submitDisabled, fontSize: 14 })
    if (data.clear) {
      const c = data.clear
      const cy0 = c.y - off
      d.roundRect(c.x, cy0, c.width, c.height, 8, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, c.x, cy0, c.width, c.height, 8, THEME.line, THEME.paper2)
      const ccx = c.x + c.width / 2
      const ccy = cy0 + c.height / 2
      d.line(ccx - 6, ccy - 6, ccx + 6, ccy + 6, 2, rgba(THEME.ink2), 1)
      d.line(ccx + 6, ccy - 6, ccx - 6, ccy + 6, 2, rgba(THEME.ink2), 1)
    }

    // -- 选项行:精确书名 checkbox(canvas 画;范围 select 原生叠加不画底) --
    const ex = data.exact
    const exY = ex.y - off
    d.roundRect(ex.x, exY, ex.width, ex.height, 5, rgba(THEME.paper2), 1)
    this.strokeRoundRect(env, ex.x, exY, ex.width, ex.height, 5, THEME.line, THEME.paper2)
    if (this.search?.exact) {
      d.line(ex.x + 5, exY + 11, ex.x + 9, exY + 16, 2, rgba(THEME.accent), 1)
      d.line(ex.x + 9, exY + 16, ex.x + 17, exY + 6, 2, rgba(THEME.accent), 1)
    }
    text.drawText(env, '精确书名', ex.x + ex.width + 8, centerY(exY, ex.height, 13), 13, C.ink2)
    if (data.cancel) drawBtn(data.cancel, '取消')

    // -- 进度行 --
    if (data.progressText && data.progressRect) {
      text.drawText(env, data.progressText, data.progressRect.x, centerY(data.progressRect.y - off, data.progressRect.height, 12.5), 12.5, C.ink3)
    }

    // -- 最近搜索 chips --
    if (data.historyKicker) {
      text.drawText(env, '最近搜索', data.historyKicker.x, centerY(data.historyKicker.y - off, data.historyKicker.height, 12), 12, C.ink3)
    }
    for (const h of data.history) {
      const hy = h.rect.y - off
      d.roundRect(h.rect.x, hy, h.rect.width, h.rect.height, 999, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, h.rect.x, hy, h.rect.width, h.rect.height, 999, THEME.line, THEME.paper2)
      text.drawText(env, h.text, h.rect.x + h.rect.width / 2, centerY(hy, h.rect.height, 13), 13, C.ink2, { align: 'center' })
    }

    // -- 落地引导 --
    if (data.landing) {
      const landing = data.landing
      const lines = wrapText(landing.text, landing.textRect.width, 13, (t, s) => text.measure(t, s))
      lines.forEach((ln, i) => {
        text.drawText(env, ln, landing.textRect.x, landing.textRect.y - off + 10 + i * 20, 13, C.ink2)
      })
      drawBtn(landing.explore, '按分类逛逛')
      drawBtn(landing.sources, '管理书源')
    }

    // -- 结果列表(封面走 drawShelfCover 缓存;行按钮语义由 controls 承载) --
    if (data.resultsHeading) {
      text.drawText(env, '搜索结果', data.resultsHeading.heading.x, centerY(data.resultsHeading.heading.y - off, data.resultsHeading.heading.height, 16), 16, C.ink)
      text.drawText(env, data.resultsHeading.countText, data.resultsHeading.countRect.x, centerY(data.resultsHeading.countRect.y - off, data.resultsHeading.countRect.height, 12), 12, C.ink3)
    }
    for (let i = 0; i < data.results.length; i++) {
      const row = data.results[i]
      const ry = row.rect.y - off
      d.roundRect(row.rect.x, ry, row.rect.width, row.rect.height, 10, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, row.rect.x, ry, row.rect.width, row.rect.height, 10, THEME.line, THEME.paper2)
      const book = row.book
      this.drawShelfCover(env, `search-book-${i}`, book?.name || '书', book?.coverUrl, row.cover, 20)
      const textCY = ry + row.rect.height / 2
      text.drawText(env, book?.name || '书', row.textX, textCY - 24, 15, C.ink, { maxWidth: row.textWidth })
      text.drawText(env, searchBookMeta2(book), row.textX, textCY, 12.5, C.ink3, { maxWidth: row.textWidth })
      const srcLabel = searchBookSourceLabel(book)
      if (srcLabel) text.drawText(env, srcLabel, row.textX, textCY + 22, 12, C.ink3, { maxWidth: row.textWidth })
      // #t208a-fix:右指箭头(旧 DOM ›;原先画成左指 ‹)。
      const ax = row.rect.x + row.rect.width - 22
      d.line(ax - 4, textCY - 7, ax + 3, textCY, 2, rgba(THEME.ink3), 1)
      d.line(ax + 3, textCY, ax - 4, textCY + 7, 2, rgba(THEME.ink3), 1)
    }

    // -- 状态面板(failure/allFailed/empty 互斥;动作钮走 drawBtn) --
    if (data.state) {
      const st = data.state
      const cy0 = st.card.y - off
      const danger = st.kind !== 'empty'
      d.roundRect(st.card.x, cy0, st.card.width, st.card.height, 12, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, st.card.x, cy0, st.card.width, st.card.height, 12, danger ? THEME.danger : THEME.line, THEME.paper2)
      const badge = { x: st.card.x + 20, y: cy0 + 16, width: 32, height: 32 }
      d.roundRect(badge.x, badge.y, badge.width, badge.height, 999, rgba(danger ? THEME.danger : THEME.accentSoft), 1)
      text.drawText(env, danger ? '!' : '寻', badge.x + 16, centerY(badge.y, badge.height, 16), 16, danger ? C.paper : C.accent, { align: 'center' })
      text.drawText(env, st.title, st.titleRect.x, centerY(st.titleRect.y - off, st.titleRect.height, 16), 16, danger ? C.danger : C.ink)
      const lines = wrapText(st.message, st.messageRect.width, 13, (t, s) => text.measure(t, s))
      lines.forEach((ln, i) => {
        text.drawText(env, ln, st.messageRect.x, st.messageRect.y - off + 10 + i * 20, 13, C.ink2)
      })
      drawBtn(st.action, st.actionLabel, {
        disabled: st.actionDisabled,
        stroke: danger ? THEME.danger : undefined,
        color: danger ? C.danger : undefined,
      })
    }

    // -- 失败源/跳过源区 --
    const f = data.failures
    if (f) {
      if (f.countText && f.countRect) {
        text.drawText(env, f.countText, f.countRect.x, centerY(f.countRect.y - off, f.countRect.height, 13), 13, C.danger)
      }
      if (f.toggle) drawBtn(f.toggle, f.toggleLabel, { fontSize: 12 })
      if (f.retry) drawBtn(f.retry, '重试失败源', { fontSize: 12 })
      if (f.listRect) {
        d.roundRect(f.listRect.x, f.listRect.y - off, f.listRect.width, f.listRect.height, 8, rgba(THEME.ink, 10), 1)
        for (const it of f.items) {
          text.drawText(env, it.text, it.rect.x, centerY(it.rect.y - off, it.rect.height, 12.5), 12.5, C.ink2, { maxWidth: it.rect.width })
        }
      }
      if (f.skippedText && f.skippedRect) {
        const skippedText = f.skippedText
        const skippedRect = f.skippedRect
        const lines = wrapText(skippedText, skippedRect.width, 12.5, (t, s) => text.measure(t, s))
        lines.forEach((ln, i) => {
          text.drawText(env, ln, skippedRect.x, skippedRect.y - off + 9 + i * 18, 12.5, C.ink3)
        })
      }
    }

    this.drawPressedAndRing(env, 'home')
    text.flushQuads(env)
    d.popClip()
  }

  /** #t208b 语义绘制:发现场景(GPU 绘制;原生 input 由绑定层叠加不画底)。 */
  private drawExplore(env: SceneEnv, layout: GpuAppShellLayout): void {
    const data = this.exploreGeomData
    if (!data) return
    const d = env.draw
    const text = this.text!
    const off = this.scrollOffset
    text.flushQuads(env)
    d.pushClip(layout.main.x, layout.main.y, layout.main.width, layout.main.height)

    const drawBtn = (
      r: SemanticRect,
      label: string,
      opts: { stroke?: UiRgb; color?: string; fontSize?: number; disabled?: boolean } = {},
    ): void => {
      const fontSize = opts.fontSize ?? 13
      const y0 = r.y - off
      if (opts.disabled) {
        d.roundRect(r.x, y0, r.width, r.height, 10, rgba(THEME.paper2, 110), 1)
        text.drawText(env, label, r.x + r.width / 2, centerY(y0, r.height, fontSize), fontSize, C.ink3, { align: 'center' })
        return
      }
      d.roundRect(r.x, y0, r.width, r.height, 10, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, r.x, y0, r.width, r.height, 10, opts.stroke ?? THEME.line, THEME.paper2)
      text.drawText(env, label, r.x + r.width / 2, centerY(y0, r.height, fontSize), fontSize, opts.color ?? C.ink2, { align: 'center' })
    }

    /** 面板绘制(StatePanel 口径;kind 决定 danger 描边与徽标字)。 */
    const drawPanel = (
      panel: ExplorePanelGeom,
      kind: 'error' | 'status',
      badgeGlyph: string,
    ): void => {
      const cy0 = panel.card.y - off
      const danger = kind === 'error'
      d.roundRect(panel.card.x, cy0, panel.card.width, panel.card.height, 12, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, panel.card.x, cy0, panel.card.width, panel.card.height, 12, danger ? THEME.danger : THEME.line, THEME.paper2)
      const badge = { x: panel.card.x + 20, y: cy0 + 16, width: 32, height: 32 }
      d.roundRect(badge.x, badge.y, badge.width, badge.height, 999, rgba(danger ? THEME.danger : THEME.accentSoft), 1)
      text.drawText(env, badgeGlyph, badge.x + 16, centerY(badge.y, badge.height, 16), 16, danger ? C.paper : C.accent, { align: 'center' })
      text.drawText(env, panel.title, panel.titleRect.x, centerY(panel.titleRect.y - off, panel.titleRect.height, 16), 16, danger ? C.danger : C.ink)
      const msg = panel.message
      const lines = wrapText(msg, panel.messageRect.width, 13, (t, s) => text.measure(t, s))
      lines.forEach((ln, i) => {
        text.drawText(env, ln, panel.messageRect.x, panel.messageRect.y - off + 10 + i * 20, 13, C.ink2)
      })
      if (panel.actionLabel) {
        drawBtn(panel.action, panel.actionLabel, {
          disabled: panel.actionDisabled,
          stroke: danger ? THEME.danger : undefined,
          color: danger ? C.danger : undefined,
        })
      }
    }

    // -- 页头:h2 + 刷新钮 + 副标 --
    text.drawText(env, '按分类找书', data.heading.x, centerY(data.heading.y - off, data.heading.height, 22), 22, C.ink, { weight: 600 })
    text.drawText(env, data.subtitle, data.subtitleRect.x, centerY(data.subtitleRect.y - off, data.subtitleRect.height, 13), 13, C.ink3)
    drawBtn(data.refresh.rect, data.refresh.label, { disabled: data.refresh.disabled })

    // -- 链 A:有源加载失败 --
    if (data.loadError) drawPanel(data.loadError, 'error', '!')
    // -- 链 B①:分类加载中 --
    if (data.loadingCategories) {
      text.drawText(env, data.loadingCategories.text, data.loadingCategories.rect.x, centerY(data.loadingCategories.rect.y - off, data.loadingCategories.rect.height, 13), 13, C.ink3)
    }
    // -- 链 B②:无源加载失败 --
    if (data.loadErrorEmpty) drawPanel(data.loadErrorEmpty, 'error', '!')
    // -- 链 B③:无可发现源(去书源 + 重新检查) --
    if (data.noSources) {
      const ns = data.noSources
      const cy0 = ns.card.y - off
      d.roundRect(ns.card.x, cy0, ns.card.width, ns.card.height, 12, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, ns.card.x, cy0, ns.card.width, ns.card.height, 12, THEME.line, THEME.paper2)
      const badge = { x: ns.card.x + 20, y: cy0 + 16, width: 32, height: 32 }
      d.roundRect(badge.x, badge.y, badge.width, badge.height, 999, rgba(THEME.accentSoft), 1)
      text.drawText(env, '寻', badge.x + 16, centerY(badge.y, badge.height, 16), 16, C.accent, { align: 'center' })
      text.drawText(env, '还没有可发现的源', ns.titleRect.x, centerY(ns.titleRect.y - off, ns.titleRect.height, 16), 16, C.ink)
      const lines = wrapText(EXPLORE_EMPTY_MESSAGE, ns.messageRect.width, 13, (t, s) => text.measure(t, s))
      lines.forEach((ln, i) => {
        text.drawText(env, ln, ns.messageRect.x, ns.messageRect.y - off + 10 + i * 20, 13, C.ink2)
      })
      drawBtn(ns.goto, '去书源')
      drawBtn(ns.retry, ns.retryLabel, { disabled: ns.retryDisabled })
    }
    // -- 链 B④:源列表(工具行文字 + sections 卡片;input 原生叠加) --
    if (data.list) {
      const l = data.list
      text.drawText(env, l.countText, l.countRect.x, centerY(l.countRect.y - off, l.countRect.height, 13), 13, C.ink3)
      for (const sec of l.sections) {
        text.drawText(env, sec.titleText, sec.titleRect.x, centerY(sec.titleRect.y - off, sec.titleRect.height, 16), 16, C.ink)
        text.drawText(env, sec.countText, sec.countRect.x, centerY(sec.countRect.y - off, sec.countRect.height, 13), 13, C.ink3)
        for (const card of sec.cards) {
          const cy = card.card.y - off
          d.roundRect(card.card.x, cy, card.card.width, card.card.height, 10, rgba(THEME.paper2), 1)
          this.strokeRoundRect(env, card.card.x, cy, card.card.width, card.card.height, 10, THEME.line, THEME.paper2)
          text.drawText(env, card.nameText, card.nameRect.x, centerY(card.nameRect.y - off, card.nameRect.height, 15), 15, C.ink, { maxWidth: card.nameRect.width })
          text.drawText(env, card.groupText, card.groupRect.x, centerY(card.groupRect.y - off, card.groupRect.height, 12.5), 12.5, C.ink3, { maxWidth: card.groupRect.width })
          text.drawText(env, card.countText, card.countRect.x, centerY(card.countRect.y - off, card.countRect.height, 12.5), 12.5, C.ink3, { align: 'right' })
          if (card.errorText && card.errorRect) {
            const lines = wrapText(card.errorText, card.errorRect.width, 13, (t, s) => text.measure(t, s))
            lines.forEach((ln, i) => {
              text.drawText(env, ln, card.errorRect!.x, card.errorRect!.y - off + i * 18, 13, C.danger)
            })
          } else if (card.noCategoryText && card.noCategoryRect) {
            text.drawText(env, card.noCategoryText, card.noCategoryRect.x, centerY(card.noCategoryRect.y - off, card.noCategoryRect.height, 13), 13, C.ink3)
          } else {
            for (const chip of card.chips) {
              const y0 = chip.rect.y - off
              const on = chip.active
              d.roundRect(chip.rect.x, y0, chip.rect.width, chip.rect.height, 999, rgba(on ? THEME.accentSoft : THEME.paper2), 1)
              this.strokeRoundRect(env, chip.rect.x, y0, chip.rect.width, chip.rect.height, 999, on ? THEME.accent : THEME.line, on ? THEME.accentSoft : THEME.paper2)
              text.drawText(env, chip.text, chip.rect.x + chip.rect.width / 2, centerY(y0, chip.rect.height, 13), 13, on ? C.accent : C.ink2, { align: 'center', maxWidth: Math.max(13, chip.rect.width - 24) })
            }
            if (card.more) {
              const y0 = card.more.rect.y - off
              d.roundRect(card.more.rect.x, y0, card.more.rect.width, card.more.rect.height, 999, rgba(THEME.paper2), 1)
              this.strokeRoundRect(env, card.more.rect.x, y0, card.more.rect.width, card.more.rect.height, 999, THEME.line, THEME.paper2)
              text.drawText(env, card.more.label, card.more.rect.x + card.more.rect.width / 2, centerY(y0, card.more.rect.height, 13), 13, C.ink2, { align: 'center', maxWidth: Math.max(13, card.more.rect.width - 24) })
            }
          }
        }
      }
    }
    // -- 链 B④ 筛选空态 --
    if (data.filterEmpty) {
      const fe = data.filterEmpty
      const cy0 = fe.card.y - off
      d.roundRect(fe.card.x, cy0, fe.card.width, fe.card.height, 12, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, fe.card.x, cy0, fe.card.width, fe.card.height, 12, THEME.line, THEME.paper2)
      const badge = { x: fe.card.x + 20, y: cy0 + 16, width: 32, height: 32 }
      d.roundRect(badge.x, badge.y, badge.width, badge.height, 999, rgba(THEME.accentSoft), 1)
      text.drawText(env, '寻', badge.x + 16, centerY(badge.y, badge.height, 16), 16, C.accent, { align: 'center' })
      text.drawText(env, EXPLORE_FILTER_EMPTY_TITLE, fe.titleRect.x, centerY(fe.titleRect.y - off, fe.titleRect.height, 16), 16, C.ink)
      const lines = wrapText(EXPLORE_FILTER_EMPTY_MESSAGE, fe.messageRect.width, 13, (t, s) => text.measure(t, s))
      lines.forEach((ln, i) => {
        text.drawText(env, ln, fe.messageRect.x, fe.messageRect.y - off + 10 + i * 20, 13, C.ink2)
      })
      drawBtn(fe.action, '清空筛选')
    }
    // -- 链 B⑤:分类结果页 --
    if (data.detail) {
      const dt = data.detail
      text.drawText(env, dt.kickerText, dt.kickerRect.x, centerY(dt.kickerRect.y - off, dt.kickerRect.height, 12), 12, C.ink3)
      text.drawText(env, this.explore?.active?.name ?? '', dt.heading.x, centerY(dt.heading.y - off, dt.heading.height, 20), 20, C.ink, { maxWidth: dt.heading.width, weight: 600 })
      drawBtn(dt.closeCategory, '换个分类')
      text.drawText(env, dt.subText, dt.subRect.x, centerY(dt.subRect.y - off, dt.subRect.height, 13), 13, C.ink3)
      if (dt.loadingBooks) {
        text.drawText(env, dt.loadingBooks.text, dt.loadingBooks.rect.x, centerY(dt.loadingBooks.rect.y - off, dt.loadingBooks.rect.height, 13), 13, C.ink3)
      }
      if (dt.rows.length > 0) {
        d.roundRect(dt.listRect.x, dt.listRect.y - off, dt.listRect.width, dt.listRect.height, 8, rgba(THEME.ink, 6), 1)
        for (let i = 0; i < dt.rows.length; i++) {
          const row = dt.rows[i]
          const ry = row.rect.y - off
          d.roundRect(row.rect.x, ry, row.rect.width, row.rect.height, 10, rgba(THEME.paper2), 1)
          this.strokeRoundRect(env, row.rect.x, ry, row.rect.width, row.rect.height, 10, THEME.line, THEME.paper2)
          this.drawShelfCover(env, `explore-book-${i}`, row.book.name || '书', row.book.coverUrl, row.cover, 20)
          const textCY = ry + row.rect.height / 2
          text.drawText(env, row.book.name || '书', row.textX, textCY - 24, 15, C.ink, { maxWidth: row.textWidth })
          text.drawText(env, exploreBookMeta(row.book), row.textX, textCY, 12.5, C.ink3, { maxWidth: row.textWidth })
          const srcLabel = exploreBookSourceLabel(row.book)
          if (srcLabel) text.drawText(env, srcLabel, row.textX, textCY + 22, 12, C.ink3, { maxWidth: row.textWidth })
          const ax = row.rect.x + row.rect.width - 22
          d.line(ax - 4, textCY - 7, ax + 3, textCY, 2, rgba(THEME.ink3), 1)
          d.line(ax + 3, textCY, ax - 4, textCY + 7, 2, rgba(THEME.ink3), 1)
        }
      }
      if (dt.booksError) drawPanel(dt.booksError, 'error', '!')
      if (dt.booksEmpty) drawPanel(dt.booksEmpty, 'status', '空')
      if (dt.loadMore) drawBtn(dt.loadMore.rect, dt.loadMore.label, { disabled: dt.loadMore.disabled })
      if (dt.noMore) {
        text.drawText(env, dt.noMore.text, dt.noMore.rect.x, centerY(dt.noMore.rect.y - off, dt.noMore.rect.height, 12.5), 12.5, C.ink3)
      }
    }

    this.drawPressedAndRing(env, 'home')
    text.flushQuads(env)
    d.popClip()
  }

  // ---------------------------------------------------------------------------
  // #t209a 书源列表绘制(旧 DOM L10293–10533 口径;纯绘制,状态全在 SourcesGeomData)
  // ---------------------------------------------------------------------------

  private drawSources(env: SceneEnv, layout: GpuAppShellLayout): void {
    const data = this.sourcesGeomData
    if (!data) return
    const d = env.draw
    const text = this.text!
    const off = this.scrollOffset
    const v = this.sources
    text.flushQuads(env)
    d.pushClip(layout.main.x, layout.main.y, layout.main.width, layout.main.height)

    const drawBtn = (
      r: SemanticRect,
      label: string,
      opts: { stroke?: UiRgb; color?: string; fontSize?: number; disabled?: boolean } = {},
    ): void => {
      const fontSize = opts.fontSize ?? 13
      const y0 = r.y - off
      if (opts.disabled) {
        d.roundRect(r.x, y0, r.width, r.height, 10, rgba(THEME.paper2, 110), 1)
        text.drawText(env, label, r.x + r.width / 2, centerY(y0, r.height, fontSize), fontSize, C.ink3, { align: 'center' })
        return
      }
      d.roundRect(r.x, y0, r.width, r.height, 10, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, r.x, y0, r.width, r.height, 10, opts.stroke ?? THEME.line, THEME.paper2)
      text.drawText(env, label, r.x + r.width / 2, centerY(y0, r.height, fontSize), fontSize, opts.color ?? C.ink2, { align: 'center' })
    }
    const drawPrimary = (r: SemanticRect, label: string, opts: { disabled?: boolean; fontSize?: number } = {}): void => {
      const fontSize = opts.fontSize ?? 14
      const y0 = r.y - off
      if (opts.disabled) {
        d.roundRect(r.x, y0, r.width, r.height, 999, rgba(THEME.paper2, 110), 1)
        text.drawText(env, label, r.x + r.width / 2, centerY(y0, r.height, fontSize), fontSize, C.ink3, { align: 'center' })
        return
      }
      d.roundRect(r.x, y0, r.width, r.height, 999, rgba(THEME.accent), 1)
      text.drawText(env, label, r.x + r.width / 2, centerY(y0, r.height, fontSize), fontSize, C.paper, { align: 'center' })
    }
    /** 复选框(22×22;checked 画 accent 对勾)。 */
    const drawCheck = (r: SemanticRect, checked: boolean): void => {
      const y0 = r.y - off
      d.roundRect(r.x, y0, r.width, r.height, 5, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, r.x, y0, r.width, r.height, 5, THEME.line, THEME.paper2)
      if (checked) {
        d.line(r.x + 5, y0 + 11, r.x + 9, y0 + 16, 2, rgba(THEME.accent), 1)
        d.line(r.x + 9, y0 + 16, r.x + 17, y0 + 6, 2, rgba(THEME.accent), 1)
      }
    }
    /** 启用开关(旧 DOM toggle:track+knob;enabled=accent 轨右 knob)。 */
    const drawToggle = (r: SemanticRect, enabled: boolean): void => {
      const y0 = r.y - off
      const trackW = 40
      const trackH = 22
      const tx = r.x + (r.width - trackW) / 2
      const ty = y0 + (r.height - trackH) / 2
      d.roundRect(tx, ty, trackW, trackH, 999, rgba(enabled ? THEME.accent : THEME.line), 1)
      const knobR = 8
      const kx = enabled ? tx + trackW - 4 - knobR : tx + 4 + knobR
      d.roundRect(kx, ty + (trackH - knobR * 2) / 2, knobR * 2, knobR * 2, 999, rgba(THEME.paper), 1)
    }
    /** select 叠加底(值文本 + 下箭头;原生 select 由 fieldSpecs 覆盖)。 */
    const drawSelectBox = (r: SemanticRect, valueText: string): void => {
      const y0 = r.y - off
      d.roundRect(r.x, y0, r.width, r.height, 10, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, r.x, y0, r.width, r.height, 10, THEME.line, THEME.paper2)
      text.drawText(env, valueText, r.x + 12, centerY(y0, r.height, 13), 13, C.ink2, { maxWidth: r.width - 34 })
      const ax = r.x + r.width - 16
      const acy = y0 + r.height / 2
      d.line(ax - 4, acy - 3, ax, acy + 3, 2, rgba(THEME.ink3), 1)
      d.line(ax, acy + 3, ax + 4, acy - 3, 2, rgba(THEME.ink3), 1)
    }
    const sortLabel = (val: string): string => {
      const hit = SOURCES_SORT_OPTIONS.find((o) => o.value === val)
      return hit ? hit.label : val
    }

    // -- 页头(标题+副标+右侧钮;与 rebuild 同口径重建 rect) --
    const vTab = v?.tab === 'dict' ? 'dict' : 'sources'
    text.drawText(env, sourcesPageTitle(vTab), data.heading.x, centerY(data.heading.y - off, data.heading.height, 22), 22, C.ink, { weight: 600 })
    // #t209c 字典页签副标题:与语义页头同口径 sourcesDictSubtitle(规则数, 启用数)。
    const dictSubRules = (v?.dict?.rules ?? []).length
    const dictSubEnabled = v?.dict?.enabledCount ?? (v?.dict?.rules ?? []).filter((r) => r.enabled !== false).length
    text.drawText(env, vTab === 'dict' ? sourcesDictSubtitle(dictSubRules, dictSubEnabled) : sourcesSubtitle(v?.sourcesCount ?? 0, v?.enabledCount ?? 0), data.subtitle.x, centerY(data.subtitle.y - off, data.subtitle.height, 13), 13, C.ink3)
    // 分组钮(仅 sources 页签)。
    const findCtl = (id: string): SemanticRect | null => {
      const c = this.controls.find((k) => k.id === id)
      return c ? c.rect : null
    }
    const groupsRect = findCtl('sources-open-groups')
    if (groupsRect) drawBtn(groupsRect, '分组', { fontSize: 13 })
    const importRect = findCtl('sources-open-import')
    if (importRect) {
      drawPrimary(importRect, vTab === 'dict' ? '新增字典' : '导入书源', { disabled: v?.busy === true, fontSize: 13 })
    }

    // -- 页签条 --
    const tabTab = (r: SemanticRect, label: string, selected: boolean): void => {
      const y0 = r.y - off
      d.roundRect(r.x, y0, r.width, r.height, 10, rgba(selected ? THEME.accentSoft : THEME.paper2), 1)
      if (!selected) this.strokeRoundRect(env, r.x, y0, r.width, r.height, 10, THEME.line, THEME.paper2)
      text.drawText(env, label, r.x + r.width / 2, centerY(y0, r.height, 14), 14, selected ? C.accent : C.ink2, { align: 'center' })
    }
    tabTab(data.tabs.sources, '书源', v?.tab !== 'dict')
    tabTab(data.tabs.dict, '字典规则', v?.tab === 'dict')

    // -- 筛选工具栏(书源页签才有;字典分区为 null)--
    const tl = data.toolbar
    if (tl) {
    const fy0 = tl.filter.y - off
    d.roundRect(tl.filter.x, fy0, tl.filter.width, tl.filter.height, 10, rgba(THEME.paper2), 1)
    this.strokeRoundRect(env, tl.filter.x, fy0, tl.filter.width, tl.filter.height, 10, THEME.line, THEME.paper2)
    if (!this.sourcesFilterMirror) {
      text.drawText(env, '筛选名称 / 地址 / 分组', tl.filter.x + 12, centerY(fy0, tl.filter.height, 13), 13, C.ink3)
    }
    drawBtn(tl.more, '更多筛选', { fontSize: 13 })
    drawSelectBox(tl.selects.group, this.sourcesGroupFilterMirror || '全部分组')
    drawSelectBox(tl.selects.domain, this.sourcesDomainFilterMirror || '全部域名')
    drawSelectBox(tl.selects.sort, sortLabel(this.sourcesSortMirror))
    if (tl.moreRow) {
      drawSelectBox(tl.moreRow.login, SOURCES_LOGIN_OPTIONS.find((o) => o.value === this.sourcesLoginMirror)?.label ?? '全部登录要求')
      drawCheck(tl.moreRow.explore, v?.exploreOnly === true)
      text.drawText(env, '只看有发现的源', tl.moreRow.explore.x + tl.moreRow.explore.width + 8, centerY(tl.moreRow.explore.y - off, tl.moreRow.explore.height, 13), 13, C.ink2)
      drawBtn(tl.moreRow.check, '结构检查', { disabled: v?.busy === true })
    }
    }

    // -- #t209c 字典分区(字典页签才有;提示→列表/空态→导出→导入→试查→编辑器;行卡/输入框/钮同书源口径)--
    if (data.dict) {
      const dg = data.dict
      const dictBusy = v?.busy === true || v?.dict?.busy === true
      const dictRules = v?.dict?.rules ?? []
      const importVal = v?.dict?.importText ?? ''
      const queryVal = v?.dict?.query ?? ''
      const activeResult = v?.dict?.activeResult ?? null
      const activeTabId = v?.dict?.activeResult?.id ?? v?.dict?.activeTab ?? ''
      text.drawText(env, DICT_HINT_TEXT, dg.hint.x, centerY(dg.hint.y - off, dg.hint.height, 13), 13, C.ink3)
      if (dg.rows.list) {
        d.roundRect(dg.rows.list.x, dg.rows.list.y - off, dg.rows.list.width, dg.rows.list.height, 12, rgba(THEME.paper2), 1)
        this.strokeRoundRect(env, dg.rows.list.x, dg.rows.list.y - off, dg.rows.list.width, dg.rows.list.height, 12, THEME.line, THEME.paper2)
        dg.rows.rows.forEach((rl, i) => {
          const rule = dictRules[i]
          const ry = rl.rect.y - off
          drawCheck(rl.toggle, rule?.enabled !== false)
          text.drawText(env, dictRuleName(rule), rl.name.x, centerY(rl.name.y - off, rl.name.height, 14), 14, C.ink, { maxWidth: rl.name.width })
          if (rl.group && typeof rule?.group === 'string' && rule.group.trim()) {
            d.roundRect(rl.group.x, rl.group.y - off, rl.group.width, rl.group.height, 6, rgba(THEME.accentSoft), 1)
            text.drawText(env, rule.group.trim(), rl.group.x + rl.group.width / 2, centerY(rl.group.y - off, rl.group.height, 11), 11, C.accent, { align: 'center', maxWidth: rl.group.width - 8 })
          }
          text.drawText(env, typeof rule?.url === 'string' ? rule.url : '', rl.url.x, centerY(rl.url.y - off, rl.url.height, 12), 12, C.ink3, { maxWidth: rl.url.width })
          drawBtn(rl.buttons.up, '上移', { fontSize: 12, disabled: dictBusy || i === 0 })
          drawBtn(rl.buttons.down, '下移', { fontSize: 12, disabled: dictBusy || i === dictRules.length - 1 })
          drawBtn(rl.buttons.edit, '编辑', { fontSize: 12, disabled: dictBusy })
          drawBtn(rl.buttons.delete, '删除', { fontSize: 12, disabled: dictBusy, stroke: THEME.danger, color: C.danger })
        })
      } else if (dg.empty) {
        text.drawText(env, DICT_EMPTY_TITLE_TEXT, dg.empty.title.x + dg.empty.title.width / 2, centerY(dg.empty.title.y - off, dg.empty.title.height, 15), 15, C.ink2, { align: 'center' })
        text.drawText(env, DICT_EMPTY_DESC_TEXT, dg.empty.desc.x + dg.empty.desc.width / 2, centerY(dg.empty.desc.y - off, dg.empty.desc.height, 12.5), 12.5, C.ink3, { align: 'center' })
        drawPrimary(dg.empty.add, DICT_ADD_LABEL, { disabled: dictBusy })
      }
      drawBtn(dg.exportRect, DICT_EXPORT_LABEL, { disabled: dictBusy })
      // 导入区(textarea 值或占位 + 选文件/导入钮 + 消息行)。
      const imp = dg.importGeom
      const iy0 = imp.textarea.y - off
      d.roundRect(imp.textarea.x, iy0, imp.textarea.width, imp.textarea.height, 8, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, imp.textarea.x, iy0, imp.textarea.width, imp.textarea.height, 8, THEME.line, THEME.paper2)
      text.drawText(env, importVal.trim() ? importVal : DICT_IMPORT_TEXTAREA_PLACEHOLDER, imp.textarea.x + 10, iy0 + 8, 12, importVal.trim() ? C.ink : C.ink3, { maxWidth: imp.textarea.width - 20 })
      drawBtn(imp.file, DICT_IMPORT_FILE_LABEL, { disabled: dictBusy })
      drawBtn(imp.submit, DICT_IMPORT_SUBMIT_LABEL, { disabled: dictBusy || importVal.trim() === '' || v?.dict?.importEnabled === false })
      if (v?.dict?.message) {
        text.drawText(env, v.dict.message, imp.message.x, centerY(imp.message.y - off, imp.message.height, 12.5), 12.5, C.ink3, { maxWidth: imp.message.width })
      }
      // 试查区(输入+试查钮+hint;空态/结果分支)。
      const tr = dg.trial
      const qy0 = tr.query.y - off
      d.roundRect(tr.query.x, qy0, tr.query.width, tr.query.height, 8, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, tr.query.x, qy0, tr.query.width, tr.query.height, 8, THEME.line, THEME.paper2)
      text.drawText(env, queryVal.trim() ? queryVal : DICT_QUERY_PLACEHOLDER, tr.query.x + 10, centerY(qy0, tr.query.height, 13), 13, queryVal.trim() ? C.ink : C.ink3, { maxWidth: tr.query.width - 20 })
      drawBtn(tr.lookup, dictLookupLabel(v?.dict?.trialBusy === true), {
        disabled: v?.dict?.trialBusy === true || v?.dict?.lookupDisabled === true || queryVal.trim() === '',
      })
      text.drawText(env, dictTrialHintText(v?.dict?.enabledCount ?? 0), tr.hint.x, centerY(tr.hint.y - off, tr.hint.height, 12.5), 12.5, C.ink3, { maxWidth: tr.hint.width })
      if (tr.empty) {
        text.drawText(env, DICT_TRIAL_EMPTY_TITLE_TEXT, tr.empty.title.x + tr.empty.title.width / 2, centerY(tr.empty.title.y - off, tr.empty.title.height, 15), 15, C.ink2, { align: 'center' })
        text.drawText(env, DICT_TRIAL_EMPTY_DESC_TEXT, tr.empty.desc.x + tr.empty.desc.width / 2, centerY(tr.empty.desc.y - off, tr.empty.desc.height, 12.5), 12.5, C.ink3, { align: 'center' })
        drawPrimary(tr.empty.add, DICT_ADD_LABEL, { disabled: dictBusy })
      }
      if (tr.tabs) {
        tr.tabRects.forEach((tabR, i) => {
          const res = v?.dict?.results?.[i]
          const selected = typeof res?.id === 'string' && res.id === activeTabId
          const ty0 = tabR.y - off
          d.roundRect(tabR.x, ty0, tabR.width, tabR.height, 8, rgba(selected ? THEME.accentSoft : THEME.paper2), 1)
          if (!selected) this.strokeRoundRect(env, tabR.x, ty0, tabR.width, tabR.height, 8, THEME.line, THEME.paper2)
          text.drawText(env, dictResultTabLabel(res), tabR.x + tabR.width / 2, centerY(ty0, tabR.height, 12), 12, selected ? C.accent : C.ink2, { align: 'center', maxWidth: tabR.width - 12 })
        })
      }
      if (tr.result) {
        const rc = tr.result
        const rcy0 = rc.card.y - off
        d.roundRect(rc.card.x, rcy0, rc.card.width, rc.card.height, 12, rgba(THEME.paper2), 1)
        this.strokeRoundRect(env, rc.card.x, rcy0, rc.card.width, rc.card.height, 12, THEME.line, THEME.paper2)
        if (rc.text && activeResult) {
          const ok = activeResult.ok === true
          text.drawText(env, dictResultText(activeResult), rc.text.x + 10, rc.text.y - off + 8, 12.5, ok ? C.ink : C.danger, { maxWidth: rc.text.width - 20 })
        }
        if (rc.copy) drawBtn(rc.copy, '复制', { fontSize: 12 })
        if (rc.open) drawBtn(rc.open, '打开', { fontSize: 12, disabled: !(activeResult?.url ?? '') })
        if (rc.url && typeof activeResult?.url === 'string' && activeResult.url) {
          text.drawText(env, activeResult.url, rc.url.x, centerY(rc.url.y - off, rc.url.height, 12), 12, C.ink3, { maxWidth: rc.url.width })
        }
        if (rc.error && activeResult && activeResult.ok !== true) {
          text.drawText(env, dictResultErrorText(activeResult), rc.error.x, centerY(rc.error.y - off, rc.error.height, 12.5), 12.5, C.danger, { maxWidth: rc.error.width })
        }
      }
      // 字典编辑器卡(名称/分组/启用/地址/规则/请求头/保存取消;同书源编辑器口径)。
      if (dg.editor) {
        const edc = dg.editor
        const edv = v?.dict?.editing
        d.roundRect(edc.card.x, edc.card.y - off, edc.card.width, edc.card.height, 14, rgba(THEME.paper), 1)
        this.strokeRoundRect(env, edc.card.x, edc.card.y - off, edc.card.width, edc.card.height, 14, THEME.line, THEME.paper)
        text.drawText(env, dictEditorTitle(edv?.name), edc.title.x, centerY(edc.title.y - off, edc.title.height, 16), 16, C.ink, { maxWidth: edc.title.width })
        const drawField = (r: SemanticRect, val: string, ph: string): void => {
          const y0 = r.y - off
          d.roundRect(r.x, y0, r.width, r.height, 8, rgba(THEME.paper2), 1)
          this.strokeRoundRect(env, r.x, y0, r.width, r.height, 8, THEME.line, THEME.paper2)
          text.drawText(env, val || ph, r.x + 10, centerY(y0, r.height, 13), 13, val ? C.ink : C.ink3, { maxWidth: r.width - 20 })
        }
        drawField(edc.fields.name, edv?.name ?? '', '名称')
        drawField(edc.fields.group, edv?.group ?? '', '分组（可选）')
        drawCheck(edc.fields.enabled, edv?.enabled !== false)
        text.drawText(env, '启用', edc.fields.enabled.x + edc.fields.enabled.width + 8, centerY(edc.fields.enabled.y - off, edc.fields.enabled.height, 13), 13, C.ink2)
        drawField(edc.fields.url, edv?.url ?? '', '地址，必须含 {{key}}')
        drawField(edc.fields.rule, edv?.rule ?? '', '提取规则，如 class.meaning@text')
        drawField(edc.fields.header, edv?.header ?? '', '请求头 JSON（可选），如 {"Referer":"https://…"}')
        drawBtn(edc.actions.save, DICT_SAVE_LABEL, { disabled: dictBusy })
        drawBtn(edc.actions.cancel, DICT_CANCEL_LABEL, { disabled: dictBusy })
      }
    }

    // -- 检查报告 --
    if (data.checkReport) {
      const cr = data.checkReport
      const cy0 = cr.card.y - off
      d.roundRect(cr.card.x, cy0, cr.card.width, cr.card.height, 12, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, cr.card.x, cy0, cr.card.width, cr.card.height, 12, THEME.line, THEME.paper2)
      text.drawText(env, cr.titleText, cr.title.x, centerY(cr.title.y - off, cr.title.height, 14), 14, C.ink)
      cr.lines.forEach((ln, i) => {
        text.drawText(env, ln.textStr, ln.text.x, centerY(ln.text.y - off, ln.text.height, 12.5), 12.5, C.ink3)
      })
      if (cr.more) {
        const moreText = v?.checkReport ? sourcesCheckMoreText((v.checkReport.problems?.length ?? 0) - cr.lines.length) : ''
        text.drawText(env, moreText, cr.more.x, centerY(cr.more.y - off, cr.more.height, 12.5), 12.5, C.ink3)
      }
    }

    // -- 在线报告 --
    if (data.onlineReport) {
      const or = data.onlineReport
      const cy0 = or.card.y - off
      d.roundRect(or.card.x, cy0, or.card.width, or.card.height, 12, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, or.card.x, cy0, or.card.width, or.card.height, 12, THEME.line, THEME.paper2)
      text.drawText(env, or.titleText, or.title.x, centerY(or.title.y - off, or.title.height, 14), 14, C.ink)
      or.lines.forEach((ln) => {
        text.drawText(env, ln.textStr, ln.text.x, centerY(ln.text.y - off, ln.text.height, 12.5), 12.5, C.ink3)
      })
    }

    // -- 批量条 --
    if (data.batch) {
      const b = data.batch
      const cy0 = b.count.y - off
      const cwBatch = b.buttons.exploreOff.x + b.buttons.exploreOff.width - b.count.x + 16
      d.roundRect(b.count.x - 8, cy0 - 8, cwBatch, 36 + 16 + (b.message ? 42 + 18 : 0), 12, rgba(THEME.accentSoft, 60), 1)
      text.drawText(env, b.countText, b.count.x, centerY(b.count.y - off, b.count.height, 14), 14, C.accent)
      const busy = v?.busy === true
      drawBtn(b.buttons.enable, '启用', { disabled: busy })
      drawBtn(b.buttons.disable, '禁用', { disabled: busy })
      drawBtn(b.buttons.export, '导出', { disabled: busy })
      drawBtn(b.buttons.exploreOn, '开发现', { disabled: busy })
      drawBtn(b.buttons.exploreOff, '关发现', { disabled: busy })
      if (b.message && b.messageText) {
        text.drawText(env, b.messageText, b.message.x, centerY(b.message.y - off, b.message.height, 12.5), 12.5, C.ink3)
      }
    }

    // -- 列表卡头(字典分区为 null)--
    if (data.listHeader) {
      text.drawText(env, data.listHeader.countText, data.listHeader.count.x, centerY(data.listHeader.count.y - off, data.listHeader.count.height, 13), 13, C.ink3)
      drawBtn(data.listHeader.manage, '分组管理')
    }

    // -- 空态 --
    if (data.empty) {
      text.drawText(env, sourcesEmptyText(), data.empty.text.x + data.empty.text.width / 2, centerY(data.empty.text.y - off, data.empty.text.height, 14), 14, C.ink3, { align: 'center', maxWidth: data.empty.text.width })
      if (data.empty.action) drawPrimary(data.empty.action, '导入书源', { disabled: v?.busy === true })
    }

    // -- 书源行 --
    for (const row of data.rows) {
      const ry = row.rect.y - off
      d.roundRect(row.rect.x, ry, row.rect.width, row.rect.height, 10, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, row.rect.x, ry, row.rect.width, row.rect.height, 10, THEME.line, THEME.paper2)
      // 头像(字母块)
      d.roundRect(row.avatar.x, row.avatar.y - off, row.avatar.width, row.avatar.height, 10, rgba(THEME.accentSoft), 1)
      text.drawText(env, sourcesAvatarGlyph(row.row), row.avatar.x + row.avatar.width / 2, centerY(row.avatar.y - off, row.avatar.height, 16), 16, C.accent, { align: 'center' })
      drawCheck(row.select, row.row.selected === true)
      drawToggle(row.toggle, row.row.enabled !== false)
      const name = sourcesRowDisplayName(row.row) || ''
      const nameCY = ry + 24
      text.drawText(env, name, row.nameX, nameCY - 12, 15, C.ink, { maxWidth: row.rect.width - row.nameX - 240 })
      // 标签 chips(与 geom 同 rect;旧 group/type/发现/需登录|Cookie tag)。
      for (const t of row.tags) {
        const ty = t.rect.y - off
        d.roundRect(t.rect.x, ty, t.rect.width, t.rect.height, 6, rgba(THEME.accentSoft), 1)
        text.drawText(env, t.text, t.rect.x + t.rect.width / 2, centerY(ty, t.rect.height, 12), 12, C.accent, { align: 'center', maxWidth: t.rect.width - 8 })
      }
      if (row.urlRect) {
        text.drawText(env, row.row.url || '', row.urlRect.x, centerY(row.urlRect.y - off, row.urlRect.height, 12), 12, C.ink3, { maxWidth: row.urlRect.width })
      }
      const rowBusy = v?.busy === true
      drawBtn(row.buttons.export, '导出', { fontSize: 12, disabled: rowBusy })
      drawBtn(row.buttons.share, '分享', { fontSize: 12, disabled: rowBusy })
      drawBtn(row.buttons.edit, '编辑', { fontSize: 12, disabled: rowBusy })
      drawBtn(row.buttons.delete, '删除', { fontSize: 12, disabled: rowBusy, stroke: THEME.danger, color: C.danger })
    }

    // -- 分页 --
    if (data.pagination) {
      const pg = data.pagination
      const busy = v?.busy === true
      const page = v?.page ?? 1
      const pageCount = v?.pageCount ?? 1
      drawBtn(pg.prev, '上一页', { disabled: busy || page <= 1 })
      text.drawText(env, pg.infoText, pg.info.x + pg.info.width / 2, centerY(pg.info.y - off, pg.info.height, 13), 13, C.ink3, { align: 'center', maxWidth: pg.info.width })
      drawBtn(pg.next, '下一页', { disabled: busy || page >= pageCount })
    }

    // -- 页脚(字典分区为 null)--
    const ft = data.footer
    if (ft) {
      drawCheck(ft.selectPage, v?.allPageSelected === true)
      text.drawText(env, '本页全选', ft.selectPage.x + ft.selectPage.width + 8, centerY(ft.selectPage.y - off, ft.selectPage.height, 13), 13, C.ink2)
      text.drawText(env, ft.scopeText, ft.scope.x, centerY(ft.scope.y - off, ft.scope.height, 12.5), 12.5, C.ink3)
      drawBtn(ft.onlineCheck, ft.onlineCheckLabel, {
        disabled: v?.busy === true || v?.onlineCheckBusy === true || (v?.onlineCheckTargetsCount ?? 0) === 0,
      })
    }

    // -- #t209b 书源编辑器卡(editor.open 才有;整路由滚动流内,y 减 off)--
    if (data.editor) {
      const ed = data.editor
      d.roundRect(ed.card.x, ed.card.y - off, ed.card.width, ed.card.height, 14, rgba(THEME.paper), 1)
      this.strokeRoundRect(env, ed.card.x, ed.card.y - off, ed.card.width, ed.card.height, 14, THEME.line, THEME.paper)
      text.drawText(env, ed.titleText, ed.title.x, centerY(ed.title.y - off, ed.title.height, 16), 16, C.ink, { maxWidth: ed.title.width })
      // 单行输入框(名称/地址/分组/调试输入):值或占位。
      const drawInput = (r: SemanticRect, val: string, ph: string): void => {
        const y0 = r.y - off
        d.roundRect(r.x, y0, r.width, r.height, 8, rgba(THEME.paper2), 1)
        this.strokeRoundRect(env, r.x, y0, r.width, r.height, 8, THEME.line, THEME.paper2)
        text.drawText(env, val || ph, r.x + 10, centerY(y0, r.height, 13), 13, val ? C.ink : C.ink3, { maxWidth: r.width - 20 })
      }
      // 多行文本(顶对齐,按高度截行数):JSON/折叠内容。
      const drawMulti = (r: SemanticRect, str: string): void => {
        const y0 = r.y - off
        const fs = 12
        const lh = fs * 1.5
        let ly = y0 + 8
        for (const ln of str.split('\n')) {
          if (ly + lh > y0 + r.height - 2) break
          text.drawText(env, ln, r.x + 10, ly, fs, C.ink2, { maxWidth: r.width - 20 })
          ly += lh
        }
      }
      // checkbox 行(启用/发现):22×22 勾选框 + 标签。
      const drawCheckRow = (r: SemanticRect, checked: boolean, label: string): void => {
        drawCheck({ x: r.x, y: r.y + (r.height - 22) / 2, width: 22, height: 22 }, checked)
        text.drawText(env, label, r.x + 30, centerY(r.y - off, r.height, 13), 13, C.ink2)
      }
      drawInput(ed.fields.name, this.sourcesEditNameMirror, '名称')
      drawInput(ed.fields.url, this.sourcesEditUrlMirror, '地址')
      drawInput(ed.fields.group, this.sourcesEditGroupMirror, '分组')
      const edTypeLabel = SOURCES_TYPE_OPTIONS.find((o) => o.value === this.sourcesEditTypeMirror)?.label ?? '文本'
      drawSelectBox(ed.fields.type, edTypeLabel)
      drawCheckRow(ed.fields.enabled, this.sourcesEditEnabledMirror, '启用')
      drawCheckRow(ed.fields.explore, this.sourcesEditExploreMirror, '发现')
      // JSON textarea。
      const jy = ed.json.y - off
      d.roundRect(ed.json.x, jy, ed.json.width, ed.json.height, 8, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, ed.json.x, jy, ed.json.width, ed.json.height, 8, THEME.line, THEME.paper2)
      drawMulti(ed.json, this.sourcesEditJsonMirror || '{}')
      drawBtn(ed.actions.save, '保存', { fontSize: 13 })
      drawBtn(ed.actions.close, '收起', { fontSize: 13 })
      text.drawText(env, SOURCES_EDIT_HINT_TEXT, ed.hint.x, centerY(ed.hint.y - off, ed.hint.height, 12), 12, C.ink3, { maxWidth: ed.hint.width })
      // 调试区。
      const dbgTypeLabel = SOURCES_DEBUG_TYPE_OPTIONS.find((o) => o.value === this.sourcesDebugTypeMirror)?.label ?? '搜索'
      drawSelectBox(ed.debug.type, dbgTypeLabel)
      drawInput(ed.debug.input, this.sourcesDebugInputMirror, '搜索词（默认「测试」）')
      const dbgBusy = v?.editor?.debug?.busy === true
      drawBtn(ed.debug.run, dbgBusy ? '调试中…' : '调试', { disabled: dbgBusy, fontSize: 13 })
      text.drawText(env, SOURCES_DEBUG_HINT_TEXT, ed.debug.hint.x, centerY(ed.debug.hint.y - off, ed.debug.hint.height, 12), 12, C.ink3, { maxWidth: ed.debug.hint.width })
      // 调试报告(result 非空才画;折叠块 text 非空=展开)。
      if (ed.report) {
        const rp = ed.report
        d.roundRect(rp.card.x, rp.card.y - off, rp.card.width, rp.card.height, 12, rgba(THEME.paper2), 1)
        this.strokeRoundRect(env, rp.card.x, rp.card.y - off, rp.card.width, rp.card.height, 12, THEME.line, THEME.paper2)
        text.drawText(env, rp.headText, rp.head.x, centerY(rp.head.y - off, rp.head.height, 13), 13, C.ink, { maxWidth: rp.head.width })
        if (rp.request && rp.requestText) {
          text.drawText(env, rp.requestText, rp.request.x, centerY(rp.request.y - off, rp.request.height, 12), 12, C.ink3, { maxWidth: rp.request.width })
        }
        const drawFold = (
          geom: { toggle: SemanticRect; text: SemanticRect | null },
          toggleText: string,
          textStr: string,
        ): void => {
          const open = geom.text !== null
          const ty0 = geom.toggle.y - off
          const ax = geom.toggle.x + 2
          const acy = centerY(ty0, geom.toggle.height, 12)
          if (open) {
            d.line(ax, acy - 2, ax + 5, acy + 3, 2, rgba(THEME.ink3), 1)
            d.line(ax + 5, acy + 3, ax + 10, acy - 2, 2, rgba(THEME.ink3), 1)
          } else {
            d.line(ax + 2, acy - 5, ax + 7, acy, 2, rgba(THEME.ink3), 1)
            d.line(ax + 7, acy, ax + 2, acy + 5, 2, rgba(THEME.ink3), 1)
          }
          text.drawText(env, toggleText, geom.toggle.x + 16, centerY(ty0, geom.toggle.height, 12), 12, C.ink2, { maxWidth: geom.toggle.width - 20 })
          if (geom.text) {
            const tyy0 = geom.text.y - off
            d.roundRect(geom.text.x, tyy0, geom.text.width, geom.text.height, 6, rgba(THEME.paper), 1)
            this.strokeRoundRect(env, geom.text.x, tyy0, geom.text.width, geom.text.height, 6, THEME.line, THEME.paper)
            drawMulti(geom.text, textStr)
          }
        }
        if (rp.requestBody) drawFold(rp.requestBody, rp.requestBody.toggleText, rp.requestBody.textStr)
        if (rp.error) {
          text.drawText(env, rp.error.lineText, rp.error.line.x, centerY(rp.error.line.y - off, rp.error.line.height, 12), 12, C.danger, { maxWidth: rp.error.line.width })
          if (rp.error.msg) {
            text.drawText(env, rp.error.msgText, rp.error.msg.x, centerY(rp.error.msg.y - off, rp.error.msg.height, 12), 12, C.danger, { maxWidth: rp.error.msg.width })
          }
          if (rp.error.stackToggle) drawFold({ toggle: rp.error.stackToggle, text: rp.error.stackText }, rp.error.stackToggleText, rp.error.stackTextStr)
        }
        if (rp.logs) drawFold(rp.logs, rp.logs.toggleText, rp.logs.textStr)
        if (rp.result) drawFold(rp.result, rp.result.toggleText, rp.result.textStr)
        if (rp.raw) drawFold(rp.raw, rp.raw.toggleText, rp.raw.textStr)
      }
    }

    d.popClip()

    // -- 分组管理弹层(视口固定,不随滚动;画在 clip 外) --
    if (data.groupSheet) {
      const gs = data.groupSheet
      d.rect(0, 0, layout.width, layout.height, rgba(THEME.ink, 82))
      d.rect(gs.panel.x + 2, gs.panel.y + 6, gs.panel.width, gs.panel.height, rgba(THEME.ink, 46))
      d.roundRect(gs.panel.x, gs.panel.y, gs.panel.width, gs.panel.height, 16, rgba(THEME.paper), 1)
      text.drawText(env, '书源分组', gs.header.x, centerY(gs.header.y, gs.header.height, 16), 16, C.ink)
      d.roundRect(gs.close.x, gs.close.y, gs.close.width, gs.close.height, 8, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, gs.close.x, gs.close.y, gs.close.width, gs.close.height, 8, THEME.line, THEME.paper2)
      const ccx = gs.close.x + gs.close.width / 2
      const ccy = gs.close.y + gs.close.height / 2
      d.line(ccx - 5, ccy - 5, ccx + 5, ccy + 5, 2, rgba(THEME.ink2), 1)
      d.line(ccx + 5, ccy - 5, ccx - 5, ccy + 5, 2, rgba(THEME.ink2), 1)
      for (const sr of gs.rows) {
        d.roundRect(sr.rect.x, sr.rect.y, sr.rect.width, sr.rect.height, 8, rgba(THEME.paper2), 1)
        const draft = this.sourcesGroupDrafts[sr.id] ?? ''
        text.drawText(env, draft, sr.input.x + 8, centerY(sr.input.y, sr.input.height, 13), 13, draft ? C.ink : C.ink3, { maxWidth: sr.input.width - 16 })
        drawBtn(sr.save, '保存', { fontSize: 12 })
        drawBtn(sr.up, '上移', { fontSize: 12 })
        drawBtn(sr.down, '下移', { fontSize: 12 })
        drawBtn(sr.remove, '删除', { fontSize: 12, stroke: THEME.danger, color: C.danger })
      }
      d.roundRect(gs.newRow.rect.x, gs.newRow.rect.y, gs.newRow.rect.width, gs.newRow.rect.height, 8, rgba(THEME.paper2), 1)
      const newName = this.sourcesNewGroupMirror ?? ''
      text.drawText(env, newName || '新分组名', gs.newRow.input.x + 8, centerY(gs.newRow.input.y, gs.newRow.input.height, 13), 13, newName ? C.ink : C.ink3, { maxWidth: gs.newRow.input.width - 16 })
      drawBtn(gs.newRow.create, '新建分组', { disabled: newName.trim() === '' })
      if (gs.notice) {
        const noticeText = v?.groupManager?.notice ?? ''
        text.drawText(env, noticeText, gs.notice.x, centerY(gs.notice.y, gs.notice.height, 12.5), 12.5, C.danger)
      }
      // 说明句(旧 hint <p class="muted"> 常在;不随 notice)。
      text.drawText(env, SOURCES_GROUP_HINT_TEXT, gs.hint.x, centerY(gs.hint.y, gs.hint.height, 12.5), 12.5, C.ink3)
    }

    // -- #t209b 视口空间绘制辅助(导入/扫码弹层;不减 off,画在 clip 外)--
    const sheetBtn = (
      r: SemanticRect,
      label: string,
      opts: { stroke?: UiRgb; color?: string; fontSize?: number; disabled?: boolean } = {},
    ): void => {
      const fontSize = opts.fontSize ?? 13
      if (opts.disabled) {
        d.roundRect(r.x, r.y, r.width, r.height, 10, rgba(THEME.paper2, 110), 1)
        text.drawText(env, label, r.x + r.width / 2, centerY(r.y, r.height, fontSize), fontSize, C.ink3, { align: 'center' })
        return
      }
      d.roundRect(r.x, r.y, r.width, r.height, 10, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, r.x, r.y, r.width, r.height, 10, opts.stroke ?? THEME.line, THEME.paper2)
      text.drawText(env, label, r.x + r.width / 2, centerY(r.y, r.height, fontSize), fontSize, opts.color ?? C.ink2, { align: 'center' })
    }
    const sheetPrimary = (r: SemanticRect, label: string, opts: { disabled?: boolean; fontSize?: number } = {}): void => {
      const fontSize = opts.fontSize ?? 14
      if (opts.disabled) {
        d.roundRect(r.x, r.y, r.width, r.height, 999, rgba(THEME.paper2, 110), 1)
        text.drawText(env, label, r.x + r.width / 2, centerY(r.y, r.height, fontSize), fontSize, C.ink3, { align: 'center' })
        return
      }
      d.roundRect(r.x, r.y, r.width, r.height, 999, rgba(THEME.accent), 1)
      text.drawText(env, label, r.x + r.width / 2, centerY(r.y, r.height, fontSize), fontSize, C.paper, { align: 'center' })
    }
    const sheetTextarea = (r: SemanticRect, val: string, ph: string): void => {
      d.roundRect(r.x, r.y, r.width, r.height, 8, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, r.x, r.y, r.width, r.height, 8, THEME.line, THEME.paper2)
      const shown = val || ph
      const color = val ? C.ink : C.ink3
      const fs = 12
      const lh = fs * 1.5
      let ly = r.y + 8
      for (const ln of shown.split('\n')) {
        if (ly + lh > r.y + r.height - 2) break
        text.drawText(env, ln, r.x + 10, ly, fs, color, { maxWidth: r.width - 20 })
        ly += lh
      }
    }
    const sheetClose = (r: SemanticRect): void => {
      d.roundRect(r.x, r.y, r.width, r.height, 8, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, r.x, r.y, r.width, r.height, 8, THEME.line, THEME.paper2)
      const ccx = r.x + r.width / 2
      const ccy = r.y + r.height / 2
      d.line(ccx - 5, ccy - 5, ccx + 5, ccy + 5, 2, rgba(THEME.ink2), 1)
      d.line(ccx + 5, ccy - 5, ccx - 5, ccy + 5, 2, rgba(THEME.ink2), 1)
    }
    const sheetMask = (): void => {
      d.rect(0, 0, layout.width, layout.height, rgba(THEME.ink, 82))
    }

    // -- #t209b 导入书源弹层(视口固定覆盖;画在 clip 外,不随滚动)--
    if (data.importSheet) {
      const is = data.importSheet
      sheetMask()
      d.rect(is.panel.x + 2, is.panel.y + 6, is.panel.width, is.panel.height, rgba(THEME.ink, 46))
      d.roundRect(is.panel.x, is.panel.y, is.panel.width, is.panel.height, 16, rgba(THEME.paper), 1)
      text.drawText(env, '导入书源', is.header.x, centerY(is.header.y, is.header.height, 16), 16, C.ink)
      sheetClose(is.close)
      text.drawText(env, SOURCES_IMPORT_HINT_TEXT, is.hint.x, centerY(is.hint.y, is.hint.height, 12.5), 12.5, C.ink3, { maxWidth: is.hint.width })
      sheetTextarea(is.textarea, this.sourcesImportTextMirror, 'https://…/sources.json 或 [{"bookSourceUrl":"https://…","bookSourceName":"…"}]')
      sheetBtn(is.row.file, '选择文件', { fontSize: 13 })
      sheetPrimary(is.row.submit, '导入', { disabled: v?.busy === true || (this.sourcesImportTextMirror ?? '').trim() === '', fontSize: 13 })
      sheetBtn(is.row.qr, '扫码导入', { fontSize: 13 })
      if (is.message && is.messageText) {
        text.drawText(env, is.messageText, is.message.x, centerY(is.message.y, is.message.height, 12.5), 12.5, C.ink3, { maxWidth: is.message.width })
      }
      // JS 导入折叠(展开=js.textarea 非空;旧 details.mo-source-js)。
      const jsOpen = is.js.textarea !== null
      const jsAcx = is.js.toggle.x + 4
      const jsAcyy = centerY(is.js.toggle.y, is.js.toggle.height, 13)
      if (jsOpen) {
        d.line(jsAcx, jsAcyy - 2, jsAcx + 6, jsAcyy + 4, 2, rgba(THEME.ink3), 1)
        d.line(jsAcx + 6, jsAcyy + 4, jsAcx + 12, jsAcyy - 2, 2, rgba(THEME.ink3), 1)
      } else {
        d.line(jsAcx + 2, jsAcyy - 6, jsAcx + 8, jsAcyy, 2, rgba(THEME.ink3), 1)
        d.line(jsAcx + 8, jsAcyy, jsAcx + 2, jsAcyy + 6, 2, rgba(THEME.ink3), 1)
      }
      text.drawText(env, 'JS 导入', is.js.toggle.x + 18, jsAcyy, 13, C.ink2)
      if (is.js.textarea) {
        sheetTextarea(is.js.textarea, this.sourcesImportJsTextMirror, 'var bookSource = {"bookSourceName":"…","bookSourceUrl":"https://…"}')
      }
      if (is.js.submit) {
        sheetPrimary(is.js.submit, '解析并导入', { disabled: (this.sourcesImportJsTextMirror ?? '').trim() === '', fontSize: 13 })
      }
      if (is.js.message && is.js.messageText) {
        text.drawText(env, is.js.messageText, is.js.message.x, centerY(is.js.message.y, is.js.message.height, 12.5), 12.5, C.ink3, { maxWidth: is.js.message.width })
      }
    }

    // -- #t209b 扫码导入弹层(视口覆盖;后于导入弹层声明→画在最上)--
    if (data.qrSheet) {
      const qs = data.qrSheet
      sheetMask()
      d.rect(qs.panel.x + 2, qs.panel.y + 6, qs.panel.width, qs.panel.height, rgba(THEME.ink, 46))
      d.roundRect(qs.panel.x, qs.panel.y, qs.panel.width, qs.panel.height, 16, rgba(THEME.paper), 1)
      text.drawText(env, '扫码导入', qs.header.x, centerY(qs.header.y, qs.header.height, 16), 16, C.ink)
      sheetClose(qs.close)
      // 相机占位(暗盒 + gap 提示,居中;本卡不做相机取景)。
      d.roundRect(qs.preview.x, qs.preview.y, qs.preview.width, qs.preview.height, 12, rgba(THEME.ink, 200), 1)
      this.strokeRoundRect(env, qs.preview.x, qs.preview.y, qs.preview.width, qs.preview.height, 12, THEME.line, THEME.ink)
      const gapLines = SOURCES_QR_CAMERA_GAP_TEXT.split(/[,，]/)
      let gly = centerY(qs.preview.y, qs.preview.height, 13) - (gapLines.length - 1) * 9
      for (const gl of gapLines) {
        text.drawText(env, gl, qs.preview.x + qs.preview.width / 2, gly, 13, C.paper, { align: 'center', maxWidth: qs.preview.width - 16 })
        gly += 18
      }
      sheetBtn(qs.image, '选二维码图片', { fontSize: 13 })
      if (qs.status && qs.statusText) {
        text.drawText(env, qs.statusText, qs.status.x, centerY(qs.status.y, qs.status.height, 12.5), 12.5, C.ink3, { maxWidth: qs.status.width })
      }
      text.drawText(env, SOURCES_QR_HINT_TEXT, qs.hint.x, centerY(qs.hint.y, qs.hint.height, 12.5), 12.5, C.ink3, { maxWidth: qs.hint.width })
    }

    this.drawPressedAndRing(env, 'home')
    text.flushQuads(env)
  }

  /** #t210a RSS 订阅绘制(内容随滚动减 off;三弹层视口固定不减 off;
   *  画 helper 沿 drawSources 口径;调色 C/THEME 同 ink-read 视觉)。 */
  private drawRss(env: SceneEnv, layout: GpuAppShellLayout): void {
    const data = this.rssGeomData
    if (!data) return
    const d = env.draw
    const text = this.text!
    const off = this.scrollOffset
    const v = this.rss ?? normalizeRssView(null)
    text.flushQuads(env)
    d.pushClip(layout.main.x, layout.main.y, layout.main.width, layout.main.height)

    const drawBtn = (
      r: SemanticRect,
      label: string,
      opts: { stroke?: UiRgb; color?: string; fontSize?: number; disabled?: boolean } = {},
    ): void => {
      const fontSize = opts.fontSize ?? 13
      const y0 = r.y - off
      if (opts.disabled) {
        d.roundRect(r.x, y0, r.width, r.height, 10, rgba(THEME.paper2, 110), 1)
        text.drawText(env, label, r.x + r.width / 2, centerY(y0, r.height, fontSize), fontSize, C.ink3, { align: 'center' })
        return
      }
      d.roundRect(r.x, y0, r.width, r.height, 10, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, r.x, y0, r.width, r.height, 10, opts.stroke ?? THEME.line, THEME.paper2)
      text.drawText(env, label, r.x + r.width / 2, centerY(y0, r.height, fontSize), fontSize, opts.color ?? C.ink2, { align: 'center' })
    }
    const drawPrimary = (r: SemanticRect, label: string, opts: { disabled?: boolean; fontSize?: number } = {}): void => {
      const fontSize = opts.fontSize ?? 13
      const y0 = r.y - off
      if (opts.disabled) {
        d.roundRect(r.x, y0, r.width, r.height, 999, rgba(THEME.paper2, 110), 1)
        text.drawText(env, label, r.x + r.width / 2, centerY(y0, r.height, fontSize), fontSize, C.ink3, { align: 'center' })
        return
      }
      d.roundRect(r.x, y0, r.width, r.height, 999, rgba(THEME.accent), 1)
      text.drawText(env, label, r.x + r.width / 2, centerY(y0, r.height, fontSize), fontSize, C.paper, { align: 'center' })
    }
    /** 小图标钮(行内 28×28;单字 glyph)。 */
    const drawIconBtn = (
      r: SemanticRect,
      glyph: string,
      opts: { color?: string; disabled?: boolean } = {},
    ): void => {
      const y0 = r.y - off
      d.roundRect(r.x, y0, r.width, r.height, 7, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, r.x, y0, r.width, r.height, 7, THEME.line, THEME.paper2)
      text.drawText(env, glyph, r.x + r.width / 2, centerY(y0, r.height, 12), 12, opts.disabled ? C.ink3 : (opts.color ?? C.ink2), { align: 'center' })
    }
    /** select 叠加底(值文本 + 下箭头;原生 select 由 rssFieldSpecs 覆盖)。 */
    const drawSelectBox = (r: SemanticRect, valueText: string): void => {
      const y0 = r.y - off
      d.roundRect(r.x, y0, r.width, r.height, 10, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, r.x, y0, r.width, r.height, 10, THEME.line, THEME.paper2)
      text.drawText(env, valueText, r.x + 12, centerY(y0, r.height, 13), 13, C.ink2, { maxWidth: r.width - 34 })
      const ax = r.x + r.width - 16
      const acy = y0 + r.height / 2
      d.line(ax - 4, acy - 3, ax, acy + 3, 2, rgba(THEME.ink3), 1)
      d.line(ax, acy + 3, ax + 4, acy - 3, 2, rgba(THEME.ink3), 1)
    }
    /** 单行输入框(搜索;值或占位)。 */
    const drawInput = (r: SemanticRect, val: string, ph: string): void => {
      const y0 = r.y - off
      d.roundRect(r.x, y0, r.width, r.height, 10, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, r.x, y0, r.width, r.height, 10, THEME.line, THEME.paper2)
      text.drawText(env, val || ph, r.x + 12, centerY(y0, r.height, 13), 13, val ? C.ink : C.ink3, { maxWidth: r.width - 24 })
    }
    /** 圆形标记(首字;accent 底纸字)。 */
    const drawMark = (r: SemanticRect, glyph: string): void => {
      const y0 = r.y - off
      d.roundRect(r.x, y0, r.width, r.height, r.width / 2, rgba(THEME.accentSoft), 1)
      text.drawText(env, glyph, r.x + r.width / 2, centerY(y0, r.height, 13), 13, C.accent, { align: 'center' })
    }
    const sortLabelOf = (val: string): string => {
      const hit = RSS_SOURCE_SORT_OPTIONS.find((o) => o.value === val)
      return hit ? hit.label : val
    }
    const filterLabelOf = (val: string): string => {
      const hit = RSS_FILTER_OPTIONS.find((o) => o.value === val)
      return hit ? hit.label : val
    }
    const sortArtLabelOf = (val: string): string => {
      const hit = RSS_SORT_OPTIONS.find((o) => o.value === val)
      return hit ? hit.label : val
    }
    const busy = v.busy === true

    // -- 页头(标题+副标+右侧三钮)--
    text.drawText(env, RSS_PAGE_TITLE, data.heading.x, centerY(data.heading.y - off, data.heading.height, 22), 22, C.ink)
    text.drawText(env, data.subtitleText, data.subtitle.x, centerY(data.subtitle.y - off, data.subtitle.height, 13), 13, C.ink3)
    drawBtn(data.headButtons.refresh, rssRefreshLabel(busy), { disabled: busy, fontSize: 13 })
    drawBtn(data.headButtons.groups, '分组', { fontSize: 13 })
    drawPrimary(data.headButtons.import, '导入订阅', { fontSize: 13 })

    // -- 分组 chips(选中=当前 rssGroup)--
    for (const chip of data.groupChips) {
      const ctl = this.controls.find((k) => k.id === (chip.id === 'all' ? 'rss-group-all' : chip.id === 'none' ? 'rss-group-none' : `rss-group-${chip.label}`))
      const selected = ctl?.states?.selected === true
      const y0 = chip.rect.y - off
      d.roundRect(chip.rect.x, y0, chip.rect.width, chip.rect.height, 999, rgba(selected ? THEME.accentSoft : THEME.paper2), 1)
      if (!selected) this.strokeRoundRect(env, chip.rect.x, y0, chip.rect.width, chip.rect.height, 999, THEME.line, THEME.paper2)
      text.drawText(env, chip.label, chip.rect.x + chip.rect.width / 2, centerY(y0, chip.rect.height, 13), 13, selected ? C.accent : C.ink2, { align: 'center', maxWidth: chip.rect.width - 16 })
    }

    // -- 工具栏(搜索 + 订阅源排序)--
    drawInput(data.toolbar.search, this.rssQueryMirror, '搜索订阅源或文章')
    drawSelectBox(data.toolbar.sort, sortLabelOf(this.rssSourceSortMirror))

    // -- 分组管理面板(groupPanelOpen)--
    if (data.groupPanel) {
      const gp = data.groupPanel
      const y0 = gp.card.y - off
      d.roundRect(gp.card.x, y0, gp.card.width, gp.card.height, 12, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, gp.card.x, y0, gp.card.width, gp.card.height, 12, THEME.line, THEME.paper2)
      if (gp.emptyText) {
        text.drawText(env, gp.emptyTextStr, gp.emptyText.x, centerY(gp.emptyText.y - off, gp.emptyText.height, 13), 13, C.ink3)
      } else {
        for (const r of gp.rows) {
          const ry0 = r.row.y - off
          d.roundRect(r.row.x, ry0, r.row.width, r.row.height, 8, rgba(THEME.paper), 1)
          text.drawText(env, r.group, r.nameRect.x, centerY(r.nameRect.y - off, r.nameRect.height, 13), 13, C.ink, { maxWidth: r.nameRect.width })
          const draft = this.rssGroupDrafts[r.group] ?? ''
          d.roundRect(r.input.x, r.input.y - off, r.input.width, r.input.height, 7, rgba(THEME.paper2), 1)
          this.strokeRoundRect(env, r.input.x, r.input.y - off, r.input.width, r.input.height, 7, THEME.line, THEME.paper2)
          text.drawText(env, draft || r.group, r.input.x + 8, centerY(r.input.y - off, r.input.height, 12), 12, draft ? C.ink : C.ink3, { maxWidth: r.input.width - 16 })
          drawBtn(r.rename, '改名', { fontSize: 12 })
        }
      }
    }

    // -- 左栏:订阅源卡 --
    const side = data.side
    {
      const y0 = side.card.y - off
      d.roundRect(side.card.x, y0, side.card.width, side.card.height, 14, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, side.card.x, y0, side.card.width, side.card.height, 14, THEME.line, THEME.paper2)
      text.drawText(env, side.titleText, side.title.x, centerY(side.title.y - off, side.title.height, 15), 15, C.ink)
      text.drawText(env, side.countText, side.count.x, centerY(side.count.y - off, side.count.height, 12.5), 12.5, C.ink3, { align: 'right' })
      if (side.empty) {
        const em = side.empty
        d.roundRect(em.glyph.x, em.glyph.y - off, em.glyph.width, em.glyph.height, em.glyph.width / 2, rgba(THEME.accentSoft), 1)
        text.drawText(env, '订', em.glyph.x + em.glyph.width / 2, centerY(em.glyph.y - off, em.glyph.height, 18), 18, C.accent, { align: 'center' })
        text.drawText(env, em.titleText, em.title.x + em.title.width / 2, centerY(em.title.y - off, em.title.height, 15), 15, C.ink2, { align: 'center' })
        text.drawText(env, em.messageText, em.message.x + em.message.width / 2, centerY(em.message.y - off, em.message.height, 12.5), 12.5, C.ink3, { align: 'center', maxWidth: em.message.width })
        drawPrimary(em.action, '导入订阅源', { fontSize: 13 })
      } else if (side.filterEmpty) {
        text.drawText(env, side.filterEmptyText, side.filterEmpty.x, centerY(side.filterEmpty.y - off, side.filterEmpty.height, 13), 13, C.ink3)
      } else {
        for (const row of side.rows) {
          const ry0 = row.rect.y - off
          d.roundRect(row.rect.x, ry0, row.rect.width, row.rect.height, 10, rgba(row.active ? THEME.accentSoft : THEME.paper), 1)
          if (!row.active) this.strokeRoundRect(env, row.rect.x, ry0, row.rect.width, row.rect.height, 10, THEME.line, THEME.paper)
          drawMark(row.mark, row.markText)
          text.drawText(env, row.nameText, row.nameRect.x, centerY(row.nameRect.y - off, row.nameRect.height, 14), 14, C.ink, { maxWidth: row.nameRect.width })
          text.drawText(env, row.metaText, row.metaRect.x, centerY(row.metaRect.y - off, row.metaRect.height, 12), 12, C.ink3, { maxWidth: row.metaRect.width })
          if (row.unread) {
            d.roundRect(row.unread.x, row.unread.y - off, row.unread.width, row.unread.height, 999, rgba(THEME.accent), 1)
            text.drawText(env, row.unreadText, row.unread.x + row.unread.width / 2, centerY(row.unread.y - off, row.unread.height, 11.5), 11.5, C.paper, { align: 'center' })
          }
          drawIconBtn(row.buttons.toggle, row.enabledOff ? '○' : '●', { disabled: busy })
          drawIconBtn(row.buttons.refresh, '刷', { disabled: busy })
          drawIconBtn(row.buttons.edit, '编', { disabled: busy })
          drawIconBtn(row.buttons.remove, '删', { disabled: busy, color: C.danger })
        }
      }
    }

    // -- 右栏:文章区(占位或文章列表)--
    const ma = data.mainArea
    if (ma.placeholder) {
      const ph = ma.placeholder
      const y0 = ph.card.y - off
      d.roundRect(ph.card.x, y0, ph.card.width, ph.card.height, 14, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, ph.card.x, y0, ph.card.width, ph.card.height, 14, THEME.line, THEME.paper2)
      d.roundRect(ph.glyph.x, ph.glyph.y - off, ph.glyph.width, ph.glyph.height, ph.glyph.width / 2, rgba(THEME.accentSoft), 1)
      text.drawText(env, '读', ph.glyph.x + ph.glyph.width / 2, centerY(ph.glyph.y - off, ph.glyph.height, 20), 20, C.accent, { align: 'center' })
      text.drawText(env, ph.titleText, ph.title.x + ph.title.width / 2, centerY(ph.title.y - off, ph.title.height, 16), 16, C.ink2, { align: 'center' })
      text.drawText(env, ph.messageText, ph.message.x + ph.message.width / 2, centerY(ph.message.y - off, ph.message.height, 12.5), 12.5, C.ink3, { align: 'center', maxWidth: ph.message.width })
      drawPrimary(ph.action, ph.actionText, { fontSize: 13 })
    } else if (ma.active) {
      const ac = ma.active
      const y0 = ac.card.y - off
      d.roundRect(ac.card.x, y0, ac.card.width, ac.card.height, 14, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, ac.card.x, y0, ac.card.width, ac.card.height, 14, THEME.line, THEME.paper2)
      text.drawText(env, ac.titleText, ac.title.x, centerY(ac.title.y - off, ac.title.height, 16), 16, C.ink, { maxWidth: ac.title.width })
      text.drawText(env, ac.metaText, ac.meta.x, centerY(ac.meta.y - off, ac.meta.height, 12.5), 12.5, C.ink3)
      drawBtn(ac.refresh, '刷新', { fontSize: 12, disabled: busy })
      drawBtn(ac.markAllRead, '全部已读', { fontSize: 12, disabled: busy || v.articles.length === 0 })
      drawSelectBox(ac.filter, filterLabelOf(this.rssFilterMirror))
      drawSelectBox(ac.sort, sortArtLabelOf(this.rssSortMirror))
      if (ac.loading) {
        text.drawText(env, ac.loadingText, ac.loading.x, centerY(ac.loading.y - off, ac.loading.height, 13), 13, C.ink3)
      } else if (ac.emptyText) {
        text.drawText(env, ac.emptyTextStr, ac.emptyText.x, centerY(ac.emptyText.y - off, ac.emptyText.height, 13), 13, C.ink3)
      } else {
        for (const row of ac.rows) {
          const ry0 = row.rect.y - off
          d.roundRect(row.rect.x, ry0, row.rect.width, row.rect.height, 8, rgba(row.read ? THEME.paper : THEME.paper2), 1)
          if (!row.read) this.strokeRoundRect(env, row.rect.x, ry0, row.rect.width, row.rect.height, 8, THEME.line, THEME.paper)
          text.drawText(env, row.article.favorite === true ? '★' : '☆', row.star.x + row.star.width / 2, centerY(row.star.y - off, row.star.height, 15), 15, row.article.favorite === true ? C.accent : C.ink3, { align: 'center' })
          text.drawText(env, row.titleText, row.titleRect.x, centerY(row.titleRect.y - off, row.titleRect.height, 13.5), 13.5, row.read ? C.ink3 : C.ink, { maxWidth: row.titleRect.width })
          text.drawText(env, row.dateText, row.dateRect.x, centerY(row.dateRect.y - off, row.dateRect.height, 11.5), 11.5, C.ink3, { align: 'right', maxWidth: row.dateRect.width })
        }
      }
    }

    // -- 消息行 --
    if (data.message) {
      text.drawText(env, data.messageText, data.message.x, centerY(data.message.y - off, data.message.height, 12.5), 12.5, C.ink3, { maxWidth: data.message.width })
    }

    d.popClip()

    // -- 视口空间 helper(弹层;不减 off)--
    const sheetBtn = (
      r: SemanticRect,
      label: string,
      opts: { stroke?: UiRgb; color?: string; fontSize?: number; disabled?: boolean } = {},
    ): void => {
      const fontSize = opts.fontSize ?? 13
      if (opts.disabled) {
        d.roundRect(r.x, r.y, r.width, r.height, 10, rgba(THEME.paper2, 110), 1)
        text.drawText(env, label, r.x + r.width / 2, centerY(r.y, r.height, fontSize), fontSize, C.ink3, { align: 'center' })
        return
      }
      d.roundRect(r.x, r.y, r.width, r.height, 10, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, r.x, r.y, r.width, r.height, 10, opts.stroke ?? THEME.line, THEME.paper2)
      text.drawText(env, label, r.x + r.width / 2, centerY(r.y, r.height, fontSize), fontSize, opts.color ?? C.ink2, { align: 'center' })
    }
    const sheetPrimary = (r: SemanticRect, label: string, opts: { disabled?: boolean; fontSize?: number } = {}): void => {
      const fontSize = opts.fontSize ?? 14
      if (opts.disabled) {
        d.roundRect(r.x, r.y, r.width, r.height, 999, rgba(THEME.paper2, 110), 1)
        text.drawText(env, label, r.x + r.width / 2, centerY(r.y, r.height, fontSize), fontSize, C.ink3, { align: 'center' })
        return
      }
      d.roundRect(r.x, r.y, r.width, r.height, 999, rgba(THEME.accent), 1)
      text.drawText(env, label, r.x + r.width / 2, centerY(r.y, r.height, fontSize), fontSize, C.paper, { align: 'center' })
    }
    const sheetInput = (r: SemanticRect, val: string, ph: string): void => {
      d.roundRect(r.x, r.y, r.width, r.height, 8, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, r.x, r.y, r.width, r.height, 8, THEME.line, THEME.paper2)
      text.drawText(env, val || ph, r.x + 10, centerY(r.y, r.height, 13), 13, val ? C.ink : C.ink3, { maxWidth: r.width - 20 })
    }
    const sheetTextarea = (r: SemanticRect, val: string, ph: string): void => {
      d.roundRect(r.x, r.y, r.width, r.height, 8, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, r.x, r.y, r.width, r.height, 8, THEME.line, THEME.paper2)
      const shown = val || ph
      const color = val ? C.ink : C.ink3
      const fs = 12
      const lh = fs * 1.5
      let ly = r.y + 8
      for (const ln of shown.split('\n')) {
        if (ly + lh > r.y + r.height - 2) break
        text.drawText(env, ln, r.x + 10, ly, fs, color, { maxWidth: r.width - 20 })
        ly += lh
      }
    }
    const sheetClose = (r: SemanticRect): void => {
      d.roundRect(r.x, r.y, r.width, r.height, 8, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, r.x, r.y, r.width, r.height, 8, THEME.line, THEME.paper2)
      const ccx = r.x + r.width / 2
      const ccy = r.y + r.height / 2
      d.line(ccx - 5, ccy - 5, ccx + 5, ccy + 5, 2, rgba(THEME.ink2), 1)
      d.line(ccx + 5, ccy - 5, ccx - 5, ccy + 5, 2, rgba(THEME.ink2), 1)
    }
    const sheetMask = (): void => {
      d.rect(0, 0, layout.width, layout.height, rgba(THEME.ink, 82))
    }
    const sheetPanel = (panel: SemanticRect): void => {
      d.rect(panel.x + 2, panel.y + 6, panel.width, panel.height, rgba(THEME.ink, 46))
      d.roundRect(panel.x, panel.y, panel.width, panel.height, 16, rgba(THEME.paper), 1)
    }
    const sheetCheck = (r: SemanticRect, checked: boolean): void => {
      d.roundRect(r.x, r.y, r.width, r.height, 5, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, r.x, r.y, r.width, r.height, 5, THEME.line, THEME.paper2)
      if (checked) {
        d.line(r.x + 5, r.y + 11, r.x + 9, r.y + 16, 2, rgba(THEME.accent), 1)
        d.line(r.x + 9, r.y + 16, r.x + 17, r.y + 6, 2, rgba(THEME.accent), 1)
      }
    }

    // -- 导入弹层 --
    if (data.importSheet) {
      const is = data.importSheet
      sheetMask()
      sheetPanel(is.panel)
      text.drawText(env, is.headerText, is.header.x, centerY(is.header.y, is.header.height, 16), 16, C.ink)
      sheetClose(is.close)
      text.drawText(env, is.hintStr, is.hint.x, centerY(is.hint.y, is.hint.height, 12.5), 12.5, C.ink3, { maxWidth: is.hint.width })
      sheetTextarea(is.textarea, this.rssImportTextMirror, RSS_IMPORT_PLACEHOLDER_TEXT)
      sheetBtn(is.file, '选择文件', { fontSize: 13 })
      sheetPrimary(is.submit, '导入', { disabled: is.submitDisabled, fontSize: 13 })
      if (is.message) {
        text.drawText(env, is.messageStr, is.message.x, centerY(is.message.y, is.message.height, 12.5), 12.5, C.ink3, { maxWidth: is.message.width })
      }
    }

    // -- 文章弹层 --
    if (data.articleSheet) {
      const as = data.articleSheet
      sheetMask()
      sheetPanel(as.panel)
      text.drawText(env, as.headerText, as.header.x, centerY(as.header.y, as.header.height, 16), 16, C.ink, { maxWidth: as.header.width - as.close.width - 8 })
      sheetClose(as.close)
      text.drawText(env, as.metaStr, as.meta.x, centerY(as.meta.y, as.meta.height, 12.5), 12.5, C.ink3)
      if (as.loading) {
        text.drawText(env, as.loadingStr, as.loading.x, centerY(as.loading.y, as.loading.height, 13), 13, C.ink3)
      } else if (as.content) {
        const cy0 = as.content.y
        const fs = 13
        const lh = fs * 1.6
        let ly = cy0 + 4
        for (const ln of as.contentStr.split('\n')) {
          if (ly + lh > as.content.y + as.content.height) break
          text.drawText(env, ln, as.content.x, ly, fs, C.ink2, { maxWidth: as.content.width })
          ly += lh
        }
      } else if (as.summary) {
        text.drawText(env, as.summaryStr, as.summary.x, as.summary.y + 4, 13, C.ink3, { maxWidth: as.summary.width })
        if (as.error) {
          const er = as.error
          d.roundRect(er.card.x, er.card.y, er.card.width, er.card.height, 10, rgba(THEME.paper2), 1)
          this.strokeRoundRect(env, er.card.x, er.card.y, er.card.width, er.card.height, 10, THEME.danger, THEME.paper2)
          text.drawText(env, er.titleStr, er.title.x, centerY(er.title.y, er.title.height, 13.5), 13.5, C.danger)
          text.drawText(env, er.messageStr, er.message.x, centerY(er.message.y, er.message.height, 12), 12, C.ink3, { maxWidth: er.message.width })
          sheetBtn(er.retry, '重试', { fontSize: 12 })
        }
      }
      sheetBtn(as.favorite, as.favoriteStr, { fontSize: 13 })
      if (as.link) {
        sheetBtn(as.link, '原文', { fontSize: 13 })
      }
    }

    // -- 编辑弹层 --
    if (data.editor) {
      const ed = data.editor
      sheetMask()
      sheetPanel(ed.panel)
      text.drawText(env, ed.headerText, ed.header.x, centerY(ed.header.y, ed.header.height, 16), 16, C.ink)
      sheetClose(ed.close)
      text.drawText(env, '名称', ed.labels.name.x, centerY(ed.labels.name.y, ed.labels.name.height, 12.5), 12.5, C.ink3)
      sheetInput(ed.name, this.rssEditNameMirror, '名称')
      text.drawText(env, '分组', ed.labels.group.x, centerY(ed.labels.group.y, ed.labels.group.height, 12.5), 12.5, C.ink3)
      sheetInput(ed.group, this.rssEditGroupMirror, '留空为未分组')
      text.drawText(env, '订阅地址', ed.labels.url.x, centerY(ed.labels.url.y, ed.labels.url.height, 12.5), 12.5, C.ink3)
      sheetInput(ed.url, this.rssEditUrlMirror, 'https://…/rss.xml')
      sheetCheck(ed.enabled, v.editor?.enabled !== false)
      text.drawText(env, ed.enabledLabelStr, ed.enabledLabel.x, centerY(ed.enabledLabel.y, ed.enabledLabel.height, 13), 13, C.ink2)
      if (ed.error) {
        text.drawText(env, ed.errorStr, ed.error.x, centerY(ed.error.y, ed.error.height, 12.5), 12.5, C.danger, { maxWidth: ed.error.width })
      }
      sheetBtn(ed.cancel, '取消', { fontSize: 13 })
      sheetPrimary(ed.save, '保存', { fontSize: 13 })
    }

    this.drawPressedAndRing(env, 'home')
    text.flushQuads(env)
  }

  /**
   * #t211a 阅读足迹绘制(镜像 rebuildProfileGeometry 的 rect;可见文字对齐旧 DOM)。
   * 语义 name 已在几何阶段建好;此处只绘制 + drawPressedAndRing('home')。
   */
  private drawProfile(env: SceneEnv, layout: GpuAppShellLayout): void {
    const data = this.profileGeomData
    if (!data) return
    const d = env.draw
    const text = this.text!
    const off = this.scrollOffset
    const v = this.profile ?? buildProfileView(null)
    text.flushQuads(env)
    d.pushClip(layout.main.x, layout.main.y, layout.main.width, layout.main.height)

    // 热力 5 档(0=空,1–4=绿阶;绘制专用,不进 bindings)。
    const HEAT_RGB: UiRgb[] = [
      [228, 230, 224],
      [198, 227, 193],
      [143, 199, 142],
      [92, 163, 105],
      [39, 114, 70],
    ]
    const dt = (
      label: string,
      r: SemanticRect,
      fs: number,
      color: string,
      align: 'left' | 'center' | 'right' = 'left',
      weight: number = 400,
    ): void => {
      if (!label) return
      const x = align === 'center' ? r.x + r.width / 2 : align === 'right' ? r.x + r.width : r.x
      text.drawText(env, label, x, centerY(r.y - off, r.height, fs), fs, color, { align, maxWidth: r.width, weight })
    }
    const card = (r: SemanticRect, radius = 14): void => {
      const y0 = r.y - off
      d.roundRect(r.x, y0, r.width, r.height, radius, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, r.x, y0, r.width, r.height, radius, THEME.line, THEME.paper2)
    }

    // -- 页头:标题 + 刷新钮 --
    dt(PROFILE_PAGE_TITLE, data.heading, 22, C.ink, 'left', 700)
    {
      const r = data.refresh
      const y0 = r.y - off
      if (v.busy) {
        d.roundRect(r.x, y0, r.width, r.height, 10, rgba(THEME.paper2, 110), 1)
        dt(PROFILE_REFRESH_LABEL, r, 13, C.ink3, 'center')
      } else {
        d.roundRect(r.x, y0, r.width, r.height, 10, rgba(THEME.paper2), 1)
        this.strokeRoundRect(env, r.x, y0, r.width, r.height, 10, THEME.line, THEME.paper2)
        dt(PROFILE_REFRESH_LABEL, r, 13, C.ink2, 'center')
      }
    }
    dt(PROFILE_PAGE_SUBTITLE, data.subtitle, 13, C.ink3)

    // -- 快捷 4 钮 --
    const scNames = profileShortcutNames(v.shortcuts)
    const scTexts = [scNames.sources, scNames.storage, scNames.search, scNames.rss]
    data.shortcutRects.forEach((r, i) => {
      const y0 = r.y - off
      d.roundRect(r.x, y0, r.width, r.height, 10, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, r.x, y0, r.width, r.height, 10, THEME.line, THEME.paper2)
      dt(scTexts[i] ?? '', r, 12.5, C.ink2, 'center')
    })

    // -- 摘要 3 格(标签/值/hint 三行)--
    const last7Total = profileLast7TotalMs(v.last7Days)
    const tileDraw = [
      { label: PROFILE_TILE_TODAY, value: formatReadingDuration(v.todayMs), hint: PROFILE_TILE_TODAY_HINT },
      { label: PROFILE_TILE_WEEK7, value: profileShortDuration(last7Total), hint: `日均可读 ${formatReadingDuration(profileLast7DailyAvgMs(last7Total))}` },
      { label: PROFILE_TILE_TOTAL, value: profileShortDuration(v.totalMs), hint: `近 30 天 ${formatReadingDuration(v.last30Ms)}` },
    ]
    data.tileRects.forEach((r, i) => {
      const y0 = r.y - off
      d.roundRect(r.x, y0, r.width, r.height, 12, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, r.x, y0, r.width, r.height, 12, THEME.line, THEME.paper2)
      const t = tileDraw[i]
      if (!t) return
      text.drawText(env, t.label, r.x + r.width / 2, y0 + 10, 12, C.ink3, { align: 'center', maxWidth: r.width - 8 })
      text.drawText(env, t.value, r.x + r.width / 2, y0 + 28, 18, C.ink, { align: 'center', maxWidth: r.width - 8, weight: 700 })
      text.drawText(env, t.hint, r.x + r.width / 2, y0 + 56, 11, C.ink3, { align: 'center', maxWidth: r.width - 8 })
    })

    // -- 加载 / 错误分支 --
    if (data.loading) dt(PROFILE_LOADING_TEXT, data.loading, 13, C.ink3)
    if (data.error) {
      const e = data.error
      const y0 = e.card.y - off
      d.roundRect(e.card.x, y0, e.card.width, e.card.height, 12, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, e.card.x, y0, e.card.width, e.card.height, 12, THEME.line, THEME.paper2)
      dt(v.error, e.text, 13, C.danger)
      const rr = e.retry
      const ry0 = rr.y - off
      d.roundRect(rr.x, ry0, rr.width, rr.height, 10, rgba(THEME.accent), 1)
      dt(PROFILE_RETRY_LABEL, rr, 13, C.paper, 'center')
    }

    // -- 热力卡 --
    if (data.heat) {
      const h = data.heat
      card(h.card)
      dt(PROFILE_HEAT_TITLE, h.title, 15, C.ink, 'left', 600)
      dt(`连续 ${v.streak} 天`, h.streak, 12.5, C.ink3, 'right')
      for (const cell of h.cells) {
        if (!cell.day) continue
        const level = profileHeatLevel(cell.day.ms)
        d.roundRect(cell.rect.x, cell.rect.y - off, cell.rect.width, cell.rect.height, 3, rgba(HEAT_RGB[level] ?? HEAT_RGB[0]), 1)
      }
      // 图例:少 [5 格] 多(装饰)
      const cells = h.legendCells
      if (cells.length > 0) {
        const first = cells[0]
        const last = cells[cells.length - 1]
        const ly = first.y - off
        text.drawText(env, '少', first.x - 6, centerY(ly, first.height, 11), 11, C.ink3, { align: 'right' })
        cells.forEach((cr, i) => {
          d.roundRect(cr.x, cr.y - off, cr.width, cr.height, 2, rgba(HEAT_RGB[i] ?? HEAT_RGB[0]), 1)
        })
        text.drawText(env, '多', last.x + last.width + 6, centerY(ly, last.height, 11), 11, C.ink3)
      }
    }

    // -- 近 7 天卡 --
    if (data.week) {
      const w = data.week
      card(w.card)
      dt(PROFILE_WEEK_TITLE, w.title, 15, C.ink, 'left', 600)
      dt(`近 30 天 ${formatReadingDuration(v.last30Ms)}`, w.last30, 12.5, C.ink3, 'right')
      w.cols.forEach((col, i) => {
        const day = v.last7Days[i]
        d.roundRect(col.track.x, col.track.y - off, col.track.width, col.track.height, 4, rgba(THEME.line, 60), 1)
        if (col.bar.height > 0) d.roundRect(col.bar.x, col.bar.y - off, col.bar.width, col.bar.height, 4, rgba(THEME.accent), 1)
        if (day) {
          dt(profileCompactDuration(day.ms), col.value, 11, C.ink3, 'center')
          dt(day.label, col.label, 11, C.ink3, 'center')
        }
      })
    }

    // -- 时段卡 --
    if (data.hours) {
      const hc = data.hours
      card(hc.card)
      dt(PROFILE_HOURS_TITLE, hc.title, 15, C.ink, 'left', 600)
      dt(PROFILE_HOURS_SUB, hc.sub, 12.5, C.ink3, 'right')
      if (hc.empty) {
        dt(PROFILE_HOURS_EMPTY, hc.empty, 13, C.ink3)
      } else {
        hc.cols.forEach((col, hour) => {
          d.roundRect(col.track.x, col.track.y - off, col.track.width, col.track.height, 3, rgba(THEME.line, 60), 1)
          if (col.bar.height > 0) d.roundRect(col.bar.x, col.bar.y - off, col.bar.width, col.bar.height, 3, rgba(THEME.accent), 1)
          if (hour % PROFILE_HOUR_LABEL_EVERY === 0) dt(String(hour), col.label, 10, C.ink3, 'center')
        })
      }
    }

    // -- 排行卡 --
    if (data.books) {
      const b = data.books
      card(b.card)
      dt(PROFILE_BOOKS_TITLE, b.title, 15, C.ink, 'left', 600)
      dt(`${v.books.length} 本`, b.count, 12.5, C.ink3, 'right')
      if (b.empty) {
        dt(PROFILE_BOOKS_EMPTY, b.empty, 13, C.ink3)
      } else {
        const visible = profileVisibleBooks(v.books, v.booksExpanded)
        b.rows.forEach((r, i) => {
          const book = visible[i]
          if (!book) return
          const y0 = r.y - off
          d.roundRect(r.x, y0, r.width, r.height, 10, rgba(THEME.paper), 1)
          this.strokeRoundRect(env, r.x, y0, r.width, r.height, 10, THEME.line, THEME.paper)
          const nameX = r.x + 12
          const nameMax = r.width - 120
          text.drawText(env, book.name, nameX, y0 + 9, 14, book.deleted ? C.ink3 : C.ink, { maxWidth: nameMax })
          if (book.deleted) {
            const nameW = text.measure(book.name, 14)
            const badgeX = nameX + Math.min(nameW + 6, nameMax)
            d.roundRect(badgeX, y0 + 9, 52, 18, 5, rgba(THEME.danger, 40), 1)
            text.drawText(env, '已删除', badgeX + 26, centerY(y0 + 9, 18, 11), 11, C.danger, { align: 'center' })
          }
          text.drawText(env, formatReadingDuration(book.readMs), r.x + r.width - 12, y0 + 9, 13, C.ink2, { align: 'right' })
          const chapter = book.chapterTitle || `第 ${book.chapterIndex + 1} 章`
          text.drawText(env, `${book.percent}% · ${chapter}`, nameX, y0 + 32, 12, C.ink3, { maxWidth: r.width - 150 })
          if (book.lastReadAt) text.drawText(env, `最后阅读 ${profileStatDate(book.lastReadAt)}`, r.x + r.width - 12, y0 + 32, 12, C.ink3, { align: 'right' })
        })
      }
      if (b.more) {
        const mr = b.more
        const my0 = mr.y - off
        d.roundRect(mr.x, my0, mr.width, mr.height, 999, rgba(THEME.paper2), 1)
        this.strokeRoundRect(env, mr.x, my0, mr.width, mr.height, 999, THEME.line, THEME.paper2)
        dt(profileMoreText(v.booksExpanded), mr, 13, C.ink2, 'center')
      }
    }

    // -- 会话卡 --
    if (data.sessions) {
      const s = data.sessions
      card(s.card)
      dt(PROFILE_SESSIONS_TITLE, s.title, 15, C.ink)
      dt(PROFILE_SESSIONS_SUB, s.sub, 12.5, C.ink3, 'right')
      if (s.empty) {
        dt(PROFILE_SESSIONS_EMPTY, s.empty, 13, C.ink3)
      } else {
        const list = profileSessionList(v.sessions)
        s.rows.forEach((r, i) => {
          const sess = list[i]
          if (!sess) return
          const y0 = r.y - off
          d.roundRect(r.x, y0, r.width, r.height, 10, rgba(THEME.paper), 1)
          this.strokeRoundRect(env, r.x, y0, r.width, r.height, 10, THEME.line, THEME.paper)
          text.drawText(env, sess.bookName || '未知书目', r.x + 12, y0 + 8, 14, C.ink, { maxWidth: r.width - 110 })
          text.drawText(env, formatReadingDuration(sess.ms), r.x + r.width - 12, y0 + 8, 13, C.ink2, { align: 'right' })
          const range = profileSessionRange(sess)
          const chapter = sess.chapterTitle ? ` · ${sess.chapterTitle}` : ''
          text.drawText(env, `${range}${chapter}`, r.x + 12, y0 + 28, 12, C.ink3, { maxWidth: r.width - 24 })
        })
      }
    }

    // ============ #t211b 四卡(与 rebuildProfileGeometry 同序追加) ============

    // -- 笔记与划线卡 --
    if (data.notes) {
      const n = data.notes
      card(n.card)
      dt(PROFILE_NOTES_TITLE, n.title, 15, C.ink)
      dt(`${v.notes.list.length} 条`, n.count, 12.5, C.ink3, 'right')
      // 刷新钮(busy 禁用 + 「加载中…」。)
      const nr = n.refresh
      const ny0 = nr.y - off
      const nBusy = v.notes.busy
      d.roundRect(nr.x, ny0, nr.width, nr.height, 999, rgba(nBusy ? THEME.paper2 : THEME.accentSoft), 1)
      this.strokeRoundRect(env, nr.x, ny0, nr.width, nr.height, 999, THEME.line, THEME.paper2)
      text.drawText(env, profileNotesRefreshText(nBusy), nr.x + nr.width / 2, centerY(ny0, nr.height, 12), 12, nBusy ? C.ink3 : C.ink2, { align: 'center' })
      if (n.error) {
        dt(v.notes.error, n.error, 13, C.danger)
      } else if (n.empty) {
        dt(PROFILE_NOTES_EMPTY, n.empty, 13, C.ink3)
      } else {
        const noteList = v.notes.list
        n.rows.forEach((r, i) => {
          const note = noteList[i]
          if (!note) return
          const y0 = r.y - off
          d.roundRect(r.x, y0, r.width, r.height, 10, rgba(THEME.paper), 1)
          this.strokeRoundRect(env, r.x, y0, r.width, r.height, 10, THEME.line, THEME.paper)
          // tag 徽标(划线/笔记)。
          const tag = profileNoteLabel(note)
          const tagW = Math.ceil(text.measure(tag, 11)) + 14
          d.roundRect(r.x + 12, y0 + 10, tagW, 18, 5, rgba(THEME.accentSoft), 1)
          text.drawText(env, tag, r.x + 12 + tagW / 2, centerY(y0 + 10, 18, 11), 11, C.ink2, { align: 'center' })
          // 引文(无 quote/content 时助手给「(空)」,恒非空)。
          text.drawText(env, profileNoteQuote(note), r.x + 12 + tagW + 8, y0 + 10, 13, C.ink, { maxWidth: r.width - tagW - 32 })
          // 笔记正文(仅 type==='note' 且有 content)。
          const body = profileNoteBody(note)
          if (body) text.drawText(env, body, r.x + 12, y0 + 32, 12, C.ink2, { maxWidth: r.width - 170 })
          // meta(书目 · 章 · 日期)。
          text.drawText(env, profileNoteMeta(note), r.x + 12, y0 + 54, 11, C.ink3, { maxWidth: r.width - 170 })
          // 行内按钮(原文/编辑/✕;几何与 rebuild 同式:行底右侧)。
          const bY = y0 + r.height - 38
          const bRight = r.x + r.width - 12
          const mini = (bx: number, bw: number, label: string): void => {
            d.roundRect(bx, bY, bw, 28, 999, rgba(THEME.paper2), 1)
            this.strokeRoundRect(env, bx, bY, bw, 28, 999, THEME.line, THEME.paper2)
            text.drawText(env, label, bx + bw / 2, centerY(bY, 28, 12), 12, C.ink2, { align: 'center' })
          }
          mini(bRight - 140, 48, PROFILE_NOTE_JUMP_LABEL)
          mini(bRight - 86, 48, PROFILE_NOTE_EDIT_LABEL)
          mini(bRight - 32, 32, PROFILE_NOTE_REMOVE_LABEL)
        })
      }
    }

    // -- 设置入口卡 --
    if (data.entries) {
      const e = data.entries
      card(e.card)
      dt(PROFILE_ENTRIES_TITLE, e.title, 15, C.ink)
      dt(PROFILE_ENTRIES_SUB, e.sub, 12.5, C.ink3, 'right')
      dt(v.settings.storageSummary, e.summary, 13, C.ink2)
      if (e.warning) dt(v.settings.quotaWarning, e.warning, 12.5, C.danger)
      const drawEntryBtn = (rect: SemanticRect, label: string): void => {
        const y0 = rect.y - off
        d.roundRect(rect.x, y0, rect.width, rect.height, 999, rgba(THEME.paper2), 1)
        this.strokeRoundRect(env, rect.x, y0, rect.width, rect.height, 999, THEME.line, THEME.paper2)
        text.drawText(env, label, rect.x + rect.width / 2, centerY(y0, rect.height, 13), 13, C.ink2, { align: 'center' })
      }
      drawEntryBtn(e.storage, PROFILE_STORAGE_LABEL)
      drawEntryBtn(e.autoTask, PROFILE_AUTO_TASK_BUTTON_LABEL)
      drawEntryBtn(e.aboutButton, PROFILE_ABOUT_BUTTON_LABEL)
      // 主题钮(选中 primary 高亮;checked 语义同旧 aria-pressed)。
      e.themes.forEach((t) => {
        const sel = v.settings.theme === t.name
        const y0 = t.rect.y - off
        d.roundRect(t.rect.x, y0, t.rect.width, t.rect.height, 999, rgba(sel ? THEME.accent : THEME.paper2), 1)
        this.strokeRoundRect(env, t.rect.x, y0, t.rect.width, t.rect.height, 999, sel ? THEME.accent : THEME.line, sel ? THEME.accent : THEME.paper2)
        text.drawText(env, profileThemeName(t.name), t.rect.x + t.rect.width / 2, centerY(y0, t.rect.height, 13), 13, sel ? C.paper : C.ink2, { align: 'center' })
      })
      dt(profileAboutLine(v.settings.version, v.settings.dataDir), e.about, 12, C.ink3)
    }

    // -- 自动任务卡 --
    if (data.autoTask) {
      const at = data.autoTask
      card(at.card)
      dt(PROFILE_AUTO_TASK_TITLE, at.title, 15, C.ink)
      dt(PROFILE_AUTO_TASK_SUB, at.sub, 12.5, C.ink3, 'right')
      // 启用 checkbox(按钮表示:方框+勾+label;checked 语义,点击上抛 {checked: !enabled})。
      const er = at.enable
      const ey0 = er.y - off
      const checked = v.autoTask.enabled
      const boxSize = 20
      const boxY = ey0 + (er.height - boxSize) / 2
      d.roundRect(er.x, boxY, boxSize, boxSize, 5, rgba(checked ? THEME.accent : THEME.paper), 1)
      this.strokeRoundRect(env, er.x, boxY, boxSize, boxSize, 5, checked ? THEME.accent : THEME.line, THEME.paper)
      if (checked) text.drawText(env, '✓', er.x + boxSize / 2, centerY(boxY, boxSize, 13), 13, C.paper, { align: 'center' })
      text.drawText(env, PROFILE_AUTO_TASK_ENABLE_LABEL, er.x + boxSize + 8, centerY(ey0, er.height, 13), 13, C.ink)
      // interval/target 标签(仅绘制;select 为原生字段,aria-label 由字段规格给)。
      text.drawText(env, PROFILE_AUTO_TASK_INTERVAL_ARIA, at.interval.x, at.interval.y - off - 20, 11, C.ink3)
      text.drawText(env, PROFILE_AUTO_TASK_TARGET_ARIA, at.target.x, at.target.y - off - 20, 11, C.ink3)
      // 立即执行钮(busy 禁用 + 「执行中…」。)
      const rr = at.run
      const ry0 = rr.y - off
      const rBusy = v.autoTask.busy
      d.roundRect(rr.x, ry0, rr.width, rr.height, 999, rgba(rBusy ? THEME.paper2 : THEME.accentSoft), 1)
      this.strokeRoundRect(env, rr.x, ry0, rr.width, rr.height, 999, THEME.line, THEME.paper2)
      text.drawText(env, profileAutoTaskRunText(rBusy), rr.x + rr.width / 2, centerY(ry0, rr.height, 13), 13, rBusy ? C.ink3 : C.ink2, { align: 'center' })
      if (at.notice) dt(v.autoTask.notice, at.notice, 12.5, C.ink2)
      else if (at.last) dt(profileAutoTaskLastText(v.autoTask), at.last, 12.5, C.ink3)
    }

    // -- 清空统计卡 --
    if (data.statsClear) {
      const sc = data.statsClear
      card(sc.card)
      dt(PROFILE_STATS_CLEAR_TITLE, sc.title, 15, C.ink)
      dt(PROFILE_STATS_CLEAR_SUB, sc.sub, 12.5, C.ink3, 'right')
      if (sc.open) {
        const or0 = sc.open
        const oy0 = or0.y - off
        // ghost danger 钮。
        d.roundRect(or0.x, oy0, or0.width, or0.height, 999, rgba(THEME.paper), 1)
        this.strokeRoundRect(env, or0.x, oy0, or0.width, or0.height, 999, THEME.danger, THEME.paper)
        text.drawText(env, PROFILE_STATS_CLEAR_OPEN_LABEL, or0.x + or0.width / 2, centerY(oy0, or0.height, 13), 13, C.danger, { align: 'center' })
      } else if (sc.confirmText && sc.confirm && sc.cancel) {
        dt(PROFILE_STATS_CLEAR_CONFIRM_TEXT, sc.confirmText, 13, C.ink2)
        const cr = sc.confirm
        const cy0 = cr.y - off
        const cBusy = v.statsClear.busy
        d.roundRect(cr.x, cy0, cr.width, cr.height, 999, rgba(cBusy ? THEME.paper2 : THEME.danger), 1)
        this.strokeRoundRect(env, cr.x, cy0, cr.width, cr.height, 999, cBusy ? THEME.line : THEME.danger, THEME.paper2)
        text.drawText(env, profileStatsClearConfirmText(cBusy), cr.x + cr.width / 2, centerY(cy0, cr.height, 13), 13, cBusy ? C.ink3 : C.paper, { align: 'center' })
        const xr = sc.cancel
        const xy0 = xr.y - off
        d.roundRect(xr.x, xy0, xr.width, xr.height, 999, rgba(THEME.paper2), 1)
        this.strokeRoundRect(env, xr.x, xy0, xr.width, xr.height, 999, THEME.line, THEME.paper2)
        text.drawText(env, PROFILE_STATS_CLEAR_CANCEL_LABEL, xr.x + xr.width / 2, centerY(xy0, xr.height, 13), 13, cBusy ? C.ink3 : C.ink2, { align: 'center' })
      }
    }

    // -- #t211c 备份卡(备份 + 导入;追加在 t211b 四卡之后) --
    if (data.backup) {
      const bk = data.backup
      const bkV = v.backup
      const bkIV = v.backupImport
      const bkMeasure = (t: string, s: number): number => text.measure(t, s)
      // 折行段(muted 说明/错误/跳过;行高 18 与几何一致)。
      const bkDrawWrapped = (s: string, r: SemanticRect, fs: number, color: string): void => {
        if (!s) return
        const lines = wrapText(s, r.width, fs, bkMeasure)
        const y0 = r.y - off
        lines.forEach((line, i) => {
          text.drawText(env, line, r.x, y0 + i * 18 + 2, fs, color, { maxWidth: r.width })
        })
      }
      // 状态 tag(软样式=非 running;running=accent 实底)。
      const bkDrawTag = (s: string, r: SemanticRect, running: boolean): void => {
        const y0 = r.y - off
        d.roundRect(r.x, y0, r.width, r.height, 999, rgba(running ? THEME.accent : THEME.accentSoft), 1)
        text.drawText(env, s, r.x + r.width / 2, centerY(y0, r.height, 11.5), 11.5, running ? C.paper : C.ink2, { align: 'center' })
      }
      // 进度条(mo-download-bar 风格;fill=pct>0 才画)。
      const bkDrawBar = (r: SemanticRect, pct: number): void => {
        const y0 = r.y - off
        d.roundRect(r.x, y0, r.width, r.height, 999, rgba(THEME.line), 1)
        if (pct > 0) {
          const fw = Math.max(5, Math.round(r.width * pct / 100))
          d.roundRect(r.x, y0, fw, r.height, 999, rgba(THEME.accent), 1)
        }
      }
      // 按钮(ghost 默认;primary=accent 边 paper 字;disabled=paper2 边 ink3 字)。
      const bkDrawBtn = (rect: SemanticRect, label: string, primary: boolean, disabled: boolean): void => {
        const y0 = rect.y - off
        d.roundRect(rect.x, y0, rect.width, rect.height, 999, rgba(disabled ? THEME.paper2 : primary ? THEME.accent : THEME.paper2), 1)
        this.strokeRoundRect(env, rect.x, y0, rect.width, rect.height, 999, disabled ? THEME.line : primary ? THEME.accent : THEME.line, disabled ? THEME.paper2 : primary ? THEME.accent : THEME.paper2)
        text.drawText(env, label, rect.x + rect.width / 2, centerY(y0, rect.height, 13), 13, disabled ? C.ink3 : primary ? C.paper : C.ink2, { align: 'center' })
      }
      card(bk.card)
      dt(PROFILE_BACKUP_TITLE, bk.title, 15, C.ink)
      dt(PROFILE_BACKUP_SUB, bk.sub, 12.5, C.ink3, 'right')
      bkDrawWrapped(PROFILE_BACKUP_NOTE, bk.note, 12.5, C.ink2)
      if (bk.noFont) bkDrawWrapped(PROFILE_BACKUP_NO_FONT, bk.noFont, 12.5, C.ink3)
      bkDrawWrapped(PROFILE_BACKUP_LINK_NOTE, bk.linkNote, 12.5, C.ink3)
      // 密码行(字段为原生字段自绘可见框;此处只画 hint)。
      dt(PROFILE_BACKUP_PASSWORD_HINT, bk.passwordHint, 12.5, C.ink3)
      // 按钮行:完整(primary,busy 文案)/轻量(ghost)。
      const bkFullDisabled = bkV.busy || bkV.running
      bkDrawBtn(bk.startFull, bkV.busy ? PROFILE_BACKUP_FULL_BUSY : PROFILE_BACKUP_FULL_LABEL, true, bkFullDisabled)
      bkDrawBtn(bk.startLight, PROFILE_BACKUP_LIGHT_LABEL, false, bkFullDisabled)
      dt(PROFILE_BACKUP_LIGHT_HINT, bk.lightHint, 12.5, C.ink3)
      if (bk.message) bkDrawWrapped(bkV.message ?? '', bk.message, 12.5, C.ink2)
      // 导入行(ghost)+ hint;导入密码行(原生字段);导入 message。
      bkDrawBtn(bk.importStart, PROFILE_BACKUP_IMPORT_LABEL, false, bkIV.busy || bkIV.running)
      dt(PROFILE_BACKUP_IMPORT_HINT, bk.importHint, 12.5, C.ink3)
      if (bk.importMessage) bkDrawWrapped(bkIV.message ?? '', bk.importMessage, 12.5, C.ink2)
      // 导入进度(backup-import-progress)。
      if (bk.importProgress) {
        const ip = bk.importProgress
        dt(`${bkIV.percent}%`, { x: bk.importProgress.bar.x, y: ip.bar.y - 24, width: 60, height: 18 }, 12.5, C.ink3, 'right')
        bkDrawTag(bkIV.statusText, ip.status, bkIV.running)
        if (ip.stage && bkIV.stageText) text.drawText(env, bkIV.stageText, ip.stage.x, centerY(ip.stage.y - off, ip.stage.height, 12.5), 12.5, C.ink3)
        bkDrawBar(ip.bar, bkIV.percent)
        if (ip.error) bkDrawWrapped(bkIV.error ?? PROFILE_BACKUP_IMPORT_ERROR_FALLBACK, ip.error, 12.5, C.danger)
        if (ip.retry) bkDrawBtn(ip.retry, PROFILE_BACKUP_RETRY_LABEL, false, bkIV.busy)
        if (ip.cancel) bkDrawBtn(ip.cancel, PROFILE_BACKUP_IMPORT_CANCEL_LABEL, false, bkIV.busy && !bkIV.uploading)
      }
      // 备份进度(backup-progress;kind 文案只画不挂节点,percent 右侧)。
      if (bk.progress) {
        const bp = bk.progress
        dt(`${bkV.percent}%`, { x: bk.progress.bar.x, y: bp.bar.y - 24, width: 60, height: 18 }, 12.5, C.ink3, 'right')
        bkDrawTag(bkV.statusText, bp.status, bkV.running)
        text.drawText(env, bkV.light ? PROFILE_BACKUP_LIGHT_LABEL : PROFILE_BACKUP_FULL_LABEL, bp.status.x + bp.status.width + 10, centerY(bp.status.y - off, bp.status.height, 12.5), 12.5, C.ink3)
        if (bp.stage && bkV.stageText) text.drawText(env, bkV.stageText, bp.stage.x, centerY(bp.stage.y - off, bp.stage.height, 12.5), 12.5, C.ink3)
        bkDrawBar(bp.bar, bkV.percent)
        if (bp.skipped) bkDrawWrapped(bkV.skippedNote ?? '', bp.skipped, 12.5, C.ink3)
        if (bp.error) bkDrawWrapped(bkV.error ?? PROFILE_BACKUP_ERROR_FALLBACK, bp.error, 12.5, C.danger)
        if (bp.retry) bkDrawBtn(bp.retry, PROFILE_BACKUP_RETRY_LABEL, false, bkV.busy)
        if (bp.cancel) bkDrawBtn(bp.cancel, PROFILE_BACKUP_IMPORT_CANCEL_LABEL, false, bkV.busy)
        if (bp.download) bkDrawBtn(bp.download, PROFILE_BACKUP_DOWNLOAD_LABEL, true, bkV.busy)
        if (bp.downloadRetry) bkDrawBtn(bp.downloadRetry, PROFILE_BACKUP_DOWNLOAD_RETRY_LABEL, false, bkV.busy)
        if (bp.fileName) bkDrawWrapped(bkV.fileName ?? '', bp.fileName, 12.5, C.ink3)
      }
    }

    // -- #t211d WebDAV 卡(追加在备份卡之后) --
    if (data.webdav) {
      const wd = data.webdav
      const wdV = v.webdav
      const wdTr = wdV.transfer
      // 折行段(说明/错误/消息;行高 18 与几何一致)。
      const wdDrawWrapped = (s: string, r: SemanticRect, fs: number, color: string): void => {
        if (!s) return
        const lines = wrapText(s, r.width, fs, (t, sz) => text.measure(t, sz))
        const y0 = r.y - off
        lines.forEach((line, i) => {
          text.drawText(env, line, r.x, y0 + i * 18 + 2, fs, color, { maxWidth: r.width })
        })
      }
      // 状态 tag(软样式=非 running;running=accent 实底)。
      const wdDrawTag = (s: string, r: SemanticRect, running: boolean): void => {
        const y0 = r.y - off
        d.roundRect(r.x, y0, r.width, r.height, 999, rgba(running ? THEME.accent : THEME.accentSoft), 1)
        text.drawText(env, s, r.x + r.width / 2, centerY(y0, r.height, 11.5), 11.5, running ? C.paper : C.ink2, { align: 'center' })
      }
      // 进度条(mo-download-bar 风格;fill=pct>0 才画)。
      const wdDrawBar = (r: SemanticRect, pct: number): void => {
        const y0 = r.y - off
        d.roundRect(r.x, y0, r.width, r.height, 999, rgba(THEME.line), 1)
        if (pct > 0) {
          const fw = Math.max(5, Math.round(r.width * pct / 100))
          d.roundRect(r.x, y0, fw, r.height, 999, rgba(THEME.accent), 1)
        }
      }
      // 按钮(ghost 默认;primary=accent 底 paper 字;danger=危险描边 paper 底 danger 字;disabled=paper2 边 ink3 字)。
      const wdDrawBtn = (rect: SemanticRect, label: string, kind: 'ghost' | 'primary' | 'danger' | 'dangerSolid', disabled: boolean): void => {
        const y0 = rect.y - off
        const fill = disabled ? THEME.paper2 : kind === 'primary' ? THEME.accent : kind === 'dangerSolid' ? THEME.danger : THEME.paper2
        const stroke = disabled ? THEME.line : kind === 'primary' ? THEME.accent : kind === 'danger' || kind === 'dangerSolid' ? THEME.danger : THEME.line
        const fg = disabled ? C.ink3 : kind === 'primary' || kind === 'dangerSolid' ? C.paper : kind === 'danger' ? C.danger : C.ink2
        d.roundRect(rect.x, y0, rect.width, rect.height, 999, rgba(fill), 1)
        this.strokeRoundRect(env, rect.x, y0, rect.width, rect.height, 999, stroke, kind === 'danger' ? THEME.paper : fill)
        text.drawText(env, label, rect.x + rect.width / 2, centerY(y0, rect.height, 13), 13, fg, { align: 'center' })
      }
      card(wd.card)
      dt(PROFILE_WEBDAV_TITLE, wd.title, 15, C.ink)
      dt(wdV.statusText, wd.status, 12.5, wdV.configured ? C.ink2 : C.ink3, 'right')
      wdDrawWrapped(PROFILE_WEBDAV_NOTE, wd.note, 12.5, C.ink2)
      // 字段标签(仅绘制;原生字段自绘可见框)。
      dt(PROFILE_WEBDAV_URL_LABEL, wd.urlLabel, 11, C.ink3)
      dt(PROFILE_WEBDAV_USERNAME_LABEL, wd.usernameLabel, 11, C.ink3)
      dt(PROFILE_WEBDAV_PASSWORD_LABEL, wd.passwordLabel, 11, C.ink3)
      // 允许私网 checkbox(按钮表示:方框+勾+label;checked 语义)。
      {
        const er = wd.allowPrivate
        const ey0 = er.y - off
        const checked = wdV.draft.allowPrivate
        const boxSize = 20
        const boxY = ey0 + (er.height - boxSize) / 2
        d.roundRect(er.x, boxY, boxSize, boxSize, 5, rgba(checked ? THEME.accent : THEME.paper), 1)
        this.strokeRoundRect(env, er.x, boxY, boxSize, boxSize, 5, checked ? THEME.accent : THEME.line, THEME.paper)
        if (checked) text.drawText(env, '✓', er.x + boxSize / 2, centerY(boxY, boxSize, 13), 13, C.paper, { align: 'center' })
        text.drawText(env, PROFILE_WEBDAV_ALLOW_PRIVATE_LABEL, er.x + boxSize + 8, centerY(ey0, er.height, 13), 13, C.ink)
      }
      if (wd.privateNote) wdDrawWrapped(PROFILE_WEBDAV_PRIVATE_NOTE, wd.privateNote, 12.5, C.ink3)
      // 按钮行:保存(primary,saving 文案)/测试(ghost)/清空配置(ghost danger;clearOpen 时让位确认行)。
      wdDrawBtn(wd.save, wdV.saveLabel, 'primary', wdV.saveDisabled)
      wdDrawBtn(wd.test, wdV.testLabel, 'ghost', wdV.testDisabled)
      if (wdV.clearOpen) {
        // 清空确认行:说明 + 确认(danger 实底,saving 禁用)/取消(ghost,旧 DOM 无 disabled)。
        if (wd.confirmNote) wdDrawWrapped(PROFILE_WEBDAV_CLEAR_CONFIRM_NOTE, wd.confirmNote, 12.5, C.ink2)
        if (wd.confirm) wdDrawBtn(wd.confirm, PROFILE_WEBDAV_CLEAR_CONFIRM_LABEL, 'dangerSolid', wdV.saving)
        if (wd.cancel) wdDrawBtn(wd.cancel, PROFILE_WEBDAV_CLEAR_CANCEL_LABEL, 'ghost', false)
      } else if (wd.clearOpen) {
        // 清空配置钮(几何按 !clearOpen 才给 rect;saving 禁用,旧 DOM disabled=webdavSaving)。
        wdDrawBtn(wd.clearOpen, PROFILE_WEBDAV_CLEAR_OPEN_LABEL, 'danger', wdV.saving)
      }
      // 测试结果(tag + text)。
      if (wd.testResult && wd.testResultTag && wd.testResultText && wdV.test) {
        const ok = wdV.test.ok
        const tr0 = wd.testResultTag
        const y0 = tr0.y - off
        d.roundRect(tr0.x, y0, tr0.width, tr0.height, 999, rgba(ok ? THEME.accentSoft : THEME.danger), 1)
        text.drawText(env, ok ? PROFILE_WEBDAV_TEST_OK : PROFILE_WEBDAV_TEST_FAIL, tr0.x + tr0.width / 2, centerY(y0, tr0.height, 11.5), 11.5, ok ? C.ink2 : C.paper, { align: 'center' })
        wdDrawWrapped(wdV.test.text, wd.testResultText, 12.5, ok ? C.ink2 : C.danger)
      }
      if (wd.error) wdDrawWrapped(wdV.error, wd.error, 12.5, C.danger)
      if (wd.message) wdDrawWrapped(wdV.message, wd.message, 12.5, C.ink2)
      // 传输区(子框;内边距 14,几何同 rebuild)。
      {
        const y0 = wd.transfer.box.y - off
        d.roundRect(wd.transfer.box.x, y0, wd.transfer.box.width, wd.transfer.box.height, 10, rgba(THEME.paper), 1)
        this.strokeRoundRect(env, wd.transfer.box.x, y0, wd.transfer.box.width, wd.transfer.box.height, 10, THEME.line, THEME.paper)
      }
      dt(PROFILE_WEBDAV_TRANSFER_TITLE, wd.transfer.title, 14, C.ink)
      wdDrawWrapped(PROFILE_WEBDAV_TRANSFER_NOTE, wd.transfer.note, 12.5, C.ink3)
      wdDrawBtn(wd.transfer.upload, PROFILE_WEBDAV_UPLOAD_LABEL, 'primary', wdV.uploadDisabled)
      wdDrawWrapped(wdV.uploadNote, wd.transfer.uploadNote, 12.5, C.ink3)
      dt(PROFILE_WEBDAV_DOWNLOAD_NAME_ARIA, wd.transfer.downloadNameLabel, 11, C.ink3)
      wdDrawBtn(wd.transfer.download, PROFILE_WEBDAV_DOWNLOAD_LABEL, 'ghost', wdV.downloadDisabled)
      dt(PROFILE_WEBDAV_DOWNLOAD_PASSWORD_LABEL, wd.transfer.downloadPasswordLabel, 11, C.ink3)
      wdDrawWrapped(PROFILE_WEBDAV_DOWNLOAD_NOTE, wd.transfer.downloadNote, 12.5, C.ink3)
      // 传输进度(job 非 null 才在)。
      if (wd.transfer.progress) {
        const pr = wd.transfer.progress
        if (pr.percent) dt(`${wdTr.percent}%`, pr.percent, 12.5, C.ink3, 'right')
        wdDrawTag(wdTr.statusText, pr.status, wdTr.running)
        text.drawText(env, wdTr.directionText, pr.direction.x, centerY(pr.direction.y - off, pr.direction.height, 12.5), 12.5, C.ink2)
        if (pr.stage && wdTr.stageText) text.drawText(env, wdTr.stageText, pr.stage.x, centerY(pr.stage.y - off, pr.stage.height, 12.5), 12.5, C.ink3)
        if (pr.bytes && wdTr.bytesText) text.drawText(env, wdTr.bytesText, pr.bytes.x, centerY(pr.bytes.y - off, pr.bytes.height, 12.5), 12.5, C.ink3)
        if (pr.bar) wdDrawBar(pr.bar, wdTr.percent)
        if (pr.cancel) wdDrawBtn(pr.cancel, PROFILE_WEBDAV_TRANSFER_CANCEL_LABEL, 'danger', wdTr.cancelDisabled)
        if (pr.cancelNote) wdDrawWrapped(PROFILE_WEBDAV_TRANSFER_CANCEL_NOTE, pr.cancelNote, 12.5, C.ink3)
        if (pr.confirmNote) wdDrawWrapped(wdTr.confirmNote, pr.confirmNote, 12.5, C.ink2)
        if (pr.confirm) wdDrawBtn(pr.confirm, PROFILE_WEBDAV_CONFIRM_LABEL, 'primary', wdTr.confirmDisabled)
        if (pr.dismiss) wdDrawBtn(pr.dismiss, PROFILE_WEBDAV_TRANSFER_CANCEL_LABEL, 'ghost', wdTr.dismissDisabled)
        if (pr.error) wdDrawWrapped(wdTr.error, pr.error, 12.5, C.danger)
        if (pr.retry) wdDrawBtn(pr.retry, PROFILE_WEBDAV_RETRY_LABEL, 'ghost', wdTr.retryDisabled)
      }
      if (wd.transfer.message) wdDrawWrapped(wdTr.message, wd.transfer.message, 12.5, C.ink2)
    }

    d.popClip()
    this.drawPressedAndRing(env, 'home')
    text.flushQuads(env)
  }

  /**
   * #t211e storage 页绘制(旧 App.vue storage-pane @cb276c2 L11411–11630 口径):
   * 单列卡,与 profile 页同绘制惯用法(paper2 卡 / line 边 / ghost 钮 / accent 进度条)。
   * 禁用守卫由 storageControlAction(action=null)承担,这里只画禁用外观
   * (paper2@110 底 + ink3 字),不改共享 activate(卡 §4)。
   * quota-input 为原生字段(NativeInputLayer 自绘可见框),壳只画 GB 单位与保存钮。
   */
  private drawStorage(env: SceneEnv, layout: GpuAppShellLayout): void {
    const data = this.storageGeomData
    if (!data) return
    const d = env.draw
    const text = this.text!
    const v = this.storage ?? buildStorageView(null)
    const off = this.scrollOffset
    text.flushQuads(env)
    d.pushClip(layout.main.x, layout.main.y, layout.main.width, layout.main.height)

    const measure = (t: string, s: number): number => text.measure(t, s)
    const dt = (label: string, r: SemanticRect, fs: number, color: string, align: 'left' | 'center' | 'right' = 'left'): void => {
      if (!label) return
      const x = align === 'center' ? r.x + r.width / 2 : align === 'right' ? r.x + r.width : r.x
      text.drawText(env, label, x, centerY(r.y - off, r.height, fs), fs, color, { align, maxWidth: r.width })
    }
    const card = (r: SemanticRect, radius = 14): void => {
      const y0 = r.y - off
      d.roundRect(r.x, y0, r.width, r.height, radius, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, r.x, y0, r.width, r.height, radius, THEME.line, THEME.paper2)
    }
    const rowCard = (r: SemanticRect): void => {
      const y0 = r.y - off
      d.roundRect(r.x, y0, r.width, r.height, 10, rgba(THEME.paper), 1)
      this.strokeRoundRect(env, r.x, y0, r.width, r.height, 10, THEME.line, THEME.paper)
    }
    // 折行段(说明/警告/消息;行高 18 与几何一致)。
    const wrapped = (s: string, r: SemanticRect | null, fs: number, color: string): void => {
      if (!s || !r) return
      const y0 = r.y - off
      wrapText(s, r.width, fs, measure).forEach((line, i) => {
        if (!line) return
        text.drawText(env, line, r.x, y0 + i * 18 + 2, fs, color, { maxWidth: r.width })
      })
    }
    // 按钮(ghost 默认;primary=accent 底 paper 字;danger=danger 边 paper 底;dangerSolid=danger 底;disabled=paper2@110 底 ink3 字)。
    const btn = (rect: SemanticRect, label: string, kind: 'ghost' | 'primary' | 'danger' | 'dangerSolid', disabled: boolean): void => {
      const y0 = rect.y - off
      if (disabled) {
        d.roundRect(rect.x, y0, rect.width, rect.height, 10, rgba(THEME.paper2, 110), 1)
        dt(label, rect, 13, C.ink3, 'center')
        return
      }
      if (kind === 'primary') {
        d.roundRect(rect.x, y0, rect.width, rect.height, 10, rgba(THEME.accent), 1)
        dt(label, rect, 13, C.paper, 'center')
        return
      }
      if (kind === 'dangerSolid') {
        d.roundRect(rect.x, y0, rect.width, rect.height, 10, rgba(THEME.danger), 1)
        dt(label, rect, 13, C.paper, 'center')
        return
      }
      if (kind === 'danger') {
        d.roundRect(rect.x, y0, rect.width, rect.height, 10, rgba(THEME.paper), 1)
        this.strokeRoundRect(env, rect.x, y0, rect.width, rect.height, 10, THEME.danger, THEME.paper)
        dt(label, rect, 13, C.danger, 'center')
        return
      }
      d.roundRect(rect.x, y0, rect.width, rect.height, 10, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, rect.x, y0, rect.width, rect.height, 10, THEME.line, THEME.paper2)
      dt(label, rect, 13, C.ink2, 'center')
    }
    // tag(accentSoft 底 ink2 字)。
    const tag = (s: string, r: SemanticRect): void => {
      if (!s) return
      const y0 = r.y - off
      d.roundRect(r.x, y0, r.width, r.height, 999, rgba(THEME.accentSoft), 1)
      dt(s, r, 11, C.ink2, 'center')
    }

    // -- 页头:标题 + 刷新钮(busy 禁用)+ 副标 --
    dt(STORAGE_PAGE_TITLE, data.heading, 20, C.ink)
    btn(data.refresh, STORAGE_REFRESH_LABEL, 'ghost', v.busy)
    dt(STORAGE_PAGE_SUBTITLE, data.subtitle, 13, C.ink3)

    // -- 状态行(非空才在,旧 v-if 链) --
    if (data.loading) dt(STORAGE_LOADING_TEXT, data.loading, 13, C.ink3)
    wrapped(v.message ?? '', data.message, 13, C.ink2)
    wrapped(v.quotaWarning ?? '', data.quotaWarning, 13, C.danger)

    // -- 卡「占用总览」(卡头右 totalText;三格 label/value/bar/meta) --
    {
      const ov = data.overview
      card(ov.card)
      dt(STORAGE_OVERVIEW_TITLE, ov.title, 15, C.ink)
      dt(v.overview.totalText, ov.total, 12.5, C.ink3, 'right')
      v.overview.items.forEach((item, i) => {
        const g = ov.items[i]
        if (!g) return
        dt(item.label, g.label, 12, C.ink3)
        dt(item.valueText, g.value, 16, C.ink)
        // 进度条:track=line 底,fill=accent(宽度按 percent,几何已算)。
        const ty0 = g.track.y - off
        d.roundRect(g.track.x, ty0, g.track.width, g.track.height, 999, rgba(THEME.line), 1)
        if (g.bar.width > 0) {
          const by0 = g.bar.y - off
          d.roundRect(g.bar.x, by0, g.bar.width, g.bar.height, 999, rgba(THEME.accent), 1)
        }
        dt(item.metaText, g.meta, 11, C.ink3)
      })
    }

    // -- 卡「导出文件」(卡头右 countText;空态/行卡;确认态 hint+确认删除+取消) --
    {
      const ex = data.exports
      const exV = v.exports
      card(ex.card)
      dt(STORAGE_EXPORTS_TITLE, ex.title, 15, C.ink)
      dt(exV.countText, ex.count, 12, C.ink3, 'right')
      if (exV.empty) {
        if (ex.empty) dt(STORAGE_EXPORTS_EMPTY, ex.empty, 12.5, C.ink3)
      } else {
        exV.rows.forEach((row, i) => {
          const g = ex.rows[i]
          if (!g) return
          rowCard(g.card)
          dt(row.displayName, g.name, 13, C.ink)
          dt(row.metaText, g.meta, 11.5, C.ink3)
          if (row.confirming) {
            // 确认态:hint + 确认删除(busy 删除中…,禁用)+ 取消(busy 禁用)。
            if (g.hint) dt(STORAGE_DELETE_HINT, g.hint, 12, C.ink3)
            const confirmLabel = row.deleting ? STORAGE_DELETING_LABEL : STORAGE_CONFIRM_DELETE_LABEL
            if (g.confirm) btn(g.confirm, confirmLabel, 'dangerSolid', row.deleting)
            if (g.cancel) btn(g.cancel, STORAGE_CANCEL_LABEL, 'ghost', row.deleting)
          } else {
            if (g.del) btn(g.del, STORAGE_DELETE_LABEL, 'danger', !row.deletable)
            if (g.reason && row.reason) dt(row.reason, g.reason, 11.5, C.ink3)
          }
        })
      }
    }

    // -- 卡「媒体配额」(卡头右 source tag;说明/输入行/GB 单位/保存钮/提示) --
    {
      const q = data.quota
      const qv = v.quota
      card(q.card)
      dt(STORAGE_QUOTA_TITLE, q.title, 15, C.ink)
      tag(qv.sourceText, q.source)
      wrapped(qv.currentText, q.note, 12.5, C.ink2)
      // 输入框为原生字段(quota-input),NativeInputLayer 自绘可见框;此处只画单位与保存。
      dt(STORAGE_QUOTA_UNIT, q.unit, 13, C.ink2)
      const saveLabel = qv.saving ? STORAGE_SAVING_LABEL : STORAGE_SAVE_LABEL
      btn(q.save, saveLabel, 'primary', qv.saving)
      wrapped(STORAGE_QUOTA_HINT, q.hint, 11.5, C.ink3)
    }

    // -- 卡「按书清理」(卡头右 countText;空态/行卡;确认态确认清理+取消) --
    {
      const bk = data.books
      const bkV = v.books
      card(bk.card)
      dt(STORAGE_BOOKS_TITLE, bk.title, 15, C.ink)
      dt(bkV.countText, bk.count, 12, C.ink3, 'right')
      if (bkV.empty) {
        if (bk.empty) dt(STORAGE_BOOKS_EMPTY, bk.empty, 12.5, C.ink3)
      } else {
        bkV.rows.forEach((row, i) => {
          const g = bk.rows[i]
          if (!g) return
          rowCard(g.card)
          dt(row.name, g.name, 13, C.ink)
          if (row.pinned && g.pinned) tag(STORAGE_PINNED_LABEL, g.pinned)
          dt(row.textText, g.text, 11.5, C.ink3)
          dt(row.mediaText, g.media, 11.5, C.ink3)
          if (row.confirming) {
            const confirmLabel = row.clearing ? STORAGE_CLEANING_LABEL : STORAGE_CONFIRM_CLEAR_LABEL
            if (g.confirm) btn(g.confirm, confirmLabel, 'dangerSolid', row.clearing)
            if (g.cancel) btn(g.cancel, STORAGE_CANCEL_LABEL, 'ghost', row.clearing)
          } else if (g.clear) {
            btn(g.clear, STORAGE_CLEAR_LABEL, 'ghost', false)
          }
        })
      }
    }

    // -- 卡「全部缓存」(确认态 warn+确认清空+取消,否则清空全部钮) --
    {
      const ca = data.clearAll
      const caV = v.clearAll
      card(ca.card)
      dt(STORAGE_CLEAR_ALL_TITLE, ca.title, 15, C.ink)
      dt(STORAGE_CLEAR_ALL_NOTE, ca.note, 12, C.ink3, 'right')
      if (caV.open) {
        wrapped(STORAGE_CLEAR_ALL_WARN, ca.warn, 12.5, C.ink2)
        const confirmLabel = caV.busy ? STORAGE_CLEANING_LABEL : STORAGE_CONFIRM_EMPTY_LABEL
        if (ca.confirm) btn(ca.confirm, confirmLabel, 'dangerSolid', caV.busy)
        if (ca.cancel) btn(ca.cancel, STORAGE_CANCEL_LABEL, 'ghost', caV.busy)
      } else if (ca.button) {
        btn(ca.button, STORAGE_CLEAR_ALL_LABEL, 'danger', false)
      }
    }

    // -- 卡「清空媒体」(同构;确认态确认清空+取消) --
    {
      const cm = data.clearMedia
      const cmV = v.clearMedia
      card(cm.card)
      dt(STORAGE_CLEAR_MEDIA_TITLE, cm.title, 15, C.ink)
      dt(STORAGE_CLEAR_MEDIA_NOTE, cm.note, 12, C.ink3, 'right')
      if (cmV.open) {
        wrapped(STORAGE_CLEAR_MEDIA_WARN, cm.warn, 12.5, C.ink2)
        const confirmLabel = cmV.busy ? STORAGE_CLEANING_LABEL : STORAGE_CONFIRM_EMPTY_LABEL
        if (cm.confirm) btn(cm.confirm, confirmLabel, 'dangerSolid', cmV.busy)
        if (cm.cancel) btn(cm.cancel, STORAGE_CANCEL_LABEL, 'ghost', cmV.busy)
      } else if (cm.button) {
        btn(cm.button, STORAGE_CLEAR_MEDIA_LABEL, 'danger', false)
      }
    }

    d.popClip()
    this.drawPressedAndRing(env, 'home')
    text.flushQuads(env)
  }

  private headingNodes: { id: string; role: SemanticRole; name: string; rect: SemanticRect }[] = []

  private drawTopbar(env: SceneEnv, layout: GpuAppShellLayout): void {
    const d = env.draw
    const text = this.text!
    d.rect(0, 0, layout.width, TOPBAR_HEIGHT, rgba(THEME.paper), 1)
    d.rect(0, TOPBAR_HEIGHT - 1, layout.width, 1, rgba(THEME.line), 1)
    // #t207a 详情顶栏:返回(替墨标位置)+ 标题「详情」+ 文件;无刷新/状态/搜索/品牌。
    if (this.route === 'detail') {
      const back = this.controls.find((c) => c.id === 'detail-back')
      const files = this.controls.find((c) => c.id === 'detail-files')
      if (back) {
        const r = back.rect
        d.roundRect(r.x, r.y, r.width, r.height, 10, rgba(THEME.paper2), 1)
        this.strokeRoundRect(env, r.x, r.y, r.width, r.height, 10, THEME.line, THEME.paper2)
        const cxp = r.x + r.width / 2
        const cyp = r.y + r.height / 2
        d.line(cxp + 3, cyp - 7, cxp - 4, cyp, 2.5, rgba(THEME.ink), 1)
        d.line(cxp - 4, cyp, cxp + 3, cyp + 7, 2.5, rgba(THEME.ink), 1)
        d.line(cxp - 4, cyp, cxp + 9, cyp, 2.5, rgba(THEME.ink), 1)
      }
      this.drawSpaced(env, '详情', BRAND_TITLE_X, centerY(0, TOPBAR_HEIGHT, BRAND_TITLE_FONT), BRAND_TITLE_FONT, C.ink, BRAND_TITLE_SPACING, 700)
      if (files) {
        const r = files.rect
        d.roundRect(r.x, r.y, r.width, r.height, 10, rgba(THEME.paper2), 1)
        this.strokeRoundRect(env, r.x, r.y, r.width, r.height, 10, THEME.line, THEME.paper2)
        text.drawText(env, '文件', r.x + r.width / 2, centerY(r.y, r.height, 11), 11, C.ink2, { align: 'center' })
      }
      this.drawPressedAndRing(env, 'topbar')
      return
    }
    // 品牌:墨 mark + 标题(t205a-fix2:常量与 computeGpuTopbar 同源,rect 与视觉一致)
    d.roundRect(16, 10, 34, 34, 8, rgba(THEME.ink), 1)
    text.drawText(env, '墨', 33, centerY(10, 34, 17), 17, C.paper, { align: 'center', weight: 600 })
    this.drawSpaced(env, this.route === 'shelf' ? '书库' : this.route === 'search' ? '搜索' : BRAND_TITLE_TEXT, BRAND_TITLE_X, centerY(0, TOPBAR_HEIGHT, BRAND_TITLE_FONT), BRAND_TITLE_FONT, C.ink, BRAND_TITLE_SPACING, 700)
    // 右:搜索 / 状态 / 版本 / 刷新
    const search = this.controls.find((c) => c.id === 'shell-search')!.rect
    d.roundRect(search.x, search.y, 44, 44, 10, rgba(THEME.paper2), 1)
    this.icon(env, 'search', search.x + 12, search.y + 12, 20, THEME.ink2)
    const status = this.controls.find((c) => c.id === 'shell-status')!.rect
    if (status.width > 24 && this.status.text.trim()) {
      const color = this.status.alert ? C.danger : C.ink3
      text.drawText(env, this.status.text.trim(), status.x + status.width, centerY(status.y, status.height, 11.5), 11.5, color, {
        align: 'right',
        maxWidth: status.width,
      })
    }
    // 版本胶囊(t205a-fix2:用 rebuildGeometry 存下的 rect,与命中/语义一致;让位时 null 不画)
    if (this.topbarGeom?.version) {
      const pill = this.topbarGeom.version
      d.roundRect(pill.x, pill.y, pill.width, pill.height, 9, rgba(THEME.line), 1)
      d.roundRect(pill.x + 1, pill.y + 1, pill.width - 2, pill.height - 2, 8, rgba(THEME.paper), 1)
      text.drawText(env, this.version, pill.x + pill.width / 2, centerY(pill.y, pill.height, 10), 10, C.ink3, { align: 'center' })
    }
    const refresh = this.controls.find((c) => c.id === 'shell-refresh')!.rect
    d.roundRect(refresh.x, refresh.y, 44, 44, 10, rgba(THEME.paper2), 1)
    this.icon(env, 'refresh', refresh.x + 12, refresh.y + 12, 20, THEME.ink2)
    this.drawPressedAndRing(env, 'topbar')
  }

  private drawNav(env: SceneEnv, layout: GpuAppShellLayout): void {
    const d = env.draw
    const text = this.text!
    if (layout.navMode === 'side') {
      d.rect(layout.nav.x, layout.nav.y, layout.nav.width, layout.nav.height, rgba(THEME.paper), 1)
      d.rect(layout.nav.x + layout.nav.width - 1, layout.nav.y, 1, layout.nav.height, rgba(THEME.line), 1)
      for (const item of NAV_ITEMS) {
        const c = this.controls.find((x) => x.id === item.id)!
        const selected = item.view === this.route
        if (selected) d.roundRect(c.rect.x, c.rect.y, c.rect.width, c.rect.height, 10, rgba(THEME.accentSoft), 1)
        const color = selected ? THEME.accent : THEME.ink2
        this.icon(env, item.icon, c.rect.x + 14, c.rect.y + (44 - 20) / 2, 20, color)
        text.drawText(env, item.name, c.rect.x + 44, c.rect.y + (44 - 14 * 1.2) / 2, 14, selected ? C.accent : C.ink2)
      }
    } else {
      d.rect(layout.nav.x, layout.nav.y, layout.nav.width, layout.nav.height, rgba(THEME.paper), 1)
      d.rect(layout.nav.x, layout.nav.y, layout.nav.width, 1, rgba(THEME.line), 1)
      const colW = layout.nav.width / NAV_ITEMS.length
      for (const item of NAV_ITEMS) {
        const c = this.controls.find((x) => x.id === item.id)!
        const selected = item.view === this.route
        const colorRgb = selected ? THEME.accent : THEME.ink2
        const cxI = c.rect.x + colW / 2
        this.icon(env, item.icon, cxI - 10, c.rect.y + 10, 20, colorRgb)
        text.drawText(env, item.name, cxI, c.rect.y + 34, 11, selected ? C.accent : C.ink2, { align: 'center' })
      }
    }
    this.drawPressedAndRing(env, 'nav')
  }

  private drawHome(env: SceneEnv, layout: GpuAppShellLayout): void {
    const d = env.draw
    const text = this.text!
    const g = this.geom!
    const home = this.home
    // 先冲掉顶栏/导航文字(裁剪外),其后主区文字在 clip 内提交(t205a 修订 1:滚动文字须严格被 layout.main 裁剪)。
    text.flushQuads(env)
    d.pushClip(layout.main.x, layout.main.y, layout.main.width, layout.main.height)
    const off = this.scrollOffset
    if (home.phase === 'ready') {
      // hero kicker(11px、字距 0.14em、大写)
      if (g.kicker) {
        this.drawSpaced(env, home.todayLabel.toUpperCase(), g.kicker.x, g.kicker.y - off, 11, C.ink3, 11 * 0.14)
      }
      if (g.title1) {
        text.drawText(env, `${home.greeting}，`, g.title1.x, g.title1.y - off, layout.hero.titleFont, C.ink, {
          maxWidth: g.title1.width,
          weight: 700,
        })
      }
      if (g.title2) {
        text.drawText(env, home.readPrompt, g.title2.x, g.title2.y - off, layout.hero.titleFont, C.ink, {
          maxWidth: g.title2.width,
          weight: 700,
        })
      }
      // 搜索按钮
      if (g.search) {
        d.rect(g.search.x + 1, g.search.y - off + 2, g.search.width, g.search.height, rgba(THEME.ink, 26))
        d.roundRect(g.search.x, g.search.y - off, g.search.width, g.search.height, 10, rgba(THEME.paper2), 1)
        this.strokeRoundRect(env, g.search.x, g.search.y - off, g.search.width, g.search.height, 10, THEME.line, THEME.paper2)
        this.icon(env, 'search', g.search.x + 16, g.search.y - off + (g.search.height - 16) / 2, 16, THEME.ink3)
        text.drawText(
          env,
          '搜书名、作者，或一句话找书',
          g.search.x + 42,
          g.search.y - off + (g.search.height - 13.5 * 1.2) / 2,
          13.5,
          C.ink3,
          { maxWidth: g.search.width - 58 },
        )
      }
      // 继续卡
      const cb = home.continueBook
      if (cb && g.continueCard) {
        const r = g.continueCard
        const y = r.y - off
        d.rect(r.x + 1, y + 3, r.width, r.height, rgba(THEME.ink, 26))
        d.roundRect(r.x, y, r.width, r.height, 10, rgba(THEME.paper2), 1)
        d.rect(r.x, y + 4, 3, r.height - 8, rgba(THEME.accent), 1)
        if (g.continueCover) this.drawCover(env, cb, { ...g.continueCover, y: g.continueCover.y - off }, 22)
        const tx = r.x + 16 + layout.continueCover.width + 14
        const textMaxW = r.width - (tx - r.x) - 80
        const n = typeof cb.chapterIndex === 'number' ? cb.chapterIndex + 1 : null
        const pct = typeof cb.percent === 'number' ? clamp(Math.round(cb.percent), 0, 100) : 0
        const smallY = r.y + 16 - off
        text.drawText(env, n !== null ? `接着读 · 第 ${n} 章` : '接着读', tx, smallY, 10.5, C.accent, { maxWidth: textMaxW })
        const nameY = smallY + 13 + 4
        text.drawText(env, cb.name, tx, nameY, 22, C.ink, { maxWidth: textMaxW, weight: 600 })
        const metaY = nameY + 26 + 4
        const meta = `${(cb.timeLabel ?? '').trim() || '刚开始读'} · 已读 ${pct}%`
        text.drawText(env, meta, tx, metaY, 12, C.ink2, { maxWidth: textMaxW })
        const barY = metaY + 16 + 6
        const barW = Math.max(0, textMaxW)
        d.roundRect(tx, barY, barW, 5, 3, rgba(THEME.accentSoft), 1)
        if (pct > 0) d.roundRect(tx, barY, Math.max(5, (barW * pct) / 100), 5, 3, rgba(THEME.accent), 1)
        if (g.continueBtn) {
          const b = g.continueBtn
          d.roundRect(b.x, b.y - off, b.width, b.height, 999, rgba(THEME.accent), 1)
          text.drawText(env, '继续', b.x + b.width / 2, centerY(b.y - off, b.height, 12.5), 12.5, C.paper, { align: 'center' })
        }
      }
      // 主区:更新标题 + 全部 N 本
      if (g.updatesHeading) {
        text.drawText(env, '书架有更新', g.updatesHeading.x, g.updatesHeading.y - off + (44 - 19) / 2, 16, C.ink, { weight: 600 })
      }
      if (g.allBooks) {
        const label = `全部 ${home.shelfCount} 本`
        text.drawText(env, label, g.allBooks.x + g.allBooks.width - 10, g.allBooks.y - off + (44 - 12 * 1.2) / 2, 12, C.accent, { align: 'right' })
      }
      // 更新卡
      for (let i = 0; i < g.updateCards.length; i++) {
        const slot = g.updateCards[i]
        const book = home.updates[i]
        if (!book) continue
        const cy = slot.cover.y - off
        d.rect(slot.cover.x + 1, cy + 2, slot.cover.width, slot.cover.height, rgba(THEME.ink, 26))
        this.drawCover(env, book, { ...slot.cover, y: cy }, Math.round(slot.cover.width * 0.42))
        text.drawText(env, book.name, slot.card.x, slot.nameY - off, 13, C.ink, { maxWidth: slot.card.width, weight: 500 })
        const label = homeUpdateLabel(book) || (book.updateLabel ?? '').trim() || '本地书'
        text.drawText(env, label, slot.card.x, slot.subY - off, 11, C.ink3, { maxWidth: slot.card.width })
      }
      // 统计卡
      for (const s of g.stats) {
        const y = s.rect.y - off
        d.roundRect(s.rect.x, y, s.rect.width, s.rect.height, 10, rgba(THEME.paper2), 1)
        this.strokeRoundRect(env, s.rect.x, y, s.rect.width, s.rect.height, 10, THEME.line, THEME.paper2)
        const padX = 14
        const maxW = s.rect.width - padX * 2
        const m = (t: string, fs: number) => text.measure(t, fs)
        // t205a-fix 阻断 3:375 宽三列统计卡按可用宽度自适应缩排,数值/脚注完整不截断。
        const labelSize = fitFontSize(m, s.label, 11.5, maxW)
        const valueSize = fitFontSize(m, s.value, 20, maxW)
        const noteSize = fitFontSize(m, s.note, 10.5, maxW)
        s.fit = {
          label: labelSize,
          value: valueSize,
          note: noteSize,
          truncated:
            !textFits(m, s.label, labelSize, maxW) ||
            !textFits(m, s.value, valueSize, maxW) ||
            !textFits(m, s.note, noteSize, maxW),
        }
        text.drawText(env, s.label, s.rect.x + padX, y + 12, labelSize, C.ink3, { maxWidth: maxW })
        text.drawText(env, s.value, s.rect.x + padX, y + 28, valueSize, C.ink, { maxWidth: maxW, weight: 700 })
        text.drawText(env, s.note, s.rect.x + padX, y + 56, noteSize, C.ink3, { maxWidth: maxW })
      }
      // 链接胶囊
      for (const l of g.links) {
        const y = l.rect.y - off
        d.roundRect(l.rect.x, y, l.rect.width, l.rect.height, 999, rgba(THEME.paper2), 1)
        this.strokeRoundRect(env, l.rect.x, y, l.rect.width, l.rect.height, 999, THEME.line, THEME.paper2)
        let sx = l.rect.x + 13
        for (const seg of l.segments) {
          text.drawText(env, seg.text, sx, y + (l.rect.height - 12 * 1.2) / 2, 12, seg.color)
          sx += text.measure(seg.text, 12)
        }
      }
    } else if (home.phase === 'loading') {
      for (const bar of g.skeleton ?? []) {
        d.roundRect(bar.x, bar.y - off, bar.width, bar.height, 6, rgba(THEME.accentSoft, 153))
      }
      if (g.loadingTextY !== undefined) {
        text.drawText(env, '正在准备首页…', layout.homeContent.left + layout.homeContent.width / 2, g.loadingTextY - off, 13, C.ink3, { align: 'center' })
      }
    } else {
      const r = g.stateCard!
      const y = r.y - off
      const isError = home.phase === 'error'
      d.rect(r.x + 1, y + 3, r.width, r.height, rgba(THEME.ink, 26))
      d.roundRect(r.x, y, r.width, r.height, 12, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, r.x, y, r.width, r.height, 12, isError ? THEME.danger : THEME.line, THEME.paper2)
      text.drawText(env, isError ? '首页加载失败' : '书架还是空的', r.x + r.width / 2, g.stateTitleY! - off, 18, isError ? C.danger : C.ink, { align: 'center' })
      let by = g.stateBodyY! - off
      for (const line of g.stateBodyLines ?? []) {
        text.drawText(env, line, r.x + r.width / 2, by, 13, C.ink2, { align: 'center', maxWidth: r.width - 32 })
        by += 20
      }
      if (g.stateAction) {
        const a = g.stateAction
        d.roundRect(a.x, a.y - off, a.width, a.height, 999, rgba(THEME.accent), 1)
        text.drawText(env, isError ? '重试' : '去导入书源', a.x + a.width / 2, centerY(a.y - off, a.height, 13), 13, C.paper, { align: 'center' })
      }
    }
    this.drawPressedAndRing(env, 'home')
    // 主区文字在 clip 内提交,严格被 layout.main 裁剪(t205a 修订 1)。
    text.flushQuads(env)
    d.popClip()
  }

  // -------------------------------------------------------------------------
  // #t206a 书库:绘制
  // -------------------------------------------------------------------------

  private drawShelf(env: SceneEnv, layout: GpuAppShellLayout): void {
    const view = this.shelf
    const data = this.shelfGeomData
    if (!view || !data) return
    const d = env.draw
    const text = this.text!
    const off = this.scrollOffset
    // 与 drawHome 同口径:主区文字严格被 layout.main 裁剪。
    text.flushQuads(env)
    d.pushClip(layout.main.x, layout.main.y, layout.main.width, layout.main.height)

    const drawBtn = (
      r: SemanticRect,
      label: string,
      opts: { stroke?: UiRgb; color?: string; fontSize?: number; disabled?: boolean } = {},
    ): void => {
      const fontSize = opts.fontSize ?? 13
      const y0 = r.y - off
      if (opts.disabled) {
        d.roundRect(r.x, y0, r.width, r.height, 10, rgba(THEME.paper2, 110), 1)
        text.drawText(env, label, r.x + r.width / 2, centerY(y0, r.height, fontSize), fontSize, C.ink3, { align: 'center' })
        return
      }
      d.roundRect(r.x, y0, r.width, r.height, 10, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, r.x, y0, r.width, r.height, 10, opts.stroke ?? THEME.line, THEME.paper2)
      text.drawText(env, label, r.x + r.width / 2, centerY(y0, r.height, fontSize), fontSize, opts.color ?? C.ink2, { align: 'center' })
    }
    // #t206c 复选框:16px 方框(选中=accent 填充+✓)+ 右侧文本。
    const drawCheck = (r: SemanticRect, label: string, checked: boolean): void => {
      const y0 = r.y - off
      const boxY = y0 + (r.height - 16) / 2
      d.roundRect(r.x, boxY, 16, 16, 4, checked ? rgba(THEME.accent) : rgba(THEME.paper), 1)
      this.strokeRoundRect(env, r.x, boxY, 16, 16, 4, checked ? THEME.accent : THEME.line, checked ? THEME.accent : THEME.paper)
      if (checked) text.drawText(env, '✓', r.x + 8, centerY(boxY, 16, 11), 11, C.paper, { align: 'center' })
      text.drawText(env, label, r.x + 20, centerY(y0, r.height, 12), 12, C.ink2)
    }
    // #t206c 原生输入占位底(URL/规则/分组字段同款:纸色底 + 描边)。
    const drawFieldBg = (fr: SemanticRect): void => {
      const fy = fr.y - off
      d.roundRect(fr.x, fy, fr.width, fr.height, 8, rgba(THEME.paper), 1)
      this.strokeRoundRect(env, fr.x, fy, fr.width, fr.height, 8, THEME.line, THEME.paper)
    }

    // -- 标题区 ---------------------------------------------------------------
    const t = data.title
    this.drawSpaced(env, view.todayLabel, t.kicker.x, t.kicker.y - off, 11, C.ink3, 11 * 0.14)
    text.drawText(env, '我的书架', t.heading.x, t.heading.y - off, layout.compact ? 26 : 32, C.ink, { maxWidth: data.titleTextW, weight: 700 })
    text.drawText(env, `${view.total} 本 · ${view.readingCount} 本在读`, t.count.x, t.count.y - off, 12, C.ink2, { maxWidth: data.titleTextW })
    if (t.selectedCount && view.selecting) {
      text.drawText(env, `已选 ${view.selectedCount} 本`, t.selectedCount.x, t.selectedCount.y - off, 11, C.ink3, { maxWidth: data.titleTextW })
    }
    if (t.manage) drawBtn(t.manage, '管理', { color: C.ink })
    if (t.exitSelect) drawBtn(t.exitSelect, '退出管理')
    if (t.selectAll) drawBtn(t.selectAll, view.selectedCount === view.books.length && view.books.length > 0 ? '取消全选' : '全选')
    // #t206b 「更多」入口(标题区最右)
    drawBtn(data.tools.toggle, '更多', { color: C.ink })

    // -- #t206b 书架工具折(开关行 + 面板) --------------------------------------
    drawBtn(data.tools.toolboxToggle, '书架工具')
    const tb = data.tools.toolbox
    if (tb) {
      const py = tb.panel.y - off
      d.roundRect(tb.panel.x, py, tb.panel.width, tb.panel.height, 10, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, tb.panel.x, py, tb.panel.width, tb.panel.height, 10, THEME.line, THEME.paper2)
      for (const lb of tb.labels) {
        text.drawText(env, lb.text, lb.rect.x, lb.rect.y - off, lb.size, C.ink3)
      }
      for (const b of tb.buttons) {
        drawBtn(b.rect, b.label, { disabled: b.disabled })
      }
      // 输入框底色(原生 input 元素叠在其上;这里只画占位底)
      for (const fr of [tb.fields.url, tb.fields.remote]) {
        if (!fr) continue
        const fy = fr.y - off
        d.roundRect(fr.x, fy, fr.width, fr.height, 8, rgba(THEME.paper), 1)
        this.strokeRoundRect(env, fr.x, fy, fr.width, fr.height, 8, THEME.line, THEME.paper)
      }
      for (const m of tb.messages) {
        text.drawText(env, m.text, m.rect.x, m.rect.y - off, m.size, m.role === 'alert' ? C.danger : C.ink3, { maxWidth: m.rect.width })
      }
      // -- #t206c 子块一:TXT 目录规则(开关/说明/示例/规则行/动作/通知/预览) ----------
      if (tb.rules) {
        drawBtn(tb.rules.toggle.rect, `${tb.rules.toggle.expanded ? '▾' : '▸'} ${tb.rules.toggle.label}`)
      }
      const rg = tb.rules ? tb.rules.content : null
      if (rg) {
        text.drawText(env, rg.desc.text, rg.desc.rect.x, rg.desc.rect.y - off, rg.desc.size, C.ink3, { maxWidth: rg.desc.rect.width })
        drawFieldBg(rg.sampleField)
        for (const row of rg.rows) {
          drawFieldBg(row.nameField)
          drawFieldBg(row.patternField)
          drawFieldBg(row.flagsField)
          drawCheck(row.enabled.rect, row.enabled.label, row.enabled.checked)
          drawBtn(row.up.rect, '↑', { disabled: row.up.disabled, fontSize: 12 })
          drawBtn(row.down.rect, '↓', { disabled: row.down.disabled, fontSize: 12 })
          drawBtn(row.remove.rect, '删除', { stroke: THEME.danger, color: C.danger, fontSize: 12 })
        }
        drawBtn(rg.addBtn.rect, rg.addBtn.label, { disabled: rg.addBtn.disabled })
        drawBtn(rg.testBtn.rect, rg.testBtn.label, { disabled: rg.testBtn.disabled })
        drawBtn(rg.saveBtn.rect, rg.saveBtn.label, { disabled: rg.saveBtn.disabled })
        if (rg.notice) {
          text.drawText(env, rg.notice.text, rg.notice.rect.x, rg.notice.rect.y - off, rg.notice.size, C.ink3, { maxWidth: rg.notice.rect.width })
        }
        if (rg.preview) {
          if ('error' in rg.preview) {
            text.drawText(env, rg.preview.error, rg.preview.rect.x, rg.preview.rect.y - off, rg.preview.size, C.ink3, { maxWidth: rg.preview.rect.width })
          } else {
            let pvY = rg.preview.rect.y - off
            text.drawText(env, rg.preview.header, rg.preview.rect.x, pvY, rg.preview.size, C.ink3)
            pvY += 16
            for (const l of rg.preview.lines) {
              const titleW = Math.min(text.measure(l.title, rg.preview.size), rg.preview.rect.width - 56)
              text.drawText(env, l.title, rg.preview.rect.x, pvY, rg.preview.size, C.ink2, { maxWidth: titleW })
              text.drawText(env, l.tag, rg.preview.rect.x + titleW + 8, pvY, rg.preview.size, C.ink3)
              pvY += 16
            }
          }
        }
      }
      // -- #t206c 子块二:分组管理(开关/行[名+保存+禁刷+只更新已读+移动+删除]/新建/通知/页脚) --
      if (tb.groups) {
        drawBtn(tb.groups.toggle.rect, `${tb.groups.toggle.expanded ? '▾' : '▸'} ${tb.groups.toggle.label}`)
      }
      const gg = tb.groups ? tb.groups.content : null
      if (gg) {
        for (const row of gg.rows) {
          drawFieldBg(row.nameField)
          drawCheck(row.noRefresh.rect, row.noRefresh.label, row.noRefresh.checked)
          drawCheck(row.readOnly.rect, row.readOnly.label, row.readOnly.checked)
          drawBtn(row.save.rect, '保存', { fontSize: 12 })
          drawBtn(row.up.rect, '↑', { disabled: row.up.disabled, fontSize: 12 })
          drawBtn(row.down.rect, '↓', { disabled: row.down.disabled, fontSize: 12 })
          drawBtn(row.remove.rect, '删除', { stroke: THEME.danger, color: C.danger, fontSize: 12 })
        }
        drawFieldBg(gg.newNameField)
        drawBtn(gg.createBtn.rect, gg.createBtn.label, { disabled: gg.createBtn.disabled })
        if (gg.notice) {
          text.drawText(env, gg.notice.text, gg.notice.rect.x, gg.notice.rect.y - off, gg.notice.size, C.ink3, { maxWidth: gg.notice.rect.width })
        }
        if (gg.footer) {
          text.drawText(env, gg.footer.text, gg.footer.rect.x, gg.footer.rect.y - off, gg.footer.size, C.ink3, { maxWidth: gg.footer.rect.width })
        }
      }
    }

    // -- 批处理条 ---------------------------------------------------------------
    // #t206d 首行「设分组」输入框占位底 + 按钮(禁用口径与注册一致:0 选或 busy)。
    if (data.batchInput?.input) {
      drawFieldBg(data.batchInput.input)
      const groupDis = view.selectedCount === 0 || this.batchResolved.batchBusy
      drawBtn(data.batchInput.group, '设分组', { disabled: groupDis })
    }
    if (data.batch) {
      for (const b of data.batch) {
        const dis = isBatchButtonDisabled(b.id, { selectedCount: view.selectedCount, batchBusy: this.batchResolved.batchBusy })
        drawBtn(b.rect, b.label, { disabled: dis, stroke: b.danger ? THEME.danger : undefined, color: b.danger ? C.danger : undefined })
      }
    }

    // -- bento -------------------------------------------------------------------
    const b = data.bento
    if (b) {
      const cb = view.continueBook
      if (cb && b.continueCard) {
        const r = b.continueCard
        const y0 = r.y - off
        d.rect(r.x + 1, y0 + 3, r.width, r.height, rgba(THEME.ink, 26))
        d.roundRect(r.x, y0, r.width, r.height, 10, rgba(THEME.paper2), 1)
        d.rect(r.x, y0 + 4, 3, r.height - 8, rgba(THEME.accent), 1)
        const cov = b.continueCover
        if (cov) this.drawShelfCover(env, cb.id, cb.name, cb.coverUrl, { ...cov, y: cov.y - off }, 22)
        if (b.continueBtn) {
          const pill = b.continueBtn
          d.roundRect(pill.x, pill.y - off, pill.width, pill.height, 999, rgba(THEME.accent), 1)
          text.drawText(env, '继续', pill.x + pill.width / 2, centerY(pill.y - off, pill.height, 12.5), 12.5, C.paper, { align: 'center' })
        }
        const tx = cov ? cov.x + cov.width + 14 : r.x + 16
        const rightLimit = b.continueBtn ? b.continueBtn.x - 12 : r.x + r.width - 8
        const textMaxW = Math.max(60, rightLimit - tx)
        const pct = clamp(Math.round(cb.percent ?? 0), 0, 100)
        const side = layout.navMode === 'side'
        const nameSize = side ? 20 : 18
        const metaSize = side ? 12 : 11.5
        const l1Y = r.y + (side ? 20 : 16) - off
        const nameY = l1Y + 13 + 4
        const metaY = nameY + nameSize + 4
        const barY = metaY + metaSize + 6
        text.drawText(env, `接着读 · ${cb.progressText || '开始阅读'}`, tx, l1Y, 10.5, C.accent, { maxWidth: textMaxW })
        text.drawText(env, cb.name, tx, nameY, nameSize, C.ink, { maxWidth: textMaxW })
        text.drawText(env, `${cb.timeLabel || '刚开始读'} · 已读 ${pct}%`, tx, metaY, metaSize, C.ink2, { maxWidth: textMaxW })
        d.roundRect(tx, barY, textMaxW, 2, 1, rgba(THEME.accentSoft), 1)
        if (pct > 0) d.roundRect(tx, barY, Math.max(2, (textMaxW * pct) / 100), 2, 1, rgba(THEME.accent), 1)
      } else if (b.continueEmpty) {
        const r = b.continueEmpty
        const y0 = r.y - off
        d.roundRect(r.x, y0, r.width, r.height, 10, rgba(THEME.paper2), 1)
        this.strokeRoundRect(env, r.x, y0, r.width, r.height, 10, THEME.line, THEME.paper2)
        text.drawText(env, '还没有在读的书', r.x + r.width / 2, r.y + r.height / 2 - 18 - off, 15, C.ink, { align: 'center' })
        text.drawText(env, '从书架挑一本开始读', r.x + r.width / 2, r.y + r.height / 2 + 6 - off, 12, C.ink2, { align: 'center' })
      }
      // 在读 minis
      for (const m of b.minis) {
        const card = view.inProgress.find((c) => `shelf-mini-${c.id}` === m.id)
        if (!card) continue
        if (m.cover) this.drawShelfCover(env, card.id, card.name, card.coverUrl, { ...m.cover, y: m.cover.y - off }, 15)
        text.drawText(env, card.name, m.rect.x + m.rect.width / 2, m.rect.y + 56 - off, 10, C.ink2, { maxWidth: m.rect.width, align: 'center' })
      }
      // 全部书籍
      if (b.allBooks) {
        const r = b.allBooks
        const y0 = r.y - off
        d.roundRect(r.x, y0, r.width, r.height, 999, rgba(THEME.paper2), 1)
        this.strokeRoundRect(env, r.x, y0, r.width, r.height, 999, THEME.line, THEME.paper2)
        text.drawText(env, '全部书籍', r.x + r.width / 2, centerY(y0, r.height, 12), 12, C.accent, { align: 'center' })
      }
      // stats(单个按钮;内部竖排/横排 3 张卡)
      if (b.stats) {
        const r = b.stats
        const y0 = r.y - off
        d.roundRect(r.x, y0, r.width, r.height, 10, rgba(THEME.paper2), 1)
        this.strokeRoundRect(env, r.x, y0, r.width, r.height, 10, THEME.line, THEME.paper2)
        const stats = view.stats
        if (!stats) {
          text.drawText(env, '正在统计', r.x + r.width / 2, centerY(y0, r.height, 12), 12, C.ink3, { align: 'center' })
        } else {
          const cells: Array<[string, string, string]> = [
            ['今天', stats.today, stats.todayDelta],
            ['连续', stats.streak, stats.streakFootnote],
            ['累计', stats.total, stats.totalFootnote],
          ]
          const inner = 8
          if (layout.navMode !== 'side') {
            const cellW = (r.width - inner * 2 - 2 * 8) / 3
            const cellH = r.height - inner * 2
            cells.forEach((cell, i) => {
              this.drawStatCell(env, cell, { x: r.x + inner + i * (cellW + 8), y: y0 + inner, width: cellW, height: cellH })
            })
          } else {
            const cellH = (r.height - inner * 2 - 2 * 6) / 3
            cells.forEach((cell, i) => {
              this.drawStatCell(env, cell, { x: r.x + inner, y: y0 + inner + i * (cellH + 6), width: r.width - inner * 2, height: cellH })
            })
          }
        }
      }
    }

    // -- 工具栏 -------------------------------------------------------------------
    if (data.toolbar) {
      const tb = data.toolbar
      view.tabs.forEach((tab, i) => {
        const tr = tb.tabs[i]
        if (!tr) return
        const label = `${tab.label} ${tab.count}`
        const r = tr.rect
        const y0 = r.y - off
        if (view.state === tab.id) {
          d.roundRect(r.x, y0, r.width, r.height, 10, rgba(THEME.accentSoft), 1)
          this.strokeRoundRect(env, r.x, y0, r.width, r.height, 10, THEME.accent, THEME.accentSoft)
          text.drawText(env, label, r.x + r.width / 2, centerY(y0, r.height, 12), 12, C.accent, { align: 'center' })
        } else {
          drawBtn(r, label, { fontSize: 12 })
        }
      })
      drawBtn(tb.sort, `排序 · ${view.sortLabel}`, { fontSize: 12 })
      drawBtn(tb.group, `分组 · ${view.groupLabel}`, { fontSize: 12 })
      drawBtn(tb.skin, view.skinLabel, { fontSize: 12 })
    }

    // -- 卡片/状态区 ---------------------------------------------------------------
    for (let i = 0; i < data.cards.length; i++) {
      const cg = data.cards[i]
      const card = view.books[i]
      if (!cg || !card) continue
      if (view.skin === 'grid') this.drawShelfGridCard(env, card, cg, off)
      else this.drawShelfListRow(env, card, cg, off, i === data.cards.length - 1)
    }
    const st = data.state
    if (st) {
      if (st.kind === 'loading' && st.title) {
        text.drawText(env, '正在加载书架…', st.title.x + st.title.width / 2, st.title.y - off, 13, C.ink3, { align: 'center' })
      } else if (st.card) {
        const y0 = st.card.y - off
        d.rect(st.card.x + 1, y0 + 3, st.card.width, st.card.height, rgba(THEME.ink, 26))
        d.roundRect(st.card.x, y0, st.card.width, st.card.height, 12, rgba(THEME.paper2), 1)
        this.strokeRoundRect(env, st.card.x, y0, st.card.width, st.card.height, 12, st.kind === 'error' ? THEME.danger : THEME.line, THEME.paper2)
        if (st.kind === 'error' && st.title) {
          text.drawText(env, view.error?.trim() || '书架加载失败', st.title.x + st.title.width / 2, st.title.y - off, 15, C.danger, { align: 'center', maxWidth: st.title.width })
        } else if (st.kind === 'empty' && st.title && st.body) {
          text.drawText(env, '书架还是空的', st.title.x + st.title.width / 2, st.title.y - off, 18, C.ink, { align: 'center' })
          text.drawText(env, '从书源或本地导入书籍开始阅读', st.body.x + st.body.width / 2, st.body.y - off, 12.5, C.ink2, { align: 'center', maxWidth: st.body.width })
        } else if (st.kind === 'nomatch' && st.title) {
          text.drawText(env, '没有符合条件的书', st.title.x + st.title.width / 2, st.title.y - off, 14, C.ink2, { align: 'center' })
        }
        if (st.action) {
          const label = st.kind === 'error' ? '重试' : st.kind === 'empty' ? '去导入书源' : '清除筛选'
          d.roundRect(st.action.x, st.action.y - off, st.action.width, st.action.height, 999, rgba(THEME.accent), 1)
          text.drawText(env, label, st.action.x + st.action.width / 2, centerY(st.action.y - off, st.action.height, 13), 13, C.paper, { align: 'center' })
        }
      }
    }
    // -- #t206b 工具菜单(scrim + 面板;最上层,盖在卡片/内容区之上) --------------
    const menu = data.tools.menu
    if (menu) {
      // scrim:覆盖整个主区(视口坐标,不随滚动);点击关闭在 onInput pointerdown 守卫。
      d.rect(layout.main.x, layout.main.y, layout.main.width, layout.main.height, rgba(THEME.ink, 46), 1)
      const mp = menu.panel
      const mpy = mp.y - off
      d.rect(mp.x + 1, mpy + 3, mp.width, mp.height, rgba(THEME.ink, 26))
      d.roundRect(mp.x, mpy, mp.width, mp.height, 10, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, mp.x, mpy, mp.width, mp.height, 10, THEME.line, THEME.paper2)
      for (const it of menu.items) drawBtn(it.rect, it.label, { color: C.ink })
    }
    this.drawPressedAndRing(env, 'home')
    text.flushQuads(env)
    d.popClip()
  }

  /** 统计小卡(label/value/note 均 fitFontSize 防截断)。 */
  private drawStatCell(env: SceneEnv, cell: [string, string, string], r: SemanticRect): void {
    const d = env.draw
    const text = this.text!
    d.roundRect(r.x, r.y, r.width, r.height, 8, rgba(THEME.paper), 1)
    const m = (t: string, s: number) => text.measure(t, s)
    const maxW = Math.max(20, r.width - 12)
    const labelSize = fitFontSize(m, cell[0], 10, maxW, 8)
    const valueSize = fitFontSize(m, cell[1], Math.max(10, Math.min(15, r.height * 0.34)), maxW, 8.5)
    const noteSize = fitFontSize(m, cell[2], 9, maxW, 8)
    text.drawText(env, cell[0], r.x + 6, r.y + 3, labelSize, C.ink3, { maxWidth: maxW })
    text.drawText(env, cell[1], r.x + 6, r.y + 4 + labelSize * 1.2, valueSize, C.ink, { maxWidth: maxW })
    text.drawText(env, cell[2], r.x + 6, r.y + r.height - noteSize * 1.2 - 3, noteSize, C.ink3, { maxWidth: maxW })
  }

  /** 网格卡:封面(投影/圆角/图片回退/徽标/选择态)+ 名称/作者/进度条/状态/tags。 */
  private drawShelfGridCard(env: SceneEnv, card: GpuShelfCard, cg: ShelfCardGeom, off: number): void {
    const d = env.draw
    const text = this.text!
    const r = { x: cg.rect.x, y: cg.rect.y - off, width: cg.rect.width, height: cg.rect.height }
    const cov = { x: cg.cover.x, y: cg.cover.y - off, width: cg.cover.width, height: cg.cover.height }
    d.rect(cov.x + 1, cov.y + 2, cov.width, cov.height, rgba(THEME.ink, 26))
    this.drawShelfCover(env, card.id, card.name, card.coverUrl, cov, Math.round(cov.width * 0.26))
    const badge = (label: string, side: 'l' | 'r', by: number, bg: RGBA, fg: string): void => {
      const maxW = Math.max(24, cov.width - 12)
      const w = Math.min(maxW, Math.ceil(text.measure(label, 9)) + 12)
      const bx = side === 'l' ? cov.x + 6 : cov.x + cov.width - w - 6
      d.roundRect(bx, by, w, 16, 8, bg, 1)
      text.drawText(env, label, bx + w / 2, by + 2.5, 9, fg, { align: 'center', maxWidth: w - 8 })
    }
    if (card.pinned) badge('置顶', 'l', cov.y + 6, rgba(THEME.accent), C.paper)
    if (card.localMissing) badge('缺失', 'r', card.selected ? cov.y + 30 : cov.y + 6, rgba(THEME.danger, 235), C.paper)
    if (card.metadataOnly) badge('仅书目', 'r', cov.y + cov.height - 22, rgba(THEME.ink, 210), C.paper)
    if (card.originName.trim()) badge(card.originName, 'l', cov.y + cov.height - 22, rgba(THEME.paper2, 235), C.ink2)
    if (card.selected) {
      d.rect(cov.x - 2, cov.y - 2, cov.width + 4, 2, rgba(THEME.accent), 1)
      d.rect(cov.x - 2, cov.y + cov.height, cov.width + 4, 2, rgba(THEME.accent), 1)
      d.rect(cov.x - 2, cov.y - 2, 2, cov.height + 4, rgba(THEME.accent), 1)
      d.rect(cov.x + cov.width, cov.y - 2, 2, cov.height + 4, rgba(THEME.accent), 1)
      const cx = cov.x + cov.width - 4 - 22
      const cy = cov.y + 4
      d.roundRect(cx, cy, 22, 22, 11, rgba(THEME.accent), 1)
      d.line(cx + 6, cy + 11.5, cx + 9.5, cy + 15, 2, rgba(THEME.paper), 1)
      d.line(cx + 9.5, cy + 15, cx + 16, cy + 7, 2, rgba(THEME.paper), 1)
    }
    let ty = cov.y + cov.height + 10
    text.drawText(env, card.name, r.x, ty, 13, C.ink, { maxWidth: r.width, weight: 500 })
    ty += 20
    text.drawText(env, card.author?.trim() || '未知作者', r.x, ty, 11, C.ink2, { maxWidth: r.width })
    ty += 17
    if (card.percent !== null) {
      const pct = clamp(card.percent, 0, 100)
      d.roundRect(r.x, ty, r.width, 2, 1, rgba(THEME.accentSoft), 1)
      if (pct > 0) d.roundRect(r.x, ty, Math.max(2, (r.width * pct) / 100), 2, 1, rgba(THEME.accent), 1)
    }
    ty += 8
    const statusText = (card.progressText || '').trim()
    if (statusText) {
      text.drawText(env, statusText, r.x, ty, 10, C.ink3, { maxWidth: r.width })
      ty += 16
    }
    const dl = card.downloaded > 0 ? `已下 ${card.downloaded} 章` : ''
    const ul = (card.updateLabel || '').trim()
    if (dl && ul) {
      const dlW = Math.ceil(text.measure(dl, 10))
      text.drawText(env, dl, r.x + r.width, ty, 10, C.ink3, { align: 'right' })
      text.drawText(env, ul, r.x, ty, 10, C.ink3, { maxWidth: Math.max(20, r.width - dlW - 8) })
    } else if (dl || ul) {
      text.drawText(env, dl || ul, r.x, ty, 10, C.ink3, { maxWidth: r.width })
    }
  }

  /** 列表行:44×58 封面缩略 + 名称/作者/进度条/进度文案/tags 单列 ellipsis + 行分隔线。 */
  private drawShelfListRow(env: SceneEnv, card: GpuShelfCard, cg: ShelfCardGeom, off: number, isLast: boolean): void {
    const d = env.draw
    const text = this.text!
    const r = { x: cg.rect.x, y: cg.rect.y - off, width: cg.rect.width, height: cg.rect.height }
    const cov = { x: cg.cover.x, y: cg.cover.y - off, width: cg.cover.width, height: cg.cover.height }
    d.rect(cov.x + 1, cov.y + 1, cov.width, cov.height, rgba(THEME.ink, 20))
    this.drawShelfCover(env, card.id, card.name, card.coverUrl, cov, 16)
    if (card.selected) {
      d.rect(cov.x - 2, cov.y - 2, cov.width + 4, 2, rgba(THEME.accent), 1)
      d.rect(cov.x - 2, cov.y + cov.height, cov.width + 4, 2, rgba(THEME.accent), 1)
      d.rect(cov.x - 2, cov.y - 2, 2, cov.height + 4, rgba(THEME.accent), 1)
      d.rect(cov.x + cov.width, cov.y - 2, 2, cov.height + 4, rgba(THEME.accent), 1)
      const cx = cov.x + cov.width - 4 - 22
      const cy = cov.y + 4
      d.roundRect(cx, cy, 22, 22, 11, rgba(THEME.accent), 1)
      d.line(cx + 6, cy + 11.5, cx + 9.5, cy + 15, 2, rgba(THEME.paper), 1)
      d.line(cx + 9.5, cy + 15, cx + 16, cy + 7, 2, rgba(THEME.paper), 1)
    }
    const tx = cov.x + cov.width + 12
    const tw = Math.max(40, r.x + r.width - tx - 8)
    let ty = r.y + 8
    text.drawText(env, card.name, tx, ty, 13, C.ink, { maxWidth: tw, weight: 500 })
    ty += 16
    text.drawText(env, card.author?.trim() || '未知作者', tx, ty, 11, C.ink2, { maxWidth: tw })
    ty += 15
    if (card.percent !== null) {
      const pct = clamp(card.percent, 0, 100)
      d.roundRect(tx, ty, tw, 2, 1, rgba(THEME.accentSoft), 1)
      if (pct > 0) d.roundRect(tx, ty, Math.max(2, (tw * pct) / 100), 2, 1, rgba(THEME.accent), 1)
    }
    ty += 7
    const statusText = (card.progressText || '').trim()
    if (statusText) {
      text.drawText(env, statusText, tx, ty, 10, C.ink3, { maxWidth: tw })
      ty += 13
    }
    const dl = card.downloaded > 0 ? `已下 ${card.downloaded} 章` : ''
    const ul = (card.updateLabel || '').trim()
    const tags = [ul, dl].filter(Boolean).join(' · ')
    if (tags) text.drawText(env, tags, tx, ty, 10, C.ink3, { maxWidth: tw })
    if (!isLast) d.line(r.x, r.y + r.height - 0.5, r.x + r.width, r.y + r.height - 0.5, 1, rgba(THEME.line), 1)
  }

  /** 书库封面:key 含 book id 与 coverUrl;完成/失败各触发一次重绘;加载/失败回退首字。 */
  private drawShelfCover(env: SceneEnv, id: string, name: string, coverUrl: string | undefined, rect: SemanticRect, glyphSize: number): void {
    const d = env.draw
    const text = this.text!
    const url = (coverUrl ?? '').trim()
    if (url) {
      const key = `appshelf-cover:${id}:${url}`
      let entry = env.cache.get(key)
      if (!entry) {
        void env.cache.load(key, url).then(
          () => this.env?.requestFrame(),
          () => this.env?.requestFrame(),
        )
        entry = env.cache.get(key)
      }
      if (entry && !entry.loadError && entry.source) {
        const src = entry.source
        const sw = src instanceof HTMLImageElement ? src.naturalWidth : src.width
        const sh = src instanceof HTMLImageElement ? src.naturalHeight : src.height
        const crop = sw > 0 && sh > 0 ? coverCrop(sw, sh, rect.width, rect.height) : null
        const tex = crop ? env.cache.ensureTexture(entry) : null
        if (tex && crop) {
          d.roundRect(rect.x, rect.y, rect.width, rect.height, 6, rgba(coverTone(name)), 1)
          d.pushClip(rect.x, rect.y, rect.width, rect.height)
          d.texturedQuadUV(tex, rect.x, rect.y, rect.width, rect.height, crop.u0, crop.v0, crop.u1, crop.v1, 1)
          d.popClip()
          return
        }
      }
      // 加载中/失败:回退首字封面
    }
    d.roundRect(rect.x, rect.y, rect.width, rect.height, 6, rgba(coverTone(name)), 1)
    text.drawText(env, firstGrapheme(name), rect.x + rect.width / 2, rect.y + (rect.height - glyphSize * 1.2) / 2, glyphSize, C.paper, { align: 'center' })
  }

  /** 首字/图片封面:coverUrl 非空走 TextureCache(等比裁切),加载中/失败回退首字。 */
  private drawCover(env: SceneEnv, book: GpuHomeBook, rect: SemanticRect, glyphSize: number): void {
    const d = env.draw
    const text = this.text!
    const url = (book.coverUrl ?? '').trim()
    if (url) {
      const key = `appshell-cover:${book.id}`
      let entry = env.cache.get(key)
      if (!entry) {
        void env.cache.load(key, url).catch(() => undefined)
      }
      if (entry && !entry.loadError && entry.source) {
        const src = entry.source
        const sw = src instanceof HTMLImageElement ? src.naturalWidth : src.width
        const sh = src instanceof HTMLImageElement ? src.naturalHeight : src.height
        const crop = sw > 0 && sh > 0 ? coverCrop(sw, sh, rect.width, rect.height) : null
        const tex = crop ? env.cache.ensureTexture(entry) : null
        if (tex && crop) {
          d.roundRect(rect.x, rect.y, rect.width, rect.height, 6, rgba(coverTone(book.name)), 1)
          d.pushClip(rect.x, rect.y, rect.width, rect.height)
          d.texturedQuadUV(tex, rect.x, rect.y, rect.width, rect.height, crop.u0, crop.v0, crop.u1, crop.v1, 1)
          d.popClip()
          return
        }
      }
      // 加载中/失败:回退首字封面
    }
    d.roundRect(rect.x, rect.y, rect.width, rect.height, 6, rgba(coverTone(book.name)), 1)
    text.drawText(env, firstGrapheme(book.name), rect.x + rect.width / 2, rect.y + (rect.height - glyphSize * 1.2) / 2, glyphSize, C.paper, { align: 'center' })
  }

  private toastRect(layout: GpuAppShellLayout): SemanticRect | null {
    if (!this.toast || !this.text) return null
    const w = Math.ceil(this.text.measure(this.toast.text, 13)) + 32
    const h = 36
    const x = (layout.width - w) / 2
    const y = layout.navMode === 'side' ? layout.height - 24 - h : layout.nav.y - 12 - h
    return { x, y, width: w, height: h }
  }

  private drawToast(env: SceneEnv, layout: GpuAppShellLayout): void {
    const r = this.toastRect(layout)
    if (!r) return
    const d = env.draw
    const text = this.text!
    d.rect(r.x + 1, r.y + 2, r.width, r.height, rgba(THEME.ink, 26))
    d.roundRect(r.x, r.y, r.width, r.height, 999, rgba(THEME.ink, 235))
    text.drawText(env, this.toast!.text, r.x + r.width / 2, centerY(r.y, r.height, 13), 13, C.paper, { align: 'center' })
  }

  private drawDialog(env: SceneEnv, layout: GpuAppShellLayout): void {
    const spec = this.dialog
    if (!spec) {
      this.dialogPanelRect = null
      this.dialogBodyRect = null
      this.dialogErrorRect = null
      return
    }
    const d = env.draw
    const text = this.text!
    d.rect(0, 0, layout.width, layout.height, rgba(THEME.ink, 115))
    const w = Math.min(400, Math.max(200, layout.width - 32))
    // #t216b 正文行策略走纯函数(lines 保行逐行省略 / body 换行封顶 8);
    // 面板高度无错误行时与旧公式逐项一致(零像素漂移)。
    const bodyLines = computeGpuAppDialogBodyLines(spec, w - 32, (t, s) => text.measure(t, s))
    const bodyH = bodyLines.length * 20
    const h = computeGpuAppDialogPanelHeight(bodyLines.length, !!spec.error)
    const x = (layout.width - w) / 2
    const y = Math.max(16, (layout.height - h) / 2)
    this.dialogPanelRect = { x, y, width: w, height: h }
    d.rect(x + 2, y + 6, w, h, rgba(THEME.ink, 30))
    d.roundRect(x, y, w, h, 12, rgba(THEME.paper), 1)
    text.drawText(env, spec.name, x + 16, y + 16, 16, C.ink, { maxWidth: w - 32 })
    let by = y + 16 + 22 + 10
    this.dialogBodyRect = { x: x + 16, y: by, width: w - 32, height: bodyH }
    for (const line of bodyLines) {
      text.drawText(env, line, x + 16, by, 13, C.ink2, { maxWidth: w - 32 })
      by += 20
    }
    // #t216b 错误行(确认异步失败):正文下方红字。
    this.dialogErrorRect = null
    if (spec.error) {
      const ey = by + 4
      this.dialogErrorRect = { x: x + 16, y: ey, width: w - 32, height: 20 }
      text.drawText(env, spec.error, x + 16, ey, 13, C.danger, { maxWidth: w - 32 })
    }
    const confirmLabel = spec.busy ? '处理中…' : spec.confirmLabel ?? '确定'
    const cancelLabel = spec.cancelLabel ?? '取消'
    const confirmW = Math.ceil(text.measure(confirmLabel, 13)) + 32
    const cancelW = Math.ceil(text.measure(cancelLabel, 13)) + 32
    const btnY = y + h - 16 - 44
    // #t216b hideCancel(信息型弹窗):取消钮不画不注册;confirm 独占右侧。
    const cancelRect: SemanticRect | null = spec.hideCancel
      ? null
      : { x: x + w - 16 - cancelW - 10 - confirmW, y: btnY, width: cancelW, height: 44 }
    const confirmRect: SemanticRect = { x: x + w - 16 - confirmW, y: btnY, width: confirmW, height: 44 }
    // #t216b 额外动作按钮(关于的「清空」):按钮行左侧,中性样式(旧 .mo-btn.tiny 口径)。
    const extraRect: SemanticRect | null = spec.extraLabel
      ? { x: x + 16, y: btnY, width: Math.ceil(text.measure(spec.extraLabel, 13)) + 32, height: 44 }
      : null
    if (cancelRect) {
      d.roundRect(cancelRect.x, cancelRect.y, cancelRect.width, cancelRect.height, 999, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, cancelRect.x, cancelRect.y, cancelRect.width, cancelRect.height, 999, THEME.line, THEME.paper2)
      text.drawText(env, cancelLabel, cancelRect.x + cancelRect.width / 2, centerY(cancelRect.y, 44, 13), 13, C.ink2, { align: 'center' })
    }
    if (extraRect && spec.extraLabel) {
      d.roundRect(extraRect.x, extraRect.y, extraRect.width, extraRect.height, 999, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, extraRect.x, extraRect.y, extraRect.width, extraRect.height, 999, THEME.line, THEME.paper2)
      text.drawText(env, spec.extraLabel, extraRect.x + extraRect.width / 2, centerY(extraRect.y, 44, 13), 13, C.ink2, { align: 'center' })
    }
    if (spec.busy) {
      // 忙碌:确认钮转中性样式(与取消钮同),标签「处理中…」(旧 DOM 逐字)。
      d.roundRect(confirmRect.x, confirmRect.y, confirmRect.width, confirmRect.height, 999, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, confirmRect.x, confirmRect.y, confirmRect.width, confirmRect.height, 999, THEME.line, THEME.paper2)
      text.drawText(env, confirmLabel, confirmRect.x + confirmRect.width / 2, centerY(confirmRect.y, 44, 13), 13, C.ink2, { align: 'center' })
    } else {
      d.roundRect(confirmRect.x, confirmRect.y, confirmRect.width, confirmRect.height, 999, rgba(THEME.accent), 1)
      text.drawText(env, confirmLabel, confirmRect.x + confirmRect.width / 2, centerY(confirmRect.y, 44, 13), 13, C.paper, { align: 'center' })
    }
    // 弹窗控件(命中/焦点陷阱用)。#t206d:保留书籍信息弹窗控件(book-edit-*),
    // 壳弹窗与模态弹窗可共存(正常宿主不会同时开,防御性处理)。
    this.controls = this.controls.filter((c) => c.region !== 'dialog' || c.id.startsWith('book-edit-'))
    this.controls.push({
      id: 'dialog-confirm', role: 'button', name: confirmLabel, focusable: true,
      rect: confirmRect, region: 'dialog',
      action: () => {
        const dlg = this.dialog
        if (!dlg || dlg.busy) return
        // #t216b closeOnConfirm=false:宿主驱动异步流(updateDialog busy/error → closeDialog);
        // 缺省旧行为:先关再回调。
        if (dlg.closeOnConfirm !== false) this.closeDialog()
        const cb = dlg.onConfirm
        if (cb) {
          try {
            cb()
          } catch {
            /* 隔离 */
          }
        }
      },
    })
    if (extraRect && spec.extraLabel) {
      this.controls.push({
        id: 'dialog-extra', role: 'button', name: spec.extraLabel, focusable: true,
        rect: extraRect, region: 'dialog',
        action: () => {
          const dlg = this.dialog
          if (!dlg || dlg.busy) return
          const cb = dlg.onExtra
          if (cb) {
            try {
              cb()
            } catch {
              /* 隔离 */
            }
          }
        },
      })
    }
    if (cancelRect) {
      this.controls.push({
        id: 'dialog-cancel', role: 'button', name: cancelLabel, focusable: true,
        rect: cancelRect, region: 'dialog',
        action: () => {
          const dlg = this.dialog
          if (!dlg || dlg.busy) return
          this.closeDialog()
        },
      })
    }
    this.drawPressedAndRing(env, 'dialog')
  }

  /**
   * #t206d 书籍信息弹窗(模态覆盖层,旧 DOM book-edit-mask/panel 口径):
   * 遮罩(点击关闭)→ 面板(role dialog)→ 标题/✕/说明 → 四字段行(书名/作者/简介/封面 URL,
   * 原生输入在 NativeInputLayer)→ 按钮行(选封面图/保存/取消)→ 通知(有文案才占位)。
   * 几何每帧重算(视口坐标,不随列表滚动);控件每帧注册(只清 book-edit- 前缀,
   * 与壳弹窗控件共存);遮罩/面板不可聚焦,四按钮可聚焦(Tab 焦点陷阱见 handleKey)。
   * 保存按钮发 save-book-edit,payload = BookEditSavePayload JSON(场景发原值,
   * trim/校验由宿主做,与旧 DOM saveBookEdit 同口径)。
   */
  private drawBookEdit(env: SceneEnv, layout: GpuAppShellLayout): void {
    // 清理模态残留控件(未展开时),保证关闭后命中/语义树无残留。
    this.controls = this.controls.filter((c) => !c.id.startsWith('book-edit-'))
    if (!this.batchResolved.bookEditOpen || !this.shelf) {
      this.bookEditGeom = null
      return
    }
    const d = env.draw
    const text = this.text!
    const W = layout.width
    const H = layout.height
    // -- 几何(视口坐标) ------------------------------------------------------
    const pw = Math.min(520, W - 32)
    const pad = 16
    const innerW = pw - pad * 2
    const headH = 44
    const descH = 20
    const labelH = 18
    const rowH = 44
    const introH = 88
    const btnH = 44
    const noticeH = 20
    const noticeText = this.batchResolved.bookEditNotice
    const hasNotice = !!noticeText
    let h = pad + headH + 8 + descH + 10
    h += labelH + 4 + rowH // 书名
    h += labelH + 4 + rowH // 作者
    h += labelH + 4 + introH // 简介(textarea)
    h += labelH + 4 + rowH // 封面 URL
    h += 14 + btnH
    if (hasNotice) h += 10 + noticeH
    h += pad
    const x = (W - pw) / 2
    const y = Math.max(16, (H - h) / 2)
    // -- 绘制 ------------------------------------------------------------------
    d.rect(0, 0, W, H, rgba(THEME.ink, 128)) // 遮罩
    d.rect(x + 2, y + 6, pw, h, rgba(THEME.ink, 30)) // 投影
    d.roundRect(x, y, pw, h, 12, rgba(THEME.paper), 1) // 面板
    text.drawText(env, '书籍信息', x + pad, y + pad + (headH - 22) / 2, 16, C.ink)
    const closeRect: SemanticRect = { x: x + pw - pad - 44, y: y + pad, width: 44, height: 44 }
    text.drawText(env, '✕', closeRect.x + closeRect.width / 2, centerY(closeRect.y, 44, 16), 16, C.ink2, { align: 'center' })
    text.drawText(env, '只改本地书架里的这本，不改书源。', x + pad, y + pad + headH + 8, 13, C.ink2, { maxWidth: innerW })
    // 字段行:label 在上,输入框底在下(原生输入覆盖其上)。
    let fy = y + pad + headH + 8 + descH + 10
    const fields: BookEditGeom['fields'] = []
    const addField = (fieldId: string, label: string, kind: 'input' | 'textarea', fh: number): void => {
      text.drawText(env, label, x + pad, fy, 12, C.ink2)
      const rect: SemanticRect = { x: x + pad, y: fy + labelH + 4, width: innerW, height: fh }
      d.roundRect(rect.x, rect.y, rect.width, rect.height, 8, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, rect.x, rect.y, rect.width, rect.height, 8, THEME.line, THEME.paper2)
      fields.push({ fieldId, kind, label, labelPos: { x: x + pad, y: fy }, rect })
      fy += labelH + 4 + fh
    }
    addField(BOOK_EDIT_NAME_FIELD, '书名', 'input', rowH)
    addField(BOOK_EDIT_AUTHOR_FIELD, '作者', 'input', rowH)
    addField(BOOK_EDIT_INTRO_FIELD, '简介', 'textarea', introH)
    addField(BOOK_EDIT_COVER_FIELD, '封面地址', 'input', rowH)
    // 按钮行(旧 DOM 顺序:选封面图/保存/取消;保存为强调色)。
    const btnY = fy + 14
    const pickLabel = '选封面图'
    const saveLabel = '保存'
    const cancelLabel = '取消'
    const pickW = Math.max(88, Math.ceil(text.measure(pickLabel, 13)) + 32)
    const saveW = Math.max(88, Math.ceil(text.measure(saveLabel, 13)) + 32)
    const cancelW = Math.max(88, Math.ceil(text.measure(cancelLabel, 13)) + 32)
    const pickRect: SemanticRect = { x: x + pad, y: btnY, width: pickW, height: btnH }
    const saveRect: SemanticRect = { x: pickRect.x + pickW + 10, y: btnY, width: saveW, height: btnH }
    const cancelRect: SemanticRect = { x: saveRect.x + saveW + 10, y: btnY, width: cancelW, height: btnH }
    d.roundRect(pickRect.x, pickRect.y, pickRect.width, pickRect.height, 999, rgba(THEME.paper2), 1)
    this.strokeRoundRect(env, pickRect.x, pickRect.y, pickRect.width, pickRect.height, 999, THEME.line, THEME.paper2)
    text.drawText(env, pickLabel, pickRect.x + pickRect.width / 2, centerY(pickRect.y, btnH, 13), 13, C.ink2, { align: 'center' })
    d.roundRect(saveRect.x, saveRect.y, saveRect.width, saveRect.height, 999, rgba(THEME.accent), 1)
    text.drawText(env, saveLabel, saveRect.x + saveRect.width / 2, centerY(saveRect.y, btnH, 13), 13, C.paper, { align: 'center' })
    d.roundRect(cancelRect.x, cancelRect.y, cancelRect.width, cancelRect.height, 999, rgba(THEME.paper2), 1)
    this.strokeRoundRect(env, cancelRect.x, cancelRect.y, cancelRect.width, cancelRect.height, 999, THEME.line, THEME.paper2)
    text.drawText(env, cancelLabel, cancelRect.x + cancelRect.width / 2, centerY(cancelRect.y, btnH, 13), 13, C.ink2, { align: 'center' })
    // 通知(有文案才画/占位;语义节点同条件,见 buildDesiredNodes)。
    let noticeRect: SemanticRect | null = null
    if (hasNotice) {
      const ny = btnY + btnH + 10
      text.drawText(env, noticeText, x + pad, ny, 12, C.ink2, { maxWidth: innerW })
      noticeRect = { x: x + pad, y: ny, width: innerW, height: noticeH }
    }
    // -- 控件注册(命中顺序=注册逆序:取消→保存→选封面→✕→面板→遮罩) ----------
    const mirror = this.bookEditMirror
    const closeAction = (): void => {
      this.shelfAction(SHELF_BATCH_ACTIONS.closeBookEdit)
    }
    this.controls.push(
      {
        id: 'book-edit-mask', role: 'button', name: '关闭书籍信息', focusable: false,
        rect: { x: 0, y: 0, width: W, height: H }, region: 'dialog', action: closeAction,
      },
      {
        id: 'book-edit-panel', role: 'dialog', name: '书籍信息', focusable: false,
        rect: { x, y, width: pw, height: h }, region: 'dialog', action: null, states: { modal: true },
      },
      { id: 'book-edit-close', role: 'button', name: '关闭', focusable: true, rect: closeRect, region: 'dialog', action: closeAction },
      {
        id: 'book-edit-cover-pick', role: 'button', name: pickLabel, focusable: true, rect: pickRect, region: 'dialog',
        action: (): void => {
          this.shelfAction(SHELF_BATCH_ACTIONS.pickBookCover)
        },
      },
      {
        id: 'book-edit-save', role: 'button', name: saveLabel, focusable: true, rect: saveRect, region: 'dialog',
        action: (): void => {
          this.shelfAction(
            SHELF_BATCH_ACTIONS.saveBookEdit,
            JSON.stringify({
              id: mirror.bookId,
              name: mirror.name,
              author: mirror.author,
              intro: mirror.intro,
              coverUrl: mirror.cover,
            }),
          )
        },
      },
      { id: 'book-edit-cancel', role: 'button', name: cancelLabel, focusable: true, rect: cancelRect, region: 'dialog', action: closeAction },
    )
    this.bookEditGeom = {
      panel: { x, y, width: pw, height: h },
      close: closeRect,
      heading: { x: x + pad, y: y + pad },
      desc: { x: x + pad, y: y + pad + headH + 8 },
      fields,
      pick: pickRect,
      save: saveRect,
      cancel: cancelRect,
      notice: noticeRect,
    }
    this.drawPressedAndRing(env, 'dialog')
  }

  /**
   * #t211b 笔记编辑弹窗(模态覆盖层,旧 DOM note-edit L12835–12849 口径):
   * 遮罩(点击取消)→ 面板(role dialog,挡面板区点击防误关丢文本)→ 标题/✕ →
   * 引文(只读 status 节点)→ 正文 textarea(原生字段,值在镜像)→ 按钮行(保存/取消)。
   * 几何每帧重算(视口坐标,不随列表滚动);控件每帧注册(只清 dialog 区 note-edit-
   * 前缀,与 book-edit-* 控件及 home 区 note-edit-<idx> 行钮共存);遮罩/面板/引文
   * 不可聚焦,三按钮可聚焦(Tab 焦点陷阱见 handleKey)。
   * 保存按钮发 note-edit-save(无 payload;文本经 note-edit-text input 事件已上抛,
   * 宿主持草稿,与旧 DOM saveNoteEdit 同口径);busy 时保存禁用。
   */
  private drawNoteEditor(env: SceneEnv, layout: GpuAppShellLayout): void {
    // 清理模态残留控件(未展开时),保证关闭后命中/语义树无残留。
    // 只清 dialog 区:home 区行内编辑钮 id 同为 note-edit-<idx>(noteEditPrefix),不得误删。
    this.controls = this.controls.filter((c) => !(c.region === 'dialog' && c.id.startsWith('note-edit-')))
    const ne = this.profile?.noteEditor
    if (!this.noteEditorOpen() || !ne) {
      this.noteEditorGeom = null
      return
    }
    const d = env.draw
    const text = this.text!
    const W = layout.width
    const H = layout.height
    // -- 几何(视口坐标) ------------------------------------------------------
    const pw = Math.min(520, W - 32)
    const pad = 16
    const innerW = pw - pad * 2
    const headH = 44
    const descH = 20
    const labelH = 18
    const textH = 160
    const btnH = 44
    // 引文行仅在 quote 非空时存在(旧 DOM v-if="editingNote.quote" 同口径;空则整块收起)。
    const hasQuote = ne.quote.length > 0
    const quoteH = hasQuote ? descH + 10 : 0
    const h = pad + headH + 8 + quoteH + labelH + 4 + textH + 14 + btnH + pad
    const x = (W - pw) / 2
    const y = Math.max(16, (H - h) / 2)
    // -- 绘制 ------------------------------------------------------------------
    d.rect(0, 0, W, H, rgba(THEME.ink, 128)) // 遮罩
    d.rect(x + 2, y + 6, pw, h, rgba(THEME.ink, 30)) // 投影
    d.roundRect(x, y, pw, h, 12, rgba(THEME.paper), 1) // 面板
    text.drawText(env, PROFILE_NOTE_EDIT_TITLE, x + pad, y + pad + (headH - 22) / 2, 16, C.ink)
    const closeRect: SemanticRect = { x: x + pw - pad - 44, y: y + pad, width: 44, height: 44 }
    text.drawText(env, '✕', closeRect.x + closeRect.width / 2, centerY(closeRect.y, 44, 16), 16, C.ink2, { align: 'center' })
    // 引文(只读;超长截断单行加 ellipsis;语义节点名给全文)。quote 空 → 不绘制不挂节点。
    let quoteRect: SemanticRect | null = null
    if (hasQuote) {
      const quoteFull = ne.quote
      let quoteText = quoteFull
      if (text.measure(quoteText, 13) > innerW) {
        quoteText = quoteFull
        while (quoteText.length > 0 && text.measure(quoteText + '…', 13) > innerW) quoteText = quoteText.slice(0, -1)
        quoteText += '…'
      }
      quoteRect = { x: x + pad, y: y + pad + headH + 8, width: innerW, height: descH }
      text.drawText(env, quoteText, quoteRect.x, quoteRect.y, 13, C.ink3, { maxWidth: innerW })
    }
    // 字段:label 在上,textarea 底在下(原生输入覆盖其上)。
    const fy = y + pad + headH + 8 + quoteH
    text.drawText(env, '笔记正文', x + pad, fy, 12, C.ink2)
    const taRect: SemanticRect = { x: x + pad, y: fy + labelH + 4, width: innerW, height: textH }
    d.roundRect(taRect.x, taRect.y, taRect.width, taRect.height, 8, rgba(THEME.paper2), 1)
    this.strokeRoundRect(env, taRect.x, taRect.y, taRect.width, taRect.height, 8, THEME.line, THEME.paper2)
    // 按钮行(保存=强调色,busy 禁用;取消=中性)。
    const btnY = fy + labelH + 4 + textH + 14
    const saveLabel = PROFILE_NOTE_SAVE_LABEL
    const cancelLabel = PROFILE_NOTE_CANCEL_LABEL
    const saveW = Math.max(88, Math.ceil(text.measure(saveLabel, 13)) + 32)
    const cancelW = Math.max(88, Math.ceil(text.measure(cancelLabel, 13)) + 32)
    const saveRect: SemanticRect = { x: x + pad, y: btnY, width: saveW, height: btnH }
    const cancelRect: SemanticRect = { x: saveRect.x + saveW + 10, y: btnY, width: cancelW, height: btnH }
    const saveDisabled = profileNoteEditorSaveDisabled(ne)
    if (saveDisabled) {
      d.roundRect(saveRect.x, saveRect.y, saveRect.width, saveRect.height, 999, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, saveRect.x, saveRect.y, saveRect.width, saveRect.height, 999, THEME.line, THEME.paper2)
      text.drawText(env, saveLabel, saveRect.x + saveRect.width / 2, centerY(saveRect.y, btnH, 13), 13, C.ink3, { align: 'center' })
    } else {
      d.roundRect(saveRect.x, saveRect.y, saveRect.width, saveRect.height, 999, rgba(THEME.accent), 1)
      text.drawText(env, saveLabel, saveRect.x + saveRect.width / 2, centerY(saveRect.y, btnH, 13), 13, C.paper, { align: 'center' })
    }
    d.roundRect(cancelRect.x, cancelRect.y, cancelRect.width, cancelRect.height, 999, rgba(THEME.paper2), 1)
    this.strokeRoundRect(env, cancelRect.x, cancelRect.y, cancelRect.width, cancelRect.height, 999, THEME.line, THEME.paper2)
    text.drawText(env, cancelLabel, cancelRect.x + cancelRect.width / 2, centerY(cancelRect.y, btnH, 13), 13, C.ink2, { align: 'center' })
    // -- 控件注册(命中顺序=注册逆序:取消→保存→✕→引文→面板→遮罩) ----------
    // 引文条件注册:显式 Control[] 标注,防止条件展开失去上下文类型导致 role 被拓宽为 string。
    const quoteControls: Control[] = quoteRect
      ? [{
          id: PROFILE_NODE.noteEditQuote, role: 'status', name: ne.quote, focusable: false,
          rect: quoteRect, region: 'dialog', action: null,
        }]
      : []
    const cancelAction = (): void => {
      this.profileAction('note-edit-cancel')
    }
    this.controls.push(
      {
        id: PROFILE_NODE.noteEditMask, role: 'button', name: '关闭编辑笔记', focusable: false,
        rect: { x: 0, y: 0, width: W, height: H }, region: 'dialog', action: cancelAction,
      },
      {
        id: 'note-edit-panel', role: 'dialog', name: PROFILE_NOTE_EDIT_TITLE, focusable: false,
        rect: { x, y, width: pw, height: h }, region: 'dialog', action: null, states: { modal: true },
      },
      ...quoteControls,
      { id: PROFILE_NODE.noteEditClose, role: 'button', name: '关闭', focusable: true, rect: closeRect, region: 'dialog', action: cancelAction },
      {
        id: PROFILE_NODE.noteEditSave, role: 'button', name: saveLabel, focusable: true, rect: saveRect, region: 'dialog',
        action: saveDisabled ? null : (): void => {
          this.profileAction('note-edit-save')
        },
        states: saveDisabled ? { disabled: true } : undefined,
      },
      { id: PROFILE_NODE.noteEditCancel, role: 'button', name: cancelLabel, focusable: true, rect: cancelRect, region: 'dialog', action: cancelAction },
    )
    this.noteEditorGeom = { textarea: taRect }
    this.drawPressedAndRing(env, 'dialog')
  }

  /**
   * #t211c 备份导入预览弹窗(旧 DOM backup-import-mask/backup-import-preview,paused+preview 才开)。
   * 遮罩 ink128;面板居中、内容超高裁剪滚动(backupImportScroll);头部固定(导入预览+✕);
   * 内容:提示→fileName→列表行(rows/themes/covers/fonts/补齐设置)→未包含→warnings→按钮行。
   * 关闭(遮罩/✕/取消/Escape)同路 backup-import-dismiss;开始导入 backup-import-confirm。
   */
  private drawBackupImportPreview(env: SceneEnv, layout: GpuAppShellLayout): void {
    // 清理模态残留控件(未展开时),保证关闭后命中/语义树无残留。只清 dialog 区备份预览节点。
    this.controls = this.controls.filter((c) => !(c.region === 'dialog' && c.id.startsWith('backup-import-')))
    const biv = this.profile?.backupImport
    if (!this.backupImportPreviewOpen() || !biv) {
      this.backupImportGeom = null
      return
    }
    const d = env.draw
    const text = this.text!
    const W = layout.width
    const H = layout.height
    // -- 内容行列表(旧 backupImportRows + themes/covers/fonts/补齐设置 顺序) --
    const rowDefs: { id: string; label: string; detail: string }[] = []
    for (const r of biv.rows) {
      rowDefs.push({ id: `${PROFILE_NODE.backupImportRowPrefix}${r.key}`, label: r.label, detail: `新增 ${r.added} · 更新 ${r.updated} · 跳过 ${r.skipped}` })
    }
    if (biv.themeRow && biv.themeRow.total > 0) {
      rowDefs.push({ id: PROFILE_NODE.backupImportTheme, label: '自定义主题', detail: `新增 ${biv.themeRow.added} · 同名跳过 ${biv.themeRow.skipped}` })
    }
    if (biv.coverCount) rowDefs.push({ id: PROFILE_NODE.backupImportCover, label: '封面', detail: `${biv.coverCount} 张` })
    if (biv.fontCount) rowDefs.push({ id: PROFILE_NODE.backupImportFont, label: '自定义字体', detail: `${biv.fontCount} 个` })
    rowDefs.push({ id: PROFILE_NODE.backupImportSettings, label: '补齐设置', detail: biv.settingLabels.length ? biv.settingLabels.join('、') : '没有缺项' })
    const notIncludedText = biv.notIncluded.length ? `${PROFILE_BACKUP_IMPORT_NOT_INCLUDED_PREFIX}${biv.notIncluded.join('、')}` : ''
    const warningTexts = biv.warnings.map((w) => `· ${w}`)
    // -- 几何(内容空间 y 从 0 起;绘制时 +panel.y+headH-scroll) --
    const pw = Math.min(520, W - 32)
    const pad = 16
    const innerW = pw - pad * 2
    const headH = 44
    const lineH = 18
    const rowH = 40
    const measure = (t: string, s: number): number => text.measure(t, s)
    const wrapLines = (s: string, fs: number): string[] => wrapText(s, innerW, fs, measure)
    const noteLines = wrapLines(PROFILE_BACKUP_IMPORT_PREVIEW_NOTE, 12.5)
    const fnLines = biv.fileName ? wrapLines(biv.fileName, 12.5) : []
    const niLines = notIncludedText ? wrapLines(notIncludedText, 12.5) : []
    const warnLineSets = warningTexts.map((w) => wrapLines(w, 12.5))
    const confirmLabel = biv.busy ? PROFILE_BACKUP_IMPORT_CONFIRM_BUSY : PROFILE_BACKUP_IMPORT_CONFIRM_LABEL
    const confirmW = Math.max(88, Math.ceil(measure(confirmLabel, 13)) + 32)
    const dismissW = Math.max(88, Math.ceil(measure(PROFILE_BACKUP_IMPORT_CANCEL_LABEL, 13)) + 32)
    // 内容总高(提示→fileName→行→未包含→warnings→按钮行)。
    let contentH = noteLines.length * lineH + 8
    if (fnLines.length) contentH += fnLines.length * lineH + 8
    contentH += rowDefs.length * rowH
    if (niLines.length) contentH += niLines.length * lineH + 8
    for (const ws of warnLineSets) contentH += ws.length * lineH + 4
    contentH += 12 + 44
    // -- 面板定位(居中,内容超高则裁剪滚动) --
    const availH = H - 32
    const contentAvail = Math.max(120, availH - headH)
    const shownH = Math.min(contentH, contentAvail)
    const panelH = headH + shownH
    const maxScroll = Math.max(0, contentH - contentAvail)
    this.backupImportScroll = clamp(this.backupImportScroll, 0, maxScroll)
    const px = (W - pw) / 2
    const py = Math.max(16, (H - panelH) / 2)
    // -- 绘制 --
    d.rect(0, 0, W, H, rgba(THEME.ink, 128)) // 遮罩
    d.rect(px + 2, py + 6, pw, panelH, rgba(THEME.ink, 30)) // 投影
    d.roundRect(px, py, pw, panelH, 12, rgba(THEME.paper), 1) // 面板
    // 头部(固定,不随内容滚动)。
    text.drawText(env, PROFILE_BACKUP_IMPORT_PREVIEW_HEAD, px + pad, py + pad + (headH - 22) / 2, 16, C.ink)
    const closeRect: SemanticRect = { x: px + pw - pad - 44, y: py + pad, width: 44, height: 44 }
    text.drawText(env, '✕', closeRect.x + closeRect.width / 2, centerY(closeRect.y, 44, 16), 16, C.ink2, { align: 'center' })
    // 内容区(裁剪 + 滚动平移)。
    const scroll = this.backupImportScroll
    d.pushClip(px, py + headH, pw, shownH)
    let ccy = py + headH - scroll // 内容空间 y=0 映射到绘制坐标
    const drawWrapped = (s: string, fs: number, color: string): SemanticRect | null => {
      const lines = wrapLines(s, fs)
      if (!lines.length) return null
      const r: SemanticRect = { x: px + pad, y: ccy, width: innerW, height: lines.length * lineH }
      lines.forEach((line, i) => {
        text.drawText(env, line, r.x, centerY(ccy + i * lineH, lineH, fs), fs, color, { maxWidth: innerW })
      })
      ccy += r.height
      return r
    }
    drawWrapped(PROFILE_BACKUP_IMPORT_PREVIEW_NOTE, 12.5, C.ink3)
    ccy += 8
    let fnRect: SemanticRect | null = null
    if (fnLines.length) {
      fnRect = drawWrapped(biv.fileName ?? '', 12.5, C.ink3)
      ccy += 8
    }
    // 列表行(label 上 / detail 下,两行块)。
    const rowRects: { id: string; name: string; rect: SemanticRect }[] = []
    for (const rd of rowDefs) {
      const rect: SemanticRect = { x: px + pad, y: ccy, width: innerW, height: rowH }
      text.drawText(env, rd.label, rect.x, centerY(ccy, 18, 13), 13, C.ink)
      text.drawText(env, rd.detail, rect.x, centerY(ccy + 18, 18, 12.5), 12.5, C.ink3, { maxWidth: innerW })
      rowRects.push({ id: rd.id, name: `${rd.label} ${rd.detail}`, rect })
      ccy += rowH
    }
    let niRect: SemanticRect | null = null
    if (niLines.length) {
      niRect = drawWrapped(notIncludedText, 12.5, C.ink3)
      ccy += 8
    }
    const warnRects: { id: string; name: string; rect: SemanticRect }[] = []
    for (let i = 0; i < warnLineSets.length; i++) {
      const rect = drawWrapped(warningTexts[i] ?? '', 12.5, C.ink3)
      if (rect) warnRects.push({ id: `${PROFILE_NODE.backupImportWarningPrefix}${i}`, name: warningTexts[i] ?? '', rect })
      ccy += 4
    }
    ccy += 12
    // 按钮行(dismiss 取消 / confirm 开始导入)。
    const btnY = ccy
    const dismissRect: SemanticRect = { x: px + pad, y: btnY, width: dismissW, height: 44 }
    const confirmRect: SemanticRect = { x: dismissRect.x + dismissW + 10, y: btnY, width: confirmW, height: 44 }
    d.roundRect(dismissRect.x, dismissRect.y, dismissRect.width, dismissRect.height, 999, rgba(THEME.paper2), 1)
    this.strokeRoundRect(env, dismissRect.x, dismissRect.y, dismissRect.width, dismissRect.height, 999, THEME.line, THEME.paper2)
    text.drawText(env, PROFILE_BACKUP_IMPORT_CANCEL_LABEL, dismissRect.x + dismissRect.width / 2, centerY(dismissRect.y, 44, 13), 13, biv.busy ? C.ink3 : C.ink2, { align: 'center' })
    if (biv.busy) {
      d.roundRect(confirmRect.x, confirmRect.y, confirmRect.width, confirmRect.height, 999, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, confirmRect.x, confirmRect.y, confirmRect.width, confirmRect.height, 999, THEME.line, THEME.paper2)
      text.drawText(env, confirmLabel, confirmRect.x + confirmRect.width / 2, centerY(confirmRect.y, 44, 13), 13, C.ink3, { align: 'center' })
    } else {
      d.roundRect(confirmRect.x, confirmRect.y, confirmRect.width, confirmRect.height, 999, rgba(THEME.accent), 1)
      text.drawText(env, confirmLabel, confirmRect.x + confirmRect.width / 2, centerY(confirmRect.y, 44, 13), 13, C.paper, { align: 'center' })
    }
    d.popClip()
    // -- 控件注册(命中顺序=注册逆序:confirm→dismiss→warnings→not-included→rows→行→✕→面板→遮罩) --
    const dismissAction = (): void => { this.profileAction('backup-import-dismiss') }
    const rowControls: Control[] = rowRects.map((rr) => ({ id: rr.id, role: 'listitem', name: rr.name, focusable: false, rect: rr.rect, region: 'dialog', action: null }))
    const warnControls: Control[] = warnRects.map((wr) => ({ id: wr.id, role: 'status', name: wr.name, focusable: false, rect: wr.rect, region: 'dialog', action: null }))
    const niControl: Control[] = niRect && notIncludedText
      ? [{ id: PROFILE_NODE.backupNotIncluded, role: 'status', name: notIncludedText, focusable: false, rect: niRect, region: 'dialog', action: null }]
      : []
    const fnControl: Control[] = fnRect && biv.fileName
      ? [{ id: PROFILE_NODE.backupFileName, role: 'status', name: biv.fileName, focusable: false, rect: fnRect, region: 'dialog', action: null }]
      : []
    this.controls.push(
      {
        id: PROFILE_NODE.backupImportMask, role: 'dialog', name: PROFILE_BACKUP_IMPORT_PREVIEW_TITLE, focusable: false,
        rect: { x: 0, y: 0, width: W, height: H }, region: 'dialog', action: dismissAction,
      },
      {
        id: PROFILE_NODE.backupImportPreview, role: 'dialog', name: PROFILE_BACKUP_IMPORT_PREVIEW_TITLE, focusable: false,
        rect: { x: px, y: py, width: pw, height: panelH }, region: 'dialog', action: null, states: { modal: true },
      },
      { id: PROFILE_NODE.backupImportClose, role: 'button', name: PROFILE_BACKUP_IMPORT_CLOSE_TITLE, focusable: true, rect: closeRect, region: 'dialog', action: dismissAction, states: biv.busy ? { disabled: true } : undefined },
      ...fnControl,
      ...rowControls,
      ...niControl,
      ...warnControls,
      { id: PROFILE_NODE.backupImportDismiss, role: 'button', name: PROFILE_BACKUP_IMPORT_CANCEL_LABEL, focusable: true, rect: dismissRect, region: 'dialog', action: dismissAction, states: biv.busy ? { disabled: true } : undefined },
      {
        id: PROFILE_NODE.backupImportConfirm, role: 'button', name: confirmLabel, focusable: true, rect: confirmRect, region: 'dialog',
        action: biv.busy ? null : (): void => { this.profileAction('backup-import-confirm') },
        states: biv.busy ? { disabled: true } : undefined,
      },
    )
    this.backupImportGeom = {
      mask: { x: 0, y: 0, width: W, height: H },
      panel: { x: px, y: py, width: pw, height: panelH },
      scroll: { y: py + headH, height: shownH, contentHeight: contentH },
    }
    this.backupImportMaxScroll = maxScroll
    this.drawPressedAndRing(env, 'dialog')
  }

  private drawPressedAndRing(env: SceneEnv, region: Control['region']): void {
    const d = env.draw
    const off = region === 'home' ? this.scrollOffset : 0
    for (const c of this.controls) {
      if (c.region !== region) continue
      const y = c.rect.y - off
      if (this.pressedId === c.id && !this.pressMoved) {
        d.rect(c.rect.x, y, c.rect.width, c.rect.height, rgba(THEME.ink, 20))
      }
      if (this.focusId === c.id) {
        // 焦点环:accent 2px + 2px offset
        const rx = c.rect.x - 2
        const ry = y - 2
        const rw = c.rect.width + 4
        const rh = c.rect.height + 4
        d.rect(rx, ry, rw, 2, rgba(THEME.accent), 1)
        d.rect(rx, ry + rh - 2, rw, 2, rgba(THEME.accent), 1)
        d.rect(rx, ry, 2, rh, rgba(THEME.accent), 1)
        d.rect(rx + rw - 2, ry, 2, rh, rgba(THEME.accent), 1)
      }
    }
  }

  // -- 文本/图标小件 ---------------------------------------------------------

  private drawSpaced(
    env: SceneEnv,
    textStr: string,
    x: number,
    yTop: number,
    fontSize: number,
    color: string,
    spacing: number,
    weight: number = 400,
  ): void {
    const text = this.text!
    let cx = x
    for (const ch of Array.from(textStr)) {
      text.drawText(env, ch, cx, yTop, fontSize, color, { weight })
      cx += text.measure(ch, fontSize, weight) + spacing
    }
  }

  /** 圆角描边近似:外圈描边色 + 内圈底色(渲染层无原生 stroke)。 */
  private strokeRoundRect(env: SceneEnv, x: number, y: number, w: number, h: number, r: number, color: UiRgb, bg: UiRgb): void {
    const d = env.draw
    d.roundRect(x, y, w, h, r, rgba(color), 1)
    d.roundRect(x + 1, y + 1, w - 2, h - 2, Math.max(0, r - 1), rgba(bg), 1)
  }

  private icon(env: SceneEnv, kind: IconKind, x: number, y: number, size: number, color: UiRgb): void {
    const d = env.draw
    const lw = Math.max(1.5, size / 12)
    const c = rgba(color)
    const cx = x + size / 2
    const cy = y + size / 2
    switch (kind) {
      case 'search': {
        arc(env, x + size * 0.42, y + size * 0.42, size * 0.28, 0, Math.PI * 2, lw, color)
        d.line(x + size * 0.63, y + size * 0.63, x + size * 0.9, y + size * 0.9, lw, c, 1)
        break
      }
      case 'refresh': {
        arc(env, cx, cy, size * 0.32, -Math.PI * 0.4, Math.PI * 1.1, lw, color)
        const ax = cx + size * 0.32 * Math.cos(-Math.PI * 0.4)
        const ay = cy + size * 0.32 * Math.sin(-Math.PI * 0.4)
        d.line(ax, ay, ax - size * 0.14, ay - size * 0.02, lw, c, 1)
        d.line(ax, ay, ax + size * 0.02, ay - size * 0.15, lw, c, 1)
        break
      }
      case 'home': {
        d.line(x + size * 0.12, y + size * 0.48, cx, y + size * 0.14, lw, c, 1)
        d.line(cx, y + size * 0.14, x + size * 0.88, y + size * 0.48, lw, c, 1)
        d.line(x + size * 0.22, y + size * 0.46, x + size * 0.22, y + size * 0.86, lw, c, 1)
        d.line(x + size * 0.78, y + size * 0.46, x + size * 0.78, y + size * 0.86, lw, c, 1)
        d.line(x + size * 0.22, y + size * 0.86, x + size * 0.78, y + size * 0.86, lw, c, 1)
        d.rect(x + size * 0.42, y + size * 0.62, size * 0.16, size * 0.24, c, 1)
        break
      }
      case 'book': {
        d.line(x + size * 0.2, y + size * 0.16, x + size * 0.2, y + size * 0.84, lw, c, 1)
        d.line(x + size * 0.8, y + size * 0.16, x + size * 0.8, y + size * 0.84, lw, c, 1)
        d.line(x + size * 0.2, y + size * 0.16, x + size * 0.5, y + size * 0.24, lw, c, 1)
        d.line(x + size * 0.8, y + size * 0.16, x + size * 0.5, y + size * 0.24, lw, c, 1)
        d.line(x + size * 0.5, y + size * 0.24, x + size * 0.5, y + size * 0.84, lw, c, 1)
        d.line(x + size * 0.2, y + size * 0.84, x + size * 0.5, y + size * 0.76, lw, c, 1)
        d.line(x + size * 0.8, y + size * 0.84, x + size * 0.5, y + size * 0.76, lw, c, 1)
        break
      }
      case 'compass': {
        arc(env, cx, cy, size * 0.36, 0, Math.PI * 2, lw, color)
        d.line(cx - size * 0.14, cy + size * 0.14, cx + size * 0.05, cy - size * 0.05, lw, c, 1)
        d.line(cx + size * 0.05, cy - size * 0.05, cx + size * 0.16, cy - size * 0.16, lw * 1.4, c, 1)
        break
      }
      case 'rss': {
        d.rect(x + size * 0.2, y + size * 0.72, size * 0.12, size * 0.12, c, 1)
        arc(env, x + size * 0.26, y + size * 0.78, size * 0.28, -Math.PI / 2, 0, lw, color)
        arc(env, x + size * 0.26, y + size * 0.78, size * 0.5, -Math.PI / 2, 0, lw, color)
        break
      }
      case 'person': {
        arc(env, cx, y + size * 0.32, size * 0.16, 0, Math.PI * 2, lw, color)
        arc(env, cx, y + size * 0.86, size * 0.28, Math.PI, Math.PI * 2, lw, color)
        break
      }
    }
  }

  // -- 语义同步 -------------------------------------------------------------

  private buildDesiredNodes(): Map<string, DesiredNode> {
    const nodes = new Map<string, DesiredNode>()
    const off = this.scrollOffset
    const zoom = this.uiZoom
    const add = (id: string, role: SemanticRole, name: string, rect: SemanticRect | null, states?: SemanticStates): void => {
      // #t206a:SemanticRegistry.upsert 对 states 与旧值浅合并(ui-semantic.ts:
      // `{...prev.states, ...node.states}`,render/ 保护目录不可改);若清除某状态
      // (如 tab 选中→取消、书卡退出选择)时省略该键,旧 true 会永久残留。这里把
      // 全部状态键显式补 false 再交给 upsert,合并结果即等于期望值。sameStates
      // 与 applyNode 均按 `?? false` / `=== true` 判定,显式 false 与缺键完全等价,
      // 旧路由(nav 选中恒真、路由不本地切换)行为零变化。
      nodes.set(id, {
        role,
        name,
        states: {
          disabled: false,
          selected: false,
          expanded: false,
          checked: false,
          focused: false,
          busy: false,
          error: false,
          modal: false,
          ...(states ?? {}),
        },
        // 语义层是 DOM(真实 CSS 坐标):bounds 按整体放大倍率换算。
        bounds: rect
          ? { x: rect.x * zoom, y: rect.y * zoom, width: rect.width * zoom, height: rect.height * zoom }
          : undefined,
      })
    }
    for (const c of this.controls) {
      const rect = { ...c.rect }
      if (c.region === 'home') rect.y -= off
      add(c.id, c.role, c.name, rect, { ...(c.states ?? {}), focused: this.focusId === c.id })
    }
    // #t206d:书籍信息弹窗通知节点(role status,仅弹窗展开且有文案时注册;
    // 弹窗为视口坐标,不减 off)。控件由上面 controls 循环带入(含 modal/焦点态)。
    if (this.route === 'shelf' && this.batchResolved.bookEditOpen && this.bookEditGeom?.notice) {
      add('book-edit-notice', 'status', this.batchResolved.bookEditNotice, this.bookEditGeom.notice, {
        focused: this.focusId === 'book-edit-notice',
      })
    }
    // #t206a:headingNodes 为 home 路由标题(home-title/home-updates-heading),仅
    // route==='home' 时并入语义 DOM;否则 home→shelf 切换后旧 home 标题以桌面几何
    // 泄漏进 shelf 语义树(375 宽水平越界)。旧 home 用例 route 恒 'home',行为不变。
    if (this.route === 'home') {
      for (const h of this.headingNodes) {
        const rect = { ...h.rect }
        rect.y -= off
        add(h.id, h.role, h.name, rect, { focused: this.focusId === h.id })
      }
    }
    // #t206b 工具菜单/书架工具折容器节点(语义角色借用:菜单→dialog、工具折→
    // scrollbox;映射依据见 gpu-shelf-tools.ts 头注释)。面板为内容坐标,y -= off。
    if (this.route === 'shelf') {
      const sd = this.shelfGeomData
      if (sd?.tools.menu) {
        const mp = sd.tools.menu.panel
        add('shelf-tool-menu', 'dialog', '更多工具', { x: mp.x, y: mp.y - off, width: mp.width, height: mp.height }, {
          expanded: true,
          focused: this.focusId === 'shelf-tool-menu',
        })
      }
      if (sd?.tools.toolbox) {
        const tp = sd.tools.toolbox.panel
        add('shelf-toolbox', 'scrollbox', '书架工具', { x: tp.x, y: tp.y - off, width: tp.width, height: tp.height }, {
          expanded: true,
          focused: this.focusId === 'shelf-toolbox',
        })
      }
    }
    // #t207a:详情路由语义节点——顶栏标题(heading,固定区不减 off)+ 详情标题节点
    // (书名/目录 heading,内容坐标减 off)+ 「更多」菜单容器(dialog,仅开时注册;
    // 菜单项由 controls 循环带入,语义=button)。detailHeadingNodes 仅 route==='detail'
    // 时并入(与 home headingNodes 同防泄漏口径)。
    if (this.route === 'detail') {
      add('detail-title', 'heading', '详情', { x: BRAND_TITLE_X, y: centerY(0, TOPBAR_HEIGHT, BRAND_TITLE_FONT), width: BRAND_TITLE_FONT * 2, height: Math.round(BRAND_TITLE_FONT * 1.2) }, { focused: this.focusId === 'detail-title' })
      for (const h of this.detailHeadingNodes) {
        const rect = { ...h.rect }
        rect.y -= off
        add(h.id, h.role, h.name, rect, { focused: this.focusId === h.id })
      }
      if (this.detailMoreOpen && this.detailGeomData?.menu) {
        const mp = this.detailGeomData.menu.panel
        add('detail-menu', 'dialog', '更多操作', { x: mp.x, y: mp.y - off, width: mp.width, height: mp.height }, {
          expanded: true,
          focused: this.focusId === 'detail-menu',
        })
      }
    }
    // #t208a:搜索路由——标题节点(减 off;search-key/search-scope 等控件走 controls 循环)。
    if (this.route === 'search') {
      for (const h of this.searchHeadingNodes) {
        add(h.id, h.role, h.name, { x: h.rect.x, y: h.rect.y - off, width: h.rect.width, height: h.rect.height }, {
          focused: this.focusId === h.id,
        })
      }
    }
    // #t208b:发现路由——标题节点(减 off;刷新/chips/动作钮等控件走 controls 循环)。
    if (this.route === 'explore') {
      for (const h of this.exploreHeadingNodes) {
        add(h.id, h.role, h.name, { x: h.rect.x, y: h.rect.y - off, width: h.rect.width, height: h.rect.height }, {
          focused: this.focusId === h.id,
        })
      }
    }
    // #t209a:书源路由——标题节点(减 off;页签/工具栏/行/弹层控件走 controls 循环;
    // 弹层行为视口坐标不减 off,与 detail 弹窗同口径)。
    if (this.route === 'sources') {
      for (const h of this.sourcesHeadingNodes) {
        add(h.id, h.role, h.name, { x: h.rect.x, y: h.rect.y - off, width: h.rect.width, height: h.rect.height }, {
          focused: this.focusId === h.id,
        })
      }
    }
    // #t210a:RSS 路由——标题节点(减 off;行/工具栏/弹层控件走 controls 循环,
    // 弹层头行为视口坐标不减 off,与 detail 弹窗同口径)。
    if (this.route === 'rss') {
      for (const h of this.rssHeadingNodes) {
        add(h.id, h.role, h.name, { x: h.rect.x, y: h.rect.y - off, width: h.rect.width, height: h.rect.height }, {
          focused: this.focusId === h.id,
        })
      }
    }
    const toastRect = this.layout ? this.toastRect(this.layout) : null
    if (this.toast && toastRect) {
      add('shell-toast', 'status', this.toast.text, toastRect, {})
    }
    if (this.dialog) {
      const confirm = this.controls.find((c) => c.id === 'dialog-confirm')
      const cancel = this.controls.find((c) => c.id === 'dialog-cancel')
      const extra = this.controls.find((c) => c.id === 'dialog-extra')
      // #t216b:面板范围取 drawDialog 实际几何(旧 -130/190 为近似);正文/错误行
      // 各自挂节点;hideCancel 时取消节点不存在;忙碌时按钮 aria-disabled。
      if (confirm && this.dialogPanelRect) {
        const busy = this.dialog.busy === true
        add('shell-dialog', 'dialog', this.dialog.name, this.dialogPanelRect, {
          modal: true,
          busy,
          focused: this.focusId === 'shell-dialog',
        })
        const bodyText = this.dialog.lines ? this.dialog.lines.join('\n') : this.dialog.body ?? ''
        if (this.dialogBodyRect && bodyText.length > 0) {
          add('dialog-body', 'status', bodyText, this.dialogBodyRect, {})
        }
        add('dialog-confirm', 'button', confirm.name, confirm.rect, { focused: this.focusId === 'dialog-confirm', disabled: busy })
        if (extra) {
          add('dialog-extra', 'button', extra.name, extra.rect, { focused: this.focusId === 'dialog-extra', disabled: busy })
        }
        if (cancel) {
          add('dialog-cancel', 'button', cancel.name, cancel.rect, { focused: this.focusId === 'dialog-cancel', disabled: busy })
        }
        if (this.dialog.error && this.dialogErrorRect) {
          add('dialog-error', 'alert', this.dialog.error, this.dialogErrorRect, { error: true })
        }
      }
    }
    return nodes
  }

  private syncSemantic(): void {
    const desired = this.buildDesiredNodes()
    const prev = this.semanticSnapshot
    const changed = new Map<string, DesiredNode>()
    for (const [id, node] of desired) {
      const p = prev.get(id)
      if (!p || p.role !== node.role || p.name !== node.name || !sameRect(p.bounds, node.bounds) || !sameStates(p.states, node.states)) {
        changed.set(id, node)
      }
    }
    const removed: string[] = []
    for (const id of prev.keys()) if (!desired.has(id)) removed.push(id)
    if (changed.size > 0 || removed.length > 0) {
      this.registry.batch(() => {
        for (const [id, node] of changed) this.registry.upsert({ id, ...node })
        for (const id of removed) this.registry.remove(id)
      })
      this.semanticSnapshot = desired
    }
  }
}

function sameRect(a: SemanticRect | undefined, b: SemanticRect | undefined): boolean {
  if (!a || !b) return !a && !b
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}

function sameStates(a: SemanticStates, b: SemanticStates): boolean {
  const keys: (keyof SemanticStates)[] = ['disabled', 'selected', 'expanded', 'checked', 'focused', 'busy', 'error', 'modal']
  return keys.every((k) => (a[k] ?? false) === (b[k] ?? false))
}

// ---------------------------------------------------------------------------
// 挂载
// ---------------------------------------------------------------------------

function twoFrames(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  })
}

export async function mountGpuAppShell(
  host: HTMLElement,
  options: GpuAppShellOptions,
): Promise<GpuAppShellHandle> {
  const renderer: SharedRenderer = createRenderer({
    clearColor: [THEME.paper[0], THEME.paper[1], THEME.paper[2], 255],
    preserveDrawingBuffer: true, // E2E 像素断言用 readPixels
    resolveImageSrc: options.resolveImageSrc,
  })
  renderer.mount(host)
  const mounted = renderer.state()
  const hasGL = mounted.status === 'ready' && mounted.webgl2

  let scene: GpuAppShellScene | null = null
  let semanticLayer: SemanticDomLayer | null = null
  // #t206b 原生输入叠层(工具折 URL 字段):场景字段变更回调 setFields;
  // Enter 在叠层 root 上监听(NativeInputLayer 不处理 keydown)。
  let nativeLayer: NativeInputLayer | null = null
  let onToolFieldKeydown: ((e: KeyboardEvent) => void) | null = null
  // #t209b 原生字段宿主级滚轮转发(reader-settings #t201b9 同口径,见下方挂载处注释)。
  let onNativeWheel: ((ev: WheelEvent) => void) | null = null
  // #t209c-fix 宿主滚动归零守卫(见下方挂载处注释)。
  let onHostScroll: (() => void) | null = null
  if (hasGL) {
    nativeLayer = new NativeInputLayer({
      container: host,
      onEvent: (rec) => scene?.onNativeFieldEvent(rec),
    })
    onToolFieldKeydown = (e: KeyboardEvent): void => {
      if (e.key !== 'Enter' || !scene) return
      const target = e.target as HTMLElement | null
      const fieldId = target?.getAttribute?.('data-native-field') ?? null
      if (!fieldId) return
      if (fieldId === SHELF_TOOL_URL_FIELD) {
        const value = scene.getToolFieldValue(SHELF_TOOL_URL_FIELD)
        if (canSubmitUrl(value)) options.onShelfAction?.('add-url', value)
      } else if (fieldId === SHELF_TOOL_REMOTE_URL_FIELD) {
        const value = scene.getToolFieldValue(SHELF_TOOL_REMOTE_URL_FIELD)
        if (canSubmitUrl(value)) options.onShelfAction?.('import-remote-list', value)
      } else if (fieldId === SHELF_GROUP_NEW_NAME_FIELD) {
        // #t206c 新分组名 Enter 创建(旧 DOM @keyup.enter=createBookGroup;空名内部拒绝)。
        // 创建成功后直接清 DOM 字段值:原生层聚焦期间不采纳外部值
        // (shouldAdoptExternalValue focused 拒绝,render/ 保护不可改),
        // 镜像已清而 DOM 残留旧名会造成镜像/DOM 不一致;此处与 spec 对齐,焦点保持(旧 App UX)。
        if (scene.submitGroupName() && target instanceof HTMLInputElement) target.value = ''
      } else if (fieldId === SEARCH_KEY_FIELD) {
        // #t208a:字段 Enter 提交搜索(镜像已由 onNativeFieldEvent 同步;空/纯空白壳内拒绝)。
        // #t208a-fix:IME 组合期(e.isComposing)的 Enter 不提交,与原生输入层组合守卫一致。
        if (e.isComposing) return
        scene.submitSearchKey()
      } else if (fieldId === SOURCE_GROUP_NEW_FIELD) {
        // #t209a-fix 新分组名 Enter 创建(旧 DOM @keyup.enter;空/纯空白壳内拒绝)。
        // IME 组合期不提交,与搜索词口径一致;成功后清 DOM 字段值(与货架新分组名同口径)。
        if (e.isComposing) return
        if (scene.submitSourcesGroupName() && target instanceof HTMLInputElement) target.value = ''
      } else if (fieldId === DICT_QUERY_FIELD) {
        // #t209c 试查词 Enter 提交(旧 DOM @keyup.enter=lookupDict;镜像已同步;
        // 空/纯空白与禁用态壳内拒绝;IME 组合期不提交,与搜索词口径一致)。
        if (e.isComposing) return
        scene.submitDictQuery()
      }
    }
    nativeLayer.root.addEventListener('keydown', onToolFieldKeydown)
    const sceneOptions: GpuAppShellOptions = {
      ...options,
      container: host,
      onToolFieldsChange: (specs) => {
        nativeLayer?.setFields(specs)
      },
    }
    scene = new GpuAppShellScene(sceneOptions)
    renderer.setScene(scene)
    const canvas = host.querySelector('canvas')
    semanticLayer = new SemanticDomLayer(scene.registry, {
      container: host,
      canvas: canvas ?? undefined,
      canvasLabel: '墨读',
    })
    // #t209b 原生字段宿主级滚轮转发(reader-settings #t201b9 同口径):场景滚轮监听在
    // canvas 上(render/input.ts),NativeInputLayer 的 DOM 字段(pointer-events:auto)
    // 浮在其上;滚动使字段扫过滚轮落点时,后续 wheel 事件目标变为字段、不再经过 canvas,
    // 路由滚动停在中途(E2E 实测:书源编辑器 JSON textarea 扫过滚轮点 (640,120),
    // 滚动停在 offset=1064,调试区折叠钮无法滚入视口)。目标在原生层内的 wheel 事件
    // preventDefault(阻断字段/页面原生滚动)后按 canvas 同坐标转发给场景滚轮处理,
    // 场景内既有守卫(模态/弹窗/main 区判定/路由分流)全部照常生效。
    onNativeWheel = (ev: WheelEvent): void => {
      const root = nativeLayer?.root
      if (!root || !scene || !canvas) return
      if (!(ev.target instanceof Node) || !root.contains(ev.target)) return
      ev.preventDefault()
      const rs = renderer.state()
      const dpr = rs.dpr || 1
      const p = mapClientToLogical(
        canvas.getBoundingClientRect(), ev.clientX, ev.clientY,
        rs.canvasWidth / dpr, rs.canvasHeight / dpr,
      )
      scene.onInput({ type: 'wheel', x: p.x, y: p.y, deltaX: ev.deltaX, deltaY: ev.deltaY })
    }
    host.addEventListener('wheel', onNativeWheel, { passive: false })
    // #t209c-fix:宿主容器(overflow:hidden)会被绝对定位的原生字段撑成可滚动容器
    // (字段按内容坐标-滚动偏移摆放,屏外字段把 scrollHeight 撑过宿主高度);聚焦屏外
    // 字段时浏览器会滚动宿主隐藏容器,整幅画布+原生层随之错位,语义节点点击位置随之
    // 失效(t209c E2E 12c-9 实测:focus() 后宿主 scrollTop=429,点击全部被错位 DOM
    // 字段吸收)。宿主自身不应滚动(场景滚动发生在画布内),装滚动归零守卫兜底。
    onHostScroll = (): void => {
      if (host.scrollTop !== 0) host.scrollTop = 0
      if (host.scrollLeft !== 0) host.scrollLeft = 0
    }
    host.addEventListener('scroll', onHostScroll)
  }

  await twoFrames()

  let destroyed = false
  const handle: GpuAppShellHandle = {
    root: host,
    statePublic(): GpuAppShellStateView {
      const rs = renderer.state()
      const layout =
        scene?.getLayout() ??
        computeGpuAppShellLayout(host.clientWidth || rs.canvasWidth || 0, host.clientHeight || rs.canvasHeight || 0)
      const home = scene?.getHome() ?? options.home
      // #t206a:route==='shelf' 时 homeGeom 必为 null(不返回残留 home 几何);
      // route==='home' 保持既有语义;shelfGeom 仅 route==='shelf' 且可布局时非 null。
      const route = scene?.getRoute() ?? 'home'
      return {
        route,
        home,
        phase: home.phase,
        focusId: scene?.getFocusId() ?? null,
        focusRing: scene?.getFocusRing() ?? null,
        scrollOffset: scene?.getScrollOffset() ?? 0,
        maxScroll: scene?.getMaxScroll() ?? 0,
        layout,
        dialog: { open: !!scene?.getDialog(), id: scene?.getDialog()?.id ?? null },
        toast: { visible: !!scene?.getToast(), text: scene?.getToast()?.text ?? null },
        status: scene?.getStatus() ?? { text: '', alert: false },
        rendererState: rs,
        webgl2: rs.webgl2,
        rendererStatus: rs.status,
        error: rs.errorReason ?? null,
        rootExists: host.isConnected,
        version: options.version ?? '',
        navMode: layout.navMode,
        homeGeom: route === 'shelf' ? null : scene?.getHomeGeom() ?? null,
        shelf: route === 'shelf' ? scene?.getShelf() ?? null : null,
        shelfPhase: route === 'shelf' ? scene?.getShelfPhase() ?? null : null,
        shelfGeom: route === 'shelf' ? scene?.getShelfGeom() ?? null : null,
        // #t207a:detail/detailGeom 仅 route==='detail' 且可布局时非 null。
        detail: route === 'detail' ? scene?.getDetailView() ?? null : null,
        detailGeom: route === 'detail' ? scene?.getDetailGeom() ?? null : null,
        // #t208a:search/searchGeom 仅 route==='search' 且可布局时非 null。
        search: route === 'search' ? scene?.getSearchView() ?? null : null,
        searchGeom: route === 'search' ? scene?.getSearchGeom() ?? null : null,
        // #t208b:explore/exploreGeom 仅 route==='explore' 且可布局时非 null。
        explore: route === 'explore' ? scene?.getExploreView() ?? null : null,
        exploreGeom: route === 'explore' ? scene?.getExploreGeom() ?? null : null,
        // #t209a:sources/sourcesGeom 仅 route==='sources' 且可布局时非 null。
        sources: route === 'sources' ? scene?.getSourcesView() ?? null : null,
        sourcesGeom: route === 'sources' ? scene?.getSourcesGeom() ?? null : null,
        // #t210a:rss/rssGeom 仅 route==='rss' 且可布局时非 null。
        rss: route === 'rss' ? scene?.getRssView() ?? null : null,
        rssGeom: route === 'rss' ? scene?.getRssGeom() ?? null : null,
        // #t211a:profile/profileGeom 仅 route==='profile' 且可布局时非 null。
        profile: route === 'profile' ? scene?.getProfileView() ?? null : null,
        profileGeom: route === 'profile' ? scene?.getProfileGeom() ?? null : null,
        // #t211e:storage/storageGeom 仅 route==='storage' 且可布局时非 null。
        storage: route === 'storage' ? scene?.getStorageView() ?? null : null,
        storageGeom: route === 'storage' ? scene?.getStorageGeom() ?? null : null,
      }
    },
    updateHome(view: GpuHomeView): void {
      if (destroyed) return
      scene?.setHome(view)
    },
    updateShelf(view: GpuShelfView): void {
      if (destroyed) return
      scene?.setShelf(view)
    },
    updateDetail(view: GpuDetailView): void {
      if (destroyed) return
      scene?.setDetail(view)
    },
    /** #t208a 搜索视图更新(宿主 searchResult 推送;镜像采纳宿主值)。 */
    updateSearch(view: GpuSearchView): void {
      if (destroyed) return
      scene?.setSearch(view)
    },
    /** #t208b 发现视图更新(宿主 explore 推送;镜像采纳宿主值)。 */
    updateExplore(view: GpuExploreView): void {
      if (destroyed) return
      scene?.setExplore(view)
    },
    /** #t209a 书源视图更新(宿主 sources 推送;镜像采纳宿主值)。 */
    updateSources(view: GpuSourcesView): void {
      if (destroyed) return
      scene?.setSources(view)
    },
    /** #t210a 订阅视图更新(宿主 rss 推送;镜像采纳宿主值)。 */
    updateRss(view: GpuRssView): void {
      if (destroyed) return
      scene?.setRss(view)
    },
    /** #t211a 阅读足迹视图更新(宿主 profile 推送;镜像采纳宿主值)。 */
    updateProfile(view: GpuProfileView): void {
      if (destroyed) return
      scene?.setProfile(view)
    },
    /** #t211e 存储页视图更新(宿主 storage 推送;quota-input 镜像随宿主 draft 变化采纳)。 */
    updateStorage(view: GpuStorageView): void {
      if (destroyed) return
      scene?.setStorage(view)
    },
    /** #t207b 文件 sheet 滚动(钳 [0,maxScroll];未开忽略)。 */
    scrollFilesTo(offset: number): void {
      if (destroyed) return
      scene?.setDetailFilesScroll(offset)
    },
    /** #t207d 换源弹窗滚动(钳 [0,maxScroll];未开忽略)。 */
    scrollSwitchTo(offset: number): void {
      if (destroyed) return
      scene?.setDetailSwitchScroll(offset)
    },
    /** #t207d 模拟阅读弹窗滚动(钳 [0,maxScroll];未开忽略)。 */
    scrollSimulateTo(offset: number): void {
      if (destroyed) return
      scene?.setDetailSimulateScroll(offset)
    },
    setRoute(route: 'home' | 'shelf' | 'detail' | 'search' | 'explore' | 'sources' | 'rss' | 'profile' | 'storage'): void {
      if (destroyed) return
      scene?.setRoute(route)
    },
    setStatus(text: string, alert = false): void {
      if (destroyed) return
      scene?.setStatus(text, alert)
    },
    showToast(text: string): void {
      if (destroyed) return
      scene?.showToast(text)
    },
    openDialog(spec: GpuAppDialog): void {
      if (destroyed) return
      scene?.openDialog(spec)
    },
    closeDialog(): void {
      if (destroyed) return
      scene?.closeDialog()
    },
    updateDialog(spec: Partial<GpuAppDialog>): void {
      if (destroyed) return
      scene?.updateDialog(spec)
    },
    getDialog(): GpuAppDialog | null {
      return scene?.getDialog() ?? null
    },
    scrollOffset(): number {
      return scene?.getScrollOffset() ?? 0
    },
    scrollTo(offset: number): void {
      if (destroyed) return
      scene?.setScrollOffset(offset)
    },
    getShelfFieldValue(fieldId: string): string {
      // #t206e 场景镜像值(宿主动作 payload 已携带完整草稿时仅作兜底读取)。
      return scene?.getToolFieldValue(fieldId) ?? ''
    },
    async flush(): Promise<void> {
      await twoFrames()
    },
    destroy(): void {
      if (destroyed) return
      destroyed = true
      // #t209c-fix 先摘宿主滚动守卫再摘滚轮转发(与既有监听同序)。
      if (onHostScroll) {
        try {
          host.removeEventListener('scroll', onHostScroll)
        } catch {
          /* 幂等 */
        }
        onHostScroll = null
      }
      // #t209b 先摘宿主级滚轮转发再销毁叠层(与键盘监听同序)。
      if (onNativeWheel) {
        try {
          host.removeEventListener('wheel', onNativeWheel)
        } catch {
          /* 幂等 */
        }
        onNativeWheel = null
      }
      // #t206b 先摘键盘监听再销毁叠层(NativeInputLayer.destroy 会移除自身监听)。
      if (nativeLayer && onToolFieldKeydown) {
        try {
          nativeLayer.root.removeEventListener('keydown', onToolFieldKeydown)
        } catch {
          /* 幂等 */
        }
      }
      try {
        nativeLayer?.destroy()
      } catch {
        /* 幂等 */
      }
      try {
        semanticLayer?.destroy()
      } catch {
        /* 幂等 */
      }
      try {
        renderer.destroy()
      } catch {
        /* 幂等 */
      }
    },
  }
  return handle
}
