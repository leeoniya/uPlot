import uPlot from '../src/uPlot.js';
import { plotStep } from './renderDemo.js';
import { barChartPlugin } from './lib/barChartPlugin.js';
import { SPACE_AROUND, SPACE_BETWEEN } from './lib/distr.js';

function makeChart({ori, groupWidth = 0.9, distribution = SPACE_BETWEEN, hoverMode, ...opts}, data) {
	return new uPlot({
		...opts,
		width:  ori == 0 ? 800 : 400,
		height: ori == 0 ? 400 : 800,
		scales: {
			y: {
				range: {
					min: {soft: 0, pad: .1},
					max: {soft: 0, pad: .1},
				},
			}
		},
		legend: {
			live: false,
			markers: {
				width: 0,
			}
		},
		plugins: [
			barChartPlugin({
				orientation: ori == 0 ? 'vertical' : 'horizontal',
				hoverMode,
				showValues: true,
				distribution,
				barDistribution: SPACE_BETWEEN,
				bars: {
					size: [groupWidth],
				},
			}),
		],
	}, data, document.body);
}

function multiGroupMultiBar() {
	// multi group, multi bar
	let data = [
		["Group A", "Group B", "Group C", "Group D"],
		[1, 2, 3, 10],
		[3, 2, 1, 10],
		[5, 9, 3, 10],
	];

	let series = [
		{},
		{
			label: "Metric 1",
			fill: "#33BB55",
			width: 0,
		},
		{
			label: "Metric 2",
			fill: "#B56FAB",
			width: 0,
		},
		{
			label:	"Metric 3",
			fill: "#BB1133",
			width: 0,
		},
	];

	const stack = {groups: [{series: [1, 2, 3], dir: 0}]};
	const plots = [
		makeChart({series, ori: 0}, data),
		makeChart({series, ori: 0, stack}, data),
	];

	document.body.appendChild(document.createElement("div"));

	plots.push(
		makeChart({series, ori: 1}, data),
		makeChart({series, ori: 1, stack}, data),
	);

	document.body.appendChild(document.createElement("div"));
	return plots;
}

function multiGroupOneBar() {
	// multi group, one bar
	let data = [
		["Group A", "Group B", "Group C", "Group D"],
		[1, 2, 3, 10],
	];

	let series = [
		{},
		{
			label: "Metric 1",
			fill: "#33BB55",
			width: 0,
		},
	];

	const stack = {groups: [{series: [1], dir: 0}]};
	const plots = [
		makeChart({series, ori: 0}, data),
		makeChart({series, ori: 0, stack}, data),
	];

	document.body.appendChild(document.createElement("div"));
	return plots;
}

function oneGroupMultiBar() {
	// one group, multi bar
	let data = [
		["Group A"],
		[1],
		[3],
		[5],
	];

	let series = [
		{},
		{
			label: "Metric 1",
			fill: "#33BB55",
			width: 0,
		},
		{
			label: "Metric 2",
			fill: "#B56FAB",
			width: 0,
		},
		{
			label:	"Metric 3",
			fill: "#BB1133",
			width: 0,
		},
	];

	const stack = {groups: [{series: [1, 2, 3], dir: 0}]};
	const plots = [
		makeChart({series, ori: 0}, data),
		makeChart({series, ori: 0, stack}, data),
	];

	document.body.appendChild(document.createElement("div"));
	return plots;
}

function oneGroupOneBar() {
	// one group, one bar
	let data = [
		["Group A"],
		[1],
	];

	let series = [
		{},
		{
			label: "Metric 1",
			fill: "#33BB55",
			width: 0,
		},
	];

	const stack = {groups: [{series: [1], dir: 0}]};
	const plots = [
		makeChart({series, ori: 0}, data),
		makeChart({series, ori: 0, stack}, data),
	];

	document.body.appendChild(document.createElement("div"));
	return plots;
}

function monthlyCloudBill() {
	const data = [
		['Jan', 'Feb', 'Mar', 'Apr'],
		[42, 44, 46, 48], [16, 17, 18, 19], [10, 10, 11, 11], // budget
		[40, 45, 47, 46], [16, 17, 19, 19], [ 9, 10, 22, 12], // actual
	];

	return makeChart({
		id: 'grouped-stacks',
		title: 'Monthly cloud bill ($k) — budget left, actual right',
		ori: 0,
		groupWidth: 0.75,
		distribution: SPACE_AROUND,
		hoverMode: 'group',
		cursor: {focus: {prox: 0}},
		focus: {alpha: 1},
		tooltip: {show: true},
		series: [
			{label: 'Month'},
			{label: 'Budget: compute', fill: '#8ABCE1', width: 0},
			{label: 'Budget: storage', fill: '#9BD3BC', width: 0},
			{label: 'Budget: network', fill: '#F8C18F', width: 0},
			{label: 'Actual: compute', fill: '#3679A8', width: 0},
			{label: 'Actual: storage', fill: '#287A5C', width: 0},
			{label: 'Actual: network', fill: '#BE642A', width: 0},
		],
		stack: {groups: [
			{series: [1, 2, 3], dir: 0}, // budget
			{series: [4, 5, 6], dir: 0}, // actual
		]},
	}, data);
}

export default [{
	steps: [
		plotStep(multiGroupMultiBar),
		plotStep(multiGroupOneBar),
		plotStep(oneGroupMultiBar),
		plotStep(oneGroupOneBar),
		plotStep(monthlyCloudBill),
	],
}];
