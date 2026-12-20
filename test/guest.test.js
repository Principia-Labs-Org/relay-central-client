import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { guest } from '../src/guest.js';

test('HelloCrew public command presents only guest actions', () => {
  const cli = arg => spawnSync(process.execPath, ['bin/hellocrew.js', arg], {encoding:'utf8'});
  assert.match(cli('--help').stdout, /hellocrew add/);
  assert.equal(cli('login').status, 1);
});

test('only a single official store URL or prompt is accepted', async () => {
  for (const url of ['invalid', 'http://central.hellocrew.ai', 'https://other.example',
    'https://central.hellocrew.ai@other.example', 'https://central.hellocrew.ai/../foo',
    'https://central.hellocrew.ai/pickup/a/agent#override', 'https://a https://b']) {
    await assert.rejects(guest(['inspect', url + '/pickup/shop/agent']), /official/);
  }
  await assert.rejects(guest(['add', 'https://central.hellocrew.ai/pickup/shop/agent']), /publication ID/);
});

test('Codex approval pins one publication and only its two credential-free operations', async t => {
  let status = 200, calls = 0, response;
  const id = randomUUID(), other = randomUUID();
  const entries = new Map();
  function host(command, key, separator, executable, ...args) {
    if (command === 'list') return JSON.stringify([...entries.values()]);
    if (command === 'remove') return entries.delete(key);
    assert.equal(command, 'add');
    assert.equal(separator, '--');
    assert.equal(key, 'hellocrew');
    entries.set(key, { name: key, enabled: true, transport: { command: executable, args } });
  }
  const server = createServer(async (req, res) => {
    calls++;
    assert.equal(req.headers.authorization, undefined);
    assert.equal(req.headers.cookie, undefined);
    res.writeHead(status, { 'Content-Type': 'application/json', Location: '/forbidden' });
    if (req.url.endsWith('/prepare')) {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const { store, ...expected } = order;
      assert.equal(req.url, '/api/guest/pickup/' + store + '/prepare');
      assert.deepEqual(JSON.parse(raw), expected);
      return res.end(JSON.stringify(response));
    }
    assert.match(req.url, /^\/api\/guest\/pickup\/(first|second)\/catalog$/);
    const first = req.url.includes('first');
    const slug = first ? 'first' : 'second';
    res.end(JSON.stringify({ name: 'Market', address: slug,
      publication_id: first ? id : other, menu_url: base + '/pickup/' + slug,
      prepare_url: base + '/api/guest/pickup/' + slug + '/prepare' }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const a = base + '/pickup/first/agent', b = base + '/pickup/second/agent';
  const run = (...args) => guest(args, host);
  const data = await run('inspect', 'Check ' + a + ' first');
  assert.equal(data.publication_id, id);
  assert.equal(entries.size, 0);
  await assert.rejects(run('add', a, other), /changed/);
  const entry = await run('add', a, id);
  assert.deepEqual(await run('add', a, id), entry);
  const second = await run('add', b, other);
  assert.equal(entries.size, 1);
  assert.equal(entry.key, second.key);
  await assert.rejects(run('add', 'https://try.hellocrew.ai/pickup/third/agent', id), /separate profile/);
  assert.notEqual(entry.store, second.store);
  await assert.rejects(run('remove', a, other), /changed/);
  await assert.rejects(run('add', a, id, b, other), /one store/);
  const saved = entries.get(entry.key);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StdioClientTransport({ ...saved.transport,
    env: { CENTRAL_ORIGIN: base, CENTRAL_TOKEN: 'no-staff-authority' } }));
  t.after(() => client.close());
  const tools = (await client.listTools()).tools;
  assert.deepEqual(tools.map(tool => tool.name), data.permissions);
  assert.deepEqual(tools[0].inputSchema.properties.store.enum, ['first', 'second']);
  assert.ok(tools[0].description.includes('Market'));
  const call = async (name, args, fail = false) => {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(!!result.isError, fail);
    if (!fail) return JSON.parse(result.content[0].text);
  };
  await call('read_menu', {}, true);
  assert.equal((await call('read_menu', { store: 'first' })).publication_id, id);
  assert.equal((await call('read_menu', { store: 'second' })).publication_id, other);
  const order = { store: 'first', publication_id: id, revision: 1, catalog_revision: 2, items: [{ id: 'rice', quantity: 2 }] };
  const before = calls;
  await call('staffMe', {}, true);
  await call('read_menu', { store: b }, true);
  await call('prepare_pickup', { ...order, store: 'second' }, true);
  for (const bad of [{ publication_id: other }, { customer: {} }, { items: [] }, { items: null },
    { items: [{ ...order.items[0], price: 0 }] }, { items: [{ id: 'x', quantity: -1 }] },
    { revision: '1' }, { catalog_revision: null }]) await call('prepare_pickup', { ...order, ...bad }, true);
  assert.equal(calls, before);
  response = { saved: false, status: 'awaiting_customer', action_url: data.menu_url + '#basket=abc.def' };
  assert.deepEqual(await call('prepare_pickup', order), { ...response, store: 'first' });
  for (const url of [b + '#basket=abc.def', data.menu_url + '#basket=!']) {
    response.action_url = url;
    await call('prepare_pickup', order, true);
  }
  response = { saved: false, status: 'closed' };
  assert.deepEqual(await call('prepare_pickup', order), { ...response, store: 'first' });
  status = 429;
  await assert.rejects(run('inspect', a), /minute/);
  status = 302;
  await assert.rejects(run('inspect', a));
  status = 404;
  await call('read_menu', { store: 'first' }, true);
  assert.match((await client.listTools()).tools[0].description, /unavailable/);
  entries.set(entry.key, { name: entry.key, transport: { command: 'unrelated' } });
  await assert.rejects(run('remove', a, id), /in use/);
  entries.set(entry.key, saved);
  assert.equal((await run('remove', a, id)).removed, true);
  assert.equal((await run('remove', a, id)).removed, false);
  assert.deepEqual([...entries.keys()], [second.key]);
  assert.deepEqual(entries.get(second.key).transport.args.slice(2), [b, other]);
  assert.equal((await run('remove', b, other)).removed, true);
  assert.equal(entries.size, 0);
});

test('estimates pin the location and keep the draft off the network', async t => {
  const id = randomUUID(), other = randomUUID(), stamp = 'a'.repeat(24);
  let status = 200, calls = 0, saved;
  const host = (op, key, _, command, ...args) => {
    if (op === 'list') return JSON.stringify(saved ? [saved] : []);
    if (op === 'remove') saved = undefined;
    else saved = { name: key, enabled: true, transport: { command, args } };
  };
  const server = createServer((req, res) => {
    calls++;
    assert.equal(req.method, 'GET');
    assert.equal(req.headers.authorization, undefined);
    assert.equal(req.headers.cookie, undefined);
    const slug = req.url.split('/')[4];
    assert.ok(['east','west'].includes(slug));
    assert.equal(req.url, '/api/guest/estimate/'+slug+'/'+stamp);
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(card(slug)));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  function card(slug) {
    const url = 'http://127.0.0.1:'+server.address().port+'/estimate/'+slug+'/'+stamp+'/agent';
    return { url, name:'Painters', address:slug+' street', web_slug:slug,
      publication_id:slug==='east' ? id : other, prompt:'Ask Painters at '+slug+' street.\n'+url };
  }
  const a = card('east'), b = card('west');
  const run = (...args) => guest(args,host);
  assert.deepEqual((await run('inspect',a.prompt)).permissions,['draft_estimate']);
  await assert.rejects(run('inspect',a.prompt.replace('east street','west street')), /changed/);
  await assert.rejects(run('add',a.url,other), /changed/);
  assert.equal(saved,undefined);
  const first = await run('add',a.url,id);
  assert.deepEqual(await run('add',a.prompt,id),first);
  const second = await run('add',b.url,other);
  const client = new Client({ name:'test',version:'1' });
  await client.connect(new StdioClientTransport({ ...saved.transport,env:{ CENTRAL_TOKEN:'forbidden' } }));
  t.after(() => client.close());
  const tools = (await client.listTools()).tools;
  assert.deepEqual(tools.map(tool => tool.name),['draft_estimate']);
  assert.match(tools[0].description,/east street/);
  const draft = { store:first.store, publication_id:id, address:a.address, draft:'Paint walls & doors?' };
  const call = (args, name='draft_estimate') => client.callTool({name,arguments:{...draft,...args}});
  for (const name of ['read_menu','prepare_pickup','submit_request','send','staffMe'])
    assert.equal((await call({},name)).isError,true);
  for (const args of [{store:second.store},{publication_id:other},{address:b.address},{draft:' '},
    {draft:'x'.repeat(501)},{draft:42},{send:true},{price:22},{url:b.url}])
    assert.equal((await call(args)).isError,true);
  const count = calls;
  const result = JSON.parse((await call({})).content[0].text);
  assert.equal(calls,count+1);
  assert.equal(result.saved,false);
  assert.equal(result.status,'draft');
  assert.equal(result.action_url,a.url+'#draft='+stamp+'.'+encodeURIComponent(draft.draft));
  status=404;
  assert.equal((await call({})).isError,true);
  assert.equal((await run('remove',a.url,id)).removed,true);
  assert.equal((await run('remove',b.url,other)).removed,true);
  assert.equal(saved,undefined);
});
