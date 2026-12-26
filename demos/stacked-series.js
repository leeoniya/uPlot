import { plotStep } from './renderDemo.js';
import { createStackedSeriesData, stackedSeries } from './lib/stackedSeriesData.js';

const signedStacks = {
	groups: [
		{series: [1, 3], dir: 1},
		{series: [2, 4], dir: -1},
	],
};

function stackedChart(title, series, data, {width = 800, height = 400, dir = 1} = {}) {
	return new uPlot(uPlot.assign({
		title,
		stack: {
			groups: [{
				series: series.slice(1).map((_, i) => i + 1),
				dir,
			}],
		},
	}, chartOpts(series, width, height)), data, document.body);
}

function paragraph(html) {
	const p = document.createElement('p');
	p.innerHTML = html;
	document.body.appendChild(p);
}

function stackingOrderComparison() {
	paragraph('So you think you want a stacked series chart? Trust me, <a href="https://web.archive.org/web/20221208193656/https://everydayanalytics.ca/2014/08/stacked-area-graphs-are-not-your-friend.html"><strong>you don\'t</strong></a>. uPlot now provides integrated stacking, but this comparison still shows how stacking order can mislead.');
	paragraph('The two charts below <strong>show exactly the same data</strong> (did you notice?)');

	let xs = [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30],
		d1 = xs.map((t, i) => i < 15 ? 20 + i : i == 15 ? 15 : i == 16 ? 14 : i == 24 ? 20 : i == 28 ? 15 : i == 29 ? 0 : 30),
		d2 = xs.map((t, i) => i == 24 ? 20 : 10),
		d3 = Array(xs.length).fill(10),
		d4 = Array(xs.length).fill(5),
		d5 = Array(xs.length).fill(5);

	let series = [
		{
			fill: "rgba(165, 55, 253, 0.4)",
			stroke: "purple",
		},
		{
			fill: "rgba(255, 165, 0, 0.4)",
			stroke: "orange",
		},
		{
			fill: "rgba(0,0,255,0.3)",
			stroke: "blue",
		},
		{
			fill: "rgba(0,255,0,0.3)",
			stroke: "green",
		},
		{
			fill: "rgba(255,0,0,0.3)",
			stroke: "red",
		},
	];

	const plots = [stackedChart(
		"Stacked 1",
		[{}].concat(series),
		[xs, d1, d2, d3, d4, d5],
	)];

	plots.push(stackedChart(
		"Stacked 2",
		[{}].concat(series.reverse()),
		[xs, d5, d4, d3, d2, d1],
	));

	paragraph('In summary, <strong>JUST DON\'T.</strong>');
	return plots;
}

function layeredData() {
	const data = [
		[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100],
		[109, 117, 122, 104, 105, 117, 119, 121, 117, 121, 122, 129, 119, 113, 113, 121, 108, 108, 100, 103, 113, 110, 107, 105, 99, 93, 87, 83, 91, 85, 81, 69, 76, 61, 63, 74, 76, 68, 55, 61, 48, 39, 54, 44, 37, 30, 22, 33, 29, 21, 22, 43, 47, 33, 47, 28, 29, 31, 32, 35, 37, 25, -5, -14, -7, -14, -7, -18, -18, -18, -16, -41, -22, -30, -27, -30, -47, -49, -47, -42, -55, -34, -27, -22, -23, -34, -23, -32, -36, -47, -33, -32, -18, -23, -21, -33, -39, -21, -18, -27, -5],
	];

	for (let i = 1; i <= 3; i++)
		data.push(data[i].map(v => 100 + Math.round(v + Math.random() * 100)));

	data[1].splice(22, 4, null, null, null, null);
	return data;
}

function stackedBars() {
	const data = layeredData();
	data[1] = data[1].map(v => v == null ? null : Math.max(0, v));

	// generate bar builder with 60% bar (40% gap) & 100px max bar width
	const _bars60_100 = uPlot.paths.bars({size: [0.6, 100]});

	return stackedChart(
		"Bars Stacked",
		[
			{},
			{
				label:  "bars 1",
				stroke: "green",
				width:  2,
				fill:   "rgba(0, 255, 0, 0.3)",
				paths:  _bars60_100,
				points: {show: false},
			},
			{
				label:  "bars 2",
				stroke: "magenta",
				width:  2,
				fill:   "rgb(255, 0, 255, 0.3)",
				paths:  _bars60_100,
				points: {show: false},
			},
			{
				label:  "bars 3",
				stroke: "blue",
				width:  2,
				fill:   "rgba(0, 0, 255, 0.3)",
				paths:  _bars60_100,
				points: {show: false},
			},
			{
				label:  "bars 4",
				stroke: "red",
				width:  2,
				fill:   "rgba(255, 0, 0, 0.3)",
				paths:  _bars60_100,
				points: {show: false},
			},
		],
		data,
		{width: 1600, dir: 0},
	);
}

function interpolatedStacking() {
	let _;

	let data3 = [
		[0, 1, 2, 3, 4, 5],
		[0, 1, 2, 3, 4, 5],
		[5, 4, 3, _, 1, 0],
	];

	// Complete the missing sample before plotting; it behaves like any other value.
	data3[2][3] = (data3[2][2] + data3[2][4]) / 2;

	const plot = stackedChart(
		"Stacked / Interpolated (at magenta x=3)",
		[
			{},
			{
				label:  "A",
				stroke: "green",
				fill:   "rgba(0, 255, 0, 0.3)",
				points:  {
					size: 8,
				}
			},
			{
				label:  "B",
				stroke: "magenta",
				fill:   "rgb(255, 0, 255, 0.3)",
				points:  {
					size: 8,
				}
			},
		],
		data3,
		{width: 1600},
	);

	document.body.appendChild(document.createElement('hr'));
	return plot;
}

function chartOpts(series, width = 400, height = 300) {
	series ??= [
		{},
		{
			stroke: 'blue',
			fill: "rgba(0, 0, 255, 0.3)",
		},
		{
			stroke: 'green',
			fill: "rgba(0, 255, 0, 0.3)",
		},
		{
			stroke: 'orange',
			fill: "rgba(255, 165, 0, 0.4)",
		},
		{
			stroke: 'red',
			fill: 'rgba(255, 0, 0, 0.3)',
		},
	];

	return {
		width,
		height,
		scales: {
			x: {
				time: false,
			},
			y: {
				range: {
					min: {soft: 0},
					max: {soft: 0},
				},
			},
		},
		series,
	};
}

function signedStackedChart(title, data, stack = signedStacks) {
	return new uPlot(uPlot.assign({title, stack}, chartOpts()), data, document.body);
}

function signedData(value, series = []) {
	const data = [
		[  0,   1,   2,   3,   4],
		[  5,   5,   5,   5,   5],
		[-10, -10, -10, -10, -10],
		[ 10,  10,  10,  10,  10],
		[ -5,  -5,  -5,  -5,  -5],
	];

	for (const si of series)
		data[si][2] = value;

	return data;
}

function signedStackingComparison() {
	const data = signedData();
	return [
		new uPlot(uPlot.assign({title: 'unstacked'}, chartOpts()), data, document.body),
		signedStackedChart('stacked', data),
	];
}

function undefinedStacking() {
	return signedStackedChart('stacked, red=undef, green=undef', signedData(undefined, [2, 4]));
}

function redNullStacking() {
	return signedStackedChart('stacked, red=null', signedData(null, [4]));
}

function greenNullStacking() {
	return signedStackedChart('stacked, green=null', signedData(null, [2]));
}

function bothNullStacking() {
	return signedStackedChart('stacked, red=null, green=null', signedData(null, [2, 4]));
}

function zeroStacking() {
	return signedStackedChart('stacked, red=0, green=0', signedData(0, [2, 4]));
}

function percentStacking() {
	let data5 = [
		[  0,   1,   2,   3,   4],
		[  5,   5,   5,   5,   5],
		[-25,  -8,  -1,  -3, -10],
		[ 10,  35, 100,  10,  10],
		[ -5,  -5,  -5,  -5,  -5],
	];

	return signedStackedChart('neg percent stacked', data5, {
		groups: signedStacks.groups,
		percent: true,
	});
}

function stackingGroups() {
	let data5 = [
		[  0,   1,   2,   3,   4],
		[  5,   5,   5,   5,   5],
		[ 25,   8,   1,   3,  10],
		[ 10,  35,  50,  10,  10],
		[  5,   5,   5,   5,   5],
	];

	return signedStackedChart('stacking groups', data5, {
		groups: [
			{series: [1, 4], dir: 1},
			{series: [2, 3], dir: 1},
		],
	});
}

function joinedMixedStacking() {
	let data5 = uPlot.join([
		[
			[  0,   1,   2,   3,   4],
			[  5,   5,   5,   5,   5],
		],
		[
			[  0.5,   1.5,   2.5],
			[    1,     2,     3],
			[    6,     7,     8],
		]
	]);

	let series = [
		{},
		{
			stroke: 'blue',
			fill: "rgba(0, 0, 255, 0.3)",
		},
		{
			stroke: 'green',
			fill: "rgba(0, 255, 0, 0.3)",
			paths: uPlot.paths.bars(),
		},
		{
			stroke: 'orange',
			fill: "rgba(255, 165, 0, 0.4)",
			paths: uPlot.paths.bars(),
		},
	];

	return new uPlot(uPlot.assign({
		title: 'stacked joined/mixed',
		stack: {
			groups: [{series: [2, 3], dir: 0}],
		},
	}, chartOpts(series)), data5, document.body);
}

function mixedSignBars(percent = false) {
	const data = [
		[ 0,  1,  2,  3,  4,    5],
		[ 3, -2,  4, -3,  3,    2],
		[ 2,  3, -2, -1,  0, null],
		[-4, -1,  2,  2, -2,   -3],
		[-1,  2, -3,  1, null, 1],
	];
	const paths = uPlot.paths.bars({size: [0.6, 60]});
	const opts = chartOpts(undefined, 600, 350);

	opts.series.slice(1).forEach((series, i) => Object.assign(series, {
		label: String.fromCharCode(65 + i),
		paths,
		points: {show: false},
	}));

	return new uPlot(uPlot.assign({
		title: percent ? 'Mixed-sign bars / percent' : 'Mixed-sign bars',
		stack: {
			groups: [{series: [1, 2, 3, 4], dir: 0}],
			percent,
		},
	}, opts), data, document.body);
}

function zeroStrokeStacking() {
	paragraph('Native stacks with dir: 1 or -1 draw strokes in reverse group.series order within each band group. Here, strokes paint from D to A, so lower layers cover coincident strokes. Fills, points, and hooks keep their existing order.');
	paragraph('Separate zero runs: B at x=2–4, C at x=6–8, and D at x=10–12. All three are zero at x=14–16. D also has an isolated zero at x=18.');

	paragraph('<a href="stacked-series-index.html">Compare the same dataset in other chart libraries.</a>');

	const data = createStackedSeriesData();
	const series = stackedSeries.map(series => ({...series, width: 3, points: {show: false}}));

	return stackedChart('Stacked zeros / reverse stroke order', [{}, ...series], data, {width: 1000, height: 440});
}

function layeredBands(title, series) {
	return new uPlot({
		title,
		width: 1920,
		height: 600,
		scales: {x: {time: false}},
		series,
		bands: [{series: [4, 3]}, {series: [3, 2]}, {series: [2, 1]}],
	}, layeredData(), document.body);
}

function differingPaths() {
	paragraph('These charts use <code>bands</code> to fill the space between series. The data supplies the layer boundaries. With <code>stack</code>, uPlot calculates those boundaries from the visible series.');

	const {stepped, spline} = uPlot.paths;
	return layeredBands('Differing Paths', [
		{},
		{label: 'linear', stroke: 'green', fill: 'rgba(0, 255, 0, 0.1)'},
		{label: 'stepBefore', stroke: 'magenta', fill: 'rgb(255, 0, 255, 0.05)', paths: stepped({align: -1})},
		{label: 'spline', stroke: 'blue', fill: 'rgba(0, 0, 255, 0.05)', paths: spline()},
		{label: 'stepAfter', stroke: 'red', fill: 'rgba(255, 0, 0, 0.05)', paths: stepped({align: 1}), dash: [5, 5]},
	]);
}

function bandBars() {
	const paths = uPlot.paths.bars({
		size: [0.6, 100],
		radius: (u, si) => si == u.series.length - 1 ? [0.3, 0] : [0, 0],
	});

	return layeredBands('Bars', [
		{},
		{label: 'bars 1', stroke: 'green', width: 1, fill: 'rgba(0, 255, 0, 0.3)', paths, points: {show: false}},
		{label: 'bars 2', stroke: 'magenta', width: 1, fill: 'rgb(255, 0, 255, 0.3)', paths, points: {show: false}},
		{label: 'bars 3', stroke: 'blue', width: 1, fill: 'rgba(0, 0, 255, 0.3)', paths, points: {show: false}},
		{label: 'bars 4', stroke: 'red', width: 1, fill: 'rgba(255, 0, 0, 0.3)', paths, points: {show: false}},
	]);
}

function invertedBands(bars) {
	const paths = bars ? uPlot.paths.bars({
		radius: (u, si) => si == 1 || si == 4 ? [0.3, 0] : [0, 0],
	}) : uPlot.paths.linear();

	return new uPlot({
		title: 'Inverted bands',
		width: 1920,
		height: 600,
		scales: {x: {time: false}},
		series: [
			{},
			{label: '-2', stroke: 'red', fill: '#ff000080', paths},
			{label: '-1', stroke: 'orange', fill: '#ffa50080', paths},
			{label: '1', stroke: 'blue', fill: '#0000ff80', paths},
			{label: '2', stroke: 'green', fill: '#00800080', paths},
		],
		bands: [
			{series: [4, 3], fill: '#00800080'},
			{series: [1, 2], fill: '#ff000080', dir: 1},
		],
	}, [
		[0, 1, 2, 3, 4, 5],
		Array(6).fill(-2),
		Array(6).fill(-1),
		Array(6).fill(1),
		Array(6).fill(2),
	], document.body);
}

function sparseBandBars(opts, data, styles) {
	const paths = uPlot.paths.bars({align: 0, size: [0.6, 200]});
	return new uPlot({
		...opts,
		height: 300,
		bands: [{series: [2, 1], dir: -1}],
		series: [{}, ...styles.map(style => ({...style, paths, points: {show: false}}))],
	}, data, document.body);
}

function unalignedBars(withStroke) {
	const _ = null;
	const data = [
		Array.from({length: 363}, (_, i) => i * 6),
		[
			_, _, _, 1, _, _, _, _, 1, _, 1, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, 1, _, _, _, 1, _, _, _, 1, 1, _, _,
			_, _, 1, _, _, _, _, 1, _, _, _, _, 2, _, _, 1, _, 1, _, _, _, _, 1, _, _, _, _, 3, _, _, _, _, 1, _, _, _,
			_, 1, _, _, _, _, 1, _, _, 1, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, 1, 1, _, _, _, _, 1, _, _, _, _,
			1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, 0, 1, _, _, _, 0, 1, 1, _, _, 2, 3, _, _, 1, _, 1, _, _, _, _, 1,
			_, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, 1, _, _, _, 1, _, _, _, _, 1, _,
			_, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _,
			_, _, 2, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _,
			_, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _,
			1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, 1, _, _, _, 1, _, _, _, _, 1,
			1, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, 1, _, _, 1, _, _, _, _, 1, _,
			_, _, _,
		],
		[
			_, _, _, 1, _, _, _, _, 1, _, 1, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, 1, _, _, _, 1, _, _, _, 1, 1, _, _,
			_, _, 1, _, _, _, _, 1, _, _, _, _, 2, _, _, 1, _, 1, _, _, _, _, 1, _, _, _, _, 3, _, _, _, _, 1, _, _, _,
			_, 1, _, _, _, _, 1, _, _, 1, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, 1, 1, _, _, _, _, 1, _, _, _, _,
			1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, 4, 1, _, _, _, 2, 1, 3, _, _, 6, 3, _, _, 1, _, 1, _, _, _, _, 1,
			_, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, 1, _, _, _, 1, _, _, _, _, 1, _,
			_, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 2, _, _, _, _, 1, _, _, _, _, 1, _, _,
			_, _, 2, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _,
			_, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _,
			1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, 1, _, _, _, 1, _, _, _, _, 1,
			2, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, _, _, _, 1, _, 1, _, _, 1, _, _, _, _, 1, _,
			_, _, _,
		],
	];

	const styles = withStroke ? [
		{fill: 'rgba(255,0,0,0)', stroke: 'rgba(255,0,0,0.5)', width: 1},
		{fill: 'rgba(0,0,255,0)', stroke: 'rgba(0,0,255,0.5)', width: 1},
	] : [
		{fill: 'rgba(255,0,0,0.5)', width: 0},
		{fill: 'rgba(0,0,255,0.5)', width: 0},
	];

	return sparseBandBars({
		title: 'Unaligned bars + band clipping issue' + (withStroke ? ' (with stroke, also 0-alpha fill)' : ''),
		width: 400,
		scales: {x: {time: false}},
	}, data, styles);
}

function thinBars() {
	const data = [
		[1700078400000, 1700078700000, 1700153400000, 1700156700000, 1700157000000, 1700162400000, 1700232900000, 1700233200000, 1700238600000, 1700275800000, 1700578500000, 1700595300000, 1700595600000, 1700602200000, 1700665500000, 1700665800000, 1700683200000, 1700683500000, 1700684100000, 1700744700000, 1700767200000, 1700769900000, 1700831400000, 1700831700000, 1700841000000, 1700848200000, 1700865900000, 1701190200000, 1701194700000, 1701202200000, 1701226200000, 1701254100000, 1701267600000, 1701268800000, 1701273600000, 1701344700000, 1701345000000, 1701345300000, 1701345600000, 1701345900000, 1701346200000, 1701346500000],
		[5, 1, 1, 8, 2, 1, 1, 1, 1, 3, 2, 3, 2, 1, 1, 3, 4, 2, 1, 1, 3, 2, 2, 2, 3, 2, 2, 2, 4, 2, 1, 1, 2, 1, 1, 4, 0, 0],
		[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
	];
	data[2] = data[2].map((v, i) => data[1][i] + v);

	return sparseBandBars({title: 'Very thin bars', width: 800, ms: 1}, data, [
		{fill: 'rgba(255,0,0,1)', width: 0},
		{fill: 'rgba(0,0,255,1)', width: 0},
	]);
}

export default [{
	steps: [
		plotStep(stackingOrderComparison),
		plotStep(stackedBars),
		plotStep(interpolatedStacking),
	],
}, {
	steps: [
		plotStep(signedStackingComparison),
		plotStep(undefinedStacking),
		plotStep(redNullStacking),
		plotStep(greenNullStacking),
		plotStep(bothNullStacking),
		plotStep(zeroStacking),
		plotStep(percentStacking),
		plotStep(stackingGroups),
		plotStep(joinedMixedStacking),
		plotStep(() => mixedSignBars()),
		plotStep(() => mixedSignBars(true)),
	],
}, {
	id: 'zero-strokes',
	name: 'Reverse stroke order',
	steps: [
		{id: 'runs', ...plotStep(zeroStrokeStacking)},
	],
}, {
	id: 'bands',
	name: 'Bands',
	steps: [
		{id: 'paths', ...plotStep(differingPaths)},
		{id: 'bars', ...plotStep(bandBars)},
		{id: 'inverted-lines', ...plotStep(() => invertedBands(false))},
		{id: 'inverted-bars', ...plotStep(() => invertedBands(true))},
		{id: 'unaligned-bars', ...plotStep(() => unalignedBars(false))},
		{id: 'unaligned-bars-stroke', ...plotStep(() => unalignedBars(true))},
		{id: 'thin-bars', ...plotStep(thinBars)},
	],
}];
