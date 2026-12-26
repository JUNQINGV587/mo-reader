// #195 mock 后端:按插件 contribution.descriptors 动态建出 remote.reader 方法表。
// 所有方法都返回 { ok: true, value: <payload> },与 dist/server 的调用契约一致
// (App.vue call() 解包 result.ok===true ? result.value : result)。
// 数据是种子化的固定内容,保证验收可重复;未实现细节的方法返回 {},只保证不炸。

const PINYIN = {
  宇: 'yǔ', 宙: 'zhòu', 很: 'hěn', 大: 'dà', 活: 'huó', 生: 'shēng',
  黑: 'hēi', 暗: 'àn', 森: 'sēn', 林: 'lín', 法: 'fǎ', 则: 'zé',
  第: 'dì', 一: 'yī', 条: 'tiáo', 需: 'xū', 要: 'yào', 是: 'shì',
  三: 'sān', 体: 'tǐ', 文: 'wén', 明: 'míng', 的: 'de', 舰: 'jiàn',
  队: 'duì', 正: 'zhèng', 在: 'zài', 逼: 'bī', 近: 'jìn', 地: 'dì',
  球: 'qiú', 叶: 'yè', 洁: 'jié', 望: 'wàng', 着: 'zhe', 星: 'xīng',
  空: 'kōng', 轻: 'qīng', 声: 'shēng', 说: 'shuō', 你: 'nǐ', 们: 'men',
  不: 'bù', 会: 'huì', 懂: 'dǒng', 得: 'dé', 我: 'wǒ', 红: 'hóng',
  岸: 'àn', 向: 'xiàng', 太: 'tài', 阳: 'yáng', 发: 'fā', 出: 'chū',
  信: 'xìn', 号: 'hào', 危: 'wēi', 险: 'xiǎn', 技: 'jì', 术: 'shù',
  爆: 'bào', 炸: 'zhà', 论: 'lùn', 相: 'xiāng', 对: 'duì', 论: 'lùn',
};

const CHAPTER_TEXT = [
  '宇宙很大，生活更大。🚀\n\n黑暗森林法则第一条：生存是文明的第一需要。三体文明的舰队正在逼近地球。\n\n叶文洁望着星空，🌌 轻声说：你们不会懂得我们的。',
  '红岸基地的抛物面天线指向太阳。📡\n\n叶文洁按下发射键，向宇宙发出了一条信息。黑暗森林的法则，从这一刻起改变了方向。',
  '三体问题没有解析解。🪐\n\n三颗恒星在引力的迷宫里 dancing，文明在混沌中挣扎。地球的人们第一次认真抬头看星星。',
];

function seedBooks() {
  const src = 'https://e2e.source.test';
  return [
    {
      id: 'b1', name: '三体', author: '刘慈欣', kind: '连载',
      origin: src, bookUrl: `${src}/book/1`, tocUrl: `${src}/book/1`,
      intro: '文化大革命期间，叶文洁向宇宙发出信息，三体文明决定入侵地球。',
      progress: { chapterIndex: 0, chapterUrl: `${src}/book/1/c1`, chapterTitle: '第一章 坠落', readMs: 3600000, position: 0 },
      totalChapterNum: 3, latestChapterTitle: '第三章 三体问题',
    },
    {
      id: 'b2', name: '漫画·测试', author: 'E2E', kind: '连载',
      origin: src, bookUrl: `${src}/book/2`, tocUrl: `${src}/book/2`,
      intro: '漫画阅读器验收用图本。',
      progress: null, totalChapterNum: 1, latestChapterTitle: '第一话',
    },
    {
      id: 'b3', name: '有声·测试', author: 'E2E', kind: '连载',
      origin: src, bookUrl: `${src}/book/3`, tocUrl: `${src}/book/3`,
      intro: '音频阅读器验收用本子。',
      progress: null, totalChapterNum: 1, latestChapterTitle: '第一集',
    },
    {
      id: 'b4', name: '视频·测试', author: 'E2E', kind: '连载',
      origin: src, bookUrl: `${src}/book/4`, tocUrl: `${src}/book/4`,
      intro: '视频阅读器验收用本子。',
      progress: null, totalChapterNum: 1, latestChapterTitle: '第一段',
    },
    {
      id: 'b5', name: 'PDF·本地', author: 'E2E', kind: 'PDF',
      // #t214c:生产本地导入口径 origin='local'(src/server/local.ts:98;App loadLocalPdfStatus
      // 与 localBookOpen 都按 origin==='local' 门控);getLocalPdfStatus 对本书返回夹具原文件。
      origin: 'local', bookUrl: 'local://pdf5', tocUrl: 'local://pdf5',
      intro: 'PDF 阅读器验收用：mock 环境没有本地 PDF 文件，原版渲染如实记缺口。',
      progress: null, totalChapterNum: 1, latestChapterTitle: '全文',
    },
  ];
}

// 设置分组字段镜像 src/core/reader/settings.ts 的 READER_SETTING_GROUPS(mock 跑在浏览器里,
// 无法 import TS 源码;字段清单必须与真实定义保持一致,resetSettingsGroup 按组删字段)。
const SETTING_GROUPS = {
  layout: [
    'fontId', 'fontFamily', 'fontMode', 'titleFontId', 'coverFontId', 'fontSize',
    'letterSpacing', 'lineSpacing', 'paragraphSpacing', 'indent', 'bold',
    'titleMode', 'titleSize', 'align', 'compressPunctuation', 'kinsoku', 'presetPalette',
  ],
  page: [
    'theme', 'customThemes', 'padding', 'headerSlots', 'footerSlots',
    'showHeaderLine', 'showFooterLine', 'dualColumn', 'inkMode',
    'comicBrightness', 'comicContrast', 'comicGrayscale', 'comicInkMode', 'pageAnimation',
    'themeBgImage', 'themeBgBlur', 'themeAccent', 'nightThemeId', 'autoNightTheme',
    'underlineStyle', 'underlineWidth', 'underlineOffset', 'progressMode',
    'readerBrightness', 'chineseMode', 'showPinyin', 'textShadow', 'gestureThreshold',
  ],
  operate: ['tapZones', 'menuItems', 'topMenuItems', 'autoPageSeconds'],
  speak: ['ttsEngine', 'ttsVoice', 'ttsHttpRuleId', 'ttsRate', 'ttsContinuous'],
  replace: ['replaceRules', 'replaceEnabled'],
};

// 深拷贝:返回给页面的设置对象必须是副本,防止客户端改动污染 store(真实服务端读写存储天然隔离)。
function cloneValue(value) {
  if (value === undefined) return undefined;
  try {
    return structuredClone(value);
  } catch {
    return JSON.parse(JSON.stringify(value));
  }
}

// 本书覆盖层合并结果:与真实契约(getSettings/saveSettings 带 bookId)同形状。
function bookScopeResult(globalSettings, overrides) {
  return {
    settings: { ...cloneValue(globalSettings), ...cloneValue(overrides) },
    bookOverridden: Object.keys(overrides).length > 0,
    bookOverrides: cloneValue(overrides),
  };
}

export function createMockHost({ hasFont = false, hasVideo = false } = {}) {
  const store = {
    sources: [
      {
        bookSourceUrl: 'https://e2e.source.test',
        bookSourceName: 'E2E 测试书源',
        enabled: true,
        exploreUrl: 'https://e2e.source.test/explore',
        remark: '验收缝专用',
      },
    ],
    books: seedBooks(),
    globalSettings: {}, // 全局设置层(初始空,客户端自补 defaultReaderSettings);saveSettings 无 bookId 写这里
    settings: {}, // bookId -> 本书覆盖层(默认空,客户端自补 defaultReaderSettings);saveSettings 带 bookId 只合并进这里
    calls: [], // {method, args} 调用流水,供断言与排错
    lastSavedSettings: null,
    fontDataPromise: null,
  };

  const booksById = () => Object.fromEntries(store.books.map((b) => [b.id, b]));

  function tocOf(book) {
    const n = book.totalChapterNum || 1;
    const titles = book.id === 'b1'
      ? ['第一章 坠落', '第二章 红岸', '第三章 三体问题']
      : Array.from({ length: n }, (_, i) => (n === 1 ? '全文' : `第${i + 1}章`));
    return titles.map((title, i) => ({ title, url: `${book.tocUrl}/c${i + 1}`, isVolume: false }));
  }

  function contentOf(book, chapterIndex) {
    if (book.id === 'b1') {
      return { kind: 'text', content: CHAPTER_TEXT[chapterIndex] ?? CHAPTER_TEXT[0], local: false };
    }
    if (book.id === 'b2') {
      return {
        kind: 'images',
        images: ['/media/comic-1.png', '/media/comic-2.png', '/media/comic-3.png'],
        local: false,
      };
    }
    if (book.id === 'b3') {
      return { kind: 'audio', mediaUrl: '/media/tone.wav', local: false };
    }
    if (book.id === 'b4') {
      return hasVideo
        ? { kind: 'video', mediaUrl: '/media/clip.webm', local: false }
        : { kind: 'video', mediaUrl: '', local: false };
    }
    // b5:PDF 本地书。mock 没有本地文件,如实返回缺失。
    return { kind: 'text', content: '（PDF 原文件缺失，回退文本）', local: false, localMissing: true };
  }

  // 方法实现表:（this=store, args）→ payload。缺省 {}。
  const IMPL = {
    state: () => ({ version: 'e2e-mock', dataDir: '/mock/data', methods: [] }),
    listSources: () => ({ sources: store.sources }),
    listBooks: () => ({ books: store.books }),
    listBookGroups: () => ({ groups: [] }),
    listSourceGroups: () => ({ groups: [] }),
    // 设置契约对齐 src/server/service.ts:全局层 + 本书覆盖层。
    // 无 bookId(或缺省)读写全局层;带 bookId 读合并值、写只进本书覆盖层。
    getSettings: (args) => {
      const bookId = typeof args?.bookId === 'string' ? args.bookId.trim() : '';
      if (!bookId) return { settings: cloneValue(store.globalSettings) };
      return bookScopeResult(store.globalSettings, store.settings[bookId] ?? {});
    },
    saveSettings: (args) => {
      const patch = args?.settings;
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('缺少参数 settings');
      store.lastSavedSettings = args; // 保留旧约定:排错/断言可见最近一次保存入参
      const bookId = typeof args?.bookId === 'string' ? args.bookId.trim() : '';
      const deep = cloneValue(patch); // 深拷贝入库,后续客户端改动不污染 store
      if (!bookId) {
        store.globalSettings = { ...store.globalSettings, ...deep };
        return { settings: cloneValue(store.globalSettings) };
      }
      const overrides = { ...(store.settings[bookId] ?? {}), ...deep };
      store.settings[bookId] = overrides;
      return bookScopeResult(store.globalSettings, overrides);
    },
    resetBookSettings: (args) => {
      const bookId = typeof args?.bookId === 'string' ? args.bookId.trim() : '';
      if (bookId) delete store.settings[bookId];
      return { settings: cloneValue(store.globalSettings), bookOverridden: false, bookOverrides: {} };
    },
    resetSettingsGroup: (args) => {
      const group = typeof args?.group === 'string' ? args.group : '';
      const fields = SETTING_GROUPS[group];
      if (!fields) throw new Error('未知设置分组');
      const bookId = typeof args?.bookId === 'string' ? args.bookId.trim() : '';
      if (!bookId) {
        // 全局层:删掉该组字段,客户端 normalize 时回默认值(与真实契约恢复默认等效)。
        for (const field of fields) delete store.globalSettings[field];
        return { settings: cloneValue(store.globalSettings) };
      }
      const overrides = { ...(store.settings[bookId] ?? {}) };
      for (const field of fields) delete overrides[field];
      if (Object.keys(overrides).length === 0) delete store.settings[bookId];
      else store.settings[bookId] = overrides;
      return bookScopeResult(store.globalSettings, overrides);
    },

    listDictRules: () => ({ rules: [] }),
    lookupDict: () => ({ entries: [] }),
    // 拼音注音:覆盖种子正文第一章的字符字典(真实读音),查不到的字如实不注音。
    getPinyinMap: (args) => {
      const DICT = {
        宇: 'yǔ', 宙: 'zhòu', 很: 'hěn', 大: 'dà', 生: 'shēng', 活: 'huó', 黑: 'hēi', 暗: 'àn',
        森: 'sēn', 林: 'lín', 法: 'fǎ', 则: 'zé', 第: 'dì', 一: 'yī', 条: 'tiáo', 存: 'cún',
        是: 'shì', 文: 'wén', 明: 'míng', 的: 'de', 需: 'xū', 要: 'yào', 三: 'sān', 体: 'tǐ',
        舰: 'jiàn', 队: 'duì', 正: 'zhèng', 在: 'zài', 逼: 'bī', 近: 'jìn', 地: 'dì', 球: 'qiú',
        叶: 'yè', 洁: 'jié', 望: 'wàng', 着: 'zhe', 星: 'xīng', 空: 'kōng', 轻: 'qīng', 声: 'shēng',
        说: 'shuō', 你: 'nǐ', 们: 'men', 会: 'huì', 不: 'bù', 懂: 'dǒng', 得: 'dé', 我: 'wǒ',
      };
      const chars = Array.isArray(args?.chars) ? args.chars : [];
      const entries = {};
      for (const ch of chars) if (DICT[ch]) entries[ch] = DICT[ch];
      return { entries };
    },
    saveDictRule: () => ({}),
    deleteDictRules: () => ({}),
    importDictRules: () => ({}),
    exportDictRules: () => ({}),

    listExploreSources: () => ({ sources: store.sources.filter((s) => s.exploreUrl) }),
    getExploreCategories: () => ({
      categories: [
        { name: '科幻', url: 'https://e2e.source.test/cat/sci' },
        { name: '玄幻', url: 'https://e2e.source.test/cat/xh' },
      ],
    }),
    exploreBooks: () => ({
      books: [
        { name: '深空彼岸', author: '晨星LL', bookUrl: 'https://e2e.source.test/book/9001', lastChapter: '第12章 归来', intro: '发现页验收用书目。' },
        { name: '球状闪电', author: '刘慈欣', bookUrl: 'https://e2e.source.test/book/9002', lastChapter: '第30章', intro: '发现页验收用书目。' },
      ],
      hasMore: false,
    }),
    // #194 t207c: 给 1 个候选(生产路径 gpu-detail-production-gpu 断言 switch-candidate-0 出现);
    // 既有 smoke 夹具走自有视图数据,不受影响。
    findSourceCandidates: () => ({
      candidates: [{
        sourceUrl: 'https://src-a.example/book-1',
        bookUrl: 'https://src-a.example/book-1',
        name: '三体(源A)',
        author: '刘慈欣',
        sourceName: '源A',
        latestChapter: '第 3 章',
        sameAuthor: true,
        possiblyNotSameBook: false,
        chapterCount: 3,
      }],
    }),
    previewSourceCandidate: () => ({ preview: null }),
    switchBookSource: () => ({}),
    debugSource: () => ({}),
    searchBooks: () => ({ books: [] }),
    startSearch: () => ({ jobId: 'job-1' }),
    getSearchJob: (args) => ({
      jobId: args?.jobId ?? 'job-1',
      status: 'done',
      keyword: args?.keyword ?? '',
      books: [],
      total: 0,
      done: 0,
      failures: [],
    }),
    cancelSearch: () => ({}),
    cancelSearchJob: () => ({}),

    getBookInfo: (args) => {
      const book = store.books.find((b) => b.bookUrl === args?.bookUrl) ?? store.books[0];
      return { info: { name: book.name, author: book.author, kind: book.kind, lastChapter: book.latestChapterTitle, intro: book.intro, wordCount: 12345 }, url: book.bookUrl };
    },
    getToc: (args) => {
      const book = store.books.find((b) => b.tocUrl === args?.tocUrl || b.bookUrl === args?.tocUrl) ?? store.books[0];
      return { chapters: tocOf(book), url: book.tocUrl };
    },
    getContent: (args) => {
      const book = booksById()[args?.bookId] ?? store.books[0];
      return contentOf(book, Number(args?.chapterIndex) || 0);
    },
    searchInBook: () => ({ results: [] }),
    getReviewSummary: () => ({ summary: null }),
    resolveBookUrl: (args) => ({ url: args?.bookUrl ?? '' }),

    getProgress: (args) => ({ progress: booksById()[args?.bookId]?.progress ?? null }),
    saveProgress: (args) => {
      const book = booksById()[args?.bookId];
      if (book && args) book.progress = { ...book.progress, ...args };
      return {};
    },
    listBookmarks: () => ({ bookmarks: [] }),
    saveBookmark: () => ({}),
    deleteBookmark: () => ({}),
    listNotes: () => ({ notes: [] }),
    saveNote: () => ({}),
    updateNote: () => ({}),
    deleteNote: () => ({}),
    listAllBookmarks: () => ({ bookmarks: [] }),
    listAllNotes: () => ({ notes: [] }),

    listRssSources: () => ({
      rssSources: [
        { id: 'rss-1', sourceName: 'E2E 测试订阅', name: 'E2E 测试订阅', sourceGroup: '测试', groupName: '测试', url: 'https://e2e.rss.test/feed', sourceUrl: 'https://e2e.rss.test/feed', enabled: true, unreadCount: 2 },
      ],
    }),
    getRssArticles: () => ({
      articles: [
        { id: 'a1', title: '验收文章一', link: 'https://e2e.rss.test/a1', read: false, publishedAt: '2026-12-14T08:00:00.000Z' },
        { id: 'a2', title: '验收文章二', link: 'https://e2e.rss.test/a2', read: true, publishedAt: '2026-12-13T08:00:00.000Z' },
      ],
    }),
    markRssArticle: () => ({}),
    markAllRssRead: () => ({}),
    getRssArticleContent: () => ({ content: '<p>验收文章正文。</p>' }),
    importRssSources: () => ({}),
    updateRssSource: () => ({}),
    renameRssGroup: () => ({}),
    deleteRssSource: () => ({}),

    convertChinese: (args) => ({ text: args?.text ?? '' }),
    getPinyinMap: (args) => {
      const chars = Array.isArray(args?.chars) ? args.chars : Object.keys(PINYIN);
      const entries = {};
      for (const ch of chars) if (PINYIN[ch]) entries[ch] = PINYIN[ch];
      return { entries };
    },

    ttsSynthesize: () => ({ error: 'e2e 环境无 TTS 引擎' }),
    clearAppErrors: () => ({ removed: 0 }),
    listAppErrors: () => ({ errors: [] }),
    logAppError: () => ({}),
    getAboutInfo: () => ({ version: 'e2e-mock', builtAt: '2026-12-15T00:00:00.000Z', name: '墨读 E2E 测试构建' }),

    getStorageUsage: () => ({
      total: { bytes: 1234567 }, media: { bytes: 234567 }, books: { bytes: 1000000 },
      quota: { bytes: 1073741824, settingsBytes: 0 },
    }),
    runAutoTask: () => ({}),
    getAutoTask: () => ({ task: null }),
    saveAutoTask: () => ({}),
    listExportFiles: () => ({ files: [] }),
    deleteExportFile: () => ({}),
    saveReadingTime: () => ({}),
    getReadingStats: () => ({ stats: { todayMs: 0, streak: 0 } }),
    clearReadingStats: () => ({}),
    setMediaQuota: () => ({}),
    clearBookStorage: () => ({}),
    clearAllMedia: () => ({}),
    clearAllCaches: () => ({}),

    listFonts: () => ({
      fonts: hasFont
        ? [{ id: 'font-e2e', name: 'E2E 自定义字体', fileName: 'DejaVuSans.ttf', size: 757000 }]
        : [],
    }),
    getFont: async (args) => {
      if (!store.fontDataPromise) {
        store.fontDataPromise = fetch('/host/font-data.json').then((r) => r.json());
      }
      const data = await store.fontDataPromise;
      if (!data) return { error: 'e2e 环境无字体文件' };
      return { dataBase64: data.dataBase64 };
    },
    uploadFont: () => ({}),
    deleteFont: () => ({}),

    // #t214c:b5(PDF·本地)返回夹具原文件(/e2e-fixture.pdf,server.mjs 提供);其它书保持如实缺口。
    getLocalPdfStatus: (args) => (args && args.bookId === 'b5'
      ? { isPdf: true, hasOriginal: true, originalUrl: '/e2e-fixture.pdf' }
      : { available: false, reason: 'e2e mock 未提供本地 PDF 文件' }),
    importLocalBook: () => ({ book: null }),
    importLocalArchive: () => ({ book: null }),
    addBook: () => ({ book: null }),
    importBooks: () => ({ imported: 0 }),
    updateBook: () => ({}),
    removeBooks: () => ({}),
    importRemoteBookList: () => ({}),
    updateLocalChapter: () => ({}),
    updateCachedChapter: () => ({}),

    cacheBook: () => ({}),
    // #194 t207c: 返回 running job(生产路径断言 download-pause 出现 + pauseJob RPC);
    // 原 {job:null} 会让 App downloadJob=null、暂停按钮不出现。
    startDownload: () => ({
      job: { id: 'e2e-download-job', status: 'running', completed: 0, total: 3, failed: 0, skipped: 0, bytes: 0, error: '', failedChapters: [] },
    }),
    pauseJob: () => ({}),
    resumeJob: () => ({}),
    cancelJob: () => ({}),
    retryDownload: () => ({}),
    getJob: () => ({ job: null }),
    listJobs: () => ({ jobs: [] }),
    getDownloadSummary: () => ({ jobs: [] }),
    deleteDownloads: () => ({}),
    clearDownloads: () => ({}),
    startMediaDownload: () => ({}),
    getMediaDownloadSummary: () => ({}),
    deleteMediaDownloads: () => ({}),
    startExport: () => ({}),
    getExportDownload: () => ({}),
    uploadExportToWebdav: () => ({}),
    getExportFailedDownload: () => ({}),

    startBackup: () => ({}),
    previewBackupImport: () => ({}),
    beginBackupImportUpload: () => ({}),
    appendBackupImportUpload: () => ({}),
    finishBackupImportUpload: () => ({}),
    applyBackupImport: () => ({}),
    getBackupDownload: () => ({}),
    getBackupJob: () => ({ job: null }),
    cancelBackupJob: () => ({}),
    uploadBackupToWebdav: () => ({}),
    downloadBackupFromWebdav: () => ({}),
    getWebdavConfig: () => ({ config: { url: '', user: '' } }),
    saveWebdavConfig: () => ({}),
    testWebdav: () => ({ ok: false, message: 'e2e mock' }),

    importSources: () => ({ imported: 0 }),
    saveSource: () => ({}),
    deleteSources: () => ({}),
    setSourcesEnabled: () => ({}),
    exportSources: () => ({}),
    checkSources: () => ({ results: [] }),
    saveSourceGroup: () => ({}),
    removeSourceGroup: () => ({}),
    reorderSourceGroups: () => ({}),
    saveBookGroup: () => ({}),
    removeBookGroup: () => ({}),
    reorderBookGroups: () => ({}),
  };

  let readerNamespace = null;

  return {
    store,
    /** 插件 $mount 时调用:按 contribution.descriptors 建方法表。 */
    mount(contribution) {
      const methods = {};
      for (const d of contribution?.descriptors ?? []) {
        const name = d.method;
        if (methods[name]) continue;
        methods[name] = (...args) => {
          store.calls.push({ method: name, args });
          const impl = IMPL[name];
          // IMPL 条目签名都是 (args) => …(store 走闭包);曾经误写 impl(store, args[0]),
          // 导致所有方法收到 store 当 args、bookId 恒 undefined、内容恒回退 b1 文本。
          return Promise.resolve(impl ? impl(args[0]) : {}).then((value) => ({ ok: true, value }));
        };
      }
      readerNamespace = methods;
      return { methodNames: Object.keys(methods) };
    },
    /** 给插件 inject 用的子 ctx.remote:reader 命名空间。 */
    childRemote() {
      return {
        get reader() { return readerNamespace; },
      };
    },
  };
}
