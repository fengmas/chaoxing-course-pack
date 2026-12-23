import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const filename = path.resolve(here, '..', 'chaoxing-course-pack.user.js');
const source = fs.readFileSync(filename, 'utf8');

function testZipWriter() {
    const start = source.indexOf('    class ZipWriter {');
    const end = source.indexOf('    class StreamSink {', start);
    assert.ok(start > 0 && end > start, 'ZipWriter must exist');
    const code = `${source.slice(start, end)}\nthis.ZipWriter = ZipWriter;`;
    const context = { TextEncoder, DataView, Uint8Array, Uint32Array, Date };
    vm.createContext(context);
    vm.runInContext(code, context, { filename });
    const chunks = [];
    const sink = {
        async write(chunk) { chunks.push(Buffer.from(chunk)); }
    };
    const zip = new context.ZipWriter(sink);
    return (async () => {
        for (const [name, content] of [
            ['课程资料/课件.pptx', Buffer.from('fake-ppt-data')],
            ['课程资料/说明.txt', Buffer.from('hello zip')]
        ]) {
            const handle = await zip.openEntry(name);
            await handle.write(content);
            await zip.closeEntry(handle);
        }
        await zip.finish();
        return Buffer.concat(chunks);
    })();
}

async function verifyZipWithPython(zipBuffer) {
    const { spawnSync } = await import('node:child_process');
    const tmp = path.join(here, '.chaoxing-course-pack-fixture.zip');
    fs.writeFileSync(tmp, zipBuffer);
    const script = `
import json, sys, zipfile
p = sys.argv[1]
with zipfile.ZipFile(p) as z:
    bad = z.testzip()
    print(json.dumps({"bad": bad, "names": z.namelist(), "data": [z.read(n).decode("utf-8") for n in z.namelist()]}))
`;
    const result = spawnSync('python', ['-c', script, tmp], { encoding: 'utf8' });
    fs.unlinkSync(tmp);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
}

function makeElement(tag = 'div') {
    return {
        tagName: tag.toUpperCase(),
        children: [],
        attrs: {},
        style: {},
        textContent: '',
        innerHTML: '',
        listeners: {},
        appendChild(child) { this.children.push(child); return child; },
        addEventListener(type, fn) { this.listeners[type] = fn; },
        setAttribute(name, value) { this.attrs[name] = String(value); },
        getAttribute(name) { return this.attrs[name] ?? null; },
        querySelector() { return null; },
        querySelectorAll() { return []; },
        remove() {}
    };
}

function testSourceSelectors() {
    assert.match(source, /#frame_content-zl/);
    assert.match(source, /tr\[type\]\[id\]/);
    assert.match(source, /dataBody_td/);
    assert.match(source, /showSaveFilePicker/);
    assert.match(source, /beforeunload/);
    assert.match(source, /batchDownload/);
    assert.match(source, /Range:/);
}

function testRangeFallbackContract() {
    assert.match(source, /method: 'HEAD'/);
    assert.match(source, /probeRangeSize/);
    assert.match(source, /acceptStatuses: \[416\]/);
    assert.match(source, /probe\.status === 416/);
    assert.match(source, /probe\.status === 206/);
    assert.match(source, /content-range/);
}

function testPureHelpers() {
    const context = {
        Buffer,
        URL,
        URLSearchParams,
        console,
        TextEncoder,
        Uint8Array,
        Uint32Array,
        DataView,
        Date,
        setTimeout,
        clearTimeout,
        AbortController,
        DOMException,
        Blob,
        unsafeWindow: {},
        globalThis: {}
    };
    context.globalThis = context;
    context.location = {
        href: 'https://mooc1-2.chaoxing.com/mooc-ans/coursedata?courseId=1&classId=2&cpi=3&ut=s',
        pathname: '/mooc-ans/coursedata',
        hostname: 'mooc1-2.chaoxing.com'
    };
    context.document = {
        readyState: 'complete',
        documentElement: { appendChild: () => {}, querySelector: () => null },
        body: null,
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: () => ({
            style: {},
            attachShadow() { return {appendChild(){}, querySelector(){ return null; }}; },
            appendChild() {},
            addEventListener() {},
            set textContent(v) {},
            set className(v) {}
        }),
        addEventListener: () => {}
    };
    context.sessionStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    context.localStorage = { getItem: () => null, setItem: () => {} };
    vm.createContext(context);
    vm.runInContext(source, context, { filename });
    const api = context.unsafeWindow.__CX_COURSE_PACK_TEST__;
    assert.ok(api, 'test API exposed');
    assert.equal(api.normalizeName(' .. '), '未命名文件');
    assert.equal(api.normalizeName('a/b:c*?.pdf'), 'a_b_c__.pdf');
    assert.equal(api.normalizeSize('38MB'), 39845888);
    assert.equal(api.normalizeSize('685 KB'), 701440);
    assert.equal(api.normalizeSize(' - '), 0);
    assert.equal(api.pageCount({ querySelector: () => null, querySelectorAll: () => [] }), 1);
    assert.equal(api.isRepresentableItem({id:'1', type:'note', objectid:''}), false);
    assert.equal(api.isRepresentableItem({id:'1', type:'pdf', objectid:''}), true);
}

const zipResult = await verifyZipWithPython(await testZipWriter());
assert.equal(zipResult.bad, null);
assert.deepEqual(zipResult.names, ['课程资料/课件.pptx', '课程资料/说明.txt']);
assert.deepEqual(zipResult.data, ['fake-ppt-data', 'hello zip']);
testSourceSelectors();
testRangeFallbackContract();
testPureHelpers();
console.log('ZIP archive verified by Python zipfile');
console.log('chaoxing-course-pack structural tests: PASS');
