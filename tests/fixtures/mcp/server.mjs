/*
 * node tests/fixtures/mcp/server.mjs [--port 8792] [--era modern|legacy|2025-06-18]
 *   [--sse] [--page-size 5] [--tool-count 30] [--token dummy] [--reject-origin]
 *   [--expire] [--redirect] [--malformed] [--delay 100] [--cert cert.pem --key key.pem]
 * POST /mcp. Delay is in milliseconds. Use dummy credentials only.
 */
import http from 'node:http';
import https from 'node:https';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

export function fixture(opts = {}) {
    const modern = !opts.era || opts.era === 'modern';
    const version = modern ? '2026-07-28' : opts.era === 'legacy' ? '2025-11-25' : opts.era;
    const tools = Array.from({ length: Number(opts['tool-count'] ?? 1) }, (_, index) => ({
        name: index ? 'lookup_' + index : 'find_company', title: 'Find company',
        description: 'Find a fictional company by name.',
        inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] }
    }));
    const companies = [{ name: 'Fable Squared', town: 'York' }, { name: 'Example Loom', town: 'Bath' }];
    const info = { serverInfo: { name: 'Mock CRM', version: '1' }, capabilities: { tools: {} } };
    const sessions = new Set();
    let sequence = 0, expired = false;
    const server = opts.cert
        ? https.createServer({ cert: readFileSync(opts.cert), key: readFileSync(opts.key) })
        : http.createServer();
    return server.on('request', async (req, res) => {
        function reply(status, body = '', headers = {}) {
            res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
            res.end(body);
        }
        if (req.url !== '/mcp') return reply(404);
        if (opts['reject-origin'] && req.headers.origin) return reply(403, 'Invalid Origin');
        if (opts.token && req.headers.authorization !== 'Bearer ' + opts.token) return reply(401);
        const session = req.headers['mcp-session-id'];
        if (req.method === 'DELETE') return reply(sessions.delete(session) ? 204 : 404);
        if (req.method !== 'POST') return reply(405);
        let body = '';
        for await (const chunk of req) body += chunk;
        let rpc;
        try { rpc = JSON.parse(body); } catch { return reply(400); }
        if (opts.delay) await new Promise(resolve => setTimeout(resolve, Number(opts.delay)));
        if (opts.redirect) return reply(302, '', { Location: '/elsewhere' });
        if (opts.malformed) return reply(200, '{');
        const { method, id, params } = rpc;
        const result = value => {
            const text = JSON.stringify({ jsonrpc: '2.0', id, result: value });
            if (opts.sse) reply(200, ': ping\r\n\r\ndata: ' + text + '\r\n\r\n', { 'Content-Type': 'text/event-stream' });
            else reply(200, text);
        };
        if (modern) {
            if (req.headers['mcp-method'] !== method || req.headers['mcp-protocol-version'] !== version ||
                params?._meta?.['io.modelcontextprotocol/protocolVersion'] !== version) return reply(400);
            if (method === 'server/discover') return result({ capabilities: info.capabilities, supportedVersions: [version], _meta: { 'io.modelcontextprotocol/serverInfo': info.serverInfo } });
        } else {
            if (method === 'server/discover') return reply(400);
            if (method === 'initialize') {
                const key = 'session-' + ++sequence;
                sessions.add(key);
                res.setHeader('Mcp-Session-Id', key);
                return result({ ...info, protocolVersion: version });
            }
            if (!sessions.has(session)) return reply(404);
            if (method === 'notifications/initialized') return reply(202);
            if (opts.expire && !expired) {
                expired = true;
                sessions.delete(session);
                return reply(404);
            }
        }
        if (method === 'tools/list') {
            const start = Number(params?.cursor || 0);
            const end = start + Number(opts['page-size'] || tools.length);
            return result({ tools: tools.slice(start, end), nextCursor: end < tools.length ? String(end) : undefined });
        }
        if (method === 'tools/call' && params?.name === 'find_company') {
            const match = companies.find(item => item.name === params.arguments?.name);
            return result({ content: [{ type: 'text', text: JSON.stringify(match || null) }] });
        }
        reply(404, JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } }));
    });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const options = {};
    for (const key of ['port','era','page-size','tool-count','token','delay','cert','key']) options[key] = { type: 'string' };
    for (const key of ['sse','reject-origin','expire','redirect','malformed']) options[key] = { type: 'boolean' };
    const { values } = parseArgs({ options });
    fixture(values).listen(Number(values.port || 8792), '127.0.0.1');
}
