import {
	FEAT_TIME,
	FEAT_LEGEND,
	FEAT_TOOLTIP,

	FEAT_POINTS,

	FEAT_PATHS,
	FEAT_PATHS_LINEAR,
	FEAT_PATHS_SPLINE,
	FEAT_PATHS_SPLINE2,
	FEAT_PATHS_STEPPED,
	FEAT_PATHS_BARS,

	FEAT_JOIN,
} from './feats.js';

import { rangeY, rangeYAuto } from './rangeY.js';
import { createLegend } from './legend-dom.js';
import { createTooltip } from './tooltip.js';
import { autoAxisSize, resolvePadding } from './axis.js';

import {
	copy,
	assign,
	PI,
	inf,
	abs,
	floor,
	round,
	roundDec,
	ceil,
	min,
	max,
	clamp,
	pow,
	asinh,
	sinh,
	log10,
	log2,
	closestIdx,
	getMinMax,
	getMinMaxAsinh,
	rangeNum,
	rangeConfig,
	rangeLog,
	rangeAsinh,
	incrRound,
	isArr,
	isObj,
	isStr,
	fnOrSelf,
	fmtNum,
	numDec,
	join,
	noop,
	retArg0,
	retArg1,
	retTrue,
	EMPTY_OBJ,
	EMPTY_ARR,
	nullNullTuple,
	retEq,
	rangePad,
	hasData,
	isUndef,
	cmpObj,
	isFn,
	rand,
} from './utils.js';

import {
	WIDTH,
	HEIGHT,
	TOP,
	BOTTOM,
	LEFT,
	RIGHT,
	transparent,

	mousemove,
	mousedown,
	mouseup,
	mouseleave,
	mouseenter,
	dblclick,
	resize,
	scroll,

	dppxchange,
	LEGEND_DISP
} from './strings.js';

import {
	UPLOT,
	ORI_HZ,
	ORI_VT,
	TITLE,
	WRAP,
	UNDER,
	OVER,
	AXIS,
	OFF,
	SELECT,
	CURSOR_X,
	CURSOR_Y,
	CURSOR_PT,
	LEGEND_EXCLUDE,
} from './domClasses.js';

import {
	domEnv,
	doc,
	win,
	pxRatio as pxRatioGlobal,

	setClass,
	setStylePx,
	placeTag,
	placeDiv,
	styleCursorPoint,
	on,
	off,
} from './dom.js';

import {
	fmtDate,
	tzDate,
} from './fmtDate.js';

import {
	cursorOpts,

	xAxisOpts,
	yAxisOpts,
	xSeriesOpts,
	ySeriesOpts,
	xScaleOpts,
	yScaleOpts,

	xySeriesOpts,

	clampScale,

	timeIncrsMs,
	timeIncrsS,

	wholeIncrs,
	numIncrs,
	binIncrs,
	log10ExpIncrs,
	timeAxisVal,
	timeAxisVals,
	makeNumAxisVals,
	numAxisVals,

	log2AxisValsFilt,
	log10AxisValsFilt,

	timeSeriesVal,
	makeNumSeriesVal,
	numSeriesVal,

	timeSeriesLabel,
	numSeriesLabel,

	timeAxisSplitsMs,
	timeAxisSplitsS,

	numAxisSplits,
	logAxisSplits,
	asinhAxisSplits,

	timeAxisStamps,

	_timeAxisStampsMs,
	_timeAxisStampsS,

	_timeSeriesStamp,

	legendOpts,
	tooltipOpts,
} from './opts.js';

import { _sync } from './sync.js';

import { points   } from './paths/points.js';
import { linear   } from './paths/linear.js';
import { stepped  } from './paths/stepped.js';
import { bars     } from './paths/bars.js';
import { monotoneCubic     as spline  } from './paths/monotoneCubic.js';
import { catmullRomCentrip as spline2 } from './paths/catmullRomCentrip.js';

import { addGap, clipGaps, orient, pxOffset, pxRoundGen, BAND_CLIP_FILL, BAND_CLIP_STROKE } from './paths/utils.js';

import {
	seriesIdxMatcher,
	seriesStroke,
	initSeriesPaths,
	initStrokeFill,
	initBand,
	stackData,
	stackStrokeOrder,
	getOuterIdxs,
	hasPaint,
	getHPos,
	getVPos,
	getPos,
	isFullyExplicit,
	isFullyImplicit,
	applyCalculatedRange,
	ordinalTicks,
	axesCalc,
} from './helpers.js';

function log(name, args) {
	console.log.apply(console, [name].concat(Array.prototype.slice.call(args)));
}

const emptySelect = {width: 0, height: 0, left: 0, top: 0};
const rectInvalidators = new Set();
let mouseOwner = null;

function invalidateRects() {
	for (let invalidate of rectInvalidators)
		invalidate();
}

if (domEnv) {
	on(resize, win, invalidateRects);
	on(scroll, win, invalidateRects, true);
	on(dppxchange, win, () => { uPlot.pxRatio = pxRatioGlobal; });
}

// Axes require X and Y, aligned series require X. Leave other sparse slots alone.
function setDefaults(opts, x, y, required) {
	const defs = opts.map((o, i) => {
		const defaults = i == 0 ? x : y;
		// Mode 2 reserves slot zero without applying user options to it.
		return defaults == null ? {} : assign({}, defaults, o);
	});
	for (let i = 0; i < required; i++)
		defs[i] ??= assign({}, i == 0 ? x : y);
	return defs;
}

const emptyColumn = () => [];
const emptyFacets = facets => facets == null ? facets : facets.map(emptyColumn);

// Copy only containers with missing slots; plugins can use tuple and column identity to cache work.
function fillData(data, defs, faceted) {
	let filled = data ?? [];

	for (let i = 0; i < defs.length; i++) {
		let prev = filled[i];
		let next = faceted && i > 0 ? fillData(prev, defs[i].facets) : prev ?? (faceted ? null : []);
		if (next !== prev) {
			if (filled === data)
				filled = data.slice();
			filled[i] = next;
		}
	}

	return filled;
}

// Only flat X ranges need expansion. Ordinal ranges advance one index.
function makeSnapX(ms) {
	return (self, dataMin, dataMax, key) => {
		if (dataMin == null)
			return nullNullTuple;
		if (dataMin != dataMax)
			return [dataMin, dataMax];

		let sc = self.scales[key];
		if (sc.distr == 2)
			return [dataMin, dataMax + 1];
		if (ms == null)
			return rangeNum(dataMin, dataMax, rangePad, true);

		return sc.distr == 3 ? rangeLog(dataMin, dataMax, sc.log, false) :
			sc.distr == 4 ? rangeAsinh(dataMin, dataMax, sc.log, false) :
			[dataMin, dataMax + round(86400 / ms)];
	};
}

// Default numeric Y ranges use padding even when the data is not flat.
// TODO: also account for incrs when snapping to ensure top of axis gets a tick & value
function makeSnapNum(cfg, logBase) {
	return (self, dataMin, dataMax) => dataMin == null ? nullNullTuple : rangeConfig(dataMin, dataMax, cfg, logBase);
}

function snapAsinh(self, dataMin, dataMax, key) {
	return dataMin == null ? nullNullTuple : rangeAsinh(dataMin, dataMax, self.scales[key].log, true);
}

const snapNumX = makeSnapX();
const snapNumY = makeSnapNum(rangeYAuto);

function pxRatioFont(font, pxRatio) {
	let fontSize, fontSizeCss;
	font = font.replace(/(\d*\.?\d+)px\b/, (m, p1) => (fontSize = round((fontSizeCss = +p1) * pxRatio)) + 'px');
	return [font, fontSize, fontSizeCss];
}

function syncFontSize(axis, pxRatio) {
	if (axis.show) {
		[axis.font, axis.labelFont].forEach(f => {
			let size = roundDec(f[2] * pxRatio, 1);
			f[0] = f[0].replace(/[0-9.]+px/, size + 'px');
			f[1] = size;
		});
	}
}

function cacheExtrema(target, min, max, minAbs) {
	target.min = min;
	target.max = max;
	if (minAbs !== undefined)
		target.minAbs = minAbs;
}

function scanScale(self, scaleKey, i0, i1, cache = false) {
	let data = self._data;
	let series = self.series;
	let scale = self.scales[scaleKey];
	let aligned = self.mode == 1;

	if (data == null || scale == null)
		return nullNullTuple;

	let scaleMin = inf;
	let scaleMax = -inf;
	let log = scale.distr == 3;
	let asinh = scale.distr == 4;
	let minAbs = inf;

	function acc(si, data, facet, mirror) {
		if (data != null && data.length > 0) {
			let facetMin = facet.min;
			let facetMax = facet.max;
			// undefined means uncomputed, null means no magnitude qualifies.
			let facetMinAbs = asinh ? facet.minAbs : undefined;
			let scanAbs = asinh && (!cache || facetMinAbs === undefined);

			// Shared X extrema hold visible endpoints, so cache hits still read their requested extrema.
			if (!cache || si == 0 || (asinh ? scanAbs : facetMin == null)) {
				let _i0 = max(0, ceil(i0 ?? 0));
				let _i1 = min(data.length - 1, floor(i1 ?? data.length - 1));

				if (scanAbs) {
					[facetMin, facetMax, facetMinAbs] = getMinMaxAsinh(data, _i0, _i1, scale._minAbs);
					if (facetMinAbs == inf)
						facetMinAbs = null;
				}
				else
					// Aligned X ranges use raw endpoints, even on a log scale.
					[facetMin, facetMax] = getMinMax(data, _i0, _i1, facet.sorted, log && si != 0);

				if (facetMin > facetMax)
					facetMin = facetMax = null;

				if (cache)
					cacheExtrema(facet, facetMin, facetMax, facetMinAbs);
			}

			// Mirror the primary Y facet on its series, including cache hits.
			if (cache && mirror)
				cacheExtrema(mirror, facetMin, facetMax, facetMinAbs);

			if (facetMin != null)
				scaleMin = min(scaleMin, facetMin);
			if (facetMax != null)
				scaleMax = max(scaleMax, facetMax);
			if (facetMinAbs != null)
				minAbs = min(minAbs, facetMinAbs);
		}
	}

	if (aligned && series[0].scale == scaleKey)
		acc(0, data[0], series[0], null);
	else {
		for (let i = 1; i < series.length; i++) {
			let s = series[i];
			if (!s.show || !s.scan)
				continue;

			if (aligned) {
				if (s.scale == scaleKey)
					acc(i, data[i], s, null);
			}
			else {
				for (let fi = 0; fi < s.facets.length; fi++) {
					let facet = s.facets[fi];

					if (facet.scan && facet.scale == scaleKey)
						acc(i, data[i][fi], facet, fi == 1 ? s : null);
				}
			}
		}
	}

	let result = [
		scaleMin ==  inf ? null : scaleMin,
		scaleMax == -inf ? null : scaleMax,
	];
	if (asinh)
		result.push(minAbs == inf ? null : minAbs);
	return result;
}

function scanCached(self, scaleKey, i0, i1) {
	return scanScale(self, scaleKey, i0, i1, true);
}

function asinhScale(self, scaleKey) {
	let sc = self.scales[scaleKey];
	let minAbs = self._asinhScales?.[scaleKey]?._scanAbs;
	// Explicit bounds and derived scales can bypass the range scan. Null is a completed scan.
	if (minAbs === undefined && !sc._scanOff) {
		let idxs = self.mode == 1 && self.series[0].scale != scaleKey ? self.series[0].idxs : EMPTY_ARR;
		minAbs = scanCached(self, scaleKey, idxs[0], idxs[1])[2];
	}
	// A negative scan cutoff can admit zero as a magnitude, but not as a divisor.
	return minAbs || 1;
}

function scanNone() {
	return nullNullTuple;
}


export default function uPlot(opts, data, then) {
	const self = {
		uid: rand().toString(36).slice(-6),
		status: 0,
	};

	opts = copy(opts);

	(opts.plugins || []).forEach(p => {
		if (p.opts)
			opts = p.opts(self, opts) || opts;
	});

	let plotDoc = doc, plotWin = win;
	let pxRatio = self.pxRatio = opts.pxRatio ?? pxRatioGlobal;
	const mode = self.mode = opts.mode ?? 1;

	function setPxRatio(_pxRatio) {
		_pxRatio ??= plotWin.devicePixelRatio;

		if (_pxRatio != self.pxRatio) {
			self.pxRatio = _pxRatio;
			shouldSetCanvas = shouldLayout = true;
			commit();
		}
	}

	self.setPxRatio = setPxRatio;

	self.valToPosH = getHPos;
	self.valToPosV = getVPos;

	let ready = false;

	let can = placeTag("canvas");
	let ctx = self.ctx = can.getContext("2d", opts.ctxAttrs);

	const domRoot = opts.dom?.uplot !== false;
	let root = self.root = domRoot ? placeTag("div") : can;

	if (opts.id != null)
		root.id = opts.id;

	setClass(root, UPLOT);
	setClass(root, opts.class);

	if (domRoot && opts.title) {
		let title = placeDiv(TITLE, root);
		title.textContent = opts.title;
	}

	const hasLegend = FEAT_LEGEND && (opts.legend?.show ?? legendOpts.show);
	let wrap = domRoot && (opts.title || hasLegend) ? placeDiv(WRAP, root) : root;

	if (domRoot && wrap == root)
		setClass(wrap, WRAP);

	const under = self.under = domRoot && opts.dom?.under !== false ? placeDiv(UNDER, wrap) : null;
	if (domRoot)
		wrap.appendChild(can);
	const over = self.over = domRoot && opts.dom?.over !== false ? placeDiv(OVER, wrap) : null;

	const usePathCache = opts.cache?.paths ?? true;
	const useDataCache = opts.cache?.data ?? true;

	const pxAlign = +(opts.pxAlign ?? 1);

	const pxRound = pxRoundGen(pxAlign);

	const ms = opts.ms || 1e-3;
	const snapTimeX = makeSnapX(ms);

	const xOpts = mode == 1 ? xSeriesOpts : null;
	const yOpts = mode == 1 ? ySeriesOpts : xySeriesOpts;
	const series = self.series = setDefaults(opts.series || EMPTY_ARR, xOpts, yOpts, mode == 1 ? 1 : 0);
	const axes = self.axes = setDefaults(opts.axes || EMPTY_ARR, xAxisOpts, yAxisOpts, 2);
	const scales = self.scales = {};
	const stackGroups = mode == 1 ? opts.stack?.groups || EMPTY_ARR : EMPTY_ARR;
	const hasStack = stackGroups.length > 0;
	const stackPercent = mode == 1 && opts.stack?.percent === true;
	const bands   = self.bands  = hasStack ? [] : opts.bands || [];

	bands.forEach(initBand);

	const stackedSeries = [];

	stackGroups.forEach(group => {
		group.series.forEach(si => { stackedSeries[si] = group; });
	});

	const xScaleKey = mode == 2 ? series[1].facets[0].scale : series[0].scale;
	const yScaleKey = mode == 2 ? series[1].facets[1].scale : series[1]?.scale ?? null;

	const drawOrderMap = {
		axes: drawAxesGrid,
		series: () => {
			if (dataLen > 0) {
				if (bandGroupsDirty)
					prepareBands();

				// Only the default aligned point visibility callback uses this span.
				self._pointsSpan = null;
				drawSeries();
			}
		},
	};

	const drawOrder = (opts.drawOrder || ["axes", "series"]).map(key => drawOrderMap[key]);

	// Scale bounds do not use the log clamp for nonpositive samples.
	function scaleBound(sc, val) {
		let d = sc.distr;
		return d == 3 ? log10(val) : d == 4 ? asinh(val, sc._asinh) : d == 100 ? sc.fwd(val) : val;
	}

	function initValToPct(sc) {
		const getVal = (
			sc.distr == 3   ? val => log10(val > 0 ? val : sc.clamp(self, val, sc.min, sc.max, sc.key)) :
			sc.distr == 4   ? val => asinh(val, sc._asinh) :
			sc.distr == 100 ? val => sc.fwd(val) :
			retArg0
		);

		return val => {
			let _val = getVal(val);
			let { _min, _max } = sc;
			let delta = _max - _min;
			return (_val - _min) / delta;
		};
	}

	function initScale(scaleKey) {
		let sc = scales[scaleKey];

		if (sc == null) {
			let scaleOpts = opts.scales?.[scaleKey] || EMPTY_OBJ;

			if (scaleOpts.from != null) {
				initScale(scaleOpts.from);
				let parent = scales[scaleOpts.from];
				// Both scales need ordinary bounds before layout resolves tick-aware ranges.
				parent._policyY = null;
				sc = assign({}, parent, scaleOpts, {key: scaleKey});
				scales[scaleKey] = sc;
			}
			else {
				sc = scales[scaleKey] = assign({}, (scaleKey == xScaleKey ? xScaleOpts : yScaleOpts), scaleOpts);

				sc.key = scaleKey;

				let isTime = FEAT_TIME && sc.time;

				let rn = sc.range;
				let rangeYPolicy = rn == null ? rangeYAuto : null;

				let rangeIsArr = isArr(rn);
				let logBase = !isTime && sc.distr == 3 ? sc.log : null;

				if (scaleKey != xScaleKey || (mode == 2 && !isTime) || logBase) {
					// if range array has null limits, it should be auto
					if (rangeIsArr && (rn[0] == null || rn[1] == null)) {
						let [min, max] = rn;
						rn = {
							zeroIf: rangeYAuto.zeroIf,
							min: min == null ? rangeYAuto.min : {hard: min, soft: min},
							max: max == null ? rangeYAuto.max : {hard: max, soft: max},
						};
						rangeIsArr = false;
					}

					if (!rangeIsArr && isObj(rn)) {
						if (rn.flat == null)
							rangeYPolicy = rn;
						rn = makeSnapNum(rn, logBase);
					}
				}

				sc.range = fnOrSelf(rn || (
					isTime ? snapTimeX :
					logBase ? makeSnapNum(null, logBase) :
					sc.distr == 4 ? snapAsinh :
					scaleKey == xScaleKey ? snapNumX : snapNumY
				));

				if (rangeIsArr) {
					sc.asinh ??= 1;
					if (isFullyExplicit(rn[0], rn[1]))
						sc.scan ??= false;
				}

				sc.auto = fnOrSelf(sc.auto);
				// Retains the declarative range policy for tick-aware ranging, or null for unsupported policies.
				sc._policyY = rangeYPolicy;


				// caches for expensive ops like asinh() & log()
				sc._min = sc._max = null;
			}

			sc.valToPct = initValToPct(sc);
			let scan = sc.scan;
			// Live scale _minAbs stores the fixed scan.minAbs cutoff. Dependent scales inherit it unless scan is overridden.
			if (sc.from == null || scaleOpts.scan != null) {
				sc._minAbs = isObj(scan) ? scan.minAbs ?? 0 : 0;
				sc._scanOff = scan === false;
			}
			sc.scan = scan === false ? scanNone : isFn(scan) ? scan : scanCached;

			sc.clamp = fnOrSelf(sc.clamp ?? clampScale);
			sc.asinh = sc.asinh == null ? asinhScale : fnOrSelf(sc.asinh);
		}
	}

	initScale("x");
	initScale("y");

	// TODO: init scales from facets in mode: 2
	if (mode == 1) {
		series.forEach(s => {
			initScale(s.scale);
		});
	}

	axes.forEach(a => {
		initScale(a.scale);
	});

	for (let k in opts.scales)
		initScale(k);

	const scaleX = scales[xScaleKey];

	const xScaleDistr = scaleX.distr;

	const xIsH = scaleX.ori == 0;
	const valToPosX = xIsH ? getHPos : getVPos;
	const valToPosY = xIsH ? getVPos : getHPos;
	setClass(root, xIsH ? ORI_HZ : ORI_VT);

	const pendScales = {};
	const redrawDirty = new Set();

	// explicitly-set initial scales
	for (let k in scales) {
		let sc = scales[k];

		if (sc.min != null || sc.max != null) {
			pendScales[k] = {min: sc.min, max: sc.max};
			sc.min = sc.max = null;
		}
	}

	const _fmtNum = opts.fmtNum;
	const _numAxisVals  = _fmtNum == null ? numAxisVals : makeNumAxisVals(_fmtNum);
	const _numSeriesVal = _fmtNum == null ? numSeriesVal : makeNumSeriesVal(_fmtNum);

//	self.tz = opts.tz || Intl.DateTimeFormat().resolvedOptions().timeZone;
	const _tzDate  = FEAT_TIME && (opts.tzDate || (ts => new Date(round(ts / ms))));
	const _fmtDate = FEAT_TIME && (opts.fmtDate || fmtDate);

	let _timeAxisSplits, _timeAxisVals, _timeSeriesVal;

	const activeIdxs = [];

	const legend     = FEAT_LEGEND && (self.legend = assign({}, legendOpts, opts.legend));
	const tooltips   = FEAT_LEGEND && FEAT_TOOLTIP && (self.tooltips = setDefaults(opts.tooltips ?? [opts.tooltip], tooltipOpts, tooltipOpts, 1));
	const cursor     =                (self.cursor = assign({}, cursorOpts, {drag: {y: mode == 2}}, opts.cursor));
	const showLegend = FEAT_LEGEND && (legend.show = domRoot && (legend.show ?? legendOpts.show));
	const showCursor = cursor.show = over != null && cursor.show;

	const liveViews = [];
	if (FEAT_LEGEND && FEAT_TOOLTIP) {
		self.tooltip = tooltips[0];
		for (let opts of tooltips) {
			opts.show = showCursor && opts.show;
			if (opts.show)
				liveViews.push({opts, members: []});
		}
	}

	// The minifier cannot infer that liveViews is empty from the loop above.
	const showTooltip = FEAT_LEGEND && FEAT_TOOLTIP && liveViews.length > 0;
	if (showTooltip)
		legend.live = false;
	else if (FEAT_LEGEND)
		liveViews.push({opts: legend});
	let liveView = FEAT_LEGEND && liveViews[0];
	const live = FEAT_LEGEND && (showTooltip || legend.live);
	const showLive = live && liveView.opts.show;
	const showStats = showLegend && !legend.live;

	if (FEAT_LEGEND) {
		for (let view of FEAT_TOOLTIP ? [legend, ...tooltips] : [legend]) {
			view.idxs = (!FEAT_TOOLTIP || view == legend ? view.live : view.show) ? activeIdxs : [];
			view.values = Array(!FEAT_TOOLTIP || view == legend || view.show ? series.length : 0).fill(null);
			view.order = [];
			view.count = 0;
			view.range = [0, 0];

			let markers = view.markers;
			markers.width  = fnOrSelf(markers.width);
			markers.dash   = fnOrSelf(markers.dash);
			initStrokeFill(markers);
		}
	}

	let legendView, tooltipPosition, activeTooltip;
	const hasLegendView = showLegend || showTooltip;
	let shouldRenderLegend = false;
	let shouldRefreshStats = showStats;
	let shouldRenderStats = showStats;
	let shouldSetLegendColumns = false;
	let multiValStats = false;

	const legendValuesPrev = [];
	let legendCandidates = null;
	let statsCandidates = null;
	let shouldSelectLegend = true;

	function hasLegendSelection(stats = false) {
		const view = stats ? legend : liveView?.opts;
		return (stats || live && view != null) && (view.filter != null || view.sort != null || view.limit != null);
	}

	function compareLegendSeries(a, b) {
		return liveView.opts.sort(self, a, b) || a - b;
	}

	function compareStatsSeries(a, b) {
		return legend.sort(self, a, b) || a - b;
	}

	function selectLegend(force = false, stats = false) {
		if (!FEAT_LEGEND || !stats && !force && !shouldSelectLegend)
			return false;

		// A new marker can occupy the same numeric index after a series change.
		const reselect = shouldSelectLegend;
		if (!stats) {
			shouldSelectLegend = false;
			if (liveView == null || showStats && !live)
				return false;
		}
		const view = stats ? legend : liveView.opts;
		const members = stats || !FEAT_TOOLTIP ? null : liveView.members;
		let candidates = stats ? statsCandidates : legendCandidates;
		let count = members?.length ?? max(0, series.length - 1);
		let start = 0, end = count;

		if (hasLegendSelection(stats)) {
			candidates ??= [];
			count = 0;
			for (let j = 0; j < end; j++) {
				let i = members?.[j] ?? j + 1;
				if (view.filter == null || view.filter(self, i))
					candidates[count++] = i;
			}
			candidates.length = count;

			if (view.sort != null)
				candidates.sort(!FEAT_TOOLTIP || stats ? compareStatsSeries : compareLegendSeries);

			end = count;
			if (view.limit != null) {
				const range = view.limit(self, candidates);
				start = clamp(floor(range[0]) || 0, 0, count);
				end = clamp(floor(range[1]) || 0, start, count);
			}
		}
		else
			candidates = null;

		if (stats)
			statsCandidates = candidates;
		else
			legendCandidates = candidates;

		const order = view.order;
		const indices = candidates ?? members;
		let changed = order.length != end - start;
		for (let i = start, j = 0; i < end; i++, j++) {
			const index = indices == null ? i + 1 : indices[i];
			changed = order[j] != index || changed;
			order[j] = index;
		}
		order.length = end - start;
		if (changed && hasLegendView) {
			shouldRenderLegend = true;
			if (stats)
				shouldRenderStats = true;
		}

		changed = changed || view.count != count || view.range[0] != start || view.range[1] != end;
		view.count = count;
		view.range[0] = start;
		view.range[1] = end;
		if (!stats && live && showCursor && (changed || reselect))
			syncCursorPointLegend(order);
		return changed;
	}

	function setLegendColumns() {
		shouldSetLegendColumns = false;
		if (showTooltip) {
			// Index-based predicates can move existing series between tooltips after insertion or deletion.
			for (let {opts, members} of liveViews) {
				members.length = opts.order.length = opts.count = 0;
				opts.range.fill(0);
			}
			for (let i = 1; i < series.length; i++) {
				for (let {opts, members} of liveViews) {
					if (opts.series == null || opts.series(self, i)) {
						members.push(i);
						break;
					}
				}
			}
		}

		for (let group of liveViews) {
			const {opts, members} = group;
			const first = showTooltip ? members[0] : 1;
			const multi = opts.valueSrc == null ? series[first]?.values != null : opts.valueSrc == 'values';
			if (showTooltip || group.multi != multi)
				opts.values.fill(null);
			group.multi = multi;
			// Copy only the column names. A formatter can reuse its record across views.
			let cols = group.cols = multi ? {} : {_: LEGEND_DISP};
			if (multi) {
				for (let k in series[first]?.values(self, first, 0))
					cols[k] = LEGEND_DISP;
			}
			(showTooltip ? group.table : legendView)?.setColumns(cols, multi);
		}
		legendValuesPrev.length = 0;
	}

	if (live)
		setLegendColumns();

	function refreshStats() {
		shouldRefreshStats = false;
		const hasValues = legend.valueSrc != null;
		const multi = legend.valueSrc == 'values';
		if (multiValStats != multi)
			legend.values.fill(null);
		multiValStats = multi;

		legend.idx = null;
		legend.idxs.length = legend.values.length = series.length;
		legend.idxs.fill(null);
		for (let i = 1; i < series.length; i++) {
			let s = series[i];
			if (!hasValues)
				legend.values[i] = null;
			else if (multi) {
				let vals = s.values(self, i, null);
				legend.values[i] = vals != null ? assign({}, vals) : vals;
			}
			else {
				let vals = legend.values[i] ??= {};
				vals._ = s.value(self, null, i, null) ?? LEGEND_DISP;
			}
		}
		selectLegend(true, true);
		legendView?.setColumns(legend.values[1], multi);
		shouldRenderStats = shouldRenderLegend = true;
	}

	const son  = {show: true};
	const soff = {show: false};

	function handleLegendEvent(type, s, e) {
		let seriesIdx = s == null ? null : series.indexOf(s);
		if (cursor._lock || seriesIdx == -1)
			return;

		cursor.event = e;

		const click = type == "click";
		if (click && (e.ctrlKey || e.metaKey) != legend.isolate) {
			// If any other series is shown, isolate this one. Otherwise show all.
			let isolate = series.some((s, i) => i > 0 && i != seriesIdx && s.show);
			series.forEach((s, i) => {
				if (i > 0)
					setSeries(i, isolate && i != seriesIdx ? soff : son, true, syncOpts.setSeries);
			});
		}
		else if (click || type == "focus" || focusedSeries != null)
			setSeries(seriesIdx, click ? {show: !s.show} : FOCUS_TRUE, true, syncOpts.setSeries);
	}

	// Only the two document listeners need explicit removal after a drag.
	let globalMouseMove, globalMouseUp;

	function stopGlobalMouseMove() {
		if (globalMouseMove) {
			off(mousemove, plotDoc, globalMouseMove);
			globalMouseMove = null;
		}
	}

	function stopGlobalMouseUp() {
		if (globalMouseUp) {
			off(mouseup, plotDoc, globalMouseUp);
			globalMouseUp = null;
		}
	}

	function onMouse(ev, targ, fn, onlyTarg = true) {
		const listener = cursor.bind[ev](self, targ, fn, onlyTarg);
		if (listener != null) {
			function handle(e) {
				if (mouseOwner == null || mouseOwner == self.uid)
					return listener.call(this, e);
			}
			on(ev, targ, handle);
			return handle;
		}
	}

	let fullWidCss = 0;
	let fullHgtCss = 0;

	let plotWidCss = 0;
	let plotHgtCss = 0;

	// plot margins to account for axes
	let plotLftCss = 0;
	let plotTopCss = 0;


	let plotLft = 0;
	let plotTop = 0;
	let plotWid = 0;
	let plotHgt = 0;

	let canToCssX = 1;
	let canToCssY = 1;

	self.bbox = {left: 0, top: 0, width: 0, height: 0};

	const stackDirty = new Set();
	let shouldSetScales = false;
	let shouldSetCanvas = false;
	let shouldLayout = false;
	let shouldSetCursor = false;
	let shouldSetSelect = false;
	let shouldSetLegend = false;

	function setSize({width, height}) {
		if (width != self.width || height != self.height) {
			self.width  = fullWidCss = width;
			self.height = fullHgtCss = height;
			shouldSetCanvas = shouldLayout = true;
			commit();
		}
	}

	self.setSize = setSize;

	function sizeAxes(ori, sizes, reserve) {
		let changed = false;

		axes.forEach((axis, i) => {
			if (axis._show && axis.side % 2 == ori) {
				// Reserve from hints, not previous measurements, so ticks don't depend on resize history.
				let size;
				if (reserve)
					size = axis._sizeHint;
				else {
					size = ceil(axis.size(self, axis._values, i));
					changed ||= size != axis._size;
					axis._size = size;
				}
				sizes[axis.side] += max(0, size + (axis.label != null ? axis.labelSize : 0));
			}
		});

		return changed;
	}

	function calcPlotDim(ori, sizes) {
		let start = ori == 0 ? 3 : 0;
		let end = ori == 0 ? 1 : 2;
		let off = sizes[start] + _padding[start];
		let dim = (ori == 0 ? fullWidCss : fullHgtCss) - off - sizes[end] - _padding[end];
		let pxOff = incrRound(off * pxRatio, 0.5);
		let pxDim = incrRound(dim * pxRatio, 0.5);
		let bb = self.bbox;

		if (ori == 0) {
			plotLftCss = off;
			plotWidCss = dim;
			plotLft = bb.left  = pxOff;
			plotWid = bb.width = pxDim;
		}
		else {
			plotTopCss = off;
			plotHgtCss = dim;
			plotTop = bb.top    = pxOff;
			plotHgt = bb.height = pxDim;
		}

		return dim;
	}

	function resetPaths(s) {
		s._paths = null;
		FEAT_POINTS && (s.points._paths = null);
	}

	function resetScalePaths(changed) {
		for (let i = 1; i < series.length; i++) {
			let s = series[i];
			if (mode == 2 ? s.facets.some(f => changed[f.scale]) : changed[s.scale])
				resetPaths(s);
		}
	}

	function needsCursorData() {
		return cursorDists != null || FEAT_LEGEND && hasLegendSelection();
	}

	function refreshScaleCursorAndLegend() {
		if (cursor.left >= 0 && (showCursor || needsCursorData()))
			shouldSetCursor = shouldSetLegend = true;
		if (FEAT_LEGEND)
			shouldSelectLegend ||= hasLegendSelection();
	}

	function calcTicks(ori, sizes, changedY) {
		let dim = calcPlotDim(ori, sizes);

		for (let k in scales) {
			let sc = scales[k];
			if (sc._rawY == null || sc.ori != ori)
				continue;

			let axis = axes[sc.axis];
			let [rawMin, rawMax] = sc._rawY;
			let space = ori == 0 && rawMin != null && rawMax != null ? axis.space(self, sc.axis, rawMin, rawMax, dim) : 50;
			// Stores the layout-derived bounds, tick increment, and interval count, or null when no range exists.
			let result = sc._rangeY = rangeY(rawMin, rawMax, dim, sc._policyY, axis.ramp, axis.exact, space);
			// Unsupported numeric inputs have no display range or ticks, not a fallback count.
			let min = result?.min ?? null;
			let max = result?.max ?? null;
			if (sc.min != min || sc.max != max) {
				sc.min = sc._min = min;
				sc.max = sc._max = max;
				changedY.push(k);
			}
		}

		axesCalc(self, ori, dim, data0);
	}

	function updateLayout() {
		let pxRatioChanged = pxRatio != self.pxRatio;

		if (pxRatioChanged) {
			pxRatio = self.pxRatio;
			axes.forEach(axis => {
				syncFontSize(axis, pxRatio);
				axis._labelTexts = null;
			});
		}

		let prevLeft = plotLftCss;
		let prevTop = plotTopCss;
		let prevWidth = plotWidCss;
		let prevHeight = plotHgtCss;
		let axesChanged = false;
		let early = false;
		let sizes = [0, 0, 0, 0];
		sidesWithAxes.fill(false);

		axes.forEach(axis => {
			let sc = scales[axis.scale];
			let show = axis.show && (sc._rawY != null ? sc._rawY[0] : sc.min) != null;
			axesChanged = axesChanged || axis._show != show;
			axis._show = show;
			axis._splits = axis._values = axis._labelValues = null;
			early ||= show && axis._early;

			if (show && (axis._sizeHint > 0 || axis.label != null && axis.labelSize > 0))
				sidesWithAxes[axis.side] = true;
		});

		let changedY = [];
		padding.forEach((p, i) => { _padding[i] = isArr(p) ? p[0] : p ?? autoPadSide(i); });

		// Horizontal size callbacks need labels before the vertical widths are known.
		if (early) {
			sizeAxes(1, sizes, true);
			calcTicks(0, sizes, changedY);
			sizes[1] = sizes[3] = 0;
		}
		axesChanged = sizeAxes(0, sizes) || axesChanged;

		// Height is final before vertical tick selection and measurement.
		calcTicks(1, sizes, changedY);
		axesChanged = sizeAxes(1, sizes) || axesChanged;
		if (!early)
			calcTicks(0, sizes, changedY);

		// Overflow changes only width, not the selected ticks or axis sizes.
		resolvePadding(self, sizes[3], sizes[1]);
		calcPlotDim(0, sizes);
		axesChanged = calcAxesRects() || axesChanged;

		let plotChanged = plotLftCss != prevLeft || plotTopCss != prevTop || plotWidCss != prevWidth || plotHgtCss != prevHeight;
		let resized = shouldSetCanvas;
		shouldSetCanvas = false;

		if (resized)
			setCanvasSize();

		if (plotChanged || pxRatioChanged)
			resetYSeries(false);
		else if (changedY.length > 0) {
			let changed = Object.create(null);
			for (let k of changedY)
				changed[k] = true;
			resetScalePaths(changed);
		}

		if (changedY.length > 0)
			refreshScaleCursorAndLegend();

		if (plotChanged)
			resizeOverlays(prevWidth, prevHeight);

		if (showCursor && !shouldSetCursor && (plotChanged || resized))
			syncCursorPoints();

		if (resized || plotChanged || axesChanged) {
			if (FEAT_LEGEND)
				shouldSelectLegend ||= hasLegendSelection();
			applyLayout(plotChanged, axesChanged);
			fire("setSize");
		}

		return changedY;
	}

	function calcAxesRects() {
		let changed = false;
		let offsets = [plotTopCss, plotLftCss + plotWidCss, plotTopCss + plotHgtCss, plotLftCss];

		function incrOffset(side, size) {
			let pos = offsets[side];
			offsets[side] += side == 0 || side == 3 ? -size : size;
			return pos;
		}

		axes.forEach((axis, i) => {
			// A hidden axis or a layout that no longer needs widths has no reusable labels.
			if (axis._labelValues == null)
				axis._labelTexts = axis._labelWidths = null;

			if (axis.show && axis._show) {
				let side = axis.side;

				let pos = incrOffset(side, axis._size);
				let lpos = axis.label != null ? incrOffset(side, axis.labelSize) : null;
				changed = changed || pos != axis._pos || lpos != axis._lpos;
				axis._pos = pos;
				axis._lpos = lpos;
			}
		});

		return changed;
	}

	if (cursor.dataIdx == null) {
		let hov = cursor.hover;

		let skip = hov.skip = new Set(hov.skip ?? []);
		skip.add(void 0); // alignment artifacts
		let hasProx = hov.prox != null;
		let prox = hov.prox = fnOrSelf(hov.prox);
		let bias = hov.bias ??= 0;

		function nextIdx(values, idx, dir) {
			while (dir < 0 ? --idx >= i0 : ++idx <= i1) {
				if (!skip.has(values[idx]))
					return idx;
			}
			return null;
		}

		cursor.dataIdx = (self, seriesIdx, cursorIdx, valAtPosX) => {
			if (seriesIdx == 0)
				return cursorIdx;

			let limit = hasProx ? prox(self, seriesIdx, cursorIdx, valAtPosX) ?? inf : inf;
			let withProx = limit >= 0 && limit < inf;
			let xDim = xIsH ? plotWidCss : plotHgtCss;
			let cursorLft = cursor.left;
			let xValues = data[0];
			let yValues = data[seriesIdx];

			if (!skip.has(yValues[cursorIdx]))
				return withProx && abs(cursorLft - valToPosX(xValues[cursorIdx], scaleX, xDim, 0)) > limit ? null : cursorIdx;

			let left  = bias == 0 || bias == -1 ? nextIdx(yValues, cursorIdx, -1) : null;
			let right = bias == 0 || bias ==  1 ? nextIdx(yValues, cursorIdx,  1) : null;

			if (!withProx)
				return right == null || left != null && cursorIdx - left <= right - cursorIdx ? left : right;

			let dl = left == null ? inf : cursorLft - valToPosX(xValues[left], scaleX, xDim, 0);
			let dr = right == null ? inf : valToPosX(xValues[right], scaleX, xDim, 0) - cursorLft;
			return dl <= dr ? (dl <= limit ? left : null) : (dr <= limit ? right : null);
		};
	}

	cursor.idxs = activeIdxs;
	const cursorDists = cursor.dists = cursor.trackDists ? [] : null;

	cursor._lock = false;

	let points = cursor.points;

	points.size   = fnOrSelf(points.size);
	points.width  = fnOrSelf(points.width);
	initStrokeFill(points);

	const focus = self.focus = assign({alpha: 0.3, promote: false}, opts.focus, cursor.focus);

	const cursorFocus = focus.prox >= 0;
	const cursorOnePt = points.one;

	// series-intersection markers
	const cursorPts = [];
	let cursorPtSeries = null;
	let cursorPtMembers = null;

	function syncCursorPointLegend(order) {
		const restricted = order.length < series.length - 1;

		if (!restricted && !cursorPtMembers?.length)
			return;

		if (restricted) {
			cursorPtMembers ??= [];
			cursorPtMembers.length = series.length;
			cursorPtMembers.fill(false);
			for (let si of order)
				cursorPtMembers[si] = true;
		}

		for (let i = 0; i < cursorPts.length; i++) {
			let pt = cursorPts[i];
			if (pt != null)
				setClass(pt.el, LEGEND_EXCLUDE, restricted && !cursorPtMembers[cursorOnePt ? cursorPtSeries : i]);
		}

		if (!restricted)
			cursorPtMembers.length = 0;
	}

	function moveCursorEl(pt, x = -10, y = -10, off = x < 0 || y < 0 || x > plotWidCss || y > plotHgtCss) {
		if (pt.x !== x || pt.y !== y) {
			pt.x = x;
			pt.y = y;
			pt.el.style.transform = "translate(" + x + "px," + y + "px)";
		}

		if (pt.off !== off) {
			pt.off = off;
			setClass(pt.el, OFF, off);
		}
	}

	function initCursorPt(s, si) {
		let show = points.show;
		let el = isFn(show) ? show(self, si) : null;

		if (el != null) {
			let pt = {el, box: null};
			setClass(el, CURSOR_PT);
			setClass(el, s.class);
			moveCursorEl(pt);
			over.insertBefore(el, cursorPts[si]?.el);

			return pt;
		}
	}

	function initSeries(s, i) {
		// auto is a deprecated name for scan.
		s.scan = s.scan ?? s.auto ?? (mode == 2 || i > 0);

		if (mode == 1)
			s.idxs = idxs;
		else if (i > 0) {
			// auto is a deprecated name for scan.
			s.facets.forEach(f => { f.scan = f.scan ?? f.auto ?? true; });
		}

		if (mode == 1 || i > 0) {
			let isTime = FEAT_TIME && mode == 1 && scales[s.scale].time;

			let sv = s.value;
			s.value = isTime ? (
				isStr(sv) ? timeSeriesVal(_tzDate, _fmtDate(sv)) :
				sv || (_timeSeriesVal ??= timeSeriesVal(_tzDate, _fmtDate(_timeSeriesStamp)))
			) : sv || _numSeriesVal;
			s.label = s.label || (isTime ? timeSeriesLabel : numSeriesLabel);
		}

		if (cursorOnePt || i > 0)
			initSeriesPaths(s, pxAlign);

		activeIdxs.splice(i, 0, null);
		cursorDists?.splice(i, 0, inf);

		if (showCursor && (!cursorOnePt || i == 0))
			cursorPts.splice(i, 0, i > 0 || cursorOnePt ? initCursorPt(s, i) : null);

		focusedSeries != null && setSeriesFocus(s, i);
	}

	function refreshLegendSeries() {
		shouldSelectLegend = true;
		shouldRenderLegend = hasLegendView;
		shouldSetLegendColumns = live;
		shouldRefreshStats = showStats;
		(showStats || showTooltip) && commit();
	}

	function addSeries(opts, si) {
		si ??= series.length;

		opts = assign({}, si == 0 ? xOpts : yOpts, opts);

		clearDispCache();
		series.splice(si, 0, opts);
		invalidateBandGroups();
		FEAT_LEGEND && legend.values.splice(si, 0, null);
		if (showTooltip)
			for (let group of liveViews) group.opts.values.splice(si, 0, null);

		initSeries(series[si], si);
		if (cursorPtSeries != null && cursorPtSeries >= si) {
			cursorPtSeries++;
			shouldSetCursor = true;
		}
		FEAT_LEGEND && refreshLegendSeries();
		fire("addSeries", si);
	}

	self.addSeries = hasStack ? noop : addSeries;

	function delSeries(i) {
		clearDispCache();
		series.splice(i, 1);
		invalidateBandGroups();

		FEAT_LEGEND && legend.values.splice(i, 1);
		if (showTooltip)
			for (let group of liveViews) group.opts.values.splice(i, 1);

		FEAT_LEGEND && refreshLegendSeries();
		activeIdxs.splice(i, 1);
		cursorDists?.splice(i, 1);

		if (showCursor)
			cursorPts.splice(i, 1)[0]?.el.remove();

		if (cursorPtSeries != null && cursorPtSeries >= i) {
			cursorPtSeries = cursorPtSeries == i ? null : cursorPtSeries - 1;
			cursorPtSeries == null && syncCursorPoints();
			shouldSetCursor = true;
		}

		// TODO: de-init no-longer-needed scales?

		fire("delSeries", i);
	}

	self.delSeries = hasStack ? noop : delSeries;

	const axisSizeHint = 50;
	const sidesWithAxes = [false, false, false, false];

	function initAxisStroke(lines) {
		lines.stroke = fnOrSelf(lines.stroke);
	}

	function initAxis(axis, i) {
		axis._show = axis.show;

		if (axis.show) {
			let isVt = axis.side % 2;

			let sc = scales[axis.scale];

			// this can occur if all series specify non-default scales
			if (sc == null) {
				axis.scale = isVt ? series[1].scale : xScaleKey;
				sc = scales[axis.scale];
			}

			let { distr, log } = sc;

			if (sc.axis === i)
				sc._axisY = (mode == 2 || axis.scale != xScaleKey) &&
					sc.ori == isVt && distr == 1 && !sc.time && sc._policyY != null &&
					axis.incrs == null && (!isVt || opts.axes?.[i]?.space == null);

			// also set defaults for incrs & values based on axis distr
			let isTime = FEAT_TIME && sc.time;

			let size = axis.size ?? (isVt ? autoAxisSize : axisSizeHint);
			let dynamic = isFn(size);
			axis._early = !isVt && dynamic;
			axis._sizeHint = dynamic ? axisSizeHint : size;

			axis.size   = fnOrSelf(size);
			axis.space  = fnOrSelf(axis.space);
			axis.rotate = fnOrSelf(axis.rotate);


			let logExp = axis._log = distr == 3 && axis.logExp && (log == 2 ? log2 : log10);

			axis.incrs = fnOrSelf(axis.incrs || (logExp ? (log == 2 ? binIncrs : log10ExpIncrs) :
				distr == 2 ? wholeIncrs : isTime ? (ms == 1 ? timeIncrsMs : timeIncrsS) : numIncrs));
			axis.splits = fnOrSelf(axis.splits || (isTime && distr == 1 ?
				(_timeAxisSplits ??= (ms == 1 ? timeAxisSplitsMs : timeAxisSplitsS)(_tzDate)) :
				distr == 3 ? logAxisSplits : distr == 4 ? asinhAxisSplits : numAxisSplits));

			initAxisStroke(axis);
			initAxisStroke(axis.grid);
			initAxisStroke(axis.ticks);
			initAxisStroke(axis.border);

			let av = axis.values;

			axis.values = (
				// static array of tick values
				isArr(av) && !isArr(av[0]) ? fnOrSelf(av) :
				// temporal
				isTime ? (
					// config array of fmtDate string tpls
					isArr(av) ?
						timeAxisVals(_tzDate, timeAxisStamps(av, _fmtDate)) :
					// fmtDate string tpl
					isStr(av) ?
						timeAxisVal(_tzDate, _fmtDate(av)) :
					av || (_timeAxisVals ??= timeAxisVals(_tzDate, timeAxisStamps(ms == 1 ? _timeAxisStampsMs : _timeAxisStampsS, _fmtDate)))
				) : av || _numAxisVals
			);

			let filterBase = !logExp && (distr == 3 || distr == 4) ? log : null;
			axis.filter = fnOrSelf(axis.filter || (filterBase == 10 ? log10AxisValsFilt : filterBase == 2 ? log2AxisValsFilt : retArg1));

			axis.font      = pxRatioFont(axis.font, pxRatio);
			axis.labelFont = pxRatioFont(axis.labelFont, pxRatio);
			axis.labelGap  ??= isVt ? 8 : 0;
			axis.labelSize ??= isVt ? (axis.labelFont[2] ?? 12) + axis.labelGap : 30;

			axis._size   = 0;

			axis._space  =
			axis._rotate =
			axis._found  =	// foundIncrSpace
			axis._splits =
			axis._values =
			axis._labelValues =
			axis._labelWidths = null;

			if (domRoot && axis.dom && axis._sizeHint > 0)
				axis._el = placeDiv(AXIS, wrap);

			// debug
		//	axis._el.style.background = "#"  + Math.floor(Math.random()*16777215).toString(16) + '80';
		}
	}

	function autoPadSide(side) {
		let [top, right, bottom, left] = sidesWithAxes;
		if (sidesWithAxes[side])
			return side % 2 ? 12 : 0;

		// Leave room for the end tick of a perpendicular axis on an empty side.
		return side % 2 ? (top || bottom ? round(axisSizeHint / 2) : 0) : (left || right ? round(axisSizeHint / 3) : 0);
	}

	const padding = self.padding = (opts.padding || [null, null, null, null]).slice();
	const _padding = self._padding = [0, 0, 0, 0];

	let dataLen;

	// All aligned series share one rendered X window.
	const idxs = mode == 1 ? [] : null;
	let i0 = null;
	let i1 = null;

	let data0 = null;

	let viaAutoScaleX = false;

	// Generated edges depend on stack membership and visibility, not sample values.
	let stackBandsDirty = true;

	function setScaleData() {
		let rawData = self.data;
		let scaleData = rawData;

		if (hasStack) {
			if (stackBandsDirty) {
				bands.length = 0;
				invalidateBandGroups();
			}
			scaleData = stackData(self, stackGroups, stackPercent, dataLen, stackBandsDirty ? bands : null);
			stackBandsDirty = false;
		}

		if (xScaleDistr == 2) {
			if (scaleData == rawData)
				scaleData = scaleData.slice();

			let _data0 = self._data?.[0];
			if (_data0?.length != dataLen) {
				_data0 = Array(dataLen);
				for (let i = 0; i < dataLen; i++)
					_data0[i] = i;
			}
			scaleData[0] = _data0;
		}

		self._data = data = scaleData;

		if (stackDirty.size > 0) {
			stackDirty.clear();
			refreshDataCursorAndLegend();
		}
	}

	function refreshDataCursorAndLegend() {
		shouldSetCursor ||= cursor.left >= 0;
		shouldSetLegend = true;
	}

	function setData(_data, _resetScales) {
		let rawData = fillData(_data, series, mode == 2);

		if (rawData !== self.data)
			clearDispCache();

		if (mode == 2) {
			self.data = self._data = data = rawData;
			dataLen = 0;
			for (let i = 1; i < series.length; i++)
				dataLen += data[i][0].length;
		}
		else {
			self.data = rawData;
			data0 = rawData[0];
			dataLen = data0.length;
			setScaleData();
		}

		resetYSeries(true);

		let reselect = needsCursorData();
		if (FEAT_LEGEND)
			shouldSelectLegend ||= reselect;
		if (reselect || showTooltip)
			refreshDataCursorAndLegend();

		shouldRefreshStats = showStats;
		if (showStats || showTooltip)
			commit();

		fire("setData");

		// forces x axis tick values to re-generate when neither x scale nor y scale changes
		// in ordinal mode, scale range is by index, so will not change if new data has same length, but tick values are from data
		if (xScaleDistr == 2)
			shouldLayout = true;

		if (_resetScales !== false) {
			if (scaleX.auto(self, viaAutoScaleX))
				autoScaleX();
			else
				reuseX(false);

			refreshDataCursorAndLegend();
			commit();
		}
	}

	self.setData = setData;

	function autoScaleX() {
		viaAutoScaleX = true;
		if (mode == 1) {
			i0 = idxs[0] = dataLen > 0 ? 0 : null;
			i1 = idxs[1] = dataLen > 0 ? dataLen - 1 : null;
		}
		setRange(xScaleKey, null, null);
	}

	let ctxStroke, ctxFill, ctxWidth, ctxDash, ctxJoin, ctxCap, ctxFont, ctxAlign, ctxBaseline;
	let ctxAlpha;

	function setCtxStroke(stroke, width, dash, cap) {
		stroke ??= transparent;
		dash   ??= EMPTY_ARR;
		cap    ??= "butt"; // (‿|‿)

		if (stroke != ctxStroke)
			ctx.strokeStyle = ctxStroke = stroke;
		if (width != ctxWidth)
			ctx.lineWidth = ctxWidth = width;
		if (ctxJoin == null)
			ctx.lineJoin = ctxJoin = "round";
		if (cap != ctxCap)
			ctx.lineCap = ctxCap = cap;
		if (dash != ctxDash)
			ctx.setLineDash(ctxDash = dash);
	}

	function translateOffset(offset) {
		if (offset != 0)
			ctx.translate(offset, offset);
	}

	function setFontStyle(font, fill, align, baseline) {
		if (fill != ctxFill)
			ctx.fillStyle = ctxFill = fill;
		if (font != ctxFont)
			ctx.font = ctxFont = font;
		if (align != ctxAlign)
			ctx.textAlign = ctxAlign = align;
		if (baseline != ctxBaseline)
			ctx.textBaseline = ctxBaseline = baseline;
	}

	function scanRange(key, result, request, lo, hi) {
		if (isFullyExplicit(request.min, request.max))
			return;

		let sc = scales[key];
		let minMax = sc.scan(self, key, lo, hi, viaAutoScaleX);

		if (sc.distr == 4)
			result._scanAbs = minMax[2];
		if (sc._axisY && isFullyImplicit(request.min, request.max)) {
			// Layout reuses these extrema across resizes. The scanner can reuse its array immediately.
			sc._rawY = [minMax[0], minMax[1]];
			shouldLayout = true;
		}
		else if (!applyCalculatedRange(result, request, sc.range(self, minMax[0], minMax[1], key), sc))
			return;

		sc._lock = false;
	}

	const AUTOSCALE = {min: null, max: null};

	function invalidateScale(key) {
		let sc = scales[key];
		let pending = pendScales[key];

		// Visibility can supersede a redraw, never a range request or a manual zoom.
		if (sc.from == null && !sc._lock && (pending == null || pending.redraw)) {
			pendScales[key] = AUTOSCALE;
			shouldSetScales = true;
		}
	}

	function setScales() {
	//	log("setScales()", arguments);

		// Only a full X reset can release a manual Y range, not a facet invalidation or redraw.
		let xRequest = pendScales[xScaleKey];
		let resetX = xRequest != null && xRequest !== AUTOSCALE && !xRequest.redraw && isFullyImplicit(xRequest.min, xRequest.max);

		// Dependent scales follow their parent, not an independent auto policy.
		for (let k in scales) {
			let sc = scales[k];
			if (sc.from == null && pendScales[k] == null && (sc.min == null ||
				pendScales[xScaleKey] != null && sc.auto(self, viaAutoScaleX) && (!sc._lock || resetX)))
				pendScales[k] = AUTOSCALE;
		}

		let xUpdate = pendScales[xScaleKey];
		// Mode 2 scans full facets, independent of the displayed X window.
		let windowChanged = mode == 1 && xUpdate != null && !xUpdate.redraw;
		let resetKey, resetKeys;

		// implicitly add dependent scales
		for (let k in scales) {
			let sc = scales[k];

			if (sc.from != null && pendScales[sc.from] != null)
				pendScales[k] = AUTOSCALE;

			if (windowChanged ? k != xScaleKey : redrawDirty.has(k)) {
				let psc = pendScales[k];
				if (sc.distr == 4 || psc != null && !isFullyExplicit(psc.min, psc.max)) {
					redrawDirty.delete(k);
					if (resetKey == null)
						resetKey = k;
					else
						(resetKeys ??= new Set()).add(k);
				}
				else
					redrawDirty.add(k);
			}
		}

		// A range callback can read extrema from more than one scale.
		if (xUpdate != null || resetKey != null)
			resetYSeries(false, resetKeys, xUpdate != null, resetKey);

		// Keep new bounds separate until all range callbacks have read the previous bounds.
		let results = {};

		for (let k in pendScales) {
			let request = pendScales[k];

			if (request != null) {
				let sc = scales[k];
				if (sc._rawY != null) {
					shouldLayout = true;
					sc._rawY = null;
				}

				if (isFullyExplicit(request.min, request.max)) {
					if (!request.redraw)
						sc._lock = true;
					results[k] = request;
					continue;
				}

				let result = results[k] = {};
				if (dataLen == 0 && sc.from == null)
					scanRange(k, result, request);
			}
		}

		if (dataLen > 0) {
			if (mode == 1 && xUpdate != null) {
				let xRange = results[xScaleKey];
				scanRange(xScaleKey, xRange, xUpdate);

				i0 = closestIdx(xRange.min, data[0]);
				i1 = closestIdx(xRange.max, data[0]);

				// Contract out-of-view endpoints only if the indices are not adjacent.
				if (i1 - i0 > 1) {
					if (data[0][i0] < xRange.min)
						i0++;
					if (data[0][i1] > xRange.max)
						i1--;
				}

				idxs[0] = i0;
				idxs[1] = i1;
				series[0].min = data0[i0];
				series[0].max = data0[i1];
			}

			// range independent scales
			for (let k in results) {
				if (scales[k].from == null && (mode == 2 || k != xScaleKey))
					scanRange(k, results[k], pendScales[k], i0, i1);
			}
		}

		// range dependent scales
		for (let k in results) {
			let sc = scales[k];

			if (sc.from != null) {
				let base = results[sc.from];
				let minMax = base.min == null ? nullNullTuple : sc.range(self, base.min, base.max, k);
				let result = results[k];
				result.min = minMax[0];
				result.max = minMax[1];
			}
		}

		let changed = {};
		let anyChanged = false;

		// A threshold callback can delegate to another scale, regardless of scale order.
		self._asinhScales = results;
		try {
			for (let k in results) {
				let sc = scales[k];

				if (sc._rawY != null)
					continue;

				let result = results[k];
				if (sc.min != result.min || sc.max != result.max) {
					sc.min = result.min;
					sc.max = result.max;

					changed[k] = anyChanged = true;
				}

				if (sc.distr == 4) {
					let linthresh = sc.asinh(self, k);
					if (sc._asinh != linthresh) {
						sc._asinh = linthresh;
						changed[k] = anyChanged = true;
					}
				}

				if (changed[k]) {
					sc._min = scaleBound(sc, sc.min);
					sc._max = scaleBound(sc, sc.max);
				}
			}
		}
		finally {
			self._asinhScales = null;
		}

		if (anyChanged) {
			if (xUpdate == null)
				resetScalePaths(changed);

			for (let k in changed) {
				shouldLayout = true;
				fire("setScale", k);
			}

			refreshScaleCursorAndLegend();
		}

		for (let k in pendScales)
			pendScales[k] = null;
	}

	const bandEnds = [];
	const firstBand = [];
	const nextBand = [];
	const bandHasData = [];
	let bandGroupsDirty = true;
	let stackOrder = EMPTY_ARR;

	function invalidateBandGroups() {
		if (bandEnds.length > 0) {
			for (let i = 1; i < series.length; i++) {
				let s = series[i];
				s._band = null;
				s._bandFill = s._bandClip = 0;
			}
		}
		bandGroupsDirty = true;
		bandEnds.length = firstBand.length = nextBand.length = bandHasData.length = 0;
	}

	function prepareBands() {
		bandEnds.length = firstBand.length = bands.length > 0 ? series.length : 0;
		bandEnds.fill(0);
		firstBand.fill(-1);
		nextBand.length = bandHasData.length = bands.length;
		bandHasData.fill(false);

		// Prepend in reverse to visit each owner's bands in their original order.
		for (let bi = bands.length - 1; bi >= 0; bi--) {
			let b = bands[bi];
			let si = b.series[0];
			nextBand[bi] = firstBand[si];
			firstBand[si] = bi;

			// Bars use the first owner band, lines the last fill direction.
			let s = series[si];
			if (s._band == null)
				s._bandFill = b.dir;
			s._band = b;

			let to = b.series[1] ?? si;
			if (to != si)
				series[to]._bandClip |= b.dir == 1 ? 1 : 2;
			let lo = min(si, to);
			let hi = max(si, to);
			bandEnds[lo] = max(bandEnds[lo], hi);
		}

		for (let i = 1; i < bandEnds.length; i++) {
			let end = bandEnds[i];

			if (end > 0) {
				// Overlapping edge intervals include each chain's intervening series, even hidden ones.
				for (let j = i + 1; j <= end; j++)
					end = max(end, bandEnds[j]);

				if (hasStack)
					bandEnds.fill(end, i, end + 1);
				else
					bandEnds[i] = end;
				i = end;
			}
		}

		stackOrder = hasStack && bands.length > 0 ? stackStrokeOrder(stackGroups, series, bandEnds) : EMPTY_ARR;

		bandGroupsDirty = false;
	}

	function setCtxAlpha(alpha) {
		let prev = ctxAlpha;
		if (prev != alpha)
			ctx.globalAlpha = ctxAlpha = alpha;
		return prev;
	}

	function drawSeries() {
		let anyFocus = series.some(s => s._focus);
		if (anyFocus)
			setCtxAlpha(focus.alpha);

		series.forEach((s, i) => {
			if (i > 0 && s.show) {
				if (FEAT_PATHS) {
					seriesStroke(self, i);
					s._fill = s.fill(self, i);
				}

				if (s._paths == null) {
					let prevAlpha = setCtxAlpha(s.alpha);

					let _idxs = mode == 2 ? [0, data[i][0].length - 1] : getOuterIdxs(data[i], i0, i1, dataLen);
					s._paths = s.paths(self, i, _idxs[0], _idxs[1]);

					setCtxAlpha(prevAlpha);
				}
			}
		});

		// Promotion moves whole band groups without changing their internal paint order.
		let passes = anyFocus && focus.promote ? 2 : 1;
		for (let pass = 0; pass < passes; pass++) {
			for (let i = 1; i < series.length; i++) {
				let end = bandEnds[i] || i;
				let focused = false;

				if (passes == 2) {
					for (let j = i; j <= end && !focused; j++)
						focused = series[j].show && !!series[j]._focus;
				}

				if (focused == (pass == 1)) {
					if (bandEnds[i] > 0) {
						for (let j = i; j <= end; j++)
							drawSeriesPart(j, BAND_CLIP_FILL, false);
						for (let j = i; j <= end; j++)
							drawSeriesPart(stackOrder[j] ?? j, BAND_CLIP_STROKE, false);
						for (let j = i; j <= end; j++)
							drawSeriesPart(j, 0, true);
					}
					else
						drawSeriesPart(i, CLIP_FILL_STROKE, true);
				}

				i = end;
			}
		}

		if (anyFocus)
			setCtxAlpha(1);
	}

	function drawSeriesPart(i, draw, _points) {
		let s = series[i];

		if (s.show) {
			let prevAlpha = setCtxAlpha(s.alpha);

			FEAT_PATHS && draw != 0 && s._paths != null && drawPath(i, null, draw);

			if (_points && FEAT_POINTS) {
				let p = s.points;
				let gaps = s._paths != null ? s._paths.gaps : null;
				let idx0 = mode == 2 ? 0 : i0;
				let idx1 = mode == 2 ? data[i][0].length - 1 : i1;
				let show = p.show(self, i, idx0, idx1, gaps);
				let idxs = p.filter(self, i, show, gaps);

				// Cursor markers use the draw-time colors even when no canvas points are visible.
				if (show || idxs || cursorPts[cursorOnePt ? 0 : i]) {
					p._stroke = p.stroke(self, i) ?? s._fill;
					p._fill = p.fill(self, i);
				}

				if (show || idxs) {
					let path = p.paths(self, i, idx0, idx1, idxs);
					if (path != null)
						drawPath(i, path);
				}
			}

			setCtxAlpha(prevAlpha);

			// Group hooks run once per series, after its points and all group fills/strokes.
			_points && fire("drawSeries", i);
		}
	}

	function drawPath(si, pointPaths, draw = CLIP_FILL_STROKE) {
		let s = pointPaths ? series[si].points : series[si];

		let {
			stroke,
			fill,
			clip,
			flags,

			_stroke: strokeStyle = s._stroke,
			_fill:   fillStyle   = s._fill,
		} = pointPaths ?? s._paths;

		let width = roundDec(s.width * pxRatio, 3);
		let offset = pxOffset(width, s.pxAlign);

		// Mask paths, not styles: Map paths carry their own styles.
		let drawFill = draw & BAND_CLIP_FILL;
		if (!(draw & BAND_CLIP_STROKE) || !(width > 0) || !hasPaint(stroke, strokeStyle))
			stroke = null;

		if (pointPaths)
			fillStyle ??= width > 0 ? "#fff" : strokeStyle;

		if (!drawFill && stroke == null)
			return;

		let { dash, cap } = s;

		// Points supply their own bounds clip. Series share one across all their bands.
		let boundsClip = pointPaths ? clip : null;
		let gapsClip = pointPaths ? null : clip;
		let painted = false;
		let bi = !pointPaths && flags != 0 ? firstBand[si] ?? -1 : -1;

		// With no owner or zero flags, paint once without band clipping.
		do {
			let b = bi == -1 ? null : bands[bi];
			let bandClip = null;

			let sj = b?.series[1];
			if (sj != null) {
				let lower = series[sj];
				let lowerClip = lower._paths?.band;
				if (isArr(lowerClip))
					lowerClip = b.dir == 1 ? lowerClip[0] : lowerClip[1];

				// Reuse the lower-data check in the stroke pass.
				if (drawFill)
					bandHasData[bi] = lower.show && lowerClip != null && hasData(data[sj], i0, i1);

				// Band owners have separate fill and stroke passes.
				if (bandHasData[bi] && (draw & flags))
					bandClip = lowerClip;
			}

			let _fillStyle = fillStyle;
			if (b && drawFill)
				_fillStyle = sj == null || bandHasData[bi] ? b.fill(self, bi) || fillStyle : null;

			let gapsClip2 = bandClip && series[sj]._paths.clip;

			let fillPath = drawFill && hasPaint(fill, _fillStyle) ? fill : null;
			if (stroke == null && fillPath == null)
				continue;

			if (!painted) {
				painted = true;
				if (!pointPaths) {
					boundsClip = new Path2D();
					boundsClip.rect(plotLft - width / 2, plotTop - width / 2, plotWid + width, plotHgt + width);
				}
				translateOffset(offset);
			}

			let isolatedSi = !pointPaths && (sj == null || bandClip) ? si : null;
			strokeFill(strokeStyle, width, dash, cap, _fillStyle, stroke, fillPath, flags,
				boundsClip, gapsClip, gapsClip2, bandClip, isolatedSi, b, offset);
		} while (bi != -1 && (bi = nextBand[bi]) != -1);

		if (painted)
			translateOffset(-offset);
	}

	function isolatedFillPaths(si, band, offset) {
		const sj = band?.series[1];
		let paths = series[si]._paths, lower = series[sj];
		let a = paths._isolated, b = lower ? lower._paths._isolated : EMPTY_ARR;
		if (lower && mode != 1 || !a || !b || !(a.length || b.length))
			return;

		if (!lower && paths._area?.[2] === offset)
			return paths._area;

		return orient(self, si, (s, xs, ys, sx, sy, posX, posY, xOff, yOff, xDim, yDim, moveTo, lineTo, rect) => {
			let left = ceil(xOff), right = floor(xOff + xDim) - 1;
			if (left > right)
				return;
			let dir = lower && band.dir * sy.dir * (sx.ori ? 1 : -1);
			let top = yOff - offset;
			let boundY = y => clamp(y, top, top + yDim);
			let base = boundY(paths._base);
			let fill, clip;
			for (let idxs of [a, b]) {
				for (let i of idxs) {
					let x = xs[i], hi = ys[i], lo = lower ? data[sj][i] : base;
					if (x < sx.min || x > sx.max || hi == null || lo == null)
						continue;
					hi = boundY(s.pxRound(posY(hi, sy, yDim, yOff)));
					if (lower)
						lo = boundY(lower.pxRound(posY(lo, scales[lower.scale], yDim, yOff)));
					let h = lo - hi;
					if (lower ? h * dir > 0 : h) {
						x = clamp(floor(s.pxRound(posX(x, sx, xDim, xOff)) + offset), left, right) - offset;
						// Add area strips to the ordinary contour so translucent overlaps blend once.
						fill ??= lower ? new Path2D() : new Path2D(paths.fill);
						// A transposed contour winds in the opposite direction around its baseline.
						if (!lower && sx.ori == 1)
							rect(fill, x, lo, 1, -h);
						else
							rect(fill, x, hi, 1, h);
						if (!lower && paths.clip)
							rect(clip ??= new Path2D(paths.clip), x, min(hi, lo), 1, abs(h));
					}
				}
			}
			if (fill)
				return lower ? [fill] : (paths._area = [fill, clip, offset]);
		});
	}

	const CLIP_FILL_STROKE = BAND_CLIP_FILL | BAND_CLIP_STROKE;

	function strokeFill(strokeStyle, lineWidth, lineDash, lineCap, fillStyle, strokePath, fillPath, flags, boundsClip, gapsClip, gapsClip2, bandClip, isolatedSi, band, offset) {
		// drawPath already masked out inactive paints, including empty Maps.
		let canFill = fillPath != null;
		if (strokePath != null)
			setCtxStroke(strokeStyle, lineWidth, lineDash, lineCap);
		if (canFill) {
			let fill = fillStyle ?? transparent;
			if (fill != ctxFill)
				ctx.fillStyle = ctxFill = fill;
		}

		// Map paints change these shadows inside the saved canvas state.
		let _ctxFill = ctxFill;
		let _ctxStroke = ctxStroke;

		if (boundsClip) {
			ctx.save();
			ctx.clip(boundsClip);

			let isolated = canFill && isolatedSi != null && isolatedFillPaths(isolatedSi, band, offset);
			if (isolated) {
				let [path, clip] = isolated;
				if (clip) {
					ctx.save();
					ctx.clip(clip);
				}
				ctx.fill(path);
				clip && ctx.restore();
				// The area path includes its ordinary fill. Band strips only supplement the clipped band.
				canFill = bandClip != null;
			}

			gapsClip && ctx.clip(gapsClip);
		}

		// BOTH also clips strokes to the lower edge's gaps.
		if (bandClip) {
			ctx.clip(bandClip);
			(flags & BAND_CLIP_FILL) && gapsClip2 && ctx.clip(gapsClip2);
		}

		canFill && paintPath(fillPath, true);
		strokePath != null && paintPath(strokePath, false);

		if (boundsClip) {
			ctx.restore();
			ctxFill = _ctxFill;
			ctxStroke = _ctxStroke;
		}
	}

	function doFill(path) {
		ctx.fill(path);
	}

	function doStroke(path) {
		ctx.stroke(path);
	}

	function paintPath(path, fill) {
		const paint = fill ? doFill : doStroke;
		if (path.forEach) {
			path.forEach((paths, style) => {
				if (fill)
					ctx.fillStyle = ctxFill = style;
				else
					ctx.strokeStyle = ctxStroke = style;

				if (isArr(paths))
					paths.forEach(paint);
				else
					paint(paths);
			});
		}
		else
			paint(path);
	}

	function drawOrthoLines(lines, axisIdx, offs, filts, ori, pos0, len) {
		let width = roundDec(lines.width * pxRatio, 3);
		let stroke = lines.stroke(self, axisIdx);
		let offset = pxAlign == 1 ? (width % 2) / 2 : 0;

		translateOffset(offset);
		setCtxStroke(stroke, width, lines.dash, lines.cap);
		ctx.beginPath();

		let pos1 = pos0 + len;
		for (let i = 0; i < offs.length; i++) {
			if (filts[i] != null) {
				let off = offs[i];
				if (ori == 0) {
					ctx.moveTo(off, pos0);
					ctx.lineTo(off, pos1);
				}
				else {
					ctx.moveTo(pos0, off);
					ctx.lineTo(pos1, off);
				}
			}
		}

		ctx.stroke();

		translateOffset(-offset);
	}

	function drawAxesGrid() {
		for (let i = 0; i < axes.length; i++) {
			let axis = axes[i];

			if (!axis.show || !axis._show)
				continue;

			let side = axis.side;
			let ori = side % 2;

			let x, y;

			let fillStyle = axis.stroke(self, i);

			let shiftDir = side == 0 || side == 3 ? -1 : 1;

			let [_incr, _space] = axis._found;

			// axis label
			if (axis.label != null) {
				let shiftAmt = axis.labelGap * shiftDir;
				let baseLpos = round((axis._lpos + shiftAmt) * pxRatio);

				setFontStyle(axis.labelFont[0], fillStyle, "center", side == 2 ? TOP : BOTTOM);

				ctx.save();

				if (ori == 1) {
					x = y = 0;

					ctx.translate(
						baseLpos,
						round(plotTop + plotHgt / 2),
					);
					ctx.rotate((side == 3 ? -PI : PI) / 2);

				}
				else {
					x = round(plotLft + plotWid / 2);
					y = baseLpos;
				}

				let _label = isFn(axis.label) ? axis.label(self, i, _incr, _space) : axis.label;

				ctx.fillText(_label, x, y);

				ctx.restore();
			}

			if (_space == 0)
				continue;

			let scale = scales[axis.scale];

			let plotDim = ori == 0 ? plotWid : plotHgt;
			let plotOff = ori == 0 ? plotLft : plotTop;

			let _splits = axis._splits;

			let ticks = axis.ticks;
			let splits = _splits;
			// Line filters must not see edits made by the ordinal label filter.
			if (scale.distr == 2 && (ticks.show || axis.grid.show))
				[splits, _incr] = ordinalTicks(splits, data0);

			let border = axis.border;
			let _tickSize = ticks.show ? ticks.size : 0;
			let tickSize = round(_tickSize * pxRatio);
			let axisGap = round((axis.alignTo == 2 ? axis._size - _tickSize - axis.gap : axis.gap) * pxRatio);

			// rotating of labels only supported on bottom x axis
			let angle = axis._rotate * -PI/180;

			let basePos  = pxRound(axis._pos * pxRatio);
			let shiftAmt = (tickSize + axisGap) * shiftDir;
			let finalPos = basePos + shiftAmt;
			    y        = ori == 0 ? finalPos : 0;
			    x        = ori == 1 ? finalPos : 0;

			let font         = axis.font[0];
			let textAlign    = axis.align == 1 ? LEFT :
			                   axis.align == 2 ? RIGHT :
			                   angle > 0 ? LEFT :
			                   angle < 0 ? RIGHT :
			                   ori == 0 ? "center" : side == 3 ? RIGHT : LEFT;
			let textBaseline = angle ||
			                   ori == 1 ? "middle" : side == 2 ? TOP   : BOTTOM;

			setFontStyle(font, fillStyle, textAlign, textBaseline);

			let lineHeight = axis.font[1] * axis.lineGap;

			let canOffs = _splits.map(val => pxRound(getPos(val, scale, plotDim, plotOff)));

			let _values = axis._values;

			for (let i = 0; i < _values.length; i++) {
				let val = _values[i];

				if (val != null) {
					if (ori == 0)
						x = canOffs[i];
					else
						y = canOffs[i];

					val = "" + val;

					let _parts = val.indexOf("\n") == -1 ? [val] : val.split(/\n/gm);

					for (let j = 0; j < _parts.length; j++) {
						let text = _parts[j];

						if (angle) {
							ctx.save();
							ctx.translate(x, y + j * lineHeight); // can this be replaced with position math?
							ctx.rotate(angle); // can this be done once?
							ctx.fillText(text, 0, 0);
							ctx.restore();
						}
						else
							ctx.fillText(text, x, y + j * lineHeight);
					}
				}
			}

			if (ticks.show)
				drawOrthoLines(ticks, i, canOffs, ticks.filter(self, splits, i, _space, _incr), ori, basePos, tickSize * shiftDir);

			let grid = axis.grid;
			if (grid.show) {
				drawOrthoLines(grid, i, canOffs, grid.filter(self, splits, i, _space, _incr), ori,
					ori == 0 ? plotTop : plotLft, ori == 0 ? plotHgt : plotWid);
			}

			if (border.show)
				drawOrthoLines(border, i, [basePos], [1], 1 - ori, plotOff, plotDim);
		}

		fire("drawAxes");
	}

	function resetExtrema(s) {
		s.min = s.max = null;
		if (s.minAbs !== undefined) s.minAbs = undefined;
	}

	function resetYSeries(all, keys, paths = true, key = null) {
		if (all) {
			redrawDirty.clear();
			if (series[0]?.minAbs !== undefined) series[0].minAbs = undefined;
		}

		for (let i = 1; i < series.length; i++) {
			let s = series[i];
			if (paths)
				resetPaths(s);
			if (all && s._barSpan)
				s._barSpan = null;
			if (all || key != null && s.scale == key || keys?.has(s.scale)) {
				resetExtrema(s);
				if (mode == 2)
					s.facets.forEach(resetExtrema);
			}
		}
	}

	let destroyed = false;
	let queuedCommit = false;


	function makeLegend(group) {
		const tip = FEAT_TOOLTIP && group != null;
		const stats = !tip && showStats;
		if (!tip)
			shouldRenderLegend = true;
		return FEAT_LEGEND && createLegend(self, tip ? tooltipPosition.parent : root, {
			...(FEAT_TOOLTIP && {tooltip: tip}),
			legend: tip ? {...group.opts, live: true, mount: (_, el) => tooltipPosition.mount(group, el)} : legend,
			series,
			columns: stats ? legend.values[1] : (group ?? liveView).cols,
			multi: stats ? multiValStats : (group ?? liveView).multi,
			mode,
			cursorFocus,
			bind: cursor.bind,
			emit: handleLegendEvent,
		});
	}

	function syncLegend(position = false) {
		// The initial stats table need not wait for the tooltip's cursor selection.
		if (FEAT_LEGEND && shouldRenderLegend && !destroyed && (!shouldSelectLegend || !ready && shouldRenderStats)) {
			shouldRenderLegend = false;
			if (legendView && (!showStats || shouldRenderStats)) {
				shouldRenderStats = false;
				legendView.render(legend.values, focusedSeries);
				// Legend dimensions can move the overlay within the grid.
				syncRect(true);
				position = true;
			}
			if (FEAT_TOOLTIP)
				liveView?.table?.render(liveView.opts.values, focusedSeries);
		}
		if (position)
			tooltipPosition?.update();
	}

	let deferHooks = false;
	let hooksQueue = [];

	function flushHooks() {
		deferHooks = false;

		for (let i = 0; i < hooksQueue.length; i++)
			fire(...hooksQueue[i])

		hooksQueue.length = 0;
	}

	function commit() {
		if (!destroyed && !queuedCommit) {
			let run = queuedCommit = () => {
				// A synchronous batch invalidates this callback, not any later queued work.
				if (queuedCommit == run)
					_commit();
			};
			queueMicrotask(run);
		}
	}

	// manual batching (aka immediate mode), skips microtask queue
	function batch(fn, _deferHooks = false) {
		queuedCommit = true;
		deferHooks = _deferHooks;

		fn(self);
		_commit();

		if (_deferHooks && hooksQueue.length > 0)
			queueMicrotask(flushHooks);
	}

	self.batch = batch;

	function setCanvasSize() {
		setStylePx(wrap, WIDTH,  fullWidCss);
		setStylePx(wrap, HEIGHT, fullHgtCss);

		let width = round(fullWidCss * pxRatio);
		let height = round(fullHgtCss * pxRatio);
		canToCssX = fullWidCss / width;
		canToCssY = fullHgtCss / height;
		let resizeX = !ready || can.width != width;
		let resizeY = !ready || can.height != height;

		if (resizeX)
			can.width = width;
		if (resizeY)
			can.height = height;

		if (resizeX || resizeY)
			resetCtxCache();
	}

	function resetCtxCache() {
		ctxStroke = ctxFill = ctxWidth = ctxJoin = ctxCap = ctxFont = ctxAlign = ctxBaseline = ctxDash = null;
		ctxAlpha = 1;
	}

	function onCtxRestored() {
		// A restored context has default styles even when its dimensions did not change.
		resetCtxCache();
		commit();
	}

	function onCanvas(onOff) {
		onOff("contextlost", can, commit);
		onOff("contextrestored", can, onCtxRestored);
	}

	function replaceLostCanvas() {
		let can2 = can.cloneNode(false);
		let ctx2 = can2.getContext("2d", opts.ctxAttrs);

		// Keep the original eligible for native restoration if the replacement also fails.
		if (ctx2 == null || ctx2.isContextLost?.())
			return false;

		onCanvas(off);
		can.replaceWith(can2);
		if (!domRoot)
			self.root = root = wrap = can2;
		can = can2;
		self.ctx = ctx = ctx2;
		onCanvas(on);
		resetCtxCache();
		return true;
	}

	function setPlotRect(el) {
		if (el != null) {
			setStylePx(el, LEFT,   plotLftCss);
			setStylePx(el, TOP,    plotTopCss);
			setStylePx(el, WIDTH,  plotWidCss);
			setStylePx(el, HEIGHT, plotHgtCss);
		}
	}

	function applyLayout(plotChanged, axesChanged) {
		if (plotChanged) {
			setPlotRect(under);
			setPlotRect(over);
		}

		if (plotChanged || axesChanged) {
			axes.forEach(({ _el, _show, _size, _pos, side }) => {
				if (_el != null) {
					if (_show) {
						let posOffset = (side == 3 || side == 0 ? _size : 0);
						let isVt = side % 2 == 1;

						setStylePx(_el, isVt ? LEFT   : TOP,    _pos - posOffset);
						setStylePx(_el, isVt ? WIDTH  : HEIGHT, _size);
						setStylePx(_el, isVt ? TOP    : LEFT,   isVt ? plotTopCss : plotLftCss);
						setStylePx(_el, isVt ? HEIGHT : WIDTH,  isVt ? plotHgtCss : plotWidCss);
					}
					setClass(_el, OFF, !_show);
				}
			});
		}

		syncRect(true);
	}

	function resizeOverlays(prevWidth, prevHeight) {
		let pctWid = plotWidCss / prevWidth;
		let pctHgt = plotHgtCss / prevHeight;

		if (!shouldSetCursor && cursor.left >= 0 && (showCursor || needsCursorData())) {
			cursor.left *= pctWid;
			cursor.top  *= pctHgt;

			if (needsCursorData()) {
				mouseLeft1 = cursor.left;
				mouseTop1 = cursor.top;
				shouldSetCursor = shouldSetLegend = true;
			}
			else {
				syncCursorLines();

				for (let pt of cursorPts) {
					let box = pt?.box;
					if (box != null) {
						box.left *= pctWid;
						box.top *= pctHgt;
					}
				}
			}
		}

		if (select.show && !shouldSetSelect && select.left >= 0 && select.width > 0) {
			setSelH(select.left * pctWid, select.width * pctWid);
			setSelV(select.top * pctHgt, select.height * pctHgt);
		}
	}

	function hasPendingData() {
		return stackDirty.size > 0 || shouldSetScales || FEAT_LEGEND && (shouldRefreshStats || shouldSetLegendColumns);
	}

	function _commit() {
	//	log("_commit()", arguments);

		if (destroyed)
			return;

		if (stackDirty.size > 0) {
			for (let k of stackDirty) redrawDirty.delete(k);
			resetYSeries(false, stackDirty);
			setScaleData();
			shouldSetScales = true;
		}

		if (shouldSetScales) {
			shouldRefreshStats = showStats;
			setScales();
			shouldSetScales = false;
			viaAutoScaleX = false;
		}

		if (FEAT_LEGEND && shouldSetLegendColumns) {
			setLegendColumns();
			shouldSetLegend = true;
		}
		if (FEAT_LEGEND && shouldRefreshStats)
			refreshStats();

		let initialLive = false;
		if (!ready) {
			initialLive = showLegend && !showStats;
			if (FEAT_LEGEND && initialLive) {
				if (shouldSetLegend)
					updateLegendValues();
				shouldSetLegend = false;
				selectLegend();
			}
			// A synchronous setSize() from legend.mount joins this commit.
			if (showLegend) {
				legendView ??= makeLegend();
				syncLegend();
			}

			// Process data changes from mount without requeuing layout while waiting for a size.
			let pending = hasPendingData();
			if (destroyed || pending || fullWidCss <= 0 || fullHgtCss <= 0) {
				queuedCommit = false;
				if (pending)
					commit();
				return;
			}
		}

		if (shouldLayout) {
			let changedY = updateLayout();
			shouldLayout = false;
			for (let k of changedY)
				fire("setScale", k);
		}

		let didDraw = fullWidCss > 0 && fullHgtCss > 0 && (!ctx.isContextLost?.() || replaceLostCanvas());
		if (didDraw) {
			ctx.clearRect(0, 0, can.width, can.height);

			// A hook or another series can request the inherited stroke before its own series draws.
			for (let i = 1; i < series.length; i++) {
				let s = series[i];
				if (!FEAT_PATHS || s._stroke !== undefined) {
					s._stroke = undefined;
					FEAT_POINTS && (s.points._stroke = s.points._fill = null);
				}
			}

			fire("drawClear");
			drawOrder.forEach(fn => fn());
			fire("draw");
		}

		if (select.show && shouldSetSelect) {
			setSelect(select);
			shouldSetSelect = false;
		}

		// Cursor and legend hooks can request a follow-up after drawing has finished.
		queuedCommit = false;

		// Don't clear the values prepared before layout or set explicitly in mount.
		let initialHidden = FEAT_LEGEND && initialLive && shouldSetCursor && mouseLeft1 < 0 && mouseTop1 < 0;
		let update = shouldSetCursor && (showCursor || needsCursorData());
		if (update && !initialHidden)
			updateCursor(null, true, false);
		else if (FEAT_LEGEND && shouldSetLegend && (showLive || hasLegendSelection()))
			setLegend();
		else if (FEAT_LEGEND) {
			if (initialHidden) {
				shouldSetCursor = false;
				syncCursorLines();
			}
			const selectionChanged = selectLegend() && hasLegendSelection();
			syncLegend(true);
			if (initialHidden || selectionChanged)
				fire("setLegend");
			if (update)
				fire("setCursor");
		}

		if (rect == null)
			tooltipPosition?.update();

		// Late hooks can request work after its phase has already finished.
		if (shouldLayout || hasPendingData())
			commit();

		if (!usePathCache)
			resetYSeries(false);

		// Keep data needed by a pending render.
		if (!useDataCache && didDraw && !queuedCommit)
			clearDataCache();

		if (!ready && !queuedCommit && didDraw && !destroyed) {
			// The tooltip needs the final overlay geometry, unlike the regular legend.
			ready = true;
			if (FEAT_LEGEND && FEAT_TOOLTIP && showTooltip) {
				tooltipPosition = createTooltip(self, plotWin, () => activeTooltip, () => rect);
				for (let group of liveViews) {
					if (destroyed) break;
					group.table = makeLegend(group);
					group.table.render(group.opts.values, focusedSeries);
				}
			}
			if (!destroyed) {
				self.status = 1;
				fire("ready");
			}
		}
	}


	function clearDispCache() {
		self._disp = null;
	}

	function clearDataCache() {
		clearDispCache();
		// TODO: Require all interactive/data-dependent features to be disabled (cursor, legend toggling, resize, DPR updates, etc.).
		let empty = mode == 1 ? emptyColumn : emptyFacets;
		self.data = self._data = data = (self.data ?? EMPTY_ARR).map(empty);
		self._base = null;
		data0 = mode == 1 ? data[0] : null;
		dataLen = 0;

		if (opts.data != null)
			opts.data = opts.data.map(empty);
	}

	self.clearCache = targets => {
		let paths = targets == null || targets.paths === true;
		let data = targets == null || targets.data === true;
		if (paths || data)
			invalidateBandGroups();
		if (paths)
			resetYSeries(false);
		if (data)
			clearDataCache();
	};

	function reuseX(ranged) {
		// Reuse the current window without acquiring a lock or replacing a real request.
		pendScales[xScaleKey] ??= { min: ranged ? null : scaleX.min, max: ranged ? null : scaleX.max, redraw: true };
		shouldSetScales = true;
	}

	self.redraw = (rebuildPaths, recalcAxes) => {
		shouldLayout = shouldLayout || recalcAxes || false;

		if (rebuildPaths !== false)
			reuseX(scaleX._rawY != null);

		commit();
	};


	function setRange(key, min, max) {
		let sc = scales[key];

		if (sc.from == null) {
			if (isFullyExplicit(min, max) && min >= max)
				return;

		//	log("setRange()", arguments);

			pendScales[key] = {min, max};

			shouldSetScales = true;
			commit();
		}
	}

	self.setRange = setRange;

	function setScale(key, opts) {
		setRange(key, opts.min, opts.max);
	}

	self.setScale = setScale;

//	INTERACTION

	let vCursor, hCursor;

	function syncCursorLines() {
		vCursor && moveCursorEl(vCursor, round(cursor.left), 0);
		hCursor && moveCursorEl(hCursor, 0, round(cursor.top));
	}

	// starting position before cursor.move
	let rawMouseLeft0;
	let rawMouseTop0;

	// starting position
	let mouseLeft0;
	let mouseTop0;

	// current position
	let mouseLeft1 = cursor.left;
	let mouseTop1 = cursor.top;

	let dragging = false;

	const drag = cursor.drag;

	drag.setRange = drag.setScale ?? drag.setRange;

	let dragX = drag.x;
	let dragY = drag.y;

	if (showCursor) {
		let x = cursor.x && {el: placeDiv(CURSOR_X, over)};
		let y = cursor.y && {el: placeDiv(CURSOR_Y, over)};
		vCursor = xIsH ? x : y;
		hCursor = xIsH ? y : x;
	}

	const select = self.select = assign({
		show:   true,
		over:   true,
		left:   0,
		width:  0,
		top:    0,
		height: 0,
	}, opts.select);

	const selectParent = select.over ? over : under;
	select.show = selectParent != null && select.show;
	const selectDiv = select.show ? placeDiv(SELECT, selectParent) : null;

	function setSelect(opts, _fire) {
		if (select.show) {
			for (let prop in emptySelect) {
				if (prop in opts)
					setStylePx(selectDiv, prop, select[prop] = opts[prop]);
			}

			_fire !== false && fire("setSelect");
		}
	}

	self.setSelect = setSelect;

	function hideCursorPoint(i) {
		let s = series[i];

		if (!s.show && showCursor && (!cursorOnePt || i == cursorPtSeries)) {
			let pt = cursorPts[cursorOnePt ? 0 : i];
			pt != null && moveCursorEl(pt);
		}
	}

	function setSeriesShow(i, show) {
		let s = series[i];
		let showChanged = s.show != show;
		s.show = show;
		hideCursorPoint(i);
		if (showChanged) {
			if (hasLegendView) {
				shouldRenderLegend = true;
				shouldRenderStats = showStats;
			}
			let reselect = FEAT_LEGEND && hasLegendSelection();
			if (FEAT_LEGEND && FEAT_TOOLTIP)
				shouldSetLegend ||= showTooltip;
			if (FEAT_LEGEND)
				shouldSelectLegend ||= reselect;
			if (cursorDists != null && !show)
				cursorDists[i] = inf;
			if (cursorOnePt || cursorDists != null || reselect || showTooltip)
				shouldSetCursor = cursor.left >= 0;

			if (stackedSeries[i]) {
				stackDirty.add(s.scale);
				if (stackedSeries[i].dir != 0)
					stackBandsDirty = true;
			}
		}

		if (mode == 2) {
			invalidateScale(s.facets[0].scale);
			invalidateScale(s.facets[1].scale);
		}
		else
			invalidateScale(s.scale);

		commit();
	}

	function setSeries(i, opts, _fire, _pub) {
	//	log("setSeries()", arguments);

		shouldRefreshStats = showStats;
		showStats && commit();

		// Cursor moves reselect inline; explicit setters defer selection to the commit.
		if (opts.focus != null && setFocus(i) && shouldSelectLegend)
			commit();

		if (opts.show != null) {
			if (i == null) {
				series.forEach((s, si) => {
					if (si > 0)
						setSeriesShow(si, opts.show);
				});
			}
			else {
				let si = +i;
				if (si > 0 && si < series.length && si % 1 == 0)
					setSeriesShow(si, opts.show);
			}
		}

		syncLegend();
		_fire !== false && fire("setSeries", i, opts);

		_pub && pubSync("setSeries", i, opts);
	}

	self.setSeries = setSeries;

	function setBand(bi, opts) {
		assign(bands[bi], opts);
		invalidateBandGroups();
	}

	function addBand(opts, bi) {
		initBand(opts);
		bi = bi == null ? bands.length : bi;
		bands.splice(bi, 0, opts);
		invalidateBandGroups();
	}

	function delBand(bi) {
		if (bi == null)
			bands.length = 0;
		else
			bands.splice(bi, 1);
		invalidateBandGroups();
	}

	self.addBand = hasStack ? noop : addBand;
	self.setBand = hasStack ? noop : setBand;
	self.delBand = hasStack ? noop : delBand;

	function setAlpha(i, value) {
		series[i].alpha = value;

		if (showCursor && cursorPts[i] != null)
			cursorPts[i].el.style.opacity = value;

	}

	let focusedSeries = null;
	const FOCUS_TRUE  = {focus: true};

	function setSeriesFocus(s, i) {
		if (mode == 1 || i > 0) {
			let allFocused = focusedSeries == null;
			let isFocused = allFocused || i == 0 || s == focusedSeries;
			s._focus = allFocused ? null : isFocused;
			focus.alpha != 1 && setAlpha(i, isFocused ? 1 : focus.alpha);
		}
	}

	function setFocus(i) {
		let focused = i == null ? null : series[i];
		if (focused != focusedSeries) {
		//	log("setFocus()", arguments);

			focusedSeries = focused;
			series.forEach(setSeriesFocus);
			if (FEAT_LEGEND)
				shouldSelectLegend ||= hasLegendSelection();
			shouldRenderLegend = hasLegendView;
			shouldRenderStats = showStats;
			if (focus.alpha != 1 || focus.promote)
				commit();
			return true;
		}
		return false;
	}


	function posToVal(pos, scale, can) {
		let sc = scales[scale];

		// Use the same rounded rectangle as valToPos(), including before a pending resize commits.
		if (can)
			pos -= sc.ori == 1 ? plotTop : plotLft;

		let dim = can ? plotWid : plotWidCss;

		if (sc.ori == 1) {
			dim = can ? plotHgt : plotHgtCss;
			pos = dim - pos;
		}

		if (sc.dir == -1)
			pos = dim - pos;

		let _min = sc._min,
			_max = sc._max,
			pct = pos / dim;

		let sv = _min + (_max - _min) * pct;

		let distr = sc.distr;

		return (
			distr == 3 ? pow(10, sv) :
			distr == 4 ? sinh(sv, sc._asinh) :
			distr == 100 ? sc.bwd(sv) :
			sv
		);
	}

	function closestIdxFromXpos(pos, can) {
		let v = posToVal(pos, xScaleKey, can);
		return closestIdx(v, data[0], i0, i1);
	}

	self.valToIdx = val => closestIdx(val, data[0]);
	self.posToIdx = closestIdxFromXpos;
	self.posToVal = posToVal;
	self.valToPos = (val, scale, can) => (
		scales[scale].ori == 0 ?
		getHPos(val, scales[scale],
			can ? plotWid : plotWidCss,
			can ? plotLft : 0,
		) :
		getVPos(val, scales[scale],
			can ? plotHgt : plotHgtCss,
			can ? plotTop : 0,
		)
	);

	self.setCursor = (opts, _fire, _pub) => {
		mouseLeft1 = opts.left;
		mouseTop1 = opts.top;
	//	assign(cursor, opts);
		updateCursor(null, _fire, _pub);
	};

	function setSelH(off, dim) {
		setStylePx(selectDiv, LEFT,  select.left = off);
		setStylePx(selectDiv, WIDTH, select.width = dim);
	}

	function setSelV(off, dim) {
		setStylePx(selectDiv, TOP,    select.top = off);
		setStylePx(selectDiv, HEIGHT, select.height = dim);
	}

	const setSelX = xIsH ? setSelH : setSelV;
	const setSelY = xIsH ? setSelV : setSelH;

	function projectDrag(src, srcKey, key, horizontal, setSel) {
		let sel = src.select;
		let off = horizontal ? sel.left : sel.top;
		let end = off + (horizontal ? sel.width : sel.height);
		let a = self.valToPos(src.posToVal(off, srcKey), key);
		let b = self.valToPos(src.posToVal(end, srcKey), key);
		setSel(min(a, b), abs(b - a));
	}

	const hasHit = i => activeIdxs[i] != null && series[i].show;
	const hitGroup = group => group.members.some(hasHit);

	// Indices target the live owner; explicit calls also reselect cached stats.
	function setLegend(opts, _fire) {
		if (FEAT_LEGEND && shouldSetLegendColumns)
			setLegendColumns();

		if (opts != null) {
			if (opts.idxs)
				opts.idxs.forEach((idx, i) => activeIdxs[i] = idx);
			else if (!isUndef(opts.idx))
				activeIdxs.fill(opts.idx);
		}

		if (showTooltip) {
			activeTooltip = liveViews.find(hitGroup);
			// A standalone tooltip still formats null indices on a miss.
			if (tooltips.length > 1 && activeTooltip != liveView) {
				liveView = activeTooltip;
				shouldSelectLegend = shouldRenderLegend = true;
			}
		}
		if (live && liveView) {
			liveView.opts.idx = opts == null && cursor.idx != null ? cursor.idx : activeIdxs[0];
			if (showLive)
				updateLegendValues();
		}

		// Also restore identity order once if callers removed all selection callbacks.
		selectLegend(hasLegendSelection() || opts != null && legendCandidates != null);
		if (opts != null && showStats)
			selectLegend(true, true);
		shouldSetLegend = false;
		syncLegend(true);

		_fire !== false && fire("setLegend");
	}

	self.setLegend = setLegend;

	function updateLegendValues() {
		let changed = false;
		let j = 0;
		const {opts, members, multi, cols} = liveView;
		const end = !FEAT_TOOLTIP || members == null ? series.length : members.length + 1;
		for (let k = mode == 1 && !multi ? 0 : 1; k < end; k++) {
			let i = !FEAT_TOOLTIP || members == null || k == 0 ? k : members[k - 1];
			let s = series[i];
			let idx = activeIdxs[i];

			if (multi) {
				let vals = s.values(self, i, idx) ?? cols;
				opts.values[i] = showTooltip ? assign({}, vals) : vals;
				// Callbacks can reuse records. Snapshot the fixed columns in series order.
				for (let key in cols) {
					let val = vals[key];
					changed ||= val !== legendValuesPrev[j];
					legendValuesPrev[j++] = val;
				}
			}
			else {
				let src = self.data[i];
				let val = s.value(self, idx == null ? null : (mode == 1 ? src : src[1])[idx], i, idx) ?? LEGEND_DISP;
				let vals = opts.values[i] ??= {};
				changed ||= val !== vals._;
				vals._ = val;
			}
		}
		shouldRenderLegend ||= changed;
	}

	function setCursorPointPos(pt, si) {
		let box = pt.box;
		let s = series[si];
		let idx = activeIdxs[si];

		if (cursor.left < 0 || s == null || !s.show || (stackedSeries[si] && self.data[si]?.[idx] === 0)) {
			moveCursorEl(pt);
			return;
		}

		if (box != null) {
			let {left, top, width, height} = box;
			let off = width <= 0 || height <= 0 || left + width <= 0 || top + height <= 0 || left >= plotWidCss || top >= plotHgtCss;

			// Preserve exact CSS bounds and show rectangles that partially overlap the plot.
			moveCursorEl(pt, left, top, off);
			return;
		}

		let sx, sy, xVal, yVal;

		if (mode == 1) {
			sx = scaleX;
			sy = scales[s.scale];
			xVal = data[0]?.[idx];
			yVal = data[si]?.[idx];
		}
		else {
			let d = data[si];
			sx = scales[s.facets[0].scale];
			sy = scales[s.facets[1].scale];
			xVal = d?.[0]?.[idx];
			yVal = d?.[1]?.[idx];
		}

		if (idx == null || xVal == null || yVal == null) {
			moveCursorEl(pt);
			return;
		}

		// Project once for both CSS visibility and the pixel-aligned canvas center.
		let horiz = sx.ori == 0;
		let xPct = getHPos(horiz ? xVal : yVal, horiz ? sx : sy, 1, 0);
		let yPct = getVPos(horiz ? yVal : xVal, horiz ? sy : sx, 1, 0);
		let left = xPct * plotWidCss;
		let top = yPct * plotHgtCss;
		let off = left < -1e-9 || top < -1e-9 || left > plotWidCss + 1e-9 || top > plotHgtCss + 1e-9;

		if (!off) {
			let x = s.pxRound(plotLft + xPct * plotWid);
			let y = s.pxRound(plotTop + yPct * plotHgt);
			let sp = s.points;
			let offset = pxOffset(roundDec(sp.width * pxRatio, 3), sp.pxAlign);

			// Match the painted canvas center, without another CSS-pixel snap.
			left = (x + offset) * canToCssX - plotLftCss;
			top = (y + offset) * canToCssY - plotTopCss;
		}
		else {
			left = ceil(left);
			top = ceil(top);
		}

		// A painted center can extend past the plot edge after pixel alignment.
		moveCursorEl(pt, left, top, off);
	}

	function placeCursorPoint(pt, si, size, fill, stroke) {
		styleCursorPoint(pt, size, fill, stroke);
		if (cursorOnePt && cursorPtSeries != si) {
			cursorPtSeries = si;
			if (cursorPtMembers?.length)
				setClass(pt.el, LEGEND_EXCLUDE, !cursorPtMembers[si]);
		}
		setCursorPointPos(pt, si);
	}

	function syncCursorPoints() {
		cursorPts.forEach((pt, i) => {
			if (pt != null)
				setCursorPointPos(pt, cursorOnePt ? cursorPtSeries : i);
		});
	}

	function updateCursor(src, _fire, _pub) {
	//	ts == null && log("updateCursor()", arguments);

		const forceCursor = shouldSetCursor;
		shouldSetCursor = false;

		const rawMouseLeft1 = mouseLeft1;
		const rawMouseTop1 = mouseTop1;

		// A negative pair is a hide request, not a position to snap or round to the plot edge.
		if (mouseLeft1 < 0 && mouseTop1 < 0)
			mouseLeft1 = mouseTop1 = -10;
		else
			[mouseLeft1, mouseTop1] = cursor.move(self, mouseLeft1, mouseTop1);

		cursor.left = mouseLeft1;
		cursor.top = mouseTop1;

		if (showCursor)
			syncCursorLines();

		let idx;

		// when zooming to an x scale range between datapoints the binary search
		// for nearest min/max indices results in this condition. cheap hack :D
		let noDataInRange = i0 > i1; // works for mode 1 only

		let closestDist = inf;
		let closestSeries = null;
		let cursorHidden = mouseLeft1 < 0 || dataLen == 0 || noDataInRange;
		cursorDists?.fill(inf);

		let xDim = xIsH ? plotWidCss : plotHgtCss;
		let yDim = xIsH ? plotHgtCss : plotWidCss;

		// if cursor hidden, hide points & clear legend vals
		if (cursorHidden) {
			idx = cursor.idx = null;
			activeIdxs.fill(null);

			for (let pt of cursorPts)
				pt != null && moveCursorEl(pt);

			if (cursorOnePt)
				cursorPtSeries = null;

			if (live || cursorDists != null)
				shouldSetLegend = true;
		}
		else {
			let valAtPosX;
			if (mode == 1) {
				valAtPosX = posToVal(xIsH ? mouseLeft1 : mouseTop1, xScaleKey);
				idx = cursor.idx = closestIdx(valAtPosX, data[0], i0, i1);
			}

			let mouseYPos = xIsH ? mouseTop1 : mouseLeft1;
			let biasScale, mouseYVal;
			let measure = cursorFocus || cursorDists != null;
			let needY = measure || cursorOnePt;

			let pointSeries = null, ptSize = 0, ptFill = '', ptStroke = '';

			for (let i = mode == 2 ? 1 : 0; i < series.length; i++) {
				let s = series[i];

				let dataIdx = (s.dataIdx == null ? cursor : s).dataIdx(self, i, idx, valAtPosX);
				shouldSetLegend ||= dataIdx != activeIdxs[i];
				activeIdxs[i] = dataIdx;

				if (i > 0 && s.show) {
					let yVal = needY && dataIdx != null ? (mode == 1 ? data[i] : data[i][1])[dataIdx] : null;
					if (measure && yVal != null) {
						let key = mode == 1 ? s.scale : s.facets[1].scale;
						let sy = scales[key];
						let yPos = valToPosY(yVal, sy, yDim, 0);
						let dist = abs(focus.dist(self, i, dataIdx, yPos, mouseYPos));
						if (cursorDists != null)
							cursorDists[i] = dist >= 0 ? dist : inf;

						if (cursorFocus && dist <= closestDist && dist < inf) {
							let bias = focus.bias;

							// Bias compares magnitudes on the same side of zero.
							if (bias != 0 && (biasScale != sy || sy.distr == 100)) {
								biasScale = sy;
								mouseYVal = posToVal(mouseYPos, key);
							}
							if (bias == 0 || (mouseYVal >= 0) == (yVal >= 0) &&
								(bias == 1 ? abs(yVal) >= abs(mouseYVal) : abs(yVal) <= abs(mouseYVal))) {
								closestDist = dist;
								closestSeries = i;
							}
						}
					}

					// Custom bounds can change without a new data index or legend value.
					let getBBox = s.points.bbox ?? points.bbox;
					if (shouldSetLegend || cursorOnePt || getBBox != null) {
						let pt = cursorPts[cursorOnePt ? 0 : i];
						let owner = pt != null && (!cursorOnePt || (cursorFocus ? i == closestSeries && closestDist <= focus.prox : yVal != null));

						let size;
						if (getBBox == null) {
							size = points.size(self, i);
							if (owner)
								pt.box = null;
						}
						else {
							// Callbacks can reuse one mutable box across series.
							let b = getBBox(self, i);
							if (owner) {
								let box = pt.box ??= {};
								box.left = b.left;
								box.top = b.top;
								box.width = b.width;
								box.height = b.height;
							}
						}
						let fill = points.fill(self, i);
						let stroke = points.stroke(self, i);
						if (!owner)
							continue;
						if (!cursorOnePt)
							placeCursorPoint(pt, i, size, fill, stroke);
						else {
							pointSeries = i;
							ptSize = size;
							ptFill = fill;
							ptStroke = stroke;
						}
					}
				}
			}

			if (cursorOnePt && cursorPts[0] != null) {
				let pt = cursorPts[0];
				if (pointSeries == null)
					pt.box = null;
				if (forceCursor || shouldSetLegend || pointSeries != cursorPtSeries || pt.box != null)
					placeCursorPoint(pt, pointSeries, ptSize, ptFill, ptStroke);
			}
		}

		// nit: cursor.drag.setSelect is assumed always true
		if (select.show && dragging) {
			if (src != null) {
				let [xKey, yKey] = syncOpts.scales;
				let [matchXKeys, matchYKeys] = syncOpts.match;
				let [xKeySrc, yKeySrc] = src.cursor.sync.scales;

				// match the dragX/dragY implicitness/explicitness of src
				let sdrag = src.cursor.drag;
				dragX = sdrag._x;
				dragY = sdrag._y;

				if (dragX || dragY) {
					let rotated = src.cursor.sync._rotated;
					let matchingX = xKey != null && xKeySrc != null && matchXKeys(xKey, xKeySrc);
					let matchingY = yKey != null && yKeySrc != null && matchYKeys(yKey, yKeySrc);
					if (matchingX && dragX)
						projectDrag(src, xKeySrc, xKey, !rotated, setSelX);
					else
						setSelX(0, xDim);

					if (matchingY && dragY)
						projectDrag(src, yKeySrc, yKey, rotated, setSelY);
					else
						setSelY(0, yDim);
				}
				else
					hideSelect();
			}
			else {
				// Thresholds use raw movement. The selection uses cursor.move() coordinates.
				let dx = abs(rawMouseLeft1 - rawMouseLeft0);
				let dy = abs(rawMouseTop1 - rawMouseTop0);
				let rawDX = xIsH ? dx : dy;
				let rawDY = xIsH ? dy : dx;

				dragX = drag.x && rawDX >= drag.dist;
				dragY = drag.y && rawDY >= drag.dist;

				let uni = drag.uni;

				if (uni != null) {
					// only calc drag status if they pass the dist thresh
					if (dragX && dragY) {
						dragX = rawDX >= uni;
						dragY = rawDY >= uni;

						// force unidirectionality when both are under uni limit
						if (!dragX && !dragY) {
							if (rawDY > rawDX)
								dragY = true;
							else
								dragX = true;
						}
					}
				}
				else if (drag.x && drag.y && (dragX || dragY))
					// if omni with no uni then both dragX / dragY should be true if either is true
					dragX = dragY = true;

				let dragH = xIsH ? dragX : dragY;
				let dragV = xIsH ? dragY : dragX;
				if (dragH)
					setSelH(min(mouseLeft0, mouseLeft1), abs(mouseLeft1 - mouseLeft0));
				else
					setSelH(0, dragV ? plotWidCss : 0);

				if (dragV)
					setSelV(min(mouseTop0, mouseTop1), abs(mouseTop1 - mouseTop0));
				else
					setSelV(0, dragH ? plotHgtCss : 0);
			}
		}

		drag._x = dragX;
		drag._y = dragY;

		let focusIdx = !cursorHidden && closestDist <= focus.prox ? closestSeries : null;
		let focusChanged = cursorFocus && (src == null || cursorHidden) && setFocus(focusIdx);

		if (shouldSetLegend)
			setLegend();
		else if (FEAT_LEGEND) {
			const selectionChanged = selectLegend(hasLegendSelection());
			syncLegend(true);
			if (selectionChanged)
				fire("setLegend");
		}

		if (src == null && _pub) {
			if (sync != null) {
				let [xSyncKey, ySyncKey] = syncOpts.scales;

				syncOpts.values[0] = xSyncKey != null ? posToVal(xIsH ? mouseLeft1 : mouseTop1, xSyncKey) : null;
				syncOpts.values[1] = ySyncKey != null ? posToVal(xIsH ? mouseTop1 : mouseLeft1, ySyncKey) : null;
			}

			pubSync(mousemove, mouseLeft1, mouseTop1, plotWidCss, plotHgtCss, idx);
		}


		if (focusChanged) {
			fire("setSeries", focusIdx, FOCUS_TRUE);
			if (src == null && _pub && syncOpts.setSeries)
				pubSync("setSeries", focusIdx, FOCUS_TRUE);
		}

		// A legend hook or sync peer can invalidate the rect after placement.
		if (rect == null)
			tooltipPosition?.update();
		_fire !== false && fire("setCursor");
	}

	let rect = null;

	Object.defineProperty(self, 'rect', {
		get() {
			if (rect == null)
				syncRect(false);

			return rect;
		},
	});

	function syncRect(defer = false) {
		if (over == null)
			return;

		if (defer)
			rect = null;
		else {
			rect = over.getBoundingClientRect();
			tooltipPosition?.update(rect);
			fire("syncRect", rect);
		}
	}

	function mouseMove(e, src, _l, _t, _w, _h) {
		if (cursor._lock)
			return;

		// Chrome on Windows has a bug which triggers a stray mousemove event after an initial mousedown event
		// when clicking into a plot as part of re-focusing the browser window.
		// we gotta ignore it to avoid triggering a phantom drag / setSelect
		// However, on touch-only devices Chrome-based browsers trigger a 0-distance mousemove before mousedown
		// so we don't ignore it when mousedown has set the dragging flag
		if (dragging && e != null && e.movementX == 0 && e.movementY == 0)
			return;

		cacheMouse(e, false, e != null && dragging, src, _l, _t, _w, _h);

		updateCursor(e != null ? null : src, true, e != null);
	}

	function snapEdge(pos, dim) {
		return pos <= 1 ? 0 : pos >= dim - 1 ? dim : pos;
	}

	function cacheMouse(e, initial, snap, src, _l, _t, _w, _h) {
		if (rect == null)
			syncRect(false);

		cursor.event = e;

		if (e != null) {
			_l = e.clientX - rect.left;
			_t = e.clientY - rect.top;
		}
		else {
			if (_l < 0 || _t < 0) {
				mouseLeft1 = mouseTop1 = -10;
				return;
			}

			let [xKey, yKey] = syncOpts.scales;

			let syncOptsSrc = src.cursor.sync;
			let [xValSrc, yValSrc] = syncOptsSrc.values;
			let [xKeySrc, yKeySrc] = syncOptsSrc.scales;
			let [matchXKeys, matchYKeys] = syncOpts.match;

			let rotSrc = syncOptsSrc._rotated;

			let xDim = xIsH ? plotWidCss : plotHgtCss,
				yDim = xIsH ? plotHgtCss : plotWidCss,
				_xDim = rotSrc ? _h : _w,
				_yDim = rotSrc ? _w : _h,
				_xPos = rotSrc ? _t : _l,
				_yPos = rotSrc ? _l : _t;

			if (xKeySrc != null)
				_l = xKey != null && matchXKeys(xKey, xKeySrc) ? getPos(xValSrc, scales[xKey], xDim, 0) : -10;
			else
				_l = xDim * (_xPos/_xDim);

			if (yKeySrc != null)
				_t = yKey != null && matchYKeys(yKey, yKeySrc) ? getPos(yValSrc, scales[yKey], yDim, 0) : -10;
			else
				_t = yDim * (_yPos/_yDim);

			if (!xIsH) {
				let __l = _l;
				_l = _t;
				_t = __l;
			}
		}

		if (snap && (src == null || src.cursor.event.type == mousemove)) {
			_l = snapEdge(_l, plotWidCss);
			_t = snapEdge(_t, plotHgtCss);
		}

		if (initial) {
			rawMouseLeft0 = _l;
			rawMouseTop0 = _t;

			[mouseLeft0, mouseTop0] = cursor.move(self, _l, _t);
		}
		else {
			mouseLeft1 = _l;
			mouseTop1 = _t;
		}
	}

	function hideSelect() {
		setSelect(emptySelect, false);
	}

	let downSelectLeft;
	let downSelectTop;
	let downSelectWidth;
	let downSelectHeight;

	function mouseDown(e, src, _l, _t, _w, _h) {
		if (e != null)
			mouseOwner = self.uid;

		dragging = true;
		dragX = dragY = drag._x = drag._y = false;

		cacheMouse(e, true, false, src, _l, _t, _w, _h);

		if (e != null) {
			if ((drag.x || drag.y) && !globalMouseMove)
				globalMouseMove = onMouse(mousemove, plotDoc, mouseMove, false);
			stopGlobalMouseUp();
			globalMouseUp = onMouse(mouseup, plotDoc, mouseUp, false);
			pubSync(mousedown, mouseLeft0, mouseTop0, plotWidCss, plotHgtCss, null);
		}

		downSelectLeft   = select.left;
		downSelectTop    = select.top;
		downSelectWidth  = select.width;
		downSelectHeight = select.height;
	}

	function setDragRange(key, start, end) {
		let min = posToVal(start, key);
		let max = posToVal(end, key);

		if (min > max)
			[min, max] = [max, min];

		if (isFn(drag.setRange)) {
			let range = drag.setRange(self, key, min, max);

			if (range == null)
				return;

			[min, max] = range;
		}
		else if (key == xScaleKey && xScaleDistr == 2 && dataLen > 0) {
			min = closestIdx(min, data[0]);
			max = closestIdx(max, data[0]);
			if (min == max)
				max++;
		}

		setRange(key, min, max);
	}

	function mouseUp(e, src, _l, _t, _w, _h) {
		stopGlobalMouseMove();

		dragging = drag._x = drag._y = false;

		cacheMouse(e, false, true, src, _l, _t, _w, _h);

		let hideCursor = e != null && (
			e.clientX < rect.left || e.clientX > rect.left + plotWidCss ||
			e.clientY < rect.top || e.clientY > rect.top + plotHgtCss
		);

		let { left, top, width, height } = select;

		let selectionChanged = (width > 0 || height > 0) && (
			downSelectLeft   != left   ||
			downSelectTop    != top    ||
			downSelectWidth  != width  ||
			downSelectHeight != height
		);

		selectionChanged && setSelect(select);

		if (drag.setRange && selectionChanged) {
			let xOff = xIsH ? left : top;
			let xDim = xIsH ? width : height;
			let yOff = xIsH ? top : left;
			let yDim = xIsH ? height : width;

			if (dragX)
				setDragRange(xScaleKey, xOff, xOff + xDim);

			if (dragY) {
				for (let k in scales) {
					let sc = scales[k];

					if (k != xScaleKey && sc.from == null && sc.min != inf)
						setDragRange(k, yOff + yDim, yOff);
				}
			}

			hideSelect();
		}
		else if (cursor.lock) {
			cursor._lock = src != null && src.cursor.lock ? src.cursor._lock : !cursor._lock;
			setClass(root, 'u-locked', cursor._lock);
			updateCursor(src, true, e != null);
		}

		if (e != null) {
			stopGlobalMouseUp();
			pubSync(mouseup, mouseLeft1, mouseTop1, plotWidCss, plotHgtCss, null);
		}

		if (hideCursor && !cursor._lock) {
			mouseLeft1 = mouseTop1 = -10;
			updateCursor(null, true, true);
		}

		if (mouseOwner == self.uid)
			mouseOwner = null;
	}

	function mouseLeave(e) {
		if (cursor._lock)
			return;

		if (globalMouseMove) {
			cacheMouse(e, false, true);
			updateCursor(null, true, true);
			return;
		}

		cursor.event = e;

		let _dragging = dragging;

		if (dragging) {
			// Browsers can miss the last move at a plot edge.
			const snapProx = 10;

			let dragH = xIsH ? dragX : dragY;
			let dragV = xIsH ? dragY : dragX;

			// For an XY drag, only snap the dimensions near a plot edge.
			if (dragH && (!dragV || mouseLeft1 <= snapProx || mouseLeft1 >= plotWidCss - snapProx))
				mouseLeft1 = mouseLeft1 < mouseLeft0 ? 0 : plotWidCss;

			if (dragV && (!dragH || mouseTop1 <= snapProx || mouseTop1 >= plotHgtCss - snapProx))
				mouseTop1 = mouseTop1 < mouseTop0 ? 0 : plotHgtCss;

			updateCursor(null, true, true);

			dragging = false;
		}

		mouseLeft1 = mouseTop1 = -10;
		updateCursor(null, true, true);

		if (_dragging)
			dragging = _dragging;
	}

	function dblClick(e) {
		if (cursor._lock)
			return;

		cursor.event = e;

		autoScaleX();

		hideSelect();

		if (e != null)
			pubSync(dblclick, mouseLeft1, mouseTop1, plotWidCss, plotHgtCss, null);
	}

	function onDppxChange() {
		setPxRatio();
	}

	const invalidateRect = () => self.syncRect(!tooltipPosition?.hasAnchor());

	function onPlotWindow(onOff) {
		if (plotWin == win)
			onOff(dppxchange, win, onDppxChange);
		else if (showCursor) {
			onOff(resize, plotWin, invalidateRect);
			onOff(scroll, plotWin, invalidateRect, true);
		}
	}

	// internal pub/sub
	const events = {
		mousedown: mouseDown,
		mousemove: mouseMove,
		mouseup: mouseUp,
		dblclick: dblClick,
		setSeries(e, src, idx, opts) {
			let seriesIdxMatcher = syncOpts.match[2];
			idx = seriesIdxMatcher(self, src, idx);
			idx != -1 && setSeries(idx, opts, true, false);
		},
	};

	if (showCursor) {
		on("click", wrap, e => {
			if (e.target === over) {
				let didDrag = mouseLeft1 != mouseLeft0 || mouseTop1 != mouseTop0;
				didDrag && drag.click(self, e);
			}
		}, true);

		onMouse(mousedown,  over, mouseDown);
		onMouse(mousemove,  over, e => {
			// Tracked drags handle the bubbling event on document instead.
			if (!globalMouseMove)
				mouseMove(e);
		});
		onMouse(mouseenter, over, e => {
			cursor.event = e;
			syncRect(false);
		});
		onMouse(mouseleave, over, mouseLeave);

		onMouse(dblclick, over, dblClick);

		self.syncRect = syncRect;
	}

	// external on/off
	const hooks = self.hooks = opts.hooks || {};

	function fire(evName, a1, a2) {
		if (deferHooks)
			hooksQueue.push([evName, a1, a2]);
		else {
			if (evName in hooks)
				hooks[evName].forEach(fn => fn.call(null, self, a1, a2));
		}
	}

	(opts.plugins || []).forEach(p => {
		for (let evName in p.hooks)
			hooks[evName] = (hooks[evName] || []).concat(p.hooks[evName]);
	});

	const syncOpts = assign({
		key: null,
		setSeries: false,
		filters: {
			pub: retTrue,
			sub: retTrue,
		},
		scales: [xScaleKey, yScaleKey],
		match: [retEq, retEq, seriesIdxMatcher],
		values: [null, null],
	}, cursor.sync);

	if (syncOpts.match.length == 2)
		syncOpts.match.push(seriesIdxMatcher);

	// Physical orientation is independent of axis order and nullable sync keys.
	syncOpts._rotated = !xIsH;
	cursor.sync = syncOpts;

	// Unlinked plots still run publication filters but have no peers.
	const sync = syncOpts.key == null ? null : _sync(syncOpts.key);

	function pubSync(type, x, y, w, h, i) {
		if (syncOpts.filters.pub(type, self, x, y, w, h, i))
			sync?.pub(type, self, x, y, w, h, i);
	}

	sync?.sub(self);

	function pub(type, src, x, y, w, h, i) {
		if (syncOpts.filters.sub(type, src, x, y, w, h, i))
			events[type](null, src, x, y, w, h);
	}

	self.pub = pub;

	function destroy() {
		if (destroyed)
			return;
		destroyed = true;
		queuedCommit = false;
		sync?.unsub(self);
		rectInvalidators.delete(invalidateRect);
		stopGlobalMouseMove();
		stopGlobalMouseUp();
		if (mouseOwner == self.uid)
			mouseOwner = null;
		onPlotWindow(off);
		onCanvas(off);
		root.remove();
		FEAT_LEGEND && legendView?.destroy();
		tooltipPosition?.destroy();
		if (FEAT_LEGEND && FEAT_TOOLTIP) {
			for (let group of liveViews) {
				group.table?.destroy();
				group.el = null;
			}
		}
		resetYSeries(false);
		clearDataCache();
		fire("destroy");
	}

	self.destroy = destroy;

	function _init() {
		if (destroyed)
			return;

		// Callback mounts choose the document by attaching the root before init().
		plotDoc = root.ownerDocument;
		plotWin = plotDoc.defaultView ?? win;
		if (showCursor && plotWin == win)
			rectInvalidators.add(invalidateRect);
		onPlotWindow(on);
		onCanvas(on);
		fire("init", opts, data);

		setData(data || opts.data, false);

		if (pendScales[xScaleKey])
			setScale(xScaleKey, pendScales[xScaleKey]);
		else
			autoScaleX();

		shouldSetSelect = select.show && (select.width > 0 || select.height > 0);
		shouldSetCursor = shouldSetLegend = true;

		setSize(opts);
	}

	series.forEach(initSeries);

	series.forEach((s, i) => { fire("addSeries", i); });

	axes.forEach(initAxis);

	if (then) {
		if (isFn(then))
			then(self, _init);
		else {
			then.appendChild(root);
			_init();
		}
	}
	else
		_init();

	return self;
}

uPlot.assign = assign;

uPlot.fmtNum = fmtNum;
uPlot.numDec = numDec;
uPlot.numSplits = numAxisSplits;
uPlot.logSplits = logAxisSplits;
uPlot.asinhSplits = asinhAxisSplits;
uPlot.rangeNum = rangeNum;
uPlot.autoAxisSize = autoAxisSize;
uPlot.rangeLog = rangeLog;
uPlot.rangeAsinh = rangeAsinh;
uPlot.scan = scanScale;
uPlot.orient   = orient;
uPlot.pxRatio = pxRatioGlobal;

if (FEAT_JOIN) {
	uPlot.join = join;
}

if (FEAT_TIME) {
	uPlot.fmtDate = fmtDate;
	uPlot.tzDate  = tzDate;
}

uPlot.sync = _sync;

if (FEAT_PATHS) {
	uPlot.addGap = addGap;
	uPlot.clipGaps = clipGaps;

	let paths = uPlot.paths = {};

	FEAT_POINTS        && (paths.points  = points);
	FEAT_PATHS_LINEAR  && (paths.linear  = linear);
	FEAT_PATHS_STEPPED && (paths.stepped = stepped);
	FEAT_PATHS_BARS    && (paths.bars    = bars);
	FEAT_PATHS_SPLINE  && (paths.spline  = spline);
	FEAT_PATHS_SPLINE2 && (paths.spline2 = spline2);
}
