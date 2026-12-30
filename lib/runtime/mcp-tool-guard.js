/**
 * 团队会话工具规模守卫。
 *
 * 实机（gold-trading）：成员会话继承了 profile 根作用域的两个 MCP 连接
 * （chrome-devtools 32 + playwright 25 = 57 个工具），加上标准/插件工具后
 * 请求头有 153 个工具。模型服务端只保留前 128 个按字典序排列的工具，
 * 索引 131/132/146/152 的 send_message/skill/team/write 被静默截断，成员
 * 因此无法用 team 交单、也无法接收 PMO 的 send_message。
 *
 * DSH 0.3.0-rc.4 起新子会话不再接受 SubagentStartRequest.toolFilter（只保留
 * 历史 descriptor 的冷恢复路径），所以团队会话在 agent/created 的创建窗口里
 * 用同一原语 `agent.ctx.tools.restrict()` 屏蔽 MCP 工具：与 child-agent.ts
 * 的 toolFilter 实现一样，既不可见也不可执行。只作用于团队血统（PMO host 及
 * 其子会话），普通用户会话不受影响。
 *
 * 任务需要浏览器等 MCP 工具时，成员通过 `team action=mcp` 按需解除对应
 * server 的 mask（`createTeamMcpToolDisclosure`）。预算按模型请求实际上限
 * 128 个计算；放行全部 MCP 工具会超过上限时，只隐藏最低优先级的辅助工具
 * （`mcp_connector_*` 等），并在卸载后自动恢复。
 */

/** 默认屏蔽全部 MCP server 工具；可通过插件配置改成指定前缀。 */
export const DEFAULT_MCP_DENY_PREFIXES = ['mcp__'];

/** 把配置里的逗号分隔前缀解析成数组；空串表示不介入。 */
export function parseMcpDenyPrefixes(value) {
	if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean);
	return String(value ?? '').split(',').map(item => item.trim()).filter(Boolean);
}

/**
 * @param {readonly { name?: unknown }[]} definitions
 * @param {readonly string[]} prefixes
 * @returns {string[]} 需要 deny 的工具名（去重排序）
 */
export function mcpToolDenyNames(definitions, prefixes = DEFAULT_MCP_DENY_PREFIXES) {
	if (!prefixes.length) return [];
	const denied = new Set();
	for (const definition of definitions ?? []) {
		const name = definition?.name;
		if (typeof name !== 'string') continue;
		if (prefixes.some(prefix => name.startsWith(prefix))) denied.add(name);
	}
	return [...denied].sort();
}

/** 模型请求服务端只保留前 128 个工具。 */
export const TEAM_MCP_TOOL_BUDGET = 128;

/**
 * 需要给 MCP 腾空间时，按此顺序隐藏的辅助工具前缀。这些工具不是团队协作的
 * 主链路，去掉后仍能完成计划、编码、交单和验收。
 */
export const DEFAULT_MCP_TRIM_PREFIXES = [
	'mcp_connector_',
	'acp_',
	'mnemon_memory_body_',
	'mnemon_view_',
	'archive_',
];

/** 前缀之后仍不够时的具名辅助工具。 */
export const DEFAULT_MCP_TRIM_NAMES = [
	'mnemon_link',
	'mnemon_forget',
	'mnemon_subagent_result',
	'mnemon_status',
	'plugin_manager',
	'cordis_inspect',
];

/**
 * 从当前已可见的非 MCP 工具里选出最低优先级的隐藏候选，顺序稳定。
 * @param {Iterable<string>} names
 * @returns {string[]}
 */
export function orderMcpTrimCandidates(names) {
	const present = new Set(names);
	const sorted = [...present].sort();
	const ordered = [];
	const seen = new Set();
	const add = name => {
		if (present.has(name) && !seen.has(name)) {
			seen.add(name);
			ordered.push(name);
		}
	};
	for (const prefix of DEFAULT_MCP_TRIM_PREFIXES) {
		for (const name of sorted) if (name.startsWith(prefix)) add(name);
	}
	for (const name of DEFAULT_MCP_TRIM_NAMES) add(name);
	return ordered;
}

/**
 * 取 MCP 工具所属 server 名，用于 `team action=mcp server=...`。
 * 默认 `mcp__<server>__<tool>`；也兼容自定义前缀配置。
 * @param {string} name
 * @param {readonly string[]} [prefixes]
 * @returns {string | null}
 */
export function mcpServerName(name, prefixes = DEFAULT_MCP_DENY_PREFIXES) {
	if (typeof name !== 'string') return null;
	const matched = prefixes.find(prefix => name.startsWith(prefix));
	if (matched === undefined) return null;
	const rest = name.startsWith('mcp__') ? name.slice('mcp__'.length) : name.slice(matched.length);
	const separator = rest.indexOf('__');
	if (separator > 0) return rest.slice(0, separator);
	const fallback = matched.replace(/^mcp__/, '').replace(/__+$/, '');
	return fallback || rest || name;
}

function groupMcpTools(names, prefixes) {
	const servers = new Map();
	for (const name of names) {
		const server = mcpServerName(name, prefixes) ?? 'mcp';
		const tools = servers.get(server) ?? [];
		tools.push(name);
		servers.set(server, tools);
	}
	for (const tools of servers.values()) tools.sort();
	return servers;
}

function listDefinitions(scopedTools, fallbackTools, agent) {
	for (const service of [scopedTools, fallbackTools]) {
		if (typeof service?.getAll !== 'function') continue;
		for (const args of [[agent], []]) {
			try {
				return Array.from(service.getAll(...args));
			} catch { /* try the next shape / service */ }
		}
	}
	return [];
}

function failure(code, message, details) {
	return { ok: false, error: { code, message, ...(details === undefined ? {} : { details }) } };
}

function parseServerNames(value) {
	if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean);
	if (typeof value === 'string') return value.split(',').map(item => item.trim()).filter(Boolean);
	return [];
}

function parseToolSelectors(value) {
	if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean);
	if (typeof value === 'string') return value.split(',').map(item => item.trim()).filter(Boolean);
	return [];
}

/**
 * 团队会话的 MCP 工具按需披露控制器。
 *
 * attach() 在团队会话创建时先隐藏 MCP 工具；handle() 由 `team action=mcp`
 * 调用，按 server 或工具名解除 mask，并保持可见工具总数不超过预算。
 *
 * @param {object} [options]
 * @param {{ append?: (row: object) => void }} [options.diag]
 * @param {number} [options.budget]
 * @param {readonly string[]} [options.trimPrefixes]
 * @param {readonly string[]} [options.trimNames]
 */
export function createTeamMcpToolDisclosure({ diag, budget = TEAM_MCP_TOOL_BUDGET, trimPrefixes = DEFAULT_MCP_TRIM_PREFIXES, trimNames = DEFAULT_MCP_TRIM_NAMES } = {}) {
	const states = new Map();

	function orderedTrimCandidates(names) {
		const present = new Set(names);
		const sorted = [...present].sort();
		const ordered = [];
		const seen = new Set();
		const add = name => {
			if (present.has(name) && !seen.has(name)) {
				seen.add(name);
				ordered.push(name);
			}
		};
		for (const prefix of trimPrefixes) for (const name of sorted) if (name.startsWith(prefix)) add(name);
		for (const name of trimNames) add(name);
		return ordered;
	}

	function applyMask(state) {
		const deny = [...new Set([
			...state.allMcp.filter(name => !state.loaded.has(name)),
			...state.trimmed,
		])].sort();
		const previous = state.mask;
		if (!deny.length) {
			state.mask = null;
			try { previous?.(); } catch { /* old scope already released */ }
			return;
		}
		// Restrictions intersect: add the new mask before lifting the old one,
		// so a concurrent reader can only see fewer tools, never a transient leak.
		let next;
		try {
			next = state.scopedTools.restrict({ deny });
		} catch (error) {
			diag?.append?.({ ev: 'team.mcp.tools.mask.fail', sessionId: state.agent.id ?? null, message: error?.message ?? String(error) });
			return;
		}
		state.mask = next;
		try { previous?.(); } catch { /* old scope already released */ }
	}

	function attach(agent, { isTeam, denyPrefixes = DEFAULT_MCP_DENY_PREFIXES, fallbackTools } = {}) {
		if (!isTeam || typeof agent?.id !== 'string' || !agent.id) return false;
		if (states.has(agent.id)) return false;
		const scopedTools = agent.ctx?.tools;
		if (typeof scopedTools?.restrict !== 'function') return false;
		const definitions = listDefinitions(scopedTools, fallbackTools, agent);
		const allMcp = mcpToolDenyNames(definitions, denyPrefixes);
		const state = {
			agent,
			scopedTools,
			rootTools: fallbackTools,
			denyPrefixes,
			allMcp,
			allMcpSet: new Set(allMcp),
			servers: groupMcpTools(allMcp, denyPrefixes),
			loaded: new Set(),
			trimmed: new Set(),
			mask: null,
		};
		states.set(agent.id, state);
		applyMask(state);
		if (allMcp.length) {
			diag?.append?.({ ev: 'team.mcp.tools.hidden', sessionId: agent.id, count: allMcp.length, prefixes: denyPrefixes });
		}
		return true;
	}

	function visibleDefinitions(state) {
		return listDefinitions(state.scopedTools, state.rootTools, state.agent);
	}

	function resolveServer(state, requested) {
		if (state.servers.has(requested)) return requested;
		const lower = requested.toLowerCase();
		for (const name of state.servers.keys()) if (name.toLowerCase() === lower) return name;
		return null;
	}

	function serverCatalog(state) {
		return [...state.servers.entries()]
			.map(([name, tools]) => ({ name, count: tools.length, tools }))
			.sort((a, b) => a.name.localeCompare(b.name));
	}

	function listing(state) {
		return {
			ok: true,
			servers: serverCatalog(state),
			loaded: [...state.loaded].sort(),
			loadedCount: state.loaded.size,
			trimmed: [...state.trimmed].sort(),
			visible: visibleDefinitions(state).length,
			budget,
			message: '用 team action=mcp server=<name> 加载；server="*" 加载全部；mcpTools 只加载子集；unload=true 卸载。下一步生效。',
		};
	}

	function handle(state, args) {
		const requestedServers = parseServerNames(args?.server ?? args?.servers);
		const selectors = parseToolSelectors(args?.mcpTools ?? args?.tools);
		const unload = args?.unload === true;
		if (!requestedServers.length && !selectors.length && !unload) return listing(state);

		const serverNames = [];
		for (const requested of requestedServers) {
			if (requested === '*' || requested.toLowerCase() === 'all') {
				serverNames.push(...state.servers.keys());
				continue;
			}
			const resolved = resolveServer(state, requested);
			if (resolved === null) {
				return failure('E_MCP_SERVER', `没有可用的 MCP server "${requested}"。`, { servers: [...state.servers.keys()].sort() });
			}
			serverNames.push(resolved);
		}
		const uniqueServers = [...new Set(serverNames)];
		const searchServers = uniqueServers.length ? uniqueServers : [...state.servers.keys()];
		const universe = searchServers.flatMap(name => state.servers.get(name) ?? []);
		const selected = [];
		for (const selector of selectors) {
			const matches = universe.filter(name => name === selector || name.endsWith(`__${selector}`));
			if (!matches.length) {
				return failure('E_MCP_TOOL', `在 ${searchServers.join(', ') || '当前 MCP 工具'} 中没有找到 "${selector}"。`, { tools: universe.slice(0, 80) });
			}
			for (const match of matches) if (!selected.includes(match)) selected.push(match);
		}

		let target;
		if (selectors.length) target = selected;
		else if (uniqueServers.length) target = uniqueServers.flatMap(name => state.servers.get(name) ?? []);
		else target = [...state.loaded];
		const targetSet = new Set(target);

		const nextLoaded = unload
			? new Set([...state.loaded].filter(name => !targetSet.has(name)))
			: new Set([...state.loaded, ...target]);

		const visibleNow = visibleDefinitions(state);
		const visibleNames = new Set(visibleNow.map(definition => definition.name));
		const visibleNonMcp = [...visibleNames].filter(name => !state.allMcpSet.has(name));
		const pool = new Set([...visibleNonMcp, ...state.trimmed]);
		const candidates = orderedTrimCandidates(pool);
		const baseNonMcp = visibleNonMcp.length + state.trimmed.size;
		const neededTrim = Math.max(0, baseNonMcp + nextLoaded.size - budget);
		if (neededTrim > candidates.length) {
			return failure('E_MCP_BUDGET', `工具预算不足：加载后需要 ${baseNonMcp + nextLoaded.size} 个工具，上限 ${budget}，最多只能再腾出 ${candidates.length} 个位置。请先卸载部分 MCP 工具或用 mcpTools 只加载子集。`, {
				visible: visibleNow.length,
				loaded: state.loaded.size,
				requested: nextLoaded.size,
				budget,
				trimmable: candidates.length,
			});
		}
		const nextTrimmed = new Set(candidates.slice(0, neededTrim));

		const changed = nextLoaded.size !== state.loaded.size
			|| [...nextLoaded].some(name => !state.loaded.has(name))
			|| [...state.loaded].some(name => !nextLoaded.has(name))
			|| nextTrimmed.size !== state.trimmed.size
			|| [...nextTrimmed].some(name => !state.trimmed.has(name));
		state.loaded = nextLoaded;
		state.trimmed = nextTrimmed;
		if (changed) applyMask(state);
		const visible = visibleDefinitions(state).length;
		diag?.append?.({
			ev: changed ? 'team.mcp.tools.updated' : 'team.mcp.tools.unchanged',
			sessionId: state.agent.id ?? null,
			unload,
			server: uniqueServers.join(',') || null,
			loaded: state.loaded.size,
			trimmed: state.trimmed.size,
			visible,
		});
		return {
			ok: true,
			loaded: [...state.loaded].sort(),
			loadedCount: state.loaded.size,
			trimmed: [...state.trimmed].sort(),
			trimmedCount: state.trimmed.size,
			visible,
			budget,
			changed,
			message: changed
				? (unload
					? `已卸载 MCP 工具，当前加载 ${state.loaded.size} 个；下一步生效。可见工具 ${visible}/${budget}。`
					: `已加载 MCP 工具，当前加载 ${state.loaded.size} 个；下一步生效。可见工具 ${visible}/${budget}${state.trimmed.size ? `；为保持上限暂隐藏 ${state.trimmed.size} 个低优先级工具。` : '。'}`)
				: `工具没有变化；当前加载 ${state.loaded.size} 个，可见工具 ${visible}/${budget}。`,
		};
	}

	function handleRequest(sessionId, args) {
		const state = states.get(sessionId);
		if (state === undefined) return failure('E_MCP_UNAVAILABLE', 'MCP 工具按需加载未启用，或当前会话不是团队成员。');
		try {
			return handle(state, args ?? {});
		} catch (error) {
			diag?.append?.({ ev: 'team.mcp.tools.handle.fail', sessionId, message: error?.message ?? String(error) });
			return failure('E_MCP_TOOL', error?.message ?? String(error));
		}
	}

	function forget(sessionId) {
		const state = states.get(sessionId);
		if (state === undefined) return;
		states.delete(sessionId);
		const mask = state.mask;
		state.mask = null;
		try { mask?.(); } catch { /* agent scope already released */ }
	}

	return {
		attach,
		handle: handleRequest,
		forget,
		has: sessionId => states.has(sessionId),
		dispose() {
			for (const sessionId of [...states.keys()]) forget(sessionId);
		},
	};
}

/**
 * 在 agent/created 创建窗口里给团队会话加属性级工具限制（不可见且不可执行）。
 * @param {object} options
 * @param {object} options.tools 根 `ctx.tools` 服务（兜底枚举工具）
 * @param {Function} options.on 生命周期订阅
 * @param {{ list?: () => object[] }} [options.agents] 插件重载时已存在的 agent
 * @param {(agent: object) => boolean} options.isTeamSession 团队会话判断
 * @param {readonly string[]} [options.denyPrefixes]
 * @param {{ append?: (row: object) => void }} [options.diag]
 * @param {ReturnType<typeof createTeamMcpToolDisclosure>} [options.disclosure] 供 `team action=mcp` 共用的控制器
 * @returns {() => void} disposer
 */
export function registerTeamMcpToolGuard({ tools, on, agents, isTeamSession, denyPrefixes = DEFAULT_MCP_DENY_PREFIXES, diag, disclosure }) {
	if (typeof on !== 'function' || typeof isTeamSession !== 'function' || !denyPrefixes.length) return () => {};
	const controller = disclosure ?? createTeamMcpToolDisclosure({ diag });
	const restrict = ({ agent }) => {
		try {
			if (!agent) return;
			controller.attach(agent, { isTeam: isTeamSession(agent), denyPrefixes, fallbackTools: tools });
		} catch (error) {
			diag?.append?.({ ev: 'team.mcp.tools.hide.fail', sessionId: agent?.id ?? null, message: error?.message ?? String(error) });
		}
	};
	const removeCreated = on('agent/created', restrict);
	const removeDisposed = on('agent/disposed', ({ agent }) => {
		if (typeof agent?.id === 'string') controller.forget(agent.id);
	});
	for (const agent of agents?.list?.() ?? []) restrict({ agent });
	return () => {
		removeCreated?.();
		removeDisposed?.();
		controller.dispose();
	};
}
