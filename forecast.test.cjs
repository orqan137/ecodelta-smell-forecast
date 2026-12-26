const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');

const page = readFileSync(join(__dirname, 'index.html'), 'utf8');
const script = page.slice(page.indexOf('const HOME ='), page.indexOf('barChart(document.'));
const key = 'ecodelta-odor-test-reports';
const existing = JSON.stringify([{t:'2026-11-01T00:00', k:'saved', lat:35, lon:129, wd:300, ws:1}]);

const heading = page.match(/id="fcHead">([^<]*)</)[1];
function app(search = '', data = {}) {
  const storage = new Map([[key, existing]]);
  const kind = {dataset: {k:'test'}};
  const ctx = vm.createContext({
    localStorage: {getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v)},
    URLSearchParams, location: {search},
    fetch: async () => ({ok: true, json: async () => ({hourly: data})}),
    fcHead: {textContent: heading},
    document: {
      getElementById: id => (ctx[id] ??= {}),
      querySelector: selector => selector === '.kind.sel' ? kind : (ctx[selector] ??= {}),
      querySelectorAll: () => [kind],
    },
  });
  const run = code => vm.runInContext(code, ctx);
  run(script);
  run(`
    nowKey = () => '2026-11-02T00:00';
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

function leaflet() {
  const layer = () => ({addTo(){return this}});
  return {
    map: () => ({fitBounds(){}, on(){}, removeLayer(){}}),
    divIcon: () => ({}), tileLayer: layer, polygon: layer,
    circleMarker: layer, marker: layer, polyline: layer,
  };
}

test('reports, ranking and source table work even when the map fails', async () => {
  for (const mode of ['normal', 'missing', 'initialization', 'drawing']) {
    const {ctx, run} = app('', weather());
    if (mode !== 'missing') ctx.L = leaflet();
    if (mode === 'initialization') ctx.L.map = () => {throw new Error('Map unavailable')};
    if (mode === 'drawing') ctx.L.polyline = () => {throw new Error('Layer unavailable')};
    await run('load()');
    assert.equal(run('Boolean(map)'), mode === 'normal');
    assert.match(ctx.nowHead.innerHTML, /<span/);
    assert.equal(ctx['#srcTable tbody'].innerHTML.match(/<tr>/g).length, 4);
    assert.equal(ctx.repBtn.disabled, false);
    ctx.repTime.value = weather().time[1];
    ctx.repBtn.onclick();
    assert.equal(run('getR().length'), 2);
    assert.match(ctx.repLog.innerHTML, /test/);
    assert.match(ctx.rank.innerHTML, /test/);
    ctx.repClear.onclick();
    assert.equal(run('getR().length'), 0);
    assert.equal(ctx.repLog.innerHTML, '');
    assert.equal(ctx.pubTable.innerHTML, '');
  }
});

test('one bad stored report cannot break current conditions, ranking, or valid reports', async () => {
  const {run, storage, ctx} = app('', weather());
  ctx.L = leaflet();
  const [good] = JSON.parse(existing);
  const invalid = [null, {}, ...[
    {t: 2}, {t: '2026-02-31T15:00'}, {k: null}, {k: '<b>bad</b>'}, {lat: 93},
    {lon: -200}, {ws: '1'}, {ws: -4}, {wd: null}, {wd: 370}, {sample: true},
  ].map(fields => ({...good, ...fields}))];
  const original = JSON.stringify([good, ...invalid]);
  storage.set(key, original);
  await run('load()');
  assert.equal(run('JSON.stringify(getR())'), existing);
  assert.match(ctx.repLog.innerHTML, /saved/);
  assert.equal(storage.get(key), original);
});

function calmForecast() {
  return {
    time: Array.from({length:48}, (_, i) => new Date(Date.UTC(2026, 10, 2, i)).toISOString().slice(0, 16)),
    wind_speed_10m: Array(48).fill(3), wind_direction_10m: Array(48).fill(90),
    boundary_layer_height: Array(48).fill(500),
  };
}

test('only complete forecast windows can support an all-clear', async () => {
  for (const gap of [null, 10, 40, 'duplicate']) {
    const data = calmForecast();
    if (gap === 'duplicate') data.time[10] = data.time[11];
    else if (gap !== null) data.wind_speed_10m[gap] = null;
    const {run, ctx} = app('', data);
    ctx.L = leaflet();
    await run('load()');
    assert.equal(Boolean(ctx.nowTip.hidden), gap === 10 || gap === 'duplicate');
    assert.equal(ctx.fcHead.textContent === heading, gap !== null);
    assert.equal(Boolean(ctx.planNote.textContent), gap === null);
    assert.equal(Boolean(ctx.hours.innerHTML), gap === null);
  }
});

test('partial windows still show confirmed warnings', async () => {
  const {run, ctx} = app('', weather());
  await run('load()');
  assert.match(ctx.hours.innerHTML, /class="badge l2"/);
  assert.ok(ctx.nowTip.innerHTML);
  assert.ok(!ctx.nowTip.hidden);
});
