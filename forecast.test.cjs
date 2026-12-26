const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');

const page = readFileSync(join(__dirname, 'index.html'), 'utf8');
const script = page.slice(page.indexOf('const HOME ='), page.indexOf('barChart(document.'));
const key = 'ecodelta-odor-test-reports';
const existing = JSON.stringify([{t:'2026-11-01T00:00', k:'saved', lat:35, lon:129, wd:300, ws:1}]);

function app(search = '', data = {}) {
  const storage = new Map([[key, existing]]);
  const ctx = vm.createContext({
    localStorage: {getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v)},
    URLSearchParams, location: {search},
    fetch: async () => ({ok: true, json: async () => ({hourly: data})}),
    document: {getElementById: id => (ctx[id] ??= {})},
  });
  const run = code => vm.runInContext(code, ctx);
  run(script);
  run(`
    nowKey = () => '2026-11-02T00:00';
    renderMap = renderRank = renderRep = () => {};
  `);
  return {run, storage, ctx};
}

function weather() {
  return {
    time: ['2026-11-01T23:00', '2026-11-02T00:00', '2026-11-02T01:00'],
    wind_speed_10m: [1, 1, 1], wind_direction_10m: [300, 300, 300],
    boundary_layer_height: [80, 80, 80],
  };
}

test('sample mode cannot overwrite or clear saved reports', async () => {
  const {run, storage} = app('?sample=1', weather());
  await run('load()');
  assert.equal(run('getR().some(r => r.sample)'), true);
  assert.equal(storage.get(key), existing);
  run('setR([])');
  assert.equal(run('getR().length'), 0);
  assert.equal(storage.get(key), existing);
});

test('normal mode still persists changes', async () => {
  const {run, storage} = app('', weather());
  await run('load()');
  assert.equal(run('getR()[0].k'), 'saved');
  run('setR([])');
  assert.equal(storage.get(key), '[]');
});

test('an incomplete current forecast must not show past observations as current', async () => {
  for (const field of ['wind_speed_10m', 'wind_direction_10m', 'boundary_layer_height']) {
    const data = weather();
    data[field][1] = null;
    await assert.rejects(app('', data).run('load()'), /current hour/i);
  }
});

test('calendar weekday uses the Seoul date in every browser timezone', () => {
  const {run} = app();
  const monday = new Intl.DateTimeFormat('ko-KR', {weekday:'short', timeZone:'Asia/Seoul'});
  assert.equal(run('wk("2026-11-02T00:00")'), monday.format(new Date('2026-11-02T00:00+09:00')));
});

test('adjacent warnings across midnight belong to separate calendar days', () => {
  const {run, ctx} = app();
  run(`W = ['2026-11-02T23:00','2026-11-03T00:00'].map(t =>
      ({t, lv:2, plv:0, hit:[SRC[0]], wd:300, ws:1})); renderFc();`);
  assert.equal(ctx.hours.innerHTML.match(/<li>/g).length, 2);
});


test('gaps in weather data do not lengthen the forecast beyond 48 hours', async () => {
  const data = weather();
  data.time[2] = '2026-11-04T00:00';
  const {run} = app('', data);
  await run('load()');
  assert.equal(run('windowHours(0,47).length'), 1);
});
