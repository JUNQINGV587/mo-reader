// #195 宿主引导:复刻 DSH 客户端模块系统的最小契约(dsh-client-modules)。
// 生产路径:bundle 执行 window.__ModuleLoader__.load({id, factory}) 只注册工厂;
// 物化(materialization)= 首次 import/require 时才执行 factory(require),并记忆结果。
// client.js 的 external(react/react-dom/zod/url)由这里注入,对应 vendor.mjs 打的 __MO_VENDOR__。
(function () {
  const registry = new Map(); // id -> factory
  const materialized = new Map(); // id -> exports

  const SHIMS = {
    react: () => window.__MO_VENDOR__.react,
    'react-dom': () => window.__MO_VENDOR__.reactDom,
    'react-dom/client': () => window.__MO_VENDOR__.reactDomClient,
    zod: () => window.__MO_VENDOR__.zod,
    // pdfjs-dist 在浏览器构建里仍 require('url');给一个够用的垫片。
    url: () => ({
      URL,
      URLSearchParams,
      parse: (value) => {
        try { return new URL(value); } catch { return null; }
      },
      format: (value) => String(value),
      resolve: (...parts) => {
        try { return new URL(parts.filter(Boolean).join('/'), 'http://localhost/').href; } catch { return ''; }
      },
      fileURLToPath: (value) => String(value).replace(/^file:\/\//, ''),
      pathToFileURL: (value) => ({ href: 'file://' + String(value) }),
      domain: null,
    }),
  };

  function makeRequire(ownerId) {
    return function require(name) {
      const shim = SHIMS[name];
      if (shim) return shim();
      if (name === ownerId || registry.has(name)) return materialize(name);
      throw new Error('e2e host: unsupported require(' + JSON.stringify(name) + ') from ' + ownerId);
    };
  }

  function materialize(id) {
    if (materialized.has(id)) return materialized.get(id);
    const factory = registry.get(id);
    if (!factory) throw new Error('e2e host: module not registered: ' + id);
    const module = { exports: {} };
    const exports = factory(makeRequire(id), module);
    const resolved = exports !== undefined ? exports : module.exports;
    materialized.set(id, resolved);
    return resolved;
  }

  window.__ModuleLoader__ = {
    /** 注册工厂(不执行)——client.js 结尾调用这个。 */
    load(desc) {
      registry.set(desc.id, desc.factory);
    },
    /** 物化并返回模块导出(带记忆)。 */
    async import(id) {
      return materialize(id);
    },
    require(id) {
      return materialize(id);
    },
    /** 测试用:列出已注册 id。 */
    registered() {
      return [...registry.keys()];
    },
  };
})();