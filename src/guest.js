// A public store connection is independent of staff login and its discovery API.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import metadata from '../package.json' with { type: 'json' };

const origins = ['https://central.hellocrew.ai', 'https://staging.central.hellocrew.ai'];
const publication = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const unavailable = 'Store unavailable or changed. Check the original store link.';
const permissions = ['read_menu', 'prepare_pickup'];
const toolInput = properties => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false
});
const revision = { type: 'integer', minimum: 1 };
const basket = toolInput({
  revision, catalog_revision: revision,
  items: { type: 'array', minItems: 1, maxItems: 30, items: toolInput({
    id: { type: 'string', minLength: 1, maxLength: 64 },
    quantity: { type: 'integer', minimum: 1, maximum: 1000 }
  }) }
});

function store(input) {
  const matches = input.match(/https?:\/\/[^\s]+/g);
  if (matches?.length !== 1) throw new Error('Supply one official pickup link or copied prompt.');
  const url = new URL(matches[0]);
  const slug = /^\/pickup\/([a-z0-9][a-z0-9-]{1,28})\/agent$/.exec(url.pathname)?.[1];
  if (!slug || matches[0] !== url.origin + url.pathname ||
      !(origins.includes(url.origin) || /^http:\/\/127\.0\.0\.1:\d+$/.test(url.origin))) {
    throw new Error('Use the official pickup setup URL.');
  }
  const menu = url.origin + '/pickup/' + slug;
  const api = url.origin + '/api/guest/pickup/' + slug;
  return { url: url.href, menu, api };
}

async function request(url, body) {
  const response = await fetch(url, {
    redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(10000),
    ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  });
  if (response.status === 429) throw new Error('Please wait one minute.');
  if (!response.ok) throw new Error(unavailable);
  return response.json();
}

async function read(shop, id) {
  const data = await request(shop.api + '/catalog');
  if (!publication.test(data.publication_id) || (id && data.publication_id !== id) ||
      data.menu_url !== shop.menu || data.prepare_url !== shop.api + '/prepare') throw new Error(unavailable);
  return data;
}

// Only forward the fields advertised by the tool, even for a direct stdio caller.
function exact(obj, keys) {
  return obj && Object.keys(obj).length === keys.length && keys.every(key => Object.hasOwn(obj, key));
}
async function call(shop, id, name, args) {
  if (name === 'read_menu' && exact(args, [])) return read(shop, id);
  if (name !== 'prepare_pickup' || !exact(args, basket.required) ||
      !Number.isSafeInteger(args.revision) || !Number.isSafeInteger(args.catalog_revision) ||
      !Array.isArray(args.items) || !args.items.length || args.items.length > 30 ||
      !args.items.every(i => exact(i, ['id', 'quantity']) && typeof i.id === 'string' &&
        i.id.length > 0 && i.id.length <= 64 && Number.isInteger(i.quantity) && i.quantity > 0 && i.quantity <= 1000)) {
    throw new Error('Use current menu choices only.');
  }
  const value = await request(shop.api + '/prepare', { ...args, publication_id: id });
  const prefix = shop.menu + '#basket=';
  if (value.saved !== false || (value.status === 'awaiting_customer'
    ? !value.action_url?.startsWith(prefix) || !/^[\w-]+\.[\w-]+$/.test(value.action_url.slice(prefix.length))
    : value.action_url || !['closed', 'refresh_menu', 'choose_items'].includes(value.status))) {
    throw new Error(unavailable);
  }
  return value;
}

async function serve(shop, id) {
  const server = new Server({ name: 'relay-pickup', version: metadata.version }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const data = await read(shop, id);
    const label = [data.name, data.address].filter(Boolean).join(' · ');
    return { tools: [
      { name: 'read_menu', description: 'Read the public pickup menu for ' + label, inputSchema: toolInput({}) },
      { name: 'prepare_pickup', description: 'Price a basket for ' + label +
        '. Show the exact review link including its fragment. The customer verifies and orders. Nothing is saved.',
        inputSchema: basket }
    ] };
  });
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    try {
      const result = await call(shop, id, params.name, params.arguments ?? {});
      return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: error.message }] };
    }
  });
  await server.connect(new StdioServerTransport());
}

function codex(...args) {
  return execFileSync('codex', ['mcp', ...args], { encoding: 'utf8', timeout: 15000 });
}

export async function guest([action, input = '', id, ...extra], host = codex) {
  const shop = store(input);
  if (action === 'inspect' && !id) return { permissions, ...await read(shop) };
  if (!publication.test(id) || extra.length || !['mcp', 'add', 'remove'].includes(action)) {
    throw new Error('Check the store using guest inspect first. Supply its URL and publication ID.');
  }
  if (action === 'mcp') return serve(shop, id);
  const key = 'pickup-' + createHash('sha256').update(shop.url + '/' + id).digest('hex').slice(0, 16);
  const cli = fileURLToPath(new URL('../bin/relay-central.js', import.meta.url));
  const args = [cli, 'guest', 'mcp', shop.url, id];
  const existing = JSON.parse(host('list', '--json')).find(entry => entry.name === key);
  if (existing && (existing.transport.command !== process.execPath ||
      JSON.stringify(existing.transport.args) !== JSON.stringify(args))) throw new Error('Connection name in use.');
  if (action === 'remove') {
    if (existing) host('remove', key);
    return { removed: Boolean(existing), key };
  }
  const data = await read(shop, id);
  if (!existing) host('add', key, '--', process.execPath, ...args);
  return { key, name: data.name, address: data.address, permissions, enabled: existing?.enabled ?? true };
}
