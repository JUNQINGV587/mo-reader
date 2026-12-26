// #195 真实浏览器验收缝:测试主机静态服务。
// 负责把「插件构建产物 + 测试宿主 + mock 数据 + 生成的媒体」端给真实浏览器。
// 只读仓库文件,不写任何产品代码;媒体在内存里生成,不落盘。
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { gzipSync, deflateSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(HERE, '../../..');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.wav': 'audio/wav',
  '.webm': 'video/webm',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.pdf': 'application/pdf',
};

// ---------- 媒体生成 ----------

// 最小 PNG 编码器(zlib 就在 node 里,不引新依赖)。
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
export function makePng(width, height, [r, g, b]) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3)]);
  for (let x = 0; x < width; x++) {
    const o = 1 + x * 3;
    row[o] = (r + x * 255 / width) & 0xff;
    row[o + 1] = g;
    row[o + 2] = (b + x) & 0xff;
  }
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

export function makeWav(seconds = 2, freq = 440, rate = 22050) {
  const n = Math.floor(seconds * rate);
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const v = Math.round(Math.sin((2 * Math.PI * freq * i) / rate) * 12000);
    data.writeInt16LE(v, i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

// #t214c 生产 E2E PDF 夹具:最小合法 3 页 PDF(纯矩形内容流,无字体资源;页色红/蓝/绿可辨)。
// 与 run.mjs 冒烟场景的 makePdfFixture 同构(那边是场景内闭包,这里是生产服务器路由)。
export function makePdfFixture() {
  const chunks = [];
  let offset = 0;
  const offsets = [];
  const push = (s) => { const b = Buffer.from(s, 'ascii'); chunks.push(b); offset += b.length; };
  const objStart = (n) => { offsets[n] = offset; };
  push('%PDF-1.4\n');
  objStart(1); push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objStart(2); push('2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >>\nendobj\n');
  objStart(3); push('3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << >> /Contents 6 0 R >>\nendobj\n');
  objStart(4); push('4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << >> /Contents 7 0 R >>\nendobj\n');
  objStart(5); push('5 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << >> /Contents 8 0 R >>\nendobj\n');
  const pageContent = (w, h, bg, band) => {
    const r = (v) => Math.round(v * 1000) / 1000;
    return [
      'q',
      `${bg[0]} ${bg[1]} ${bg[2]} rg`,
      `0 0 ${w} ${h} re f`,
      `${band[0]} ${band[1]} ${band[2]} rg`,
      `${r(w * 0.1)} ${r(h * 0.78)} ${r(w * 0.8)} ${r(h * 0.12)} re f`,
      '0.15 0.15 0.18 rg',
      `${r(w * 0.1)} ${r(h * 0.72)} ${r(w * 0.55)} ${r(h * 0.025)} re f`,
      `${r(w * 0.1)} ${r(h * 0.67)} ${r(w * 0.7)} ${r(h * 0.018)} re f`,
      'Q',
    ].join('\n');
  };
  const streamObj = (n, content) => {
    objStart(n);
    push(`${n} 0 obj\n<< /Length ${content.length} >>\nstream\n`);
    push(content);
    push('\nendstream\nendobj\n');
  };
  streamObj(6, pageContent(595, 842, [0.85, 0.3, 0.25], [0.96, 0.95, 0.9]));
  streamObj(7, pageContent(842, 595, [0.25, 0.45, 0.85], [0.93, 0.95, 0.97]));
  streamObj(8, pageContent(595, 842, [0.3, 0.62, 0.35], [0.94, 0.96, 0.92]));
  const xrefOffset = offset;
  push('xref\n0 9\n');
  push('0000000000 65535 f \n');
  for (let i = 1; i <= 8; i += 1) push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size 9 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);
  return Buffer.concat(chunks);
}

// #t214c 生产 E2E PDF 夹具实例(/e2e-fixture.pdf;mock getLocalPdfStatus 对 b5 返回该地址)。
const PDF_FIXTURE = makePdfFixture();

// 视频素材:用 Chromium 自己的 recordVideo 录一段 2s canvas 动画(真实浏览器引擎编码的 webm,
// 不新增依赖、不伪造文件)。环境里的 ffmpeg 是 Playwright 的极简构建(只有 vp9 编码、无解码器、
// 无 lavfi),无法从命令行合成视频,所以走浏览器录制这条路;录不出来就如实缺,视频用例如实失败。
async function recordClip(seconds = 2.2) {
  const clipsDir = join(REPO_ROOT, 'test/e2e/.tmp/clips');
  await mkdir(clipsDir, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: { width: 320, height: 240 },
      recordVideo: { dir: clipsDir, size: { width: 320, height: 240 } },
    });
    const page = await context.newPage();
    await page.setContent([
      '<canvas id="c" width="320" height="240"></canvas>',
      '<script>',
      'const x = document.getElementById("c").getContext("2d");',
      'let t = 0;',
      '(function loop() {',
      '  t += 1 / 30;',
      '  x.fillStyle = "#101828"; x.fillRect(0, 0, 320, 240);',
      '  x.fillStyle = "hsl(" + ((t * 140) % 360) + ", 70%, 55%)";',
      '  x.fillRect(60 + 90 * Math.sin(t * 2), 80 + 50 * Math.cos(t * 3), 70, 70);',
      '  x.fillStyle = "#fff"; x.font = "20px sans-serif"; x.fillText("E2E clip", 110, 220);',
      '  requestAnimationFrame(loop);',
      '})();',
      '</' + 'script>',
    ].join('\n'));
    await page.waitForTimeout(seconds * 1000);
    const video = page.video();
    await context.close(); // 关 context 才落盘
    const p = video ? await video.path() : null;
    return p ? await readFile(p) : null;
  } catch {
    return null;
  } finally {
    await browser.close().catch(() => {});
  }
}

// ---------- 服务 ----------

export async function startServer({ port = 0 } = {}) {
  const media = {
    'comic-1.png': makePng(480, 640, [210, 60, 60]),
    'comic-2.png': makePng(480, 640, [60, 120, 210]),
    'comic-3.png': makePng(480, 640, [70, 170, 90]),
    // #198 大图(等比 cover 裁切/纹理上传)+ 坏地址(非法 PNG 字节 → 解码失败 → 错误占位)。
    'cover-large.png': makePng(1200, 1600, [30, 80, 150]),
    'broken.png': Buffer.from('this-is-not-a-valid-png-payload-#198'),
    'tone.wav': makeWav(),
  };
  const clip = await recordClip();
  if (clip) media['clip.webm'] = clip;

  // 自定义字体用例:系统里现成的真 TTF(DejaVu),经 getFont 的 dataBase64 通道喂给 FontFace。
  let fontData = null;
  try {
    const ttf = await readFile('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf');
    fontData = { id: 'font-e2e', name: 'E2E 自定义字体', fileName: 'DejaVuSans.ttf', size: ttf.length, dataBase64: ttf.toString('base64') };
  } catch {
    /* 没有就如实缺 */
  }

  const routes = [
    ['/', join(HERE, 'index.html')],
    ['/vendor.js', join(REPO_ROOT, 'test/e2e/.tmp/vendor.js')],
    ['/client.js', join(REPO_ROOT, 'dist/client/client.js')],
    ['/mo-reader.css', join(REPO_ROOT, 'dist/client/mo-reader.css')],
    ['/host/host-boot.js', join(HERE, 'host-boot.js')],
    ['/host/host-main.mjs', join(HERE, 'host-main.mjs')],
    ['/host/mock-data.mjs', join(HERE, 'mock-data.mjs')],
    // #196 共享 WebGL2 渲染器最小验收场景:独立 esbuild 入口产物 + 专用宿主测试页。
    ['/render-smoke.html', join(HERE, 'render-smoke.html')],
    ['/render-smoke.js', join(REPO_ROOT, 'dist/client/render-smoke.js')],
    // #197 文字排版/命中/重排引擎最小验收场景:独立 esbuild 入口产物 + 专用宿主测试页 + 自定义字体 fixture。
    ['/text-smoke.html', join(HERE, 'text-smoke.html')],
    ['/text-smoke.js', join(REPO_ROOT, 'dist/client/text-smoke.js')],
    // #198 控件画廊最小验收场景:独立 esbuild 入口产物 + 专用宿主测试页。
    ['/controls-smoke.html', join(HERE, 'controls-smoke.html')],
    ['/controls-smoke.js', join(REPO_ROOT, 'dist/client/controls-smoke.js')],
    // #200a 阅读场景(ReaderScene)验收:独立 esbuild 入口产物 + 专用宿主测试页。
    ['/reader-smoke.html', join(HERE, 'reader-smoke.html')],
    ['/reader-smoke.js', join(REPO_ROOT, 'dist/client/reader-smoke.js')],
    // #201a 阅读器壳层(bars / rail / more)验收页与夹具。
    ['/reader-shell-smoke.html', join(HERE, 'reader-shell-smoke.html')],
    ['/reader-shell-smoke.js', join(REPO_ROOT, 'dist/client/reader-shell-smoke.js')],
    ['/fonts/cjk-subset.otf', join(REPO_ROOT, 'test/fixtures/cjk-subset.otf')],
  ];

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const path = url.pathname;
      if (path === '/host/font-data.json') {
        res.writeHead(200, { 'content-type': MIME['.json'], 'cache-control': 'no-store' });
        res.end(fontData ? JSON.stringify(fontData) : 'null');
        return;
      }
      if (path.startsWith('/media/')) {
        const name = path.slice('/media/'.length);
        const buf = media[name];
        if (!buf) {
          res.writeHead(404, { 'content-type': 'text/plain' });
          res.end('no such media');
          return;
        }
        res.writeHead(200, { 'content-type': MIME['.' + name.split('.').pop()] ?? 'application/octet-stream', 'cache-control': 'no-store' });
        res.end(buf);
        return;
      }
      // #t214c:生产 E2E PDF 夹具(合法小 PDF,3 页;pdfjs 加载必 200,无 404 噪声)。
      if (path === '/e2e-fixture.pdf') {
        res.writeHead(200, { 'content-type': MIME['.pdf'], 'cache-control': 'no-store', 'content-length': PDF_FIXTURE.length });
        res.end(PDF_FIXTURE);
        return;
      }
      const hit = routes.find(([p]) => p === path);
      if (!hit) {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('not found');
        return;
      }
      const body = await readFile(hit[1]);
      res.writeHead(200, { 'content-type': MIME[hit[1].slice(hit[1].lastIndexOf('.'))] ?? 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(body);
    } catch (err) {
      res.writeHead(500, { 'content-type': 'text/plain' });
      res.end(String(err && err.message));
    }
  });

  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const address = server.address();
  return {
    url: `http://127.0.0.1:${address.port}`,
    hasVideo: Boolean(media['clip.webm']),
    hasFont: Boolean(fontData),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
