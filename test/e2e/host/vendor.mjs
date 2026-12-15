import { build } from 'esbuild';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));

/**
 * 把 client.js 的三个 external（react / react-dom/client / zod）打成浏览器可用的
 * window.__MO_VENDOR__，供测试主机的 __MO_REQUIRE__ 垫片使用。
 * 只依赖仓库 node_modules 里已有的 react 版本，不引入新依赖。
 */
export async function buildVendor({ outFile } = {}) {
  const target = outFile ?? join(REPO_ROOT, 'test/e2e/.tmp/vendor.js');
  await mkdir(dirname(target), { recursive: true });
  await build({
    stdin: {
      contents: [
        "import * as react from 'react';",
        "import * as reactDom from 'react-dom';",
        "import * as reactDomClient from 'react-dom/client';",
        "import * as zod from 'zod';",
        'window.__MO_VENDOR__ = { react, reactDom, reactDomClient, zod };',
      ].join('\n'),
      resolveDir: REPO_ROOT,
      sourcefile: 'mo-reader-e2e-vendor-entry.js',
      loader: 'js',
    },
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    define: { 'process.env.NODE_ENV': '"production"' },
    minify: true,
    legalComments: 'none',
    outfile: target,
    logLevel: 'silent',
  });
  return target;
}
