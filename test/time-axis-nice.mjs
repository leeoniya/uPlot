import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import '../scripts/instrument.mjs';
import { timeAxisSplitsMs, timeAxisSplitsS } from '../src/opts.js';
import { DateZoned, fmtDate } from '../src/fmtDate.js';
import uPlot from '../src/uPlot.js';

const hour = 3600e3;
const day = 24 * hour;
const flags = [
	{ dst: false, first: false },
	{ dst: false, first: true },
	{ dst: true, first: false },
	{ dst: true, first: true },
];
const monthCases = [
	{
		days: 2, min: '2024-01-27', max: '2024-02-05',
		regular: ['Jan27', 'Jan29', 'Jan31', 'Feb2', 'Feb4'],
		first: ['Jan27', 'Jan29', 'Feb1', 'Feb3', 'Feb5'],
	},
	{
		days: 3, min: '2024-01-25', max: '2024-02-07',
		regular: ['Jan25', 'Jan28', 'Jan31', 'Feb3', 'Feb6'],
		first: ['Jan25', 'Jan28', 'Feb1', 'Feb4', 'Feb7'],
	},
];
const transitions = [
	{ name: 'spring', min: '2024-03-10T00:00:00-06:00', max: '2024-03-11T00:00:00-05:00', hours: 23, gap: 5 },
	{ name: 'fall', min: '2024-11-03T00:00:00-05:00', max: '2024-11-04T00:00:00-06:00', hours: 25, gap: 7 },
];
const monthDay = fmtDate('{MMM}{D}');
const clock = fmtDate('{HH}:{mm}:{ss}');
const calendarDate = fmtDate('{YYYY}-{MM}-{DD}');
const differences = values => values.slice(1).map((value, i) => value - values[i]);

for (const ms of [1, 1e-3]) {
	describe(`time axis nice (ms=${ms})`, () => {
		const timestamp = iso => Date.parse(iso) * ms;
		const zoned = zone => ts => {
			const date = new DateZoned(ts / ms);
			date.setTimeZone(zone);
			return date;
		};
		const utc = zoned('UTC');
		const chicago = zoned('America/Chicago');
		const generator = ms == 1 ? timeAxisSplitsMs : timeAxisSplitsS;
		const splits = (tzDate, min, max, incr, nice) => generator(tzDate)({
			// Opposite flags on axis 0 catch accidental use of the wrong axis.
			axes: [{ nice: { dst: !nice.dst, first: !nice.first } }, { nice }],
		}, 1, min, max, incr * ms, 50);

		for (const override of [undefined, {}, { dst: false }, { first: true }, { dst: false, first: true }]) {
			it(`merges defaults through chart init: ${JSON.stringify(override) ?? 'omitted'}`, async () => {
				const min = timestamp(monthCases[0].min);
				const max = timestamp(monthCases[0].max);
				const expected = { dst: true, first: false, ...override };
				const u = new uPlot({
					width: 800,
					height: 400,
					ms,
					pxRatio: 1,
					tzDate: utc,
					cursor: { show: false },
					legend: { show: false },
					series: [{}, { points: { show: false } }],
					scales: {
						x: { time: true, min, max, range: () => [min, max] },
						y: { time: true, min, max, range: () => [min, max] },
					},
					axes: [0, 1].map(() => ({
						...(override === undefined ? {} : { nice: { ...override } }),
						incrs: [2 * day * ms],
						// Use explicit labels so automatic time-label filtering is not under test.
						values: '{MMM}{D}',
					})),
				}, [[min, max], [min, max]], (self, init) => {
					self.ctx.measureText = text => ({ width: String(text).length * 7 });
					document.body.appendChild(self.root);
					init();
				});
				try {
					await Promise.resolve();
					assert.equal(u.status, 1);
					for (const [i, axis] of u.axes.entries()) {
						assert.deepEqual(axis.nice, expected, `axis ${i} defaults`);
						assert.deepEqual(axis._splits.map(ts => monthDay(utc(ts))),
							expected.first ? monthCases[0].first : monthCases[0].regular, `axis ${i} splits`);
					}
				}
				finally {
					u.destroy();
				}
			});
		}

		it('reuses two-hour ticks with one zone lookup until either end crosses a tick', async t => {
			const start = timestamp('2025-01-13T10:00:00-06:00');
			const end = start + day * ms;
			const step = 2 * hour * ms;
			const zones = t.mock.method(DateZoned.prototype, 'setTimeZone').mock;
			const u = new uPlot({
				width: 1000, height: 300, ms, dom: { uplot: false },
				cursor: { show: false }, legend: { show: false },
				tzDate: chicago,
				axes: [{ incrs: [step], emph: { show: true } }, { show: false }],
				series: [{}, {}],
			}, [[start, end + step], [0, 1]], document.body);
			t.after(() => u.destroy());
			await Promise.resolve();
			const axis = u.axes[0];
			const pan = minutes => {
				const delta = minutes * 60000 * ms;
				zones.resetCalls();
				u.batch(() => u.setRange('x', start + delta, end + delta));
				return axis._splits;
			};
			const ticks = pan(1);
			assert.equal(ticks.length, 12);
			for (const minutes of [30, 10, 119]) {
				assert.equal(pan(minutes), ticks);
				assert.equal(zones.callCount(), 1);
			}
			assert.deepEqual(pan(120), [...ticks, end + step], 'only the right edge gains a tick');
			assert.deepEqual(pan(119), ticks);
			assert.deepEqual(pan(0), [start, ...ticks], 'only the left edge gains a tick');
			const current = pan(1);
			zones.resetCalls();
			u.batch(() => u.redraw(false, true));
			assert.ok(zones.callCount() > 1);
			assert.notEqual(axis._splits, current);
			assert.deepEqual(axis._splits, ticks);
		});

		it('reuses hourly and subsecond ticks until either edge crosses a tick', () => {
			const start = timestamp('2024-11-03T01:00:00-05:00');
			for (const step of [hour * ms, 250 * ms]) {
				const axis = { nice: { dst: true, first: false } };
				const chart = { axes: [axis] };
				const generate = generator(chicago);
				const pan = delta => axis._splits = generate(chart, 0, start + delta, start + 3 * step + delta, step);
				const ticks = pan(10 * ms);
				assert.deepEqual(ticks, [start + step, start + 2 * step, start + 3 * step]);
				assert.equal(pan(20 * ms), ticks);
				assert.deepEqual(pan(step), [...ticks, start + 4 * step]);
				assert.deepEqual(pan(10 * ms), ticks);
				assert.deepEqual(pan(0), [start, ...ticks]);
			}
		});

		it('uses the actual next tick across DST and a leap-year February', () => {
			for (const { min, max, incr = day } of [
				...transitions,
				{ min: '2024-02-01T00:00:00-06:00', max: '2024-03-01T00:00:00-06:00', incr: 30 * day },
			]) {
				const axis = { nice: { dst: true, first: false } };
				const chart = { axes: [axis] };
				const generate = generator(chicago);
				const first = timestamp(min), next = timestamp(max);
				const pan = hours => {
					const delta = hours * hour * ms;
					return axis._splits = generate(chart, 0, first - hour * ms - delta, next - delta, incr * ms);
				};
				const ticks = pan(2);
				assert.deepEqual(ticks, [first]);
				assert.equal(pan(1), ticks);
				assert.deepEqual(pan(0), [first, next]);
				assert.deepEqual(pan(1), [first]);
			}
		});

		for (const example of monthCases) {
			for (const nice of flags) {
				it(`${example.days}-day month rollover: ${JSON.stringify(nice)}`, () => {
					const ticks = splits(utc, timestamp(example.min), timestamp(example.max), example.days * day, nice);
					assert.deepEqual(ticks.map(ts => monthDay(utc(ts))), nice.first ? example.first : example.regular);
					assert.ok(ticks.every(ts => clock(utc(ts)) == '00:00:00'));
				});
			}
		}

		for (const transition of transitions) {
			const min = timestamp(transition.min);
			const max = timestamp(transition.max);

			for (const nice of flags) {
				it(`Chicago ${transition.name}, six-hour ticks: ${JSON.stringify(nice)}`, () => {
					const ticks = splits(chicago, min, max, 6 * hour, nice);
					const elapsed = nice.dst
						? [0, transition.gap, transition.gap + 6, transition.gap + 12, transition.gap + 18]
						: Array.from({ length: Math.floor(transition.hours / 6) + 1 }, (_, i) => i * 6);
					assert.deepEqual(ticks, elapsed.map(hours => min + hours * hour * ms));
					assert.deepEqual(differences(ticks), (nice.dst ? [transition.gap, 6, 6, 6] : elapsed.slice(1).map(() => 6)).map(hours => hours * hour * ms));
					if (nice.dst)
						assert.deepEqual(ticks.map(ts => chicago(ts).getHours()), [0, 6, 12, 18, 0]);
					else
						assert.ok(ticks.slice(1).every(ts => chicago(ts).getHours() % 6 != 0));
				});

				it(`Chicago ${transition.name}, daily midnight stays corrected: ${JSON.stringify(nice)}`, () => {
					const ticks = splits(chicago, min - day * ms, max + day * ms, day, nice);
					assert.deepEqual(ticks, [min - day * ms, min, max, max + day * ms]);
					assert.deepEqual(differences(ticks), [24, transition.hours, 24].map(hours => hours * hour * ms));
					assert.deepEqual(ticks.map(ts => clock(chicago(ts))), Array(4).fill('00:00:00'));
				});

				it(`Chicago ${transition.name}, hourly ticks are unaffected: ${JSON.stringify(nice)}`, () => {
					assert.deepEqual(splits(chicago, min, max, hour, nice),
						Array.from({ length: transition.hours + 1 }, (_, i) => min + i * hour * ms));
				});
			}
		}

		it('keeps January 1 ticks before 1900 and from 2266 onward', () => {
			const jan = year => timestamp(`${year}-01-01`);
			assert.deepEqual(splits(utc, jan(1894), jan(1909), 5 * 365 * day, flags[0]), [1895, 1900, 1905].map(jan));
			assert.deepEqual(splits(utc, jan(2266), jan(2269), 365 * day, flags[0]), [2266, 2267, 2268, 2269].map(jan));
		});

		for (const years of [2, 5, 10, 25, 50, 100]) {
			it(`keeps ${years}-year ticks on divisible years across pans in the axis zone`, () => {
				const jan = year => timestamp(`${year}-01-01T00:00:00-06:00`);
				const expected = [2000, 2000 + years, 2000 + 2 * years].map(jan);
				const ticks = min => splits(chicago, min, expected[2], years * 365 * day, flags[0]);
				assert.deepEqual(ticks(jan(1999)), expected);
				assert.deepEqual(ticks(timestamp('2000-01-01T00:00:00Z')), expected);
				assert.deepEqual(ticks(jan(2000)), expected);
				assert.deepEqual(ticks(jan(2000) + day * ms), expected.slice(1));
			});
		}

		it('advances past a leap year with a backward zone offset change', () => {
			const almaty = zoned('Asia/Almaty');
			const min = timestamp('2024-01-01T00:00:00+06:00');
			const max = timestamp('2025-01-01T00:00:00+05:00');
			let calls = 0;
			const ticks = splits(ts => {
				assert.ok(++calls < 10, 'yearly ticks must advance');
				return almaty(ts);
			}, min, max, 365 * day, flags[0]);
			assert.deepEqual(ticks, [min, max]);
		});

		it('does not align fractional year increments', () => {
			const jan = year => timestamp(`${year}-01-01`);
			assert.deepEqual(splits(utc, jan(2026), jan(2030), 2.5 * 365 * day, flags[0]), [2026, 2028, 2030].map(jan));
		});

		for (const example of [
			{ name: 'month', min: '2023-12-15', max: '2024-04-01', incr: 30 * day, dates: ['2024-01-01', '2024-02-01', '2024-03-01', '2024-04-01'] },
			{ name: 'year', min: '2023-07-01', max: '2026-01-01', incr: 365 * day, dates: ['2024-01-01', '2025-01-01', '2026-01-01'] },
		]) {
			it(`${example.name} ticks are unaffected by either option`, () => {
				for (const nice of flags) {
					const ticks = splits(utc, timestamp(example.min), timestamp(example.max), example.incr, nice);
					assert.deepEqual(ticks, example.dates.map(timestamp), JSON.stringify(nice));
					assert.deepEqual(ticks.map(ts => calendarDate(utc(ts))), example.dates);
				}
			});
		}
	});
}
