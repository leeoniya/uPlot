import {eachRow} from './server-events.mjs';

export function prepData(packed) {
	const columns = [['time'], ['cpu'], ['ram'], ['tcp']];
	eachRow(packed, (time, cpu, ram, tcp) => {
		columns[0].push(time); columns[1].push(cpu); columns[2].push(ram); columns[3].push(tcp);
	});
	return columns;
}
export function makeChart(columns, host, wait) {
	const chart = c3.generate({bindto: host, size: {width: 1920, height: 600}, title: {text: 'Server Events'},
		data: {x: 'time', columns, names: {cpu: 'CPU', ram: 'RAM', tcp: 'TCP Out'},
			axes: {cpu: 'y', ram: 'y', tcp: 'y2'}, colors: {cpu: 'red', ram: 'blue', tcp: 'green'}},
		axis: {x: {type: 'timeseries', tick: {count: 10, format: '%b %d'}},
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
