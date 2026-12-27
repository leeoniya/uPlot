import { it } from 'node:test';
import assert from 'node:assert/strict';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';
import { DateZoned, floorSOP, PERIOD_YEAR } from '../src/fmtDate.js';
import { timeAxisStamps, timeAxisVals } from '../src/opts.js';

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

it('uses the first changed calendar field and remembers all six when tzDate reuses a Date', () => {
	const date = new Date();
	const stamps = timeAxisStamps([[1, 'base', 'Y', 'M', 'D', 'h', 'm', 's', 0]], uPlot.fmtDate);
	const values = timeAxisVals(ts => {
		date.setTime(ts);
		return date;
	}, stamps);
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

it('passes a zoned date and the original splits to emphasis with built-in and custom time labels', async t => {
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
		assert.equal(calls, 3);
		assert.deepEqual(seen, [[xs[0], 23], [xs[1], 0], [xs[2], 1]]);
		assert.deepEqual(u.axes[0]._marks, [false, true, false]);
	}
});

it('preserves sub-millisecond splits for emphasis when a label filter edits its input', async t => {
	const xs = [3600, 7200.0001, 10800];
	const seen = [];
	const u = new uPlot({
		width: 500, height: 300, dom: { uplot: false },
		tzDate: ts => uPlot.tzDate(ts * 1000, 'UTC'),
		axes: [{
			splits: () => xs.slice(), values: '{HH}',
			filter(self, splits) { splits[1] = null; return splits; },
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
	assert.deepEqual(u.axes[0]._marks, [false, true, false]);
});

it('keeps the first date for context but only emphasizes real rollovers with show: true', async t => {
	const midnight = Date.UTC(2024, 0, 3);
	const xs = [midnight - 3600000, midnight, midnight + 3600000];
	const date = new Date();
	let splits = xs;
	const u = new uPlot({
		width: 500, height: 300, ms: 1, dom: { uplot: false },
		tzDate: ts => { date.setTime(ts); return uPlot.tzDate(date, 'UTC'); },
		axes: [{ incrs: [3600000], splits: () => splits, emph: { show: true, font: 'bold 12px serif' } }],
		series: [{}, {}],
	}, [xs, [1, 2, 3]], document.body);
	t.after(() => u.destroy());
	await Promise.resolve();
	assert.match(u.axes[0]._values[0], /\n1\/2\/24$/);
	assert.deepEqual(u.axes[0]._marks, [false, true, false]);

	splits = xs.slice(1);
	u.redraw(false, true);
	await Promise.resolve();
	assert.deepEqual(u.axes[0]._marks, [true, false]);
});

it('checks the first split against the configured rollover unit in the chart time zone', () => {
	const zone = 'Asia/Kathmandu';
	const start = Date.UTC(2024, 0, 1) - (5 * 60 + 45) * 60000;
	const units = [31 * 86400000, 86400000, 3600000, 60000, 1000, 1];
	for (const [i, offset] of units.entries()) {
		const row = [1, 'base', null, null, null, null, null, null, 0];
		row[i + 2] = 'context';
		let calls = 0;
		const values = timeAxisVals(ts => { calls++; return uPlot.tzDate(ts, zone); }, timeAxisStamps([row], uPlot.fmtDate));
		for (const [split, expected] of [[start, true], [start + offset, false]]) {
			const xs = [split];
			let marked;
			const labels = values(null, xs, 0, 0, 1, xs, (date, idx, splits, rollover) => { marked = !!rollover; });
			assert.deepEqual(labels, ['context']);
			assert.equal(marked, expected, `stamp column ${i + 2} at ${split}`);
		}
		assert.equal(calls, 2);
	}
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
