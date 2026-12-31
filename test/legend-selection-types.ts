// Compile-only consumer fixture; see docs/investigations/legend-selection.md.
import uPlot from '../dist/uPlot.js';

declare const u: uPlot;
let offset = 0;

const legend: uPlot.Legend = {
	asTable: true,
	transpose: true,
	useValues: true,
	side: 1,
	filter: (self, si) => self.series[si].show !== false && (self.focus.dists?.[si] ?? Infinity) <= 5,
	sort: (self, a, b) => (self.focus.dists?.[a] ?? Infinity) - (self.focus.dists?.[b] ?? Infinity),
	limit: (self, indices) => {
		const filtered: readonly number[] = indices;
		// @ts-expect-error Selection inputs are borrowed, readonly buffers.
		indices.sort();
		return [offset, Math.min(offset + 20, filtered.length)] as const;
	},
};

declare const markerBounds: uPlot.Cursor.Points.BBox;

const opts: uPlot.Options = {
	width: 400,
	height: 300,
	series: [{}, {
		dataIdx: (self, si, idx) => self.series[si].show ? idx : null,
		points: { show: false, bbox: markerBounds },
	}],
	legend,
	tooltip: {
		show: true,
		gap: 5,
		asTable: true,
		transpose: true,
		useValues: false,
		filter: (self, si) => si === self.focus.idx && self.tooltip.idxs?.[si] != null,
		sort: (self, a, b) => b - a,
		limit: (self, indices) => [0, Math.min(5, indices.length)],
		mount: (self, el) => el.classList.add('tooltip'),
	},
	cursor: { focus: { prox: 5 } },
};

// @ts-expect-error A cursor marker bounds callback must return a box.
const invalidMarkerBounds: uPlot.Series.Points = { bbox: () => null };

const focusIdx: number | null = u.focus.idx;
const distances: readonly number[] | null = u.focus.dists;
// @ts-expect-error Focus changes go through setSeries().
u.focus.idx = 1;
// @ts-expect-error uPlot owns the distance buffer.
u.focus.dists = null;

const order: readonly number[] | undefined = u.legend.order;
const count: number | undefined = u.legend.count;
const range: readonly [number, number] | undefined = u.legend.range;

if (order) {
	// @ts-expect-error Selection order is readonly.
	order.push(2);
}
if (range) {
	// @ts-expect-error Effective bounds are readonly.
	range[0] = 0;
}
if (distances) {
	// @ts-expect-error Distances are readonly to consumers.
	distances[1] = 0;
}

const inferredLegend: uPlot.Legend = { asTable: null, useValues: null };
const inferredTooltip: uPlot.Tooltip = { asTable: null, useValues: null };
// @ts-expect-error Legend layout accepts a boolean or null.
const invalidLayout: uPlot.Legend = { asTable: 'table' };
// @ts-expect-error Tooltip layout accepts a boolean or null.
const invalidTooltipLayout: uPlot.Tooltip = { asTable: 'inline' };
// @ts-expect-error Legend transpose must be a boolean.
const invalidTranspose: uPlot.Legend = { transpose: 'yes' };
// @ts-expect-error Tooltip transpose must be a boolean.
const invalidTooltipTranspose: uPlot.Tooltip = { transpose: 1 };
// @ts-expect-error Formatter selection accepts a boolean or null.
const invalidUseValues: uPlot.Legend = { useValues: 'values' };
// @ts-expect-error Tooltip uses the same formatter options as Legend.
const invalidTooltipUseValues: uPlot.Tooltip = { useValues: 'value' };
// @ts-expect-error Side uses the four numeric axis sides.
const invalidSide: uPlot.Legend = { side: 4 };

// @ts-expect-error A filter must return a boolean.
const invalidFilter: uPlot.Legend = { filter: () => 1 };
// @ts-expect-error A comparator must return a number.
const invalidSort: uPlot.Legend = { sort: () => true };
// @ts-expect-error A limit returns a range, not a count.
const invalidLimit: uPlot.Legend = { limit: () => 10 };
// @ts-expect-error A limit returns two numeric boundaries.
const invalidBounds: uPlot.Legend = { limit: () => ['0', '10'] };

const tooltip: uPlot.Tooltip = u.tooltip;
const tooltipOrder: readonly number[] | undefined = tooltip.order;
// @ts-expect-error The tooltip is always live and has no independent live option.
const invalidTooltipLive: uPlot.Tooltip = { live: false };
// @ts-expect-error The tooltip has no outside-plot side.
const invalidTooltipSide: uPlot.Tooltip = { side: 2 };

u.setLegend({});
u.setLegend({ idx: null }, false);
u.setLegend({ idxs: [0, null, 2] });

u.setSelect({ width: 0, height: 0 }, false);
// @ts-expect-error Only selection geometry can be patched.
u.setSelect({ show: false });

const bind: uPlot.Cursor.Bind = {
	mousemove: (self, target, handler, onlyTarget) => target === document && !onlyTarget ? null : handler,
	click: (self, target, handler) => target.classList.contains('disabled') ? null : handler,
};

const moveOnly: uPlot.Cursor.Sync.Filter = type => type === 'mousemove';
const filter: uPlot.Cursor.Sync.Filter = (...[type, client, x, y, w, h, i]: uPlot.Cursor.Sync.Message) => {
	if (type === 'setSeries')
		return x === null || y.focus === true;
	return i == null || x >= 0 && x <= w && y >= 0 && y <= h;
};
const group = uPlot.sync('constructor');
group.pub('setSeries', u, null, { focus: true });
group.pub('mousemove', u, 30, 20, 300, 200, null);
declare const pluginMessage: string;
group.pub(pluginMessage, u, 30, 20, 300, 200, 0);
bind.click?.(u, document.body, () => {});
// @ts-expect-error Series visibility must be a boolean.
group.pub('setSeries', u, 1, { show: 1 });

const localDate: uPlot.LocalDateFromUnix = ts => new Date(ts * 1e3);
const local = uPlot.tzDate(localDate(0));
const keepZone: Date = uPlot.tzDate(local, null);
const zoned = uPlot.tzDate(keepZone, 'Asia/Tokyo');
if ('setTimeZone' in zoned)
	zoned.setTimeZone('UTC');
