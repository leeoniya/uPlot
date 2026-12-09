// @lightningchart/lcjs (replaces @arction/lcjs); browser global: lcjs.
// Minified production bundle: dist/lcjs.iife.es2019.js.
// https://lightningchart.com/js-charts/docs/licenses/

// Before makeChart(), supply globalThis.benchmarkLightningChartOptions with:
// - license: your valid vendor-issued license key (never committed here)
// - licenseInformation: vendor-required metadata, if your license needs it
// - timeoutMs: render readiness timeout (default 30000 ms)
// v9's bundle rejects keyless startup, despite the optional license in its typings.
// Keep vendor license enforcement and branding intact. No publication-policy gate.

const owners = new WeakMap();

export function prepData(packed) {
	const fields = packed[0];
	const start = fields + 1;
	const count = (packed.length - start) / fields;
	const x = new Float64Array(count);
	const cpu = new Float64Array(count);
	const ram = new Float64Array(count);
	const tcp = new Float64Array(count);

	for (let i = start, j = 0; i < packed.length; i += fields, j++) {
		x[j] = packed[i] * 60000;
		cpu[j] = Math.round((100 - packed[i + 1]) * 1000) / 1000;
		ram[j] = Math.round(100 * packed[i + 5] / (packed[i + 5] + packed[i + 6]) * 100) / 100;
		tcp[j] = packed[i + 3];
	}

	return {x, cpu, ram, tcp};
}

export async function makeChart(data, host, wait) {

	const options = globalThis.benchmarkLightningChartOptions;
	if (typeof options?.license !== 'string' || !options.license.trim())
		throw new Error('LightningChart requires a user-supplied license in globalThis.benchmarkLightningChartOptions.license.');

	if (!globalThis.lcjs)
		throw new Error('Load @lightningchart/lcjs/dist/lcjs.iife.es2019.js before makeChart().');

	const timeoutMs = options.timeoutMs ?? 30000;
	if (!Number.isFinite(timeoutMs) || timeoutMs <= 0)
		throw new Error('benchmarkLightningChartOptions.timeoutMs must be a positive finite number.');

	const {lightningChart, AxisTickStrategies, AxisScrollStrategies, Themes, disableThemeEffects, SolidLine, SolidFill, ColorRGBA} = globalThis.lcjs;
	const lc = lightningChart({license: options.license, licenseInformation: options.licenseInformation});
	let chart;
	try {
		chart = lc.ChartXY({container: host, theme: disableThemeEffects(Themes.light)});
		owners.set(chart, {lc, timeoutMs});
		chart.setAnimationsEnabled(false);
		const xAxis = chart.getDefaultAxisX()
			.setTickStrategy(AxisTickStrategies.DateTime)
			.setScrollStrategy(AxisScrollStrategies.fitting);
		const percentAxis = chart.getDefaultAxisY()
			.setTitle('CPU / RAM (%)')
			.setScrollStrategy(AxisScrollStrategies.fitting);
		const tcpAxis = chart.addAxisY({opposite: true})
			.setTitle('TCP Out (MB)')
			.setScrollStrategy(AxisScrollStrategies.fitting);
		for (const axis of [xAxis, percentAxis, tcpAxis])
			axis.setAnimationsEnabled(false);

		for (const [name, values, yAxis, color] of [
			['CPU', data.cpu, percentAxis, ColorRGBA(255, 0, 0)],
			['RAM', data.ram, percentAxis, ColorRGBA(0, 0, 255)],
			['TCP Out', data.tcp, tcpAxis, ColorRGBA(0, 128, 0)],
		]) {
			// v9 schema replaces the old dataPattern API. Keep every input sample.
			// addLineSeries disables point markers and area fill.
			const line = chart.addLineSeries({
				xAxis,
				yAxis,
				schema: {
					x: {pattern: 'progressive', storage: Float64Array},
					y: {pattern: null, storage: Float64Array},
				},
				autoSortingEnabled: false,
				// Recommended v9 default: native zoom-dependent grouping of dense data.
				// All samples remain stored; setMaxSampleCount below retains the full input.
				allowDataGrouping: true,
			})
				.setName(name)
				.setStrokeStyle(new SolidLine({thickness: 1, fillStyle: new SolidFill({color})}));

			// Do not use a zero retention limit or append synthetic samples for empty init.
			if (data.x.length)
				line.setMaxSampleCount(data.x.length).appendSamples({x: data.x, y: values});
		}

		await renderReady(chart, timeoutMs);

		if (wait)
			wait.textContent = 'Done!';
		return chart;
	}
	catch (error) {
		if (chart) destroyChart(chart);
		else lc.dispose();
		throw error;
	}
}

function renderReady(chart, timeoutMs, update = () => {}) {
	return new Promise((resolve, reject) => {
		const cleanup = () => {
			clearTimeout(timer);
			chart.engine.removeEventListener('renderframe', rendered);
			chart.removeEventListener('dispose', disposed);
		};
		const rendered = event => {
			if (!event.asyncRenderingPending) {
				cleanup();
				resolve();
			}
		};
		const disposed = () => {
			cleanup();
			reject(new Error('LightningChart was disposed before rendering completed.'));
		};
		const timer = setTimeout(() => {
			cleanup();
			reject(new Error('LightningChart render completion timed out. Check browser graphics support and vendor license diagnostics.'));
		}, timeoutMs);
		// This is the engine's async-work signal, not a GPU fence or presentation ack.
		chart.engine.addEventListener('renderframe', rendered);
		chart.addEventListener('dispose', disposed);
		try { update(); }
		catch (error) { cleanup(); reject(error); }
	});
}

export async function updateChart(chart, input, host, wait) {
	const {timeoutMs} = owners.get(chart);
	await renderReady(chart, timeoutMs, () => {
		chart.getSeries().forEach((line, i) => {
			if (input.x.length)
				line.setMaxSampleCount(input.x.length).setSamples({x: input.x, y: input[['cpu', 'ram', 'tcp'][i]]});
			else
				line.clear();
		});
	});
	if (wait) wait.textContent = 'Done!';
	return chart;
}

export async function resizeChart(chart, size, host, wait) {
	const {timeoutMs} = owners.get(chart);
	// A user-managed container needs an explicit layout after its CSS changes.
	await renderReady(chart, timeoutMs, () => chart.engine.layout());
	if (wait) wait.textContent = 'Done!';
	return chart;
}

export function destroyChart(chart) {
	const owner = owners.get(chart);
	if (owner) {
		owners.delete(chart);
		// Chart disposal alone does not release the shared rendering engine.
		owner.lc.dispose();
	}
}
