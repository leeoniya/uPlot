import {chartHeading, eachRow} from './server-events.mjs';

export function prepData(packed) {
	const base = packed[packed[0] + 1] * 60000;
	const n = (packed.length - packed[0] - 1) / packed[0];
	const lines = Array.from({length: 3}, () => new Float32Array(n * 2));
	let j = 0;
	eachRow(packed, (time, cpu, ram, tcp) => {
		// Relative seconds preserve minute spacing in the GPU's Float32 input.
		lines[0][j] = lines[1][j] = lines[2][j] = (time - base) / 1000;
		lines[0][j + 1] = cpu; lines[1][j + 1] = ram; lines[2][j + 1] = tcp; j += 2;
	});
	return {base, lines};
}
export function validateInput({base, lines}, count) {
	if (!Number.isFinite(base) || lines.length !== 3 || !lines.every(a => a.length === 2 * count && a.every(Number.isFinite)))
		throw new Error('webgl-plot requires three interleaved XY buffers.');
}
function maxY(points) {
	let max = 0;
	for (let i = 1; i < points.length; i += 2) max = Math.max(max, points[i]);
	return max;
}
function layout(c, width, height) {
	const w = width - 140, h = height - 70;
	c.canvas.style.cssText = `position:absolute;left:65px;top:10px;width:${w}px;height:${h}px`;
	const bw = Math.round(w * devicePixelRatio), bh = Math.round(h * devicePixelRatio);
		if (c.canvas.width !== bw) c.canvas.width = bw;
		if (c.canvas.height !== bh) c.canvas.height = bh;
	c.gl.viewport(0, 0, c.canvas.width, c.canvas.height);
	c.svg.attr('width', width).attr('height', height - 24);
	c.x.range([0, w]); c.percent.range([h, 0]); c.mb.range([h, 0]);
	c.bottom.attr('transform', `translate(65,${10 + h})`).call(d3.axisBottom(c.x));
	c.left.attr('transform', 'translate(65,10)').call(d3.axisLeft(c.percent).tickFormat(v => `${v}%`));
	c.right.attr('transform', `translate(${65 + w},10)`).call(d3.axisRight(c.mb).tickFormat(v => `${v} MB`));
	c.gl.clear(c.gl.COLOR_BUFFER_BIT); c.plot.draw();
	c.width = width; c.height = height;
}
export function updateChart(c, {base, lines}, host, wait) {
	const seconds = lines[0].at(-2);
	c.x.domain([base, base + seconds * 1000]);
	c.percent.domain([0, Math.max(maxY(lines[0]), maxY(lines[1])) || 1]).nice();
	c.mb.domain([0, maxY(lines[2]) || 1]).nice();
	const colors = [[1, 0, 0, 1], [0, 0, 1, 1], [0, 0.5, 0, 1]];
	c.plot.initLines(lines.map((points, i) => ({points, color: colors[i], thickness: 1,
		scale: [2 / seconds, 2 / (i === 2 ? c.mb : c.percent).domain()[1]], offset: [-1, -1], enabled: true})));
	layout(c, c.width, c.height);
	if (wait) wait.textContent = 'Done!';
}
export function makeChart(input, host, wait) {
	chartHeading(host);
	const surface = d3.select(host).append('div').style('position', 'relative');
	const svg = surface.append('svg'), canvas = surface.append('canvas').node();
	const gl = canvas.getContext('webgl2', {antialias: true});
	if (!gl) throw new Error('webgl-plot requires WebGL2.');
	const c = {svg, canvas, gl, plot: new webglplot.UnifiedLinePlot(gl, 3), width: 1920, height: 600,
		bottom: svg.append('g'), left: svg.append('g'), right: svg.append('g'), x: d3.scaleUtc(), percent: d3.scaleLinear(), mb: d3.scaleLinear()};
	try { updateChart(c, input, host, wait); return c; }
	catch (error) { destroyChart(c); throw error; }
}
export function resizeChart(c, {width, height}, host, wait) { layout(c, width, height); if (wait) wait.textContent = 'Done!'; }
export function destroyChart(c) { c.plot.cleanup(); }
