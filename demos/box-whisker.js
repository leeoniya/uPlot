import { plotStep } from './renderDemo.js';
import { loadFixture } from './demoResources.js';
import { stats } from './lib/stats.js';

// Category centers are integers; snap each edge outward to the nearest half-index.
function categoryRange(u, min, max) {
	return min == null || max == null ? [null, null] : [Math.floor(min + 0.5) - 0.5, Math.ceil(max - 0.5) + 0.5];
}

function categoryHighlightPlugin({ className, style = {backgroundColor: "rgba(51,204,255,0.3)"} } = {}) {
	let highlightEl, currIdx, horizontal;

	function init(u) {
		horizontal = u.scales.x.ori == 1;
		highlightEl = document.createElement("div");

		className && highlightEl.classList.add(className);

		uPlot.assign(highlightEl.style, {
			pointerEvents: "none",
			display: "none",
			position: "absolute",
			left: 0,
			top: 0,
			[horizontal ? "width" : "height"]: "100%",
			...style
		});

		u.under.appendChild(highlightEl);
	}

	function update(u, force = false) {
		const idx = u.cursor.left < 0 || u.cursor.top < 0 ? null : u.cursor.idx;
		if (!force && currIdx === idx)
			return;
		currIdx = idx;

		const {style} = highlightEl;
		style.display = idx == null ? "none" : "";
		if (idx == null)
			return;

		const start = u.valToPos(idx - 0.5, "x");
		const end = u.valToPos(idx + 0.5, "x");
		style.transform = `translate${horizontal ? "Y" : "X"}(${Math.round(Math.min(start, end))}px)`;
		style[horizontal ? "height" : "width"] = Math.round(Math.abs(end - start)) + "px";
	}

	return {
		opts: (u, opts) => {
			uPlot.assign(opts, {
				cursor: {
					x: false,
					y: false,
				}
			});
		},
		hooks: {
			init: init,
			setCursor: update,
			draw: u => update(u, true),
		}
	};
}

function boxesPlugin({ gap = 2, stroke = "#000", bodyWidthFactor = 0.7, strokeWidth = 1 } = {}) {
	function drawBoxes(u) {
		const {ctx, data} = u;

		uPlot.orient(u, 1, (series, indices, medians, x, y, valToPosX, valToPosY, xOff, yOff, xDim, yDim, moveTo, lineTo, rect) => {
			const lineWidth = Math.max(1, Math.round(strokeWidth * u.pxRatio));
			const offset = (lineWidth % 2) / 2;
			const snap = pos => Math.round(pos - offset) + offset;
			const posY = value => valToPosY(value, y, yDim, yOff);
			const first = Math.max(0, Math.ceil(x.min));
			const last = Math.min(indices.length - 1, Math.floor(x.max));
			const halfWidth = Math.max(1, Math.round(bodyWidthFactor * (xDim / (x.max - x.min) - gap) / 2));
			const outliers = new Path2D();

			function whisker(center, quartile, end) {
				moveTo(ctx, center, quartile);
				lineTo(ctx, center, end);
				moveTo(ctx, center - halfWidth / 2, end);
				lineTo(ctx, center + halfWidth / 2, end);
			}

			ctx.save();
			ctx.lineWidth = lineWidth;
			ctx.strokeStyle = stroke;
			ctx.lineCap = "butt";
			ctx.lineJoin = "miter";
			ctx.setLineDash([]);
			ctx.beginPath();

			for (let i = first; i <= last; i++) {
				const posX = valToPosX(i, x, xDim, xOff);
				const center = snap(posX);
				const q1 = snap(posY(data[2][i]));
				const q3 = snap(posY(data[3][i]));
				const median = snap(posY(medians[i]));

				rect(ctx, center - halfWidth, Math.min(q1, q3), 2 * halfWidth, Math.abs(q3 - q1));
				moveTo(ctx, center - halfWidth, median);
				lineTo(ctx, center + halfWidth, median);

				// Rounded quartiles can leave no inlier range.
				if (data[4][i] != null && data[5][i] != null) {
					whisker(center, q1, snap(posY(data[4][i])));
					whisker(center, q3, snap(posY(data[5][i])));
				}

				for (const value of data[6][i])
					rect(outliers, posX - 2, posY(value) - 2, 4, 4);
			}

			ctx.fillStyle = "#eee";
			ctx.fill();
			ctx.stroke();
			ctx.fillStyle = stroke;
			ctx.fill(outliers);
			ctx.restore();
		});
	}

	return {
		opts: (u, opts) => {
			uPlot.assign(opts, {
				cursor: {
					points: {
						show: false,
					}
				},
				scales: {
					y: {
						range: (u, dataMin, dataMax) => {
							// TODO: only scan values in x idx0...idx1 range
							let outsMin = Math.min(...u.data[6].map(outs => outs.at(0) ?? Infinity));
							let outsMax = Math.max(...u.data[6].map(outs => outs.at(-1) ?? -Infinity));

							return uPlot.rangeNum(Math.min(dataMin, outsMin), Math.max(dataMax, outsMax), 0.1, true);
						}
					}
				}
			});

			opts.series.forEach(series => {
				series.paths = () => null;
				series.points = {show: false};
			});
		},
		hooks: {
			draw: drawBoxes,
		}
	};
}

const benchmark = "01_run1k";

function summarize({framework, values}) {
	const {median, q1, q3} = stats(values);
	const pad = (q3 - q1) * 1.5;
	const inliers = [];
	const outliers = [];

	for (const value of values.sort((a, b) => a - b)) {
		if (value >= q1 - pad && value <= q3 + pad)
			inliers.push(value);
		else
			outliers.push(value);
	}

	return {framework, median, q1, q3, min: inliers[0], max: inliers.at(-1), outliers};
}

async function makeChart(orientation) {
	const horizontal = orientation == "horizontal";
	const results = await loadFixture('./data/results.json');
	const runs = results
		.filter(run => run.benchmark == benchmark && !run.framework.includes("non-keyed"))
		.map(summarize)
		.sort((a, b) => a.median - b.median)
		.slice(0, 30);

	const libs = runs.map(run => run.framework);
	const data = [
		runs.map((run, i) => i),
		runs.map(run => run.median),
		runs.map(run => run.q1),
		runs.map(run => run.q3),
		runs.map(run => run.min),
		runs.map(run => run.max),
		runs.map(run => run.outliers),
	];

	const opts = {
		width: 800,
		height: horizontal ? 660 : 500,
		title: `${benchmark} (${orientation})`,
		legend: {show: false},
		tooltip: {show: true, markers: {show: false}},
		cursor: {
			drag: {setRange: (u, key, min, max) => key == "x" ? categoryRange(u, min, max) : [min, max]},
		},
		plugins: [
			categoryHighlightPlugin(),
			boxesPlugin()
		],
		axes: [
			{
				side: horizontal ? 3 : 2,
				rotate: horizontal ? 0 : -90,
				space: 10,
				size: uPlot.autoAxisSize,
				grid: {show: false},

				values: (self, vals) => vals.map(v => libs[v]),
			},
			{
				side: horizontal ? 2 : 3,
				size: uPlot.autoAxisSize,
			},
		],
		scales: {
			x: {
				ori: horizontal ? 1 : 0,
				dir: horizontal ? -1 : 1,
				distr: 2,
				time: false,
				range: categoryRange,
			},
			y: {ori: horizontal ? 0 : 1},
		},
		series: [
			{
				label: "Lib",
				value: (self, i) => libs[i],
			},
			{
				label: "Median",
			},
			{
				label: "q1",
			},
			{
				label: "q3",
			},
			{
				label: "min",
			},
			{
				label: "max",
			},
		],
	};

	return new uPlot(opts, data, document.body);
}

const groups = [{
	steps: ["vertical", "horizontal"].map(orientation => ({
		id: orientation,
		breakBefore: orientation == "horizontal" ? 1 : 0,
		...plotStep(() => makeChart(orientation)),
	})),
}];

export default groups;
