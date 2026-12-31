// Compile-only regression: tsc --strict --noEmit --target es2020 --module nodenext test/scale-scan-types.ts
import uPlot from '../dist/uPlot.js';
import type uPlotCjs = require('../dist/uPlot.js');

declare const u: uPlot;

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type Assert<T extends true> = T;

type SameConstructor = Assert<Equal<typeof uPlot, typeof uPlotCjs>>;

const full: uPlot.ScanResult = uPlot.scan(u, 'y');
const windowed: uPlot.ScanResult = uPlot.scan(u, 'y', 0, 10);
const nullIndices: uPlot.ScanResult = uPlot.scan(u, 'y', null, null);
const omittedStart: uPlot.ScanResult = uPlot.scan(u, 'y', undefined, 10, false);
const cached: uPlot.ScanResult = uPlot.scan(u, 'y', null, undefined, true);

const enabled: uPlot.Scale.Scan = true;
const disabled: uPlot.Scale.Scan = false;
const configured: uPlot.Scale.Scan = { minAbs: 2 };
const defaultConfig: uPlot.Scale.Scan = {};
const undefinedCutoff: uPlot.Scale.Scan = { minAbs: undefined };
const config: uPlot.Scale.Scan.Config = { minAbs: 0 };
const configuredAsinhScale: uPlot.Scale = { distr: 4, scan: configured };
type ScanCutoff = Assert<Equal<uPlot.Scale.Scan.Config['minAbs'], number | undefined>>;
// @ts-expect-error The cutoff must be numeric.
const stringCutoff: uPlot.Scale.Scan = { minAbs: '2' };
// @ts-expect-error The cutoff is optional, not nullable.
const nullCutoff: uPlot.Scale.Scan = { minAbs: null };
// @ts-expect-error The scanner configuration uses minAbs, not cutoff.
const obsoleteCutoff: uPlot.Scale.Scan = { cutoff: 2 };
const emptyRange = [null, null] as const;
const empty: uPlot.Scale.Scan = () => emptyRange;
const pureHelper: uPlot.Scale.Scan = uPlot.scan;
const asinh: uPlot.Scale.Scan = self => {
	[self.series[1].min, self.series[1].max] = [-100, 100];
	return [-100, 100, 3];
};
const noQualifyingValue: uPlot.Scale.Scan = self => {
	[self.series[1].min, self.series[1].max] = [-10, 10];
	return [-10, 10, null];
};
const asinhScale: uPlot.Scale = { distr: 4, scan: asinh };
const noQualifyingAsinhScale: uPlot.Scale = { distr: 4, scan: noQualifyingValue };
type ScanMinAbs = Assert<Equal<uPlot.ScanResult[2], number | null | undefined>>;
type SeriesMinAbs = Assert<Equal<uPlot.Series['minAbs'], number | null | undefined>>;
type FacetMinAbs = Assert<Equal<uPlot.Series.Facet['minAbs'], number | null | undefined>>;
type SeriesHasNoPrivateMinAbs = Assert<Equal<Extract<'_minAbs', keyof uPlot.Series>, never>>;
type FacetHasNoPrivateMinAbs = Assert<Equal<Extract<'_minAbs', keyof uPlot.Series.Facet>, never>>;
type ScaleHasNoMinAbsCache = Assert<Equal<Extract<'minAbs' | '_minAbs' | '_absCut', keyof uPlot.Scale>, never>>;

const seriesMinAbs: number | null | undefined = u.series[1].minAbs;
const facetMinAbs: number | null | undefined = u.series[1].facets![1].minAbs;
for (const minAbs of [3, null, undefined]) {
	const series: uPlot.Series = { minAbs };
	const facet: uPlot.Series.Facet = { scale: 'y', minAbs };
	u.series[1].minAbs = minAbs;
	u.series[1].facets![1].minAbs = minAbs;
}
// @ts-expect-error Cached statistics must be numeric or nullish.
const stringSeriesMinAbs: uPlot.Series = { minAbs: '3' };
// @ts-expect-error Cached statistics must be numeric or nullish.
const stringFacetMinAbs: uPlot.Series.Facet = { scale: 'y', minAbs: '3' };
// @ts-expect-error Scales do not publish an aggregate minAbs cache.
const scaleMinAbs: uPlot.Scale = { minAbs: 3 };

const opts: uPlot.Options = {
	width: 400,
	height: 300,
	series: [
		{ scan: false },
		{ scan: true },
		{ auto: false },
		{ auto: true },
		{ scan: false, auto: true },
		{ scan: true, auto: false },
	],
	scales: {
		x: { time: false },
		y: {
			auto: false,
			scan: (self, scaleKey, i0, i1, viaAutoScaleX) => {
				type Self = Assert<Equal<typeof self, uPlot>>;
				type Key = Assert<Equal<typeof scaleKey, string>>;
				type Start = Assert<Equal<typeof i0, number | null | undefined>>;
				type End = Assert<Equal<typeof i1, number | null | undefined>>;
				type Reset = Assert<Equal<typeof viaAutoScaleX, boolean | undefined>>;
				return uPlot.scan(self, scaleKey, i0, i1, true);
			},
		},
		backend: {
			auto: true,
			scan: false,
			range: (self, min, max, scaleKey) => {
				type Min = Assert<Equal<typeof min, number | null>>;
				type Max = Assert<Equal<typeof max, number | null>>;
				return [min ?? 0, max ?? 100];
			},
		},
		fullDomain: {
			scan: (self, scaleKey) => uPlot.scan(self, scaleKey, null, null, true),
		},
	},
};

type SeriesScan = Assert<Equal<uPlot.Series['scan'], boolean | undefined>>;
type SeriesAuto = Assert<Equal<uPlot.Series['auto'], boolean | undefined>>;
type FacetScan = Assert<Equal<uPlot.Series.Facet['scan'], boolean | undefined>>;
type FacetAuto = Assert<Equal<uPlot.Series.Facet['auto'], boolean | undefined>>;

const facetOptions: uPlot.Series.Facet[] = [
	{ scale: 'x' },
	{ scale: 'y', scan: true },
	{ scale: 'y', scan: false },
	{ scale: 'y', auto: true },
	{ scale: 'y', auto: false },
	{ scale: 'y', scan: false, auto: true },
	{ scale: 'y', scan: true, auto: false },
];

const mode2: uPlot.Options = {
	width: 400,
	height: 300,
	mode: 2,
	series: [{}, { scan: true, auto: false, facets: facetOptions }],
};

u.addSeries({ scan: false });
u.addSeries({ auto: false });
u.addSeries({ scan: true, auto: false, facets: facetOptions });

const custom: uPlot.Scale.Scan = self => {
	const bounds: uPlot.Range.MinMax = [10, 20];
	[self.series[1].min, self.series[1].max] = bounds;
	return bounds;
};

const faceted: uPlot.Scale.Scan = self => {
	const facet = self.series[1].facets![1];
	const bounds: uPlot.Range.MinMax = [null, null];
	[facet.min, facet.max] = bounds;
	[self.series[1].min, self.series[1].max] = bounds;
	return bounds;
};

u.setScale('y', { min: 0, max: 100 });
u.setScale('y', { min: null, max: null });
u.setScale('y', { min: 0, max: null });
u.setScale('y', { min: null, max: 100 });

u.setRange('y', 0, 100);
u.setRange('y', null, null);
u.setRange('y', 0, null);
u.setRange('y', null, 100);

type SetRangeBounds = Assert<Equal<Parameters<uPlot['setRange']>, [string, number | null, number | null]>>;

type NumDecArgs = Assert<Equal<Parameters<typeof uPlot.numDec>, [readonly (number | null)[]]>>;
const splitDecimals: number = uPlot.numDec([0, 0.125, null, 0.25]);
const readonlyDecimals: number = uPlot.numDec([0, 0.125, null] as const);
const ticks = [0, 0.125, 0.25] as const;
const axis: uPlot.Axis = {
	splits: () => ticks,
	filter: (_u, splits) => splits,
	values: (_u, splits) => splits,
	size: (self, values, i) => uPlot.axisSize(self, values, i),
};
type FmtNum = Assert<Equal<typeof uPlot.fmtNum, NonNullable<uPlot.Options['fmtNum']>>>;
const tickLabel: string = uPlot.fmtNum(0.25, splitDecimals);
const legendValue: string = uPlot.fmtNum(0.25);
// @ts-expect-error numDec accepts splits, not an increment.
uPlot.numDec(0.25);
// @ts-expect-error The splits are required.
uPlot.numDec();

type RangePad = Assert<Equal<uPlot.Range.Limit['pad'], number | undefined>>;
type RangeHard = Assert<Equal<uPlot.Range.Limit['hard'], number | undefined>>;
type RangeSoft = Assert<Equal<uPlot.Range.Limit['soft'], number | undefined>>;
type RangeFlat = Assert<Equal<uPlot.Range.Config['flat'], number | undefined>>;
type RangeMin = Assert<Equal<uPlot.Range.Config['min'], uPlot.Range.Limit | undefined>>;
type RangeMax = Assert<Equal<uPlot.Range.Config['max'], uPlot.Range.Limit | undefined>>;
type RangeZeroIf = Assert<Equal<uPlot.Range.Config['zeroIf'], number | undefined>>;

const defaultRange: uPlot.Range.Config = {};
const undefinedLimits: uPlot.Range.Config = { min: undefined, max: undefined };
const undefinedOptions: uPlot.Range.Config = {
	min: { pad: undefined, hard: undefined, soft: undefined },
	max: { pad: undefined, hard: undefined, soft: undefined },
	zeroIf: undefined,
	flat: undefined,
};
for (const range of [defaultRange, undefinedLimits, undefinedOptions]) {
	uPlot.rangeNum(20, 80, range);
	const scale: uPlot.Scale = { range };
}
const softRange: uPlot.Range.Config = {
	min: { soft: 10, pad: 0.1 },
	max: { soft: 100, hard: 120 },
	zeroIf: 0,
};
uPlot.rangeNum(20, 80, softRange);
const softRangeScale: uPlot.Scale = { range: softRange };

// @ts-expect-error Bounds must be numbers or null, not undefined.
u.setRange('y', undefined, 100);
// @ts-expect-error Bounds must be numbers or null, not undefined.
u.setRange('y', 0, undefined);
// @ts-expect-error Both bound arguments are required.
u.setRange('y', 0);

// @ts-expect-error Series participation is boolean, not a scale scan callback.
const seriesCallback: uPlot.Series = { scan: () => [0, 1] };
// @ts-expect-error Series participation cannot be numeric.
const seriesNumber: uPlot.Series = { scan: 1 };
// @ts-expect-error Series participation cannot be a string.
u.addSeries({ scan: 'false' });
// @ts-expect-error The deprecated series alias still requires a boolean.
const seriesAutoCallback: uPlot.Series = { auto: () => true };
// @ts-expect-error The deprecated series alias cannot be numeric.
const seriesAutoNumber: uPlot.Series = { auto: 0 };
// @ts-expect-error Facet participation is boolean, not a scale scan callback.
const facetCallback: uPlot.Series.Facet = { scale: 'y', scan: () => [0, 1] };
// @ts-expect-error Facet participation cannot be numeric.
const facetNumber: uPlot.Series.Facet = { scale: 'y', scan: 1 };
// @ts-expect-error Facet participation cannot be a string.
const facetString: uPlot.Series.Facet = { scale: 'y', scan: 'false' };
// @ts-expect-error The deprecated facet alias still requires a boolean.
const facetAutoCallback: uPlot.Series.Facet = { scale: 'y', auto: () => true };
// @ts-expect-error The deprecated facet alias cannot be a string.
const facetAutoString: uPlot.Series.Facet = { scale: 'y', auto: 'true' };

// @ts-expect-error Scan callbacks return aggregate extrema, not an enable/disable flag.
const booleanCallback: uPlot.Scale.Scan = () => true;
// @ts-expect-error Per-series arrays are not the scan callback contract.
const perSeries: uPlot.Scale.Scan = () => [[0, 1], null];
// @ts-expect-error Index arguments are numeric or nullish.
uPlot.scan(u, 'y', '0');
// @ts-expect-error Cache opt-in is a boolean.
uPlot.scan(u, 'y', null, null, 'true');
// @ts-expect-error Scan callbacks must accept an omitted viaAutoScaleX argument.
const requiredResetArgument: uPlot.Scale.Scan = (self: uPlot, key: string, i0: number | null | undefined, i1: number | null | undefined, viaAutoScaleX: boolean): uPlot.Range.MinMax => [null, null];
// @ts-expect-error Range inputs can be null when scanning is disabled or has no data.
const nonNullableRange: uPlot.Range.Function = (self: uPlot, min: number, max: number) => [min, max];
