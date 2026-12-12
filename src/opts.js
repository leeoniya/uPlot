import {
	FEAT_TIME,
} from './feats.js';

import {
	assign,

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
	fmtNumDec,
	fixedDec,
	numDec,
	guessDec,

	retArg1,
	noop,
	ceil,
	closestIdx,
} from './utils.js';

import {
	hexBlack,
	WIDTH,
	HEIGHT,
	LEGEND_DISP,
} from './strings.js';

import {
	placeDiv,
	setStylePx,
} from './dom.js';

import { floorSOP, PERIOD_DAY, PERIOD_MONTH, PERIOD_YEAR } from './fmtDate.js';

//export const series = [];

// default formatters:

const onlyWhole = v => v % 1 == 0;

const allMults = [1,2,2.5,5];

// ...0.01, 0.02, 0.025, 0.05, 0.1, 0.2, 0.25, 0.5
export const decIncrs = genIncrs(10, -32, 0, allMults);

// 1, 2, 2.5, 5, 10, 20, 25, 50...
export const oneIncrs = genIncrs(10, 0, 32, allMults);

// 1, 2,      5, 10, 20, 25, 50...
export const wholeIncrs = oneIncrs.filter(onlyWhole);

export const numIncrs = decIncrs.concat(oneIncrs);
export const log10ExpIncrs = genIncrs(10, -32, 32, [1,2,5]);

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

	// min of 1e-3 prevents setting a temporal x ticks too small since Date objects cannot advance ticks smaller than 1ms
	let subSecIncrs = ms == 1 ? genIncrs(10, 0, 3, allMults).filter(onlyWhole) : genIncrs(10, -3, 0, allMults);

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

	// the ensures that axis ticks, values & grid are aligned to logical temporal breakpoints and not an arbitrary timestamp
	// https://www.timeanddate.com/time/dst/
	// https://www.timeanddate.com/time/dst/2019.html
	// https://www.epochconverter.com/timezones
	function timeAxisSplits(tzDate) {
		return (self, axisIdx, scaleMin, scaleMax, foundIncr, foundSpace) => {
			// Only custom time increments can be finer than a Date. Align these to numeric timestamps.
			if (foundIncr < ms)
				return numAxisSplits(self, axisIdx, scaleMin, scaleMax, foundIncr);

			let nice = self.axes[axisIdx].nice;
			let splits = [];
			let isYr = foundIncr >= y;
			let isMo = foundIncr >= mo && foundIncr < y;
			let isDays = foundIncr >= d && foundIncr < mo;
			let isHours = foundIncr > h && foundIncr < d

			// get the timezone-adjusted date
			let minDate = tzDate(scaleMin);
			let minDateTs = roundDec(minDate * ms, 3);

			// get ts of 12am (this lands us at or before the original scaleMin)
			let minMin = floorSOP(minDate, isYr || isMo ? PERIOD_YEAR : isDays ? PERIOD_MONTH : PERIOD_DAY); // should we do PERIOD_HOUR?
			let minMinTs = roundDec(minMin * ms, 3);

			if (isDays) {
				let incrDays = foundIncr / d;

				// incrs to add to month baseline
				let skip = floor((minDate.getDate() - 1) / incrDays);
				let split = minMinTs + (foundIncr * skip);
				let prev = -inf;

				do {
					let date = tzDate(split);
					// adjust for DST misses
					let mins = date.getHours() * 60 + date.getMinutes();
					if (mins != 0) {
						let adjust = ((mins >= 720 ? 1440 : 0) - mins) * m;
						let next = tzDate(split + adjust);
						// Do not move into the previous date when midnight is skipped.
						if (adjust > 0 || next.getDate() == date.getDate()) {
							split += adjust;
							date = next;
						}
					}

					// rolled over into next month onto non-divisible incr, reset baseline
					if (nice.first && (date.getDate() - 1) % incrDays > 0) {
						date = floorSOP(date, PERIOD_MONTH);
						split = date.getTime() * ms;

						// make sure we're not rendering a collision between 31 and 1
						if (split > prev && split - prev < foundIncr * 0.7)
							splits.pop();
					}

					// A date-line shift can make the month reset rewind instead of advance.
					if (!(split > prev) || split > scaleMax)
						break;

					prev = split;
					if (split >= scaleMin)
						splits.push(split);

					split += foundIncr;
				} while (1);
			}
			else if (isMo || isYr) {
				// Step into the target month or year before flooring to its first day.
				let days = isMo ? 32 : 366;
				let periodType = isMo ? PERIOD_MONTH : PERIOD_YEAR;
				foundIncr = foundIncr / (isMo ? mo : y) * days * d;

				let skip = isMo ? 0 : floor(minDate.getYear() / days);
				let split = minMinTs + (foundIncr * skip);

				do {
					let date = floorSOP(tzDate(split), periodType);
					split = date.getTime() * ms;

					if (split > scaleMax)
						break;

					if (split >= scaleMin)
						splits.push(split);

					split += foundIncr;
				} while (1);
			}
			else if (isHours) {
				let incrHours = foundIncr / h;

				let skip = floor(minDate.getHours() / incrHours);
				let split = minMinTs + (foundIncr * skip);

				do {
					let date = tzDate(split);

					// adjust for DST misses
					let hour = date.getHours();
					if (nice.dst && hour % incrHours > 0) {
						let hour2 = tzDate(split - h).getHours();
						split += hour2 % incrHours == 0 ? -h : h;
					}

					if (split > scaleMax)
						break;

					if (split >= scaleMin)
						splits.push(split);

					split += foundIncr;
				} while (1);
			}
			else {
				let split = minMinTs + incrRoundUp(minDateTs - minMinTs, foundIncr);

				do {
					if (split > scaleMax)
						break;

					if (split >= scaleMin)
						splits.push(split);

					split += foundIncr;
				} while (1);
			}

			return splits;
		}
	}

	return [
		timeIncrs,
		_timeAxisStamps,
		timeAxisSplits,
	];
}

export const [ timeIncrsMs, _timeAxisStampsMs, timeAxisSplitsMs ] = FEAT_TIME && genTimeStuffs(1);
export const [ timeIncrsS,  _timeAxisStampsS,  timeAxisSplitsS  ] = FEAT_TIME && genTimeStuffs(1e-3);

// base 2
export const binIncrs = genIncrs(2, -53, 53, [1]);

/*
console.log({
	decIncrs,
	oneIncrs,
	wholeIncrs,
	numIncrs,
	timeIncrs,
	fixedDec,
});
*/

export function timeAxisStamps(stampCfg, fmtDate) {
	return stampCfg.map(s => s.map((v, i) =>
		i == 0 || i == 8 || v == null ? v : fmtDate(i == 1 || s[8] == 0 ? v : s[1] + v)
	));
}

// TODO: will need to accept spaces[] and pull incr into the loop when grid will be non-uniform, eg for log scales.
// currently we ignore this for months since they're *nearly* uniform and the added complexity is not worth it
export function timeAxisVals(tzDate, stamps) {
	return (self, splits, axisIdx, foundSpace, foundIncr) => {
		let s = stamps.find(s => foundIncr >= s[0]) || stamps[stamps.length - 1];

		// these track boundaries when a full label is needed again
		let prevYear;
		let prevMnth;
		let prevDate;
		let prevHour;
		let prevMins;
		let prevSecs;

		return splits.map(split => {
			let date = tzDate(split);

			let newYear = date.getFullYear();
			let newMnth = date.getMonth();
			let newDate = date.getDate();
			let newHour = date.getHours();
			let newMins = date.getMinutes();
			let newSecs = date.getSeconds();

			let stamp = (
				newYear != prevYear && s[2] ||
				newMnth != prevMnth && s[3] ||
				newDate != prevDate && s[4] ||
				newHour != prevHour && s[5] ||
				newMins != prevMins && s[6] ||
				newSecs != prevSecs && s[7] ||
				                       s[1]
			);

			prevYear = newYear;
			prevMnth = newMnth;
			prevDate = newDate;
			prevHour = newHour;
			prevMins = newMins;
			prevSecs = newSecs;

			return stamp(date);
		});
	}
}

// for when axis.values is defined as a static fmtDate template string
export function timeAxisVal(tzDate, stamp) {
	return (self, splits, axisIdx, foundSpace, foundIncr) => splits.map(split => stamp(tzDate(split)));
}


export function timeSeriesStamp(stampCfg, fmtDate) {
	return fmtDate(stampCfg);
};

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

export const legendOpts = {
	show: true,
	live: true,
	mode: null,
	transpose: false,
	side: 2,
	isolate: false,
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
	idxs: null,
	values: [],
};

export const tooltipOpts = {
	show: false,
	mode: 'table',
	transpose: false,
	gap: 12,
	markers: legendOpts.markers,
	mount: legendOpts.mount,
	filter: null,
	sort: null,
	limit: null,
	idx: null,
	idxs: null,
	values: [],
};

function cursorPointShow(self, si) {
	let o = self.cursor.points;

	let pt = placeDiv();

	let size = o.size(self, si);
	setStylePx(pt, WIDTH, size);
	setStylePx(pt, HEIGHT, size);

	let mar = size / -2;
	setStylePx(pt, "marginLeft", mar);
	setStylePx(pt, "marginTop", mar);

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

export const cursorOpts = {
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
		y: false,
		dist: 0,
		uni: null,
		click: (self, e) => {
		//	e.preventDefault();
			e.stopPropagation();
			e.stopImmediatePropagation();
		},
		_x: false,
		_y: false,
	},

	focus: {
		dist: (self, seriesIdx, dataIdx, valPos, curPos) => valPos - curPos,
		prox: -1,
		bias: 0,
	},

	hover: {
		skip: [void 0],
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

	event: null,
};

const axisLines = {
	show: true,
	stroke: "rgba(0,0,0,0.07)",
	width: 2,
//	dash: [],
};

const grid = assign({}, axisLines, {
	filter: retArg1,
});

const ticks = assign({}, grid, {
	size: 10,
});

const border = assign({}, axisLines, {
	show: false,
});

const font      = '12px system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji"';
const labelFont = "bold " + font;
const lineGap = 1.5;	// font-size multiplier
const nice = { dst: true, first: false };

export const xAxisOpts = {
	show: true,
	dom: true,
	scale: "x",
	stroke: hexBlack,
	space: 50,
	nice,
	gap: 5,
	alignTo: 1,
	labelFont,
	side: 2,
//	class: "x-vals",
//	incrs: timeIncrs,
//	values: timeVals,
//	filter: retArg1,
	grid,
	ticks,
	border,
	font,
	lineGap,
	rotate: 0,
};

export const numSeriesLabel = "Value";
export const timeSeriesLabel = "Time";

export const xSeriesOpts = {
	show: true,
	scale: "x",
	sorted: 1,
//	label: "Time",
//	value: v => stamp(new Date(v * 1e3)),

	// internal caches
	min: inf,
	max: -inf,
	idxs: [],
};

export function makeNumAxisVals(format) {
	return (self, splits) => {
		let dec = numDec(splits);
		return splits.map(v => v == null ? "" : dec > 100 ? v.toExponential() : format(v == 0 ? 0 : v, dec));
	};
}

export const numAxisVals = makeNumAxisVals((val, dec) => fmtNumDec(val, dec, dec));

export function numAxisSplits(self, axisIdx, scaleMin, scaleMax, foundIncr, foundSpace, forceMin) {
	let splits = [];

	let numDec = fixedDec.get(foundIncr);
	if (numDec == null)
		fixedDec.set(foundIncr, numDec = guessDec(foundIncr));

	if (forceMin)
		numDec = max(numDec, guessDec(scaleMin));

	if (numDec > 32) {
		// Beyond roundDec's decimal-place budget, walk integer decimal units when they fit.
		// Shift the exponent rather than multiplying by 10**places (which can overflow).
		const places = numDec;
		const units = v => {
			let [m, e] = v.toExponential().split('e');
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
		splits.push(Object.is(val, -0) ? 0 : val);		// coalesces -0

		if (val == scaleMax)
			break;

		let next = roundDec(val + foundIncr, numDec);
		if (!(next > val))
			return [];

		val = next;
	}

	return splits;
}

// this doesnt work for sin, which needs to come off from 0 independently in pos and neg dirs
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

	const exp = floor(logFn(scaleMin));

	foundIncr = pow(logBase, exp);

	// boo: 10 ** -24 === 1.0000000000000001e-24
	// this grabs the proper 1e-24 one
	if (logBase == 10)
		foundIncr = numIncrs[closestIdx(foundIncr, numIncrs)];

	let split = foundIncr;
	let nextMagIncr = foundIncr * logBase;

	if (logBase == 10)
		nextMagIncr = numIncrs[closestIdx(nextMagIncr, numIncrs)];

	while (split <= scaleMax) {
		if (split >= scaleMin)
			splits.push(split);

		split = split + foundIncr;

		if (logBase == 10 && !fixedDec.has(split))
			split = roundDec(split, fixedDec.get(foundIncr));

		if (split >= nextMagIncr) {
			foundIncr = split;
			nextMagIncr = foundIncr * logBase;

			if (logBase == 10)
				nextMagIncr = numIncrs[closestIdx(nextMagIncr, numIncrs)];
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

	let posSplits = scaleMax >= linthresh ? logAxisSplits(self, axisIdx, max(linthresh, scaleMin), scaleMax, foundIncr, foundSpace, forceMin) : [];
	let zero = scaleMax >= 0 && scaleMin <= 0 ? [0] : [];
	let negSplits = scaleMin <= -linthresh ? logAxisSplits(self, axisIdx, max(linthresh, -scaleMax), -scaleMin, foundIncr, foundSpace, forceMin) : [];

	return negSplits.reverse().map(v => -v).concat(zero, posSplits);
}

const _filt = (splits, distr, digits, keepMod, logFn) => {
	let asinh = distr == 4;
	let last = splits.length - 1;
	// Share the asinh skip phase across signs, counting powers rather than base-10 mantissas.
	let mag = asinh && keepMod > 1 ? floor(logFn(max(abs(splits[0]), abs(splits[last])))) : null;

	return splits.map((v, i) => {
		if (asinh && v == 0)
			return v;
		let digit = v.toExponential()[v < 0 ? 1 : 0];
		return (digits == null || digits.includes(digit)) &&
			(mag == null ? last - i : mag - round(logFn(abs(v)))) % keepMod == 0 ? v : null;
	});
};

export function log10AxisValsFilt(self, splits, axisIdx, foundSpace, foundIncr) {
	let axis = self.axes[axisIdx];
	let scaleKey = axis.scale;
	let sc = self.scales[scaleKey];

	if (sc.distr == 4 && sc.min >= -sc._asinh && sc.max <= sc._asinh)
		return splits;

//	if (sc.distr == 3 && sc.log == 2)
//		return splits;

	let valToPos = self.valToPos;

	let minSpace = axis._space;
	let linthresh = sc.distr == 4 ? sc._asinh : 1;

	let _10 = valToPos(10 * linthresh, scaleKey);

	let digits = (
		abs(valToPos(9 * linthresh, scaleKey) - _10) >= minSpace ? null :
		abs(valToPos(7 * linthresh, scaleKey) - _10) >= minSpace ? '12357' :
		abs(valToPos(5 * linthresh, scaleKey) - _10) >= minSpace ? '125' :
		'1'
	);

	if (digits == '1') {
		let magSpace = abs(valToPos(linthresh, scaleKey) - _10);

		if (magSpace < minSpace)
			return _filt(splits, sc.distr, digits, ceil(minSpace / magSpace), log10);
	}

	return _filt(splits, sc.distr, digits, 1);
}

export function log2AxisValsFilt(self, splits, axisIdx, foundSpace, foundIncr) {
	let axis = self.axes[axisIdx];
	let scaleKey = axis.scale;
	let sc = self.scales[scaleKey];

	if (sc.distr == 4 && sc.min >= -sc._asinh && sc.max <= sc._asinh)
		return splits;

	let minSpace = axis._space;
	let valToPos = self.valToPos;
	let linthresh = sc.distr == 4 ? sc._asinh : 1;

	let magSpace = abs(valToPos(linthresh, scaleKey) - valToPos(2 * linthresh, scaleKey));

	if (magSpace < minSpace)
		return _filt(splits, sc.distr, null, ceil(minSpace / magSpace), log2);

	return splits;
}

export function makeNumSeriesVal(format) {
	return (self, val, seriesIdx, dataIdx) => dataIdx == null ? LEGEND_DISP : val == null ? "" : format(val);
}

export const numSeriesVal = makeNumSeriesVal(fmtNum);

export const yAxisOpts = {
	show: true,
	dom: true,
	scale: "y",
	stroke: hexBlack,
	space: 30,
	ramp: 1,
	exact: false,
	nice,
	gap: 5,
	alignTo: 1,
	labelFont,
	side: 3,
//	class: "y-vals",
//	incrs: numIncrs,
//	values: (vals, space) => vals,
//	filter: retArg1,
	grid,
	ticks,
	border,
	font,
	lineGap,
	rotate: 0,
};

// takes stroke width
export function ptDia(width, mult) {
	let dia = 3 + (width || 1) * 2;
	return roundDec(dia * mult, 3);
}

function seriesPointsShow(self, si) {
	let { scale, idxs } = self.series[0];
	let xData = self._data[0];
	let p0 = self.valToPos(xData[idxs[0]], scale, true);
	let p1 = self.valToPos(xData[idxs[1]], scale, true);
	let dim = abs(p1 - p0);

	let s = self.series[si];
//	const dia = ptDia(s.width, self.pxRatio);
	let maxPts = dim / (s.points.space * self.pxRatio);
	return idxs[1] - idxs[0] <= maxPts;
}

const facet = {
	scale: null,
	sorted: 0,

	// internal caches
	min: inf,
	max: -inf,
};

export const gaps = (self, seriesIdx, idx0, idx1, nullGaps) => nullGaps;

export const xySeriesOpts = {
	show: true,
	sorted: 0,
	gaps,
	alpha: 1,
	facets: [
		assign({}, facet, {scale: 'x'}),
		assign({}, facet, {scale: 'y'}),
	],
};

export const ySeriesOpts = {
	scale: "y",
	sorted: 0,
	show: true,
	spanGaps: false,
	gaps,
	alpha: 1,
	points: {
		show: seriesPointsShow,
		filter: (u, si, show) => {
			let s = u.series[si];
			let isolated = s._paths?._isolated;
			return !show && s.points.show === seriesPointsShow && isolated?.length ? isolated : null;
		},
	//  paths:
	//	stroke: "#000",
	//	fill: "#fff",
	//	width: 1,
	//	size: 10,
	},
//	label: "Value",
//	value: v => v,
	values: null,

	// internal caches
	min: inf,
	max: -inf,
	idxs: [],

	path: null,
	clip: null,
};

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

export const xScaleOpts = {
	time: FEAT_TIME,
	auto: true,
	distr: 1,
	log: 10,
	asinh: null,
	min: null,
	max: null,
	dir: 1,
	ori: 0,
};

export const yScaleOpts = assign({}, xScaleOpts, {
	time: false,
	ori: 1,
});