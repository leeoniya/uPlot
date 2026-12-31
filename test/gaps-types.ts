import uPlot from '../dist/uPlot.js';

declare const plot: uPlot;
const bands = [{ series: [1, 2], fill: 'red' }, { series: [1, null], dir: 1 }] as const;
plot.setBands(bands);
plot.setBands(plot.bands);
plot.setBands([]);
// @ts-expect-error Band readback does not support in-place edits.
plot.bands[0].series[1] = 3;

const fixed = [[1, 3], [5, 7]] as const;
const series: uPlot.Series = { gaps: fixed };
const paths: uPlot.Series.Paths = {
	gaps: fixed, isolated: [0, 2] as const,
	fill: new Path2D(), fillClip: new Path2D(), bandFill: new Map([['red', new Path2D()]]),
};
// @ts-expect-error The default point filter and band fills share these indices.
paths.isolated?.pop();
const passthrough: uPlot.Series.GapsRefiner = (_u, _si, _lo, _hi, gaps) => gaps;
const extend: uPlot.Series.GapsRefiner = (_u, _si, _lo, _hi, gaps) => {
	// @ts-expect-error The detected list is read-only.
	gaps.push([8, 9]);
	// @ts-expect-error The endpoints are also read-only.
	gaps[0][1]++;
	// @ts-expect-error addGap can update the last pair, even in a shallow copy.
	uPlot.addGap(gaps.slice(), 1, 4);
	const extra: [number, number][] = [];
	uPlot.addGap(extra, 8, 9);
	return gaps.concat(extra);
};

const show: uPlot.Series.Points.Show = (_u, _si, _lo, _hi, gaps) => {
	// @ts-expect-error Point callbacks share the read-only intervals.
	gaps?.pop();
	return true;
};

const indices = [0, 2] as const;
const markers: uPlot.Series = {
	stroke: () => null,
	fill: () => undefined,
	points: {
		stroke: () => undefined,
		fill: () => null,
		show: () => undefined,
		filter(_u, _si, show) {
			// @ts-expect-error Custom drawing can return undefined instead of a boolean.
			const visible: boolean = show;
			return show === false ? indices : null;
		},
		paths(_u, _si, _lo, _hi, selected) {
			// @ts-expect-error The default filter can return indices from the cached line path.
			selected?.pop();
			selected?.slice().pop();
			return null;
		},
	},
};
