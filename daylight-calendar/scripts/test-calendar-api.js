'use strict';

// Provider and HTTP regressions without household credentials or external calls.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const vm = require('node:vm');
const { spawn } = require('node:child_process');
const { once } = require('node:events');

async function checkCalDAV() {
  let fail = '';
  const client = {
    fetchCalendars: async () => {
      if (fail === 'account') throw new Error('unavailable');
      return [{ displayName: 'Family', url: '/family' }];
    },
    fetchCalendarObjects: async () => {
      if (fail === 'calendar') throw new Error('unavailable');
      return [];
    }
  };
  const serviceModule = { exports: {} };
  const script = path.join(__dirname, 'caldav-service.js');
  const fakeRequire = name => name === 'tsdav' ? { createDAVClient: async () => client }
    : name === 'fs' ? {
      existsSync: () => true,
      readFileSync: () => JSON.stringify({ test: { id: 'test', appleId: 'test@example.invalid' } })
    } : require(name);
  vm.runInNewContext(fs.readFileSync(script, 'utf8'), {
    require: fakeRequire, module: serviceModule, __dirname,
    process: { env: {} }, console: { log() {}, warn() {}, error() {} }
  }, { filename: script });
  const range = { start: new Date('2026-10-26'), end: new Date('2026-11-02') };
  assert.equal((await serviceModule.exports.fetchAllEvents(range, { strict: true })).length, 0);
  for (fail of ['account', 'calendar']) {
    await assert.rejects(serviceModule.exports.fetchAllEvents(range, { strict: true }), /could not update/);
    assert.equal((await serviceModule.exports.fetchAllEvents(range)).length, 0, 'Legacy consumers may request partial results');
  }
  console.log('PASS CalDAV distinguishes provider failures from a successful empty range');
}

async function main() {
  await checkCalDAV();
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'daylight-calendar-api-'));
  const options = path.join(temp, 'options.json');
  const stateFile = path.join(temp, 'provider-state.json');
  fs.writeFileSync(options, JSON.stringify({ show_weather: false, calendar_entity_id: 'calendar.test' }));
  const setState = state => fs.writeFileSync(stateFile, JSON.stringify(state));
  setState({});
  const preload = path.join(temp, 'preload.cjs');
  fs.writeFileSync(preload, `
    const fs = require('node:fs');
    const state = () => JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, 'utf8'));
    require.cache[${JSON.stringify(require.resolve('axios'))}] = { exports: async ({ url }) => {
      const settings = state();
      if (url.includes('/calendars/')) {
        if (settings.haFailed) throw new Error('Home Assistant unavailable');
        return { status: 200, data: settings.empty ? [] : [{ id: 'test', title: 'Dinner', start: '2026-10-26' }] };
      }
      if (url.endsWith('/states') && settings.discoveryFailed) throw new Error('Discovery unavailable');
      return { status: 200, data: [{ entity_id: 'calendar.test', attributes: { friendly_name: 'Test calendar' } }] };
    } };
    require.cache[${JSON.stringify(require.resolve('./caldav-service'))}] = { exports: {
      getAccounts: () => [],
      fetchAllEvents: async (range, options) => {
        if (!options.strict) throw new Error('Interactive calendar must request strict results');
        if (state().caldavFailed) throw new Error('CalDAV unavailable');
        return [];
      }
    } };
    require.cache[${JSON.stringify(require.resolve('./ha-websocket-client'))}] = { exports: {
      HaWebSocketClient: class { async sendCommand() { return { storage: [] }; } subscribeEvents() {} }
    } };
  `);
  const probe = net.createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const env = { ...process.env, PORT: String(port), STANDALONE_DEV: 'false', HASS_TOKEN: 'test-only',
    HASS_API_URL: 'http://test.invalid/api', DAYLIGHT_DATA_DIR: temp, DAYLIGHT_OPTIONS_PATH: options };
  delete env.SUPERVISOR_TOKEN;
  delete env.INGRESS_PORT;
  const child = spawn(process.execPath, ['--require', preload, path.resolve(__dirname, '../index.js')], { env });
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk; });
  child.stderr.on('data', chunk => { logs += chunk; });
  async function request(route = '/api/calendar?start=2026-10-26&end=2026-11-02') {
    const response = await fetch(`http://127.0.0.1:${port}${route}`);
    return { status: response.status, body: await response.json(), cache: response.headers.get('cache-control') };
  }
  try {
    const deadline = Date.now() + 10000;
    while (!logs.includes('Server running on port')) {
      if (child.exitCode !== null || Date.now() > deadline) throw new Error(`App failed to start: ${logs}`);
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    let result = await request();
    assert.equal(result.status, 200);
    assert.equal(result.body[0].title, 'Dinner');
    assert.equal(result.cache, 'no-store');
    setState({ empty: true });
    result = await request();
    assert.equal(result.status, 200);
    assert.deepEqual(result.body, []);
    console.log('PASS successful event and empty responses, with browser caching bypassed');
    for (const failure of ['haFailed', 'caldavFailed']) {
      setState({ [failure]: true });
      result = await request();
      assert.equal(result.status, 500);
      assert.match(result.body.error, /could not update/);
    }
    console.log('PASS Home Assistant and CalDAV failures return errors instead of empty or partial events');
    setState({ discoveryFailed: true });
    assert.equal((await request('/api/ha/calendars')).status, 500);
    setState({});
    assert.equal((await request('/api/ha/calendars')).status, 200);
    assert.equal((await request()).status, 200);
    console.log('PASS discovery failures are distinct from no connected calendars and recover on retry');
  } finally {
    if (child.exitCode === null) {
      const stopped = once(child, 'exit');
      child.kill();
      await stopped;
    }
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
