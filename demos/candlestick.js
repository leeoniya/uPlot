import uPlot from '../src/uPlot.js';
import { closestIdx } from '../src/utils.js';
import { candlestickPlugin } from './lib/candlestickPlugin.js';
import { panZoomPlugin } from './lib/panZoomPlugin.js';
import { readText } from './demoResources.js';
import { plotStep } from './renderDemo.js';

// Source: https://github.com/grafana/grafana/blob/main/pkg/tsdb/grafana-testdata-datasource/data/ohlc_dogecoin.csv
export const dataUrl = 'data/ohlc_dogecoin.csv';
export const initialRange = [
	Date.parse('2021-07-14T01:07:58.420Z') / 1e3,
	Date.parse('2021-07-14T01:31:14.094Z') / 1e3,
];

export function parseCsv(csv) {
	const rows = csv.trim().split(/\r?\n/);
	const names = rows.shift().split(',');
	const data = names.map(() => []);

	// This dataset has a timestamp first and unquoted numeric fields after it.
	for (const row of rows) {
		row.split(',').forEach((value, i) => {
			data[i].push(i == 0 ? Date.parse(value) / 1e3 : value == '' ? null : +value);
		});
	}

	return {data, fields: Object.fromEntries(names.map((name, i) => [name, i]))};
}

function columnInterval(times) {
	let interval = Infinity;
	for (let i = 1; i < times.length; i++) {
		const delta = times[i] - times[i - 1];
		if (delta > 0 && delta < interval)
			interval = delta;
	}
	// A single timestamp cannot supply a sampling interval.
	return Number.isFinite(interval) ? interval : 1;
}

function columnRange(times, min, max) {
	if (times.length == 0 || min == null || max == null)
		return [null, null];

	const interval = columnInterval(times);
	const half = interval / 2;
	let i0 = closestIdx(min + half, times);
	let i1 = closestIdx(max - half, times);
	if (times[i0] - half > min && i0 > 0)
		i0--;
	if (times[i1] + half < max && i1 < times.length - 1)
		i1++;

	// Anchor each edge to nearby data, including when gaps are not interval multiples.
	const left = times[i0] - half;
	const right = times[i1] + half;
	return [
		left + Math.floor((min - left) / interval) * interval,
		right + Math.ceil((max - right) / interval) * interval,
	];
}

function columnHighlightPlugin() {
	const highlight = document.createElement('div');
	Object.assign(highlight.style, {
		pointerEvents: 'none', display: 'none', position: 'absolute',
		left: 0, top: 0, height: '100%', background: 'rgba(128,128,128,0.2)',
	});
	let prevIdx, interval;

	function update(u, force = false) {
		const idx = u.cursor.left < 0 || u.cursor.top < 0 ? null : u.cursor.idx;
		if (idx === prevIdx && (!force || idx == null))
			return;
		prevIdx = idx;
		const time = u.data[0][idx];
		if (idx == null || time == null) {
			highlight.style.display = 'none';
			return;
		}
		const left = u.valToPos(time - interval / 2, 'x');
		const right = u.valToPos(time + interval / 2, 'x');
		highlight.style.transform = `translateX(${Math.round(left)}px)`;
		highlight.style.width = Math.max(1, Math.round(right - left)) + 'px';
		highlight.style.display = '';
	}

	return {
		hooks: {
			init: u => u.under.appendChild(highlight),
			setData: u => { interval = columnInterval(u.data[0]); },
			setCursor: update,
			draw: u => update(u, true),
		},
	};
}

const presets = ['uPlot', 'TradingView', 'MetaTrader'];
let nextGroup = 0;

function timeKeys(anchor) {
	return [
		{key: '+', scales: ['x'], action: 'zoom', anchor, factor: .8},
		{key: '-', scales: ['x'], action: 'zoom', anchor, factor: 1.25},
		{key: 'ArrowLeft', scales: ['x'], action: 'pan', step: -.1},
		{key: 'ArrowRight', scales: ['x'], action: 'pan', step: .1},
		{key: 'ArrowLeft', mod: 'shift', scales: ['x'], action: 'pan', step: -.5},
		{key: 'ArrowRight', mod: 'shift', scales: ['x'], action: 'pan', step: .5},
	];
}

function navigation(preset, vertical, manual) {
	const tv = preset === 'TradingView';
	const peers = u => uPlot.sync(u.cursor.sync.key).plots;

	const opts = {
		keys: timeKeys(preset === 'MetaTrader' ? 'min' : 'center'),
		onChange(u, ranges, gesture) {
			if (gesture === 'axisDrag' && !ranges.x) {
				for (const key of vertical) {
					if (ranges[key]) manual.add(key);
				}
			}
			if (ranges.x) {
				const [min, max] = ranges.x;
				for (const peer of peers(u)) {
					if (peer !== u) peer.setRange('x', min, max);
				}
			}
		},
	};
	if (preset === 'uPlot') return panZoomPlugin(opts);

	const x = ['x'];
	return panZoomPlugin({
		...opts,
		plotDrag: [{button: 0, scales: ['x', 'y'], action: 'pan', when: (u, key) => key === 'x' || manual.has(key)}],
		axisDrag: [
			{scales: x, action: 'zoom', anchor: tv ? 'max' : 'min', zoomMode: tv ? 'grab' : 'delta'},
			{scales: ['y'], action: 'zoom', anchor: tv ? 'center' : 'min'},
			{scales: ['volume'], action: 'zoom', anchor: 'min', zoomMode: 'grab'},
		],
		axisDblClick: [
			{scales: x, action: u => { for (const peer of peers(u)) peer.setRange('x', null, null); }},
			{scales: vertical, action: (u, key) => { manual.delete(key); u.setRange(key, null, null); }},
		],
		plotWheel: tv ? [
			{delta: 'y', scales: x, action: 'zoom', anchor: 'cursor'},
			{delta: 'x', scales: x, action: 'pan'},
		] : [
			{scales: x, action: 'pan'},
			{mod: 'ctrl', scales: x, action: 'zoom', anchor: 'min'},
		],
	});
}

export function createCharts({data, fields}, target, preset = 'uPlot', {range, visible, syncKey = 'dogecoin-' + nextGroup++} = {}) {
	if (!presets.includes(preset)) throw new RangeError(`Unknown navigation preset: ${preset}`);
	const native = preset === 'uPlot';
	const xRange = (u, min, max) => columnRange(u.data[0], min, max);
	const [xMin, xMax] = range ?? columnRange(data[0], ...initialRange);
	const fmtPrice = new Intl.NumberFormat('en-US', {
		style: 'currency', currency: 'USD', minimumFractionDigits: 3, maximumFractionDigits: 7,
	}).format;
	const fmtVolume = new Intl.NumberFormat('en-US', {notation: 'compact', maximumFractionDigits: 1}).format;
	function priceTicks(u, splits) {
		const dec = uPlot.numDec(splits);
		return splits.map(value => value == null ? '' : '$' + value.toFixed(dec));
	}
	const fmtDate = uPlot.fmtDate('{YYYY}-{MM}-{DD} {HH}:{mm}:{ss} UTC');
	const tzDate = ts => uPlot.tzDate(new Date(ts * 1e3), 'Etc/UTC');
	const overlays = [fields.sma, fields.bolup, fields.boldn];
	const variants = [
		{title: 'Price & Volume', mode: 'candles+volume', overlays: true},
		{title: 'Price Only, Hollow Candles', mode: 'candles', colorStrategy: 'close-close'},
		{title: 'Price Only, OHLC Bars', mode: 'candles', candleStyle: 'ohlcbars', upColor: '#3274d9'},
		{title: 'Volume Only, Alt Colors, 100% Opacity', mode: 'volume', upColor: '#e0b400', volumeAlpha: 1},
	];

	return variants.map((variant, i) => {
		const price = variant.mode != 'volume';
		const volume = variant.mode != 'candles';
		const vertical = price ? (volume ? ['y', 'volume'] : ['y']) : ['volume'];
		const manual = new Set();
		const host = target.appendChild(document.createElement('div'));
		const series = Object.keys(fields).map(name => ({
			label: name[0].toUpperCase() + name.slice(1),
			show: false,
			stroke: '#000',
			points: {show: false},
			value: (u, value) => value == null ? '' : fmtPrice(value),
		}));
		series[0] = {label: 'Time', value: (u, value) => value == null ? '' : fmtDate(tzDate(value))};
		for (const name of ['open', 'high', 'low', 'close'])
			series[fields[name]].show = price;
		Object.assign(series[fields.volume], {
			show: volume, scale: 'volume',
			value: (u, value) => value == null ? '' : uPlot.fmtNum(value),
		});
		for (const si of overlays)
			Object.assign(series[si], {show: visible?.[i][si] ?? !!variant.overlays, stroke: '#3274d9', width: 1, dash: [10, 10]});
		Object.assign(series[fields.sma], {label: 'SMA', stroke: '#ff780a', width: 5, dash: [0, 20], cap: 'round'});
		series[fields.bolup].label = 'Bollinger upper';
		Object.assign(series[fields.boldn], {label: 'Bollinger lower', stroke: '#e0b400'});

		function volumeTicks(u, splits) {
			const last = splits.findIndex(value => value > u.series[fields.volume].max);
			return splits.map((value, i) => last == -1 || i <= last ? value : null);
		}

		const observer = new ResizeObserver(([entry]) => {
			const width = Math.floor(entry.contentRect.width);
			if (width > 0 && width != u.width)
				u.setSize({width, height: 420});
		});
		const u = new uPlot({
			title: variant.title,
			width: host.clientWidth || 600,
			height: 420,
			tzDate,
			series,
			plugins: [
				candlestickPlugin({fields, ...variant}),
				columnHighlightPlugin(),
				navigation(preset, vertical, manual),
			],
			legend: {show: !!variant.overlays, live: false, filter: (u, si) => overlays.includes(si)},
			tooltip: {show: true, markers: {show: false}, filter: (u, si) => u.series[si].show},
			select: {show: native},
			cursor: {
				x: false, y: false, points: {show: false},
				drag: native ? {x: true, y: false, setRange: (u, key, min, max) => key == 'x' ? xRange(u, min, max) : [min, max]}
					: {x: false, y: false, setRange: false},
				...(!native && {bind: {mousedown: () => null, dblclick: () => null}}),
				sync: {key: syncKey, scales: ['x', null]},
			},
			scales: {
				x: {min: xMin, max: xMax, range: xRange},
				y: {axis: 1, auto: () => !manual.has('y'), range: {min: {pad: .1}, max: {pad: .1}}},
				volume: {
					axis: 2, auto: () => !manual.has('volume'),
					range: price ? (u, min, max) => [0, Math.max(1, max ?? 0) * 7] : {min: {hard: 0, soft: 0}, max: {pad: .1}},
				},
			},
			axes: [
				{},
				{show: price, values: priceTicks},
				{
					show: volume, scale: 'volume', side: price ? 1 : 3,
					grid: {show: !price},
					values: (u, splits) => splits.map(value => value == null ? '' : fmtVolume(value)),
					...(price ? {space: 20, filter: volumeTicks, ticks: {filter: volumeTicks}} : {}),
				},
			],
			bands: variant.overlays ? [{series: [fields.bolup, fields.boldn], fill: 'rgba(50,116,217,0.08)'}] : [],
			hooks: {destroy: [() => observer.disconnect()]},
		}, data, host);
		observer.observe(host);
		return u;
	});
}

async function loadData() {
	return parseCsv(await readText(dataUrl));
}

export async function createDemo(target = document.body) {
	return createCharts(await loadData(), target);
}

export async function createDemoSwitcher(target) {
	const parsed = await loadData();
	let preset = 'uPlot';
	let charts = createCharts(parsed, target, preset);

	function destroy() {
		for (const u of charts) {
			const host = u.root.parentElement;
			u.destroy();
			host.remove();
		}
		charts = [];
	}

	return {
		get charts() { return charts; },
		setMode(next) {
			if (next === preset || !charts.length) return;
			if (!presets.includes(next)) throw new RangeError(`Unknown navigation preset: ${next}`);
			const {min, max} = charts[0].scales.x;
			const view = {range: [min, max], visible: charts.map(u => u.series.map(s => s.show)), syncKey: charts[0].cursor.sync.key};
			destroy();
			charts = createCharts(parsed, target, next, view);
			preset = next;
		},
		destroy,
	};
}

export default [{
	steps: [plotStep(createDemo)],
}];
