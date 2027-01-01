import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

/**
 * 主对话里「行内代码写的项目文件路径」变成可点链接：插件包装宿主持有的
 * chatFileMentions 服务（ui-deliverables 提供），未命中的 token 按路径形状兜底。
 * 这里用与浏览器相同的入口加载 client.js 并验证包装后的行为。
 */
async function mount(service) {
	const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
	let definition;
	const sandbox = {
		window: { __ModuleLoader__: { load(value) { definition = value; } } },
		document: { createElement() { return { dataset: {}, textContent: '', remove() {} }; }, head: { append() {} } },
		console: { log() {}, error() {} },
		fetch: async () => { throw new Error('not used'); },
	};
	vm.runInNewContext(source, sandbox, { filename: 'client.js' });
	class Component {}
	const React = {
		createElement() { return { type: 'stub' }; },
		Component,
		useState: (value) => [value, () => {}],
		useEffect: () => {},
	};
	const mod = definition.factory((specifier) => specifier === 'react' ? React : {});
	const cleanups = [];
	const ctx = {
		effect(fn) { const dispose = fn(); if (typeof dispose === 'function') cleanups.push(dispose); },
		locale: {
			register() {},
			bind: () => (key) => key === 'fileMentionOpen' ? 'open {name}' : key,
		},
		slots: { inject(name, install) { install(); }, register() { return () => {}; } },
		inject(deps, callback) {
			assert.deepEqual([...deps], ['chatFileMentions']);
			const scope = {
				chatFileMentions: service,
				get(name) { return name === 'chatFileMentions' ? service : undefined; },
				effect(fn) { const dispose = fn(); cleanups.push(dispose); },
			};
			callback(scope);
		},
	};
	mod.apply(ctx);
	return { service, cleanups };
}

test('行内代码里的项目文件路径变成可点链接，点击交给宿主 openFile', async () => {
	const hostOpened = [];
	const hostMention = { open() { hostOpened.push(true); }, label: 'host', title: 'report.md' };
	const host = {
		forClosing() {
			return { resolve: (value) => value === 'report.md' ? hostMention : undefined };
		},
	};
	const { service } = await mount(host);
	const opened = [];
	const mentions = service.forClosing({
		turn: {}, seq: 3,
		openFile: (path, options) => { opened.push(options === undefined ? [path] : [path, options.line]); },
	}, 'session-1', (path) => ({ tabIndex: 0, 'data-trigger': path }));

	const ours = mentions.resolve('docs/reports/live.md');
	assert.ok(ours, '路径 token 必须解析为链接');
	assert.equal(ours.title, 'docs/reports/live.md');
	assert.equal(ours.label, 'open docs/reports/live.md');
	assert.deepEqual(ours.contextMenuProps, { tabIndex: 0, 'data-trigger': 'docs/reports/live.md' });
	ours.open();
	assert.deepEqual(opened, [['docs/reports/live.md']]);

	assert.equal(mentions.resolve('report.md'), hostMention, '宿主已识别的交付物仍用宿主解析结果');
	assert.equal(mentions.resolve('report.md').label, 'host');
	hostMention.open();
	assert.deepEqual(hostOpened, [true]);
});

test('像路径的行内代码都能链接，普通代码词、表达式和 URL 保持惰性', async () => {
	const { service } = await mount({ forClosing: () => undefined });
	const mentions = service.forClosing({ turn: {}, seq: 1, openFile() {} }, 'session-1');
	for (const token of ['live.rs', '.gitignore', '.env.local', 'Makefile', 'config.json', './scripts/build', '/tmp/notes.txt', 'src/cli/main.rs']) {
		assert.ok(mentions.resolve(token), token);
	}
	for (const token of [
		'state', 'transcribing', 'cargo test --workspace', 'ggml_metal_rsets_free', 'live_factory: None',
		'v0.4.216', 'ctx.locale.bind', '.at-window', 'readme', 'foo.bar()', 'src/', 'docs/',
		'https://example.com/a.md', 'file:///tmp/a.md', 'dsh-resource://file/session/s/a.ts', 'mailto:a@b.c',
		'src/app.ts?rev=2', '', 'a\\b?c',
	]) {
		assert.equal(mentions.resolve(token), undefined, token);
	}
	assert.equal(Object.hasOwn(mentions.resolve('src/app.ts'), 'contextMenuProps'), false, '没有 trigger props 时不带菜单属性');
});

test('行号后缀与宿主 parseFileLink 同语法，点击时带 line 打开', async () => {
	const { service } = await mount({ forClosing: () => undefined });
	const calls = [];
	const openFile = (path, options) => { calls.push(options === undefined ? { path } : { path, line: options.line }); };
	const mentions = service.forClosing({ turn: {}, seq: 1, openFile }, 'session-1');
	for (const [token, expected, title] of [
		['src/app.ts:24', { path: 'src/app.ts', line: 24 }, 'src/app.ts:24'],
		['src/app.ts:24:5', { path: 'src/app.ts', line: 24 }, 'src/app.ts:24'],
		['src/app.ts:24-30', { path: 'src/app.ts', line: 24 }, 'src/app.ts:24'],
		['src/app.ts#L24', { path: 'src/app.ts', line: 24 }, 'src/app.ts:24'],
		['src/app.ts#L24-L30', { path: 'src/app.ts', line: 24 }, 'src/app.ts:24'],
	]) {
		const hit = mentions.resolve(token);
		assert.ok(hit, token);
		assert.equal(hit.title, title, token);
		hit.open();
		assert.deepEqual(calls.at(-1), expected, token);
	}
	for (const token of ['src/app.ts:0', 'src/app.ts#L0', 'src/app.ts:9-3']) {
		const hit = mentions.resolve(token);
		assert.ok(hit, token);
		assert.equal(hit.title, 'src/app.ts', `${token} 非法行号只打开文件`);
		hit.open();
		assert.deepEqual(calls.at(-1), { path: 'src/app.ts' }, token);
	}
});

test('宿主返回 undefined 时插件仍提供解析器，卸载时还原宿主方法', async () => {
	const host = { forClosing() { return undefined; } };
	const hostForClosing = host.forClosing;
	const { service, cleanups } = await mount(host);
	assert.notEqual(service.forClosing, hostForClosing);
	const mentions = service.forClosing({ turn: {}, seq: 1, openFile() {} }, 'session-1');
	assert.equal(typeof mentions.resolve, 'function', '没有交付物的回合也要有解析器');
	assert.equal(mentions.resolve('state'), undefined);
	assert.ok(mentions.resolve('src/app.ts'));
	for (const dispose of cleanups) dispose();
	assert.equal(service.forClosing, hostForClosing, '清理后恢复原方法');
});
