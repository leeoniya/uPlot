import {chartHeading, colors, eachRow, keys, labels, rowCount} from './server-events.mjs';

export function prepData(packed) {
	const items = new Array(3 * rowCount(packed));
	eachRow(packed, (x, cpu, ram, tcp, i) => {
		// Without explicit IDs, vis-data generates a UUID for every item.
		const id = 3 * i;
		items[id] = {id, x, y: cpu, group: 'cpu'};
		items[id + 1] = {id: id + 1, x, y: ram, group: 'ram'};
		items[id + 2] = {id: id + 2, x, y: tcp, group: 'tcp'};
	});
	return items;
}
export function validateInput(items, count) {
	if (items.length !== 3 * count || !items.every((p, i) => Number.isFinite(p.x) && Number.isFinite(p.y) && p.group === keys[i % 3]))
		throw new Error('Graph2d requires one item per timestamp and series.');
}
export function makeChart(items, host, wait) {
	chartHeading(host);
	const element = document.createElement('div'); host.append(element);
	const groups = keys.map((id, i) => ({id, content: labels[i], style: `stroke:${colors[i]};stroke-width:1px`,
		options: {yAxisOrientation: i === 2 ? 'right' : 'left'}}));
	const chart = new vis.Graph2d(element, items, groups, {width: '1920px', height: '576px', autoResize: false,
		showCurrentTime: false,
		sort: false, sampling: true, drawPoints: false, interpolation: false,
		dataAxis: {left: {format: v => `${+v.toFixed(1)}%`}, right: {format: v => `${+v.toFixed(2)} MB`}}});
	if (wait) wait.textContent = 'Done!'; return chart;
}
export function updateChart(chart, items, host, wait) {
	chart.setItems(items);
	// Unlike initial construction, setItems retains the previous time window.
	chart.fit({animation: false});
	if (wait) wait.textContent = 'Done!';
}
export function resizeChart(chart, {width, height}, host, wait) {
	chart.setOptions({width: `${width}px`, height: `${height - 24}px`}); chart.redraw();
	if (wait) wait.textContent = 'Done!';
}
export function destroyChart(chart) { chart.destroy(); }
