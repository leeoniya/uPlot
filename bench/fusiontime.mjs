// fusioncharts@4.2.3: fusioncharts.js, then fusioncharts.timeseries.js.
// https://www.fusioncharts.com/dev/fusiontime/fusiontime-component/y-axis-in-fusiontime
// https://www.fusioncharts.com/dev/fusiontime/fusiontime-data-engine/fusiontime-methods
function prepData(packed) {
	const fields = packed[0];
	const rows = new Array((packed.length - fields - 1) / fields);
	for (let i = fields + 1, j = 0; i < packed.length; i += fields, j++) {
		rows[j] = [
			packed[i] * 60000,
			Math.round((100 - packed[i + 1]) * 1000) / 1000,
			Math.round(100 * packed[i + 5] / (packed[i + 5] + packed[i + 6]) * 100) / 100,
			packed[i + 3],
		];
	}
	return rows;
}

// FusionTime counts both endpoint minutes in the displayed interval.
function minuteSpread(rows) {
	return {unit: 'minute', multiplier: (rows.at(-1)[0] - rows[0][0]) / 60000 + 1};
}

function makeChart(data, host, wait, runtimeOptions) {
	return makeChartWithOptions(data, host, wait, runtimeOptions);
}

async function makeChartWithOptions(data, host, wait, runtimeOptions, {sampled = false} = {}) {
	const handle = {chart: null, store: null};
	let timer;
	const listeners = [];
	try {
		const store = handle.store = new FusionCharts.DataStore();
		// DataStore appends _row_id to input rows. Copy inside timed init so
		// repeated samples can reuse prepData's output without vendor mutation.
		const table = store.createDataTable(data.map(row => row.slice()), [
			// With native calendar bins, %Q makes 4.2.3 cache the gap between the first two
			// timestamps as the minimum bin. Numeric epochs need no parser in this mode.
			{name: 'Time', type: 'date', ...(sampled ? {} : {format: '%Q'})},
			{name: 'CPU', type: 'number'},
			{name: 'RAM', type: 'number'},
			{name: 'TCP Out', type: 'number'},
		], {enableUTC: true});
		const line = value => ({value, type: 'line', aggregation: 'average'});
		const chart = handle.chart = new FusionCharts({
			type: 'timeseries',
			renderAt: host,
			width: 1920,
			height: 600,
			dataFormat: 'json',
			dataSource: {
				chart: {
					animation: 0,
					multiCanvas: false,
					enableUTC: true,
					// Otherwise a two-row chart can omit the first endpoint.
					...(data.length === 2 ? {timeSpread: minuteSpread(data)} : {}),
					paletteColors: '#ff0000,#0000ff,#008000',
				},
				caption: {text: 'Server Events'},
				data: table,
				xAxis: {
					plot: 'Time',
					// The fixture has exactly one row per minute, so each bin retains one sample.
					// Average aggregation remains enabled; larger calendar bins are excluded.
					...(sampled ? {} : {binning: {year: [], month: [], day: [], hour: [], minute: [1], second: [], millisecond: []}}),
				},
				yAxis: [
					{plot: [line('CPU'), line('RAM')], orientation: 'left', format: {suffix: '%'}},
					{plot: [line('TCP Out')], orientation: 'right', format: {suffix: ' MB'}},
				],
				// The two initial rows have empty calendar bins between them.
				plotConfig: {line: {connectNullData: true, style: {
					line: {'stroke-width': 1 / devicePixelRatio},
					anchor: {opacity: 0},
					'anchor:hover': {opacity: 0},
					'anchor:highlight': {opacity: 0},
				}}},
				navigator: {enabled: false},
				extensions: {
					standardRangeSelector: {enabled: false},
					customRangeSelector: {enabled: false},
				},
				legend: {enabled: true, position: 'bottom'},
			},
		});
		await new Promise((resolve, reject) => {
			const on = (name, listener) => {
				listeners.push([name, listener]);
				chart.addEventListener(name, listener);
			};
			on('renderComplete', resolve);
			for (const name of ['dataInvalid', 'dataLoadError'])
				on(name, (event, detail) => reject(new Error(`FusionTime ${name}: ${detail?.error?.message ?? detail?.error ?? detail?.message ?? event?.eventType ?? 'chart initialization failed'}`)));
			timer = setTimeout(() => reject(new Error('FusionTime did not finish rendering within 30 seconds.')), 30000);
			chart.render();
		});
		if (wait)
			wait.textContent = 'Done!';
		return handle;
	}
	catch (error) {
		try { destroyChart(handle); }
		finally { throw error; }
	}
	finally {
		clearTimeout(timer);
		if (handle.chart) {
			for (const [name, listener] of listeners)
				handle.chart.removeEventListener(name, listener);
		}
	}
}

async function updateChart(handle, input, host, wait) {
	const {chart, store} = handle;
	let timer;
	const listeners = [];
	try {
		await new Promise((resolve, reject) => {
			const on = (name, listener) => {
				listeners.push([name, listener]);
				chart.addEventListener(name, listener);
			};
			on('renderComplete', resolve);
			for (const name of ['dataInvalid', 'dataLoadError'])
				on(name, (event, detail) => reject(new Error(`FusionTime ${name}: ${detail?.error?.message ?? detail?.error ?? detail?.message ?? event?.eventType ?? 'chart update failed'}`)));
			timer = setTimeout(() => reject(new Error('FusionTime did not finish rendering within 30 seconds.')), 30000);
			// An empty query selects all rows. Keep the DataStore and its original table.
			store.deleteRows([]);
			store.appendRows(input.map(row => row.slice()));
			const source = {...chart.getJSONData(), data: store.getDataTable()};
			// getJSONData lowercases keys. A stale timeSpread can discard older rows.
			if (source.chart.timespread && input.length >= 2)
				source.chart = {...source.chart, timespread: minuteSpread(input)};
			chart.setJSONData(source);
		});
		if (wait) wait.textContent = 'Done!';
	}
	finally {
		clearTimeout(timer);
		for (const [name, listener] of listeners)
			chart.removeEventListener(name, listener);
	}
}

async function resizeChart(handle, {width, height}, host, wait) {
	const {chart} = handle;
	let timer;
	const listeners = [];
	try {
		await new Promise((resolve, reject) => {
			const on = (name, listener) => {
				listeners.push([name, listener]);
				chart.addEventListener(name, listener);
			};
			// resizeTo schedules work; resized runs as a post-render job in 4.2.3.
			on('resized', (event, detail) => {
				if (Number(detail?.width) === width && Number(detail?.height) === height)
					resolve();
			});
			for (const name of ['resizecancelled', 'dataInvalid', 'dataLoadError'])
				on(name, (event, detail) => reject(new Error(`FusionTime ${name}: ${detail?.error?.message ?? detail?.error ?? detail?.message ?? event?.eventType ?? 'chart resize failed'}`)));
			timer = setTimeout(() => reject(new Error('FusionTime did not finish resizing within 30 seconds.')), 30000);
			chart.resizeTo(width, height);
		});
		if (wait) wait.textContent = 'Done!';
	}
	finally {
		clearTimeout(timer);
		for (const [name, listener] of listeners)
			chart.removeEventListener(name, listener);
	}
}

function destroyChart(handle) {
	const {chart, store} = handle;
	handle.chart = handle.store = null;
	try { chart?.dispose(); }
	finally { store?.dispose(); }
}

export {prepData, makeChart, updateChart, resizeChart, destroyChart, makeChartWithOptions};
