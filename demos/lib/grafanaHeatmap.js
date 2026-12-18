// Copyright 2026 Grafana Labs. Apache-2.0 (see grafanaHeatmap.LICENSE).
// Adapted from grafana/dataviz #790 and #791, main at e37fbee9:
// https://github.com/grafana/dataviz/tree/e37fbee9b7cea9ffe7c1215af34253ff6fac6ac3/plugins/packages/@plugins/grafana-echarts/src/lib/echarts
// JS port of heatmapCellsShape.ts, options/{largeBinnedHeatmap,binnedHeatmap,heatmapVisualMap}.ts
// and the layer split in charts/binnedHeatmap.ts. The demo uses a fixed piecewise scale
// without range handles and reads the hovered cell instead of building a Grafana tooltip.

const HEATMAP_CELLS_SHAPE = 'heatmapCells';
const MAX_VALUE_GROUPS = 256;
export const LARGE_MODE_ZLEVEL = -1;

function registerHeatmapCellsShape(graphic) {
	if (graphic.getShapeClass(HEATMAP_CELLS_SHAPE)) return;

	const CellsPath = graphic.extendShape({
		type: HEATMAP_CELLS_SHAPE,
		shape: { cells: null },
		buildPath(ctx, shape) {
			const { rects } = shape.cells;
			for (let at = 0; at < rects.length; at += 4) {
				if (rects[at + 2] > 0)
					ctx.rect(rects[at], rects[at + 1], rects[at + 2], rects[at + 3]);
			}
		},
	});

	class HeatmapCells extends CellsPath {
		// zrender's path test can't identify the individual rectangle. Search topmost first.
		contain(x, y) {
			const cells = this.shape.cells;
			const [localX, localY] = this.transformCoordToLocal(x, y);
			const { rects } = cells;
			for (let at = rects.length - 4; at >= 0; at -= 4) {
				if (localX >= rects[at] && localX <= rects[at] + rects[at + 2] &&
					localY >= rects[at + 1] && localY <= rects[at + 1] + rects[at + 3] && rects[at + 2] > 0) {
					cells.hit = at / 4;
					return true;
				}
			}
			return false;
		}
	}
	graphic.registerShape(HEATMAP_CELLS_SHAPE, HeatmapCells);
}

function getCellRect(graphic, x0, y0, x1, y1, clip) {
	// Grafana's zero-gap mode closes subpixel seams and keeps cells at least 1px wide.
	return graphic.clipRectByRect({
		x: Math.min(x0, x1),
		y: Math.min(y0, y1),
		width: Math.max(1, Math.abs(x1 - x0) + 0.5),
		height: Math.max(1, Math.abs(y1 - y0) + 0.5),
	}, clip);
}

export function getLargeBinnedHeatmapSeries(graphic, { cells, minX, maxX, minY, maxY }, pieces) {
	registerHeatmapCellsShape(graphic);
	const values = new Set();
	for (const cell of cells) {
		values.add(cell.value);
		if (values.size > MAX_VALUE_GROUPS) break;
	}
	// The comparison's colorPieces() uses (gt, lte] rather than Grafana's [gte, lt).
	const keyOf = values.size > MAX_VALUE_GROUPS
		? value => pieces.findIndex(({ gt, lte }) => (gt == null || value > gt) && (lte == null || value <= lte))
		: value => value;
	const groupOfKey = new Map();
	cells.forEach((cell, index) => {
		const key = keyOf(cell.value);
		let group = groupOfKey.get(key);
		if (!group) {
			group = { cells: [], rects: null, hit: 0 };
			groupOfKey.set(key, group);
		}
		group.cells.push(index);
	});
	const groups = Array.from(groupOfKey.values());
	for (const group of groups)
		group.rects = new Float32Array(group.cells.length * 4);

	const xPixels = new Map(), yPixels = new Map();
	const first = cells[0];
	let render;
	return {
		name: 'Heatmap', type: 'custom', coordinateSystem: 'cartesian2d',
		zlevel: LARGE_MODE_ZLEVEL, animation: false, legendHoverLink: false,
		encode: { x: [0, 2], y: [1, 3], tooltip: [4] },
		data: groups.map(group => [minX, minY, maxX, maxY, cells[group.cells[0]].value]),
		renderItem(params, api) {
			const group = groups[params.dataIndex];
			// ECharts shares one context across all groups in a render, but not across resizes or zooms.
			if (render !== params.context) {
				render = params.context;
				xPixels.clear();
				yPixels.clear();
			}
			function pixelOf(pixels, bound, axis) {
				let pixel = pixels.get(bound);
				if (pixel === undefined) {
					pixel = api.coord(axis === 0 ? [bound, first.yStart] : [first.xStart, bound])[axis];
					pixels.set(bound, pixel);
				}
				return pixel;
			}
			const { rects } = group;
			let previous, x0, y0, x1, y1;
			group.cells.forEach((index, position) => {
				const cell = cells[index];
				if (cell.xStart !== previous?.xStart || cell.xEnd !== previous.xEnd) {
					x0 = pixelOf(xPixels, cell.xStart, 0);
					x1 = pixelOf(xPixels, cell.xEnd, 0);
				}
				if (cell.yStart !== previous?.yStart || cell.yEnd !== previous.yEnd) {
					y0 = pixelOf(yPixels, cell.yStart, 1);
					y1 = pixelOf(yPixels, cell.yEnd, 1);
				}
				previous = cell;
				const rect = getCellRect(graphic, x0, y0, x1, y1, params.coordSys);
				const at = position * 4;
				rects[at] = rect?.x ?? 0;
				rects[at + 1] = rect?.y ?? 0;
				rects[at + 2] = rect?.width ?? 0;
				rects[at + 3] = rect?.height ?? 0;
			});
			return {
				type: HEATMAP_CELLS_SHAPE,
				shape: { cells: group },
				style: { fill: api.visual('color') },
				emphasisDisabled: true,
			};
		},
	};
}
