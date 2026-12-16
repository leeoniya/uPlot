import {hoverTargets, visibleText} from './hover.mjs';

const series = [
	{key: 'cpu', label: 'CPU', color: 'red', yAxis: 'y'},
	{key: 'ram', label: 'RAM', color: 'blue', yAxis: 'y'},
	{key: 'tcp', label: 'TCP Out', color: 'green', yAxis: 'y2'},
];
const titleHeight = 24;

export function prepData(packed) {
	const fields = packed[0], start = fields + 1;
	const count = (packed.length - start) / fields;
	const x = new Float64Array(count), cpu = new Float64Array(count);
	const ram = new Float64Array(count), tcp = new Float64Array(count);
	for (let i = start, j = 0; i < packed.length; i += fields, j++) {
		x[j] = packed[i] * 60000;
		cpu[j] = Math.round((100 - packed[i + 1]) * 1000) / 1000;
		ram[j] = Math.round(100 * packed[i + 5] / (packed[i + 5] + packed[i + 6]) * 100) / 100;
		tcp[j] = packed[i + 3];
	}
	return {x, cpu, ram, tcp};
}

function marks(input) {
	const width = 1 / devicePixelRatio;
	return series.map(s => benchmarkSwiftplot.line({...s, width, x: input.x, y: input[s.key]}));
}

// An x tooltip interpolates by default. Snap to a real row, including across gaps in time.
function nearest(xs, x) {
	let lo = 0, hi = xs.length - 1;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if (xs[mid] < x) lo = mid + 1;
		else hi = mid;
	}
	return lo > 0 && x - xs[lo - 1] < xs[lo] - x ? lo - 1 : lo;
}

const formatValue = (v, axis) => axis === 'y2' ? `${v.toFixed(2)} MB` : `${v.toFixed(1)}%`;

export function makeChart(input, host, wait) {
	const {plot, time, legend, hover} = benchmarkSwiftplot;
	const title = host.ownerDocument.createElement('div');
	title.textContent = 'Server Events';
	title.style.cssText = `width:1920px;text-align:center;font:bold 16px/${titleHeight}px Arial,sans-serif`;
	host.append(title);
	let native;
	try {
		const instance = plot(host, {
			width: 1920, height: 600 - titleHeight,
			x: time({label: ''}),
			y: {label: '', domain: 'nice', format: v => `${v}%`},
			y2: {label: '', domain: 'nice', format: v => `${v} MB`},
			marks: marks(input),
			use: [legend(), api => {
				native = api;
				return hover({mode: 'x', title: x => new Date(x).toISOString(), value: formatValue,
					snap(x) {
						const xs = api.listed()[0].channels.x[0];
						return xs[nearest(xs, x)];
					},
				})(api);
			}],
		});
		if (wait) wait.textContent = 'Done!';
		return {instance, native, title};
	}
	catch (error) {
		title.remove();
		throw error;
	}
}

export function updateChart(chart, input, host, wait) {
	chart.instance.update({marks: marks(input)});
	if (wait) wait.textContent = 'Done!';
}

export function resizeChart(chart, {width, height}, host, wait) {
	chart.title.style.width = `${width}px`;
	chart.instance.update({width, height: height - titleHeight});
	if (wait) wait.textContent = 'Done!';
}

export function destroyChart(chart) {
	try { chart.instance.destroy(); }
	finally { chart.title.remove(); }
}

export function getHoverPlan({native}, input) {
	const {root, xPx, yPx, xValue} = native;
	const {left, top} = root.getBoundingClientRect();
	const margin = native.margin(), bottom = native.size().height - margin.bottom;
	return {
		targets: hoverTargets(input.x.length, (i, s) => ({
			x: Math.round(left + xPx(input.x[i])),
			y: Math.round(top + Math.max(margin.top + 1, Math.min(bottom - 1, yPx(input[series[s].key][i], series[s].yAxis)))),
		})),
		verify(target) {
			const {seriesIndex} = target, s = series[seriesIndex];
			const index = nearest(input.x, xValue(target.x - left));
			if (Math.abs(xPx(input.x[index]) - xPx(input.x[target.index])) > 1) return null;
			const stamp = new Date(input.x[index]).toISOString(), value = input[s.key][index];
			const formatted = formatValue(value, s.yAxis);
			// SwiftPlot adds hidden copies after the two visible cells to reserve space for bold text.
			for (const row of root.querySelectorAll('div')) {
				const label = row.firstElementChild;
				if (label?.textContent === s.label && visibleText(label) === s.label &&
					visibleText(label.nextElementSibling) === formatted && visibleText(row.parentElement.firstElementChild) === stamp)
					return {index, seriesIndex, value, text: `${s.label}: ${formatted}`};
			}
			return null;
		},
	};
}
