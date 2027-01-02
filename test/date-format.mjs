import { it } from 'node:test';
import assert from 'node:assert/strict';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';
import { DateZoned, floorSOP, PERIOD_YEAR } from '../src/fmtDate.js';
import { timeAxisMarkMs, timeAxisStamps, timeAxisVals } from '../src/opts.js';

it('formats all 24 hours on a 12-hour clock without masking an invalid date', () => {
	const stamp = uPlot.fmtDate('{h}:{mm}{aa}');
	for (let h = 0; h < 24; h++)
		assert.equal(stamp(new Date(2024, 0, 1, h, 5)), `${h % 12 || 12}:05${h < 12 ? 'am' : 'pm'}`);
	assert.equal(uPlot.fmtDate('{h}')(new Date(NaN)), 'NaN');
});

it('formats padded and unpadded fields, adjacent tokens, and custom calendar names', () => {
	const stamp = uPlot.fmtDate('{WWWW} {WWW}, {MMMM} {MMM} {M}/{D}/{YY} {H}:{m}:{s}.{fff} {AA}/{a}');
	const morning = new Date(2024, 0, 7, 3, 4, 5, 6);
	assert.equal(stamp(morning), 'Sunday Sun, January Jan 1/7/24 3:4:5.006 AM/a');
	assert.equal(stamp(new Date(2024, 10, 30, 12, 45, 56, 78)), 'Saturday Sat, November Nov 11/30/24 12:45:56.078 PM/p');
	const names = {WWWW: ['dimanche'], WWW: ['dim.'], MMMM: ['janvier'], MMM: ['janv.']};
	const local = uPlot.fmtDate('{WWWW} ({WWW}) {DD} {MMMM} ({MMM}) {HH}{mm}{ss}', names);
	assert.equal(local(morning), 'dimanche (dim.) 07 janvier (janv.) 030405');
	assert.equal(uPlot.fmtDate('{WWW} {MMM}')(morning), 'Sun Jan');
});

it('uses the zoned weekday after crossing midnight on each day of the week', () => {
	const stamp = uPlot.fmtDate('{WWW} {YYYY}-{MM}-{DD} {HH}:{mm}:{ss}.{fff}');
	const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
	for (let day = 0; day < days.length; day++) {
		const date = new DateZoned(Date.UTC(2024, 0, 6 + day, 18, 30, 12, 345));
		date.setTimeZone('Asia/Kathmandu');
		assert.equal(date.getTimezoneOffset(), -345);
		assert.equal(date.getDay(), day);
		assert.equal(stamp(date), `${days[day]} 2024-01-${String(7 + day).padStart(2, '0')} 00:15:12.345`);
	}
});

it('keeps local clock seconds when historical GMT offsets include seconds', () => {
	const date = new DateZoned('1850-06-01T00:00:00.123Z');
	const stamp = uPlot.fmtDate('{WWW} {YYYY}-{MM}-{DD} {HH}:{mm}:{ss}.{fff}');
	date.setTimeZone('Europe/Berlin');
	assert.equal(stamp(date), 'Sat 1850-06-01 00:53:28.123');
	assert.equal(date.getTimezoneOffset(), -53);
	date.setTimeZone('America/New_York');
	assert.equal(stamp(date), 'Fri 1850-05-31 19:03:58.123');
	assert.equal(date.getTimezoneOffset(), 296);
});

it('copies a zoned date independently and switches between regional, GMT, and UTC getters', () => {
	const date = new DateZoned('2024-01-01T01:02:03.456Z');
	const stamp = uPlot.fmtDate('{WWW} {YYYY}-{MM}-{DD} {HH}:{mm}:{ss}.{fff}');
	date.setTimeZone('America/New_York');
	const copy = new DateZoned(date);
	date.setTimeZone('Europe/London');
	assert.equal(stamp(date), 'Mon 2024-01-01 01:02:03.456');
	assert.equal(date.getTimezoneOffset(), 0);
	assert.equal(copy.tz, 'America/New_York');
	assert.equal(copy.getTimezoneOffset(), 300);
	assert.equal(stamp(copy), 'Sun 2023-12-31 20:02:03.456');
	assert.equal(copy.getTime(), date.getTime());

	copy.setTimeZone('Etc/UTC');
	const utc = new DateZoned(copy);
	assert.equal(utc.getTimezoneOffset(), 0);
	assert.equal(stamp(utc), 'Mon 2024-01-01 01:02:03.456');
	utc.setTimeZone('America/New_York');
	assert.equal(stamp(utc), 'Sun 2023-12-31 20:02:03.456');
});

it('preserves date identity unless an explicit local zone must restore native getters', () => {
	const local = new Intl.DateTimeFormat().resolvedOptions().timeZone;
	const native = new Date('2024-07-01T02:03:04.005Z');
	const date = new DateZoned(native);
	const stamp = uPlot.fmtDate('{WWW} {YYYY}-{MM}-{DD} {HH}:{mm}:{ss}.{fff}');
	assert.equal(stamp(date), stamp(native));
	assert.equal(date.getTimezoneOffset(), native.getTimezoneOffset());
	assert.equal(uPlot.tzDate(native, local), native);
	date.setTimeZone(local === 'UTC' ? 'Asia/Tokyo' : 'UTC');
	assert.equal(uPlot.tzDate(date), date);
	const restored = uPlot.tzDate(date, local);
	assert.equal(restored.constructor, Date);
	assert.equal(restored.getTime(), native.getTime());
	assert.equal(stamp(restored), stamp(native));
});

it('floors March dates to the start of the UTC year across leap-century boundaries', () => {
	for (const year of [1900, 2000, 2023, 2024, 2100]) {
		const date = new DateZoned(Date.UTC(year, 2, 1, 12, 34));
		date.setTimeZone('UTC');
		assert.equal(floorSOP(date, PERIOD_YEAR).getTime(), Date.UTC(year, 0, 1), String(year));
	}
});

it('uses the first changed calendar field for each time stamp', () => {
	const stamps = timeAxisStamps([[1, 'base', 'Y', 'M', 'D', 'h', 'm', 's', 0]], uPlot.fmtDate);
	const values = timeAxisVals(ts => new Date(ts), stamps);
	const start = new Date(2024, 0, 1).getTime();
	const ticks = [start - 1, start, start + 1, start + 1000, start + 60000, start + 3600000,
		new Date(2024, 0, 2).getTime(), new Date(2024, 1, 1).getTime()];
	assert.deepEqual(values(null, ticks, 0, 0, 1), ['Y', 'Y', 'base', 's', 'm', 'h', 'D', 'M']);
	assert.deepEqual(values(null, [start], 0, 0, 1), ['Y']);
});

it('applies custom time stamps at year boundaries and passes the chosen interval to the axis label', async t => {
	const midnight = Date.UTC(2024, 0, 1) / 1000;
	const xs = [midnight - 60, midnight, midnight + 60];
	const u = new uPlot({
		width: 500, height: 300, dom: { uplot: false },
		tzDate: ts => uPlot.tzDate(ts * 1000, 'UTC'),
		axes: [{
			incrs: [60], splits: () => xs,
			values: [[60, '{HH}:{mm}', ' {YYYY}']],
			label: (self, i, incr) => `${self.axes[i].scale} in ${incr}s intervals`,
		}],
		series: [{}, {}],
	}, [xs, [1, 2, 3]], document.body);
	t.after(() => u.destroy());
	await Promise.resolve();
	assert.deepEqual(u.axes[0]._values, ['23:59 2023', '00:00 2024', '00:01']);
	const labels = u.ctx.log.filter(([op]) => op == 'fillText').flatMap(([, ...calls]) => calls.map(([text]) => text));
	assert.ok(labels.includes('x in 60s intervals'));
});

it('appends rollover text without reading past a short time stamp row', () => {
	const short = new Proxy([1, 'base', 'Y'], {
		get(row, key) {
			assert.notEqual(key, '8', 'the mode is outside the row');
			return row[key];
		},
	});
	const stamps = timeAxisStamps([short, [1, 'base', 'Y', null, null, null, null, null, 1]], uPlot.fmtDate);
	assert.deepEqual(stamps.map(row => row[2](new Date(0))), ['baseY', 'baseY']);
});

it('classifies original time splits before filtering and formatting labels', async t => {
	const midnight = Date.UTC(2024, 0, 1) / 1000;
	const xs = [midnight - 3600, midnight, midnight + 3600];
	for (const values of [undefined, '{HH}:{mm}', [[3600, '{HH}', '{YYYY}']], () => ['a', 'b', 'c']]) {
		const seen = [];
		let calls = 0;
		const u = new uPlot({
			width: 500, height: 300, dom: { uplot: false }, legend: { show: false },
			tzDate: ts => { calls++; return uPlot.tzDate(ts * 1000, 'UTC'); },
			axes: [{
				incrs: [3600], splits: xs, values,
				filter(self, splits) {
					assert.equal(calls, xs.length);
					assert.deepEqual(self.axes[0]._emphs, [false, true, false]);
					return splits;
				},
				emph: { font: 'bold 12px serif', show(self, date, i, splits) {
					assert.equal(i, seen.length);
					assert.equal(splits, self.axes[0]._splits);
					seen.push([splits[i], date.getHours()]);
					return date.getHours() === 0;
				} },
			}, { show: false }],
			series: [{}, {}],
		}, [xs, [1, 2, 3]], document.body);
		t.after(() => u.destroy());
		await Promise.resolve();
		assert.deepEqual(seen, [[xs[0], 23], [xs[1], 0], [xs[2], 1]]);
	}
});

it('skips time split generation on a Y pan and a resize at the same cadence', async t => {
	const start = Date.UTC(2025, 0, 13, 15) / 1000;
	let dates = 0;
	const u = new uPlot({
		width: 1000, height: 400, dom: { uplot: false }, legend: { show: false }, cursor: { show: false },
		tzDate: ts => { dates++; return uPlot.tzDate(ts * 1000, 'America/New_York'); },
		axes: [{ emph: { show: true } }, { size: 50 }],
		series: [{}, {}],
	}, [[start, start + 86400], [0, 100]], document.body);
	t.after(() => u.destroy());
	await Promise.resolve();
	const axis = u.axes[0];
	const { _splits, _values, _emphs, _found } = axis;
	assert.ok(dates > 0 && _emphs);
	dates = 0;
	u.setRange('y', 1, 101);
	await Promise.resolve();
	assert.equal(axis._splits, _splits);
	u.setSize({ width: 1001, height: 400 });
	await Promise.resolve();
	assert.notEqual(axis._found[1], _found[1]);
	assert.equal(axis._splits, _splits);
	assert.equal(axis._values, _values);
	assert.equal(axis._emphs, _emphs);
	assert.equal(dates, 0);

	u.setSize({ width: 400, height: 400 });
	await Promise.resolve();
	assert.notEqual(axis._found[0], _found[0]);
	assert.notDeepEqual(axis._splits, _splits);
	assert.ok(dates > 0);
});

it('reuses time values and emphasis until the splits or increment change or the caller forces a refresh', async t => {
	const xs = [0, 3600, 7200];
	let ticks = xs, incr = 3600;
	let dates = 0, marks = 0, formats = 0;
	const u = new uPlot({
		width: 500, height: 300, dom: { uplot: false }, legend: { show: false },
		tzDate: ts => { dates++; return uPlot.tzDate(ts * 1000, 'Asia/Kathmandu'); },
		axes: [{
			incrs: () => [incr], splits: () => ticks.slice(),
			emph: { show(self, date) { marks++; return date.getHours() === 6; } },
			values(self, splits, i, space, step) { formats++; return splits.map(v => String(v / step)); },
		}, { show: false }],
		series: [{}, {}],
	}, [xs, [1, 2, 3]], document.body);
	t.after(() => u.destroy());
	await Promise.resolve();
	const axis = u.axes[0], values = axis._values, flags = axis._emphs;
	assert.deepEqual([dates, marks, formats], [3, 3, 1]);
	const spacing = axis._found[1];
	u.setSize({ width: 510, height: 300 });
	await Promise.resolve();
	assert.notEqual(axis._found[1], spacing);
	assert.equal(axis._values, values);
	assert.equal(axis._emphs, flags);
	assert.deepEqual([dates, marks, formats], [3, 3, 1]);

	ticks = [0, 5400, 7200];
	u.setRange('x', -100, 7300);
	await Promise.resolve();
	assert.deepEqual(axis._values, ['0', '1.5', '2']);
	assert.equal(axis._emphs, null);
	assert.deepEqual([dates, marks, formats], [6, 6, 2]);

	incr = 1800;
	u.setRange('x', -200, 7400);
	await Promise.resolve();
	assert.deepEqual(axis._values, ['0', '3', '4']);
	assert.deepEqual([dates, marks, formats], [9, 9, 3]);

	u.setSize({ width: 520, height: 300 });
	u.redraw(false, true);
	await Promise.resolve();
	assert.deepEqual([dates, marks, formats], [12, 12, 4]);
});

it('evaluates emphasis on sub-millisecond splits before label filtering', async t => {
	const xs = [3600, 7200.0001, 10800];
	const seen = [];
	const u = new uPlot({
		width: 500, height: 300, dom: { uplot: false },
		tzDate: ts => uPlot.tzDate(ts * 1000, 'UTC'),
		axes: [{
			splits: () => xs, values: '{HH}',
			filter: (self, splits) => splits.map((v, i) => i == 1 ? null : v),
			emph: { stroke: 'blue', show(self, date, i, splits) {
				seen.push([splits[i], date.getHours()]);
				return splits[i] === xs[1];
			} },
		}],
		series: [{}, {}],
	}, [xs, [1, 2, 3]], document.body);
	t.after(() => u.destroy());
	await Promise.resolve();
	assert.deepEqual(seen, [[3600, 1], [7200.0001, 2], [10800, 3]]);
	assert.deepEqual(u.axes[0]._values, ['01', null, '03']);
	assert.deepEqual(u.axes[0]._splits, xs);
	assert.deepEqual(u.axes[0]._emphs, [false, true, false]);
});

it('selects the next larger calendar unit for automatic emphasis', () => {
	const day = 86400000;
	for (const [incr, boundary] of [
		[250,      new Date(2024, 2, 2, 3, 4, 5)],
		[15000,    new Date(2024, 2, 2, 3, 4)],
		[15*60000, new Date(2024, 2, 2, 3)],
		[6*3600e3, new Date(2024, 2, 2)],
		[day,      new Date(2024, 2, 1)],
		[30*day,   new Date(2024, 0, 1)],
	]) {
		assert.equal(timeAxisMarkMs(boundary, incr), true);
		assert.equal(timeAxisMarkMs(new Date(+boundary + incr), incr), false);
	}
	assert.equal(timeAxisMarkMs(new Date(2024, 0, 1), 365 * day), false);
});

it('emphasizes midnight on six-hour ticks even when it becomes the first tick', async t => {
	const midnight = Date.UTC(2024, 0, 3);
	const step = 6 * 3600000;
	const xs = [midnight - step, midnight, midnight + step];
	let splits = xs;
	const u = new uPlot({
		width: 500, height: 300, ms: 1, dom: { uplot: false },
		tzDate: ts => uPlot.tzDate(ts, 'UTC'),
		axes: [{ incrs: [step], splits: () => splits, emph: { show: true, font: 'bold 12px serif' } }],
		series: [{}, {}],
	}, [xs, [1, 2, 3]], document.body);
	t.after(() => u.destroy());
	await Promise.resolve();
	assert.match(u.axes[0]._values[0], /\n1\/2\/24$/);
	assert.deepEqual(u.axes[0]._emphs, [false, true, false]);

	splits = xs.slice(1);
	u.redraw(false, true);
	await Promise.resolve();
	assert.deepEqual(u.axes[0]._emphs, [true, false]);

	splits = xs.map(ts => ts + 3600000);
	u.redraw(false, true);
	await Promise.resolve();
	assert.match(u.axes[0]._values[1], /\n1\/3$/);
	assert.equal(u.axes[0]._emphs, null);
});

it('emphasizes the local first of the month on daily ticks regardless of the formatter', async t => {
	const day = 86400;
	const start = Date.parse('2024-01-31T00:00:00+05:45') / 1000;
	const xs = [start, start + day, start + 2 * day];
	for (const values of [undefined, '{D}', [[day, '{D}', ' {YYYY}']], (u, splits) => splits.map(String)]) {
		const u = new uPlot({
			width: 500, height: 300, dom: { uplot: false }, legend: { show: false },
			tzDate: ts => uPlot.tzDate(ts * 1000, 'Asia/Kathmandu'),
			axes: [{ incrs: [day], splits: xs, values, emph: { show: true } }, { show: false }],
			series: [{}, {}],
		}, [xs, [1, 2, 3]], document.body);
		t.after(() => u.destroy());
		await Promise.resolve();
		assert.deepEqual(u.axes[0]._emphs, [false, true, false]);
	}
});

it('keeps year context without emphasizing a weekly tick that skips January 1', async t => {
	const day = 86400;
	const min = Date.UTC(2024, 11, 29) / 1000;
	const max = min + 21 * day;
	const u = new uPlot({
		width: 500, height: 300, dom: { uplot: false },
		tzDate: ts => uPlot.tzDate(ts * 1000, 'UTC'),
		axes: [{ incrs: [7 * day], emph: { show: true } }],
		series: [{}, {}],
	}, [[min, max], [1, 2]], document.body);
	t.after(() => u.destroy());
	await Promise.resolve();
	const axis = u.axes[0];
	assert.equal(axis._values[1], '1/5\n2025');
	assert.equal(axis._emphs, null);

	u.setScale('x', { min: min + day, max: max + day });
	await Promise.resolve();
	assert.equal(axis._values[0], '1/5\n2025');
	assert.equal(axis._emphs, null);
});

it('compiles a static time-axis template once with the chart formatter', async () => {
	let axisCompiles = 0;
	const u = new uPlot({
		width: 500, height: 300,
		cursor: { show: false },
		fmtDate: tpl => {
			if (tpl == 'axis') axisCompiles++;
			return d => `${tpl}:${d.getTime()}`;
		},
		axes: [{ values: 'axis', splits: () => [1, 2] }],
		series: [{ value: 'legend' }, {}],
	}, [[1, 2], [10, 20]], document.body);
	try {
		await Promise.resolve();
		assert.deepEqual(u.axes[0]._values, ['axis:1000', 'axis:2000']);
		u.setLegend({ idx: 1 });
		assert.equal(u.legend.values[0]._, 'legend:2000');
		u.redraw(false, true);
		await Promise.resolve();
		assert.equal(axisCompiles, 1);
	}
	finally { u.destroy(); }
});
