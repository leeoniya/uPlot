import {hoverTargets, visibleText, nearHoverIndex} from './hover.mjs';

// Globals d3 and deck: d3/dist/d3.min.js and deck.gl/dist.min.js.
const replacements = new WeakMap();
const resizes = new WeakMap();
const pendingRenders = new WeakMap();
const hovers = new WeakMap();

function getHoverPlan(chart, input, host) {
	const hover = hovers.get(chart);
	if (!hover) throw new Error('deck.gl chart is not live.');
	return hover(input);
}
function prepData(packed) {
	const fields = packed[0];
	const count = (packed.length - fields - 1) / fields;
	const data = Object.fromEntries(['x', 'cpu', 'ram', 'tcp'].map(key => [key, new Float64Array(count)]));

	for (let i = fields + 1, j = 0; i < packed.length; i += fields, j++) {
		data.x[j] = packed[i] * 60000;
		data.cpu[j] = Math.round((100 - packed[i + 1]) * 1000) / 1000;
		data.ram[j] = Math.round(100 * packed[i + 5] / (packed[i + 5] + packed[i + 6]) * 100) / 100;
		data.tcp[j] = packed[i + 3];
	}

	return data;
}

function makeChart(data, host, wait) {
	return makeDeckChart(data, host, wait, globalThis.deck);
}

async function makeDeckChart(data, host, wait, deck, webgpuAdapter) {
	const width = 1920;
	const height = 600;
	const margin = {left: 70, right: 80, top: 60, bottom: 40};
	let plotWidth = width - margin.left - margin.right;
	let plotHeight = height - margin.top - margin.bottom;
	const ratio = globalThis.devicePixelRatio || 1;
	const element = host.ownerDocument.createElement('div');
	Object.assign(element.style, {position: 'relative', width: `${width}px`, height: `${height}px`});
	host.append(element);
	const chart = {
		element, context: null, deck: null, svg: null, canvas: null, destroyed: false, error: null,
		getWebGLContexts() {
			return this.context && !this.context.isContextLost() ? [this.context] : [];
		},
	};

	try {
		const x = d3.scaleTime().range([0, plotWidth]);
		const pct = d3.scaleLinear().range([plotHeight, 0]);
		const mb = d3.scaleLinear().range([plotHeight, 0]);
		function setDomains({x: xs, cpu, ram, tcp}) {
			const [cpuMin, cpuMax] = d3.extent(cpu);
			const [ramMin, ramMax] = d3.extent(ram);
			x.domain(xs.length ? [xs[0], xs[xs.length - 1]] : [0, 1]);
			pct.domain(xs.length ? [Math.min(cpuMin, ramMin), Math.max(cpuMax, ramMax)] : [0, 1]).nice();
			mb.domain(xs.length ? d3.extent(tcp) : [0, 1]).nice();
		}
		setDomains(data);
		const colors = ['red', 'blue', 'green'];
		let values = [data.cpu, data.ram, data.tcp];
		const scales = [pct, pct, mb];

		// External contexts are not automatically resized by Deck's animation loop.
		const canvas = chart.canvas = d3.select(element).append('canvas')
			.attr('width', Math.round(plotWidth * ratio)).attr('height', Math.round(plotHeight * ratio))
			.style('position', 'absolute')
			.style('left', `${margin.left}px`).style('top', `${margin.top}px`)
			.style('width', `${plotWidth}px`).style('height', `${plotHeight}px`);
		const gl = chart.context = webgpuAdapter ? null : canvas.node().getContext('webgl2', {antialias: true, depth: false});
		if (!webgpuAdapter && !gl)
			throw new Error('deck.gl benchmark requires WebGL2.');

		const svg = chart.svg = d3.select(element).append('svg')
			.attr('width', width).attr('height', height)
			.style('position', 'absolute').style('left', '0px').style('top', '0px')
			.style('font', '12px Arial, sans-serif');
		svg.append('text').attr('x', width / 2).attr('y', 20)
			.attr('text-anchor', 'middle').attr('font-weight', 'bold').text('Server Events');
		const legend = svg.append('g').selectAll('text').data(['CPU', 'RAM', 'TCP Out']).join('text')
			.attr('x', (_, i) => margin.left + i * 230).attr('y', 43)
			.attr('fill', (_, i) => colors[i]).text(name => name);
		const axes = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);
		const grid = axes.append('g').call(d3.axisLeft(pct).ticks(10).tickSize(-plotWidth).tickFormat(''))
			.call(group => group.select('.domain').remove())
			.call(group => group.selectAll('line').attr('stroke', 'rgba(0,0,0,0.1)'));
		const xAxis = axes.append('g').attr('transform', `translate(0,${plotHeight})`).call(d3.axisBottom(x).ticks(12));
		const pctAxis = axes.append('g').call(d3.axisLeft(pct).ticks(10).tickFormat(value => `${value}%`));
		const mbAxis = axes.append('g').attr('transform', `translate(${plotWidth},0)`)
			.call(d3.axisRight(mb).ticks(10).tickFormat(value => `${value} MB`));

		// Project timestamps in double precision before uploading screen coordinates.
		// Leave PathLayer normalization and connected-line tessellation to deck.gl.
		function makeLayers() {
			const {x: xs, cpu, ram, tcp} = data;
			const paths = values.map(() => new Float64Array(xs.length * 2));
			const [cpuPath, ramPath, tcpPath] = paths;
			for (let j = 0, k = 0; j < xs.length; j++, k += 2) {
				cpuPath[k] = ramPath[k] = tcpPath[k] = x(xs[j]);
				cpuPath[k + 1] = pct(cpu[j]);
				ramPath[k + 1] = pct(ram[j]);
				tcpPath[k + 1] = mb(tcp[j]);
			}
			return paths.map((path, i) => {
				const color = d3.color(colors[i]);
				return new deck.PathLayer({
					id: `series-${i}`, data: xs.length ? [path] : [], getPath: path => path,
					positionFormat: 'XY', coordinateSystem: deck.COORDINATE_SYSTEM.CARTESIAN,
					getColor: [color.r, color.g, color.b, 255],
					widthUnits: 'pixels', getWidth: 1 / ratio, widthMinPixels: 0,
					pickable: false, parameters: {depthCompare: 'always', depthWriteEnabled: false},
				});
			});
		}

		const layers = makeLayers();

		let displayedIndex = null;
		let hoverVersion = 0;
		const cursor = axes.append('g').attr('display', 'none').attr('pointer-events', 'none');
		const rule = cursor.append('line').attr('y1', 0).attr('y2', plotHeight).attr('stroke', 'rgba(0,0,0,0.5)');
		const dots = cursor.selectAll('circle').data(values).join('circle')
			.attr('r', 3).attr('fill', (_, i) => colors[i]);
		svg.on('pointermove.benchmark', event => {
			const [sx, sy] = d3.pointer(event, svg.node());
			if (!data.x.length || sx < margin.left || sx > margin.left + plotWidth || sy < margin.top || sy > margin.top + plotHeight) {
				displayedIndex = null;
				cursor.attr('display', 'none');
				return;
			}
			const j = d3.bisectCenter(data.x, +x.invert(sx - margin.left));
			const cx = x(data.x[j]);
			cursor.attr('display', null);
			rule.attr('x1', cx).attr('x2', cx);
			dots.attr('cx', cx).attr('cy', (column, i) => scales[i](column[j]));
			legend.text((name, i) => `${name}: ${values[i][j].toFixed(i === 0 ? 3 : 2)}${i === 2 ? ' MB' : '%'}`);
			displayedIndex = j;
			hoverVersion++;
		}).on('pointerleave.benchmark', () => {
			displayedIndex = null;
			cursor.attr('display', 'none');
		});

		hovers.set(chart, input => {
			const rect = svg.node().getBoundingClientRect();
			const previousVersion = hoverVersion;
			const tolerance = (data.x.length - 1) / plotWidth;
			const cells = legend.nodes();
			return {
				targets: hoverTargets(data.x.length, (index, seriesIndex) => ({
					x: Math.round(rect.left + margin.left + x(data.x[index])),
					y: Math.round(rect.top + margin.top + Math.max(1, Math.min(plotHeight - 1,
						scales[seriesIndex](values[seriesIndex][index])))),
				})),
				verify(target) {
					const {seriesIndex} = target;
					const index = displayedIndex;
					if (chart.destroyed || chart.error || input !== data || hoverVersion === previousVersion ||
						!nearHoverIndex(index, target, tolerance)) return null;
					const value = values[seriesIndex][index];
					if (!Number.isFinite(value)) return null;
					const expected = `${['CPU', 'RAM', 'TCP Out'][seriesIndex]}: ${value.toFixed(seriesIndex === 0 ? 3 : 2)}${seriesIndex === 2 ? ' MB' : '%'}`;
					const text = visibleText(cells[seriesIndex]);
					return text === expected ? {index, seriesIndex, value, text} : null;
				},
			};
		});

		replacements.set(chart, input => {
			data = input;
			values = [data.cpu, data.ram, data.tcp];
			setDomains(data);
			redrawAxes();
			// Stable layer IDs let Deck transfer native layer state on setProps.
			return makeLayers();
		});

		function redrawAxes() {
			displayedIndex = null;
			grid.call(d3.axisLeft(pct).ticks(10).tickSize(-plotWidth).tickFormat(''))
				.call(group => group.select('.domain').remove())
				.call(group => group.selectAll('line').attr('stroke', 'rgba(0,0,0,0.1)'));
			xAxis.call(d3.axisBottom(x).ticks(12));
			pctAxis.call(d3.axisLeft(pct).ticks(10).tickFormat(value => `${value}%`));
			mbAxis.call(d3.axisRight(mb).ticks(10).tickFormat(value => `${value} MB`));
			dots.data(values);
			cursor.attr('display', 'none');
			legend.text(name => name);
		}

		resizes.set(chart, ({width, height}) => {
			plotWidth = width - margin.left - margin.right;
			plotHeight = height - margin.top - margin.bottom;
			Object.assign(element.style, {width: `${width}px`, height: `${height}px`});
			const backingWidth = Math.round(plotWidth * ratio), backingHeight = Math.round(plotHeight * ratio);
			canvas.attr('width', backingWidth).attr('height', backingHeight)
				.style('width', `${plotWidth}px`).style('height', `${plotHeight}px`);
			// Keep luma's external-context drawing-buffer bookkeeping in sync too.
			chart.deck.device.getDefaultCanvasContext().setDrawingBufferSize(backingWidth, backingHeight);
			gl?.viewport(0, 0, backingWidth, backingHeight);
			x.range([0, plotWidth]);
			pct.range([plotHeight, 0]);
			mb.range([plotHeight, 0]);
			svg.attr('width', width).attr('height', height);
			svg.select('text').attr('x', width / 2);
			xAxis.attr('transform', `translate(0,${plotHeight})`);
			mbAxis.attr('transform', `translate(${plotWidth},0)`);
			rule.attr('y2', plotHeight);
			redrawAxes();
			return {width: plotWidth, height: plotHeight,
				viewState: {target: [plotWidth / 2, plotHeight / 2, 0], zoom: 0}, layers: makeLayers()};
		});

		let ready = false;
		let initialError;
		await new Promise((resolve, reject) => {
			const onError = error => {
				if (chart.destroyed) return;
				chart.error ??= error;
				if (ready) {
					const pending = pendingRenders.get(chart);
					if (pending) { pending.reject(error); return; }
					throw error;
				}
				initialError ??= error;
				reject(error);
			};
			if (gl) canvas.on('webglcontextlost.benchmark', () => onError(new Error('deck.gl WebGL2 context was lost.')));
			chart.deck = new deck.Deck({
				canvas: canvas.node(), width: plotWidth, height: plotHeight,
				// Public in 9.x, though deprecated: attaching gl prevents backend fallback.
				...(webgpuAdapter ? {deviceProps: {type: 'webgpu', adapters: [webgpuAdapter]},
					onDeviceInitialized(device) {
						chart.gpuDevice = device;
						if (device.type !== 'webgpu' || !device.handle?.queue)
													return onError(new Error('deck.gl requires WebGPU without fallback.'));
						chart.getWebGPUDevices = () => chart.gpuDevice ? [chart.gpuDevice.handle] : [];
						chart.onGPUError = event => onError(event.error);
												device.handle.addEventListener('uncapturederror', chart.onGPUError);
					}} : {gl}), useDevicePixels: ratio,
				views: new deck.OrthographicView({id: 'plot', flipY: true}),
				viewState: {target: [plotWidth / 2, plotHeight / 2, 0], zoom: 0},
				controller: false, layers,
				onError,
				onAfterRender({gl: renderedGL}) {
					if (chart.destroyed || (ready && !pendingRenders.has(chart))) return;
					try {
						if (webgpuAdapter) {
							if (!chart.gpuDevice || chart.deck.device !== chart.gpuDevice) throw new Error('deck.gl did not render on the WebGPU device.');
						}
						else {
							if (renderedGL !== gl || gl.isContextLost())
								throw new Error('deck.gl did not render with the supplied WebGL2 context.');
							gl.flush();
							if (gl.getError() !== gl.NO_ERROR)
								throw new Error('deck.gl WebGL2 initial draw failed.');
						}
						if (ready) {
							const pending = pendingRenders.get(chart);
							// Deck receives CSS-size changes through its canvas observer. An
							// immediate redraw can still use the previous viewport dimensions.
							if (pending.width != null && (chart.deck.width !== pending.width || chart.deck.height !== pending.height)) return;
							pending.resolve();
						}
						else resolve();
					}
					catch (error) {
						onError(error);
					}
				},
			});
		});
		// Also catch an error reported in the same turn after the first render.
		if (webgpuAdapter) await chart.gpuDevice.handle.queue.onSubmittedWorkDone();
		if (initialError) throw initialError;
		ready = true;
		if (wait) wait.textContent = 'Done!';
		return chart;
	}
	catch (error) {
		try {
			destroyChart(chart);
		}
		catch (cleanupError) {
			throw new AggregateError([error, cleanupError], 'deck.gl rendering and cleanup failed.', {cause: error});
		}
		throw error;
	}
}

async function updateChart(chart, input, host, wait) {
	await renderChange(chart, () => ({layers: replacements.get(chart)(input)}), wait);
}

async function resizeChart(chart, {width, height}, host, wait) {
	if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 150 || height <= 100)
		throw new Error('deck.gl resize dimensions must leave a positive plot area.');
	await renderChange(chart, () => resizes.get(chart)({width, height}), wait);
}

async function renderChange(chart, change, wait) {
	if (chart.error) throw chart.error;
	if (chart.destroyed) throw new Error('deck.gl is disposed.');
	try {
		await new Promise((resolve, reject) => {
			const props = change();
			pendingRenders.set(chart, {resolve, reject, width: props.width, height: props.height});
			// Deck applies new layers on its next frame. A forced redraw would render the old layers.
			chart.deck.setProps(props);
		});
		if (chart.error) throw chart.error;
		if (wait) wait.textContent = 'Done!';
	}
	finally { pendingRenders.delete(chart); }
}

function destroyChart(chart) {
	if (!chart || chart.destroyed) return;
	chart.destroyed = true;
	pendingRenders.get(chart)?.reject(new Error('deck.gl was disposed before replacement completed.'));
	pendingRenders.delete(chart);
	replacements.delete(chart);
	resizes.delete(chart);
	hovers.delete(chart);
	const errors = [];
	const cleanup = fn => { try { fn(); } catch (error) { errors.push(error); } };
	cleanup(() => chart.svg?.on('.benchmark', null));
	cleanup(() => chart.canvas?.on('.benchmark', null));
	if (chart.onGPUError) cleanup(() => chart.gpuDevice.handle.removeEventListener('uncapturederror', chart.onGPUError));
	chart.onGPUError = null;
	cleanup(() => chart.deck?.finalize());
	cleanup(() => chart.gpuDevice?.destroy());
	chart.gpuDevice = null;
	cleanup(() => chart.context?.getExtension('WEBGL_lose_context')?.loseContext());
	cleanup(() => chart.element.remove());
	chart.deck = chart.context = chart.svg = chart.canvas = null;
	if (errors.length === 1) throw errors[0];
	if (errors.length) throw new AggregateError(errors, 'deck.gl cleanup failed.');
}

export {makeDeckChart, updateChart, resizeChart, getHoverPlan};
export {prepData, makeChart, destroyChart};
