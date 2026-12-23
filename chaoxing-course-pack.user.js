// ==UserScript==
// @name         学习通课程资料打包下载
// @namespace    https://github.com/fengmas/chaoxing-course-pack
// @version      1.0.1
// @description  选择学习通课程资料或文件夹，合并为一个 ZIP 下载。
// @homepageURL  https://github.com/fengmas/chaoxing-course-pack
// @supportURL   https://github.com/fengmas/chaoxing-course-pack/issues
// @updateURL    https://raw.githubusercontent.com/fengmas/chaoxing-course-pack/main/chaoxing-course-pack.user.js
// @downloadURL  https://raw.githubusercontent.com/fengmas/chaoxing-course-pack/main/chaoxing-course-pack.user.js
// @match        https://mooc1-2.chaoxing.com/mooc-ans/*
// @match        https://mooc1.chaoxing.com/mooc-ans/*
// @match        https://mooc2-ans.chaoxing.com/mooc2-ans/mycourse/stu*
// @match        https://mooc2-ans.chaoxing.com/mooc2-ans/coursedata/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      chaoxing.com
// @connect      cldisk.com
// @connect      *
// @run-at       document-start
// @license      MIT
// ==/UserScript==

(function () {
    'use strict';

    const VERSION = '1.0.1';
    const LOG_PREFIX = '[学习通资料打包]';
    const SETTING_KEY = 'chaoxing-course-pack.disabled';
    const ZIP_LIMIT = 480 * 1024 * 1024;
    const BATCH_SIZE = 20;
    const CHUNK_SIZE = 4 * 1024 * 1024;
    let jumpScheduled = false;
    let newPageObserver = null;
    let uiRoot = null;
    let uiShadow = null;
    function log(...args) {
        console.info(LOG_PREFIX, ...args);
    }

    function warn(...args) {
        console.warn(LOG_PREFIX, ...args);
    }

    function getSetting(key, fallback) {
        try {
            if (typeof GM_getValue === 'function') return GM_getValue(key, fallback);
            const value = localStorage.getItem(key);
            return value == null ? fallback : JSON.parse(value);
        } catch (error) {
            warn('读取设置失败', error);
            return fallback;
        }
    }

    function setSetting(key, value) {
        try {
            if (typeof GM_setValue === 'function') GM_setValue(key, value);
            else localStorage.setItem(key, JSON.stringify(value));
        } catch (error) {
            warn('保存设置失败', error);
            throw error;
        }
    }

    function hiddenValue(doc, names) {
        for (const name of names) {
            const input = doc.querySelector(`input[id="${name}"], input[name="${name}"]`);
            if (input && String(input.value || '').trim()) return input.value.trim();
        }
        return '';
    }

    function resolveUrl(value, base = location.href) {
        try {
            return new URL(value, base).href;
        } catch (error) {
            warn('无效地址', value, error);
            return '';
        }
    }

    function legacyCourseUrl(doc, sourceUrl = location.href) {
        const source = new URL(sourceUrl);
        const params = new URLSearchParams(source.search);
        const result = new URL('/mooc-ans/coursedata', 'https://mooc1-2.chaoxing.com');
        const values = {
            courseId: hiddenValue(doc, ['courseid', 'courseId']) || params.get('courseid') || params.get('courseId') || '',
            classId: hiddenValue(doc, ['clazzid', 'classId']) || params.get('clazzid') || params.get('classId') || '',
            type: params.get('type') || '1',
            ut: hiddenValue(doc, ['heardUt', 'ut']) || params.get('ut') || 's',
            enc: hiddenValue(doc, ['oldenc']) || params.get('oldenc') || params.get('enc') || hiddenValue(doc, ['enc']),
            cpi: hiddenValue(doc, ['cpi']) || params.get('cpi') || '',
            openc: hiddenValue(doc, ['openc']) || params.get('openc') || ''
        };
        const required = ['courseId', 'classId', 'enc'];
        const missing = required.filter(name => !values[name]);
        if (missing.length) {
            throw new Error(`新版页面缺少跳转参数：${missing.join(', ')}`);
        }
        for (const [key, value] of Object.entries(values)) {
            if (value) result.searchParams.set(key, value);
        }
        return result.href;
    }

    function isNewCoursePage() {
        if (!/(^|\.)mooc2-ans\.chaoxing\.com$/i.test(location.hostname)) return false;
        return /\/mooc2-ans\/mycourse\/stu(?:\/|$)/.test(location.pathname);
    }

    function isLegacyCoursePage() {
        return /\/mooc-ans\/coursedata\/?$/.test(location.pathname);
    }

    function isNewDataFrame() {
        return /\/mooc2-ans\/coursedata\/stu-datalist\/?$/.test(location.pathname);
    }

    function installTestBridge() {
        if (typeof unsafeWindow === 'undefined') return;
        unsafeWindow.__CX_COURSE_PACK_TEST__ = {
            version: VERSION,
            parseLegacyRows,
            parseDataList,
            pageCount,
            normalizeSize,
            normalizeName,
            isRepresentableItem,
            ZipWriter,
            MemorySink
        };
    }

    function autoJumpToLegacy() {
        if (!isNewCoursePage() || document.readyState === 'loading') return false;
        if (getSetting(SETTING_KEY, false) || jumpScheduled) return false;
        const hasDataFrame = !!document.querySelector('#frame_content-zl, iframe[src*="/coursedata/stu-datalist"]');
        if (!hasDataFrame) return false;

        try {
            const target = legacyCourseUrl(document, location.href);
            setSetting('chaoxing-course-pack.new-url', location.href);
            jumpScheduled = true;
            log('自动切到旧版资料页', target);
            location.replace(target);
            return true;
        } catch (error) {
            warn('自动跳转失败', error);
            showLegacyFallback(document, error);
            return false;
        }
    }

    function watchNewDataFrame() {
        if (!isNewCoursePage() || getSetting(SETTING_KEY, false) || newPageObserver) return;
        newPageObserver = new MutationObserver(() => {
            if (document.querySelector('#frame_content-zl, iframe[src*="/coursedata/stu-datalist"]')) {
                autoJumpToLegacy();
            }
        });
        const start = () => {
            if (document.documentElement) {
                newPageObserver.observe(document.documentElement, {
                    childList: true,
                    subtree: true,
                    attributes: true,
                    attributeFilter: ['src']
                });
            }
        };
        if (document.documentElement) start();
        else document.addEventListener('DOMContentLoaded', start, { once: true });
    }

    function warnBeforeReturnToNew() {
        const links = [...document.querySelectorAll('a.experience, a[href*="studentcourse"], a[onclick*="新版"]')];
        for (const link of links) {
            if (!/新版|体验新版/.test(link.textContent || '')) continue;
            link.addEventListener('click', () => setSetting(SETTING_KEY, true), true);
        }
    }

    function ensureNewPageControl() {
        if (!isNewCoursePage() || document.getElementById('cx-pack-jump-toggle')) return;
        const host = document.createElement('div');
        host.id = 'cx-pack-jump-toggle';
        const shadow = host.attachShadow({ mode: 'open' });
        shadow.innerHTML = `
            <style>
                button{position:fixed;right:22px;bottom:22px;z-index:2147483000;border:1px solid #d0d5dd;border-radius:8px;padding:9px 13px;background:#fff;color:#344054;font:13px system-ui,sans-serif;cursor:pointer;box-shadow:0 6px 18px rgba(16,24,40,.16)}
            </style>
            <button type="button"></button>`;
        const button = shadow.querySelector('button');
        const disabled = getSetting(SETTING_KEY, false);
        button.textContent = disabled ? '恢复自动切换到旧版' : '禁用自动切换到旧版';
        button.addEventListener('click', () => {
            setSetting(SETTING_KEY, !disabled);
            location.reload();
        });
        document.documentElement.appendChild(host);
    }

    function addReturnToNewButton(shadow) {
        if (!isLegacyCoursePage()) return;
        const newUrl = getSetting('chaoxing-course-pack.new-url', '');
        if (!newUrl) return;
        try {
            const current = contextForLegacy(document);
            const target = new URL(newUrl);
            const targetParams = target.searchParams;
            if (current.courseId && targetParams.get('courseid') !== current.courseId) return;
            if (current.classId && targetParams.get('clazzid') !== current.classId) return;
        } catch (error) {
            warn('返回新版地址无效', error);
            return;
        }
        if (shadow.querySelector('.return-new')) return;
        const button = document.createElement('button');
        button.className = 'return-new';
        button.textContent = '返回新版';
        button.addEventListener('click', () => {
            setSetting(SETTING_KEY, true);
            location.href = newUrl;
        });
        shadow.appendChild(button);
        const style = document.createElement('style');
        style.textContent = '.return-new{position:fixed;right:166px;bottom:31px;z-index:2147483000;border:1px solid #d0d5dd;border-radius:6px;padding:6px 10px;background:#fff;color:#344054;font:12px system-ui,sans-serif;cursor:pointer}';
        shadow.appendChild(style);
    }

    function showLegacyFallback(doc, error) {
        const notice = doc.createElement('div');
        notice.dataset.cxPackFallback = '1';
        notice.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:2147483647;padding:14px 16px;max-width:420px;background:#fff;color:#b42318;border:1px solid #fda29b;border-radius:8px;box-shadow:0 8px 24px rgba(16,24,40,.18);font:14px/1.6 system-ui,sans-serif';
        notice.textContent = `学习通资料打包：${error.message}`;
        doc.documentElement.appendChild(notice);
    }

    function normalizeName(name) {
        const clean = String(name || '')
            .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
            .replace(/\s+/g, ' ')
            .trim()
            .replace(/[. ]+$/g, '');
        return !clean || clean === '.' || clean === '..' ? '未命名文件' : clean;
    }

    function displayName(node, fallback = '') {
        const named = node.querySelector('a[name][title]');
        if (named?.getAttribute('title')) return named.getAttribute('title');
        const renamed = node.querySelector('a.rename_title[title], a.rename_title');
        if (renamed?.getAttribute('title') || renamed?.textContent.trim()) {
            return renamed.getAttribute('title') || renamed.textContent.trim();
        }
        const title = [...node.querySelectorAll('a[title]')]
            .map(anchor => anchor.getAttribute('title'))
            .find(value => value && value !== '下载');
        return title || node.getAttribute('dataname') || fallback;
    }

    function uniquePath(path, seen) {
        let candidate = path;
        let index = 2;
        const dot = path.lastIndexOf('.');
        const slash = path.lastIndexOf('/');
        while (seen.has(candidate)) {
            candidate = dot > slash ? `${path.slice(0, dot)} (${index})${path.slice(dot)}` : `${path} (${index})`;
            index += 1;
        }
        seen.add(candidate);
        return candidate;
    }

    class ZipWriter {
        constructor(sink) {
            this.sink = sink;
            this.entries = [];
            this.position = 0;
            this.crcTable = new Uint32Array(256);
            for (let n = 0; n < 256; n += 1) {
                let c = n;
                for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
                this.crcTable[n] = c >>> 0;
            }
        }

        async write(chunk) {
            if (!chunk || !chunk.byteLength) return;
            if (this.position + chunk.byteLength > 0xffffffff) {
                throw new Error('压缩包超过 4 GB，当前浏览器保存方式不支持 ZIP64');
            }
            await this.sink.write(chunk);
            this.position += chunk.byteLength;
        }

        createEntry(fileName, date = new Date(), utf8 = true) {
            // Bit 3 lets the CRC and sizes follow the streamed data in a descriptor.
            const flags = 0x0008 | (utf8 ? 0x0800 : 0);
            const { time, day } = this.dosDate(date);
            return {
                fileName,
                date,
                flags,
                time,
                day,
                size: 0,
                crc: 0,
                offset: 0,
                expectedSize: null
            };
        }

        dosDate(date) {
            const year = Math.max(1980, date.getFullYear());
            return {
                time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
                day: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
            };
        }

        async openEntry(fileName, options = {}) {
            const utf8 = options.utf8 !== false;
            const encoded = new TextEncoder().encode(fileName);
            const entry = this.createEntry(fileName, options.date, utf8);
            entry.utf8 = utf8;
            entry.encodedName = encoded;
            entry.encodedNameLength = encoded.length;
            entry.offset = this.sizeSoFar();
            entry.localHeaderSize = 30 + entry.encodedNameLength;
            entry.expectedSize = Number.isFinite(options.size) ? options.size : null;
            await this.write(this.localHeader(entry, 0, 0));
            const writer = this;
            return {
                async write(chunk) {
                    if (!chunk || !chunk.byteLength) return;
                    const data = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
                    entry.crc = writer.updateCrc(entry.crc, data);
                    entry.size += data.length;
                    await writer.write(data);
                },
                entry
            };
        }

        async closeEntry(handle) {
            const entry = handle.entry;
            if (this.entries.length >= 0xffff) throw new Error('压缩包文件数超过 65535');
            if (entry.expectedSize != null && entry.expectedSize !== entry.size) {
                throw new Error(`文件大小不符：期望 ${entry.expectedSize}，收到 ${entry.size}`);
            }
            const descriptor = new Uint8Array(16);
            const view = new DataView(descriptor.buffer);
            view.setUint32(0, 0x08074b50, true);
            view.setUint32(4, entry.crc, true);
            view.setUint32(8, entry.size, true);
            view.setUint32(12, entry.size, true);
            await this.write(descriptor);
            this.entries.push(entry);
        }

        sizeSoFar() {
            return this.position;
        }

        updateCrc(crc, data) {
            let value = crc ^ 0xffffffff;
            for (let i = 0; i < data.length; i += 1) value = this.crcTable[(value ^ data[i]) & 0xff] ^ (value >>> 8);
            return (value ^ 0xffffffff) >>> 0;
        }

        localHeader(entry, crc, size) {
            const out = new Uint8Array(30 + entry.encodedNameLength);
            const view = new DataView(out.buffer);
            view.setUint32(0, 0x04034b50, true);
            view.setUint16(4, 20, true);
            view.setUint16(6, entry.flags, true);
            view.setUint16(8, 0, true);
            view.setUint16(10, entry.time, true);
            view.setUint16(12, entry.day, true);
            view.setUint32(14, crc, true);
            view.setUint32(18, size, true);
            view.setUint32(22, size, true);
            view.setUint16(26, entry.encodedNameLength, true);
            out.set(entry.encodedName, 30);
            return out;
        }

        centralHeader(entry, crc, size) {
            const extra = entry.utf8 ? new Uint8Array(0) : this.encodeCr0(entry.fileName);
            const out = new Uint8Array(46 + entry.encodedNameLength + extra.length);
            const view = new DataView(out.buffer);
            view.setUint32(0, 0x02014b50, true);
            view.setUint16(4, 20, true);
            view.setUint16(6, 20, true);
            view.setUint16(8, entry.flags, true);
            view.setUint16(10, 0, true);
            view.setUint16(12, entry.time, true);
            view.setUint16(14, entry.day, true);
            view.setUint32(16, crc, true);
            view.setUint32(20, size, true);
            view.setUint32(24, size, true);
            view.setUint16(28, entry.encodedNameLength, true);
            view.setUint16(30, extra.length, true);
            view.setUint16(32, 0, true);
            view.setUint16(34, 0, true);
            view.setUint16(36, 0, true);
            view.setUint32(38, 0, true);
            view.setUint32(42, entry.offset, true);
            out.set(entry.encodedName, 46);
            out.set(extra, 46 + entry.encodedNameLength);
            return out;
        }

        encodeCr0(value) {
            const bytes = [];
            for (let i = 0; i < value.length; i += 1) {
                const code = value.charCodeAt(i);
                bytes.push(code <= 0xff ? code : 0x3f);
            }
            return new Uint8Array(bytes);
        }

        async finish() {
            const directory = [];
            for (const entry of this.entries) {
                const header = this.centralHeader(entry, entry.crc, entry.size);
                directory.push(header);
            }
            const directorySize = directory.reduce((sum, part) => sum + part.byteLength, 0);
            const firstOffset = this.entries.reduce((sum, entry) => sum + entry.localHeaderSize + entry.size + 16, 0);
            const end = new Uint8Array(22);
            const view = new DataView(end.buffer);
            view.setUint32(0, 0x06054b50, true);
            view.setUint16(8, this.entries.length, true);
            view.setUint16(10, this.entries.length, true);
            view.setUint32(12, directorySize, true);
            view.setUint32(16, firstOffset, true);
            for (const part of directory) await this.write(part);
            await this.write(end);
        }
    }

    class StreamSink {
        constructor(writable) {
            this.writable = writable;
        }
        async write(chunk) {
            await this.writable.write(chunk);
        }
        async close() {
            await this.writable.close();
        }
        async abort(reason) {
            if (typeof this.writable.abort === 'function') await this.writable.abort(reason);
        }
    }

    class MemorySink {
        constructor(limit) {
            this.limit = limit;
            this.chunks = [];
            this.size = 0;
        }
        async write(chunk) {
            this.size += chunk.byteLength;
            if (this.size > this.limit) throw new Error(`文件过大：浏览器不支持流式保存，内存 ZIP 上限为 ${formatBytes(this.limit)}`);
            this.chunks.push(new Uint8Array(chunk));
        }
        async close() {
            const blob = new Blob(this.chunks, { type: 'application/zip' });
            this.chunks.length = 0;
            this.size = 0;
            return blob;
        }
        async abort() {
            this.chunks.length = 0;
            this.size = 0;
        }
    }

    function formatBytes(value) {
        if (!Number.isFinite(value)) return '未知';
        if (value < 1024) return `${value} B`;
        if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
        if (value < 1024 * 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
        return `${(value / 1024 / 1024 / 1024).toFixed(1)} GB`;
    }

    function parseLegacyRows(doc) {
        const result = [];
        for (const row of doc.querySelectorAll('#tableId02 tr[type][id], tr[type][id][source]')) {
            const id = String(row.id || '').trim();
            if (!id || result.some(item => item.id === id)) continue;
            const name = displayName(row, id);
            const cells = row.querySelectorAll('td');
            const sizeText = cells.length ? cells[cells.length - 1].textContent.trim() : '';
            result.push({
                id,
                name: String(name || id).trim() || id,
                type: row.getAttribute('type') || 'file',
                objectid: row.getAttribute('objectid') || '',
                source: row.getAttribute('source') || '',
                isFolder: row.getAttribute('type') === 'afolder',
                sizeText,
                size: normalizeSize(sizeText)
            });
        }
        return result;
    }

    function parseDataList(doc) {
        const result = [];
        for (const node of doc.querySelectorAll('ul.dataBody_td')) {
            const id = node.id || '';
            if (!id || result.some(item => item.id === String(id))) continue;
            const name = displayName(node, id);
            result.push({
                id: String(id),
                name: String(name || id).trim() || id,
                type: node.getAttribute('type') || 'file',
                objectid: node.getAttribute('objectid') || '',
                source: node.getAttribute('source') || '',
                isFolder: node.getAttribute('type') === 'afolder',
                sizeText: node.querySelector('.dataBody_size_stu')?.textContent.trim() || '',
                size: normalizeSize(node.querySelector('.dataBody_size_stu')?.textContent.trim() || '')
            });
        }
        return result;
    }

    function pageCount(doc) {
        const hidden = hiddenValue(doc, ['totalPages', 'totalPage', 'pages']);
        if (hidden) return Math.max(1, Number.parseInt(hidden, 10) || 1);
        let max = 1;
        for (const node of doc.querySelectorAll('[onclick]')) {
            const match = node.getAttribute('onclick').match(/course_change\((\d+)\)/);
            if (match) max = Math.max(max, Number(match[1]));
        }
        return max;
    }

    function withPages(url, pageNumber) {
        const next = new URL(url, location.href);
        next.searchParams.set('pages', String(pageNumber));
        return next.href;
    }

    async function fetchText(url, signal) {
        const target = new URL(url, location.href);
        if (target.origin === location.origin) {
            try {
                const response = await fetch(url, { credentials: 'include', signal });
                if (!response.ok) throw new Error(`目录请求失败：HTTP ${response.status}`);
                return response.text();
            } catch (error) {
                if (signal?.aborted || typeof GM_xmlhttpRequest !== 'function') throw error;
            }
        }
        const response = await gmRequest({
            method: 'GET',
            url,
            headers: { Accept: 'text/html, */*' },
            responseType: 'text',
            signal
        });
        return response.responseText;
    }

    async function collectFolder(folder, ctx, signal, ancestor = [], visited = new Set()) {
        if (visited.has(folder.id)) {
            warn('跳过重复文件夹', folder.id, folder.name);
            return [];
        }
        const pathParts = [...ancestor, normalizeName(folder.name)];
        const nextVisited = new Set(visited);
        nextVisited.add(folder.id);
        const first = await fetchText(ctx.directoryUrl(folder.id, folder.name, 1), signal);
        const firstDoc = new DOMParser().parseFromString(first, 'text/html');
        const pages = Math.max(pageCount(firstDoc), 1);
        const items = parseDataList(firstDoc).filter(item => item.isFolder || isRepresentableItem(item));
        for (let page = 2; page <= pages; page += 1) {
            const doc = new DOMParser().parseFromString(await fetchText(ctx.directoryUrl(folder.id, folder.name, page), signal), 'text/html');
            items.push(...parseDataList(doc).filter(item => item.isFolder || isRepresentableItem(item)));
        }
        const seen = new Set();
        const files = [];
        for (const item of items) {
            if (seen.has(item.id)) continue;
            seen.add(item.id);
            if (item.isFolder) {
                files.push(...await collectFolder(item, ctx, signal, pathParts, nextVisited));
            } else if (isRepresentableItem(item)) {
                files.push({ ...item, path: [pathParts.join('/'), normalizeName(item.name)].join('/') });
            }
        }
        return files;
    }

    async function collectLegacyTree(folder, ctx, signal, ancestors, visited = new Set()) {
        if (visited.has(folder.id)) {
            warn('跳过重复文件夹', folder.id, folder.name);
            return [];
        }
        const pathParts = [...ancestors, normalizeName(folder.name)];
        const nextVisited = new Set(visited);
        nextVisited.add(folder.id);
        const items = await collectLegacyDirectory({ ...ctx, dataId: folder.id, dataName: folder.name }, signal);
        const files = [];
        for (const item of items) {
            if (item.isFolder) {
                files.push(...await collectLegacyTree(item, ctx, signal, pathParts, nextVisited));
            } else if (isRepresentableItem(item)) {
                files.push({ ...item, path: [...pathParts, normalizeName(item.name)].join('/') });
            }
        }
        return files;
    }

    async function collectLegacyDirectory(ctx, signal) {
        const url = legacyDirectoryUrl(ctx);
        const firstDoc = new DOMParser().parseFromString(await fetchText(url(ctx.dataId, ctx.dataName, 1), signal), 'text/html');
        const items = parseLegacyRows(firstDoc).filter(item => item.isFolder || isRepresentableItem(item));
        for (let page = 2; page <= pageCount(firstDoc); page += 1) {
            const doc = new DOMParser().parseFromString(await fetchText(url(ctx.dataId, ctx.dataName, page), signal), 'text/html');
            items.push(...parseLegacyRows(doc).filter(item => item.isFolder || isRepresentableItem(item)));
        }
        return items;
    }

    function contextForLegacy(doc) {
        const page = new URL(location.href);
        return {
            courseId: page.searchParams.get('courseId') || hiddenValue(doc, ['courseid', 'courseId']),
            classId: page.searchParams.get('classId') || hiddenValue(doc, ['classId', 'clazzid']),
            cpi: page.searchParams.get('cpi') || hiddenValue(doc, ['cpi']),
            enc: page.searchParams.get('enc') || hiddenValue(doc, ['enc']),
            openc: page.searchParams.get('openc') || hiddenValue(doc, ['openc']),
            ut: page.searchParams.get('ut') || hiddenValue(doc, ['ut', 'heardUt']) || 's',
            dataId: page.searchParams.get('dataId') || '0'
        };
    }

    async function collectCurrentDirectory(ctx, signal) {
        if (isLegacyCoursePage()) {
            if (!ctx.dataName) ctx.dataName = new URL(location.href).searchParams.get('dataName') || '';
            const items = await collectLegacyDirectory(ctx, signal);
            if (!items.length) {
                const visible = parseLegacyRows(document);
                if (visible.length) return visible;
            }
            return items;
        }
        const dataUrl = new URL('/mooc2-ans/coursedata/stu-datalist', 'https://mooc2-ans.chaoxing.com');
        dataUrl.searchParams.set('courseid', ctx.courseId);
        dataUrl.searchParams.set('clazzid', ctx.classId);
        dataUrl.searchParams.set('cpi', ctx.cpi);
        dataUrl.searchParams.set('ut', ctx.ut);
        dataUrl.searchParams.set('dataId', ctx.dataId);
        const first = new DOMParser().parseFromString(await fetchText(dataUrl, signal), 'text/html');
        const pages = pageCount(first);
        const items = parseDataList(first).filter(item => item.isFolder || isRepresentableItem(item));
        for (let page = 2; page <= pages; page += 1) {
            const doc = new DOMParser().parseFromString(await fetchText(withPages(dataUrl, page), signal), 'text/html');
            items.push(...parseDataList(doc).filter(item => item.isFolder || isRepresentableItem(item)));
        }
        return items.filter(item => item.isFolder || isRepresentableItem(item));
    }

    function downloadEndpoint(kind, ctx, ids) {
        const isNewApi = kind === 'new';
        const url = new URL(
            isNewApi ? '/mooc2-ans/coursedata/batchDownload' : '/mooc-ans/coursedata/batchDownload',
            isNewApi ? 'https://mooc2-ans.chaoxing.com' : location.origin
        );
        url.searchParams.set('dataId', ids.join(','));
        url.searchParams.set('courseId', ctx.courseId);
        url.searchParams.set('classId', ctx.classId);
        url.searchParams.set('ut', ctx.ut);
        return url.href;
    }

    function legacyDirectoryUrl(ctx) {
        return (dataId, dataName, page = 1) => {
            const url = new URL(location.href);
            url.pathname = '/mooc-ans/coursedata';
            const map = {
                courseId: ctx.courseId,
                classId: ctx.classId,
                cpi: ctx.cpi,
                enc: ctx.enc,
                openc: ctx.openc,
                ut: ctx.ut,
                dataId: dataId || ctx.dataId || '0',
                dataName: dataName || '',
                pages: String(page)
            };
            for (const [key, value] of Object.entries(map)) {
                if (value) url.searchParams.set(key, value);
            }
            return url.href;
        };
    }

    function gmRequest(options) {
        if (typeof GM_xmlhttpRequest !== 'function') return Promise.reject(new Error('缺少 GM_xmlhttpRequest，请使用脚本猫（ScriptCat）安装脚本'));
        return new Promise((resolve, reject) => {
            let settled = false;
            const finish = (callback, value) => {
                if (settled) return;
                settled = true;
                options.signal?.removeEventListener('abort', onAbort);
                callback(value);
            };
            const request = GM_xmlhttpRequest({
                ...options,
                timeout: options.timeout || 60000,
                onload: response => {
                    if ((response.status >= 200 && response.status < 400)
                        || options.acceptStatuses?.includes(response.status)) finish(resolve, response);
                    else finish(reject, new Error(`后台请求失败：HTTP ${response.status}`));
                },
                onerror: error => finish(reject, new Error(`后台请求失败：${error?.error || '网络错误'}`)),
                ontimeout: () => finish(reject, new Error('后台请求超时'))
            });
            const onAbort = () => {
                request.abort();
                finish(reject, new DOMException('用户取消下载', 'AbortError'));
            };
            if (options.signal?.aborted) onAbort();
            else options.signal?.addEventListener('abort', onAbort, { once: true });
        });
    }

    async function fetchBatchPayload(ids, ctx, signal) {
        const localEndpoint = downloadEndpoint('legacy', ctx, ids);
        try {
            const response = await fetch(localEndpoint, { credentials: 'include', signal });
            if (!response.ok) throw new Error(`旧版批量接口 HTTP ${response.status}`);
            return await response.json();
        } catch (error) {
            if (signal?.aborted) throw error;
            warn('旧版批量接口不可用，尝试新版批量接口', error);
        }
        try {
            const response = await gmRequest({
                method: 'GET',
                url: downloadEndpoint('new', ctx, ids),
                headers: { Accept: 'application/json, text/javascript, */*; q=0.01' },
                responseType: 'text',
                signal
            });
            return JSON.parse(response.responseText);
        } catch (error) {
            if (signal?.aborted) throw error;
            warn('批量取下载地址失败', error);
            return [];
        }
    }

    async function resolveBatchUrls(items, ctx, signal) {
        const urls = new Map();
        const ids = items.map(item => item.id);
        const byId = new Map(items.map(item => [item.id, item]));
        for (let start = 0; start < ids.length; start += BATCH_SIZE) {
            const chunk = ids.slice(start, start + BATCH_SIZE);
            const endpoint = downloadEndpoint('legacy', ctx, chunk);
            const payload = await fetchBatchPayload(chunk, ctx, signal);
            if (Array.isArray(payload)) {
                const remaining = chunk.map(id => byId.get(id));
                for (const candidate of payload) {
                    if (typeof candidate !== 'string') continue;
                    const resolved = resolveUrl(candidate, endpoint);
                    if (!resolved) continue;
                    const match = remaining.find(item => item.objectid && resolved.includes(`/${item.objectid}`));
                    if (match) {
                        urls.set(match.id, resolved);
                        remaining.splice(remaining.indexOf(match), 1);
                    }
                }
                if (remaining.length === chunk.length) {
                    chunk.forEach((id, index) => {
                        if (typeof payload[index] === 'string') urls.set(id, resolveUrl(payload[index], endpoint));
                    });
                }
            }
        }
        for (const item of items) {
            if (urls.has(item.id)) continue;
            throwIfAborted(signal);
            const payload = await fetchBatchPayload([item.id], ctx, signal);
            if (Array.isArray(payload) && typeof payload[0] === 'string') {
                urls.set(item.id, resolveUrl(payload[0], downloadEndpoint('legacy', ctx, [item.id])));
            }
        }
        return urls;
    }

    async function retryDownloadFixture(options) {
        if (typeof GM_xmlhttpRequest === 'function') return gmRequest(options);
        return fetch(options.url, {
            headers: options.headers,
            credentials: 'include',
            signal: options.signal
        });
    }

    async function downloadToZip(items, zip, progress, signal) {
        const estimatedTotal = items.reduce((sum, item) => sum + (Number(item.size) || 0), 0);
        let done = 0;
        let failed = 0;

        for (let index = 0; index < items.length; index += 1) {
            throwIfAborted(signal);
            const item = items[index];
            progress({
                phase: 'download',
                current: index + 1,
                total: items.length,
                name: item.path,
                failed,
                bytesDone: done,
                bytesTotal: estimatedTotal
            });

            // Resolve each URL immediately before use so long downloads never reuse an expired token.
            const urls = await resolveBatchUrls([item], currentContext, signal);
            const endpoint = urls.get(item.id);
            if (!endpoint) {
                failed += 1;
                progress({
                    phase: 'error',
                    current: index + 1,
                    total: items.length,
                    name: item.path,
                    failed,
                    message: '未取得下载地址'
                });
                continue;
            }

            let started = false;
            try {
                const endpointInfo = await retryOperation(() => probeDownload(endpoint, signal), 2, signal);
                const size = endpointInfo.size;
                if (size > 0xffffffff) {
                    throw new Error('单个文件超过 4 GB，当前 ZIP32 写入器不支持');
                }
                const handle = await zip.openEntry(item.path, { size });
                started = true;

                for (let offset = 0; offset < size; offset += CHUNK_SIZE) {
                    throwIfAborted(signal);
                    const end = Math.min(size - 1, offset + CHUNK_SIZE - 1);
                    const response = await retryOperation(() => fetchRange(endpoint, offset, end, signal, endpointInfo), 2, signal);
                    const chunk = await chunkBytes(response);
                    const expected = end - offset + 1;
                    if (chunk.byteLength !== expected) {
                        throw new Error(`分块长度不符：期望 ${expected}，收到 ${chunk.byteLength}`);
                    }
                    await handle.write(chunk);
                    done += chunk.byteLength;
                    progress({
                        phase: 'download',
                        current: index + 1,
                        total: items.length,
                        name: item.path,
                        failed,
                        bytesDone: done,
                        bytesTotal: Math.max(estimatedTotal, done)
                    });
                }
                await zip.closeEntry(handle);
            } catch (error) {
                if (signal?.aborted) throw error;
                if (started) throw new Error(`${item.path} 写入中断：${error.message}`);
                failed += 1;
                progress({
                    phase: 'error',
                    current: index + 1,
                    total: items.length,
                    name: item.path,
                    failed,
                    message: error.message
                });
            }
        }
        return failed;
    }

    function responseHeader(response, name) {
        if (typeof response?.headers?.get === 'function') return response.headers.get(name);
        const pattern = new RegExp(`^${name}:\\s*(.+)$`, 'im');
        return String(response?.responseHeaders || '').match(pattern)?.[1]?.trim() || null;
    }

    async function chunkBytes(response) {
        if (response.response instanceof ArrayBuffer) return new Uint8Array(response.response);
        if (typeof response.arrayBuffer === 'function') return new Uint8Array(await response.arrayBuffer());
        return new Uint8Array(response.response || response);
    }

    async function probeDownload(url, signal) {
        const head = await retryDownloadFixture({
            method: 'HEAD',
            url,
            headers: { Referer: location.href },
            signal
        }).catch(error => {
            if (signal?.aborted) throw error;
            return null;
        });
        if (head && head.status >= 200 && head.status < 300) {
            const length = Number(responseHeader(head, 'content-length'));
            if (Number.isFinite(length) && length >= 0) {
                return { size: length, rangeSupported: true, usesFullResponse: false };
            }
        }

        const probe = await retryDownloadFixture({
            method: 'GET',
            url,
            headers: { Range: 'bytes=0-0', Referer: location.href },
            responseType: 'arraybuffer',
            acceptStatuses: [416],
            signal
        });
        if (probe.status === 206) {
            const contentRange = responseHeader(probe, 'content-range');
            const total = Number(contentRange?.split('/').pop());
            if (Number.isFinite(total) && total >= 0) {
                return { size: total, rangeSupported: true, usesFullResponse: false };
            }
            // Some CDN nodes accept Range but omit Content-Range. Probe the upper bound.
            return { size: await probeRangeSize(url, signal), rangeSupported: true, usesFullResponse: false };
        }
        if (probe.status === 200) {
            const length = Number(responseHeader(probe, 'content-length'));
            return {
                size: Number.isFinite(length) && length >= 0 ? length : null,
                rangeSupported: false,
                usesFullResponse: true
            };
        }
        if (probe.status === 416) {
            const contentRange = responseHeader(probe, 'content-range');
            const total = Number(contentRange?.split('/').pop());
            return {
                size: Number.isFinite(total) && total >= 0 ? total : 0,
                rangeSupported: true,
                usesFullResponse: false
            };
        }
        const message = `服务器不支持该文件的分段下载：HTTP ${probe.status}`;
        throw new Error(message);
    }

    async function probeRangeSize(url, signal) {
        let low = 0;
        let high = 1;
        for (;;) {
            throwIfAborted(signal);
            const probe = await retryDownloadFixture({
                method: 'GET',
                url,
                headers: { Range: `bytes=${high}-${high}`, Referer: location.href },
                responseType: 'arraybuffer',
                acceptStatuses: [416],
                signal
            });
            if (probe.status === 206) {
                low = high + 1;
                high *= 2;
                continue;
            }
            if (probe.status === 416) break;
            throw new Error(`无法确定文件大小：HTTP ${probe.status}`);
        }
        while (low < high) {
            throwIfAborted(signal);
            const middle = Math.floor((low + high) / 2);
            const probe = await retryDownloadFixture({
                method: 'GET',
                url,
                headers: { Range: `bytes=${middle}-${middle}`, Referer: location.href },
                responseType: 'arraybuffer',
                acceptStatuses: [416],
                signal
            });
            if (probe.status === 206) low = middle + 1;
            else if (probe.status === 416) high = middle;
            else throw new Error(`无法确定文件大小：HTTP ${probe.status}`);
        }
        return low;
    }

    async function fetchRange(url, start, end, signal, info) {
        const response = await retryDownloadFixture({
            method: 'GET',
            url,
            headers: { Range: `bytes=${start}-${end}`, Referer: location.href },
            responseType: 'arraybuffer',
            signal
        });
        if (response.status === 206) return response;
        if (response.status === 200 && start === 0 && info.usesFullResponse) return response;
        throw new Error(`服务器未接受字节范围请求：HTTP ${response.status}`);
    }

    async function retryOperation(operation, attempts, signal) {
        let lastError;
        for (let attempt = 0; attempt <= attempts; attempt += 1) {
            throwIfAborted(signal);
            try {
                return await operation();
            } catch (error) {
                if (signal?.aborted) throw error;
                lastError = error;
                if (attempt < attempts) await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)));
            }
        }
        throw lastError;
    }

    function throwIfAborted(signal) {
        if (signal?.aborted) throw new DOMException('用户取消下载', 'AbortError');
    }

    let currentContext = null;

    function shadowStyles() {
        return `
            :host { all: initial; }
            * { box-sizing: border-box; }
            .launcher { position:fixed; right:22px; bottom:22px; z-index:2147483000; border:0; border-radius:8px; padding:11px 17px; color:#fff; background:#1769aa; box-shadow:0 8px 24px rgba(16,24,40,.24); font:600 14px system-ui,sans-serif; cursor:pointer; }
            .launcher:hover { background:#11598f; }
            .panel { position:fixed; inset:0; z-index:2147483001; display:flex; align-items:center; justify-content:center; background:rgba(15,23,42,.55); padding:24px; }
            .dialog { width:min(760px,100%); max-height:88vh; display:flex; flex-direction:column; background:#fff; border-radius:8px; overflow:hidden; box-shadow:0 24px 70px rgba(0,0,0,.3); font:14px/1.5 system-ui,sans-serif; color:#172033; }
            .head, .foot { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:16px 20px; }
            .head { border-bottom:1px solid #e6e9ef; }
            .title { font-size:17px; font-weight:700; }
            .sub { color:#667085; font-size:12px; margin-top:2px; }
            .close, .secondary { border:1px solid #d0d5dd; background:#fff; color:#344054; border-radius:6px; padding:7px 11px; cursor:pointer; }
            .primary { border:0; background:#1769aa; color:#fff; border-radius:6px; padding:8px 14px; cursor:pointer; font-weight:650; }
            .primary:disabled { opacity:.5; cursor:not-allowed; }
            .tools { display:flex; flex-wrap:wrap; align-items:center; gap:10px; padding:12px 20px; border-bottom:1px solid #eef0f4; }
            .search { flex:1; min-width:180px; border:1px solid #d0d5dd; border-radius:6px; padding:8px 10px; font:inherit; }
            .list { overflow:auto; padding:6px 20px 12px; }
            .row { display:flex; align-items:center; gap:10px; min-height:42px; border-bottom:1px solid #f0f2f5; }
            .row:last-child { border-bottom:0; }
            .check { width:17px; height:17px; flex:0 0 auto; }
            .name { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:#1d2939; }
            .folder .name { font-weight:650; }
            .size, .kind { color:#98a2b3; font-size:12px; flex:0 0 auto; }
            .status { color:#667085; padding:22px 20px; }
            .progressWrap { padding:20px; }
            .progressTrack { height:10px; background:#e9eef5; border-radius:5px; overflow:hidden; }
            .progressBar { height:100%; width:0; background:#1769aa; transition:width .18s ease; }
            .progressText { margin:10px 0; color:#344054; }
            .progressName { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; color:#667085; font-size:12px; }
            .failures { color:#b42318; }
            .lock { position:fixed; inset:0; z-index:2147483002; background:rgba(246,248,252,.94); backdrop-filter:blur(3px); display:flex; align-items:center; justify-content:center; cursor:wait; user-select:none; }
            .lockBox { width:min(520px,calc(100% - 32px)); background:#fff; border:1px solid #d8e0ea; border-radius:8px; padding:22px; box-shadow:0 20px 50px rgba(16,24,40,.18); font:14px/1.7 system-ui,sans-serif; color:#344054; }
            .lockTitle { color:#172033; font-size:17px; font-weight:700; margin-bottom:8px; }
            .notice { position:fixed; right:20px; bottom:20px; z-index:2147483644; padding:10px 14px; max-width:420px; border-radius:6px; background:#172033; color:#fff; font:13px/1.5 system-ui,sans-serif; }
        `;
    }

    function createShadowRoot(reuse = false) {
        if (reuse && uiRoot?.isConnected && uiShadow) return uiShadow;
        const host = document.createElement('div');
        host.id = reuse ? 'cx-pack-root' : 'cx-pack-overlay-root';
        document.documentElement.appendChild(host);
        const shadow = host.attachShadow({ mode: 'open' });
        const style = document.createElement('style');
        style.textContent = shadowStyles();
        shadow.appendChild(style);
        if (reuse) {
            uiRoot = host;
            uiShadow = shadow;
        }
        return shadow;
    }

    function launchUi(ctx) {
        currentContext = ctx;
        const shadow = createShadowRoot(true);
        if (shadow.querySelector('.launcher')) return;
        const launcher = document.createElement('button');
        launcher.className = 'launcher';
        launcher.textContent = '打包下载资料';
        shadow.appendChild(launcher);
        addReturnToNewButton(shadow);

        launcher.addEventListener('click', async () => {
            const panel = document.createElement('div');
            panel.className = 'panel';
            panel.innerHTML = `
                <section class="dialog" role="dialog" aria-modal="true" aria-label="选择课程资料">
                    <header class="head"><div><div class="title">课程资料打包</div><div class="sub">选择文件或文件夹，合并为一个 ZIP</div></div><button class="close" aria-label="关闭">关闭</button></header>
                    <div class="tools"><input class="search" placeholder="筛选当前目录"><button class="secondary selectAll">全选当前目录</button><button class="secondary clear">清除选择</button></div>
                    <div class="list"><div class="status">正在读取课程目录...</div></div>
                    <footer class="foot"><span class="sub selected"></span><button class="primary download" disabled>开始打包</button></footer>
                </section>`;
            shadow.appendChild(panel);
            const list = panel.querySelector('.list');
            const selectedLabel = panel.querySelector('.selected');
            const downloadButton = panel.querySelector('.download');
            const search = panel.querySelector('.search');
            const selected = new Map();
            let entries = [];
            let scanAbort = new AbortController();

            const updateSelected = () => {
                selectedLabel.textContent = `已选择 ${selected.size} 个顶层项目`;
                downloadButton.disabled = selected.size === 0;
            };
            const render = () => {
                const query = search.value.trim().toLowerCase();
                const shown = entries.filter(item => !query || item.name.toLowerCase().includes(query));
                list.innerHTML = '';
                if (!shown.length) {
                    const empty = document.createElement('div');
                    empty.className = 'status';
                    empty.textContent = entries.length ? '没有匹配的项目' : '当前目录没有可下载资料';
                    list.appendChild(empty);
                    return;
                }
                for (const item of shown) {
                    const row = document.createElement('label');
                    row.className = `row${item.isFolder ? ' folder' : ''}`;
                    row.innerHTML = `<input class="check" type="checkbox"><span class="name"></span><span class="kind"></span><span class="size"></span>`;
                    const check = row.querySelector('.check');
                    row.querySelector('.name').textContent = item.name;
                    row.querySelector('.kind').textContent = item.isFolder ? '文件夹' : (item.type || '文件').toUpperCase();
                    row.querySelector('.size').textContent = item.sizeText || (item.size ? formatBytes(item.size) : '');
                    check.checked = selected.has(item.id);
                    check.addEventListener('change', () => {
                        if (check.checked) selected.set(item.id, item);
                        else selected.delete(item.id);
                        updateSelected();
                    });
                    list.appendChild(row);
                }
            };
            search.addEventListener('input', render);
            panel.querySelector('.selectAll').addEventListener('click', () => {
                const query = search.value.trim().toLowerCase();
                entries.filter(item => !query || item.name.toLowerCase().includes(query)).forEach(item => selected.set(item.id, item));
                render();
                updateSelected();
            });
            panel.querySelector('.clear').addEventListener('click', () => {
                selected.clear();
                render();
                updateSelected();
            });
            panel.querySelector('.close').addEventListener('click', () => {
                scanAbort.abort();
                panel.remove();
            });
            downloadButton.addEventListener('click', async () => {
                downloadButton.disabled = true;
                let picker = null;
                try {
                    if (typeof window.showSaveFilePicker === 'function') picker = await window.showSaveFilePicker({
                        suggestedName: `课程资料-${new Date().toISOString().slice(0, 10)}.zip`,
                        types: [{ description: 'ZIP 压缩包', accept: { 'application/zip': ['.zip'] } }]
                    });
                } catch (error) {
                    if (error?.name === 'AbortError') {
                        downloadButton.disabled = false;
                        return;
                    }
                    warn('保存位置选择失败，将使用内存 ZIP', error);
                }
                panel.remove();
                await startPack([...selected.values()], ctx, dataListUrl(ctx), picker);
            });
            try {
                entries = (await collectCurrentDirectory(ctx, scanAbort.signal)).filter(isRepresentableItem);
                render();
            } catch (error) {
                if (scanAbort.signal.aborted) return;
                list.innerHTML = `<div class="status failures">读取目录失败：${escapeHtml(error.message)}</div>`;
            }
            updateSelected();
        });
    }

    function escapeHtml(value) {
        const node = document.createElement('span');
        node.textContent = String(value);
        return node.innerHTML;
    }

    async function startPack(topItems, ctx, directoryUrl, picker) {
        const shadow = createShadowRoot();
        const lock = document.createElement('div');
        lock.className = 'lock';
        lock.innerHTML = `<div class="lockBox"><div class="lockTitle">正在准备下载</div><div>正在扫描文件夹，请暂时不要关闭或刷新页面。</div></div>`;
        shadow.appendChild(lock);
        const abort = new AbortController();
        const onBeforeUnload = event => {
            event.preventDefault();
            event.returnValue = '下载正在进行，离开页面会中断打包。';
        };
        window.addEventListener('beforeunload', onBeforeUnload);
        const bodyWasInert = document.body?.inert || false;
        if (document.body) document.body.inert = true;
        const cleanup = () => {
            shadow.host.remove();
            if (document.body) document.body.inert = bodyWasInert;
            window.removeEventListener('beforeunload', onBeforeUnload);
        };
        let writable = null;
        try {
            const files = [];
            for (const item of topItems) {
                throwIfAborted(abort.signal);
                progressScan(lock, item.name, files.length, abort);
                if (item.isFolder) {
                    if (isLegacyCoursePage()) {
                        const nested = await collectLegacyTree(item, ctx, abort.signal, []);
                        files.push(...nested);
                    } else {
                        const folder = await collectFolder(item, { directoryUrl }, abort.signal, [], '');
                        files.push(...folder);
                    }
                } else {
                    files.push({ ...item, path: normalizeName(item.name) });
                }
            }
            if (!files.length) throw new Error('所选项目中没有可下载文件');
            const seen = new Set();
            for (const item of files) item.path = uniquePath(item.path, seen);
            for (const item of files) item.size = normalizeSize(item.size || item.sizeText);

            writable = picker ? await picker.createWritable() : null;
            const sink = writable ? new StreamSink(writable) : new MemorySink(ZIP_LIMIT);
            const zip = new ZipWriter(sink);
            const progress = max => {
                lock.innerHTML = `<div class="lockBox"><div class="lockTitle">正在下载，请保持页面开启</div><div class="progressTrack"><div class="progressBar" style="width:${Math.min(100, (max.bytesDone / Math.max(1, max.bytesTotal)) * 100)}%"></div></div><div class="progressText">${max.failed ? `已完成 ${max.current}/${max.total}，失败 ${max.failed}` : `正在处理 ${max.current}/${max.total}`}</div><div class="progressName"></div><button class="secondary cancel">取消任务</button></div>`;
                lock.querySelector('.progressName').textContent = max.name || '';
                lock.querySelector('.cancel').onclick = () => abort.abort();
            };
            const failed = await downloadToZip(files, zip, progress, abort.signal);
            await zip.finish();
            if (sink instanceof MemorySink) {
                const blob = await sink.close();
                const link = document.createElement('a');
                link.href = URL.createObjectURL(blob);
                link.download = `课程资料-${new Date().toISOString().slice(0, 10)}.zip`;
                link.click();
                setTimeout(() => URL.revokeObjectURL(link.href), 60000);
            } else {
                await sink.close();
            }
            lock.innerHTML = `<div class="lockBox"><div class="lockTitle">${failed ? '下载完成，但有失败文件' : '下载完成'}</div><div>${failed ? `共有 ${failed} 个文件失败，详情可在控制台查看。` : 'ZIP 已生成。'}</div><button class="primary done">关闭</button></div>`;
            lock.querySelector('.done').onclick = cleanup;
        } catch (error) {
            if (!abort.signal.aborted) warn('打包失败', error);
            if (writable && typeof writable.abort === 'function') {
                try { await writable.abort(error); } catch (abortError) { warn('清理未完成文件失败', abortError); }
            }
            lock.innerHTML = `<div class="lockBox"><div class="lockTitle">${abort.signal.aborted ? '任务已取消' : '打包失败'}</div><div>${escapeHtml(error.message)}</div><button class="primary done">关闭</button></div>`;
            lock.querySelector('.done').onclick = cleanup;
        }
    }

    function progressScan(lock, name, count, abort) {
        const box = lock.querySelector('.lockBox');
        box.innerHTML = `<div class="lockTitle">正在准备下载</div><div>正在扫描：${escapeHtml(name)}</div><div class="progressText">已发现 ${count} 个文件</div><button class="secondary cancel">取消任务</button>`;
        box.querySelector('.cancel').onclick = () => {
            const button = box.querySelector('.cancel');
            button.disabled = true;
            button.textContent = '正在取消...';
            abort.abort();
        };
    }

    function dataListUrl(ctx) {
        return (dataId, page = 1) => {
            const url = new URL('/mooc2-ans/coursedata/stu-datalist', 'https://mooc2-ans.chaoxing.com');
            url.searchParams.set('courseid', ctx.courseId);
            url.searchParams.set('clazzid', ctx.classId);
            url.searchParams.set('cpi', ctx.cpi);
            url.searchParams.set('ut', ctx.ut);
            url.searchParams.set('dataId', dataId || ctx.dataId || '0');
            url.searchParams.set('pages', String(page));
            return url.href;
        };
    }

    function normalizeSize(value) {
        if (typeof value === 'number' && Number.isFinite(value)) return value;
        const text = String(value || '').trim().replace(/,/g, '');
        const match = text.match(/([\d.]+)\s*(K|M|G)?B?/i);
        if (!match) return 0;
        const units = { '': 1, K: 1024, M: 1024 * 1024, G: 1024 * 1024 * 1024 };
        return Math.round(Number.parseFloat(match[1]) * units[(match[2] || '').toUpperCase()]);
    }

    function isRepresentableItem(item) {
        if (item.isFolder) return true;
        if (String(item.type || '').toLowerCase() === 'note') return false;
        return !!item.id && item.objectid !== undefined;
    }

    function bootLegacyPage() {
        const start = () => {
            warnBeforeReturnToNew();
            const ctx = contextForLegacy(document);
            if (!ctx.courseId || !ctx.classId) {
                warn('无法识别课程参数', ctx);
                return;
            }
            launchUi(ctx);
        };
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
        else start();
    }

    autoJumpToLegacy();
    watchNewDataFrame();
    installTestBridge();
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            autoJumpToLegacy();
            if (isNewCoursePage()) ensureNewPageControl();
            if (isLegacyCoursePage()) bootLegacyPage();
            else if (isNewDataFrame()) log('新版资料目录页已加载，使用旧版入口以启用打包 UI');
        }, { once: true });
    } else {
        if (isNewCoursePage()) ensureNewPageControl();
        if (isLegacyCoursePage()) bootLegacyPage();
    }
})();
