// amcharts/amcharts5-dist: use index.js and xy.js from the same release tag.
// The npm entry points require a bundler.
// Free linkware use requires the original LICENSE and unmodified branding.
// https://www.amcharts.com/docs/v5/getting-started/root-element/

export function prepData(packed) {
	const fields = packed[0];
	const start = fields + 1;
	const data = new Array((packed.length - start) / fields);

	for (let i = start, j = 0; i < packed.length; i += fields, j++) {
		data[j] = {
			date: packed[i] * 60000,
			cpu: Math.round((100 - packed[i + 1]) * 1000) / 1000,
			ram: Math.round(100 * packed[i + 5] / (packed[i + 5] + packed[i + 6]) * 100) / 100,
			tcp: packed[i + 3],
		};
	}

	return data;
}

async function waitForRender(root, change) {
	let listener;
	try {
		await new Promise(resolve => {
			listener = root.events.on('frameended', () => {
				// Root clears animationTime after dispatching its last frameended event.
				queueMicrotask(() => { if (root.animationTime === null) resolve(); });
			});
			change?.();
		});
	}
	finally { listener?.dispose(); }
}

export function makeChart(data, host, wait, runtimeOptions) {
	return makeChartWithOptions(data, host, wait, runtimeOptions);
}

export async function makeChartWithOptions(data, host, wait, runtimeOptions, {sampling = false} = {}) {
	const {am5, am5xy} = globalThis;
	if (!am5 || !am5xy)
		throw new Error('Load the amCharts 5 index.js and xy.js browser bundles before makeChart().');

	const root = am5.Root.new(host);
	try {
		root.autoResize = false;

		// The default theme has no series animations. Do not load Animated or call appear().
		const chart = root.container.children.push(am5xy.XYChart.new(root, {
			layout: root.verticalLayout,
		}));
		const xAxis = chart.xAxes.push(am5xy.DateAxis.new(root, {
			groupData: sampling,
			...(sampling ? {groupCount: 1920} : {}),
			interpolationDuration: 0,
			renderer: am5xy.AxisRendererX.new(root, {}),
		}));
		const percentAxis = chart.yAxes.push(am5xy.ValueAxis.new(root, {
			numberFormat: "#' %'",
			interpolationDuration: 0,
			renderer: am5xy.AxisRendererY.new(root, {opposite: false}),
		}));
		const tcpAxis = chart.yAxes.push(am5xy.ValueAxis.new(root, {
			numberFormat: "#' MB'",
			interpolationDuration: 0,
			renderer: am5xy.AxisRendererY.new(root, {opposite: true}),
		}));

		for (const [name, field, yAxis, color] of [
			['CPU', 'cpu', percentAxis, 0xff0000],
			['RAM', 'ram', percentAxis, 0x0000ff],
			['TCP Out', 'tcp', tcpAxis, 0x008000],
		]) {
			const series = chart.series.push(am5xy.LineSeries.new(root, {
				name,
				xAxis,
				yAxis,
				valueXField: 'date',
				valueYField: field,
				stroke: am5.color(color),
				fill: am5.color(color),
				interpolationDuration: 0,
				stateAnimationDuration: 0,
				...(sampling ? {valueYGrouped: 'average', minDistance: 1} : {
					// Keep every line segment at its original timestamp.
					minDistance: 0,
					exactLocationX: true,
				}),
			}));
			series.strokes.template.setAll({strokeWidth: 1});
			series.data.setAll(data);
		}

		const legend = chart.children.push(am5.Legend.new(root, {}));
		legend.data.setAll(chart.series.values);

		await waitForRender(root);

		if (wait)
			wait.textContent = 'Done!';
		return root;
	}
	catch (error) {
		root.dispose();
		throw error;
	}
}

export async function updateChart(root, input, host, wait) {
	const chart = root.container.children.getIndex(0);
	await waitForRender(root, () => {
		const axis = chart.xAxes.getIndex(0);
		const regroup = axis.get('groupData') && chart.series.getIndex(0).data.values.length > 0;
		chart.series.each(series => series.data.setAll(input));
		// amCharts picks the interval before it updates the visible range. Recheck it before reporting readiness.
		if (regroup) root.events.once('frameended', () => axis.markDirtyValues());
	});
	if (wait) wait.textContent = 'Done!';
}

export async function resizeChart(root, {width, height}, host, wait) {
	// The harness sets host CSS before this call; Root measures that host.
	await waitForRender(root, () => root.resize());
	if (wait) wait.textContent = 'Done!';
}

export function destroyChart(chart) {
	chart.dispose();
}
