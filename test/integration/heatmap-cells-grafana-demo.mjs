import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import '../../scripts/instrument.mjs';
import { comparisonRoot } from '../helpers/heatmap-comparison-fixtures.mjs';
import { cellsFrame, sparseFrames } from '../helpers/heatmap-frames.mjs';
import { cellText } from '../../demos/heatmap-cells-compare.js';
import { colorPieces } from '../../demos/heatmap-cells-echarts.js';
import { createDemo, prepareData } from '../../demos/heatmap-cells-grafana.js';
import { getLargeBinnedHeatmapSeries } from '../../demos/lib/grafanaHeatmap.js';

function graphics() {
	const shapes = new Map();
	return {
		getShapeClass: name => shapes.get(name),
		registerShape: (name, Shape) => shapes.set(name, Shape),
		extendShape: ({ buildPath }) => class {
			constructor({ shape }) { this.shape = shape; }
			buildPath(ctx) { buildPath(ctx, this.shape); }
			transformCoordToLocal(x, y) { return [x, y]; }
		},
		clipRectByRect: (rect, clip) => rect.x < clip.width ? rect : undefined,
	};
}

describe('Grafana ECharts large heatmap', () => {
	it('groups up to 256 distinct counts by value, then draws each cell once in its color path', () => {
		const graphic = graphics();
		for (const n of [256, 257]) {
			const values = Array.from({ length: n }, (_, i) => i + 1);
			const data = prepareData([cellsFrame([values.map(v => v * 60000), Array(n).fill(1), Array(n).fill(2), values])]);
			for (const mode of ['linear', 'sqrt', 'log']) {
				const pieces = colorPieces(1, n, mode);
				const color = value => pieces.find(p => p.lte == null || value <= p.lte).color;
				const series = getLargeBinnedHeatmapSeries(graphic, data, pieces);
				assert.equal(series.data.length, n === 256 ? 256 : new Set(values.map(color)).size);
				const context = {}, painted = [];
				let projections = 0;
				series.data.forEach((row, dataIndex) => {
					const item = series.renderItem({ context, dataIndex, coordSys: { width: n * 10 } }, {
						coord([x, y]) { projections++; return [x / 6000, 20 - y * 10]; },
						visual: key => key === 'color' && color(row[4]),
					});
					assert.equal(item.emphasisDisabled, true);
					const Shape = graphic.getShapeClass(item.type);
					new Shape(item).buildPath({ rect(x, y, w, h) {
						assert.deepEqual([y, w, h], [0, 10.5, 10.5]);
						painted.push([x, item.style.fill]);
					} });
				});
				assert.equal(projections, n + 1 + 2, 'each distinct X and Y edge projects once per render');
				assert.deepEqual(painted.sort((a, b) => a[0] - b[0]), values.map((v, i) => [i * 10, color(v)]));
			}
		}
	});

	it('keeps sparse bounds, moves between cells in one path, and invalidates pixels on zoom', t => {
		const frames = sparseFrames();
		frames[1].data.values[0] = [3, 29, 3];
		const snapshot = structuredClone(frames);
		const root = comparisonRoot('grafana', 800);
		t.after(() => root.remove());
		const graphic = graphics(), events = new Map();
		const plot = {
			on: (name, fn) => events.set(name, fn), off: name => events.delete(name), getZr: () => plot,
			setOption: t.mock.fn(), dispatchAction: t.mock.fn(), resize: t.mock.fn(), dispose: t.mock.fn(),
		};
		const demo = createDemo(root, frames, { graphic, init: () => plot });
		const [option, flags] = plot.setOption.mock.calls[0].arguments;
		const [series] = option.series;
		assert.equal(flags.lazyUpdate, true);
		assert.equal(plot.dispatchAction.mock.calls[0].arguments[0].type, 'takeGlobalCursor');
		assert.deepEqual([series.type, option.xAxis.type, option.yAxis.type, option.yAxis.logBase], ['custom', 'time', 'log', 2]);
		assert.deepEqual([series.zlevel, option.xAxis.zlevel, option.yAxis.zlevel, option.axisPointer.zlevel], [-1, -1, -1, 0]);
		assert.deepEqual(series.data, [[0, 1, 180000, 8, 3], [0, 1, 180000, 8, 29]]);
		const render = (scale, width) => series.renderItem({ context: {}, dataIndex: 0, coordSys: { width } }, {
			coord: ([x, y]) => [scale * x / 60000, 30 - 10 * Math.log2(y)], visual: () => 'red',
		});
		const item = render(10, 31);
		const Shape = graphic.getShapeClass(item.type);
		const target = new Shape(item);
		const hover = root.querySelector('#hover'), hint = hover.textContent;
		function move(x, y) {
			events.get('mousemove')({ target: target.contain(x, y) ? target : undefined });
			return hover.textContent;
		}
		assert.equal(move(5, 25), cellText(0, 60000, 1, 2, 3));
		assert.equal(move(25, 5), cellText(120000, 180000, 4, 8, 3));
		assert.equal(move(15, 5), hint, 'missing time column');
		assert.equal(plot.setOption.mock.callCount(), 1, 'hover does not update the chart');
		events.get('brushEnd')({ areas: [{ coordRange: [[0, 90000], [1, 4]] }] });
		assert.deepEqual(plot.setOption.mock.calls.at(-1).arguments[0], { xAxis: { min: 0, max: 90000 }, yAxis: { min: 1, max: 4 } });
		const zoomed = render(20, 30);
		assert.equal(zoomed.shape.cells.rects, item.shape.cells.rects);
		assert.equal(move(15, 25), cellText(0, 60000, 1, 2, 3));
		assert.equal(move(25, 5), hint, 'clipped cell no longer hits');
		events.get('dblclick')();
		assert.deepEqual(plot.setOption.mock.calls.at(-1).arguments[0], { xAxis: { min: 0, max: 180000 }, yAxis: { min: 1, max: 8 } });
		root.querySelector('#set-data').click();
		assert.notEqual(plot.setOption.mock.calls.at(-1).arguments[0].series[0].renderItem, series.renderItem);
		assert.deepEqual(frames, snapshot);
		demo.destroy();
		assert.equal(events.size, 0);
		assert.equal(plot.dispose.mock.callCount(), 1);
	});
});
