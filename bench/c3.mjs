import {eachRow, rowCount} from './server-events.mjs';

export function prepData(packed) {
	const length = rowCount(packed) + 1;
	const columns = ['time', 'cpu', 'ram', 'tcp'].map(name => {
		const column = new Array(length);
		column[0] = name;
		return column;
	});
	eachRow(packed, (time, cpu, ram, tcp, row) => {
		const i = row + 1;
		columns[0][i] = time; columns[1][i] = cpu; columns[2][i] = ram; columns[3][i] = tcp;
	});
	return columns;
}
export function makeChart(columns, host, wait) {
	const chart = c3.generate({bindto: host, size: {width: 1920, height: 600}, title: {text: 'Server Events'},
		data: {x: 'time', xSort: false, columns, names: {cpu: 'CPU', ram: 'RAM', tcp: 'TCP Out'},
			axes: {cpu: 'y', ram: 'y', tcp: 'y2'}, colors: {cpu: 'red', ram: 'blue', tcp: 'green'}},
		// A tick count makes C3 collect and sort every timestamp even with fit disabled.
		axis: {x: {type: 'timeseries', tick: {fit: false, format: '%b %d'}},
			y: {tick: {format: v => `${v}%`}}, y2: {show: true, tick: {format: v => `${v} MB`}}},
		grid: {y: {show: true}}, point: {show: false}, transition: {duration: 0},
		// C3 creates one invisible DOM event rectangle per timestamp for its native interaction layer.
		interaction: {enabled: false},
	});
	if (wait) wait.textContent = 'Done!';
	return chart;
}
export async function updateChart(chart, columns, host, wait) {
	await new Promise(resolve => chart.load({columns, done: resolve}));
	if (wait) wait.textContent = 'Done!';
}
export function resizeChart(chart, size, host, wait) { chart.resize(size); if (wait) wait.textContent = 'Done!'; }
export function destroyChart(chart) { chart.destroy(); }
