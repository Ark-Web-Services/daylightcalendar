'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { validateSchedule, normalizeRecurrence, nextDueDate } = require('./chore-schedule');

async function main() {
  assert.equal(nextDueDate('2026-10-30', { frequency: 'weekdays' }, '2026-10-30'), '2026-11-02');
  assert.equal(nextDueDate('2026-10-01', { frequency: 'weekly' }, '2026-10-30'), '2026-11-05');
  assert.equal(nextDueDate('2026-11-01', { frequency: 'daily' }, '2026-10-30'), '2026-11-02', 'Early completion preserves the schedule');
  assert.equal(nextDueDate('2026-03-08', { frequency: 'daily' }, '2026-03-08'), '2026-03-09');
  assert.equal(nextDueDate('2028-01-31', { frequency: 'monthly', dayOfMonth: 31 }, '2028-01-31'), '2028-02-29');
  assert.equal(nextDueDate('2028-02-29', { frequency: 'monthly', dayOfMonth: 31 }, '2028-02-29'), '2028-03-31');
  assert.equal(validateSchedule('2026-02-30', null), 'Choose a valid due date');
  assert.ok(validateSchedule(null, { frequency: 'daily' }));
  assert.ok(validateSchedule('2026-10-30', { frequency: 'invalid' }));
  assert.deepEqual(normalizeRecurrence({ frequency: 'monthly' }, '2026-10-31'), { frequency: 'monthly', dayOfMonth: 31 });

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'daylight-chore-schedules-'));
  const now = new Date();
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(now);
  const seed = {
    mock_dishes: {
      dueDate: '2026-01-01', recurrence: { frequency: 'daily' }, nextDueDate: today, lastStatus: 'completed',
      subtasks: [{ id: 'plates', text: 'Put away plates', checked: true, position: 0 }]
    },
    mock_dog: {
      assignedProfileIds: ['u_riley'], starValue: 3, dueDate: '2026-01-01',
      recurrence: { frequency: 'daily' }, nextDueDate: today, lastStatus: 'completed',
      subtasks: [{ id: 'food', text: 'Fill the bowl', checked: true, position: 0 }]
    }
  };
  fs.writeFileSync(path.join(dataDir, 'chore_meta.json'), JSON.stringify(seed));
  const portProbe = net.createServer();
  await new Promise(resolve => portProbe.listen(0, '127.0.0.1', resolve));
  const port = portProbe.address().port;
  await new Promise(resolve => portProbe.close(resolve));
  const child = spawn(process.execPath, ['index.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, STANDALONE_DEV: 'true', PORT: String(port), DAYLIGHT_DATA_DIR: dataDir, TZ: 'America/New_York' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let logs = '';
  child.stdout.on('data', data => { logs += data; });
  child.stderr.on('data', data => { logs += data; });
  const request = async (route, method = 'GET', body, expected = 200) => {
    const response = await fetch(`http://127.0.0.1:${port}/api/${route}`, {
      method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {})
    });
    const result = await response.json();
    assert.equal(response.status, expected, JSON.stringify(result));
    return result;
  };
  try {
    let ready = false;
    for (let i = 0; i < 100; i++) {
      try { await request('chores'); ready = true; break; } catch { await new Promise(resolve => setTimeout(resolve, 100)); }
    }
    assert.ok(ready, logs);
    let chores = await request('chores');
    const dog = chores.items.find(item => item.uid === 'mock_dog');
    assert.equal(dog.status, 'needs_action', 'Due recurring chores reopen after startup');
    assert.equal(dog.dueDate, today);
    assert.equal(dog.subtasks[0].checked, false);
    const dishes = chores.items.find(item => item.uid === 'mock_dishes');
    assert.equal(dishes.dueDate, today, 'Recovers an interrupted HA reset');
    assert.equal(dishes.subtasks[0].checked, false);
    assert.equal((await request('stars')).entries.length, 0, 'Reopening does not award stars');
    await request('chores/mock_dog', 'PATCH', { status: 'completed' });
    chores = await request('chores');
    assert.equal(chores.items.find(item => item.uid === 'mock_dog').nextDueDate, nextDueDate(today, { frequency: 'daily' }, today));
    await Promise.all(Array.from({ length: 5 }, () => request('chores')));
    assert.equal((await request('stars')).entries.length, 1, 'Concurrent refreshes award once per completion');
    assert.equal(chores.items.find(item => item.uid === 'mock_dog').status, 'completed', 'Stays Done until next due date');
    await request('chores/mock_dog', 'PATCH', { status: 'needs_action' });
    await request('chores/mock_dog', 'PATCH', { status: 'completed' });
    assert.equal((await request('stars')).entries.length, 1, 'Undo and redo do not award the same scheduled occurrence twice');
    const added = await request('chores', 'POST', { item: 'Water plants', dueDate: today, recurrence: { frequency: 'weekly' }, assignedProfileIds: ['u_riley'], starValue: 2 });
    assert.equal((await request('chores')).items.find(item => item.uid === added.uid).recurrence.frequency, 'weekly');
    await request(`chores/${added.uid}/schedule`, 'PUT', { dueDate: '2026-12-31', recurrence: { frequency: 'monthly' } });
    await request(`chores/${added.uid}/meta`, 'PUT', { assignedProfileIds: ['u_riley'], starValue: 4 });
    assert.equal((await request('chores')).items.find(item => item.uid === added.uid).dueDate, '2026-12-31', 'Other metadata updates preserve schedules');
    await request(`chores/${added.uid}/meta`, 'PUT', { assignedProfileIds: ['u_riley'], dueDate: null }, 400);
    assert.equal((await request('chores')).items.find(item => item.uid === added.uid).recurrence.dayOfMonth, 31);
    await request(`chores/${added.uid}/schedule`, 'PUT', { dueDate: '2026-12-31', recurrence: null });
    assert.equal((await request('chores')).items.find(item => item.uid === added.uid).recurrence, null);
    await request('chores', 'POST', { item: 'Invalid', dueDate: '2026-02-30' }, 400);
    await request('chores', 'POST', { item: 'Missing date', recurrence: { frequency: 'daily' } }, 400);
    await request(`chores/${added.uid}/schedule`, 'PUT', { dueDate: today, recurrence: { frequency: 'yearly' } }, 400);
    await request('chores/missing/schedule', 'PUT', { dueDate: today }, 404);
    await request('chores/mock_dog/schedule', 'PUT', { dueDate: today, recurrence: null });
    assert.equal((await request('chores')).items.find(item => item.uid === 'mock_dog').nextDueDate, null);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'chore_meta.json')))[added.uid].dueDate, '2026-12-31', 'Schedules persist');
    console.log('Chore schedule checks passed (calendar math, startup recovery, resets, awards, concurrency, create/edit/stop, validation).');
  } finally {
    child.kill('SIGTERM');
    await new Promise(resolve => child.once('exit', resolve));
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
