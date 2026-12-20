import uPlot from '../dist/uPlot.js';

const fixed = [[1, 3], [5, 7]] as const;
const series: uPlot.Series = { gaps: fixed };
const paths: uPlot.Series.Paths = { gaps: fixed };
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
