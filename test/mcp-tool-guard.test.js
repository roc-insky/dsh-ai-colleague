import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_MCP_DENY_PREFIXES, mcpToolDenyNames, parseMcpDenyPrefixes, registerTeamMcpToolGuard } from '../lib/runtime/mcp-tool-guard.js';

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
