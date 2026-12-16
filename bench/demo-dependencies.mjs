import {frameworkDependencies, moduleDependency} from './framework-runtime.mjs';

const deckVersion = '9.4.2';
const lumaVersion = '9.4.3';

export const demoDependencies = {
	uplot: [
		{path: '../dist/uPlot.iife.min.js'},
		{path: '../dist/uPlot.min.css', type: 'style'},
	],
	'uplot-release': [
		{name: 'uplot', version: '1.6.32', path: 'dist/uPlot.iife.min.js', global: 'uPlot', alias: 'uPlotRelease'},
		{name: 'uplot', version: '1.6.32', path: 'dist/uPlot.min.css', type: 'style'},
	],
	swiftplot: [
		{name: 'swiftplot', version: '0.17.0', path: 'index.mjs', type: 'module', global: 'benchmarkSwiftplot',
			url: 'https://esm.sh/swiftplot@0.17.0?bundle&target=es2022&exports=hover,legend,line,plot,time'},
	],
	d3: [
		{name: 'd3', version: '7.9.2', path: 'dist/d3.min.js'},
	],
	chartjs: [
		{name: 'chart.js', version: '4.6.3', path: 'dist/chart.umd.min.js'},
		{name: '@date-fns/cdn', version: '4.4.0', path: 'cdn.min.js'},
		{name: 'chartjs-adapter-date-fns', version: '3.0.0', path: 'dist/chartjs-adapter-date-fns.min.js'},
	],
	echarts: [
		{name: 'echarts', version: '6.1.0', path: 'dist/echarts.min.js'},
	],
	flot: [
		// The production bundle includes the time plugin and requires jQuery 3.x.
		{name: 'jquery', version: '3.7.1', path: 'dist/jquery.min.js'},
		{name: 'flot', version: '4.2.6', path: 'dist/es5/jquery.flot.js'},
	],
	dygraphs: [
		{name: 'dygraphs', version: '2.2.2', path: 'dist/dygraph.min.js'},
		{name: 'dygraphs', version: '2.2.2', path: 'dist/dygraph.min.css', type: 'style'},
		{path: 'fmtDate.js'},
	],
	apexcharts: [
		{name: 'apexcharts', version: '8.10.1', path: 'dist/apexcharts.min.js'},
		{name: 'apexcharts', version: '8.10.1', path: 'dist/features/renderer-canvas.js'},
	],
	highcharts: [
		{name: 'highcharts', version: '13.1.1', path: 'highcharts.js'},
		{name: 'highcharts', version: '13.1.1', path: 'modules/boost.js'},
	],
	lightweight: [
		{name: 'lightweight-charts', version: '5.4.0', path: 'dist/lightweight-charts.standalone.production.js'},
	],
	plotly: [
		{name: 'plotly.js-dist-min', version: '4.3.1', path: 'plotly.min.js'},
	],
	canvasjs: [
		{name: '@canvasjs/charts', version: '3.18.3', path: 'canvasjs.min.js'},
	],
	zingchart: [
		{name: 'zingchart', version: '2.9.16-1', path: 'zingchart.min.js'},
	],
	amcharts: [
		{name: 'amcharts5-dist', version: '5.25.3', path: 'index.js', url: 'https://cdn.jsdelivr.net/gh/amcharts/amcharts5-dist@5.25.3/index.js'},
		{name: 'amcharts5-dist', version: '5.25.3', path: 'xy.js', url: 'https://cdn.jsdelivr.net/gh/amcharts/amcharts5-dist@5.25.3/xy.js'},
	],
	bokeh: [
		{name: '@bokeh/bokehjs', version: '3.10.2', path: 'build/js/bokeh.min.js'},
		{name: '@bokeh/bokehjs', version: '3.10.2', path: 'build/js/bokeh-gl.min.js'},
		{name: '@bokeh/bokehjs', version: '3.10.2', path: 'build/js/bokeh-api.min.js'},
	],
	d3fc: [
		{name: 'd3', version: '7.9.2', path: 'dist/d3.min.js'},
		{name: 'd3fc', version: '15.2.13', path: 'build/d3fc.min.js'},
	],
	deckgl: [
		{name: 'd3', version: '7.9.2', path: 'dist/d3.min.js'},
		{name: 'deck.gl', version: deckVersion, path: 'dist.min.js'},
	],
	agcharts: [
		{name: 'ag-charts-community', version: '15.0.0', path: 'dist/umd/ag-charts-community.min.js'},
	],
	vega: [
		{name: 'vega', version: '6.4.3', path: 'build/vega.min.js'},
	],
	scichart: [
		{name: 'scichart', version: '6.0.21', path: 'index.min.js'},
		{name: 'scichart', version: '6.0.21', path: '_wasm/scichart.wasm', type: 'wasm', option: 'wasmBinary'},
		{name: 'scichart', version: '6.0.21', path: '_wasm/scichart-nosimd.wasm', type: 'wasm', option: 'wasmNoSimdBinary'},
	],
	lightningchart: [
		{name: '@lightningchart/lcjs', version: '9.1.1', path: 'dist/lcjs.iife.es2019.js'},
	],

	billboard: [
		{name: 'billboard.js', version: '4.1.5', path: 'dist/billboard.pkgd.min.js'},
		{name: 'billboard.js', version: '4.1.5', path: 'dist/billboard.min.css', type: 'style'},
	],
	g2: [
		{name: '@antv/g2', version: '5.4.9', path: 'dist/g2.min.js'},
	],
	syncfusion: [
		['base', '35.2.15'], ['data', '35.2.12'], ['svg-base', '35.2.12'],
		['buttons', '35.2.12'], ['popups', '35.2.17'], ['lists', '35.2.12'],
		['splitbuttons', '35.2.12'], ['inputs', '35.2.17'], ['calendars', '35.2.17'],
		['file-utils', '35.2.12'], ['compression', '35.2.12'], ['pdf-export', '35.2.12'],
		['notifications', '35.2.17'], ['navigations', '35.2.15'], ['excel-export', '35.2.12'],
		['charts', '35.2.15'],
	].map(([module, version]) => ({name: `@syncfusion/ej2-${module}`, version, path: `dist/global/ej2-${module}.min.js`})),
	devextreme: [
		{name: 'devextreme', version: '26.1.7', path: 'js/dx.viz.js', url: 'https://cdn3.devexpress.com/jslib/26.1.7/js/dx.viz.js'},
	],
	jscharting: [
		{name: 'jscharting', version: '3.4.0', path: 'dist/jscharting.js'},
	],
	kendo: [
		{name: 'jquery', version: '4.1.0', path: 'dist/jquery.min.js'},
		{name: '@progress/kendo-ui', version: '2026.4.1214', path: 'umd/kendo.dataviz.min.js'},
	],
	anychart: [
		{name: 'anychart', version: '9.0.0', path: 'dist/js/anychart-core.min.js'},
		{name: 'anychart', version: '9.0.0', path: 'dist/js/anychart-stock.min.js'},
	],
	fusiontime: [
		{name: 'fusioncharts', version: '4.2.3', path: 'fusioncharts.js'},
		{name: 'fusioncharts', version: '4.2.3', path: 'fusioncharts.timeseries.js'},
	],
	chartgpu: [
		{name: 'chartgpu', version: '0.4.0', path: 'index.mjs', type: 'module', global: 'benchmarkChartGPU',
			url: 'https://esm.sh/chartgpu@0.4.0?bundle&target=es2022'},
	],
	googlecharts: [
		// The loader is mutable; prepareRuntime requests frozen runtime release 52.
		{name: 'googlecharts', version: '52', path: 'loader.js', url: 'https://www.gstatic.com/charts/loader.js'},
	],
	...frameworkDependencies,
	idle: [],
};

// These adapters run the single-chart workload only.
// Deck's UMD embeds its own luma classes. The WebGPU adapter must share the same ESM classes as PathLayer.
const deckPins = [`@deck.gl/core@${deckVersion}`,
	...['core', 'engine', 'shadertools', 'gpgpu', 'webgl'].map(pkg => `@luma.gl/${pkg}@${lumaVersion}`)].join(',');
const deckModule = (name, version, global) => ({
	name, version, type: 'module', global, path: 'index.mjs', url: `https://esm.sh/${name}@${version}?target=es2022&deps=${deckPins}`,
});
Object.assign(demoDependencies, {
	'visx-canvas': frameworkDependencies.visx,
	'victory-canvas': frameworkDependencies.victory,
	'deckgl-webgpu': [...demoDependencies.d3,
		deckModule('@deck.gl/core', deckVersion, 'benchmarkDeckCore'),
		deckModule('@deck.gl/layers', deckVersion, 'benchmarkDeckLayers'),
		deckModule('@luma.gl/webgpu', lumaVersion, 'benchmarkDeckGPU'),
	],
	'echarts-gl': [...demoDependencies.echarts, {name: 'echarts-gl', version: '2.1.0', path: 'dist/echarts-gl.min.js'}],
	'nivo-canvas': frameworkDependencies.nivo,
	'observable-plot': [...demoDependencies.d3, {name: '@observablehq/plot', version: '0.6.19', path: 'dist/plot.umd.min.js'}],
	vertexa: [...demoDependencies.d3, {path: 'vendor/vertexa-0.2.0.min.js'}],
	timechart: [...demoDependencies.d3, {name: 'timechart', version: '1.0.0-beta.10', path: 'dist/timechart.min.js'}],
	unovis: [
		moduleDependency('@unovis/ts', '1.8.1', 'benchmarkUnovisLine', null, 'components/line'),
		moduleDependency('@unovis/ts', '1.8.1', 'benchmarkUnovisAxis', null, 'components/axis'),
		moduleDependency('@unovis/ts', '1.8.1', 'benchmarkUnovisContainer', null, 'containers/xy-container'),
		moduleDependency('d3-scale', '4.0.3', 'benchmarkD3Scale'),
	],
	'webgl-plot': [...demoDependencies.d3, {name: 'webgl-plot', version: '1.1.2', path: 'dist/webglplot.umd.js'}],
	chartist: [moduleDependency('chartist', '2.4.0', 'benchmarkChartist'),
		{name: 'chartist', version: '2.4.0', path: 'dist/index.min.css', type: 'style'}],
	vchart: [{name: '@visactor/vchart', version: '2.2.2', path: 'build/index.min.js'}],
	graph2d: [
		{name: 'vis-timeline', version: '8.6.0', path: 'standalone/umd/vis-timeline-graph2d.min.js'},
		{name: 'vis-timeline', version: '8.6.0', path: 'styles/vis-timeline-graph2d.min.css', type: 'style'},
	],
	c3: [
		{name: 'd3', version: '5.16.0', path: 'dist/d3.min.js'},
		{name: 'c3', version: '0.7.20', path: 'c3.min.js'},
		{name: 'c3', version: '0.7.20', path: 'c3.min.css', type: 'style'},
	],
});

// Keep vendor loading identical within each renderer comparison.
demoDependencies['d3-svg'] = demoDependencies.d3;
demoDependencies['d3-minmax'] = demoDependencies.d3;
demoDependencies['d3-svg-minmax'] = demoDependencies.d3;
demoDependencies['plotly-svg'] = demoDependencies.plotly;
demoDependencies['highcharts-svg'] = demoDependencies.highcharts;
demoDependencies['bokeh-canvas'] = demoDependencies.bokeh;
demoDependencies['d3fc-canvas'] = demoDependencies.d3fc;
demoDependencies['g2-webgl'] = [
	...demoDependencies.g2,
	{name: '@antv/g-lite', version: '2.7.3', path: 'dist/index.umd.min.js'},
	{name: '@antv/g-webgl', version: '2.1.4', path: 'dist/index.umd.min.js'},
];

for (const id of ['apexcharts', 'amcharts', 'devextreme', 'anychart', 'fusiontime'])
	demoDependencies[id + '-sampled'] = demoDependencies[id];

// Explicit local imports let the CLI serve shared adapters without source parsing.
export const demoModuleDependencies = {
	'visx-canvas': ['visx', 'server-events', 'lifecycle-frameworks'],
	'victory-canvas': ['victory', 'server-events', 'lifecycle-frameworks'],
	'deckgl-webgpu': ['deckgl'],
	'echarts-gl': ['server-events'],
	'webgl-plot': ['server-events'],
	'elastic': ['server-events', 'lifecycle-frameworks'],
	'graph2d': ['server-events'],
	'vchart': ['server-events'],
	'chartist': ['server-events'],
	'c3': ['server-events'],
	'victory': ['server-events', 'lifecycle-frameworks'],
	'unovis': ['server-events'],
	'timechart': ['server-events'],
	'vertexa': ['server-events'],
	'observable-plot': ['server-events'],
	'nivo-canvas': ['nivo', 'lifecycle-frameworks', 'server-events'],
	'nivo': ['lifecycle-frameworks', 'server-events'],
	'uplot-release': ['uplot'],
	recharts: ['lifecycle-frameworks'],
	muicharts: ['lifecycle-frameworks'],
	financialcharts: ['lifecycle-frameworks'],
	visx: ['lifecycle-frameworks'],
	'apexcharts-sampled': ['apexcharts'],
	'amcharts-sampled': ['amcharts'],
	'devextreme-sampled': ['devextreme'],
	'anychart-sampled': ['anychart'],
	'fusiontime-sampled': ['fusiontime'],
	'd3-svg': ['d3'],
	'd3-minmax': ['d3'],
	'd3-svg-minmax': ['d3'],
	'plotly-svg': ['plotly'],
	'highcharts-svg': ['highcharts'],
	'bokeh-canvas': ['bokeh'],
	'd3fc-canvas': ['d3fc'],
	'g2-webgl': ['g2'],
};

// These comparisons run by explicit --variant selection, not in either default suite.
export const optInRenderers = {
	'deckgl-webgpu': 'deckgl',
	'victory-canvas': 'victory',
	'visx-canvas': 'visx',
};

// Presentation identity is independent of shared adapter/module dependencies.
const benchmarkLibraries = {
	...optInRenderers,
	'uplot-release': 'uplot',
	'echarts-gl': 'echarts',
	'nivo-canvas': 'nivo',
	'd3-svg': 'd3',
	'd3-minmax': 'd3',
	'd3-svg-minmax': 'd3',
	'plotly-svg': 'plotly',
	'highcharts-svg': 'highcharts',
	'bokeh-canvas': 'bokeh',
	'd3fc-canvas': 'd3fc',
	'g2-webgl': 'g2',
	'apexcharts-sampled': 'apexcharts',
	'amcharts-sampled': 'amcharts',
	'devextreme-sampled': 'devextreme',
	'anychart-sampled': 'anychart',
	'fusiontime-sampled': 'fusiontime',
};

export function benchmarkLibraryName(variant) {
	return Object.hasOwn(benchmarkLibraries, variant) ? benchmarkLibraries[variant] : variant;
}

export function benchmarkVariantLabel(variant) {
	return variant === 'uplot-release' ? variant : benchmarkLibraryName(variant);
}

export const demoRestrictions = {
	lightningchart: 'Requires a vendor-issued runtime license key (LIGHTNINGCHART_LICENSE).',

};

export const benchmarkRestrictions = {
	'g2-webgl': 'Disabled after full-data benchmark timeouts, including with fill disabled. The standalone demo remains available.',
	googlecharts: 'Disabled after benchmark timeouts. The standalone demo remains available.',
	jscharting: 'JSCharting 3.4.0 retains destroyed charts and window listeners. Repeated samples accumulate hundreds of MB. The standalone demo remains available.',
};


// The dashboard keeps its earlier update-time order, with the pinned uPlot release immediately after master.
export const dashboardVariants = [
	'uplot',
	'uplot-release',
	'd3-minmax',
	'swiftplot', // No reference timing yet; run with the other min/max Canvas adapters.
	'scichart',
	'chartjs',
	'echarts',
	'd3-svg-minmax',
	'd3',
	'apexcharts-sampled',
	'd3fc',
	'chartgpu',
	'flot',
	'apexcharts',
	'financialcharts',
	'deckgl',
	'agcharts',
	'd3fc-canvas',
	'bokeh',
	'bokeh-canvas',
	'visx',
	'dygraphs',
	'd3-svg',
	'anychart-sampled',
	'plotly',
	'canvasjs',
	'fusiontime-sampled',
	'plotly-svg',
	'devextreme-sampled',
	'highcharts',
	'muicharts',
	'vega',
	'lightweight',
	'billboard',
	'g2',
	'recharts',
	'zingchart',
	'anychart',
	'highcharts-svg',
	'syncfusion',
	'amcharts-sampled',
	'amcharts',
	'kendo',
	'fusiontime',
	'devextreme',
];

// Single-chart reference order: init + update + resize, fastest first. Not all variants support hover.
export const benchmarkVariants = [
	'uplot',
	'uplot-release',
	'swiftplot',
	'd3-minmax',
	'd3-svg-minmax',
	'chartjs',
	'vertexa',
	'webgl-plot',
	'chartgpu',
	'apexcharts-sampled',
	'd3',
	'echarts',
	'flot',
	'timechart',
	'd3fc',
	'financialcharts',
	'd3fc-canvas',
	'deckgl',
	'apexcharts',
	'bokeh',
	'bokeh-canvas',
	'anychart-sampled',
	'scichart',
	'plotly',
	'vchart',
	'fusiontime-sampled',
	'agcharts',
	'd3-svg',
	'plotly-svg',
	'dygraphs',
	'visx',
	'canvasjs',
	'syncfusion',
	'devextreme-sampled',
	'muicharts',
	'amcharts-sampled',
	'echarts-gl',
	'observable-plot',
	'highcharts',
	'lightweight',
	'unovis',
	'vega',
	'elastic',
	'chartist',
	'victory',
	'billboard',
	'recharts',
	'highcharts-svg',
	'anychart',
	'amcharts',
	'zingchart',
	'nivo-canvas',
	'graph2d',
	'g2',
	'nivo',
	'c3',
	'devextreme',
	'kendo',
	'fusiontime',
];

// Primary series renderer, not axes or support probes. Null contexts require runtime evidence.
// "none" means no configured sampling; it does not exclude undocumented vendor optimizations.
export const benchmarkMetadata = {
	'visx-canvas': {sampling: 'none', context: '2d', lossy: false},
	'victory-canvas': {sampling: 'none', context: '2d', lossy: false},
	'deckgl-webgpu': {sampling: 'none', context: 'webgpu', lossy: false},
	'echarts-gl': {sampling: 'none', context: 'webgl', lossy: false, axisRanges: 'adapter-calculated', update: 'clear-and-redraw', resize: 'clear-and-redraw'},
	'webgl-plot': {sampling: 'none', context: 'webgl2', lossy: false},
	'elastic': {sampling: 'none', context: '2d', lossy: false},
	graph2d: {sampling: 'native sampling', context: 'svg', lossy: true},
	vchart: {sampling: 'LTTB', context: '2d', lossy: true},
	'chartist': {sampling: 'none', context: 'svg', lossy: false},
	'c3': {sampling: 'none', context: 'svg', lossy: false},
	'victory': {sampling: 'none', context: 'svg', lossy: false},
	'unovis': {sampling: 'none', context: 'svg', lossy: false},
	'timechart': {sampling: 'none', context: 'webgl2', lossy: false, yAxis: 'shared'},
	'vertexa': {sampling: 'none', context: 'webgpu', lossy: false},
	'observable-plot': {sampling: 'none', context: 'svg', lossy: false, yAxis: 'shared', update: 'rebuild', resize: 'rebuild'},
	'nivo-canvas': {sampling: 'none', context: '2d', lossy: false, yAxis: 'shared'},
	'nivo': {sampling: 'none', context: 'svg', lossy: false, yAxis: 'shared'},
	uplot: {sampling: 'minmax', context: '2d', lossy: false},
	'uplot-release': {sampling: 'minmax', context: '2d', lossy: false},
	swiftplot: {sampling: 'minmax', context: '2d', lossy: false},
	chartjs: {sampling: 'minmax', context: '2d', lossy: false},
	apexcharts: {sampling: 'none', context: '2d', lossy: false},
	'apexcharts-sampled': {sampling: 'LTTB (1920)', context: '2d', lossy: true},
	echarts: {sampling: 'minmax', context: '2d', lossy: false},
	d3: {sampling: 'none', context: '2d', lossy: false},
	'd3-minmax': {sampling: 'minmax', context: '2d', lossy: false},
	'd3-svg': {sampling: 'none', context: 'svg', lossy: false},
	'd3-svg-minmax': {sampling: 'minmax', context: 'svg', lossy: false},
	flot: {sampling: 'none', context: '2d', lossy: false},
	d3fc: {sampling: 'none', context: 'webgl', lossy: false},
	'd3fc-canvas': {sampling: 'none', context: '2d', lossy: false},
	deckgl: {sampling: 'none', context: 'webgl2', lossy: false},
	financialcharts: {sampling: 'none', context: '2d', lossy: false},
	agcharts: {sampling: 'aggregation', context: '2d', lossy: false},
	dygraphs: {sampling: 'none', context: '2d', lossy: false},
	anychart: {sampling: 'none', context: 'svg', lossy: false},
	'anychart-sampled': {sampling: 'avg (calendar)', context: 'svg', lossy: true},
	visx: {sampling: 'none', context: 'svg', lossy: false},
	bokeh: {sampling: 'none', context: 'webgl', lossy: false},
	'bokeh-canvas': {sampling: 'none', context: '2d', lossy: false},
	canvasjs: {sampling: 'none', context: '2d', lossy: false},
	plotly: {sampling: 'none', context: 'webgl', lossy: false},
	'plotly-svg': {sampling: 'simplify', context: 'svg', lossy: true},
	lightweight: {sampling: 'conflation', context: '2d', lossy: true},
	muicharts: {sampling: 'none', context: 'svg', lossy: false},
	fusiontime: {sampling: 'avg (1min)', context: 'svg', lossy: true},
	'fusiontime-sampled': {sampling: 'avg (calendar)', context: 'svg', lossy: true},
	devextreme: {sampling: 'none', context: 'svg', lossy: false},
	'devextreme-sampled': {sampling: 'avg (1px)', context: 'svg', lossy: true},
	vega: {sampling: 'none', context: '2d', lossy: false},
	highcharts: {sampling: 'pixel-distance', context: 'webgl', lossy: true},
	'highcharts-svg': {sampling: 'none', context: 'svg', lossy: false},
	// Auto matched explicit MinMax in the pinned native-output accuracy matrix.
	scichart: {sampling: 'minmax', context: 'webgl2', lossy: false},
	billboard: {sampling: 'none', context: '2d', lossy: false},
	g2: {sampling: 'none', context: '2d', lossy: false},
	'g2-webgl': {sampling: 'none', context: null, lossy: false},
	syncfusion: {sampling: 'pixel-tolerance', context: '2d', lossy: true},
	zingchart: {sampling: 'none', context: '2d', lossy: false},
	amcharts: {sampling: 'none', context: '2d', lossy: false},
	'amcharts-sampled': {sampling: 'avg+distance', context: '2d', lossy: true},
	recharts: {sampling: 'none', context: 'svg', lossy: false},
	kendo: {sampling: 'none', context: '2d', lossy: false},
	chartgpu: {sampling: 'none', context: 'webgpu', lossy: false},
	googlecharts: {sampling: 'none', context: 'svg', lossy: false},
	jscharting: {sampling: 'none', context: 'svg', lossy: false},
	lightningchart: {sampling: 'grouping', context: null, lossy: null},
	idle: {sampling: 'none', context: null, lossy: false},
};

export function dependencyUrl(dependency, base) {
	return dependency.url ?? (dependency.name
		? `https://cdn.jsdelivr.net/npm/${dependency.name}@${dependency.version}/${dependency.path}`
		: new URL(dependency.path, base).href);
}

export function assertDemoAvailable(variant, lightningOptions) {
	if (!Object.hasOwn(demoDependencies, variant))
		throw new Error(`Unknown demo variant: ${variant}`);

	if (variant === 'lightningchart' && (typeof lightningOptions?.license !== 'string' ||
		!lightningOptions.license.trim()))
		throw new Error(`lightningchart: ${demoRestrictions.lightningchart}`);
}

export function assertBenchmarkAvailable(variant, lightningOptions, dashboard = false) {
	assertDemoAvailable(variant, lightningOptions);
	if (Object.hasOwn(benchmarkRestrictions, variant))
		throw new Error(`${variant}: ${benchmarkRestrictions[variant]}`);
	if (dashboard && !dashboardVariants.includes(variant) && variant !== 'lightningchart' && variant !== 'idle')
		throw new Error(`No dashboard benchmark for ${variant}.`);
}
