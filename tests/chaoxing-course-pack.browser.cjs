const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const scriptPath = path.resolve(__dirname, '..', 'chaoxing-course-pack.user.js');
const source = fs.readFileSync(scriptPath, 'utf8');
const oldFile = Buffer.from('synthetic-old-file-content');
const emptyFile = Buffer.from('');

async function main() {
    const browser = await chromium.launch({ channel: 'msedge', headless: true });
    const context = await browser.newContext({ acceptDownloads: true });
    await context.addInitScript(() => {
        Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: undefined });
    });
    const page = await context.newPage();
    page.on('console', message => console.log('BROWSER', message.type(), message.text()));
    page.on('pageerror', error => console.log('PAGEERROR', error.stack || error.message));
    const base = 'https://mooc1-2.chaoxing.com';
    const loadedSource = source
        .replace(/^\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==\s*/, '')
        .replace('(function () {', `(function () {
    globalThis.GM_xmlhttpRequest = options => {
        fetch(options.url, {
            method: options.method || 'GET',
            headers: options.headers || {},
            credentials: 'omit'
        }).then(async response => {
            const contentType = response.headers.get('content-type') || '';
            const body = options.responseType === 'arraybuffer'
                ? await response.arrayBuffer()
                : await response.text();
            options.onload({
                status: response.status,
                finalUrl: response.url,
                response: body,
                responseText: typeof body === 'string' ? body : '',
                responseHeaders: [...response.headers].map(([k, v]) => k + ': ' + v).join('\\r\\n')
            });
        }).catch(error => options.onerror({ error: String(error) }));
        return { abort() {} };
    };
    globalThis.GM_getValue = (_key, fallback) => fallback;
    globalThis.GM_setValue = () => {};`);

    await page.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === base && url.pathname === '/mooc-ans/coursedata') {
            return route.fulfill({
                contentType: 'text/html; charset=utf-8',
                body: Buffer.from(`<!doctype html><html><head><meta charset="utf-8"></head><body><table id="tableId02">
                <tr type="pdf" id="11" objectid="objA" source="8"><td><a title="下载" class="download"></a><a name="课件 A.pdf" title="课件 A.pdf">课件 A.pdf</a></td><td>作者</td><td>27 B</td></tr>
                <tr type="txt" id="12" objectid="objB" source="8"><td><a title="下载" class="download"></a><a name="空文件.txt" title="空文件.txt">空文件.txt</a></td><td>作者</td><td>0 B</td></tr>
                </table></body></html>`, 'utf8')
            });
        }
        if (url.origin === base && url.pathname === '/mooc-ans/coursedata/batchDownload') {
            const ids = (url.searchParams.get('dataId') || '').split(',');
            const urls = ids.map(id => `https://cdn.test/download/${id === '11' ? 'objA' : 'objB'}?token=1`);
            return route.fulfill({ contentType: 'application/json', body: JSON.stringify(urls) });
        }
        if (url.hostname === 'cdn.test') {
            const body = url.pathname.includes('objA') ? oldFile : emptyFile;
            const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
            if (request.method() === 'HEAD') {
                return route.fulfill({ status: 405, headers: cors, body: '' });
            }
            const range = request.headers()['range'] || '';
            const match = range.match(/bytes=(\d+)-(\d+)/);
            if (!match) return route.fulfill({ status: 200, body });
            const start = Number(match[1]);
            const end = Number(match[2]);
            if (body.length === 0 || start >= body.length) {
                return route.fulfill({ status: 416, headers: cors, body: '' });
            }
            const part = body.subarray(start, end + 1);
            return route.fulfill({
                status: 206,
                headers: {
                    ...cors,
                    'content-length': String(part.length)
                },
                body: part
            });
        }
        return route.continue();
    });

    await page.goto(`${base}/mooc-ans/coursedata?courseId=1&classId=2&ut=s&enc=e&cpi=3`);
    await page.addScriptTag({ content: loadedSource });
    const root = page.locator('#cx-pack-root');
    await root.waitFor({ state: 'attached' });
    await root.evaluate(el => el.shadowRoot.querySelector('.launcher').click());
    await page.waitForTimeout(200);
    await root.evaluate(el => {
        const checks = el.shadowRoot.querySelectorAll('.check');
        if (checks.length !== 2) throw new Error(`expected 2 checks, got ${checks.length}`);
        checks[0].click();
        checks[1].click();
    });
    const downloadPromise = page.waitForEvent('download', { timeout: 15000 });
    await root.evaluate(el => el.shadowRoot.querySelector('.download').click());
    const progressSeen = await page.waitForFunction(() => {
        const overlay = document.querySelector('#cx-pack-overlay-root');
        return overlay?.shadowRoot?.querySelector('.lockTitle')?.textContent?.includes('正在下载');
    }, null, { timeout: 15000 }).then(() => true).catch(() => false);
    if (progressSeen) {
        await page.screenshot({
            path: path.join(__dirname, '..', 'docs', 'images', 'download-progress.png'),
            fullPage: false
        });
    }
    const download = await downloadPromise;
    const out = path.join(__dirname, '.chaoxing-course-pack-e2e.zip');
    await download.saveAs(out);
    assert.equal(download.suggestedFilename().endsWith('.zip'), true);
    const { spawnSync } = require('node:child_process');
    const verify = spawnSync('python', ['-X', 'utf8', '-c', `
import json, sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as z:
    print(json.dumps({
        "bad": z.testzip(),
        "names": z.namelist(),
        "data": [z.read(n).decode("utf-8") for n in z.namelist()]
    }, ensure_ascii=False))
`, out], { encoding: 'utf8' });
    assert.equal(verify.status, 0, verify.stderr);
    const archive = JSON.parse(verify.stdout);
    assert.equal(archive.bad, null);
    assert.deepEqual(archive.names, ['课件 A.pdf', '空文件.txt']);
    assert.deepEqual(archive.data, ['synthetic-old-file-content', '']);
    fs.unlinkSync(out);
    console.log('browser E2E ZIP verified');
    await browser.close();
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
