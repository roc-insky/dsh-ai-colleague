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

/**
 * 在 agent/created 创建窗口里给团队会话加属性级工具限制（不可见且不可执行）。
 * @param {object} options
 * @param {object} options.tools 根 `ctx.tools` 服务（兜底枚举工具）
 * @param {Function} options.on 生命周期订阅
 * @param {{ list?: () => object[] }} [options.agents] 插件重载时已存在的 agent
 * @param {(agent: object) => boolean} options.isTeamSession 团队会话判断
 * @param {readonly string[]} [options.denyPrefixes]
 * @param {{ append?: (row: object) => void }} [options.diag]
 * @returns {() => void} disposer
 */
export function registerTeamMcpToolGuard({ tools, on, agents, isTeamSession, denyPrefixes = DEFAULT_MCP_DENY_PREFIXES, diag }) {
	if (typeof on !== 'function' || typeof isTeamSession !== 'function' || !denyPrefixes.length) return () => {};
	const masks = new Map();
	const restrict = ({ agent }) => {
		try {
			if (!agent || masks.has(agent)) return;
			if (!isTeamSession(agent)) return;
			const scopedTools = agent.ctx?.tools;
			if (typeof scopedTools?.restrict !== 'function') return;
			const deny = mcpToolDenyNames(listDefinitions(scopedTools, tools, agent), denyPrefixes);
			if (!deny.length) return;
			masks.set(agent, scopedTools.restrict({ deny }));
			diag?.append?.({ ev: 'team.mcp.tools.hidden', sessionId: agent.id ?? null, count: deny.length, prefixes: denyPrefixes });
		} catch (error) {
			diag?.append?.({ ev: 'team.mcp.tools.hide.fail', sessionId: agent?.id ?? null, message: error?.message ?? String(error) });
		}
	};
	const removeCreated = on('agent/created', restrict);
	const removeDisposed = on('agent/disposed', ({ agent }) => {
		const dispose = masks.get(agent);
		masks.delete(agent);
		try { dispose?.(); } catch { /* scope already released */ }
	});
	for (const agent of agents?.list?.() ?? []) restrict({ agent });
	return () => {
		removeCreated?.();
		removeDisposed?.();
		for (const dispose of masks.values()) {
			try { dispose?.(); } catch { /* scope already released */ }
		}
		masks.clear();
	};
}
