import test from 'node:test';
import assert from 'node:assert/strict';
import {
	createTeamMcpToolDisclosure,
	DEFAULT_MCP_DENY_PREFIXES,
	mcpServerName,
	mcpToolDenyNames,
	orderMcpTrimCandidates,
	parseMcpDenyPrefixes,
	registerTeamMcpToolGuard,
} from '../lib/runtime/mcp-tool-guard.js';

test('parseMcpDenyPrefixes accepts a comma-separated config and an empty opt-out', () => {
	assert.deepEqual(parseMcpDenyPrefixes('mcp__'), ['mcp__']);
	assert.deepEqual(parseMcpDenyPrefixes(' mcp__chrome-devtools__ , mcp__playwright__ '), ['mcp__chrome-devtools__', 'mcp__playwright__']);
	assert.deepEqual(parseMcpDenyPrefixes(''), []);
	assert.deepEqual(parseMcpDenyPrefixes(undefined), []);
	assert.deepEqual(DEFAULT_MCP_DENY_PREFIXES, ['mcp__']);
});

test('mcpToolDenyNames keeps only the requested MCP tool groups', () => {
	const definitions = [
		{ name: 'bash' }, { name: 'team' },
		{ name: 'mcp__chrome-devtools__click' }, { name: 'mcp__chrome-devtools__click' },
		{ name: 'mcp__playwright__browser_navigate' },
		{ name: 'mcp__other__thing' },
	];
	assert.deepEqual(mcpToolDenyNames(definitions, ['mcp__']), [
		'mcp__chrome-devtools__click', 'mcp__other__thing', 'mcp__playwright__browser_navigate',
	]);
	assert.deepEqual(mcpToolDenyNames(definitions, ['mcp__playwright__']), ['mcp__playwright__browser_navigate']);
	assert.deepEqual(mcpToolDenyNames(definitions, []), []);
});

test('team host and member sessions lose MCP tools at creation; ordinary sessions are untouched', () => {
	const listeners = new Map();
	const masks = new Map();
	const rows = [];
	const allTools = Array.from({ length: 96 }, (_, i) => ({ name: `tool_${i}` }))
		.concat(Array.from({ length: 57 }, (_, i) => ({ name: `mcp__server_${i % 2}__t${i}` })));
	const make = (id, header = {}) => ({
		id,
		session: { header },
		ctx: {
			tools: {
				getAll: () => allTools,
				restrict(filter) {
					masks.set(id, filter);
					return () => masks.delete(id);
				},
			},
		},
	});
	const host = make('session-team-host-1');
	const member = make('member-1', { parentSession: 'session-team-host-1' });
	const ordinary = make('ordinary-1');
	const existingHost = make('session-team-host-2');
	const isTeamSession = agent => String(agent.id ?? '').startsWith('session-team-host-')
		|| String(agent.session?.header?.parentSession ?? '').startsWith('session-team-host-');
	const dispose = registerTeamMcpToolGuard({
		tools: { getAll: () => allTools },
		agents: { list: () => [existingHost] },
		isTeamSession,
		on: (name, listener) => { listeners.set(name, listener); return () => listeners.delete(name); },
		diag: { append: row => rows.push(row) },
	});
	assert.ok(masks.has(existingHost.id), 'already active team agents are restricted on reload');
	assert.equal(masks.get(existingHost.id).deny.length, 57);
	listeners.get('agent/created')({ agent: host });
	listeners.get('agent/created')({ agent: member });
	listeners.get('agent/created')({ agent: ordinary });
	assert.equal(masks.get(host.id).deny.length, 57);
	assert.equal(masks.get(member.id).deny.length, 57);
	assert.equal(masks.has(ordinary.id), false);
	assert.equal(masks.get(member.id).deny.filter(name => name.startsWith('mcp__')).length, 57);
	assert.ok(rows.some(row => row.ev === 'team.mcp.tools.hidden' && row.sessionId === member.id && row.count === 57));
	listeners.get('agent/disposed')({ agent: member });
	assert.equal(masks.has(member.id), false);
	dispose();
	assert.equal(masks.size, 0);
	assert.equal(listeners.size, 0);
});

test('the MCP guard is safe when listing tools fails or no team session matches', () => {
	const listeners = new Map();
	let restricted = 0;
	const agent = {
		id: 'session-team-host-1',
		session: { header: {} },
		ctx: { tools: { getAll: () => { throw new Error('root unavailable'); }, restrict: () => { restricted++; return () => {}; } } },
	};
	const dispose = registerTeamMcpToolGuard({
		on: (name, listener) => { listeners.set(name, listener); return () => listeners.delete(name); },
		isTeamSession: () => true,
		agents: { list: () => [agent] },
	});
	assert.equal(restricted, 0, 'no tool list means nothing to deny, not a crash');
	dispose();
	assert.equal(registerTeamMcpToolGuard({ on: undefined, isTeamSession: () => true })(), undefined);
	assert.equal(registerTeamMcpToolGuard({ on: () => () => {}, isTeamSession: () => true, denyPrefixes: [] })(), undefined);
});

function fakeTeamToolSystem({ baseCount = 96 } = {}) {
	const base = [];
	for (let i = 0; i < 25; i++) base.push(`mcp_connector_tool_${i}`);
	for (let i = 0; i < 3; i++) base.push(`acp_tool_${i}`);
	for (let i = 0; i < 5; i++) base.push(`mnemon_memory_body_tool_${i}`);
	for (let i = 0; base.length < baseCount; i++) base.push(`filler_${i}`);
	const mcp = [
		...Array.from({ length: 25 }, (_, i) => `mcp__playwright__tool_${i}`),
		...Array.from({ length: 32 }, (_, i) => `mcp__chrome-devtools__tool_${i}`),
	];
	const allTools = [...base, ...mcp].map(name => ({ name }));
	const masks = new Map();
	const make = (id, header = {}) => ({
		id,
		session: { header },
		ctx: {
			tools: {
				getAll(scope) {
					const target = scope?.id ?? id;
					const filter = masks.get(target);
					const deny = new Set(filter?.deny ?? []);
					return allTools.filter(tool => !deny.has(tool.name));
				},
				restrict(filter) {
					masks.set(id, filter);
					return () => { if (masks.get(id) === filter) masks.delete(id); };
				},
			},
		},
	});
	return { base, mcp, allTools, masks, make };
}

test('mcpServerName and trim ordering stay stable across both MCP servers', () => {
	assert.equal(mcpServerName('mcp__playwright__browser_navigate'), 'playwright');
	assert.equal(mcpServerName('mcp__chrome-devtools__click'), 'chrome-devtools');
	assert.equal(mcpServerName('mcp__playwright__browser_navigate', ['mcp__playwright__']), 'playwright');
	assert.equal(mcpServerName('ordinary_tool'), null);
	const ordered = orderMcpTrimCandidates([
		'mnemon_link', 'acp_status', 'mcp_connector_status', 'mcp_connector_catalog',
		'mnemon_memory_body_create', 'bash', 'mcp__playwright__tool_0',
	]);
	assert.deepEqual(ordered, [
		'mcp_connector_catalog', 'mcp_connector_status',
		'acp_status', 'mnemon_memory_body_create', 'mnemon_link',
	]);
});

test('team members list, load and unload MCP servers on demand within the 128 tool budget', () => {
	const system = fakeTeamToolSystem();
	const listeners = new Map();
	const disclosure = createTeamMcpToolDisclosure();
	const dispose = registerTeamMcpToolGuard({
		tools: { getAll: () => system.allTools },
		on: (name, listener) => { listeners.set(name, listener); return () => listeners.delete(name); },
		agents: { list: () => [] },
		isTeamSession: agent => String(agent.id).startsWith('session-team-host-')
			|| String(agent.session?.header?.parentSession).startsWith('session-team-host-'),
		disclosure,
	});
	const member = system.make('member-1', { parentSession: 'session-team-host-1' });
	listeners.get('agent/created')({ agent: member });
	assert.equal(system.masks.get('member-1').deny.length, 57);
	assert.equal(member.ctx.tools.getAll(member).length, 96, 'all MCP tools are hidden initially');

	const listed = disclosure.handle('member-1', {});
	assert.equal(listed.ok, true);
	assert.deepEqual(listed.servers.map(server => [server.name, server.count]), [['chrome-devtools', 32], ['playwright', 25]]);
	assert.equal(listed.visible, 96);
	assert.equal(listed.loadedCount, 0);
	assert.equal(listed.budget, 128);

	const partial = disclosure.handle('member-1', { server: 'playwright', mcpTools: ['tool_0'] });
	assert.equal(partial.ok, true);
	assert.equal(partial.loadedCount, 1);
	assert.deepEqual(partial.loaded, ['mcp__playwright__tool_0']);
	assert.equal(partial.visible, 97);

	const playwright = disclosure.handle('member-1', { server: 'playwright' });
	assert.equal(playwright.ok, true);
	assert.equal(playwright.loadedCount, 25);
	assert.equal(playwright.trimmedCount, 0);
	assert.equal(playwright.visible, 121);
	assert.equal(system.masks.get('member-1').deny.length, 32, 'only chrome-devtools stays hidden');

	const both = disclosure.handle('member-1', { server: 'playwright,chrome-devtools' });
	assert.equal(both.ok, true);
	assert.equal(both.loadedCount, 57);
	assert.equal(both.trimmedCount, 25);
	assert.equal(both.visible, 128);
	assert.ok(both.trimmed.every(name => name.startsWith('mcp_connector_')));
	assert.equal(system.masks.get('member-1').deny.length, 25, 'loaded MCP tools take back the 25 connector slots');
	assert.equal(member.ctx.tools.getAll(member).filter(tool => tool.name.startsWith('mcp__')).length, 57);

	const unloaded = disclosure.handle('member-1', { server: 'playwright', unload: true });
	assert.equal(unloaded.ok, true);
	assert.equal(unloaded.loadedCount, 32);
	assert.equal(unloaded.trimmedCount, 0, 'freed slots restore low-priority tools');
	assert.equal(unloaded.visible, 128);
	assert.equal(member.ctx.tools.getAll(member).filter(tool => tool.name.startsWith('mcp_connector_')).length, 25);
	assert.equal(system.masks.get('member-1').deny.length, 25, 'only playwright is hidden again');

	const removed = disclosure.handle('member-1', { unload: true });
	assert.equal(removed.ok, true);
	assert.equal(removed.loadedCount, 0);
	assert.equal(removed.visible, 96);
	assert.equal(system.masks.get('member-1').deny.length, 57);
	dispose();
	assert.equal(system.masks.has('member-1'), false);
});

test('host loading all MCP tools trims the lowest-priority tools first and refuses when there is no room', () => {
	const hostSystem = fakeTeamToolSystem({ baseCount: 100 });
	const listeners = new Map();
	const disclosure = createTeamMcpToolDisclosure();
	const dispose = registerTeamMcpToolGuard({
		tools: { getAll: () => hostSystem.allTools },
		on: (name, listener) => { listeners.set(name, listener); return () => listeners.delete(name); },
		agents: { list: () => [] },
		isTeamSession: agent => String(agent.id).startsWith('session-team-host-'),
		disclosure,
	});
	const host = hostSystem.make('session-team-host-1');
	listeners.get('agent/created')({ agent: host });
	const both = disclosure.handle('session-team-host-1', { server: '*' });
	assert.equal(both.ok, true);
	assert.equal(both.loadedCount, 57);
	assert.equal(both.trimmedCount, 29);
	assert.equal(both.visible, 128);
	assert.deepEqual(both.trimmed.slice(0, 28), [
		...Array.from({ length: 25 }, (_, i) => `mcp_connector_tool_${i}`),
		...Array.from({ length: 3 }, (_, i) => `acp_tool_${i}`),
	].sort());
	assert.ok(both.trimmed[28].startsWith('mnemon_memory_body_'));
	dispose();

	const crowded = fakeTeamToolSystem();
	// Remove every trimmable name from the base to force a budget refusal.
	crowded.allTools.length = 0;
	for (let i = 0; i < 80; i++) crowded.allTools.push({ name: `plain_${i}` });
	for (const name of crowded.mcp) crowded.allTools.push({ name });
	const tightListeners = new Map();
	const tight = createTeamMcpToolDisclosure();
	const disposeTight = registerTeamMcpToolGuard({
		tools: { getAll: () => crowded.allTools },
		on: (name, listener) => { tightListeners.set(name, listener); return () => tightListeners.delete(name); },
		agents: { list: () => [] },
		isTeamSession: () => true,
		disclosure: tight,
	});
	const tightMember = crowded.make('member-tight');
	tightListeners.get('agent/created')({ agent: tightMember });
	const refused = tight.handle('member-tight', { server: '*' });
	assert.equal(refused.ok, false);
	assert.equal(refused.error.code, 'E_MCP_BUDGET');
	assert.equal(tightMember.ctx.tools.getAll(tightMember).length, 80, 'refused load leaves the mask untouched');
	assert.equal(tight.handle('member-tight', { server: 'unknown' }).error.code, 'E_MCP_SERVER');
	assert.equal(tight.handle('member-tight', { server: 'playwright', mcpTools: ['nope'] }).error.code, 'E_MCP_TOOL');
	assert.equal(tight.handle('ordinary-session', {}).error.code, 'E_MCP_UNAVAILABLE');
	disposeTight();
});
