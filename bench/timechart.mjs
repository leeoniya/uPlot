import {colors, eachRow, sharedLabels, tcpFactor} from './server-events.mjs';

export function prepData(packed) {
	const baseTime = packed[packed[0] + 1] * 60000;
	const series = sharedLabels.map((name, i) => ({name, color: colors[i], data: []}));
	eachRow(packed, (time, cpu, ram, tcp) => {
		const x = time - baseTime;
		series[0].data.push({x, y: cpu});
		series[1].data.push({x, y: ram});
		series[2].data.push({x, y: tcp * tcpFactor});
	});
	return {baseTime, series};
}
export function validateInput({baseTime, series}, count) {
	if (!Number.isFinite(baseTime) || series.length !== 3 || !series.every(s => s.data.length === count && s.data.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))))
		throw new Error('TimeChart requires a time origin and three complete series.');
}
const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
export async function makeChart({baseTime, series}, host, wait) {
	const title = document.createElement('b'), element = document.createElement('div');
	title.textContent = 'Server Events';
	Object.assign(element.style, {width: '1920px', height: '576px'});
	host.append(title, element);
	// TimeChart installs its own array prototype to track uploads. Give it an owned array.
	const chart = new TimeChart(element, {baseTime, series: series.map(s => ({...s, data: s.data.slice()})),
		lineWidth: 1, xRange: 'auto', yRange: 'auto', xScaleType: d3.scaleUtc});
	await frame();
	if (wait) wait.textContent = 'Done!';
	return {element, chart};
}
export async function updateChart({chart}, {series}, host, wait) {
	for (const [i, s] of series.entries()) {
		const data = chart.options.series[i].data;
		data.splice(0, data.length);
		for (const point of s.data) data.push(point);
	}
	chart.update();
	await frame();
	if (wait) wait.textContent = 'Done!';
}
export async function resizeChart({chart, element}, {width, height}, host, wait) {
	Object.assign(element.style, {width: `${width}px`, height: `${height - 24}px`});
	chart.onResize();
	await frame();
	if (wait) wait.textContent = 'Done!';
}
export function destroyChart({chart}) { chart.dispose(); }
