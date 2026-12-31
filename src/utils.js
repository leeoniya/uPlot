// binary search for index of closest value
export function closestIdx(num, arr, lo, hi) {
	lo ??= 0;
	hi ??= arr.length - 1;
	// The sum fits an unsigned 32-bit integer when both endpoints fit signed ones.
	const bitwise = hi <= 0x7fffffff;

	while (hi - lo > 1) {
		let mid = bitwise ? (lo + hi) >>> 1 : lo + floor((hi - lo) / 2);

		if (arr[mid] < num)
			lo = mid;
		else
			hi = mid;
	}

	if (num - arr[lo] <= arr[hi] - num)
		return lo;

	return hi;
}

function validEdge(v, log) {
	return log ? v > 0 : v != null;
}

export function firstValidIdx(data, i0, i1, log = false) {
	while (i0 <= i1 && !validEdge(data[i0], log))
		i0++;
	return i0 <= i1 ? i0 : -1;
}

export function lastValidIdx(data, i0, i1, log = false) {
	while (i1 > i0 && !validEdge(data[i1], log))
		i1--;
	return i1;
}

export function positiveIdxs(data, i0, i1) {
	i0 = firstValidIdx(data, i0, i1, true);
	return i0 == -1 ? [-1, -1] : [i0, lastValidIdx(data, i0, i1, true)];
}

export function getMinMax(data, _i0, _i1, sorted = 0, log = false) {
	_i0 = firstValidIdx(data, _i0, _i1, log);
	if (_i0 == -1)
		return [inf, -inf];
	_i1 = lastValidIdx(data, _i0, _i1, log);

	if (sorted == 1)
		return [data[_i0], data[_i1]];
	if (sorted == -1)
		return [data[_i1], data[_i0]];

	// A log scan starts with a positive value, so only a new minimum needs a positivity check.
	// Coerce both the seed and each update to keep extrema numeric on nullable columns.
	let _min = +data[_i0];
	let _max = _min;
	for (let i = _i0 + 1; i <= _i1; i++) {
		let v = data[i];

		if (v != null) {
			v = +v;
			if (v < _min) {
				if (!log || v > 0)
					_min = v;
			}
			else if (v > _max)
				_max = v;
		}
	}

	return [_min, _max];
}

// Even sorted endpoints do not determine the smallest magnitude above the cutoff.
export function getMinMaxAsinh(data, i0, i1, cutoff = 0) {
	let _min = inf;
	let _max = -inf;
	let minAbs = inf;

	for (let i = i0; i <= i1; i++) {
		let v = data[i];

		if (v != null) {
			v = +v;
			if (v < _min)
				_min = v;
			if (v > _max)
				_max = v;

			let a = abs(v);

			if (a > cutoff && a < minAbs)
				minAbs = a;
		}
	}

	return [_min, _max, minAbs];
}

function logBound(val, base, fullMags, upper) {
	if (val == 0)
		return 0;

	let mag = abs(val);
	let log = base == 2 ? log2(mag) : log10(mag);

	if (base == 2 || fullMags) {
		let awayFromZero = val < 0 ? !upper : upper;
		let exp = awayFromZero ? ceil(log) : floor(log);
		return sign(val) * (base == 2 ? pow(2, exp) : pow10(exp));
	}

	let exp = floor(log);
	let incr = pow10(exp);
	// log10 can round up to the next decade just below a power of ten.
	if (incr > mag)
		incr = pow10(exp - 1);

	return upper ? incrRoundUp(val, incr) : incrRoundDn(val, incr);
}

export function rangeLog(min, max, base, fullMags) {
	if (min != max) {
		min = logBound(min, base, fullMags, false);
		max = logBound(max, base, fullMags, true);
		if (min != max)
			return [min, max];
	}

	// Expand flat data and distinct endpoints that snapped to the same grid point.
	return [
		logBound(min < 0 ? min * base : min / base, base, fullMags, false),
		logBound(max < 0 ? max / base : max * base, base, fullMags, true),
	];
}

export function rangeAsinh(min, max, base, fullMags) {
	return min == 0 && max == 0 ? [-1, 1] : rangeLog(min, max, base, fullMags);
}

const eps = Number.EPSILON;

export const rangePad = 0.1;
export const rangeZeroIf = 0.1;

function atMostWithEpsilon(value, limit) {
	return value <= limit || value - limit <= max(abs(value), abs(limit)) * eps * 2;
}

export function rangeAnchors(dataMin, dataMax, softMin, softMax, zeroIf = rangeZeroIf) {
	let minAnchor = softMin != null && dataMin >= softMin ? softMin : null;
	let maxAnchor = softMax != null && dataMax <= softMax ? softMax : null;
	let rawSpan = dataMax - dataMin;

	if (zeroIf > 0) {
		if (minAnchor == null && dataMin >= 0 && atMostWithEpsilon(dataMin, rawSpan * zeroIf))
			minAnchor = 0;
		if (maxAnchor == null && dataMax <= 0 && atMostWithEpsilon(-dataMax, rawSpan * zeroIf))
			maxAnchor = 0;
	}

	// Prefer an explicit max zero over implicit affinity; ties keep the positive fallback.
	if (dataMin == 0 && dataMax == 0 && minAnchor == 0 && maxAnchor == 0) {
		if (softMax === 0 && softMin !== 0)
			minAnchor = null;
		else
			maxAnchor = null;
	}

	return [minAnchor, maxAnchor];
}

export const autoRangePart = {
	pad: rangePad,
};

const _eqRangePart = {
	pad: 0,
};

const _eqRange = {
	zeroIf: rangeZeroIf,
	min: _eqRangePart,
	max: _eqRangePart,
};

// this ensures that non-temporal/numeric y-axes get multiple-snapped padding added above/below
// TODO: also account for incrs when snapping to ensure top of axis gets a tick & value
export function rangeNum(_min, _max, mult, zeroAffinity) {
	if (isObj(mult))
		return rangeConfig(_min, _max, mult);

	_eqRangePart.pad = mult;
	_eqRange.zeroIf = zeroAffinity ? rangeZeroIf : 0;

	return rangeConfig(_min, _max, _eqRange);
}

// checks if given index range in an array contains a non-null value
// aka a range-bounded Array.some()
export function hasData(data, idx0, idx1) {
	idx0 ??= 0;
	idx1 ??= data.length - 1;

	while (idx0 <= idx1) {
		if (data[idx0] != null)
			return true;
		idx0++;
	}

	return false;
}

export function rangeConfig(dataMin, dataMax, cfg, logBase) {
	let _min = dataMin;
	let _max = dataMax;
	let delta = _max - _min;
	let scalarMax = max(abs(_min), abs(_max));
	let flat = scalarMax * (cfg?.flat ?? 1e-7);

	if (delta > 0 && delta <= flat) {
		let mid = incrRound(_min + delta / 2, pow10(floor(log10(flat))));
		// A large custom threshold must not let the log fallback exclude data.
		if (!logBase || mid / logBase <= _min && mid * logBase >= _max) {
			_min = _max = mid;
			scalarMax = abs(mid);
			delta = 0;
		}
	}

	// An unconfigured log scale has no anchors or hard limits to apply.
	if (cfg == null)
		return rangeLog(_min, _max, logBase, true);

	let cmin = cfg.min ?? autoRangePart;
	let cmax = cfg.max ?? autoRangePart;
	let zeroIf = logBase ? 0 : cfg.zeroIf ?? rangeZeroIf;

	let hardMin = cmin.hard ?? -inf;
	let hardMax = cmax.hard ??  inf;

	let [minAnchor, maxAnchor] = rangeAnchors(dataMin, dataMax, cmin.soft, cmax.soft, zeroIf);

	let lo, hi;
	if (logBase) {
		if (_min <= 0 || hardMax <= 0)
			return nullNullTuple;

		// Use full powers instead of additive padding. Zero is never a log anchor.
		if (minAnchor <= 0)
			minAnchor = null;
		[lo, hi] = rangeLog(_min, _max, logBase, true);
	}
	else {
		let padMin = cmin.pad ?? rangePad;
		let padMax = cmax.pad ?? rangePad;

		if (delta < 1e-24)
			delta = 0;

		let nonZeroDelta = delta || scalarMax || 1e3;
		let mag          = log10(nonZeroDelta);
		let incr         = pow10(floor(mag) - 1);

		let _padMin = nonZeroDelta * (delta == 0 ? (_min == 0 ? .1 : 1) : padMin);
		let _padMax = nonZeroDelta * (delta == 0 ? (_max == 0 ? .1 : 1) : padMax);
		lo = incrRoundDn(_min - _padMin, incr);
		hi = incrRoundUp(_max + _padMax, incr);
	}

	let minLim = clamp(minAnchor ?? lo, hardMin, hardMax);
	let maxLim = clamp(maxAnchor ?? hi, hardMin, hardMax);

	// Distinct bounds can coincide in display space. Both log bases use log10 for positions.
	if (logBase) {
		if (log10(minLim) == log10(maxLim)) {
			if (log10(hardMin) == log10(hardMax))
				return nullNullTuple;
			minLim /= logBase;
			maxLim *= logBase;
		}
	}
	else if (minLim == maxLim) {
		if (minLim == 0) {
			if (hardMax == 0)
				minLim = -100;
			else
				maxLim = 100;
		}
		else if (minLim < 0) {
			minLim *= 2;
			maxLim = 0;
		}
		else {
			minLim = 0;
			maxLim *= 2;
		}
	}

	return [max(hardMin, minLim), min(hardMax, maxLim)];
}

export const fmtNum = (val, dec) => dec > 100 ? val.toExponential() : fmtNumDec(val, dec, dec);

// English decimal formatting; Number inputs and integer 0 <= min <= max <= 100.
// Round shortest-decimal digits, not the binary value used by toFixed().
export function fmtNumDec(value, min = 0, max = 3) {
	const sign = value < 0 || Object.is(value, -0) ? '-' : '';
	if (!isFinite(value))
		return isNaN(value) ? 'NaN' : sign + '∞';

	let digits = '' + abs(value);
	const exp = digits.indexOf('e');
	const dot = digits.indexOf('.');
	let point = dot < 0 ? (exp < 0 ? digits.length : exp) : dot;
	if (exp >= 0) {
		point += +digits.slice(exp + 1);
		digits = digits.slice(0, exp);
	}
	if (dot >= 0)
		digits = digits.slice(0, dot) + digits.slice(dot + 1);
	if (point < 1) {
		digits = '0'.repeat(1 - point) + digits;
		point = 1;
	}

	let end = point + max;
	if (digits.length > end) {
		if (digits[end] >= '5') {
			while (end && digits[end - 1] === '9')
				end--;
			// Discard carried zeroes; final padding restores only those needed.
			digits = end ? digits.slice(0, end - 1) + (+digits[end - 1] + 1) : '1';
			if (!end)
				point++;
		}
		else {
			// Shortest decimals and the incremented carry digit already end
			// in a nonzero fractional digit. Only truncation can expose zeroes.
			while (end > point + min && digits[end - 1] === '0')
				end--;
			digits = digits.slice(0, end);
		}
	}

	if (digits.length < point + min)
		digits = digits.padEnd(point + min, '0');

	let out = digits.length > point ? '.' + digits.slice(point) : '';
	while (point > 3) {
		out = ',' + digits.slice(point - 3, point) + out;
		point -= 3;
	}
	return sign + digits.slice(0, point) + out;
}

const M = Math;

export const rand = M.random;
export const PI = M.PI;
export const abs = M.abs;
export const floor = M.floor;
export const round = M.round;
export const ceil = M.ceil;
export const min = M.min;
export const max = M.max;
export const pow = M.pow;
export const sqrt = M.sqrt;
export const cos = M.cos;
export const sin = M.sin;
export const sign = M.sign;
export const log10 = M.log10;
export const log2 = M.log2;
// TODO: seems like this needs to match asinh impl if the passed v is tweaked?
export const sinh =  (v, linthresh = 1) => M.sinh(v) * linthresh;
export const asinh = (v, linthresh = 1) => M.asinh(v / linthresh);

export const inf = Infinity;
export const isFinite = Number.isFinite;

// The 2.5e-32 increment needs 33 decimal places.
const decPows = Array.from({length: 66}, (_, i) => +`1e${i - 32}`);
export const pow10 = exp => decPows[exp + 32] ?? +`1e${exp}`;

export function clamp(num, _min, _max) {
	return min(max(num, _min), _max);
}

export function isFn(v) {
	return typeof v == "function";
}

export function fnOrSelf(v) {
	return isFn(v) ? v : () => v;
}

export const noop = () => {};

// note: these identity fns may get deoptimized if reused for different arg types
// a TS version would enforce they stay monotyped and require making variants
export const retArg0 = _0 => _0;

export const retArg1 = (_0, _1) => _1;

export const retNull = _ => null;

export const retTrue = _ => true;

export const retEq = (a, b) => a == b;

function makeIncrRound(mode) {
	return (num, incr) => {
		let q = num / incr;

		// Finer grids exceed the supported 15-digit rounding budget.
		if (abs(q) >= 1e15)
			return num;

		let dec = incrDec(incr);
		let nearest = round(q);
		let candidate = roundDec(nearest * incr, dec);

		// Correct at most two relative epsilons, capped at 1e-7 of a grid step.
		// The cap prevents large quotients from erasing genuine fractional positions.
		if (candidate == num || abs(candidate - num) <= min(abs(incr) * 1e-7, abs(num) * eps * 2))
			return candidate;

		let index;
		if (mode == roundDec) {
			let whole = floor(abs(q));
			let midpoint = roundDec((whole + 0.5) * abs(incr), dec + 1);
			index = sign(q) * (whole + (abs(num) >= midpoint ? 1 : 0));
		}
		else
			index = mode(q);

		return index == nearest ? candidate : roundDec(index * incr, dec);
	};
}

export const incrRound = makeIncrRound(roundDec);
export const incrRoundUp = makeIncrRound(ceil);
export const incrRoundDn = makeIncrRound(floor);


// Half away from zero, without biasing every value upward by a relative epsilon.
export function roundDec(val, dec = 0) {
	if (isInt(val))
		return val;

	let p = pow10(dec);
	let n = abs(val) * p;

	// Preserve the input beyond the decimal budget; integer rounding still applies.
	if (dec > 0 && (n >= 1e15 || dec > 32))
		return val;

	let rounded = floor(n);
	let half = rounded + 0.5;

	// Above 10^22, p is inexact. Parse the coefficient and exponent together.
	// Only a near tie needs this correction for the midpoint.
	let midpoint = dec > 22 && abs(n - half) <= n * eps * 2 ? +`${half}e-${dec}` : half / p;

	if (abs(val) >= midpoint)
		rounded++;

	return sign(val) * (dec > 22 ? +`${rounded}e-${dec}` : rounded / p);
}

// https://stackoverflow.com/questions/14879691/get-number-of-digits-with-javascript/28203456#28203456
export function numDigits(x) {
	return (log10((x ^ (x >> 31)) - (x >> 31)) | 0) + 1;
}

export const fixedDec = new Map();

export function incrDec(incr) {
	let dec = fixedDec.get(incr);
	if (dec == null)
		fixedDec.set(incr, dec = exactDec(incr));
	return dec;
}

export function exactDec(num) {
	if (isInt(num))
		return 0;

	let str = "" + num;
	let dot = str.indexOf(".");
	let exp = str.indexOf("e");
	let dec = dot < 0 ? 0 : (exp < 0 ? str.length : exp) - dot - 1;

	return max(0, dec - (exp < 0 ? 0 : +str.slice(exp + 1)));
}

// Ignore arithmetic residue in labels, not in the grid that generates the ticks.
export function guessDec(num) {
	num = abs(num);
	for (let d = num < 1e-8 ? -ceil(log10(num)) : 0; d <= 33; d++) {
		let n = num * decPows[d + 32];
		// Keep the tolerance below 1e-7 of a decimal step, as in incrRound().
		if (n >= 1e8)
			break;
		if (abs(n - round(n)) <= n * eps * 2)
			return d;
	}

	return exactDec(num);
}

export function numDec(splits) {
	let dec = 0;
	let prev = 0;

	for (let v of splits) {
		if (v == null)
			continue;

		if (!isInt(v) || !isInt(prev)) {
			// Preserve both values when neighboring ticks are only a few ulps apart.
			if (v !== prev && abs(v - prev) <= abs(v) * eps * 6)
				dec = max(dec, exactDec(prev), exactDec(v));
			else {
				// Reuse the current precision only while the power of ten is exact.
				let p = decPows[dec + 32];
				if (dec > 22 || round(v * p) / p != v)
					dec = max(dec, guessDec(v));
			}
		}
		prev = v;
	}

	return dec;
}

export function genIncrs(base, minExp, maxExp, mults) {
	let incrs = [];

	let multDec = mults.map(exactDec);

	for (let exp = minExp; exp < maxExp; exp++) {
		let mag = base == 10 ? 0 : pow(base, exp);

		for (let i = 0; i < mults.length; i++) {
			let incr = base == 10 ? +`${mults[i]}e${exp}` : mults[i] * mag;
			let dec = max(0, multDec[i] - exp);
			incrs.push(incr);
			fixedDec.set(incr, dec);
		}
	}

	return incrs;
}

//export const assign = Object.assign;

export const EMPTY_OBJ = Object.freeze({});
// Gap callbacks can receive this shared array.
export const EMPTY_ARR = Object.freeze([]);

export const nullNullTuple = [null, null];

export const isArr = Array.isArray;
export const isInt = Number.isInteger;
export const isUndef = v => v === void 0;

export function isStr(v) {
	return typeof v == 'string';
}

export function cmpObj(a, b) {
	for (let k in a) {
		if (b[k] != a[k])
			return false;
	}

	return true;
}

export function isObj(v) {
	if (v == null || typeof v != 'object')
		return false;

	// A plain object can come from another window, with a different Object constructor.
	let proto = Object.getPrototypeOf(v);
	return proto == null || Object.getPrototypeOf(proto) == null;
}

const __proto__ = "__proto__";

const notNullish = v => v != null;

export function copy(o) {
	let out;

	if (isArr(o)) {
		let val = o.find(notNullish);

		if (isArr(val) || isObj(val)) {
			out = Array(o.length);
			for (let i = 0; i < o.length; i++)
				out[i] = copy(o[i]);
		}
		else
			out = o.slice();
	}
	else if (ArrayBuffer.isView(o) && o.slice)
		out = o.slice();
	else if (isObj(o)) {
		out = {};
		for (let k in o) {
			if (k != __proto__)
				out[k] = copy(o[k]);
		}
	}
	else
		out = o;

	return out;
}

export function assign(targ) {
	let args = arguments;

	for (let i = 1; i < args.length; i++) {
		let src = args[i];

		for (let key in src) {
			if (key != __proto__) {
				if (isObj(targ[key]))
					assign(targ[key], src[key]);
				else
					targ[key] = copy(src[key]);
			}
		}
	}

	return targ;
}

// nullModes
const NULL_REMOVE = 0;  // nulls are converted to undefined (e.g. for spanGaps: true)
const NULL_RETAIN = 1;  // nulls are retained, with alignment artifacts set to undefined (default)
const NULL_EXPAND = 2;  // nulls are expanded to include any adjacent alignment artifacts

// sets undefined values to nulls when adjacent to existing nulls (minesweeper)
function nullExpand(yVals, nullIdxs, alignedLen) {
	for (let i = 0, xi, lastNullIdx = -1; i < nullIdxs.length; i++) {
		let nullIdx = nullIdxs[i];

		if (nullIdx > lastNullIdx) {
			xi = nullIdx - 1;
			while (xi >= 0 && yVals[xi] == null)
				yVals[xi--] = null;

			xi = nullIdx + 1;
			while (xi < alignedLen && yVals[xi] == null)
				yVals[lastNullIdx = xi++] = null;
		}
	}
}

function removeNulls(ys, borrowed) {
	let i = ys.indexOf(null);
	if (i < 0)
		return ys;

	let out = borrowed ? ys.slice() : ys;
	do {
		out[i] = undefined;
		i = ys.indexOf(null, i + 1);
	} while (i >= 0);
	return out;
}

function mergeXVals(tables) {
	let xRows = tables.map(t => t[0]);

	while (xRows.length > 1) {
		let merged = [];

		for (let ti = 0; ti < xRows.length; ti += 2) {
			if (ti == xRows.length - 1) {
				merged.push(xRows[ti]);
				continue;
			}

			let xs0 = xRows[ti];
			let xs1 = xRows[ti + 1];
			let xs = [];
			let i0 = 0;
			let i1 = 0;

			while (i0 < xs0.length && i1 < xs1.length) {
				let x0 = xs0[i0];
				let x1 = xs1[i1];

				if (x0 < x1) {
					xs.push(x0);
					i0++;
				}
				else if (x0 > x1) {
					xs.push(x1);
					i1++;
				}
				else {
					xs.push(x0);
					i0++;
					i1++;
				}
			}

			while (i0 < xs0.length)
				xs.push(xs0[i0++]);

			while (i1 < xs1.length)
				xs.push(xs1[i1++]);
			merged.push(xs);
		}

		xRows = merged;
	}

	return xRows[0] ?? [];
}


// nullModes is a tables-matched array indicating how to treat nulls in each series
// input join fields (table[0]) are sampled for ASC order and sorted when needed
// output is sorted ASC and matching join values across tables are collapsed
// order repair is best-effort: the sample can miss disorder
export function join(tables, nullModes) {
	if (allHeadersSame(tables)) {
		let table = tables[0].slice();

		for (let i = 1; i < tables.length; i++)
			table.push(...tables[i].slice(1));

		let ordered = isAsc(table[0]);
		if (!ordered)
			table = sortCols(table);

		// Matching X introduces no alignment gaps. Only Remove needs to inspect Y.
		if (nullModes) {
			let col = 1;
			for (let ti = 0; ti < tables.length; ti++) {
				let t = tables[ti];
				for (let si = 1; si < t.length; si++, col++) {
					if (nullModes[ti][si] == NULL_REMOVE && isArr(t[si]))
						table[col] = removeNulls(table[col], ordered);
				}
			}
		}

		return table;
	}

	tables = tables.map(table => isAsc(table[0]) ? table : sortCols(table));

	let aligned = mergeXVals(tables);
	let alignedLen = aligned.length;
	let data = [aligned];
	let alignedIdxs = [];
	let seekCost = log2(alignedLen);

	// Sampling can miss disorder. Duplicate X values take the last
	// matching position, which a forward-only walk cannot guarantee.
	let xIdxs;
	for (let i = 0; i < alignedLen; i++) {
		let x = aligned[i];
		if (!isFinite(x) || i > 0 && x <= aligned[i - 1]) {
			xIdxs = new Map();
			for (let j = 0; j < alignedLen; j++)
				xIdxs.set(aligned[j], j);
			break;
		}
	}

	for (let ti = 0; ti < tables.length; ti++) {
		let t = tables[ti];
		let xs = t[0];

		if (t.length < 2)
			continue;

		// Map X once per table, reusing the positions across Y columns.
		alignedIdxs.length = xs.length;
		if (xIdxs != null) {
			for (let i = 0; i < xs.length; i++)
				alignedIdxs[i] = xIdxs.get(xs[i]);
		}
		else {
			// Seek across gaps when a full walk would take more comparisons.
			let sparse = xs.length * seekCost < alignedLen;
			let j = 0;
			for (let i = 0; i < xs.length; i++) {
				let x = xs[i];
				if (sparse && aligned[j] < x)
					j = closestIdx(x, aligned, j);
				else {
					while (aligned[j] < x)
						j++;
				}
				alignedIdxs[i] = aligned[j] === x ? j : undefined;
			}
		}

		for (let si = 1; si < t.length; si++) {
			let ys = t[si];
			let yVals = Array(alignedLen).fill(undefined);
			let nullMode = nullModes ? nullModes[ti][si] : NULL_RETAIN;
			let nullIdxs = nullMode == NULL_EXPAND ? [] : null;

			for (let i = 0; i < ys.length; i++) {
				let yVal = ys[i];
				let idx = alignedIdxs[i];

				if (yVal === null) {
					if (nullMode == NULL_REMOVE)
						continue;
					if (nullIdxs)
						nullIdxs.push(idx);
				}
				yVals[idx] = yVal;
			}

			if (nullIdxs)
				nullExpand(yVals, nullIdxs, alignedLen);

			data.push(yVals);
		}
	}

	return data;
}

// TODO: https://github.com/dy/sort-ids (~2x faster for 1e5+ arrays)
function sortCols(table) {
	let head = table[0];
	let rlen = head.length;

	let idxs = Array(rlen);
	for (let i = 0; i < idxs.length; i++)
		idxs[i] = i;

	idxs.sort((i0, i1) => head[i0] - head[i1]);

	let table2 = [];
	for (let i = 0; i < table.length; i++) {
		let row = table[i];
		let row2 = Array(rlen);

		for (let j = 0; j < rlen; j++)
			row2[j] = row[idxs[j]];

		table2.push(row2);
	}

	return table2;
}

// test if we can do cheap join (all join fields same)
function allHeadersSame(tables) {
	let vals0 = tables[0][0];
	let len0 = vals0.length;

	for (let i = 1; i < tables.length; i++) {
		let vals1 = tables[i][0];

		if (vals1.length != len0)
			return false;

		if (vals1 != vals0) {
			for (let j = 0; j < len0; j++) {
				if (vals1[j] != vals0[j])
					return false;
			}
		}
	}

	return true;
}

function isAsc(vals, samples = 100) {
	const len = vals.length;
	const stride = max(1, floor(len / samples));

	for (let prevVal = -inf, i = 0; i < len; i += stride) {
		const v = vals[i];

		if (v != null) {
			if (v <= prevVal)
				return false;

			prevVal = v;
		}
	}

	return true;
}