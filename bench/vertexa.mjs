import {colors, eachRow, labels, rowCount} from './server-events.mjs';

export function prepData(packed) {
	const count = rowCount(packed);
	const x = new Array(count), ys = [new Array(count), new Array(count), new Array(count)];
	eachRow(packed, (time, cpu, ram, tcp, i) => {
		x[i] = time; ys[0][i] = cpu; ys[1][i] = ram; ys[2][i] = tcp;
	});
	return ys.map((y, i) => ({type: 'scatter', mode: 'lines', name: labels[i], x, y,
		yaxis: i === 2 ? 'y2' : 'y', line: {color: colors[i], widthPx: 1}}));
}
export function validateInput(traces, count) {
	if (traces.length !== 3 || !traces.every(t => [t.x, t.y].every(a => a.length === count && a.every(Number.isFinite))))
		throw new Error('Vertexa requires three complete XY traces.');
}
export async function makeChart(traces, host, wait) {
	const chart = new benchmarkVertexa.Chart(host, {width: 1920, height: 600, traces, layout: {
		title: 'Server Events', xaxis: {type: 'time'}, yaxis: {type: 'linear', title: '%'},
		yaxis2: {type: 'linear', title: 'MB'}, legend: {show: true},
	}});
	try {
		// The public constructor does not expose readiness. The pinned build's initialization promise
		// settles after its first render, even on failure. Check the device and axes before reporting success.
		await chart.initPromise;
		const canvas = host.querySelector('canvas');
		const device = canvas?.getContext('webgpu')?.getConfiguration()?.device;
		if (!device || !host.querySelector('svg text')) throw new Error('Vertexa did not initialize its GPU chart.');
		await device.queue.onSubmittedWorkDone();
		if (wait) wait.textContent = 'Done!';
		return {chart, getWebGPUDevices: () => [device]};
	}
	catch (error) { chart.destroy(); throw error; }
}
export function updateChart({chart}, traces, host, wait) { chart.setTraces(traces); if (wait) wait.textContent = 'Done!'; }
export function resizeChart({chart}, {width, height}, host, wait) { chart.setSize(width, height); if (wait) wait.textContent = 'Done!'; }
export function destroyChart({chart}) { chart.destroy(); }
