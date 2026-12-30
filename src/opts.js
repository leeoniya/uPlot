import {
	FEAT_TIME,
} from './feats.js';

import {
	abs,
	min,
	max,
	clamp,

	inf,
	isFinite,
	pow,
	log2,
	log10,
	genIncrs,
	round,
	incrRoundUp,
	incrRoundDn,
	roundDec,
	floor,
	fmtNum,
	fixedDec,
	incrDec,
	numDec,
	exactDec,

	retArg1,
	noop,
	ceil,
	closestIdx,
} from './utils.js';

import {
	hexBlack,
	LEGEND_DISP,
} from './strings.js';

import {
	placeDiv,
	setStylePx,
	sizeCursorPoint,
} from './dom.js';

import {
	getFullYear,
	getMonth,
	getDate,
	getHours,
	getMinutes,
	getSeconds,
	guessSOP,
	resolveMidnight,
	floorSOP,
	midnightOffset,
	PERIOD_DAY,
	PERIOD_MONTH,
	PERIOD_YEAR,
} from './fmtDate.js';

//export const series = [];

// default formatters:

const onlyWhole = v => v % 1 == 0;

const allMults = [1,2,2.5,5];

export const decIncrs = genIncrs(10, -32, 0, allMults);
export const oneIncrs = genIncrs(10, 0, 32, allMults);
export const numIncrs = decIncrs.concat(oneIncrs);
export const wholeIncrs = oneIncrs.filter(onlyWhole);
export const log10ExpIncrs = numIncrs.filter((_, i) => allMults[i % allMults.length] != 2.5);

const NL = "\n";

const yyyy    = "{YYYY}";
const NLyyyy  = NL + yyyy;
const md      = "{M}/{D}";
const NLmd    = NL + md;
const NLmdyy  = NLmd + "/{YY}";

const aa      = "{aa}";
const hmm     = "{h}:{mm}";
const hmmaa   = hmm + aa;
const NLhmmaa = NL + hmmaa;
const ss      = ":{ss}";

const _ = null;

function genTimeStuffs(ms) {
	let	s  = ms * 1e3,
		m  = s  * 60,
		h  = m  * 60,
		d  = h  * 24,
		mo = d  * 30,
		y  = d  * 365;

	// Date cannot advance by less than 1 ms. Millisecond timestamps also need whole steps.
	let subSecIncrs = (ms == 1 ? wholeIncrs : decIncrs).filter(i => i >= ms && i < s);

	let timeIncrs = subSecIncrs.concat([
		// minute divisors (# of secs)
		s,
		s * 5,
		s * 10,
		s * 15,
		s * 30,
		// hour divisors (# of mins)
		m,
		m * 5,
		m * 10,
		m * 15,
		m * 30,
		// day divisors (# of hrs)
		h,
		h * 2,
		h * 3,
		h * 4,
		h * 6,
		h * 8,
		h * 12,
		// month divisors TODO: need more?
		d,
		d * 2,
		d * 3,
		d * 4,
		d * 5,
		d * 6,
		d * 7,
		d * 8,
		d * 9,
		d * 10,
		d * 15,
		// year divisors (# months, approx)
		mo,
		mo * 2,
		mo * 3,
		mo * 4,
		mo * 6,
		// century divisors
		y,
		y * 2,
		y * 5,
		y * 10,
		y * 25,
		y * 50,
		y * 100,
	]);

	// [0]:   minimum num secs in the tick incr
	// [1]:   default tick format
	// [2-7]: rollover tick formats
	// [8]:   mode: 0: replace [1] -> [2-7], 1: concat [1] + [2-7]
	const _timeAxisStamps = [
	//   tick incr    default          year                    month   day                   hour    min       sec   mode
		[y,           yyyy,            _,                      _,      _,                    _,      _,        _,       1],
		[d * 28,      "{MMM}",         NLyyyy,                 _,      _,                    _,      _,        _,       1],
		[d,           md,              NLyyyy,                 _,      _,                    _,      _,        _,       1],
		[h,           "{h}" + aa,      NLmdyy,                 _,      NLmd,                 _,      _,        _,       1],
		[m,           hmmaa,           NLmdyy,                 _,      NLmd,                 _,      _,        _,       1],
		[s,           ss,              NLmdyy + " " + hmmaa,   _,      NLmd + " " + hmmaa,   _,      NLhmmaa,  _,       1],
		[ms,          ss + ".{fff}",   NLmdyy + " " + hmmaa,   _,      NLmd + " " + hmmaa,   _,      NLhmmaa,  _,       1],
	];

	// Align ticks to calendar boundaries in the axis time zone.
	function timeAxisSplits(tzDate) {
		let cached, prevIncr, prevStart, prevOffset, before, after;

		return (self, axisIdx, scaleMin, scaleMax, foundIncr) => {
			// Only custom time increments can be finer than a Date. Align these to numeric timestamps.
			if (foundIncr < ms)
				return numAxisSplits(self, axisIdx, scaleMin, scaleMax, foundIncr);

			let minDate = tzDate(scaleMin);

			// Hourly and finer ticks need no calendar correction after the first tick.
			if (foundIncr <= h) {
				let splits = [];
				let split = roundDec(floorSOP(minDate, PERIOD_DAY) * ms, 3);
				split += incrRoundUp(roundDec(minDate * ms, 3) - split, foundIncr);
				for (; split <= scaleMax; split += foundIncr) {
					if (split >= scaleMin)
						splits.push(split);
				}
				return splits;
			}

			let axis = self.axes[axisIdx];
			let nice = axis.nice;
			let period = foundIncr >= y ? PERIOD_YEAR : foundIncr >= mo ? PERIOD_MONTH : null;
			let isDays = period == null && foundIncr >= d;
			let start = guessSOP(minDate, period != null ? PERIOD_YEAR : isDays ? PERIOD_MONTH : PERIOD_DAY);
			let offset = 0;
			let stride = foundIncr;
			let step;
			if (period == PERIOD_YEAR) {
				let years = foundIncr / y;
				if (onlyWhole(years)) {
					let year = getFullYear(minDate);
					// Aim a week into the target year before floorSOP. The Gregorian mean
					// limits leap-day drift, and the margin covers backward offset changes.
					let intoYear = n => (n * 365.2425 + 7) * d;
					offset = intoYear(ceil(year / years) * years - year);
					stride = intoYear(years);
				}
				else
					stride = years * 366 * d;
			}
			else if (period == PERIOD_MONTH)
				stride = foundIncr / mo * 32 * d;
			else {
				step = foundIncr / (isDays ? d : h);
				offset = foundIncr * floor((isDays ? getDate(minDate) - 1 : getHours(minDate)) / step);
			}

			// Check the alignment before resolving midnight in the chart's time zone.
			// The excluded ticks bound the pan even across DST and variable-length months.
			if (cached && cached === axis._splits && prevIncr == foundIncr && prevStart == start && prevOffset == offset &&
				before < scaleMin && scaleMin <= cached[0] && cached.at(-1) <= scaleMax && scaleMax < after)
				return cached;

			prevIncr = foundIncr;
			prevStart = start;
			prevOffset = offset;
			before = -inf;
			let splits = [];
			let split = roundDec(resolveMidnight(start, minDate.tz) * ms, 3) + offset;
			let prev = -inf;
			for (;; split += stride) {
				if (period != null)
					split = floorSOP(tzDate(split), period).getTime() * ms;
				else if (isDays) {
					let date = tzDate(split);
					let adjust = midnightOffset(date) * m;
					if (adjust != 0) {
						let next = tzDate(split + adjust);
						// Do not move into the previous date when midnight is skipped.
						if (adjust > 0 || getDate(next) == getDate(date)) {
							split += adjust;
							date = next;
						}
					}

					// rolled over into next month onto non-divisible incr, reset baseline
					if (nice.first && (getDate(date) - 1) % step > 0) {
						date = floorSOP(date, PERIOD_MONTH);
						split = date.getTime() * ms;

						// make sure we're not rendering a collision between 31 and 1
						if (split > prev && split - prev < foundIncr * 0.7)
							splits.pop();
					}

					// A date-line shift can make the month reset rewind instead of advance.
					if (!(split > prev))
						break;
					prev = split;
				}
				else if (nice.dst && getHours(tzDate(split)) % step > 0)
					split += getHours(tzDate(split - h)) % step == 0 ? -h : h;

				if (split > scaleMax)
					break;
				if (split >= scaleMin)
					splits.push(split);
				else
					before = split;
			}

			after = split;
			return cached = splits;
		}
	}

	// Only mark the exact start of the next larger unit, even if ticks skip a boundary.
	function timeAxisMark(date, incr) {
		return incr < y &&
			(incr < mo || getMonth(date)   == 0) &&
			(incr < d  || getDate(date)    == 1) &&
			(incr < h  || getHours(date)   == 0) &&
			(incr < m  || getMinutes(date) == 0) &&
			(incr < s  || getSeconds(date) == 0) &&
			date.getMilliseconds() == 0;
	}

	return [
		timeIncrs,
		_timeAxisStamps,
		timeAxisSplits,
		timeAxisMark,
	];
}

export const [ timeIncrsMs, _timeAxisStampsMs, timeAxisSplitsMs, timeAxisMarkMs ] = FEAT_TIME ? genTimeStuffs(1) : [];
export const [ timeIncrsS,  _timeAxisStampsS,  timeAxisSplitsS,  timeAxisMarkS  ] = FEAT_TIME ? genTimeStuffs(1e-3) : [];

// base 2
export const binIncrs = genIncrs(2, -53, 53, [1]);


export function timeAxisStamps(stampCfg, fmtDate) {
	return stampCfg.map(s => s.map((v, i) =>
		i == 0 || i == 8 || v == null ? v : fmtDate(i == 1 || s[8] == 0 ? v : s[1] + v)
	));
}

// TODO: will need to accept spaces[] and pull incr into the loop when grid will be non-uniform, eg for log scales.
// currently we ignore this for months since they're *nearly* uniform and the added complexity is not worth it
export function timeAxisVals(tzDate, stamps) {
	return (self, splits, axisIdx, foundSpace, foundIncr) => {
		let row = stamps.find(s => foundIncr >= s[0]) || stamps[stamps.length - 1];
		let [, fmt, fmtYear, fmtMonth, fmtDay, fmtHour, fmtMinute, fmtSecond] = row;
		let prev;

		return splits.map(split => {
			if (split == null)
				return null;

			let date = tzDate(split);
			// The first visible tick uses the coarsest configured context.
			let stamp =
				fmtYear   && (!prev || getFullYear(date) != getFullYear(prev)) ? fmtYear :
				fmtMonth  && (!prev || getMonth(date)    != getMonth(prev))    ? fmtMonth :
				fmtDay    && (!prev || getDate(date)     != getDate(prev))     ? fmtDay :
				fmtHour   && (!prev || getHours(date)    != getHours(prev))    ? fmtHour :
				fmtMinute && (!prev || getMinutes(date)  != getMinutes(prev))  ? fmtMinute :
				fmtSecond && (!prev || getSeconds(date)  != getSeconds(prev))  ? fmtSecond : fmt;

			prev = date;
			return stamp(date);
		});
	}
}


export const _timeSeriesStamp = '{YYYY}-{MM}-{DD} {h}:{mm}{aa}';

export function timeSeriesVal(tzDate, stamp) {
	return (self, val, seriesIdx, dataIdx) => dataIdx == null ? LEGEND_DISP : stamp(tzDate(val));
}

export function legendStroke(self, seriesIdx) {
	let s = self.series[seriesIdx];
	return s.width ? s.stroke(self, seriesIdx) : s.points.width ? s.points.stroke(self, seriesIdx) : null;
}

export function legendFill(self, seriesIdx) {
	return self.series[seriesIdx].fill(self, seriesIdx);
}

const makeDetailOpts = (show, asTable) => ({
	show,
	asTable,
	transpose: false,
	filter: null,
	sort: null,
	limit: null,
	mount: noop,
	markers: {
		show: true,
		width: 2,
		stroke: legendStroke,
		fill: legendFill,
		dash: "solid",
	},
	idx: null,
});

export function makeLegendOpts() {
	let opts = makeDetailOpts(true, null);
	opts.live = true;
	opts.side = 2;
	opts.isolate = false;
	return opts;
}

export function makeTooltipOpts() {
	let opts = makeDetailOpts(false, true);
	opts.gap = 12;
	return opts;
}

function cursorPointShow(self, si) {
	let o = self.cursor.points;

	let pt = placeDiv();

	let size = o.size(self, si);
	sizeCursorPoint(pt, size);

	let width = o.width(self, si, size);
	width && setStylePx(pt, "borderWidth", width);

	return pt;
}

function cursorPointFill(self, si) {
	let sp = self.series[si].points;
	return sp._fill || sp._stroke;
}

function cursorPointStroke(self, si) {
	let sp = self.series[si].points;
	return sp._stroke || sp._fill;
}

function cursorPointSize(self, si) {
	let sp = self.series[si].points;
	return sp.size;
}

const moveTuple = [0,0];

function cursorMove(self, mouseLeft1, mouseTop1) {
	moveTuple[0] = mouseLeft1;
	moveTuple[1] = mouseTop1;
	return moveTuple;
}

function filtBtn0(self, targ, handle, onlyTarg = true) {
	return e => {
		e.button == 0 && (!onlyTarg || e.target == targ) && handle(e);
	};
}

function filtTarg(self, targ, handle, onlyTarg = true) {
	return e => {
		(!onlyTarg || e.target == targ) && handle(e);
	};
}

function dragClick(self, e) {
	e.stopPropagation();
	e.stopImmediatePropagation();
}

const focusDist = (self, seriesIdx, dataIdx, valPos, curPos) => valPos - curPos;

// Keep one binding instead of repeating void 0 in every minified factory.
let undef;

export const makeCursorOpts = mode => ({
	show: true,
	x: true,
	y: true,
	lock: false,
	move: cursorMove,
	points: {
		one:    false,
		show:   cursorPointShow,
		size:   cursorPointSize,
		width:  0,
		stroke: cursorPointStroke,
		fill:   cursorPointFill,
	},

	bind: {
		mousedown:   filtBtn0,
		mouseup:     filtBtn0,
		click:       filtBtn0, // legend clicks, not .u-over clicks
		dblclick:    filtBtn0,

		mousemove:   filtTarg,
		mouseleave:  filtTarg,
		mouseenter:  filtTarg,
	},

	drag: {
		setRange: true,
		setScale: null,
		x: true,
		y: mode == 2,
		dist: 0,
		uni: null,
		click: dragClick,
		_x: false,
		_y: false,
	},

	focus: {
		dist: focusDist,
		prox: -1,
		bias: 0,
	},

	hover: {
		skip: [undef],
		prox: null,
		bias: 0,
	},

	left: -10,
	top: -10,
	idx: null,
	dataIdx: null,
	idxs: null,
	trackDists: false,
	dists: null,

	sync: undef,
	event: null,
});

function makeAxisLines(show, size) {
	let lines = {show, stroke: "rgba(0,0,0,0.07)", width: 2};
	if (show)
		lines.filter = retArg1;
	if (size != null)
		lines.size = size;
	return lines;
}

const font = '12px system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji"';
const lineGap = 1.5;	// font-size multiplier

export const yAxisSpace = 30;

export const makeAxisOpts = i => ({
	show: true,
	dom: true,
	scale: i ? "y" : "x",
	stroke: hexBlack,
	space: i ? yAxisSpace : 50,
	nice: {dst: true, first: false},
	gap: 5,
	alignTo: 1,
	label: undef,
	labelFont: "bold " + font,
	labelGap: undef,
	labelSize: undef,
	side: i ? 3 : 2,
	ramp: i ? 1 : undef,
	exact: i ? false : undef,
	logExp: undef,
	size: undef,
	incrs: undef,
	splits: undef,
	values: undef,
	filter: undef,
	emph: undef,
	grid: makeAxisLines(true),
	ticks: makeAxisLines(true, 10),
	border: makeAxisLines(false),
	font,
	lineGap,
	rotate: 0,
});

export const numSeriesLabel = "Value";
export const timeSeriesLabel = "Time";


export function makeNumAxisVals(format) {
	return (self, splits) => {
		let dec = numDec(splits);
		let fmt = dec > 100 ? fmtNum : format;
		return splits.map(v => v == null ? "" : fmt(v == 0 ? 0 : v, dec));
	};
}

export const numAxisVals = makeNumAxisVals(fmtNum);

export function numAxisSplits(self, axisIdx, scaleMin, scaleMax, foundIncr, foundSpace, forceMin) {
	if (forceMin) {
		// Ordinal viewports can start between categories or extend past either end of the data.
		if (self?.scales[self.axes[axisIdx].scale].distr == 2) {
			scaleMin = max(0, ceil(scaleMin));
			scaleMax = min(scaleMax, self.data[0].length - 1);
		}

		// Adding the span back to the minimum can overshoot the exact upper endpoint.
		if (foundIncr > 0 && foundIncr == scaleMax - scaleMin)
			return [scaleMin || 0, scaleMax || 0];
	}

	let splits = [];

	let numDec = incrDec(foundIncr);

	if (forceMin)
		numDec = max(numDec, exactDec(scaleMin));

	if (numDec > 32) {
		// Beyond roundDec's decimal-place budget, walk integer decimal units when they fit.
		// Shift the exponent rather than multiplying by 10**places (which can overflow).
		const places = numDec;
		const units = v => {
			let [m, e = 0] = String(v).split('e');
			return +`${m}e${+e + places}`;
		};
		let step = units(foundIncr);
		let lo = units(scaleMin);
		let hi = units(scaleMax);
		if (step >= 1 && max(step, abs(lo), abs(hi)) < 1e15) {
			for (let n = forceMin ? lo : round(lo / step) * step; n <= hi + step; n += step) {
				let val = +`${n}e-${places}`;
				if (val >= scaleMin && val <= scaleMax)
					splits.push(val);
			}
			return splits;
		}
	}

	let first = forceMin ? scaleMin : roundDec(incrRoundUp(scaleMin, foundIncr), numDec);
	// Grid rounding can snap to a tick just below the requested minimum.
	if (first < scaleMin) {
		first = roundDec(first + foundIncr, numDec);
		if (first < scaleMin)
			return [];
	}

	for (let val = first; val <= scaleMax;) {
		splits.push(val || 0);		// coalesces -0

		if (val == scaleMax)
			break;

		let next = roundDec(val + foundIncr, numDec);
		if (!(next > val))
			return [];

		val = next;
	}

	return splits;
}

// Snap powers of ten to the decimal grid, e.g. 10 ** -24 is 1.0000000000000001e-24.
function logIncr(base, value) {
	return base == 10 ? numIncrs[closestIdx(value, numIncrs)] : value;
}

export function logAxisSplits(self, axisIdx, scaleMin, scaleMax, foundIncr, foundSpace, forceMin) {
	if (!isFinite(scaleMin) || !isFinite(scaleMax) || scaleMin <= 0 || scaleMin > scaleMax)
		return [];

	const splits = [];

	const axis = self.axes[axisIdx];
	const logBase = self.scales[axis.scale].log;

	if (axis._log) {
		const lo = axis._log(scaleMin);
		const hi = incrRoundDn(axis._log(scaleMax), foundIncr);
		for (const exp of numAxisSplits(self, axisIdx, lo, hi, foundIncr, foundSpace)) {
			const val = logBase == 10 && Number.isInteger(exp) ? +`1e${exp}` : pow(logBase, exp);
			// A round trip through log/pow can cross an endpoint or repeat a subnormal value.
			const split = clamp(val, scaleMin, scaleMax);
			if (isFinite(val) && val > 0 && split > (splits.at(-1) ?? 0))
				splits.push(split);
		}
		return splits;
	}

	const logFn = logBase == 10 ? log10 : log2;

	foundIncr = logIncr(logBase, pow(logBase, floor(logFn(scaleMin))));
	let split = foundIncr;
	let nextMagIncr = logIncr(logBase, foundIncr * logBase);

	while (split <= scaleMax) {
		if (split >= scaleMin)
			splits.push(split);

		split = split + foundIncr;

		if (logBase == 10)
			split = roundDec(split, fixedDec.get(foundIncr));

		if (split >= nextMagIncr) {
			foundIncr = split;
			nextMagIncr = logIncr(logBase, foundIncr * logBase);
		}
	}

	return splits;
}

export function asinhAxisSplits(self, axisIdx, scaleMin, scaleMax, foundIncr, foundSpace, forceMin) {
	if (!isFinite(scaleMin) || !isFinite(scaleMax) || scaleMin > scaleMax)
		return [];

	let sc = self.scales[self.axes[axisIdx].scale];

	let linthresh = sc._asinh;

	if (scaleMin >= -linthresh && scaleMax <= linthresh)
		return numAxisSplits(self, axisIdx, scaleMin, scaleMax, foundIncr, foundSpace, forceMin);

	let posSplits = logAxisSplits(self, axisIdx, max(linthresh, scaleMin), scaleMax, foundIncr);
	let zero = scaleMax >= 0 && scaleMin <= 0 ? [0] : [];
	let negSplits = logAxisSplits(self, axisIdx, max(linthresh, -scaleMax), -scaleMin, foundIncr);

	return negSplits.reverse().map(v => -v).concat(zero, posSplits);
}

function makeLogAxisValsFilt(base) {
	const logFn = base == 10 ? log10 : log2;

	return (self, splits, axisIdx, foundSpace, foundIncr) => {
		let axis = self.axes[axisIdx];
		let scaleKey = axis.scale;
		let sc = self.scales[scaleKey];
		let asinh = sc.distr == 4;
		let linthresh = asinh ? sc._asinh : 1;

		if (asinh && sc.min >= -linthresh && sc.max <= linthresh)
			return splits;

		let valToPos = self.valToPos;
		let minSpace = axis._space;
		let digits = null;
		let magSpace = inf;

		if (base == 2)
			magSpace = abs(valToPos(linthresh, scaleKey) - valToPos(2 * linthresh, scaleKey));
		else {
			let _10 = valToPos(10 * linthresh, scaleKey);
			digits = (
				abs(valToPos(9 * linthresh, scaleKey) - _10) >= minSpace ? null :
				abs(valToPos(7 * linthresh, scaleKey) - _10) >= minSpace ? '12357' :
				abs(valToPos(5 * linthresh, scaleKey) - _10) >= minSpace ? '125' :
				'1'
			);

			if (digits == '1')
				magSpace = abs(valToPos(linthresh, scaleKey) - _10);
		}

		let keepMod = 1;
		if (magSpace < minSpace)
			keepMod = ceil(minSpace / magSpace);
		else if (base == 2)
			return splits;

		let last = splits.length - 1;
		// Share the asinh skip phase across signs, counting powers rather than base-10 mantissas.
		let mag = asinh && keepMod > 1 ? floor(logFn(max(abs(splits[0]), abs(splits[last])))) : null;

		return splits.map((v, i) => {
			if (asinh && v == 0)
				return v;
			if (keepMod > 1 && (mag == null ? last - i : mag - round(logFn(abs(v)))) % keepMod != 0)
				return null;
			return digits == null || digits.includes(abs(v).toExponential()[0]) ? v : null;
		});
	};
}

export const log10AxisValsFilt = makeLogAxisValsFilt(10);
export const log2AxisValsFilt = makeLogAxisValsFilt(2);

export function makeNumSeriesVal(format) {
	return (self, val, seriesIdx, dataIdx) => dataIdx == null ? LEGEND_DISP : val == null ? "" : format(val);
}

export const numSeriesVal = makeNumSeriesVal(fmtNum);

// takes stroke width
export function ptDia(width, mult) {
	let dia = 3 + (width || 1) * 2;
	return roundDec(dia * mult, 3);
}

function seriesPointsShow(self, si) {
	let { scale, idxs } = self.series[0];
	let xData = self._data[0];
	let dim = self._ptSpan ??= abs(
		self.valToPos(xData[idxs[0]], scale, true) -
		self.valToPos(xData[idxs[1]], scale, true)
	);
	let maxPts = dim / (self.series[si].points.space * self.pxRatio);
	return idxs[1] - idxs[0] <= maxPts;
}

const makeFacet = scale => ({scale, sorted: 0, min: inf, max: -inf});

const gaps = (self, seriesIdx, idx0, idx1, nullGaps) => nullGaps;

// Reserve common options before merging overrides, regardless of their order.
const makeDataSeriesOpts = points => ({
	show: true,
	sorted: 0,
	gaps,
	alpha: 1,
	scan: undef,
	label: undef,
	value: undef,
	stroke: undef,
	fill: undef,
	width: undef,
	paths: undef,
	fillTo: undef,
	pxAlign: undef,
	points,
	minAbs: undef,
});

export function makeXYSeriesOpts(i) {
	if (i == 0)
		return null;

	let s = makeDataSeriesOpts();
	s.facets = [makeFacet("x"), makeFacet("y")];
	return s;
}

export function makeSeriesOpts(i) {
	if (i == 0) {
		return {
			show: true,
			scale: "x",
			sorted: 1,
			scan: undef,
			label: undef,
			value: undef,
			min: inf,
			max: -inf,
		};
	}

	let s = makeDataSeriesOpts({show: seriesPointsShow});
	s.scale = "y";
	s.spanGaps = false;
	s.values = null;
	s.min = inf;
	s.max = -inf;
	return s;
}

export function clampScale(self, val, scaleMin, scaleMax, scaleKey) {
/*
	if (val < 0) {
		let cssHgt = self.bbox.height / self.pxRatio;
		let absPos = self.valToPos(abs(val), scaleKey);
		let fromBtm = cssHgt - absPos;
		return self.posToVal(cssHgt + fromBtm, scaleKey);
	}
*/
	return scaleMin / 10;
}

export const makeScaleOpts = isX => ({
	time: isX && FEAT_TIME,
	auto: true,
	// Reserve these slots before merging options so scales share a property order.
	range: undef,
	scan: undef,
	clamp: undef,
	from: undef,
	axis: undef,
	distr: 1,
	log: 10,
	asinh: null,
	min: null,
	max: null,
	dir: 1,
	ori: isX ? 0 : 1,
});