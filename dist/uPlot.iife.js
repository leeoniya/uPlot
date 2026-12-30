/**
* Copyright (c) 2026, Leon Sorokin
* All rights reserved. (MIT Licensed)
*
* uPlot.js (μPlot)
* A small, fast chart for time series, lines, areas, ohlc & bars
* https://github.com/leeoniya/uPlot (v1.6.32)
*/

var uPlot = (function() {

// uPlot
	function closestIdx(num, arr, lo, hi) {
		lo ??= 0;
		hi ??= arr.length - 1;
		const bitwise = hi <= 0x7fffffff;
		while (hi - lo > 1) {
			let mid = bitwise ? lo + hi >>> 1 : lo + floor((hi - lo) / 2);
			if (arr[mid] < num) lo = mid;
			else hi = mid;
		}
		if (num - arr[lo] <= arr[hi] - num) return lo;
		return hi;
	}
	function validEdge(v, log) {
		return log ? v > 0 : v != null;
	}
	function firstValidIdx(data, i0, i1, log = false) {
		while (i0 <= i1 && !validEdge(data[i0], log)) i0++;
		return i0 <= i1 ? i0 : -1;
	}
	function lastValidIdx(data, i0, i1, log = false) {
		while (i1 > i0 && !validEdge(data[i1], log)) i1--;
		return i1;
	}
	function getMinMax(data, _i0, _i1, sorted = 0, log = false) {
		_i0 = firstValidIdx(data, _i0, _i1, log);
		if (_i0 == -1) return [inf, -inf];
		_i1 = lastValidIdx(data, _i0, _i1, log);
		if (sorted == 1) return [data[_i0], data[_i1]];
		if (sorted == -1) return [data[_i1], data[_i0]];
		let _min = +data[_i0];
		let _max = _min;
		for (let i = _i0 + 1; i <= _i1; i++) {
			let v = data[i];
			if (v != null) {
				v = +v;
				if (v < _min) {
					if (!log || v > 0) _min = v;
				} else if (v > _max) _max = v;
			}
		}
		return [_min, _max];
	}
	function getMinMaxAsinh(data, i0, i1, cutoff = 0) {
		let _min = inf;
		let _max = -inf;
		let minAbs = inf;
		for (let i = i0; i <= i1; i++) {
			let v = data[i];
			if (v != null) {
				v = +v;
				if (v < _min) _min = v;
				if (v > _max) _max = v;
				let a = abs(v);
				if (a > cutoff && a < minAbs) minAbs = a;
			}
		}
		return [
			_min,
			_max,
			minAbs
		];
	}
	function logBound(val, base, fullMags, upper) {
		if (val == 0) return 0;
		let mag = abs(val);
		let log = base == 2 ? log2(mag) : log10(mag);
		if (base == 2 || fullMags) {
			let exp = (val < 0 ? !upper : upper) ? ceil(log) : floor(log);
			return sign(val) * (base == 2 ? pow(2, exp) : pow10(exp));
		}
		let exp = floor(log);
		let incr = pow10(exp);
		if (incr > mag) incr = pow10(exp - 1);
		return upper ? incrRoundUp(val, incr) : incrRoundDn(val, incr);
	}
	function rangeLog(min, max, base, fullMags) {
		if (min != max) {
			min = logBound(min, base, fullMags, false);
			max = logBound(max, base, fullMags, true);
			if (min != max) return [min, max];
		}
		return [logBound(min < 0 ? min * base : min / base, base, fullMags, false), logBound(max < 0 ? max / base : max * base, base, fullMags, true)];
	}
	function rangeAsinh(min, max, base, fullMags) {
		return min == 0 && max == 0 ? [-1, 1] : rangeLog(min, max, base, fullMags);
	}
	const eps = Number.EPSILON;
	const rangePad = .1;
	const rangeZeroIf = .1;
	function atMostWithEpsilon(value, limit) {
		return value <= limit || value - limit <= max(abs(value), abs(limit)) * eps * 2;
	}
	function rangeAnchors(dataMin, dataMax, softMin, softMax, zeroIf = rangeZeroIf) {
		let minAnchor = softMin != null && dataMin >= softMin ? softMin : null;
		let maxAnchor = softMax != null && dataMax <= softMax ? softMax : null;
		let rawSpan = dataMax - dataMin;
		if (zeroIf > 0) {
			if (minAnchor == null && dataMin >= 0 && atMostWithEpsilon(dataMin, rawSpan * zeroIf)) minAnchor = 0;
			if (maxAnchor == null && dataMax <= 0 && atMostWithEpsilon(-dataMax, rawSpan * zeroIf)) maxAnchor = 0;
		}
		if (dataMin == 0 && dataMax == 0 && minAnchor == 0 && maxAnchor == 0) {
			if (softMax === 0 && softMin !== 0) minAnchor = null;
			else maxAnchor = null;
		}
		return [minAnchor, maxAnchor];
	}
	const autoRangePart = { pad: rangePad };
	const _eqRangePart = { pad: 0 };
	const _eqRange = {
		zeroIf: rangeZeroIf,
		min: _eqRangePart,
		max: _eqRangePart
	};
	function rangeNum(_min, _max, mult, zeroAffinity) {
		if (isObj(mult)) return rangeConfig(_min, _max, mult);
		_eqRangePart.pad = mult;
		_eqRange.zeroIf = zeroAffinity ? rangeZeroIf : 0;
		return rangeConfig(_min, _max, _eqRange);
	}
	function hasData(data, idx0, idx1) {
		idx0 ??= 0;
		idx1 ??= data.length - 1;
		while (idx0 <= idx1) {
			if (data[idx0] != null) return true;
			idx0++;
		}
		return false;
	}
	function rangeConfig(dataMin, dataMax, cfg, logBase) {
		let _min = dataMin;
		let _max = dataMax;
		let delta = _max - _min;
		let scalarMax = max(abs(_min), abs(_max));
		let flat = scalarMax * (cfg?.flat ?? 1e-7);
		if (delta > 0 && delta <= flat) {
			let mid = incrRound(_min + delta / 2, pow10(floor(log10(flat))));
			if (!logBase || mid / logBase <= _min && mid * logBase >= _max) {
				_min = _max = mid;
				scalarMax = abs(mid);
				delta = 0;
			}
		}
		if (cfg == null) return rangeLog(_min, _max, logBase, true);
		let cmin = cfg.min ?? autoRangePart;
		let cmax = cfg.max ?? autoRangePart;
		let zeroIf = logBase ? 0 : cfg.zeroIf ?? .1;
		let hardMin = cmin.hard ?? -1e400;
		let hardMax = cmax.hard ?? 1e400;
		let [minAnchor, maxAnchor] = rangeAnchors(dataMin, dataMax, cmin.soft, cmax.soft, zeroIf);
		let lo, hi;
		if (logBase) {
			if (_min <= 0 || hardMax <= 0) return nullNullTuple;
			if (minAnchor <= 0) minAnchor = null;
			[lo, hi] = rangeLog(_min, _max, logBase, true);
		} else {
			let padMin = cmin.pad ?? .1;
			let padMax = cmax.pad ?? .1;
			if (delta < 1e-24) delta = 0;
			let nonZeroDelta = delta || scalarMax || 1e3;
			let mag = log10(nonZeroDelta);
			let incr = pow10(floor(mag) - 1);
			let _padMin = nonZeroDelta * (delta == 0 ? _min == 0 ? .1 : 1 : padMin);
			let _padMax = nonZeroDelta * (delta == 0 ? _max == 0 ? .1 : 1 : padMax);
			lo = incrRoundDn(_min - _padMin, incr);
			hi = incrRoundUp(_max + _padMax, incr);
		}
		let minLim = clamp(minAnchor ?? lo, hardMin, hardMax);
		let maxLim = clamp(maxAnchor ?? hi, hardMin, hardMax);
		if (logBase) {
			if (log10(minLim) == log10(maxLim)) {
				if (log10(hardMin) == log10(hardMax)) return nullNullTuple;
				minLim /= logBase;
				maxLim *= logBase;
			}
		} else if (minLim == maxLim) {
			if (minLim == 0) {
				if (hardMax == 0) minLim = -100;
				else maxLim = 100;
			} else if (minLim < 0) {
				minLim *= 2;
				maxLim = 0;
			} else {
				minLim = 0;
				maxLim *= 2;
			}
		}
		return [max(hardMin, minLim), min(hardMax, maxLim)];
	}
	const fmtNum = (val, dec) => dec > 100 ? val.toExponential() : fmtNumDec(val, dec, dec);
	function fmtNumDec(value, min = 0, max = 3) {
		const sign = value < 0 || Object.is(value, -0) ? "-" : "";
		if (!isFinite$1(value)) return isNaN(value) ? "NaN" : sign + "∞";
		let digits = "" + abs(value);
		const exp = digits.indexOf("e");
		const dot = digits.indexOf(".");
		let point = dot < 0 ? exp < 0 ? digits.length : exp : dot;
		if (exp >= 0) {
			point += +digits.slice(exp + 1);
			digits = digits.slice(0, exp);
		}
		if (dot >= 0) digits = digits.slice(0, dot) + digits.slice(dot + 1);
		if (point < 1) {
			digits = "0".repeat(1 - point) + digits;
			point = 1;
		}
		let end = point + max;
		if (digits.length > end) {
			if (digits[end] >= "5") {
				while (end && digits[end - 1] === "9") end--;
				digits = end ? digits.slice(0, end - 1) + (+digits[end - 1] + 1) : "1";
				if (!end) point++;
			} else {
				while (end > point + min && digits[end - 1] === "0") end--;
				digits = digits.slice(0, end);
			}
		}
		if (digits.length < point + min) digits = digits.padEnd(point + min, "0");
		let out = digits.length > point ? "." + digits.slice(point) : "";
		while (point > 3) {
			out = "," + digits.slice(point - 3, point) + out;
			point -= 3;
		}
		return sign + digits.slice(0, point) + out;
	}
	const M = Math;
	const rand = M.random;
	const PI = M.PI;
	const abs = M.abs;
	const floor = M.floor;
	const round = M.round;
	const ceil = M.ceil;
	const min = M.min;
	const max = M.max;
	const pow = M.pow;
	M.sqrt;
	const cos = M.cos;
	const sin = M.sin;
	const sign = M.sign;
	const log10 = M.log10;
	const log2 = M.log2;
	const sinh = (v, linthresh = 1) => M.sinh(v) * linthresh;
	const asinh = (v, linthresh = 1) => M.asinh(v / linthresh);
	const inf = 1e400;
	const isFinite$1 = Number.isFinite;
	const decPows = Array.from({ length: 66 }, (_, i) => +`1e${i - 32}`);
	const pow10 = (exp) => decPows[exp + 32] ?? +`1e${exp}`;
	function clamp(num, _min, _max) {
		return min(max(num, _min), _max);
	}
	function isFn(v) {
		return typeof v == "function";
	}
	function fnOrSelf(v) {
		return isFn(v) ? v : () => v;
	}
	const noop = () => {};
	const retArg0 = (_0) => _0;
	const retArg1 = (_0, _1) => _1;
	const retNull = (_) => null;
	const retTrue = (_) => true;
	const retEq = (a, b) => a == b;
	function makeIncrRound(mode) {
		return (num, incr) => {
			let q = num / incr;
			if (abs(q) >= 1e15) return num;
			let dec = incrDec(incr);
			let nearest = round(q);
			let candidate = roundDec(nearest * incr, dec);
			if (candidate == num || abs(candidate - num) <= min(abs(incr) * 1e-7, abs(num) * eps * 2)) return candidate;
			let index;
			if (mode == roundDec) {
				let whole = floor(abs(q));
				let midpoint = roundDec((whole + .5) * abs(incr), dec + 1);
				index = sign(q) * (whole + (abs(num) >= midpoint ? 1 : 0));
			} else index = mode(q);
			return index == nearest ? candidate : roundDec(index * incr, dec);
		};
	}
	const incrRound = makeIncrRound(roundDec);
	const incrRoundUp = makeIncrRound(ceil);
	const incrRoundDn = makeIncrRound(floor);
	function roundDec(val, dec = 0) {
		if (isInt(val)) return val;
		let p = pow10(dec);
		let n = abs(val) * p;
		if (dec > 0 && (n >= 1e15 || dec > 32)) return val;
		let rounded = floor(n);
		let half = rounded + .5;
		let midpoint = dec > 22 && abs(n - half) <= n * eps * 2 ? +`${half}e-${dec}` : half / p;
		if (abs(val) >= midpoint) rounded++;
		return sign(val) * (dec > 22 ? +`${rounded}e-${dec}` : rounded / p);
	}
	const fixedDec = /* @__PURE__ */ new Map();
	function incrDec(incr) {
		let dec = fixedDec.get(incr);
		if (dec == null) fixedDec.set(incr, dec = exactDec(incr));
		return dec;
	}
	function exactDec(num) {
		if (isInt(num)) return 0;
		let str = "" + num;
		let dot = str.indexOf(".");
		let exp = str.indexOf("e");
		let dec = dot < 0 ? 0 : (exp < 0 ? str.length : exp) - dot - 1;
		return max(0, dec - (exp < 0 ? 0 : +str.slice(exp + 1)));
	}
	function guessDec(num) {
		num = abs(num);
		for (let d = num < 1e-8 ? -ceil(log10(num)) : 0; d <= 33; d++) {
			let n = num * decPows[d + 32];
			if (n >= 1e8) break;
			if (abs(n - round(n)) <= n * eps * 2) return d;
		}
		return exactDec(num);
	}
	function numDec(splits) {
		let dec = 0;
		let prev = 0;
		for (let v of splits) {
			if (v == null) continue;
			if (!isInt(v) || !isInt(prev)) {
				if (v !== prev && abs(v - prev) <= abs(v) * eps * 6) dec = max(dec, exactDec(prev), exactDec(v));
				else {
					let p = decPows[dec + 32];
					if (dec > 22 || round(v * p) / p != v) dec = max(dec, guessDec(v));
				}
			}
			prev = v;
		}
		return dec;
	}
	function genIncrs(base, minExp, maxExp, mults) {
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
	const EMPTY_OBJ = Object.freeze({});
	const EMPTY_ARR = Object.freeze([]);
	const nullNullTuple = [null, null];
	const isArr = Array.isArray;
	const isInt = Number.isInteger;
	const isUndef = (v) => v === void 0;
	function isStr(v) {
		return typeof v == "string";
	}
	function isObj(v) {
		if (v == null || typeof v != "object") return false;
		let proto = Object.getPrototypeOf(v);
		return proto == null || Object.getPrototypeOf(proto) == null;
	}
	const __proto__ = "__proto__";
	const notNullish = (v) => v != null;
	function copy(o) {
		let out;
		if (isArr(o)) {
			let val = o.find(notNullish);
			if (isArr(val) || isObj(val)) {
				out = Array(o.length);
				for (let i = 0; i < o.length; i++) out[i] = copy(o[i]);
			} else out = o.slice();
		} else if (ArrayBuffer.isView(o) && o.slice) out = o.slice();
		else if (isObj(o)) {
			out = {};
			for (let k in o) if (k != __proto__) out[k] = copy(o[k]);
		} else out = o;
		return out;
	}
	function assign(targ) {
		let args = arguments;
		for (let i = 1; i < args.length; i++) {
			let src = args[i];
			for (let key in src) if (key != __proto__) {
				if (isObj(targ[key])) assign(targ[key], src[key]);
				else targ[key] = copy(src[key]);
			}
		}
		return targ;
	}
	const NULL_REMOVE = 0;
	const NULL_RETAIN = 1;
	const NULL_EXPAND = 2;
	function nullExpand(yVals, nullIdxs, alignedLen) {
		for (let i = 0, xi, lastNullIdx = -1; i < nullIdxs.length; i++) {
			let nullIdx = nullIdxs[i];
			if (nullIdx > lastNullIdx) {
				xi = nullIdx - 1;
				while (xi >= 0 && yVals[xi] == null) yVals[xi--] = null;
				xi = nullIdx + 1;
				while (xi < alignedLen && yVals[xi] == null) yVals[lastNullIdx = xi++] = null;
			}
		}
	}
	function removeNulls(ys, borrowed) {
		let i = ys.indexOf(null);
		if (i < 0) return ys;
		let out = borrowed ? ys.slice() : ys;
		do {
			out[i] = void 0;
			i = ys.indexOf(null, i + 1);
		} while (i >= 0);
		return out;
	}
	function mergeXVals(tables) {
		let xRows = tables.map((t) => t[0]);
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
					} else if (x0 > x1) {
						xs.push(x1);
						i1++;
					} else {
						xs.push(x0);
						i0++;
						i1++;
					}
				}
				while (i0 < xs0.length) xs.push(xs0[i0++]);
				while (i1 < xs1.length) xs.push(xs1[i1++]);
				merged.push(xs);
			}
			xRows = merged;
		}
		return xRows[0] ?? [];
	}
	function join(tables, nullModes) {
		if (allHeadersSame(tables)) {
			let table = tables[0].slice();
			for (let i = 1; i < tables.length; i++) table.push(...tables[i].slice(1));
			let ordered = isAsc(table[0]);
			if (!ordered) table = sortCols(table);
			if (nullModes) {
				let col = 1;
				for (let ti = 0; ti < tables.length; ti++) {
					let t = tables[ti];
					for (let si = 1; si < t.length; si++, col++) if (nullModes[ti][si] == NULL_REMOVE && isArr(t[si])) table[col] = removeNulls(table[col], ordered);
				}
			}
			return table;
		}
		tables = tables.map((table) => isAsc(table[0]) ? table : sortCols(table));
		let aligned = mergeXVals(tables);
		let xIdxs = /* @__PURE__ */ new Map();
		for (let i = 0; i < aligned.length; i++) xIdxs.set(aligned[i], i);
		let data = [aligned];
		let alignedLen = aligned.length;
		for (let ti = 0; ti < tables.length; ti++) {
			let t = tables[ti];
			let xs = t[0];
			let alignedIdxs = t.length > 2 ? Array(xs.length) : null;
			if (alignedIdxs != null) for (let i = 0; i < xs.length; i++) alignedIdxs[i] = xIdxs.get(xs[i]);
			for (let si = 1; si < t.length; si++) {
				let ys = t[si];
				let yVals = Array(alignedLen).fill(void 0);
				let nullMode = nullModes ? nullModes[ti][si] : NULL_RETAIN;
				let nullIdxs = [];
				for (let i = 0; i < ys.length; i++) {
					let yVal = ys[i];
					let alignedIdx = alignedIdxs == null ? xIdxs.get(xs[i]) : alignedIdxs[i];
					if (yVal === null) {
						if (nullMode != NULL_REMOVE) {
							yVals[alignedIdx] = yVal;
							if (nullMode == NULL_EXPAND) nullIdxs.push(alignedIdx);
						}
					} else yVals[alignedIdx] = yVal;
				}
				nullExpand(yVals, nullIdxs, alignedLen);
				data.push(yVals);
			}
		}
		return data;
	}
	function sortCols(table) {
		let head = table[0];
		let rlen = head.length;
		let idxs = Array(rlen);
		for (let i = 0; i < idxs.length; i++) idxs[i] = i;
		idxs.sort((i0, i1) => head[i0] - head[i1]);
		let table2 = [];
		for (let i = 0; i < table.length; i++) {
			let row = table[i];
			let row2 = Array(rlen);
			for (let j = 0; j < rlen; j++) row2[j] = row[idxs[j]];
			table2.push(row2);
		}
		return table2;
	}
	function allHeadersSame(tables) {
		let vals0 = tables[0][0];
		let len0 = vals0.length;
		for (let i = 1; i < tables.length; i++) {
			let vals1 = tables[i][0];
			if (vals1.length != len0) return false;
			if (vals1 != vals0) {
				for (let j = 0; j < len0; j++) if (vals1[j] != vals0[j]) return false;
			}
		}
		return true;
	}
	function isAsc(vals, samples = 100) {
		const len = vals.length;
		const stride = max(1, floor(len / samples));
		for (let prevVal = -1e400, i = 0; i < len; i += stride) {
			const v = vals[i];
			if (v != null) {
				if (v <= prevVal) return false;
				prevVal = v;
			}
		}
		return true;
	}
	const WIDTH = "width";
	const HEIGHT = "height";
	const BOTTOM = "bottom";
	const LEFT = "left";
	const RIGHT = "right";
	const hexBlack = "#000";
	const transparent = "#0000";
	const mousemove = "mousemove";
	const mousedown = "mousedown";
	const mouseup = "mouseup";
	const mouseenter = "mouseenter";
	const mouseleave = "mouseleave";
	const dblclick = "dblclick";
	const resize = "resize";
	const scroll = "scroll";
	const change = "change";
	const dppxchange = "dppxchange";
	const domEnv = typeof window != "undefined";
	const doc = domEnv ? document : null;
	const win = domEnv ? window : null;
	let pxRatio;
	let query;
	function setPxRatio() {
		let _pxRatio = devicePixelRatio;
		if (pxRatio != _pxRatio) {
			pxRatio = _pxRatio;
			query && off("change", query, setPxRatio);
			query = matchMedia(`(min-resolution: ${pxRatio - .001}dppx) and (max-resolution: ${pxRatio + .001}dppx)`);
			on(change, query, setPxRatio);
			win.dispatchEvent(new CustomEvent(dppxchange));
		}
	}
	function setClass(el, cls, enabled = true) {
		if (cls != null) el.classList.toggle(cls, enabled);
	}
	function setStylePx(el, name, value) {
		el.style[name] = value + "px";
	}
	function placeTag(tag, cls, targ, refEl) {
		let el = doc.createElement(tag);
		if (cls != null) el.className = cls;
		targ?.insertBefore(el, refEl);
		return el;
	}
	function placeDiv(cls, targ) {
		return placeTag("div", cls, targ);
	}
	function sizeCursorPoint(el, w, h = w, centered = true) {
		setStylePx(el, "width", w);
		setStylePx(el, "height", h);
		let margin = centered ? -w / 2 + "px" : 0;
		el.style.marginLeft = margin;
		el.style.marginTop = margin;
	}
	function styleCursorPoint(pt, size, fill, stroke) {
		let { box, el } = pt;
		let centered = box == null;
		let w = centered ? size : box.width;
		let h = centered ? size : box.height;
		if (pt.w !== w || pt.h !== h || pt.centered !== centered) {
			pt.w = w;
			pt.h = h;
			pt.centered = centered;
			sizeCursorPoint(el, w, h, centered);
		}
		if (pt.fill !== fill) el.style.background = pt.fill = fill;
		if (pt.stroke !== stroke) el.style.borderColor = pt.stroke = stroke;
	}
	const evOpts = { passive: true };
	const evOpts2 = {
		...evOpts,
		capture: true
	};
	function on(ev, el, cb, capt) {
		el.addEventListener(ev, cb, capt ? evOpts2 : evOpts);
	}
	function off(ev, el, cb, capt) {
		el.removeEventListener(ev, cb, capt ? evOpts2 : evOpts);
	}
	domEnv && setPxRatio();
	const months = [
		"January",
		"February",
		"March",
		"April",
		"May",
		"June",
		"July",
		"August",
		"September",
		"October",
		"November",
		"December"
	];
	const days = [
		"Sunday",
		"Monday",
		"Tuesday",
		"Wednesday",
		"Thursday",
		"Friday",
		"Saturday"
	];
	function slice3(str) {
		return str.slice(0, 3);
	}
	const days3 = days.map(slice3);
	const engNames = {
		MMMM: months,
		MMM: months.map(slice3),
		WWWW: days,
		WWW: days3
	};
	function zeroPad2(int) {
		return (int < 10 ? "0" : "") + int;
	}
	function zeroPad3(int) {
		return (int < 10 ? "00" : int < 100 ? "0" : "") + int;
	}
	const getFullYear = (d) => d.getFullYear();
	const getMonth = (d) => d.getMonth();
	const getDate = (d) => d.getDate();
	const getHours = (d) => d.getHours();
	const getMinutes = (d) => d.getMinutes();
	const getSeconds = (d) => d.getSeconds();
	const subs = {
		YYYY: getFullYear,
		YY: (d) => (getFullYear(d) + "").slice(2),
		MMMM: (d, names) => names.MMMM[getMonth(d)],
		MMM: (d, names) => names.MMM[getMonth(d)],
		MM: (d) => zeroPad2(getMonth(d) + 1),
		M: (d) => getMonth(d) + 1,
		DD: (d) => zeroPad2(getDate(d)),
		D: getDate,
		WWWW: (d, names) => names.WWWW[d.getDay()],
		WWW: (d, names) => names.WWW[d.getDay()],
		HH: (d) => zeroPad2(getHours(d)),
		H: getHours,
		h: (d) => (getHours(d) + 11) % 12 + 1,
		AA: (d) => getHours(d) >= 12 ? "PM" : "AM",
		aa: (d) => getHours(d) >= 12 ? "pm" : "am",
		a: (d) => getHours(d) >= 12 ? "p" : "a",
		mm: (d) => zeroPad2(getMinutes(d)),
		m: getMinutes,
		ss: (d) => zeroPad2(getSeconds(d)),
		s: getSeconds,
		fff: (d) => zeroPad3(d.getMilliseconds())
	};
	function fmtDate(tpl, names) {
		names = names || engNames;
		let parts = [];
		let R = /\{([a-z]+)\}|[^{]+/gi, m;
		while (m = R.exec(tpl)) parts.push(m[1] == null ? m[0] : subs[m[1]]);
		return (d) => {
			let out = "";
			for (let part of parts) out += typeof part == "string" ? part : part(d, names);
			return out;
		};
	}
	let localTz;
	function tzDate(dateOrTs, tz) {
		if (tz == null || tz == (localTz ??= new Intl.DateTimeFormat().resolvedOptions().timeZone)) {
			if (typeof dateOrTs == "number" || tz != null && dateOrTs instanceof DateZoned) return new Date(dateOrTs);
			return dateOrTs;
		}
		let d = new DateZoned(dateOrTs);
		d.setTimeZone(tz);
		return d;
	}
	const twoDigit = "2-digit";
	const tzFmt = {};
	function getFormatter(timeZone) {
		return tzFmt[timeZone] ??= new Intl.DateTimeFormat("sv", {
			timeZone,
			weekday: "short",
			year: "numeric",
			month: twoDigit,
			day: twoDigit,
			hour: twoDigit,
			minute: twoDigit,
			second: twoDigit,
			timeZoneName: "longOffset"
		}).format;
	}
	const UTC_STAMP = "";
	var DateZoned = class DateZoned extends Date {
		tz = null;
		#str = null;
		constructor(...args) {
			super(...args);
			const src = args[0];
			if (src instanceof DateZoned) {
				this.tz = src.tz;
				this.#str = src.#str;
			}
		}
		setTimeZone(tz) {
			this.tz = tz;
			if (tz == "UTC" || tz == "Etc/UTC") this.#str = UTC_STAMP;
			else {
				let str = getFormatter(tz)(this);
				this.#str = str.at(-7) == "T" ? str : str.at(-1) == "T" ? str + "+00:00" : str.slice(0, -3);
			}
		}
		static {
			for (const [part, from, to, add = 0] of [
				[
					"FullYear",
					-29,
					-25
				],
				[
					"Month",
					-24,
					-22,
					-1
				],
				[
					"Date",
					-21,
					-19
				],
				[
					"Hours",
					-18,
					-16
				],
				[
					"Minutes",
					-15,
					-13
				],
				[
					"Seconds",
					-12,
					-10
				]
			]) {
				const name = "get" + part;
				const local = Date.prototype[name];
				const utc = Date.prototype["getUTC" + part];
				Object.defineProperty(this.prototype, name, {
					configurable: true,
					writable: true,
					value() {
						const s = this.#str;
						return s === UTC_STAMP ? utc.call(this) : s == null ? local.call(this) : +s.slice(from, to) + add;
					}
				});
			}
		}
		getDay() {
			let s = this.#str;
			return s === UTC_STAMP ? this.getUTCDay() : s == null ? super.getDay() : s[0] == "s" ? 0 : s[0] == "m" ? 1 : s[1] == "i" ? 2 : s[0] == "o" ? 3 : s[1] == "o" ? 4 : s[0] == "f" ? 5 : s[0] == "l" ? 6 : -1;
		}
		getTimezoneOffset() {
			let s = this.#str;
			if (s === UTC_STAMP) return 0;
			if (s == null) return super.getTimezoneOffset();
			let mins = 60 * Number(s.slice(-5, -3)) + Number(s.slice(-2));
			return mins != 0 && s.at(-6) == "+" ? -mins : mins;
		}
	};
	function getDayOfYear(date) {
		let y = getFullYear(date);
		let m = getMonth(date);
		let d = getDate(date);
		return m * 31 - (m > 1 ? (0x3ed6d91b >> m * 3 - 6 & 7) - (y & 3 || !(y % 25) && y & 15 ? 0 : 1) : 0) + d;
	}
	function midnightOffset(date) {
		let mins = getHours(date) * 60 + getMinutes(date);
		return (mins >= 720 ? 1440 : 0) - mins;
	}
	function guessSOP(dz, per) {
		return dz.getTime() - (dz.getMilliseconds() + getSeconds(dz) * 1e3 + getMinutes(dz) * 60 * 1e3 + getHours(dz) * 3600 * 1e3 + (per == 4 ? getDate(dz) - 1 : per == 5 ? getDayOfYear(dz) - 1 : 0) * 24 * 3600 * 1e3);
	}
	function resolveMidnight(ts, tz) {
		let date = tzDate(ts, tz);
		let adjust = midnightOffset(date);
		return adjust ? tzDate(ts + adjust * 60 * 1e3, tz) : date;
	}
	function floorSOP(dz, per) {
		return resolveMidnight(guessSOP(dz, per), dz.tz);
	}
	const onlyWhole = (v) => v % 1 == 0;
	const allMults = [
		1,
		2,
		2.5,
		5
	];
	const decIncrs = genIncrs(10, -32, 0, allMults);
	const oneIncrs = genIncrs(10, 0, 32, allMults);
	const numIncrs = decIncrs.concat(oneIncrs);
	const wholeIncrs = oneIncrs.filter(onlyWhole);
	const log10ExpIncrs = numIncrs.filter((_, i) => allMults[i % allMults.length] != 2.5);
	const NL = "\n";
	const yyyy = "{YYYY}";
	const NLyyyy = NL + yyyy;
	const md = "{M}/{D}";
	const NLmd = NL + md;
	const NLmdyy = NLmd + "/{YY}";
	const aa = "{aa}";
	const hmmaa = "{h}:{mm}" + aa;
	const NLhmmaa = NL + hmmaa;
	const ss = ":{ss}";
	const _ = null;
	function genTimeStuffs(ms) {
		let s = ms * 1e3, m = s * 60, h = m * 60, d = h * 24, mo = d * 30, y = d * 365;
		const midnight = (start, tz) => roundDec(resolveMidnight(start, tz) * ms, 3);
		function timeAxisSplits(tzDate) {
			let cached, prevIncr, prevStart, prevOffset, before, after;
			return (self, axisIdx, scaleMin, scaleMax, foundIncr) => {
				if (foundIncr < ms) return numAxisSplits(self, axisIdx, scaleMin, scaleMax, foundIncr);
				let minDate = tzDate(scaleMin);
				let { nice, _splits } = self.axes[axisIdx];
				let period = foundIncr >= y ? 5 : foundIncr >= mo ? 4 : null;
				let isDays = !period && foundIncr >= d;
				let start = guessSOP(minDate, period ? 5 : isDays ? 4 : 3);
				let offset = 0;
				let stride = foundIncr;
				let base, step;
				if (foundIncr <= h) {
					base = midnight(start, minDate.tz);
					offset = incrRoundUp(roundDec(minDate * ms, 3) - base, foundIncr);
				} else if (period == 5) {
					let years = foundIncr / y;
					if (onlyWhole(years)) {
						let year = getFullYear(minDate);
						let intoYear = (n) => (n * 365.2425 + 7) * d;
						offset = intoYear(ceil(year / years) * years - year);
						stride = intoYear(years);
					} else stride = years * 366 * d;
				} else if (period == 4) stride = foundIncr / mo * 32 * d;
				else {
					step = foundIncr / (isDays ? d : h);
					offset = foundIncr * floor((isDays ? getDate(minDate) - 1 : getHours(minDate)) / step);
				}
				if (cached && cached === _splits && prevIncr == foundIncr && prevStart == start && prevOffset == offset && before < scaleMin && scaleMin <= cached[0] && cached.at(-1) <= scaleMax && scaleMax < after) return cached;
				prevIncr = foundIncr;
				prevStart = start;
				prevOffset = offset;
				let splits = [];
				let split = (base ?? midnight(start, minDate.tz)) + offset;
				let prev = before = -1e400;
				for (;; split += stride) {
					if (period) split = floorSOP(tzDate(split), period).getTime() * ms;
					else if (isDays) {
						let date = tzDate(split);
						let adjust = midnightOffset(date) * m;
						if (adjust) {
							let next = tzDate(split + adjust);
							if (adjust > 0 || getDate(next) == getDate(date)) {
								split += adjust;
								date = next;
							}
						}
						if (nice.first && (getDate(date) - 1) % step > 0) {
							split = floorSOP(date, 4).getTime() * ms;
							if (split > prev && split - prev < foundIncr * .7) splits.pop();
						}
						if (!(split > prev)) break;
						prev = split;
					} else if (step && nice.dst && getHours(tzDate(split)) % step > 0) split += getHours(tzDate(split - h)) % step == 0 ? -h : h;
					if (!(split <= scaleMax)) break;
					if (split >= scaleMin) splits.push(split);
					else before = split;
				}
				after = split;
				return cached = splits;
			};
		}
		function timeAxisMark(date, incr) {
			return incr < y && (incr < mo || !getMonth(date)) && (incr < d || getDate(date) == 1) && (incr < h || !getHours(date)) && (incr < m || !getMinutes(date)) && (incr < s || !getSeconds(date)) && date.getMilliseconds() == 0;
		}
		return [
			(ms == 1 ? wholeIncrs : decIncrs).filter((i) => i >= ms && i < s).concat([
				s,
				s * 5,
				s * 10,
				s * 15,
				s * 30,
				m,
				m * 5,
				m * 10,
				m * 15,
				m * 30,
				h,
				h * 2,
				h * 3,
				h * 4,
				h * 6,
				h * 8,
				h * 12,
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
				mo,
				mo * 2,
				mo * 3,
				mo * 4,
				mo * 6,
				y,
				y * 2,
				y * 5,
				y * 10,
				y * 25,
				y * 50,
				y * 100
			]),
			[
				[
					y,
					yyyy,
					_,
					_,
					_,
					_,
					_,
					_,
					1
				],
				[
					d * 28,
					"{MMM}",
					NLyyyy,
					_,
					_,
					_,
					_,
					_,
					1
				],
				[
					d,
					md,
					NLyyyy,
					_,
					_,
					_,
					_,
					_,
					1
				],
				[
					h,
					"{h}" + aa,
					NLmdyy,
					_,
					NLmd,
					_,
					_,
					_,
					1
				],
				[
					m,
					hmmaa,
					NLmdyy,
					_,
					NLmd,
					_,
					_,
					_,
					1
				],
				[
					s,
					ss,
					NLmdyy + " " + hmmaa,
					_,
					NLmd + " " + hmmaa,
					_,
					NLhmmaa,
					_,
					1
				],
				[
					ms,
					ss + ".{fff}",
					NLmdyy + " " + hmmaa,
					_,
					NLmd + " " + hmmaa,
					_,
					NLhmmaa,
					_,
					1
				]
			],
			timeAxisSplits,
			timeAxisMark
		];
	}
	const [timeIncrsMs, _timeAxisStampsMs, timeAxisSplitsMs, timeAxisMarkMs] = genTimeStuffs(1);
	const [timeIncrsS, _timeAxisStampsS, timeAxisSplitsS, timeAxisMarkS] = genTimeStuffs(.001);
	const binIncrs = genIncrs(2, -53, 53, [1]);
	function timeAxisStamps(stampCfg, fmtDate) {
		return stampCfg.map((s) => s.map((v, i) => i == 0 || i == 8 || v == null ? v : fmtDate(i == 1 || s[8] == 0 ? v : s[1] + v)));
	}
	function timeAxisVals(tzDate, stamps) {
		return (self, splits, axisIdx, foundSpace, foundIncr) => {
			let [, fmt, fmtYear, fmtMonth, fmtDay, fmtHour, fmtMinute, fmtSecond] = stamps.find((s) => foundIncr >= s[0]) || stamps.at(-1);
			let prev;
			return splits.map((split) => {
				if (split == null) return null;
				let date = tzDate(split);
				let stamp = fmtYear && (!prev || getFullYear(date) != getFullYear(prev)) ? fmtYear : fmtMonth && (!prev || getMonth(date) != getMonth(prev)) ? fmtMonth : fmtDay && (!prev || getDate(date) != getDate(prev)) ? fmtDay : fmtHour && (!prev || getHours(date) != getHours(prev)) ? fmtHour : fmtMinute && (!prev || getMinutes(date) != getMinutes(prev)) ? fmtMinute : fmtSecond && (!prev || getSeconds(date) != getSeconds(prev)) ? fmtSecond : fmt;
				prev = date;
				return stamp(date);
			});
		};
	}
	function timeSeriesVal(tzDate, stamp) {
		return (self, val, seriesIdx, dataIdx) => dataIdx == null ? "--" : stamp(tzDate(val));
	}
	function legendStroke(self, seriesIdx) {
		let s = self.series[seriesIdx];
		return s.width ? s.stroke(self, seriesIdx) : s.points.width ? s.points.stroke(self, seriesIdx) : null;
	}
	function legendFill(self, seriesIdx) {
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
			dash: "solid"
		},
		idx: null
	});
	function makeLegendOpts() {
		let opts = makeDetailOpts(true, null);
		opts.live = true;
		opts.side = 2;
		opts.isolate = false;
		return opts;
	}
	function makeTooltipOpts() {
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
		return self.series[si].points.size;
	}
	const moveTuple = [0, 0];
	function cursorMove(self, mouseLeft1, mouseTop1) {
		moveTuple[0] = mouseLeft1;
		moveTuple[1] = mouseTop1;
		return moveTuple;
	}
	function filtBtn0(self, targ, handle, onlyTarg = true) {
		return (e) => {
			e.button == 0 && (!onlyTarg || e.target == targ) && handle(e);
		};
	}
	function filtTarg(self, targ, handle, onlyTarg = true) {
		return (e) => {
			(!onlyTarg || e.target == targ) && handle(e);
		};
	}
	function dragClick(self, e) {
		e.stopPropagation();
		e.stopImmediatePropagation();
	}
	const focusDist = (self, seriesIdx, dataIdx, valPos, curPos) => valPos - curPos;
	let undef;
	const makeCursorOpts = (mode) => ({
		show: true,
		x: true,
		y: true,
		lock: false,
		move: cursorMove,
		points: {
			one: false,
			show: cursorPointShow,
			size: cursorPointSize,
			width: 0,
			stroke: cursorPointStroke,
			fill: cursorPointFill
		},
		bind: {
			mousedown: filtBtn0,
			mouseup: filtBtn0,
			click: filtBtn0,
			dblclick: filtBtn0,
			mousemove: filtTarg,
			mouseleave: filtTarg,
			mouseenter: filtTarg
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
			_y: false
		},
		focus: {
			dist: focusDist,
			prox: -1,
			bias: 0
		},
		hover: {
			skip: [undef],
			prox: null,
			bias: 0
		},
		left: -10,
		top: -10,
		idx: null,
		dataIdx: null,
		idxs: null,
		trackDists: false,
		dists: null,
		sync: undef,
		event: null
	});
	function makeAxisLines(show, size) {
		let lines = {
			show,
			stroke: "rgba(0,0,0,0.07)",
			width: 2
		};
		if (show) lines.filter = retArg1;
		if (size != null) lines.size = size;
		return lines;
	}
	const font = "12px system-ui, -apple-system, \"Segoe UI\", Roboto, \"Helvetica Neue\", Arial, \"Noto Sans\", sans-serif, \"Apple Color Emoji\", \"Segoe UI Emoji\", \"Segoe UI Symbol\", \"Noto Color Emoji\"";
	const lineGap = 1.5;
	const makeAxisOpts = (i) => ({
		show: true,
		dom: true,
		scale: i ? "y" : "x",
		stroke: hexBlack,
		space: i ? 30 : 50,
		nice: {
			dst: true,
			first: false
		},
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
		rotate: 0
	});
	function makeNumAxisVals(format) {
		return (self, splits) => {
			let dec = numDec(splits);
			let fmt = dec > 100 ? fmtNum : format;
			return splits.map((v) => v == null ? "" : fmt(v == 0 ? 0 : v, dec));
		};
	}
	const numAxisVals = makeNumAxisVals(fmtNum);
	function numAxisSplits(self, axisIdx, scaleMin, scaleMax, foundIncr, foundSpace, forceMin) {
		if (forceMin) {
			if (self?.scales[self.axes[axisIdx].scale].distr == 2) {
				scaleMin = max(0, ceil(scaleMin));
				scaleMax = min(scaleMax, self.data[0].length - 1);
			}
			if (foundIncr > 0 && foundIncr == scaleMax - scaleMin) return [scaleMin || 0, scaleMax || 0];
		}
		let splits = [];
		let numDec = incrDec(foundIncr);
		if (forceMin) numDec = max(numDec, exactDec(scaleMin));
		if (numDec > 32) {
			const places = numDec;
			const units = (v) => {
				let [m, e = 0] = String(v).split("e");
				return +`${m}e${+e + places}`;
			};
			let step = units(foundIncr);
			let lo = units(scaleMin);
			let hi = units(scaleMax);
			if (step >= 1 && max(step, abs(lo), abs(hi)) < 1e15) {
				for (let n = forceMin ? lo : round(lo / step) * step; n <= hi + step; n += step) {
					let val = +`${n}e-${places}`;
					if (val >= scaleMin && val <= scaleMax) splits.push(val);
				}
				return splits;
			}
		}
		let first = forceMin ? scaleMin : roundDec(incrRoundUp(scaleMin, foundIncr), numDec);
		if (first < scaleMin) {
			first = roundDec(first + foundIncr, numDec);
			if (first < scaleMin) return [];
		}
		for (let val = first; val <= scaleMax;) {
			splits.push(val || 0);
			if (val == scaleMax) break;
			let next = roundDec(val + foundIncr, numDec);
			if (!(next > val)) return [];
			val = next;
		}
		return splits;
	}
	function logIncr(base, value) {
		return base == 10 ? numIncrs[closestIdx(value, numIncrs)] : value;
	}
	function logAxisSplits(self, axisIdx, scaleMin, scaleMax, foundIncr, foundSpace, forceMin) {
		if (!isFinite$1(scaleMin) || !isFinite$1(scaleMax) || scaleMin <= 0 || scaleMin > scaleMax) return [];
		const splits = [];
		const axis = self.axes[axisIdx];
		const logBase = self.scales[axis.scale].log;
		if (axis._log) {
			const lo = axis._log(scaleMin);
			const hi = incrRoundDn(axis._log(scaleMax), foundIncr);
			for (const exp of numAxisSplits(self, axisIdx, lo, hi, foundIncr, foundSpace)) {
				const val = logBase == 10 && Number.isInteger(exp) ? +`1e${exp}` : pow(logBase, exp);
				const split = clamp(val, scaleMin, scaleMax);
				if (isFinite$1(val) && val > 0 && split > (splits.at(-1) ?? 0)) splits.push(split);
			}
			return splits;
		}
		foundIncr = logIncr(logBase, pow(logBase, floor((logBase == 10 ? log10 : log2)(scaleMin))));
		let split = foundIncr;
		let nextMagIncr = logIncr(logBase, foundIncr * logBase);
		while (split <= scaleMax) {
			if (split >= scaleMin) splits.push(split);
			split = split + foundIncr;
			if (logBase == 10) split = roundDec(split, fixedDec.get(foundIncr));
			if (split >= nextMagIncr) {
				foundIncr = split;
				nextMagIncr = logIncr(logBase, foundIncr * logBase);
			}
		}
		return splits;
	}
	function asinhAxisSplits(self, axisIdx, scaleMin, scaleMax, foundIncr, foundSpace, forceMin) {
		if (!isFinite$1(scaleMin) || !isFinite$1(scaleMax) || scaleMin > scaleMax) return [];
		let linthresh = self.scales[self.axes[axisIdx].scale]._asinh;
		if (scaleMin >= -linthresh && scaleMax <= linthresh) return numAxisSplits(self, axisIdx, scaleMin, scaleMax, foundIncr, foundSpace, forceMin);
		let posSplits = logAxisSplits(self, axisIdx, max(linthresh, scaleMin), scaleMax, foundIncr);
		let zero = scaleMax >= 0 && scaleMin <= 0 ? [0] : [];
		return logAxisSplits(self, axisIdx, max(linthresh, -scaleMax), -scaleMin, foundIncr).reverse().map((v) => -v).concat(zero, posSplits);
	}
	function makeLogAxisValsFilt(base) {
		const logFn = base == 10 ? log10 : log2;
		return (self, splits, axisIdx, foundSpace, foundIncr) => {
			let axis = self.axes[axisIdx];
			let scaleKey = axis.scale;
			let sc = self.scales[scaleKey];
			let asinh = sc.distr == 4;
			let linthresh = asinh ? sc._asinh : 1;
			if (asinh && sc.min >= -linthresh && sc.max <= linthresh) return splits;
			let valToPos = self.valToPos;
			let minSpace = axis._space;
			let digits = null;
			let magSpace = inf;
			if (base == 2) magSpace = abs(valToPos(linthresh, scaleKey) - valToPos(2 * linthresh, scaleKey));
			else {
				let _10 = valToPos(10 * linthresh, scaleKey);
				digits = abs(valToPos(9 * linthresh, scaleKey) - _10) >= minSpace ? null : abs(valToPos(7 * linthresh, scaleKey) - _10) >= minSpace ? "12357" : abs(valToPos(5 * linthresh, scaleKey) - _10) >= minSpace ? "125" : "1";
				if (digits == "1") magSpace = abs(valToPos(linthresh, scaleKey) - _10);
			}
			let keepMod = 1;
			if (magSpace < minSpace) keepMod = ceil(minSpace / magSpace);
			else if (base == 2) return splits;
			let last = splits.length - 1;
			let mag = asinh && keepMod > 1 ? floor(logFn(max(abs(splits[0]), abs(splits[last])))) : null;
			return splits.map((v, i) => {
				if (asinh && v == 0) return v;
				if (keepMod > 1 && (mag == null ? last - i : mag - round(logFn(abs(v)))) % keepMod != 0) return null;
				return digits == null || digits.includes(abs(v).toExponential()[0]) ? v : null;
			});
		};
	}
	const log10AxisValsFilt = makeLogAxisValsFilt(10);
	const log2AxisValsFilt = makeLogAxisValsFilt(2);
	function makeNumSeriesVal(format) {
		return (self, val, seriesIdx, dataIdx) => dataIdx == null ? "--" : val == null ? "" : format(val);
	}
	const numSeriesVal = makeNumSeriesVal(fmtNum);
	function ptDia(width, mult) {
		return roundDec((3 + (width || 1) * 2) * mult, 3);
	}
	function seriesPointsShow(self, si) {
		let { scale, idxs } = self.series[0];
		let xData = self._data[0];
		let maxPts = (self._ptSpan ??= abs(self.valToPos(xData[idxs[0]], scale, true) - self.valToPos(xData[idxs[1]], scale, true))) / (self.series[si].points.space * self.pxRatio);
		return idxs[1] - idxs[0] <= maxPts;
	}
	const makeFacet = (scale) => ({
		scale,
		sorted: 0,
		min: inf,
		max: -1e400
	});
	const gaps = (self, seriesIdx, idx0, idx1, nullGaps) => nullGaps;
	const makeDataSeriesOpts = (points) => ({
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
		minAbs: undef
	});
	function makeXYSeriesOpts(i) {
		if (i == 0) return null;
		let s = makeDataSeriesOpts();
		s.facets = [makeFacet("x"), makeFacet("y")];
		return s;
	}
	function makeSeriesOpts(i) {
		if (i == 0) return {
			show: true,
			scale: "x",
			sorted: 1,
			scan: undef,
			label: undef,
			value: undef,
			min: inf,
			max: -1e400
		};
		let s = makeDataSeriesOpts({ show: seriesPointsShow });
		s.scale = "y";
		s.spanGaps = false;
		s.values = null;
		s.min = inf;
		s.max = -1e400;
		return s;
	}
	function clampScale(self, val, scaleMin, scaleMax, scaleKey) {
		return scaleMin / 10;
	}
	const makeScaleOpts = (isX) => ({
		time: isX && true,
		auto: true,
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
		ori: isX ? 0 : 1
	});
	function rangeYCount(dim, ramp = 1, space = 50) {
		if (dim <= 0 || !isFinite$1(dim)) return 0;
		let target = dim / space;
		return max(1, round(1 + (target + Math.exp(-target / 3) - 1) * ramp));
	}
	const rangeYAuto = Object.freeze({
		zeroIf: rangeZeroIf,
		min: EMPTY_OBJ,
		max: EMPTY_OBJ
	});
	function rangeY(dataMin, dataMax, dim, range, ramp = 1, exactCount, space) {
		range ??= rangeYAuto;
		let cmin = range.min ?? EMPTY_OBJ;
		let cmax = range.max ?? EMPTY_OBJ;
		let hardMin = cmin.hard ?? -1e400;
		let hardMax = cmax.hard ?? 1e400;
		let count = rangeYCount(dim, ramp, space);
		if (!Number.isSafeInteger(count) || !count || !isFinite$1(dataMin) || !isFinite$1(dataMax) || max(dataMin, hardMin) > min(dataMax, hardMax)) return null;
		let rawSpan = dataMax - dataMin;
		let [minAnchor, maxAnchor] = rangeAnchors(dataMin, dataMax, cmin.soft, cmax.soft, range.zeroIf ?? .1);
		if (dataMin == dataMax) {
			if (dataMin != 0) {
				dataMin -= abs(dataMin);
				dataMax += abs(dataMax);
			} else if (maxAnchor == 0 && minAnchor == null || hardMax == 0) {
				dataMin = -100;
				if (cmin.soft != 0) minAnchor = null;
			} else dataMax = 100;
		}
		let span = dataMax - dataMin;
		let requiredMin = max(minAnchor ?? dataMin - rawSpan * (cmin.pad ?? 0), hardMin);
		let requiredMax = min(maxAnchor ?? dataMax + rawSpan * (cmax.pad ?? 0), hardMax);
		let requiredSpan = requiredMax - requiredMin;
		if (!isFinite$1(span) || !isFinite$1(requiredSpan)) return null;
		let approximate = !exactCount && count > 1;
		let auto = approximate && space == null && hardMin == -1e400 && hardMax == 1e400 && !minAnchor && !maxAnchor;
		let compact = auto && count <= 4;
		let tight = compact || count == 1;
		let capacity = dim * ramp / 30;
		if (compact) count = clamp(floor(capacity * 1.25), count, 4);
		let searchCount = compact && capacity >= 2 ? 4 : max(2, count);
		let target = requiredSpan / searchCount;
		let i = closestIdx(target, numIncrs);
		if (!compact && i > 0 && numIncrs[i] >= target) i--;
		let end;
		let requiredMagnitude = max(abs(requiredMin), abs(requiredMax));
		let best = null;
		for (; i < (end ?? numIncrs.length); i++) {
			let slot = i % 4;
			let incr = numIncrs[i];
			let dec = isInt(incr) ? 0 : fixedDec.get(incr);
			let tickSpan = count * incr;
			let magnitude = requiredMagnitude + tickSpan;
			let scale = dec > 22 ? 10 ** dec : pow10(dec);
			let limit = dec ? 1e15 : 2 ** 53;
			if (dec > 32 || magnitude / incr >= 1e15 || magnitude * scale >= limit) continue;
			let lo, hi;
			if (!dec) {
				lo = floor(requiredMin / incr) * incr;
				hi = ceil(requiredMax / incr) * incr;
			} else {
				lo = roundDec(round(requiredMin / incr) * incr, dec);
				hi = roundDec(round(requiredMax / incr) * incr, dec);
			}
			if (minAnchor != null && lo != requiredMin || maxAnchor != null && hi != requiredMax) continue;
			let foundCount = count;
			if (!approximate && minAnchor != null) {
				hi = roundDec(lo + tickSpan, dec);
				if (maxAnchor != null && hi != requiredMax) continue;
			} else if (!approximate && maxAnchor != null) lo = roundDec(hi - tickSpan, dec);
			else {
				if (lo > requiredMin) lo = roundDec(lo - incr, dec);
				if (hi < requiredMax) hi = roundDec(hi + incr, dec);
				let used = round((hi - lo) / incr);
				if (approximate) {
					if (compact && used <= searchCount && used > capacity && used % 2 == 0 && slot != 1 && (lo >= 0 || hi <= 0 || round(lo / incr) % 2 == 0)) {
						used /= 2;
						incr *= 2;
					}
					if (compact && used > count && (used > capacity || used != 5 || slot != 3 || round(lo / incr) % used != 0)) continue;
					foundCount = used;
				} else if (used > count) {
					if (count > 1 || used > searchCount && incr < span) continue;
				} else {
					let minLo = roundDec(hi - tickSpan, dec);
					let maxLo = lo;
					if (isFinite$1(hardMin)) minLo = max(minLo, incrRoundUp(hardMin, incr));
					if (isFinite$1(hardMax)) maxLo = min(maxLo, incrRoundDn(hardMax - tickSpan, incr));
					if (requiredMin >= 0) minLo = max(0, minLo);
					if (requiredMax <= 0) maxLo = min(-tickSpan, maxLo);
					if (minLo > maxLo) continue;
					lo = clamp(roundDec(lo - floor((count - used) / 2) * incr, dec), minLo, maxLo);
					hi = roundDec(lo + tickSpan, dec);
				}
			}
			if (max(-lo, hi) * scale < limit && lo >= hardMin && hi <= hardMax && lo <= requiredMin && hi >= requiredMax && hi > lo) {
				if (!best || !end && abs(foundCount - count) <= best.count - count || (tight ? hi - lo < best.max - best.min : auto && incr < 2 * best.incr && foundCount * 1.25 <= best.count - 1)) best = {
					min: lo || 0,
					max: hi || 0,
					incr: !auto && foundCount == 1 ? hi - lo : incr,
					count: foundCount
				};
				if (compact || foundCount <= count) {
					if (tight ? slot >= 2 : !auto || slot != 1) break;
					if (slot == 0) i++;
					end = i + 2;
				}
			}
		}
		return best;
	}
	function createKeyedList(parent, getKey, mount, before = null) {
		const records = /* @__PURE__ */ new Map();
		let ordered = [];
		let next = [];
		function update(entries) {
			let stable = entries.length == ordered.length;
			for (let i = 0; i < entries.length; i++) {
				const entry = entries[i];
				const key = getKey(entry);
				let record = ordered[i];
				if (record == null || record.key !== key) {
					stable = false;
					record = records.get(key);
					if (record === void 0) {
						record = {
							key,
							instance: mount(entry)
						};
						records.set(key, record);
					}
					record.index = i;
				}
				next[i] = record;
				record.instance.update(entry);
			}
			if (stable) return;
			next.length = entries.length;
			for (let i = 0; i < ordered.length; i++) {
				const record = ordered[i];
				if (next[record.index] !== record) {
					records.delete(record.key);
					const { instance } = record;
					const { node } = instance;
					instance.destroy();
					if (node.parentNode === parent) parent.removeChild(node);
				}
				ordered[i] = null;
			}
			let anchor = before;
			for (let i = next.length - 1; i >= 0; i--) {
				const node = next[i].instance.node;
				const attached = node.parentNode === parent;
				if (!attached || node.nextSibling !== anchor) {
					if (attached && node.isConnected && typeof parent.moveBefore === "function") parent.moveBefore(node, anchor);
					else parent.insertBefore(node, anchor);
				}
				anchor = node;
			}
			const previous = ordered;
			ordered = next;
			next = previous;
		}
		return {
			update,
			destroy: () => update([])
		};
	}
	const UPLOT = "uplot";
	const ORI_HZ = "u-hz";
	const ORI_VT = "u-vt";
	const TITLE = "u-title";
	const WRAP = "u-wrap";
	const UNDER = "u-under";
	const OVER = "u-over";
	const AXIS = "u-axis";
	const OFF = "u-off";
	const SELECT = "u-select";
	const CURSOR_PT = "u-cursor-pt";
	const LEGEND_EXCLUDE = "u-excl";
	const LEGEND_SIDES = [
		"u-top",
		"u-rgt",
		"u-btm",
		"u-lft"
	];
	const LEGEND_LIVE = "u-live";
	const LEGEND_INLINE = "u-inline";
	const LEGEND_TABLE = "u-table";
	const LEGEND_SERIES = "u-series";
	const LEGEND_MARKER = "u-marker";
	const LEGEND_LABEL = "u-label";
	const LEGEND_VALUE = "u-value";
	function textValue(value) {
		return value == null || value === false ? "" : String(value);
	}
	function setText(node, text) {
		const child = node.firstChild;
		if (child != null) child.nodeValue = text;
		else node.textContent = text;
	}
	function createValueCells(row, keys, timeHeader = false) {
		const nodes = keys.map(() => {
			if (!timeHeader) return placeTag("td", LEGEND_VALUE, row);
			const cell = placeTag("th", null, row);
			cell.colSpan = 2;
			return cell;
		});
		const previous = Array(keys.length).fill("");
		return (values) => {
			for (let i = 0; i < keys.length; i++) {
				const text = textValue(values == null ? "--" : values[keys[i]]);
				if (text !== previous[i]) {
					setText(nodes[i], text);
					previous[i] = text;
				}
			}
		};
	}
	function createLegendTemplate(self, opts, keys, multi) {
		const { legend, cursorFocus, bind, emit } = opts;
		const markers = legend.markers;
		const tooltip = opts.tooltip;
		let inline, tableClasses;
		const baseClass = tooltip ? "u-tooltip" : "u-legend " + LEGEND_SIDES[opts.side ?? legend.side ?? 2];
		const rowMeta = /* @__PURE__ */ new WeakMap();
		const node = placeTag("table", "u-detail " + baseClass);
		const body = placeTag("tbody", null, node);
		let head, updateTime, xRow;
		function setColumns(nextKeys, nextMulti) {
			keys = nextKeys;
			multi = nextMulti;
			inline = !(legend.asTable ?? (tooltip || multi));
			const transpose = !inline && legend.transpose;
			head?.remove();
			xRow?.destroy();
			xRow?.node.remove();
			const showX = !multi && legend.live && opts.mode != 2;
			const timeHeader = showX && (tooltip || transpose) && !inline && self.scales[opts.series[0].scale].time;
			xRow = showX && !timeHeader ? createRow(0) : null;
			if (xRow) body.appendChild(xRow.node);
			updateTime = null;
			head = timeHeader || multi ? placeTag("thead") : null;
			if (head) {
				const row = placeTag("tr", null, head);
				if (timeHeader) updateTime = createValueCells(row, keys, true);
				else {
					placeTag("th", null, row);
					for (let key of keys) placeTag("th", LEGEND_LABEL, row).textContent = key;
				}
				node.insertBefore(head, body);
			}
			node.style.gridTemplateRows = transpose ? `repeat(${keys.length + 1 + (updateTime != null)}, auto)` : "";
			if (tableClasses) node.classList.remove(...tableClasses);
			tableClasses = [inline ? LEGEND_INLINE : LEGEND_TABLE];
			if (inline && (legend.live || keys.length > 0)) tableClasses.push(LEGEND_LIVE);
			if (transpose) {
				tableClasses.push("u-transpose");
				if (updateTime) tableClasses.push("u-time");
			}
			node.classList.add(...tableClasses);
		}
		setColumns(keys, multi);
		let values = [];
		let focused = null;
		function bindEvent(el, type, series, bindType = type, onlyTarget = false) {
			const listener = bind[bindType](self, el, (e) => emit(type, series, e), onlyTarget);
			if (listener) on(bindType, el, listener);
			return listener;
		}
		let leave = !tooltip && cursorFocus ? bindEvent(node, "leave", null, mouseleave, true) : null;
		function prepare(series, index) {
			let state = rowMeta.get(series);
			if (state == null) {
				let border = null, background = null, color = null;
				if (index > 0) {
					if (markers.show) {
						const width = markers.width(self, index);
						if (width) border = width + "px " + markers.dash(self, index) + " " + markers.stroke(self, index);
						background = markers.fill(self, index);
					} else color = series.width > 0 ? markers.stroke(self, index) : markers.fill(self, index);
				}
				const label = series.label;
				state = {
					label: label?.nodeType === 1 ? tooltip ? label.cloneNode(true) : label : textValue(label),
					border,
					background,
					color
				};
				rowMeta.set(series, state);
			}
			return state;
		}
		function createRow(index) {
			const series = opts.series[index];
			const { label: content, border, background, color } = prepare(series, index);
			const row = placeTag("tr");
			const spanTime = !inline && !multi && index == 0 && self.scales[series.scale].time;
			let header, label;
			if (!spanTime) {
				header = placeTag("th", null, row);
				if (markers.show) {
					const marker = placeDiv(LEGEND_MARKER, header);
					if (border != null) marker.style.border = border;
					if (background != null) marker.style.background = background;
				}
				label = placeDiv(LEGEND_LABEL, header);
				if (color != null) label.style.color = color;
				if (content !== "") label.append(content);
			}
			const updateValues = createValueCells(row, keys);
			if (spanTime) row.firstChild.colSpan = 2;
			let click, focus;
			if (!tooltip && index > 0) {
				click = bindEvent(header, "click", series);
				if (cursorFocus) focus = bindEvent(header, "focus", series, mouseenter);
			}
			const cls = series.class;
			const rowClass = LEGEND_SERIES + (cls ? " " + cls : "");
			let prevShow, prevFocus;
			return {
				node: row,
				update(index) {
					const show = series.show;
					const isFocused = index > 0 && series == focused;
					if (show !== prevShow || isFocused !== prevFocus) {
						row.className = rowClass + (show ? "" : " " + OFF) + (isFocused ? " u-focus" : "");
						prevShow = show;
						prevFocus = isFocused;
					}
					updateValues(values[index]);
				},
				destroy() {
					if (click) off("click", header, click);
					if (focus) off(mouseenter, header, focus);
					if (label && content.parentNode === label) label.removeChild(content);
				}
			};
		}
		return {
			node,
			body,
			createRow,
			setColumns,
			update(data, focusedSeries) {
				values = data;
				focused = focusedSeries;
				updateTime?.(data[0]);
				xRow?.update(0);
			},
			destroy() {
				xRow?.destroy();
				if (leave) off(mouseleave, node, leave);
				leave = null;
			}
		};
	}
	function columnKeys(columns) {
		return columns ? Object.keys(columns) : [];
	}
	function createLegend(self, parent, opts) {
		const { series, legend } = opts;
		let keys = columnKeys(opts.columns);
		let multi = opts.multi;
		let template, rows;
		return {
			setColumns(columns, nextMulti) {
				const nextKeys = columnKeys(columns);
				if (multi === nextMulti && keys.length === nextKeys.length && keys.every((key, i) => key === nextKeys[i])) return;
				keys = nextKeys;
				multi = nextMulti;
				rows?.destroy();
				template?.setColumns(keys, multi);
			},
			render(data, focus) {
				const mount = template == null;
				if (mount) {
					template = createLegendTemplate(self, opts, keys, multi);
					rows = createKeyedList(template.body, (index) => series[index], template.createRow);
				}
				template.update(data, focus);
				rows.update(legend.order);
				if (mount) {
					parent.appendChild(template.node);
					legend.mount(self, template.node);
				}
			},
			destroy() {
				rows?.destroy();
				template?.destroy();
				template?.node.remove();
				rows = template = null;
			}
		};
	}
	function createTooltip(self, win, activeGroup, cachedRect) {
		const shared = self.tooltips.length > 1;
		const parent = shared ? placeDiv("u-tooltips", self.over) : self.over;
		let node, table;
		let width = 0, height = 0;
		function hasAnchor(group) {
			return group?.el && group.opts.order.length > 0 && self.cursor.left >= 0 && self.cursor.top >= 0;
		}
		function update(rect = cachedRect()) {
			if (node == null) return;
			const group = activeGroup();
			let display = "none";
			if (hasAnchor(group)) {
				if (rect == null) return self.syncRect();
				const { left, top } = self.cursor;
				const x = rect.left + left;
				const y = rect.top + top;
				if (left <= rect.width && top <= rect.height && x >= 0 && y >= 0) {
					const { clientWidth, clientHeight } = win.document.documentElement;
					if (x <= clientWidth && y <= clientHeight) {
						const { gap } = group.opts;
						display = "";
						const tx = x + width + gap > clientWidth ? x - width - gap : x + gap;
						const ty = y + height + gap > clientHeight ? y - height - gap : y + gap;
						node.style.transform = `translate(${tx}px, ${ty}px)`;
					}
				}
			}
			if (shared && table != group?.el) {
				if (table) table.style.display = "none";
				table = group?.el;
				if (table) table.style.display = "";
			}
			node.style.display = display;
		}
		const observer = new win.ResizeObserver(([entry]) => {
			const { inlineSize, blockSize } = entry.borderBoxSize[0];
			if (inlineSize > 0 && blockSize > 0) {
				width = inlineSize;
				height = blockSize;
				update();
			}
		});
		return {
			parent,
			hasAnchor: () => hasAnchor(activeGroup()),
			mount(group, el) {
				group.el = el;
				if (shared) el.style.display = "none";
				if (node == null) {
					node = shared ? parent : el;
					observer.observe(node, { box: "border-box" });
				}
				update();
				group.opts.mount(self, el);
			},
			update,
			destroy() {
				observer.disconnect();
				if (shared) parent.remove();
				node = table = null;
			}
		};
	}
	const measureContexts = /* @__PURE__ */ new Map();
	function measureContext(font) {
		let ctx = measureContexts.get(font);
		if (ctx == null) {
			let canvas = typeof OffscreenCanvas != "undefined" ? new OffscreenCanvas(1, 1) : document.createElement("canvas");
			canvas.width = canvas.height = 1;
			ctx = canvas.getContext("2d");
			ctx.font = font;
			if (measureContexts.size == 16) measureContexts.delete(measureContexts.keys().next().value);
			measureContexts.set(font, ctx);
		}
		return ctx;
	}
	function textWidth(ctx, text) {
		if (text.indexOf("\n") == -1) return ctx.measureText(text).width;
		let width = 0;
		for (let line of text.split("\n")) width = max(width, ctx.measureText(line).width);
		return width;
	}
	function measureAxisLabels(axis, pxRatio) {
		let prev = axis._prevValues;
		if (axis._valueWidths && !prev) return;
		let values = axis._values;
		let widths = axis._valueWidths ??= [];
		let alt = axis.emph?.show && axis.emph.font;
		let byValue, baseCtx, emphCtx;
		for (let i = 0; i < values.length; i++) {
			let value = values[i];
			if (prev && !alt) {
				if (value === prev[i]) continue;
				if (!byValue) {
					byValue = /* @__PURE__ */ new Map();
					for (let j = 0; j < widths.length; j++) byValue.set(prev[j], widths[j]);
				}
			}
			let width = value == null ? 0 : byValue?.get(value);
			if (width == null) width = textWidth(alt && axis._emphs?.[i] ? emphCtx ??= measureContext(alt[0]) : baseCtx ??= measureContext(axis.font[0]), "" + value) / pxRatio;
			widths[i] = width;
		}
		widths.length = values.length;
		axis._prevValues = null;
	}
	function rotation(rotate, trig) {
		let value = trig(-rotate * PI / 180);
		return rotate % 90 == 0 ? round(value) : value;
	}
	function labelHeight(axis, height) {
		let lines = -1;
		for (let value of axis._values) if (value != null) {
			if (axis.side == 0) return height;
			let text = "" + value;
			let count = 0;
			for (let pos = text.indexOf("\n"); pos != -1; pos = text.indexOf("\n", pos + 1)) count++;
			lines = max(lines, count);
		}
		return lines < 0 ? 0 : height + lines * height * axis.lineGap;
	}
	function axisSize(self, values, axisIdx) {
		let { pxRatio } = self;
		let axis = self.axes[axisIdx];
		let rotate = axis._rotate || 0;
		let vertical = axis.side % 2 == 1;
		let height = axis.font[1] / pxRatio;
		let extent = 0;
		if (vertical || rotate != 0) {
			measureAxisLabels(axis, pxRatio);
			let widths = axis._valueWidths;
			let width = -1;
			for (let i = 0; i < widths.length; i++) if (values[i] != null) width = max(width, widths[i]);
			if (width >= 0) extent = vertical ? width : width * abs(rotation(rotate, sin)) + height / 2 * rotation(rotate, cos);
		} else extent = labelHeight(axis, height);
		return (axis.ticks.show ? axis.ticks.size : 0) + axis.gap + extent;
	}
	function axisOverflow(axis, scale, pxRatio, minWidth, leftBase, rightBase, padding) {
		let { _values, _valueWidths, _splits } = axis;
		let rotate = axis._rotate || 0;
		let cosine = rotation(rotate, cos);
		let leftFactor = rotate == 0 ? .5 : rotate > 0 ? cosine : 0;
		let rightFactor = rotate == 0 ? .5 : rotate < 0 ? cosine : 0;
		let heightExtent = axis.font[1] / pxRatio / 2 * abs(rotation(rotate, sin));
		for (let i = 0; i < _valueWidths.length; i++) {
			if (_values[i] == null) continue;
			let fraction = minWidth > 0 ? scale.valToPct(_splits[i]) : 0;
			if (scale.dir == -1) fraction = 1 - fraction;
			let width = _valueWidths[i];
			padding[3] = max(padding[3], leftBase + width * leftFactor + heightExtent - fraction * minWidth);
			padding[1] = max(padding[1], rightBase + width * rightFactor + heightExtent - (1 - fraction) * minWidth);
		}
	}
	function autoPad(self, padding, leftSize, rightSize, leftMax, rightMax) {
		let { axes, scales, pxRatio, _padding } = self;
		let leftMin = padding[3];
		let rightMin = padding[1];
		let leftBase = leftMin - leftSize;
		let rightBase = rightMin - rightSize;
		for (let axis of axes) if (axis._show && axis.side % 2 == 0) {
			measureAxisLabels(axis, pxRatio);
			axisOverflow(axis, scales[axis.scale], pxRatio, 0, leftBase, rightBase, padding);
		}
		let minWidth = max(0, self.width - leftSize - rightSize - ceil(padding[3]) - ceil(padding[1]));
		padding[3] = leftMin;
		padding[1] = rightMin;
		for (let axis of axes) if (axis._show && axis.side % 2 == 0) axisOverflow(axis, scales[axis.scale], pxRatio, minWidth, leftBase, rightBase, padding);
		_padding[3] = clamp(ceil(padding[3]), leftMin, leftMax);
		_padding[1] = clamp(ceil(padding[1]), rightMin, rightMax);
	}
	function resolvePadding(self, leftSize, rightSize) {
		let { padding, _padding } = self;
		let left = padding[3];
		let right = padding[1];
		let leftMax = isArr(left) ? left[1] : _padding[3];
		let rightMax = isArr(right) ? right[1] : _padding[1];
		if (leftMax > _padding[3] || rightMax > _padding[1]) autoPad(self, _padding.slice(), leftSize, rightSize, leftMax, rightMax);
	}
	const syncs = Object.create(null);
	function _sync(key) {
		let s = key != null && syncs[key];
		if (!s) {
			s = {
				key,
				plots: [],
				sub(plot) {
					s.plots.push(plot);
				},
				unsub(plot) {
					s.plots = s.plots.filter((c) => c != plot);
				},
				pub(type, self, x, y, w, h, i) {
					for (let j = 0; j < s.plots.length; j++) s.plots[j] != self && s.plots[j].pub(type, self, x, y, w, h, i);
				}
			};
			if (key != null) syncs[key] = s;
		}
		return s;
	}
	function orient(u, seriesIdx, cb) {
		const mode = u.mode;
		const series = u.series[seriesIdx];
		const data = mode == 2 ? u._data[seriesIdx] : u._data;
		const scales = u.scales;
		const bbox = u.bbox;
		let dx = data[0], dy = mode == 2 ? data[1] : data[seriesIdx], sx = mode == 2 ? scales[series.facets[0].scale] : scales[u.series[0].scale], sy = mode == 2 ? scales[series.facets[1].scale] : scales[series.scale], l = bbox.left, t = bbox.top, w = bbox.width, h = bbox.height, H = u.valToPosH, V = u.valToPosV;
		return sx.ori == 0 ? cb(series, dx, dy, sx, sy, H, V, l, t, w, h, moveToH, lineToH, rectH, arcH, bezierCurveToH) : cb(series, dx, dy, sx, sy, V, H, t, l, h, w, moveToV, lineToV, rectV, arcV, bezierCurveToV);
	}
	function seriesFillTo(self, seriesIdx, dataMin, dataMax, bandFillDir) {
		let mode = self.mode;
		let series = self.series[seriesIdx];
		let scaleKey = mode == 2 ? series.facets[1].scale : series.scale;
		let scale = self.scales[scaleKey];
		return bandFillDir == -1 ? scale.min : bandFillDir == 1 ? scale.max : scale.distr == 3 ? scale.dir == 1 ? scale.min : scale.max : 0;
	}
	function clipGaps(gaps, ori, plotLft, plotTop, plotWid, plotHgt) {
		let clip = null;
		if (gaps.length) {
			clip = new Path2D();
			const rect = ori == 0 ? rectH : rectV;
			let prevGapEnd = plotLft;
			for (let i = 0; i < gaps.length; i++) {
				let g = gaps[i];
				if (g[1] > g[0]) {
					let w = g[0] - prevGapEnd;
					w > 0 && rect(clip, prevGapEnd, plotTop, w, plotTop + plotHgt);
					prevGapEnd = g[1];
				}
			}
			let w = plotLft + plotWid - prevGapEnd;
			let maxStrokeWidth = 10;
			w > 0 && rect(clip, prevGapEnd, plotTop - maxStrokeWidth / 2, w, plotTop + plotHgt + maxStrokeWidth);
		}
		return clip;
	}
	function addGap(gaps, fromX, toX) {
		let prevGap = gaps[gaps.length - 1];
		if (prevGap && prevGap[0] == fromX) prevGap[1] = toX;
		else gaps.push([fromX, toX]);
	}
	function fillPath({ u, si, series, paths, x0, x1, corners }, pixelForY, moveTo, lineTo) {
		let fill = paths.stroke;
		if (fill != null && series.stroke === retNull && !series._bandClip) paths.stroke = null;
		else fill = new Path2D(fill);
		paths.fill = fill;
		let base = paths._base = pixelForY(series.fillTo(u, si, series.min, series.max, series._bandFill ?? 0));
		lineTo(fill, x1, base);
		lineTo(fill, x0, base);
		if (corners) for (let j = 0; j < corners.length; j += 4) {
			moveTo(fill, corners[j], corners[j + 1]);
			lineTo(fill, corners[j + 2], corners[j + 3]);
			lineTo(fill, corners[j + 2], base);
			lineTo(fill, corners[j], base);
		}
	}
	function refineGaps({ u, si, series, paths, idx0, idx1 }, gaps) {
		const refined = paths.gaps = series.gaps(u, si, idx0, idx1, gaps);
		if (refined !== gaps && paths._isolated) {
			let same = refined.length == gaps.length;
			for (let i = 0; same && i < gaps.length; i++) same = refined[i][0] == gaps[i][0] && refined[i][1] == gaps[i][1];
			if (!same) paths._isolated = null;
		}
	}
	function lineBuilder(opts, draw) {
		return (u, si, idx0, idx1) => {
			return orient(u, si, (series, xs, ys, sx, sy, valToPosX, valToPosY, xOff, yOff, xDim, yDim, moveTo, lineTo, rect, arc, bezierCurveTo) => {
				idx0 = firstValidIdx(ys, idx0, idx1);
				if (idx0 == -1) return null;
				idx1 = lastValidIdx(ys, idx0, idx1);
				const pxRound = series.pxRound;
				const align = opts?.alignGaps ?? series.alignGaps ?? 0;
				const pixelForX = (val) => pxRound(valToPosX(val, sx, xDim, xOff));
				const pixelForY = (val) => pxRound(valToPosY(val, sy, yDim, yOff));
				const dir = sx.dir * (sx.ori == 0 ? 1 : -1);
				const first = dir == 1 ? idx0 : idx1;
				const last = dir == 1 ? idx1 : idx0;
				const paths = {
					stroke: null,
					fill: null,
					clip: null,
					band: null,
					gaps: null,
					flags: 1,
					_isolated: idx0 == idx1 ? [idx0] : align == 0 ? EMPTY_ARR : null
				};
				const filled = series._bandFill || series.fill !== retNull;
				const line = {
					u,
					si,
					series,
					paths,
					filled,
					xs,
					ys,
					idx0,
					idx1,
					first,
					last,
					dir,
					align,
					sx,
					xDim,
					xOff
				};
				const splitAtGaps = draw(line, pixelForX, pixelForY, moveTo, lineTo, bezierCurveTo);
				if (!series.spanGaps) {
					if (paths.gaps == null) refineGaps(line, EMPTY_ARR);
					if (!splitAtGaps) paths.clip = clipGaps(paths.gaps, sx.ori, xOff, yOff, xDim, yDim);
				}
				if (filled) fillPath(line, pixelForY, moveTo, lineTo);
				const clipDir = series._bandClip;
				if (clipDir) {
					const x0 = pixelForX(xs[first]);
					const y0 = pixelForY(ys[first]);
					const x1 = pixelForX(xs[last]);
					function clipTo(limit) {
						let y = pixelForY(limit);
						let clip = new Path2D(paths.stroke);
						lineTo(clip, x1, y);
						lineTo(clip, x0, y);
						lineTo(clip, x0, y0);
						return clip;
					}
					paths.band = clipDir == 3 ? [clipTo(sy.min), clipTo(sy.max)] : clipTo(clipDir == 2 ? sy.max : sy.min);
				}
				return paths;
			});
		};
	}
	function resolveGaps(line, pixelForX, start, startOffset, endOffset) {
		const { u, series, paths, xs, ys, first, last, dir, align } = line;
		const gaps = [];
		let joined = false;
		let run = first;
		const stop = last + dir;
		let isolated;
		for (;;) {
			let i = start;
			while (i != stop && ys[i] !== null) i += dir;
			const before = i - dir;
			if (before == run && ys[run] != null && paths._isolated) (isolated ??= paths._isolated = []).push(run);
			if (i == stop) break;
			let fr = i, next;
			while ((next = ys[i + dir]) === null) i += dir;
			start = run = i + dir;
			let frPx = pixelForX(xs[align <= 0 ? before : fr]);
			let toPx = pixelForX(xs[align >= 0 ? run : i]);
			if (toPx >= frPx) {
				if (startOffset != null) {
					frPx += startOffset;
					toPx += endOffset;
				}
				gaps.push([frPx, toPx]);
			}
			if (next === void 0 || ys[before] === void 0) joined = true;
		}
		refineGaps(line, gaps);
		return u.mode == 1 && paths._isolated != null && !series._bandFill && !series._bandClip && !joined;
	}
	function pxOffset(width, pxAlign) {
		let offset = width % 2 / 2;
		return pxAlign == 1 && offset > 0 ? offset : 0;
	}
	function pxRoundGen(pxAlign) {
		return pxAlign == 0 ? retArg0 : pxAlign == 1 ? round : (v) => incrRound(v, pxAlign);
	}
	function rect(ori) {
		return (p, x, y, w, h, endRad = 0, baseRad = 0) => {
			if (endRad == 0 && baseRad == 0) {
				if (ori == 0) p.rect(x, y, w, h);
				else p.rect(y, x, h, w);
			} else {
				let limit = min(w, h) / 2;
				endRad = min(endRad, limit);
				baseRad = min(baseRad, limit);
				if (ori == 0) p.roundRect(x, y, w, h, [
					endRad,
					endRad,
					baseRad,
					baseRad
				]);
				else p.roundRect(y, x + w, h, -w, [
					endRad,
					baseRad,
					baseRad,
					endRad
				]);
			}
		};
	}
	const moveToH = (p, x, y) => {
		p.moveTo(x, y);
	};
	const moveToV = (p, y, x) => {
		p.moveTo(x, y);
	};
	const lineToH = (p, x, y) => {
		p.lineTo(x, y);
	};
	const lineToV = (p, y, x) => {
		p.lineTo(x, y);
	};
	const rectH = rect(0);
	const rectV = rect(1);
	const arcH = (p, x, y, r, startAngle, endAngle) => {
		p.arc(x, y, r, startAngle, endAngle);
	};
	const arcV = (p, y, x, r, startAngle, endAngle) => {
		p.arc(x, y, r, startAngle, endAngle);
	};
	const bezierCurveToH = (p, bp1x, bp1y, bp2x, bp2y, p2x, p2y) => {
		p.bezierCurveTo(bp1x, bp1y, bp2x, bp2y, p2x, p2y);
	};
	const bezierCurveToV = (p, bp1y, bp1x, bp2y, bp2x, p2y, p2x) => {
		p.bezierCurveTo(bp1x, bp1y, bp2x, bp2y, p2x, p2y);
	};
	function arrayValue(values, i) {
		return values[i];
	}
	function discreteValue(values, i) {
		return values[0][values[1][i]];
	}
	function dispReader(kind) {
		return kind == 1 ? retArg0 : kind == 2 ? discreteValue : arrayValue;
	}
	function cacheDisp(u, seriesIdx, facet, prepare) {
		const caches = u._disp ??= [];
		const cache = caches[seriesIdx] ??= /* @__PURE__ */ new WeakMap();
		let value = cache.get(facet);
		if (value == null) {
			const data = u.mode == 2 ? u.data[seriesIdx] : u.data;
			value = facet.values(u, seriesIdx, 0, data[0].length - 1);
			if (prepare != null) value = prepare(value);
			cache.set(facet, value);
		}
		return value;
	}
	function unaryColor(color) {
		return [[color], 0];
	}
	function indexColors(colors) {
		const palette = [null];
		const indices = new Uint32Array(colors.length);
		const unique = /* @__PURE__ */ new Map();
		for (let i = 0; i < colors.length; i++) {
			const color = colors[i];
			if (color != null) {
				let idx = unique.get(color);
				if (idx == null) {
					idx = palette.length;
					unique.set(color, idx);
					palette.push(color);
				}
				indices[i] = idx;
			}
		}
		return [palette, indices];
	}
	function cacheColors(u, seriesIdx, facet) {
		return facet == null ? null : cacheDisp(u, seriesIdx, facet, facet.kind == 1 ? unaryColor : facet.kind == 2 ? null : indexColors);
	}
	function colorIndex(colors, i) {
		return colors[1] === 0 ? 0 : colors[1][i];
	}
	function colorAt(colors, i, fallback) {
		return colors == null ? fallback : colors[0][colorIndex(colors, i)];
	}
	function colorPaths(u, seriesIdx, disp, fillStyle, strokeStyle, stroke = true) {
		const fills = cacheColors(u, seriesIdx, disp.fill);
		const strokes = stroke || fills == null ? cacheColors(u, seriesIdx, disp.stroke) : null;
		const primary = fills ?? strokes ?? unaryColor(fillStyle);
		const groups = /* @__PURE__ */ new Map();
		const byIndex = [];
		primary[0].forEach((color) => groups.set(color ?? null, null));
		return {
			groups,
			group(i) {
				const idx = colorIndex(primary, i);
				let group = byIndex[idx];
				if (group == null) {
					const color = primary[0][idx] ?? null;
					group = groups.get(color);
					if (group == null) {
						const fill = fills == null ? fillStyle : color;
						const outline = stroke ? colorAt(strokes, i, strokeStyle) : null;
						group = {
							fill,
							stroke: outline,
							path: fill == null && outline == null ? null : new Path2D()
						};
						groups.set(color, group);
					}
					byIndex[idx] = group;
				}
				return group;
			}
		};
	}
	function paintPaths(groups, channel) {
		const paths = /* @__PURE__ */ new Map();
		groups.forEach((group) => {
			if (group?.[channel] != null) {
				const color = group[channel];
				const prev = paths.get(color);
				if (prev == null) paths.set(color, group.path);
				else if (isArr(prev)) prev.push(group.path);
				else paths.set(color, [prev, group.path]);
			}
		});
		return paths;
	}
	function circle(path, x, y, rad) {
		path.moveTo(x + rad, y);
		path.arc(x, y, rad, 0, PI * 2);
	}
	function square(path, x, y, rad) {
		path.rect(x - rad, y - rad, rad * 2, rad * 2);
	}
	function points(opts) {
		opts = opts || EMPTY_OBJ;
		const disp = opts.disp;
		const batch = opts.batch ?? disp == null;
		const singlePath = batch && disp == null;
		const each = opts.each;
		const build = (u, seriesIdx, idx0, idx1, filtIdxs) => {
			let { pxRatio } = u;
			return orient(u, seriesIdx, (series, dataX, dataY, scaleX, scaleY, valToPosX, valToPosY, xOff, yOff, xDim, yDim) => {
				let { pxRound, points } = series;
				const horizontal = scaleX.ori == 0;
				const drawShape = points.shape == 2 ? square : circle;
				const width = roundDec(points.width * pxRatio, 3);
				const sizeFacet = disp?.size;
				const sizes = sizeFacet == null ? null : cacheDisp(u, seriesIdx, sizeFacet);
				const fills = batch ? null : cacheColors(u, seriesIdx, disp?.fill);
				const strokes = batch || width <= 0 ? null : cacheColors(u, seriesIdx, disp?.stroke);
				const sizeValue = dispReader(sizeFacet?.kind);
				const sizeScale = sizeFacet?.scale == null ? null : u.scales[sizeFacet.scale];
				const sizeRange = sizeScale == null ? null : sizeFacet.range;
				if (sizeScale != null && (sizeScale.min == null || sizeScale.max == null)) return null;
				const sizeSpan = sizeRange == null ? 0 : sizeRange[1] - sizeRange[0];
				const cullPad = sizeRange == null ? 0 : sizeRange[1] * pxRatio / 2;
				const defaultRad = (points.size - points.width) / 2 * pxRatio;
				const clipPad = sizes != null ? 0 : disp == null ? roundDec(defaultRad * 2, 3) : points.size * pxRatio / 2;
				let fill = singlePath ? new Path2D() : null;
				let clip = new Path2D();
				let { left: lft, top, width: wid, height: hgt } = u.bbox;
				rectH(clip, lft - clipPad, top - clipPad, wid + clipPad * 2, hgt + clipPad * 2);
				const ctx = u.ctx;
				const offset = pxOffset(width, points.pxAlign);
				const xMin = xOff - cullPad - offset;
				const xMax = xOff + xDim + cullPad - offset;
				const yMin = yOff - cullPad - offset;
				const yMax = yOff + yDim + cullPad - offset;
				const strokeStyle = points._stroke;
				const fillStyle = points._fill ?? (width > 0 ? "#fff" : strokeStyle);
				const colors = !singlePath && batch ? colorPaths(u, seriesIdx, disp, fillStyle, strokeStyle, width > 0) : null;
				if (!singlePath) {
					ctx.save();
					if (sizes != null) ctx.clip(clip);
					ctx.translate(offset, offset);
					if (sizes == null) ctx.clip(clip);
					if (width > 0) ctx.lineWidth = width;
					ctx.lineCap = points.cap ?? "butt";
					ctx.lineJoin = "round";
					ctx.setLineDash(points.dash ?? EMPTY_ARR);
				}
				const drawPoint = (pi) => {
					const xVal = dataX[pi];
					const yVal = dataY[pi];
					if (xVal == null || yVal == null || sizeRange == null && (xVal < scaleX.min || xVal > scaleX.max || yVal < scaleY.min || yVal > scaleY.max)) return;
					let x = pxRound(valToPosX(xVal, scaleX, xDim, xOff));
					let y = pxRound(valToPosY(yVal, scaleY, yDim, yOff));
					if (sizeRange != null && (x < xMin || x > xMax || y < yMin || y > yMax)) return;
					let rad = +defaultRad;
					if (sizes != null) {
						let size = sizeValue(sizes, pi);
						if (sizeScale != null) {
							const pct = clamp(sizeScale.valToPct(size), 0, 1);
							size = sizeRange[0] + pct * sizeSpan;
						}
						if (size <= points.width) return;
						rad = (size - points.width) / 2 * pxRatio;
					}
					const cx = horizontal ? x : y;
					const cy = horizontal ? y : x;
					let path = fill, colorFill, colorStroke;
					if (colors != null) {
						path = colors.group(pi).path;
						if (path == null) return;
					} else if (!batch) {
						colorFill = colorAt(fills, pi, fillStyle);
						colorStroke = colorAt(strokes, pi, strokeStyle);
						if (colorFill == null && (width <= 0 || colorStroke == null)) return;
						ctx.beginPath();
						path = ctx;
					}
					if (sizes == null) drawShape(path, cx, cy, defaultRad);
					else drawShape(path, cx, cy, rad);
					if (!batch) {
						if (colorFill != null) {
							ctx.fillStyle = colorFill;
							ctx.fill();
						}
						if (width > 0 && colorStroke != null) {
							ctx.strokeStyle = colorStroke;
							ctx.stroke();
						}
					}
					if (each != null) {
						const outer = rad + width / 2;
						each(u, seriesIdx, pi, cx + offset - outer, cy + offset - outer, outer * 2, outer * 2);
					}
				};
				if (filtIdxs) filtIdxs.forEach(drawPoint);
				else for (let pi = idx0; pi <= idx1; pi++) drawPoint(pi);
				if (!singlePath) {
					if (colors != null) {
						colors.groups.forEach((group) => {
							if (group?.fill != null) {
								ctx.fillStyle = group.fill;
								ctx.fill(group.path);
							}
						});
						colors.groups.forEach((group) => {
							if (group?.stroke != null) {
								ctx.strokeStyle = group.stroke;
								ctx.stroke(group.path);
							}
						});
					}
					ctx.restore();
					return null;
				}
				return {
					stroke: width > 0 ? fill : null,
					fill,
					clip,
					flags: 3
				};
			});
		};
		if (!singlePath || each != null) return build;
		return (u, seriesIdx, idx0, idx1, filtIdxs) => {
			if (filtIdxs) return build(u, seriesIdx, idx0, idx1, filtIdxs);
			let p = u.series[seriesIdx].points;
			if (p._paths == null || p._lo != idx0 || p._hi != idx1) {
				p._paths = build(u, seriesIdx, idx0, idx1);
				p._lo = idx0;
				p._hi = idx1;
			}
			return p._paths;
		};
	}
	const GAP = 1, PRESENT = 2;
	function scanBucket(dataY, i, end, dir, bucket) {
		let inY = 0;
		let flags = 0;
		for (; i != end; i += dir) {
			inY = dataY[i];
			if (inY != null) break;
			if (inY === null) flags = GAP;
		}
		if (i == end) return flags;
		inY = +inY;
		let minY = inY, maxY = inY, outY = inY;
		while ((i += dir) != end) {
			let y = dataY[i];
			if (y != null) {
				y = +y;
				if (y < minY) minY = y;
				else if (y > maxY) maxY = y;
				outY = y;
			} else if (y === null) flags = GAP;
		}
		bucket[0] = inY;
		bucket[1] = minY;
		bucket[2] = maxY;
		bucket[3] = outY;
		return flags | PRESENT;
	}
	function linear(opts) {
		return lineBuilder(opts, (line, pixelForX, pixelForY, moveTo, lineTo) => {
			const { u, series, paths, xs, ys, first, last, dir, xDim, sx, filled } = line;
			const stop = last + dir;
			const stroke = paths.stroke = new Path2D();
			let split = series.spanGaps ? false : null;
			const span = (last - first) * dir;
			const decimate = span >= xDim * 4;
			const bucket = decimate ? /* @__PURE__ */ new Float64Array(4) : null;
			const stride = u.mode == 1 && dir == 1 ? (span / xDim | 0) - 1 : 0;
			let run = first, i = first, lastColumnX;
			while (true) {
				if (decimate) {
					let x = pixelForX(xs[i]);
					let startPath = run == first ? lineTo : moveTo;
					while (i != stop) {
						let start = i, accX = x;
						let limit = u.posToVal(accX + dir, sx.key, true);
						if (stride >= 8) {
							let probe = i + stride;
							if (probe < stop && xs[probe] < limit) i = probe;
							while (i + 8 < stop && xs[i + 8] < limit) i += 8;
						}
						while ((i += dir) != stop) {
							let val = xs[i];
							if (dir == 1 ? val < limit : val > limit) continue;
							x = pixelForX(val);
							if (x != accX) break;
						}
						const flags = scanBucket(ys, start, i, dir, bucket);
						if (flags & GAP) {
							split ??= resolveGaps(line, pixelForX, start);
							if (split && ys[start] === null) {
								i = start;
								break;
							}
						}
						if (!(flags & PRESENT)) continue;
						let entry = bucket[0], exit = bucket[3];
						let inY = pixelForY(entry);
						startPath(stroke, lastColumnX = accX, inY);
						startPath = lineTo;
						let minY = bucket[1], maxY = bucket[2];
						if (minY != maxY) {
							let outY = pixelForY(exit);
							minY = minY == entry ? inY : minY == exit ? outY : pixelForY(minY);
							maxY = maxY == entry ? inY : maxY == exit ? outY : pixelForY(maxY);
							if (minY != maxY) {
								if (inY != minY && outY != minY) lineTo(stroke, accX, minY);
								if (inY != maxY && outY != maxY) lineTo(stroke, accX, maxY);
								lineTo(stroke, accX, outY);
							}
						}
						if (split && flags & GAP && ys[i - dir] === null) {
							i -= dir;
							break;
						}
					}
				} else {
					if (run != first) {
						moveTo(stroke, pixelForX(xs[i]), pixelForY(ys[i]));
						i += dir;
					}
					for (; i != stop; i += dir) {
						let yVal = ys[i];
						if (yVal != null) lineTo(stroke, pixelForX(xs[i]), pixelForY(yVal));
						else if (yVal === null && (split ??= resolveGaps(line, pixelForX, i))) break;
					}
				}
				if (i == stop) break;
				if (filled) {
					let end = i - dir;
					while (ys[end] === null) end -= dir;
					if (run != end) (line.corners ??= []).push(pixelForX(xs[run]), pixelForY(ys[run]), decimate ? lastColumnX : pixelForX(xs[end]), pixelForY(ys[end]));
				}
				do
					i += dir;
				while (ys[i] === null);
				run = i;
			}
			if (filled) {
				line.x0 = pixelForX(xs[run]);
				line.x1 = run != first && decimate ? lastColumnX : pixelForX(xs[last]);
			}
			return split;
		});
	}
	function stepped(opts = EMPTY_OBJ) {
		const align = opts.align ?? 1;
		const ascDesc = opts.ascDesc ?? false;
		const extend = opts.extend ?? false;
		return lineBuilder(opts, (line, pixelForX, pixelForY, moveTo, lineTo) => {
			const { u, series, paths, xs, ys, first, last, dir, xDim, xOff } = line;
			const after = align == dir;
			const { pxRatio } = u;
			const stroke = paths.stroke = new Path2D();
			let gapStart;
			let prevYPos = pixelForY(ys[first]);
			let prevXPos = pixelForX(xs[first]);
			line.x0 = prevXPos;
			if (extend && !after) {
				line.x0 = xOff;
				lineTo(stroke, line.x0, prevYPos);
			}
			lineTo(stroke, prevXPos, prevYPos);
			for (let i = first, stop = last + dir; i != stop; i += dir) {
				let yVal1 = ys[i];
				if (yVal1 == null) {
					if (yVal1 === null) gapStart ??= i;
					continue;
				}
				let x1 = pixelForX(xs[i]);
				let y1 = pixelForY(yVal1);
				if (after) lineTo(stroke, x1, prevYPos);
				else lineTo(stroke, prevXPos, y1);
				lineTo(stroke, x1, y1);
				prevYPos = y1;
				prevXPos = x1;
			}
			line.x1 = prevXPos;
			if (extend && after) {
				line.x1 = xOff + xDim;
				lineTo(stroke, line.x1, prevYPos);
			}
			if (gapStart != null && !series.spanGaps) {
				let halfStroke = series.width * pxRatio / 2;
				let startOffset = ascDesc || after ? halfStroke : -halfStroke;
				let endOffset = ascDesc || !after ? -halfStroke : halfStroke;
				resolveGaps(line, pixelForX, gapStart, startOffset, endOffset);
			}
		});
	}
	function percentToPos(pct, scale, dim, off) {
		return off + pct * dim;
	}
	function findColSpan(dataX, dataY, xValue) {
		let kind = xValue == null ? 3 : xValue === retArg0 ? 1 : 2;
		let prev = NaN, minDelta = inf, from = 0, to = 0;
		for (let i = 0; i < dataY.length; i++) if (dataY[i] !== void 0) {
			let x = kind == 2 ? +xValue(dataX, i) : kind == 1 ? +dataX : +dataX[i];
			let delta = abs(x - prev);
			if (delta < minDelta) {
				minDelta = delta;
				from = prev;
				to = x;
				if (delta == 0) break;
			}
			prev = x;
		}
		return minDelta < 1e400 ? [from, to] : [void 0, void 0];
	}
	function bars(opts) {
		opts = opts || EMPTY_OBJ;
		const size = opts.size ?? [
			.6,
			1e400,
			1
		];
		const align = opts.align || 0;
		const gap = opts.gap ?? 0;
		const [gapLead, gapTrail] = typeof gap == "number" ? [0, gap] : gap;
		const _extraGap = gapLead + gapTrail;
		let ro = opts.radius;
		ro = ro == null ? [0, 0] : typeof ro == "number" ? [ro, 0] : ro;
		const radiusFn = fnOrSelf(ro);
		const gapFactor = 1 - size[0];
		const _maxWidth = size[1] ?? 1e400;
		const _minWidth = size[2] ?? 1;
		const disp = opts.disp ?? EMPTY_OBJ;
		const _each = opts.each;
		const { fill: dispFills, stroke: dispStrokes } = disp;
		return (u, seriesIdx, idx0, idx1) => {
			let { pxRatio } = u;
			return orient(u, seriesIdx, (series, dataX, dataY, scaleX, scaleY, valToPosX, valToPosY, xOff, yOff, xDim, yDim, moveTo, lineTo, rect) => {
				let pxRound = series.pxRound;
				let _align = align;
				let extraGap = _extraGap * pxRatio;
				let maxWidth = _maxWidth * pxRatio;
				let minWidth = _minWidth * pxRatio;
				let [valRadius, baseRadius] = radiusFn(u, seriesIdx);
				const _dirX = scaleX.dir * (scaleX.ori == 0 ? 1 : -1);
				let each = _each == null || scaleX.ori == 0 ? _each : (u, seriesIdx, i, top, lft, hgt, wid) => {
					_each(u, seriesIdx, i, lft, top, wid, hgt);
				};
				let dataY0 = u._base?.[seriesIdx];
				let bi = dataY0 == null ? series._band : null;
				let band = bi == null ? null : u.bands[bi];
				let fillDir = band != null ? band.dir : 0;
				let fillTo = dataY0 == null ? series.fillTo(u, seriesIdx, series.min, series.max, fillDir) : 0;
				let fillToY = pxRound(valToPosY(fillTo, scaleY, yDim, yOff));
				let xShift, barWid;
				let strokeWidth = pxRound(series.width * pxRatio);
				let { x0, size } = disp;
				let xToPos = valToPosX;
				let xValue = arrayValue;
				if (x0 != null && size != null) {
					_align = 1;
					dataX = x0.values(u, seriesIdx, idx0, idx1);
					xValue = dispReader(x0.kind);
					if (x0.unit == 2) xToPos = percentToPos;
					let width = size.values(u, seriesIdx, idx0, idx1);
					if (size.unit == 2) barWid = width * xDim;
					else barWid = valToPosX(width, scaleX, xDim, xOff) - valToPosX(0, scaleX, xDim, xOff);
				}
				let [from, to] = barWid == null ? series._barSpan ??= findColSpan(dataX, dataY) : findColSpan(dataX, dataY, xValue === arrayValue ? null : xValue);
				let colWid = from === void 0 ? xDim : abs(xToPos(to, scaleX, xDim, xOff) - xToPos(from, scaleX, xDim, xOff));
				let fullGap = (barWid == null ? colWid * gapFactor : colWid - barWid) + extraGap;
				if (strokeWidth >= min(colWid - fullGap, maxWidth) / 2) strokeWidth = 0;
				if (fullGap < 1) fullGap = 0;
				if (fullGap < 5) pxRound = retArg0;
				let outerWidth = clamp(colWid - fullGap, minWidth, maxWidth);
				let insetWidth = fullGap > 0 || outerWidth < colWid ? strokeWidth : 0;
				barWid = pxRound(outerWidth - insetWidth);
				xShift = (_align == 0 ? barWid / 2 : _align == _dirX ? 0 : barWid) - _align * _dirX * ((fullGap > 0 ? gapLead * pxRatio : 0) + insetWidth / 2);
				const _paths = {
					stroke: null,
					fill: null,
					clip: null,
					band: null,
					gaps: null,
					flags: 0
				};
				const colors = dispFills != null || dispStrokes != null ? colorPaths(u, seriesIdx, disp, series._fill, series._stroke, strokeWidth > 0) : null;
				const single = colors == null ? {
					path: new Path2D(),
					fill: series._fill,
					stroke: series._stroke
				} : null;
				if (single != null && strokeWidth == 0) {
					single.fill = _paths._fill = series.width == 0 ? single.fill : single.stroke ?? single.fill;
					single.stroke = null;
				}
				let yValue = arrayValue;
				let y0Value = arrayValue;
				let hasY0 = dataY0 != null || band?.series[1] != null;
				if (band != null) {
					if (hasY0) dataY0 = u._data[band.series[1]];
				} else if (dataY0 == null) {
					let { y0, y1 } = disp;
					if (y0 != null && y1 != null) {
						dataY = y1.values(u, seriesIdx, idx0, idx1);
						dataY0 = y0.values(u, seriesIdx, idx0, idx1);
						yValue = dispReader(y1.kind);
						y0Value = dispReader(y0.kind);
						hasY0 = true;
					}
				}
				let paintWidth = each != null && strokeWidth > 0 ? roundDec(series.width * pxRatio, 3) : 0;
				let radVal = valRadius * barWid;
				let radBase = baseRadius * barWid;
				for (let i = _dirX == 1 ? idx0 : idx1; i >= idx0 && i <= idx1; i += _dirX) {
					let yVal = yValue(dataY, i);
					if (yVal == null) continue;
					let baseline = hasY0 ? y0Value(dataY0, i) ?? 0 : fillTo;
					if (yVal == baseline) continue;
					if (hasY0) fillToY = valToPosY(baseline, scaleY, yDim, yOff);
					let xVal = xValue(dataX, i);
					let xPos = xToPos(xVal, scaleX, xDim, xOff);
					let yPos = valToPosY(yVal, scaleY, yDim, yOff);
					let lft = pxRound(xPos - xShift);
					let btm = pxRound(max(yPos, fillToY));
					let top = pxRound(min(yPos, fillToY));
					let barHgt = btm - top;
					let rv = yPos < fillToY ? radVal : radBase;
					let rb = yPos < fillToY ? radBase : radVal;
					const group = single ?? colors.group(i);
					if (group.path == null) continue;
					let rectTop = top + floor(strokeWidth / 2);
					let rectHgt = max(0, barHgt - strokeWidth);
					rect(group.path, lft, rectTop, barWid, rectHgt, rv, rb);
					if (each != null) {
						let w = group.stroke == null ? 0 : paintWidth;
						if (w > 0 || group.fill != null) each(u, seriesIdx, i, lft - w / 2, rectTop - w / 2, barWid + w, rectHgt + w);
					}
				}
				if (strokeWidth > 0) _paths.stroke = single != null ? single.path : paintPaths(colors.groups, "stroke");
				_paths.fill = single != null ? single.path : paintPaths(colors.groups, "fill");
				return _paths;
			});
		};
	}
	function monotoneCubic(opts) {
		return lineBuilder(opts, (line, pixelForX, pixelForY, moveTo, lineTo, bezierCurveTo) => {
			const { series, paths, xs, ys, first, last, dir } = line;
			let gapStart, path;
			let x0 = 0, y0 = 0, dx = 0, d = 0, m = 0;
			let x1 = line.x0 = pixelForX(xs[first]);
			let y1 = pixelForY(ys[first]);
			let count = 1;
			function curve(x0, y0, x1, y1, dx, m, nextM) {
				bezierCurveTo(path, x0 + dx / 3, y0 + m * dx / 3, x1 - dx / 3, y1 - nextM * dx / 3, x1, y1);
			}
			for (let i = first + dir, stop = last + dir; i != stop; i += dir) {
				let yVal = ys[i];
				if (yVal == null) {
					if (yVal === null) gapStart ??= i;
					continue;
				}
				let x = pixelForX(xs[i]), y = pixelForY(yVal);
				let nextDx = x - x1;
				let nextD = nextDx == 0 ? 0 : (y - y1) / nextDx;
				if (count == 1) {
					path = paths.stroke = new Path2D();
					moveTo(path, x1, y1);
					m = nextD;
				} else {
					let nextM = 0;
					if (d !== 0 && nextD !== 0 && d > 0 === nextD > 0) {
						nextM = 3 * (dx + nextDx) / ((2 * nextDx + dx) / d + (nextDx + 2 * dx) / nextD);
						if (!isFinite(nextM)) nextM = 0;
					}
					curve(x0, y0, x1, y1, dx, m, nextM);
					m = nextM;
				}
				x0 = x1;
				y0 = y1;
				x1 = x;
				y1 = y;
				dx = nextDx;
				d = nextD;
				count++;
			}
			line.x1 = x1;
			if (count == 2) lineTo(path, x1, y1);
			else if (count > 2) curve(x0, y0, x1, y1, dx, m, d);
			if (gapStart != null && !series.spanGaps) resolveGaps(line, pixelForX, gapStart);
		});
	}
	const linearPath = linear();
	const pointsPath = points();
	const seriesIdxMatcher = (self, src, srcSeriesIdx) => srcSeriesIdx;
	function initStrokeFill(style) {
		style.stroke = fnOrSelf(style.stroke);
		style.fill = fnOrSelf(style.fill);
	}
	function seriesStroke(self, si) {
		let s = self.series[si];
		if (!s.show) return s.stroke(self, si);
		if (s._stroke === void 0) s._stroke = s.stroke(self, si) ?? null;
		return s._stroke;
	}
	function seriesPointsFilter(self, si, show) {
		let isolated = self.series[si]._paths?._isolated;
		return show === false && isolated?.length ? isolated : null;
	}
	function initSeriesPaths(s, pxAlign) {
		s.width = s.width ?? 1;
		s.paths = s.paths || linearPath || retNull;
		s.gaps = fnOrSelf(s.gaps);
		s.fillTo = fnOrSelf(s.fillTo || seriesFillTo);
		s.pxAlign = +(s.pxAlign ?? pxAlign);
		s.pxRound = pxRoundGen(s.pxAlign);
		s.stroke = fnOrSelf(s.stroke || retNull);
		s.fill = fnOrSelf(s.fill || retNull);
		s._stroke = void 0;
		s._fill = s._paths = s._focus = null;
		let _ptDia = ptDia(max(1, s.width), 1);
		let points = s.points = assign({
			show: false,
			filter: seriesPointsFilter,
			shape: 1,
			size: _ptDia,
			width: max(1, _ptDia * .2),
			stroke: seriesStroke,
			space: _ptDia * 2,
			paths: pointsPath,
			_stroke: null,
			_fill: null
		}, s.points);
		points.show = fnOrSelf(points.show);
		points.filter = fnOrSelf(points.filter);
		initStrokeFill(points);
		points.paths = fnOrSelf(points.paths);
		points.pxAlign = s.pxAlign;
	}
	function initBand(b) {
		b.fill = fnOrSelf(b.fill || null);
		b.dir = b.dir ?? -1;
	}
	function stackData(self, stackGroups, stackPercent, dataLen, bands) {
		let { data: rawData, series } = self;
		let stackedData = rawData.slice();
		let baseData = self._base = Array(rawData.length).fill(null);
		stackGroups.forEach((group) => {
			let mixed = group.dir == 0;
			let accum = Array(dataLen).fill(0);
			let negAccum = mixed ? Array(dataLen).fill(0) : null;
			let prevSeriesIdx = null;
			group.series.forEach((si) => {
				if (!series[si].show) return;
				let raw = rawData[si];
				let stacked = stackedData[si] = Array(raw.length);
				let base = mixed ? baseData[si] = Array(raw.length) : null;
				for (let i = 0; i < raw.length; i++) {
					let value = raw[i];
					let sums = mixed && value < 0 ? negAccum : accum;
					if (mixed) base[i] = value == null ? value : sums[i];
					stacked[i] = value == null ? value : sums[i] += value;
				}
				if (bands != null && !mixed) {
					if (prevSeriesIdx != null) bands.push({
						series: [si, prevSeriesIdx],
						dir: -group.dir,
						fill: retNull
					});
					prevSeriesIdx = si;
				}
			});
			if (stackPercent) {
				let negTotals = mixed ? negAccum : group.dir == -1 ? accum : null;
				if (negTotals != null) for (let i = 0; i < negTotals.length; i++) negTotals[i] = abs(negTotals[i]);
				group.series.forEach((si) => {
					let stacked = stackedData[si];
					if (series[si].show) {
						for (let i = 0; i < stacked.length; i++) if (stacked[i] != null) {
							let total = mixed && stacked[i] < 0 ? negAccum[i] : accum[i];
							stacked[i] = total == 0 ? 0 : stacked[i] / total;
							if (mixed) baseData[si][i] = total == 0 ? 0 : baseData[si][i] / total;
						}
					}
				});
			}
		});
		return stackedData;
	}
	function stackStrokeOrder(stackGroups, series, bandEnds) {
		let slots = [];
		for (let group of stackGroups) if (group.dir != 0) {
			let end = bandEnds[group.series.find((si) => series[si].show)];
			if (end > 0) {
				let members = group.series.filter((si) => bandEnds[si] == end);
				for (let si of members) slots[si] = members;
			}
		}
		return slots.map((members) => members.pop());
	}
	function hasPaint(path, style) {
		return path?.forEach ? path.size > 0 : path != null && style != null;
	}
	function getHPos(val, scale, dim, off) {
		let pct = scale.valToPct(val);
		return off + dim * (scale.dir == -1 ? 1 - pct : pct);
	}
	function getVPos(val, scale, dim, off) {
		let pct = scale.valToPct(val);
		return off + dim * (scale.dir == -1 ? pct : 1 - pct);
	}
	function getPos(val, scale, dim, off) {
		return scale.ori == 0 ? getHPos(val, scale, dim, off) : getVPos(val, scale, dim, off);
	}
	const isFullyExplicit = (min, max) => min != null && max != null;
	const isFullyImplicit = (min, max) => min == null && max == null;
	function applyCalculatedRange(result, request, minMax, scale) {
		let min = request.min ?? minMax[0];
		let max = request.max ?? minMax[1];
		let crossed = min > max && isFullyExplicit(min, max) && request.min == null != (request.max == null);
		result.min = crossed ? scale.min : min;
		result.max = crossed ? scale.max : max;
		return !crossed;
	}
	function findIncr(minVal, maxVal, incrs, dim, minSpace, log) {
		if (log) {
			minVal = log(minVal);
			maxVal = log(maxVal);
			if (!(minVal < maxVal)) return [0, 0];
		}
		minSpace = max(1, minSpace);
		let minIncr = max(-minVal, maxVal) * 2 ** -53;
		let delta = maxVal - minVal;
		let incrIdx = closestIdx(minSpace / dim * delta, incrs);
		do {
			let foundIncr = incrs[incrIdx];
			let foundSpace = dim * foundIncr / delta;
			if (foundSpace >= minSpace && foundIncr > minIncr) return [foundIncr, foundSpace];
		} while (++incrIdx < incrs.length);
		return [0, 0];
	}
	function ordinalTicks(indices, data0) {
		let splits = indices.map((i) => data0[i]);
		return [splits, splits[1] - splits[0]];
	}
	function axesCalc(self, ori, fullDim, data0, tzDate, timeMark, splitKeys) {
		self.axes.forEach((axis, i) => {
			if (axis.side % 2 != ori) return;
			let scale = self.scales[axis.scale];
			let { min: lo, max: hi } = scale;
			let grid = scale.axis == i ? scale._grid : null;
			let prevSpace = axis._space;
			if (grid && !scale._raw) {
				let mag = max(-lo, hi);
				let tol = min(grid.incr * 1e-7, max(mag, -grid.min, grid.max) * Number.EPSILON * 2);
				if (!scale._lock || fullDim / grid.count != prevSpace || mag / grid.incr >= 1e15 || abs(hi - lo - (grid.max - grid.min)) > tol) grid = scale._grid = null;
			}
			if (!axis._show) return;
			let key = splitKeys[i];
			let sameBounds = key.lo == lo && key.hi == hi;
			let splits = axis._splits;
			let prevFound = axis._found;
			let found;
			if (lo == null || fullDim <= 0) found = [0, axis._space = 0];
			else if (grid) found = [grid.incr, axis._space = fullDim / grid.count];
			else if (splits && key.dim == fullDim && (sameBounds || !axis._log && hi - lo == key.hi - key.lo && max(-lo, hi, -key.lo, key.hi) * 2 ** -53 * fullDim < hi - lo)) found = prevFound;
			else {
				let minSpace = axis._space = axis.space(self, i, lo, hi, fullDim);
				found = findIncr(lo, hi, axis.incrs(self, i, lo, hi, fullDim, minSpace), fullDim, minSpace, axis._log);
			}
			let [_incr, _space] = axis._found = found;
			if (key.dim >= 0) key.dim = grid || !_space ? 0 : fullDim;
			if (!_space) {
				axis._emphs = axis._valueWidths = null;
				axis._splits = axis._values = [];
				axis._rotate = 0;
				return;
			}
			let ordinal = scale.distr == 2;
			let forceMin = ordinal || lo == grid?.min && hi == grid.max;
			if (prevFound?.[0] != _incr) splits = null;
			let same = splits && sameBounds && key.force == forceMin && key.asinh == scale._asinh && (!key.fn || prevFound[1] == _space && prevSpace == axis._space);
			if (!same) {
				let prev = splits;
				splits = axis._splits = axis.splits(self, i, lo, hi, _incr, _space, forceMin);
				key.lo = lo;
				key.hi = hi;
				key.force = forceMin;
				key.asinh = scale._asinh;
				let j = splits.length;
				same = prev?.length == j;
				if (prev !== splits) while (same && j--) same = splits[j] === prev[j];
			}
			let values = axis._values;
			let filter = axis.filter !== retArg1;
			if (!same || filter) {
				if (ordinal) [splits, _incr] = ordinalTicks(splits, data0);
				let emph = axis.emph;
				if (!same && emph?.show) {
					let time = tzDate && scale.time;
					let _emphs = axis._emphs ?? [];
					let any = false;
					let len = _emphs.length = splits.length;
					for (let j = 0; j < len; j++) {
						let value = time ? tzDate(splits[j]) : splits[j];
						_emphs[j] = emph.show === true ? time ? timeMark(value, _incr) : value === 0 : emph.show(self, value, j, splits);
						any ||= _emphs[j];
					}
					axis._emphs = any ? _emphs : null;
				}
				if (filter) splits = axis.filter(self, emph?.show ? splits.slice() : splits, i, _space, _incr);
				axis._prevValues = axis._valueWidths && values;
				values = axis._values = axis.values(self, splits, i, _space, _incr);
			}
			axis._rotate = axis.side == 2 ? axis.rotate(self, values, i, _space) : 0;
		});
	}
	const emptySelect = {
		width: 0,
		height: 0,
		left: 0,
		top: 0
	};
	const rectProp = { get() {
		return this._rect();
	} };
	const rectInvalidators = /* @__PURE__ */ new Set();
	let mouseOwner = null;
	function invalidateRects() {
		for (let invalidate of rectInvalidators) invalidate();
	}
	if (domEnv) {
		on(resize, win, invalidateRects);
		on(scroll, win, invalidateRects, true);
		on(dppxchange, win, () => {
			uPlot.pxRatio = pxRatio;
		});
	}
	function setDefaults(opts, make, required) {
		const defs = opts.map((o, i) => {
			const defaults = make(i);
			return defaults == null ? {} : assign(defaults, o);
		});
		for (let i = 0; i < required; i++) defs[i] ??= make(i);
		return defs;
	}
	const emptyColumn = () => [];
	const emptyFacets = (facets) => facets == null ? facets : facets.map(emptyColumn);
	function fillData(data, defs, faceted) {
		let filled = data ?? [];
		for (let i = 0; i < defs.length; i++) {
			let prev = filled[i];
			let next = faceted && i > 0 ? fillData(prev, defs[i].facets) : prev ?? (faceted ? null : []);
			if (next !== prev) {
				if (filled === data) filled = data.slice();
				filled[i] = next;
			}
		}
		return filled;
	}
	function makeSnapX(ms) {
		return (self, dataMin, dataMax, key) => {
			if (dataMin == null) return nullNullTuple;
			if (dataMin != dataMax) return [dataMin, dataMax];
			let sc = self.scales[key];
			if (sc.distr == 2) return [dataMin, dataMax + 1];
			if (ms == null) return rangeNum(dataMin, dataMax, rangePad, true);
			return sc.distr == 3 ? rangeLog(dataMin, dataMax, sc.log, false) : sc.distr == 4 ? rangeAsinh(dataMin, dataMax, sc.log, false) : [dataMin, dataMax + round(86400 / ms)];
		};
	}
	function makeSnapNum(cfg, logBase) {
		return (self, dataMin, dataMax) => dataMin == null ? nullNullTuple : rangeConfig(dataMin, dataMax, cfg, logBase);
	}
	function snapAsinh(self, dataMin, dataMax, key) {
		return dataMin == null ? nullNullTuple : rangeAsinh(dataMin, dataMax, self.scales[key].log, true);
	}
	const snapNumX = makeSnapX();
	const snapNumY = makeSnapNum(rangeYAuto);
	function syncFontSize(opts, key, pxRatio) {
		let f = opts?.[key];
		if (f) {
			let init = isStr(f);
			if (init) f = opts[key] = [f];
			f[0] = f[0].replace(/(\d*\.?\d+)px\b/, (_, n) => {
				return (f[1] = roundDec((f[2] ??= +n) * pxRatio, init ? 0 : 1)) + "px";
			});
		}
	}
	function syncAxisFonts(axis, pxRatio) {
		syncFontSize(axis, "font", pxRatio);
		syncFontSize(axis, "labelFont", pxRatio);
		syncFontSize(axis.emph, "font", pxRatio);
	}
	function cacheExtrema(target, min, max, minAbs) {
		target.min = min;
		target.max = max;
		if (minAbs !== void 0) target.minAbs = minAbs;
	}
	function scanScale(self, scaleKey, i0, i1, cache = false) {
		let data = self._data;
		let series = self.series;
		let scale = self.scales[scaleKey];
		let aligned = self.mode == 1;
		if (data == null) return nullNullTuple;
		let _i0 = max(i0 ?? 0, 0);
		let scaleMin = inf;
		let scaleMax = -1e400;
		let log = scale.distr == 3;
		let asinh = scale.distr == 4;
		let minAbs = inf;
		function acc(si, data, facet, mirror) {
			if (data.length) {
				let facetMin = facet.min;
				let facetMax = facet.max;
				let facetMinAbs = asinh ? facet.minAbs : void 0;
				let scanAbs = asinh && (!cache || facetMinAbs === void 0);
				if (!cache || si == 0 || (asinh ? scanAbs : facetMin == null)) {
					let _i1 = min(i1 ?? 1e400, data.length - 1);
					let minMax = scanAbs ? getMinMaxAsinh(data, _i0, _i1, scale._absCut) : getMinMax(data, _i0, _i1, facet.sorted, log && si != 0);
					facetMin = minMax[0];
					facetMax = minMax[1];
					if (scanAbs) facetMinAbs = minMax[2] == 1e400 ? null : minMax[2];
					if (facetMin > facetMax) facetMin = facetMax = null;
					if (cache) cacheExtrema(facet, facetMin, facetMax, facetMinAbs);
				}
				if (cache && mirror) cacheExtrema(mirror, facetMin, facetMax, facetMinAbs);
				if (facetMin != null) scaleMin = min(scaleMin, facetMin);
				if (facetMax != null) scaleMax = max(scaleMax, facetMax);
				if (facetMinAbs != null) minAbs = min(minAbs, facetMinAbs);
			}
		}
		if (aligned && series[0].scale == scaleKey) acc(0, data[0], series[0], null);
		else for (let i = 1; i < series.length; i++) {
			let s = series[i];
			if (!s.show || !s.scan) continue;
			if (aligned) {
				if (s.scale == scaleKey) acc(i, data[i], s, null);
			} else for (let fi = 0; fi < s.facets.length; fi++) {
				let facet = s.facets[fi];
				if (facet.scan && facet.scale == scaleKey) acc(i, data[i][fi], facet, fi == 1 ? s : null);
			}
		}
		let result = [scaleMin == 1e400 ? null : scaleMin, scaleMax == -1e400 ? null : scaleMax];
		if (asinh) result.push(minAbs == 1e400 ? null : minAbs);
		return result;
	}
	function scanCached(self, scaleKey, i0, i1) {
		return scanScale(self, scaleKey, i0, i1, true);
	}
	function asinhScale(self, scaleKey) {
		let sc = self.scales[scaleKey];
		let minAbs = self._ranges?.[scaleKey]?._scanAbs;
		if (minAbs === void 0 && !sc._scanOff) {
			let idxs = self.mode == 1 && self.series[0].scale != scaleKey ? self.series[0].idxs : EMPTY_ARR;
			minAbs = scanCached(self, scaleKey, idxs[0], idxs[1])[2];
		}
		return minAbs || 1;
	}
	function scanNone() {
		return nullNullTuple;
	}
	function resetSeriesBands(s) {
		s._band = null;
		s._bandFill = s._bandClip = 0;
	}
	function uPlot(opts, data, then) {
		const self = {
			uid: rand().toString(36).slice(-6),
			status: 0
		};
		opts = copy(opts);
		(opts.plugins || []).forEach((p) => {
			if (p.opts) opts = p.opts(self, opts) || opts;
		});
		let plotDoc = doc, plotWin = win;
		let pxRatio$1 = self.pxRatio = opts.pxRatio ?? pxRatio;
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
		if (opts.id != null) root.id = opts.id;
		setClass(root, UPLOT);
		setClass(root, opts.class);
		if (domRoot && opts.title) {
			let title = placeDiv(TITLE, root);
			title.textContent = opts.title;
		}
		const hasLegend = opts.legend?.show ?? true;
		let wrap = domRoot && (opts.title || hasLegend) ? placeDiv(WRAP, root) : root;
		if (domRoot && wrap == root) setClass(wrap, WRAP);
		const under = self.under = domRoot && opts.dom?.under !== false ? placeDiv(UNDER, wrap) : null;
		if (domRoot) wrap.appendChild(can);
		const over = self.over = domRoot && opts.dom?.over !== false ? placeDiv(OVER, wrap) : null;
		let usePathCache = opts.cache?.paths;
		const useDataCache = opts.cache?.data ?? true;
		const pxAlign = +(opts.pxAlign ?? 1);
		const pxRound = pxRoundGen(pxAlign);
		const ms = opts.ms || .001;
		const snapTimeX = makeSnapX(ms);
		const makeSeries = mode == 1 ? makeSeriesOpts : makeXYSeriesOpts;
		const series = self.series = setDefaults(opts.series || EMPTY_ARR, makeSeries, mode == 1 ? 1 : 0);
		const axes = self.axes = setDefaults(opts.axes || EMPTY_ARR, makeAxisOpts, 2);
		const scales = self.scales = {};
		const stackGroups = mode == 1 ? opts.stack?.groups || EMPTY_ARR : EMPTY_ARR;
		const hasStack = stackGroups.length > 0;
		const stackPercent = mode == 1 && opts.stack?.percent === true;
		const bands = self.bands = hasStack ? [] : opts.bands || [];
		bands.forEach(initBand);
		const stackedSeries = [];
		stackGroups.forEach((group) => {
			group.series.forEach((si) => {
				stackedSeries[si] = group;
			});
		});
		const xScaleKey = mode == 2 ? series[1].facets[0].scale : series[0].scale;
		const yScaleKey = mode == 2 ? series[1].facets[1].scale : series[1]?.scale ?? null;
		const drawOrderMap = {
			axes: drawAxesGrid,
			series: () => {
				if (dataLen > 0) {
					if (bandGroupsDirty) prepareBands();
					self._ptSpan = null;
					drawSeries();
				}
			}
		};
		const drawOrder = (opts.drawOrder || ["axes", "series"]).map((key) => drawOrderMap[key]);
		function scaleBound(sc, val) {
			let d = sc.distr;
			return d == 3 ? log10(val) : d == 4 ? asinh(val, sc._asinh) : d == 100 ? sc.fwd(val) : val;
		}
		function initValToPct(sc) {
			const getVal = sc.distr == 3 ? (val) => log10(val > 0 ? val : sc.clamp(self, val, sc.min, sc.max, sc.key)) : sc.distr == 4 ? (val) => asinh(val, sc._asinh) : sc.distr == 100 ? (val) => sc.fwd(val) : retArg0;
			return (val) => {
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
				sc = makeScaleOpts(scaleKey == xScaleKey);
				if (scaleOpts.from != null) {
					initScale(scaleOpts.from);
					let parent = scales[scaleOpts.from];
					parent._policy = null;
					assign(sc, parent);
				}
				scales[scaleKey] = assign(sc, scaleOpts);
				sc.key = scaleKey;
				if (sc.from == null) {
					let isTime = sc.time;
					let rn = sc.range;
					let rangeYPolicy = rn == null ? rangeYAuto : null;
					let rangeIsArr = isArr(rn);
					let logBase = !isTime && sc.distr == 3 ? sc.log : null;
					if (scaleKey != xScaleKey || mode == 2 && !isTime || logBase) {
						if (rangeIsArr && !isFullyExplicit(rn[0], rn[1])) {
							let [min, max] = rn;
							rn = {
								zeroIf: rangeZeroIf,
								min: min == null ? EMPTY_OBJ : {
									hard: min,
									soft: min
								},
								max: max == null ? EMPTY_OBJ : {
									hard: max,
									soft: max
								}
							};
							rangeIsArr = false;
						}
						if (!rangeIsArr && isObj(rn)) {
							if (rn.flat == null) rangeYPolicy = rn;
							rn = makeSnapNum(rn, logBase);
						}
					}
					sc.range = fnOrSelf(rn || (isTime ? snapTimeX : logBase ? makeSnapNum(null, logBase) : sc.distr == 4 ? snapAsinh : scaleKey == xScaleKey ? snapNumX : snapNumY));
					if (rangeIsArr) {
						sc.asinh ??= 1;
						if (isFullyExplicit(rn[0], rn[1])) sc.scan ??= false;
					}
					sc.auto = fnOrSelf(sc.auto);
					sc._policy = rangeYPolicy;
					sc._min = sc._max = null;
					sc._lock = sc._asinh = sc._tickFit = sc._raw = sc._grid = void 0;
				}
				sc.valToPct = initValToPct(sc);
				let scan = sc.scan;
				if (sc.from == null || scaleOpts.scan != null) {
					sc._absCut = isObj(scan) ? scan.minAbs ?? 0 : 0;
					sc._scanOff = scan === false;
				}
				sc.scan = scan === false ? scanNone : isFn(scan) ? scan : scanCached;
				sc.clamp = fnOrSelf(sc.clamp ?? clampScale);
				sc.asinh = sc.asinh == null ? asinhScale : fnOrSelf(sc.asinh);
			}
		}
		initScale("x");
		initScale("y");
		if (mode == 1) series.forEach((s) => {
			initScale(s.scale);
		});
		axes.forEach((a) => {
			initScale(a.scale);
		});
		for (let k in opts.scales) initScale(k);
		const scaleX = scales[xScaleKey];
		const xScaleDistr = scaleX.distr;
		const xIsH = scaleX.ori == 0;
		const valToPosX = xIsH ? getHPos : getVPos;
		const valToPosY = xIsH ? getVPos : getHPos;
		setClass(root, xIsH ? ORI_HZ : ORI_VT);
		const pendScales = {};
		const redrawDirty = /* @__PURE__ */ new Set();
		for (let k in scales) {
			let sc = scales[k];
			if (sc.min != null || sc.max != null) {
				pendScales[k] = {
					min: sc.min,
					max: sc.max
				};
				sc.min = sc.max = null;
			}
		}
		const _fmtNum = opts.fmtNum;
		const _numAxisVals = _fmtNum == null ? numAxisVals : makeNumAxisVals(_fmtNum);
		const _numSeriesVal = _fmtNum == null ? numSeriesVal : makeNumSeriesVal(_fmtNum);
		const _tzDate = opts.tzDate || ((ts) => new Date(round(ts / ms)));
		const _fmtDate = opts.fmtDate || fmtDate;
		let _timeAxisVals, _timeSeriesVal;
		const activeIdxs = [];
		const legend = self.legend = assign(makeLegendOpts(), opts.legend);
		const tooltips = self.tooltips = setDefaults(opts.tooltips ?? [opts.tooltip], makeTooltipOpts, 1);
		const cursor = self.cursor = assign(makeCursorOpts(mode), opts.cursor);
		const showLegend = legend.show = domRoot && hasLegend;
		const showCursor = cursor.show = over != null && cursor.show;
		function selectionBuffer(view) {
			return view.filter != null || view.sort != null || view.limit != null ? [] : null;
		}
		const liveViews = [];
		self.tooltip = tooltips[0];
		for (let opts of tooltips) {
			opts.show = showCursor && opts.show;
			if (opts.show) liveViews.push({
				opts,
				members: [],
				candidates: selectionBuffer(opts)
			});
		}
		const showTooltip = liveViews.length > 0;
		if (showTooltip) legend.live = false;
		else liveViews.push({
			opts: legend,
			candidates: legend.live ? selectionBuffer(legend) : null
		});
		let liveView = liveViews[0];
		const live = showTooltip || legend.live;
		const showLive = live && liveView.opts.show;
		const showStats = showLegend && !legend.live;
		for (let view of [legend, ...tooltips]) {
			view.idxs = (view == legend ? view.live : view.show) ? activeIdxs : [];
			view.values = Array(view == legend || view.show ? series.length : 0).fill(null);
			view.order = [];
			view.count = 0;
			view.range = [0, 0];
			let markers = view.markers;
			markers.width = fnOrSelf(markers.width);
			markers.dash = fnOrSelf(markers.dash);
			initStrokeFill(markers);
		}
		let legendView, tooltipPosition, activeTooltip;
		const hasLegendView = showLegend || showTooltip;
		let shouldRenderLegend = false;
		let shouldRefreshStats = showStats;
		let shouldRenderStats = showStats;
		let shouldSetLegendColumns = false;
		const multiValStats = showStats && legend.useValues === true;
		const legendValuesPrev = [];
		const statsCandidates = showStats ? selectionBuffer(legend) : null;
		let liveCandidates = liveView?.candidates;
		let shouldSelectLegend = true;
		function compareLegendSeries(a, b) {
			return liveView.opts.sort(self, a, b);
		}
		function compareStatsSeries(a, b) {
			return legend.sort(self, a, b);
		}
		function selectLegend(force, stats) {
			if (!stats && !force && !shouldSelectLegend) return false;
			const reselect = shouldSelectLegend;
			if (!stats) {
				shouldSelectLegend = false;
				if (liveView == null || showStats && !live) return false;
			}
			const view = stats ? legend : liveView.opts;
			const members = stats || false ? null : liveView.members;
			const candidates = stats ? statsCandidates : liveCandidates;
			let count = members?.length ?? series.length - 1;
			let start = 0, end = count;
			if (candidates != null) {
				count = 0;
				for (let j = 0; j < end; j++) {
					let i = members?.[j] ?? j + 1;
					if (view.filter == null || view.filter(self, i)) candidates[count++] = i;
				}
				candidates.length = count;
				if (view.sort != null) candidates.sort(stats ? compareStatsSeries : compareLegendSeries);
				end = count;
				if (view.limit != null) {
					const range = view.limit(self, candidates);
					start = clamp(floor(range[0]) || 0, 0, count);
					end = clamp(floor(range[1]) || 0, start, count);
				}
			}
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
				if (stats) shouldRenderStats = true;
			}
			changed = changed || view.count != count || view.range[0] != start || view.range[1] != end;
			view.count = count;
			view.range[0] = start;
			view.range[1] = end;
			if (!stats && live && showCursor && (changed || reselect)) syncCursorPointLegend(order);
			return changed;
		}
		function setLegendColumns() {
			shouldSetLegendColumns = false;
			if (showTooltip) {
				for (let { opts, members } of liveViews) {
					members.length = opts.order.length = opts.count = 0;
					opts.range.fill(0);
				}
				for (let i = 1; i < series.length; i++) for (let { opts, members } of liveViews) if (opts.series == null || opts.series(self, i)) {
					members.push(i);
					break;
				}
			}
			for (let group of liveViews) {
				const { opts, members } = group;
				const first = showTooltip ? members[0] : 1;
				const multi = opts.useValues ?? series[first]?.values != null;
				if (showTooltip || group.multi != multi) opts.values.fill(null);
				group.multi = multi;
				let cols = group.cols = multi ? {} : { _: "--" };
				if (multi) for (let k in series[first]?.values(self, first, 0)) cols[k] = "--";
				(showTooltip ? group.table : legendView)?.setColumns(cols, multi);
			}
			legendValuesPrev.length = 0;
		}
		if (live) setLegendColumns();
		function requestLegendUpdate() {
			shouldRefreshStats = showStats;
			if (showStats || showTooltip) commit();
		}
		function refreshStats() {
			shouldRefreshStats = false;
			if (legend.idxs.length != series.length) {
				legend.idxs.length = series.length;
				legend.idxs.fill(null);
			}
			if (legend.useValues != null) for (let i = 1; i < series.length; i++) {
				let s = series[i];
				if (multiValStats) {
					let vals = s.values(self, i, null);
					legend.values[i] = vals != null ? assign({}, vals) : vals;
				} else {
					let vals = legend.values[i] ??= {};
					vals._ = s.value(self, null, i, null) ?? "--";
				}
			}
			selectLegend(true, true);
			legendView?.setColumns(legend.values[1], multiValStats);
			shouldRenderStats = shouldRenderLegend = true;
		}
		const son = { show: true };
		const soff = { show: false };
		function handleLegendEvent(type, s, e) {
			let seriesIdx = s == null ? null : series.indexOf(s);
			if (cursor._lock || seriesIdx == -1) return;
			cursor.event = e;
			const click = type == "click";
			if (click && (e.ctrlKey || e.metaKey) != legend.isolate) {
				let isolate = series.some((s, i) => i > 0 && i != seriesIdx && s.show);
				series.forEach((s, i) => {
					if (i > 0) setSeries(i, isolate && i != seriesIdx ? soff : son, true, syncOpts.setSeries);
				});
			} else if (click || type == "focus" || focusedSeries != null) setSeries(seriesIdx, click ? { show: !s.show } : FOCUS_TRUE, true, syncOpts.setSeries);
		}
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
					if (mouseOwner == null || mouseOwner == self.uid) return listener.call(this, e);
				}
				on(ev, targ, handle);
				return handle;
			}
		}
		let fullWidCss = 0;
		let fullHgtCss = 0;
		let plotWidCss = 0;
		let plotHgtCss = 0;
		let plotLftCss = 0;
		let plotTopCss = 0;
		let plotLft = 0;
		let plotTop = 0;
		let plotWid = 0;
		let plotHgt = 0;
		let canToCssX = 1;
		let canToCssY = 1;
		self.bbox = {
			left: 0,
			top: 0,
			width: 0,
			height: 0
		};
		const stackDirty = /* @__PURE__ */ new Set();
		let shouldSetScales = false;
		let shouldSetCanvas = false;
		let shouldLayout = false;
		let forceAxes = false;
		let shouldSetCursor = true;
		let shouldSetLegend = true;
		function setSize({ width, height }) {
			if (width != self.width || height != self.height) {
				self.width = fullWidCss = width;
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
					let size;
					if (reserve) size = axis._sizeHint;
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
			let pxOff = incrRound(off * pxRatio$1, .5);
			let pxDim = incrRound(dim * pxRatio$1, .5);
			let bb = self.bbox;
			if (ori == 0) {
				plotLftCss = off;
				plotWidCss = dim;
				plotLft = bb.left = pxOff;
				plotWid = bb.width = pxDim;
			} else {
				plotTopCss = off;
				plotHgtCss = dim;
				plotTop = bb.top = pxOff;
				plotHgt = bb.height = pxDim;
			}
			return dim;
		}
		function resetPaths(s) {
			s._paths = null;
			s.points._paths = null;
		}
		function resetScalePaths(changed) {
			for (let i = 1; i < series.length; i++) {
				let s = series[i];
				if (mode == 2 ? s.facets.some((f) => changed[f.scale]) : changed[s.scale]) resetPaths(s);
			}
		}
		function needsCursorData() {
			return cursorDists != null || liveCandidates != null;
		}
		function refreshScaleCursorAndLegend() {
			if (cursor.left >= 0 && (showCursor || needsCursorData())) shouldSetCursor = shouldSetLegend = true;
			shouldSelectLegend ||= liveCandidates != null;
		}
		const splitKeys = [];
		function calcTicks(ori, sizes, changedY) {
			let dim = calcPlotDim(ori, sizes);
			for (let k in scales) {
				let sc = scales[k];
				if (sc._raw == null || sc.ori != ori) continue;
				let axis = axes[sc.axis];
				let [rawMin, rawMax] = sc._raw;
				let space = ori == 0 && isFullyExplicit(rawMin, rawMax) ? axis.space(self, sc.axis, rawMin, rawMax, dim) : void 0;
				let result = sc._grid = rangeY(rawMin, rawMax, dim, sc._policy, axis.ramp, axis.exact, space);
				let min = result?.min ?? null;
				let max = result?.max ?? null;
				if (sc.min != min || sc.max != max) {
					sc.min = sc._min = min;
					sc.max = sc._max = max;
					changedY.push(k);
				}
			}
			axesCalc(self, ori, dim, data0, _tzDate, ms == 1 ? timeAxisMarkMs : timeAxisMarkS, splitKeys);
		}
		function updateLayout() {
			let pxRatioChanged = pxRatio$1 != self.pxRatio;
			if (pxRatioChanged) {
				pxRatio$1 = self.pxRatio;
				axes.forEach((axis) => {
					if (axis.show) syncAxisFonts(axis, pxRatio$1);
					axis._valueWidths = null;
				});
			}
			let prevLeft = plotLftCss;
			let prevTop = plotTopCss;
			let prevWidth = plotWidCss;
			let prevHeight = plotHgtCss;
			let axesChanged = false;
			let early = false;
			let sizes = [
				0,
				0,
				0,
				0
			];
			sidesWithAxes = 0;
			axes.forEach((axis) => {
				let sc = scales[axis.scale];
				let show = axis.show && (sc._raw != null ? sc._raw[0] : sc.min) != null;
				axesChanged = axesChanged || axis._show != show;
				axis._show = show;
				if (!show) axis._splits = axis._values = axis._emphs = axis._valueWidths = null;
				else {
					if (forceAxes) axis._splits = null;
					let hint = axis._sizeHint;
					early ||= hint == null;
					if ((hint ?? axisSizeHint) > 0 || axis.label != null && axis.labelSize > 0) sidesWithAxes |= 1 << axis.side;
				}
			});
			let changedY = [];
			padding.forEach((p, i) => {
				_padding[i] = isArr(p) ? p[0] : p ?? autoPadSide(i);
			});
			if (early) {
				sizeAxes(1, sizes, true);
				calcTicks(0, sizes, changedY);
				sizes[1] = sizes[3] = 0;
			}
			axesChanged = sizeAxes(0, sizes) || axesChanged;
			calcTicks(1, sizes, changedY);
			axesChanged = sizeAxes(1, sizes) || axesChanged;
			if (!early) calcTicks(0, sizes, changedY);
			resolvePadding(self, sizes[3], sizes[1]);
			calcPlotDim(0, sizes);
			axesChanged = calcAxesRects() || axesChanged;
			let plotChanged = plotLftCss != prevLeft || plotTopCss != prevTop || plotWidCss != prevWidth || plotHgtCss != prevHeight;
			let resized = shouldSetCanvas;
			forceAxes = shouldLayout = shouldSetCanvas = false;
			if (resized) setCanvasSize();
			if (plotChanged || pxRatioChanged) resetYSeries(false);
			else if (changedY.length) {
				let changed = Object.create(null);
				for (let k of changedY) changed[k] = true;
				resetScalePaths(changed);
			}
			if (changedY.length) refreshScaleCursorAndLegend();
			if (plotChanged) resizeOverlays(prevWidth, prevHeight);
			if (showCursor && !shouldSetCursor && (plotChanged || resized)) syncCursorPoints();
			if (resized || plotChanged || axesChanged) {
				shouldSelectLegend ||= liveCandidates != null;
				applyLayout(plotChanged, axesChanged);
				fire("setSize");
			}
			for (let k of changedY) fire("setScale", k);
		}
		function calcAxesRects() {
			let changed = false;
			let offsets = [
				plotTopCss,
				plotLftCss + plotWidCss,
				plotTopCss + plotHgtCss,
				plotLftCss
			];
			axes.forEach((axis) => {
				if (axis._prevValues) axis._prevValues = axis._valueWidths = null;
				if (axis._show) {
					let side = axis.side;
					let dir = side == 0 || side == 3 ? -1 : 1;
					let pos = offsets[side];
					offsets[side] += axis._size * dir;
					if (axis.label != null) offsets[side] += axis.labelSize * dir;
					changed ||= pos != axis._pos;
					axis._pos = pos;
				}
			});
			return changed;
		}
		if (cursor.dataIdx == null) {
			let hov = cursor.hover;
			let skip = hov.skip = new Set(hov.skip).add(void 0);
			let skipped = skip.size == 1 ? isUndef : skip.size == 2 && skip.has(null) ? (v) => v == null : (v) => skip.has(v);
			let hasProx = hov.prox != null;
			let prox = hov.prox = fnOrSelf(hov.prox);
			let bias = hov.bias ??= 0;
			function nextIdx(values, idx, dir) {
				while (dir < 0 ? --idx >= i0 : ++idx <= i1) if (!skipped(values[idx])) return idx;
				return null;
			}
			cursor.dataIdx = (self, seriesIdx, cursorIdx, valAtPosX) => {
				if (seriesIdx == 0) return cursorIdx;
				let limit = hasProx ? prox(self, seriesIdx, cursorIdx, valAtPosX) ?? 1e400 : inf;
				let withProx = limit >= 0 && limit < 1e400;
				let xDim = xIsH ? plotWidCss : plotHgtCss;
				let cursorLft = cursor.left;
				let xValues = data[0];
				let yValues = data[seriesIdx];
				if (!skipped(yValues[cursorIdx])) return withProx && abs(cursorLft - valToPosX(xValues[cursorIdx], scaleX, xDim, 0)) > limit ? null : cursorIdx;
				let left = bias == 0 || bias == -1 ? nextIdx(yValues, cursorIdx, -1) : null;
				let right = bias == 0 || bias == 1 ? nextIdx(yValues, cursorIdx, 1) : null;
				if (!withProx) return right == null || left != null && cursorIdx - left <= right - cursorIdx ? left : right;
				let dl = left == null ? inf : cursorLft - valToPosX(xValues[left], scaleX, xDim, 0);
				let dr = right == null ? inf : valToPosX(xValues[right], scaleX, xDim, 0) - cursorLft;
				return dl <= dr ? dl <= limit ? left : null : dr <= limit ? right : null;
			};
		}
		cursor.idxs = activeIdxs;
		const cursorDists = cursor.dists = cursor.trackDists ? [] : null;
		cursor._lock = false;
		let points = cursor.points;
		points.size = fnOrSelf(points.size);
		points.width = fnOrSelf(points.width);
		initStrokeFill(points);
		const focus = self.focus = assign({
			alpha: .3,
			promote: false
		}, opts.focus, cursor.focus);
		const cursorFocus = focus.prox >= 0;
		const cursorOnePt = points.one;
		const cursorPts = [];
		let cursorPtSeries = null;
		let cursorPtMembers = null;
		function syncCursorPointLegend(order) {
			const restricted = order.length < series.length - 1;
			if (!restricted && !cursorPtMembers?.length) return;
			if (restricted) {
				cursorPtMembers ??= [];
				cursorPtMembers.length = series.length;
				cursorPtMembers.fill(false);
				for (let si of order) cursorPtMembers[si] = true;
			}
			for (let i = 0; i < cursorPts.length; i++) {
				let pt = cursorPts[i];
				if (pt != null) setClass(pt.el, LEGEND_EXCLUDE, restricted && !cursorPtMembers[cursorOnePt ? cursorPtSeries : i]);
			}
			if (!restricted) cursorPtMembers.length = 0;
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
				let pt = {
					el,
					box: null
				};
				setClass(el, CURSOR_PT);
				setClass(el, s.class);
				moveCursorEl(pt);
				over.insertBefore(el, cursorPts[si]?.el);
				return pt;
			}
		}
		function initSeries(s, i) {
			if (i > 0) {
				s._barSpan = null;
				resetSeriesBands(s);
			}
			s.scan = s.scan ?? s.auto ?? (mode == 2 || i > 0);
			if (mode == 1) s.idxs = idxs;
			else if (i > 0) s.facets.forEach((f) => {
				f.scan = f.scan ?? f.auto ?? true;
			});
			if (mode == 1 || i > 0) {
				let isTime = mode == 1 && scales[s.scale].time;
				let sv = s.value;
				s.value = isTime ? isStr(sv) ? timeSeriesVal(_tzDate, _fmtDate(sv)) : sv || (_timeSeriesVal ??= timeSeriesVal(_tzDate, _fmtDate("{YYYY}-{MM}-{DD} {h}:{mm}{aa}"))) : sv || _numSeriesVal;
				s.label = s.label || (isTime ? "Time" : "Value");
			}
			if (cursorOnePt || i > 0) initSeriesPaths(s, pxAlign);
			activeIdxs.splice(i, 0, null);
			cursorDists?.splice(i, 0, inf);
			if (showCursor && (!cursorOnePt || i == 0)) cursorPts.splice(i, 0, i > 0 || cursorOnePt ? initCursorPt(s, i) : null);
			focusedSeries != null && setSeriesFocus(s, i);
		}
		function spliceLegendSeries(...args) {
			legend.values.splice(...args);
			if (showTooltip) for (let group of liveViews) group.opts.values.splice(...args);
			shouldSelectLegend = true;
			shouldRenderLegend = hasLegendView;
			shouldSetLegendColumns = live;
		}
		function addSeries(opts, si) {
			si ??= series.length;
			opts = assign(makeSeries(si) ?? {}, opts);
			clearDispCache();
			series.splice(si, 0, opts);
			invalidateBandGroups();
			spliceLegendSeries(si, 0, null);
			initSeries(series[si], si);
			if (cursorPtSeries != null && cursorPtSeries >= si) {
				cursorPtSeries++;
				shouldSetCursor = true;
			}
			requestLegendUpdate();
			fire("addSeries", si);
		}
		self.addSeries = hasStack ? noop : addSeries;
		function delSeries(i) {
			clearDispCache();
			series.splice(i, 1);
			invalidateBandGroups();
			spliceLegendSeries(i, 1);
			requestLegendUpdate();
			activeIdxs.splice(i, 1);
			cursorDists?.splice(i, 1);
			if (showCursor) cursorPts.splice(i, 1)[0]?.el.remove();
			if (cursorPtSeries != null && cursorPtSeries >= i) {
				cursorPtSeries = cursorPtSeries == i ? null : cursorPtSeries - 1;
				cursorPtSeries ?? syncCursorPoints();
				shouldSetCursor = true;
			}
			fire("delSeries", i);
		}
		self.delSeries = hasStack ? noop : delSeries;
		const axisSizeHint = 50;
		let sidesWithAxes = 0;
		function initAxisStroke(lines) {
			lines.stroke = fnOrSelf(lines.stroke);
		}
		function initAxis(axis, i) {
			axis._show = axis.show;
			if (axis.show) {
				let isVt = axis.side % 2;
				let sc = scales[axis.scale];
				let { distr, log } = sc;
				if (sc.axis === i) sc._tickFit = (mode == 2 || axis.scale != xScaleKey) && sc.ori == isVt && distr == 1 && !sc.time && sc._policy != null && axis.incrs == null && (!isVt || opts.axes?.[i]?.space == null);
				let isTime = sc.time;
				let size = axis.size ?? (isVt ? axisSize : axisSizeHint);
				let dynamic = isFn(size);
				axis._sizeHint = dynamic ? isVt ? axisSizeHint : null : size;
				splitKeys[i] = {
					fn: isFn(axis.splits),
					dim: isFn(axis.space) || isFn(axis.incrs) ? -1 : 0
				};
				axis.size = fnOrSelf(size);
				axis.space = fnOrSelf(axis.space);
				axis.rotate = fnOrSelf(axis.rotate);
				let logExp = axis._log = distr == 3 && axis.logExp && (log == 2 ? log2 : log10);
				axis.incrs = fnOrSelf(axis.incrs || (logExp ? log == 2 ? binIncrs : log10ExpIncrs : distr == 2 ? wholeIncrs : isTime ? ms == 1 ? timeIncrsMs : timeIncrsS : numIncrs));
				axis.splits = fnOrSelf(axis.splits || (isTime && distr == 1 ? (ms == 1 ? timeAxisSplitsMs : timeAxisSplitsS)(_tzDate) : distr == 3 ? logAxisSplits : distr == 4 ? asinhAxisSplits : numAxisSplits));
				initAxisStroke(axis);
				initAxisStroke(axis.grid);
				initAxisStroke(axis.ticks);
				initAxisStroke(axis.border);
				let av = axis.values;
				let emph = axis.emph;
				axis.values = !(isTime && (isArr(av) ? isArr(av[0]) : !isFn(av))) ? fnOrSelf(av || _numAxisVals) : av != null ? timeAxisVals(_tzDate, timeAxisStamps(isStr(av) ? [[0, av]] : av, _fmtDate)) : _timeAxisVals ??= timeAxisVals(_tzDate, timeAxisStamps(ms == 1 ? _timeAxisStampsMs : _timeAxisStampsS, _fmtDate));
				if (emph?.show && emph.stroke != null) initAxisStroke(emph);
				axis.filter ||= !logExp && (distr == 3 || distr == 4) ? log == 2 ? log2AxisValsFilt : log10AxisValsFilt : retArg1;
				syncAxisFonts(axis, pxRatio$1);
				axis.labelGap ??= isVt ? 8 : 0;
				axis.labelSize ??= isVt ? (axis.labelFont[2] ?? 12) + axis.labelGap : 30;
				axis._size = 0;
				axis._space = axis._rotate = axis._found = axis._splits = axis._emphs = axis._values = axis._prevValues = axis._valueWidths = null;
				if (domRoot && axis.dom && (dynamic || size > 0)) axis._el = placeDiv(AXIS, wrap);
			}
		}
		function autoPadSide(side) {
			if (sidesWithAxes & 1 << side) return side % 2 ? 12 : 0;
			return side % 2 ? sidesWithAxes & 5 ? round(axisSizeHint / 2) : 0 : sidesWithAxes & 10 ? round(axisSizeHint / 3) : 0;
		}
		const padding = self.padding = (opts.padding || [
			null,
			null,
			null,
			null
		]).slice();
		const _padding = self._padding = [
			0,
			0,
			0,
			0
		];
		let dataLen;
		const idxs = mode == 1 ? [] : null;
		let i0 = null;
		let i1 = null;
		let data0 = null;
		let viaAutoScaleX = false;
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
				if (scaleData == rawData) scaleData = scaleData.slice();
				let _data0 = self._data?.[0];
				if (_data0?.length != dataLen) {
					_data0 = Array(dataLen);
					for (let i = 0; i < dataLen; i++) _data0[i] = i;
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
			if (rawData !== self.data) clearDispCache();
			if (mode == 2) {
				self.data = self._data = data = rawData;
				dataLen = 0;
				for (let i = 1; i < series.length; i++) dataLen += data[i][0].length;
			} else {
				self.data = rawData;
				data0 = rawData[0];
				dataLen = data0.length;
				setScaleData();
			}
			resetYSeries(true);
			let reselect = needsCursorData();
			shouldSelectLegend ||= reselect;
			if (reselect || showTooltip) refreshDataCursorAndLegend();
			requestLegendUpdate();
			fire("setData");
			if (xScaleDistr == 2) forceAxes = true;
			else splitKeys.forEach((key) => {
				if (key.fn) key.force = null;
			});
			if (_resetScales !== false) {
				if (scaleX.auto(self, viaAutoScaleX)) autoScaleX();
				else reuseX(false);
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
			dash ??= EMPTY_ARR;
			cap ??= "butt";
			if (stroke !== ctxStroke) ctx.strokeStyle = ctxStroke = stroke;
			if (width != ctxWidth) ctx.lineWidth = ctxWidth = width;
			if (ctxJoin == null) ctx.lineJoin = ctxJoin = "round";
			if (cap != ctxCap) ctx.lineCap = ctxCap = cap;
			if (dash != ctxDash) ctx.setLineDash(ctxDash = dash);
		}
		function translateOffset(offset) {
			if (offset != 0) ctx.translate(offset, offset);
		}
		function setFontStyle(font, fill, align, baseline) {
			if (fill !== ctxFill) ctx.fillStyle = ctxFill = fill;
			if (font != ctxFont) ctx.font = ctxFont = font;
			if (align != ctxAlign) ctx.textAlign = ctxAlign = align;
			if (baseline != ctxBaseline) ctx.textBaseline = ctxBaseline = baseline;
		}
		function scanRange(key, result, request, lo, hi) {
			if (isFullyExplicit(request.min, request.max)) return;
			let sc = scales[key];
			let minMax = sc.scan(self, key, lo, hi, viaAutoScaleX);
			if (result == null) {
				sc._raw = [minMax[0], minMax[1]];
				shouldLayout = true;
			} else {
				if (sc.distr == 4) result._scanAbs = minMax[2];
				if (!applyCalculatedRange(result, request, sc.range(self, minMax[0], minMax[1], key), sc)) return;
			}
			sc._lock = false;
		}
		const AUTOSCALE = {
			min: null,
			max: null
		};
		function invalidateScale(key) {
			let sc = scales[key];
			let pending = pendScales[key];
			if (sc.from == null && !sc._lock && (pending == null || pending.redraw)) {
				pendScales[key] = AUTOSCALE;
				shouldSetScales = true;
			}
		}
		function setScales() {
			let xRequest = pendScales[xScaleKey];
			let resetX = xRequest != null && xRequest !== AUTOSCALE && !xRequest.redraw && isFullyImplicit(xRequest.min, xRequest.max);
			for (let k in scales) {
				let sc = scales[k];
				if (sc.from == null && pendScales[k] == null && (sc.min == null || pendScales[xScaleKey] != null && sc.auto(self, viaAutoScaleX) && (!sc._lock || resetX))) pendScales[k] = AUTOSCALE;
			}
			let xUpdate = pendScales[xScaleKey];
			let windowChanged = mode == 1 && xUpdate != null && !xUpdate.redraw;
			let resetKey, resetKeys;
			for (let k in scales) {
				let sc = scales[k];
				if (sc.from != null && pendScales[sc.from] != null) pendScales[k] = AUTOSCALE;
				if (windowChanged ? k != xScaleKey : redrawDirty.has(k)) {
					let psc = pendScales[k];
					if (sc.distr == 4 || psc != null && !isFullyExplicit(psc.min, psc.max)) {
						redrawDirty.delete(k);
						if (resetKey == null) resetKey = k;
						else (resetKeys ??= /* @__PURE__ */ new Set()).add(k);
					} else redrawDirty.add(k);
				}
			}
			if (xUpdate != null || resetKey != null) resetYSeries(false, resetKeys, xUpdate != null, resetKey);
			let results = {};
			for (let k in pendScales) {
				let request = pendScales[k];
				if (request != null) {
					let sc = scales[k];
					if (sc._raw != null) {
						shouldLayout = true;
						sc._raw = null;
					}
					if (isFullyExplicit(request.min, request.max)) {
						if (!request.redraw) sc._lock = true;
						results[k] = request;
						continue;
					}
					let result = results[k] = sc._tickFit && isFullyImplicit(request.min, request.max) ? null : {};
					if (dataLen == 0 && sc.from == null) scanRange(k, result, request);
				}
			}
			if (dataLen > 0) {
				if (mode == 1 && xUpdate != null) {
					let xRange = results[xScaleKey];
					scanRange(xScaleKey, xRange, xUpdate);
					i0 = closestIdx(xRange.min, data[0]);
					i1 = closestIdx(xRange.max, data[0]);
					if (i1 - i0 > 1) {
						if (data[0][i0] < xRange.min) i0++;
						if (data[0][i1] > xRange.max) i1--;
					}
					idxs[0] = i0;
					idxs[1] = i1;
					series[0].min = data0[i0];
					series[0].max = data0[i1];
				}
				for (let k in results) if (scales[k].from == null && (mode == 2 || k != xScaleKey)) scanRange(k, results[k], pendScales[k], i0, i1);
			}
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
			self._ranges = results;
			try {
				for (let k in results) {
					let result = results[k];
					if (result == null) continue;
					let sc = scales[k];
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
			} finally {
				self._ranges = null;
			}
			if (anyChanged) {
				if (xUpdate == null) resetScalePaths(changed);
				shouldLayout = true;
				for (let k in changed) fire("setScale", k);
				refreshScaleCursorAndLegend();
			}
			for (let k in pendScales) pendScales[k] = null;
		}
		const bandEnds = [];
		const nextBand = [];
		const bandHasData = [];
		let bandGroupsDirty = true;
		let stackOrder = EMPTY_ARR;
		function invalidateBandGroups() {
			if (bandEnds.length) for (let i = 1; i < series.length; i++) resetSeriesBands(series[i]);
			bandGroupsDirty = true;
			bandEnds.length = nextBand.length = bandHasData.length = 0;
		}
		function prepareBands() {
			bandEnds.length = bands.length ? series.length : 0;
			bandEnds.fill(0);
			nextBand.length = bandHasData.length = bands.length;
			bandHasData.fill(false);
			for (let bi = bands.length - 1; bi >= 0; bi--) {
				let b = bands[bi];
				let si = b.series[0];
				let s = series[si];
				if ((nextBand[bi] = s._band ?? -1) == -1) s._bandFill = b.dir;
				s._band = bi;
				let to = b.series[1] ?? si;
				if (to != si) series[to]._bandClip |= b.dir == 1 ? 1 : 2;
				let lo = min(si, to);
				let hi = max(si, to);
				bandEnds[lo] = max(bandEnds[lo], hi);
			}
			for (let i = 1; i < bandEnds.length; i++) {
				let end = bandEnds[i];
				if (end > 0) {
					for (let j = i + 1; j <= end; j++) end = max(end, bandEnds[j]);
					if (hasStack) bandEnds.fill(end, i, end + 1);
					else bandEnds[i] = end;
					i = end;
				}
			}
			stackOrder = hasStack && bands.length ? stackStrokeOrder(stackGroups, series, bandEnds) : EMPTY_ARR;
			bandGroupsDirty = false;
		}
		function setCtxAlpha(alpha) {
			let prev = ctxAlpha;
			if (prev != alpha) ctx.globalAlpha = ctxAlpha = alpha;
			return prev;
		}
		function drawSeries() {
			let anyFocus = series.some((s) => s._focus);
			if (anyFocus) setCtxAlpha(focus.alpha);
			for (let i = 1; i < series.length; i++) {
				let s = series[i];
				if (!s.show) continue;
				seriesStroke(self, i);
				s._fill = s.fill(self, i);
				if (s._paths == null) {
					let prevAlpha = setCtxAlpha(s.alpha);
					let lo = 0, hi;
					if (mode == 2) hi = data[i][0].length - 1;
					else {
						let ys = data[i];
						let last = dataLen - 1;
						lo = clamp(i0 - 1, 0, last);
						hi = clamp(i1 + 1, 0, last);
						while (ys[lo] == null && lo > 0) lo--;
						while (ys[hi] == null && hi < last) hi++;
					}
					s._paths = s.paths(self, i, lo, hi);
					setCtxAlpha(prevAlpha);
				}
			}
			let passes = anyFocus && focus.promote ? 2 : 1;
			for (let pass = 0; pass < passes; pass++) for (let i = 1; i < series.length; i++) {
				let end = bandEnds[i] || i;
				let focused = false;
				if (passes == 2) for (let j = i; j <= end && !focused; j++) focused = series[j].show && !!series[j]._focus;
				if (focused == (pass == 1)) {
					if (bandEnds[i] > 0) {
						for (let j = i; j <= end; j++) drawSeriesPart(j, 1, false);
						for (let j = i; j <= end; j++) drawSeriesPart(stackOrder[j] ?? j, 2, false);
						for (let j = i; j <= end; j++) drawSeriesPart(j, 0, true);
					} else drawSeriesPart(i, CLIP_FILL_STROKE, true);
				}
				i = end;
			}
			if (anyFocus) setCtxAlpha(1);
		}
		function drawSeriesPart(i, draw, _points) {
			let s = series[i];
			if (s.show) {
				let prevAlpha = setCtxAlpha(s.alpha);
				draw != 0 && s._paths != null && drawPath(i, null, draw);
				if (_points && true) {
					let p = s.points;
					let gaps = s._paths != null ? s._paths.gaps : null;
					let idx0 = mode == 2 ? 0 : i0;
					let idx1 = mode == 2 ? data[i][0].length - 1 : i1;
					let show = p.show(self, i, idx0, idx1, gaps);
					let idxs = p.filter(self, i, show, gaps);
					if (show || idxs || cursorPts[cursorOnePt ? 0 : i]) {
						p._stroke = p.stroke(self, i) ?? s._fill;
						p._fill = p.fill(self, i);
					}
					if (show || idxs) {
						let path = p.paths(self, i, idx0, idx1, idxs);
						if (path != null) drawPath(i, path);
					}
				}
				setCtxAlpha(prevAlpha);
				_points && fire("drawSeries", i);
			}
		}
		function drawPath(si, pointPaths, draw = CLIP_FILL_STROKE) {
			let s = pointPaths ? series[si].points : series[si];
			let { stroke, fill, clip, flags, _stroke: strokeStyle = s._stroke, _fill: fillStyle = s._fill } = pointPaths ?? s._paths;
			let width = roundDec(s.width * pxRatio$1, 3);
			let offset = pxOffset(width, s.pxAlign);
			let drawFill = draw & 1;
			if (!(draw & 2) || !(width > 0) || !hasPaint(stroke, strokeStyle)) stroke = null;
			if (pointPaths) fillStyle ??= width > 0 ? "#fff" : strokeStyle;
			if (!drawFill && stroke == null) return;
			let { dash, cap } = s;
			let boundsClip = pointPaths ? clip : null;
			let gapsClip = pointPaths ? null : clip;
			let painted = false;
			let bi = !pointPaths && flags != 0 ? s._band ?? -1 : -1;
			do {
				let b = bi == -1 ? null : bands[bi];
				let bandClip = null;
				let sj = b?.series[1];
				if (sj != null) {
					let lower = series[sj];
					let lowerClip = lower._paths?.band;
					if (isArr(lowerClip)) lowerClip = b.dir == 1 ? lowerClip[0] : lowerClip[1];
					if (drawFill) bandHasData[bi] = lower.show && lowerClip != null && hasData(data[sj], i0, i1);
					if (bandHasData[bi] && draw & flags) bandClip = lowerClip;
				}
				let _fillStyle = fillStyle;
				if (b && drawFill) _fillStyle = sj == null || bandHasData[bi] ? b.fill(self, bi) || fillStyle : null;
				let gapsClip2 = bandClip && series[sj]._paths.clip;
				let fillPath = drawFill && hasPaint(fill, _fillStyle) ? fill : null;
				if (stroke == null && fillPath == null) continue;
				if (!painted) {
					painted = true;
					if (!pointPaths) {
						boundsClip = new Path2D();
						boundsClip.rect(plotLft - width / 2, plotTop - width / 2, plotWid + width, plotHgt + width);
					}
					translateOffset(offset);
				}
				strokeFill(strokeStyle, width, dash, cap, _fillStyle, stroke, fillPath, flags, boundsClip, gapsClip, gapsClip2, bandClip, !pointPaths && (sj == null || bandClip) ? si : null, b, offset);
			} while (bi != -1 && (bi = nextBand[bi]) != -1);
			if (painted) translateOffset(-offset);
		}
		function isolatedFillPaths(si, band, offset) {
			const sj = band?.series[1];
			let paths = series[si]._paths, lower = series[sj];
			let a = paths._isolated, b = lower ? lower._paths._isolated : EMPTY_ARR;
			if (lower && mode != 1 || !a || !b || !(a.length || b.length)) return;
			if (!lower && paths._area?.[2] === offset) return paths._area;
			return orient(self, si, (s, xs, ys, sx, sy, posX, posY, xOff, yOff, xDim, yDim, moveTo, lineTo, rect) => {
				let left = ceil(xOff), right = floor(xOff + xDim) - 1;
				if (left > right) return;
				let dir = lower && band.dir * sy.dir * (sx.ori ? 1 : -1);
				let top = yOff - offset;
				let boundY = (y) => clamp(y, top, top + yDim);
				let base = boundY(paths._base);
				let fill, clip;
				for (let idxs of [a, b]) for (let i of idxs) {
					let x = xs[i], hi = ys[i], lo = lower ? data[sj][i] : base;
					if (x < sx.min || x > sx.max || hi == null || lo == null) continue;
					hi = boundY(s.pxRound(posY(hi, sy, yDim, yOff)));
					if (lower) lo = boundY(lower.pxRound(posY(lo, scales[lower.scale], yDim, yOff)));
					let h = lo - hi;
					if (lower ? h * dir > 0 : h) {
						x = clamp(floor(s.pxRound(posX(x, sx, xDim, xOff)) + offset), left, right) - offset;
						fill ??= lower ? new Path2D() : new Path2D(paths.fill);
						if (!lower && sx.ori == 1) rect(fill, x, lo, 1, -h);
						else rect(fill, x, hi, 1, h);
						if (!lower && paths.clip) rect(clip ??= new Path2D(paths.clip), x, min(hi, lo), 1, abs(h));
					}
				}
				if (fill) return lower ? [fill] : paths._area = [
					fill,
					clip,
					offset
				];
			});
		}
		const CLIP_FILL_STROKE = 3;
		function strokeFill(strokeStyle, lineWidth, lineDash, lineCap, fillStyle, strokePath, fillPath, flags, boundsClip, gapsClip, gapsClip2, bandClip, isolatedSi, band, offset) {
			let canFill = fillPath != null;
			if (strokePath != null) setCtxStroke(strokeStyle, lineWidth, lineDash, lineCap);
			if (canFill) {
				let fill = fillStyle ?? "#0000";
				if (fill !== ctxFill) ctx.fillStyle = ctxFill = fill;
			}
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
					canFill = bandClip != null;
				}
				gapsClip && ctx.clip(gapsClip);
			}
			if (bandClip) {
				ctx.clip(bandClip);
				flags & 1 && gapsClip2 && ctx.clip(gapsClip2);
			}
			canFill && paintPath(fillPath, true);
			strokePath != null && paintPath(strokePath, false);
			if (boundsClip) ctx.restore();
		}
		function doFill(path) {
			ctx.fill(path);
		}
		function doStroke(path) {
			ctx.stroke(path);
		}
		function paintPath(path, fill) {
			const paint = fill ? doFill : doStroke;
			if (path.forEach) path.forEach((paths, style) => {
				if (fill) ctx.fillStyle = style;
				else ctx.strokeStyle = style;
				if (isArr(paths)) paths.forEach(paint);
				else paint(paths);
			});
			else paint(path);
		}
		function drawOrthoLines(lines, axisIdx, offs, filts, ori, pos0, len, flags) {
			let stroke;
			let pos1 = pos0 + len;
			for (let pass = 0; pass < (flags ? 2 : 1); pass++) {
				let style = pass ? axes[axisIdx].emph : lines;
				if (style.stroke) stroke = style.stroke(self, axisIdx);
				let width = roundDec((style.width ?? lines.width) * pxRatio$1, 3);
				let offset = pxAlign == 1 ? width % 2 / 2 : 0;
				translateOffset(offset);
				setCtxStroke(stroke, width, style.dash ?? lines.dash, lines.cap);
				ctx.beginPath();
				for (let i = 0; i < offs.length; i++) if (filts[i] != null && (!flags || flags[i] == pass)) {
					let off = offs[i];
					ctx.moveTo(ori ? pos0 : off, ori ? off : pos0);
					ctx.lineTo(ori ? pos1 : off, ori ? off : pos1);
				}
				ctx.stroke();
				translateOffset(-offset);
			}
		}
		const canOffs = [];
		function drawAxesGrid() {
			for (let i = 0; i < axes.length; i++) {
				let axis = axes[i];
				if (!axis._show) continue;
				let side = axis.side;
				let ori = side % 2;
				let x, y;
				let fillStyle = axis.stroke(self, i);
				let shiftDir = side == 0 || side == 3 ? -1 : 1;
				let [_incr, _space] = axis._found;
				if (axis.label != null) {
					let lpos = axis._pos + axis._size * shiftDir;
					let baseLpos = round((lpos + axis.labelGap * shiftDir) * pxRatio$1);
					setFontStyle(axis.labelFont[0], fillStyle, "center", side == 2 ? "top" : BOTTOM);
					ctx.save();
					if (ori == 1) {
						x = y = 0;
						ctx.translate(baseLpos, round(plotTop + plotHgt / 2));
						ctx.rotate((side == 3 ? -PI : PI) / 2);
					} else {
						x = round(plotLft + plotWid / 2);
						y = baseLpos;
					}
					let _label = isFn(axis.label) ? axis.label(self, i, _incr, _space) : axis.label;
					ctx.fillText(_label, x, y);
					ctx.restore();
				}
				if (_space == 0) continue;
				let scale = scales[axis.scale];
				let plotDim = ori == 0 ? plotWid : plotHgt;
				let plotOff = ori == 0 ? plotLft : plotTop;
				let _splits = axis._splits;
				let ticks = axis.ticks;
				let splits = _splits;
				if (scale.distr == 2 && (ticks.show || axis.grid.show)) [splits, _incr] = ordinalTicks(splits, data0);
				let border = axis.border;
				let _tickSize = ticks.show ? ticks.size : 0;
				let tickSize = round(_tickSize * pxRatio$1);
				let axisGap = round((axis.alignTo == 2 ? axis._size - _tickSize - axis.gap : axis.gap) * pxRatio$1);
				let angle = axis._rotate * -PI / 180;
				let basePos = pxRound(axis._pos * pxRatio$1);
				x = y = basePos + (tickSize + axisGap) * shiftDir;
				let font = axis.font;
				let _emphs = axis._emphs;
				let emph = _emphs && axis.emph;
				let alt = emph?.font;
				let align = axis.align || (angle > 0 || side == 1 ? 1 : angle < 0 || side == 3 ? 2 : 0);
				let textAlign = align == 1 ? LEFT : align == 2 ? RIGHT : "center";
				let textBaseline = angle || ori == 1 ? "middle" : side == 2 ? "top" : BOTTOM;
				if (!alt) setFontStyle(font[0], fillStyle, textAlign, textBaseline);
				let lineHeight = font[1] * axis.lineGap;
				canOffs.length = _splits.length;
				for (let j = 0; j < canOffs.length; j++) canOffs[j] = pxRound(getPos(_splits[j], scale, plotDim, plotOff));
				let _values = axis._values;
				for (let i = 0; i < _values.length; i++) {
					let val = _values[i];
					if (val != null) {
						if (alt) setFontStyle((_emphs[i] ? alt : font)[0], fillStyle, textAlign, textBaseline);
						if (ori == 0) x = canOffs[i];
						else y = canOffs[i];
						val = "" + val;
						let _parts = val.indexOf("\n") == -1 ? null : val.split("\n");
						for (let j = 0; j < (_parts?.length ?? 1); j++) {
							let text = _parts?.[j] ?? val;
							if (angle) {
								ctx.save();
								ctx.translate(x, y + j * lineHeight);
								ctx.rotate(angle);
								ctx.fillText(text, 0, 0);
								ctx.restore();
							} else ctx.fillText(text, x, y + j * lineHeight);
						}
					}
				}
				let flags = emph && (emph.stroke || emph.width != null || emph.dash) ? _emphs : null;
				if (ticks.show) drawOrthoLines(ticks, i, canOffs, ticks.filter(self, splits, i, _space, _incr), ori, basePos, tickSize * shiftDir, flags);
				let grid = axis.grid;
				if (grid.show) drawOrthoLines(grid, i, canOffs, grid.filter(self, splits, i, _space, _incr), ori, ori == 0 ? plotTop : plotLft, ori == 0 ? plotHgt : plotWid, flags);
				if (border.show) drawOrthoLines(border, i, [basePos], [1], 1 - ori, plotOff, plotDim);
			}
			fire("drawAxes");
		}
		function resetExtrema(s) {
			s.min = s.max = null;
			if (s.minAbs !== void 0) s.minAbs = void 0;
		}
		function resetYSeries(all, keys, paths = true, key = null) {
			if (all) {
				redrawDirty.clear();
				if (series[0]?.minAbs !== void 0) series[0].minAbs = void 0;
			}
			for (let i = 1; i < series.length; i++) {
				let s = series[i];
				if (paths) resetPaths(s);
				if (all && s._barSpan) s._barSpan = null;
				if (all || key != null && s.scale == key || keys?.has(s.scale)) {
					resetExtrema(s);
					if (mode == 2) s.facets.forEach(resetExtrema);
				}
			}
		}
		let destroyed = false;
		let queuedCommit = false;
		function makeLegend(group) {
			const tip = group != null;
			const stats = !tip && showStats;
			if (!tip) shouldRenderLegend = true;
			return createLegend(self, tip ? tooltipPosition.parent : root, {
				tooltip: tip,
				legend: tip ? {
					...group.opts,
					live: true,
					mount: (_, el) => tooltipPosition.mount(group, el)
				} : legend,
				series,
				columns: stats ? legend.values[1] : (group ?? liveView).cols,
				multi: stats ? multiValStats : (group ?? liveView).multi,
				mode,
				cursorFocus,
				bind: cursor.bind,
				emit: handleLegendEvent
			});
		}
		function syncLegend(position = false) {
			if (shouldRenderLegend && (!shouldSelectLegend || !ready && shouldRenderStats)) {
				shouldRenderLegend = false;
				if (legendView && (!showStats || shouldRenderStats)) {
					shouldRenderStats = false;
					legendView.render(legend.values, focusedSeries);
					syncRect(true);
					position = true;
				}
				liveView?.table?.render(liveView.opts.values, focusedSeries);
			}
			if (position) tooltipPosition?.update();
		}
		let deferHooks = false;
		let hooksQueue = [];
		function flushHooks() {
			deferHooks = false;
			for (let args of hooksQueue) fire(...args);
			hooksQueue.length = 0;
		}
		function commit() {
			if (!queuedCommit) {
				let run = queuedCommit = () => {
					if (queuedCommit == run) _commit();
				};
				queueMicrotask(run);
			}
		}
		function batch(fn, _deferHooks = false) {
			queuedCommit = true;
			deferHooks = _deferHooks;
			fn(self);
			_commit();
			if (_deferHooks && hooksQueue.length) queueMicrotask(flushHooks);
		}
		self.batch = batch;
		function setCanvasSize() {
			setStylePx(wrap, WIDTH, fullWidCss);
			setStylePx(wrap, HEIGHT, fullHgtCss);
			let width = round(fullWidCss * pxRatio$1);
			let height = round(fullHgtCss * pxRatio$1);
			canToCssX = fullWidCss / width;
			canToCssY = fullHgtCss / height;
			let resizeX = !ready || can.width != width;
			let resizeY = !ready || can.height != height;
			if (resizeX) can.width = width;
			if (resizeY) can.height = height;
			if (resizeX || resizeY) resetCtxCache();
		}
		function resetCtxCache() {
			ctxStroke = ctxFill = ctxWidth = ctxJoin = ctxCap = ctxFont = ctxAlign = ctxBaseline = ctxDash = null;
			ctxAlpha = 1;
		}
		function onCtxRestored() {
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
			if (ctx2 == null || ctx2.isContextLost?.()) return false;
			onCanvas(off);
			can.replaceWith(can2);
			if (!domRoot) self.root = root = wrap = can2;
			can = can2;
			self.ctx = ctx = ctx2;
			onCanvas(on);
			resetCtxCache();
			return true;
		}
		function setPlotRect(el) {
			if (el != null) {
				setStylePx(el, LEFT, plotLftCss);
				setStylePx(el, "top", plotTopCss);
				setStylePx(el, WIDTH, plotWidCss);
				setStylePx(el, HEIGHT, plotHgtCss);
			}
		}
		function applyLayout(plotChanged, axesChanged) {
			if (plotChanged) {
				setPlotRect(under);
				setPlotRect(over);
			}
			if (plotChanged || axesChanged) axes.forEach(({ _el, _show, _size, _pos, side }) => {
				if (_el != null) {
					if (_show) {
						let posOffset = side == 3 || side == 0 ? _size : 0;
						let isVt = side % 2 == 1;
						setStylePx(_el, isVt ? LEFT : "top", _pos - posOffset);
						setStylePx(_el, isVt ? WIDTH : HEIGHT, _size);
						setStylePx(_el, isVt ? "top" : LEFT, isVt ? plotTopCss : plotLftCss);
						setStylePx(_el, isVt ? HEIGHT : WIDTH, isVt ? plotHgtCss : plotWidCss);
					}
					setClass(_el, OFF, !_show);
				}
			});
			syncRect(true);
		}
		function resizeOverlays(prevWidth, prevHeight) {
			let pctWid = plotWidCss / prevWidth;
			let pctHgt = plotHgtCss / prevHeight;
			if (!shouldSetCursor && cursor.left >= 0 && (showCursor || needsCursorData())) {
				cursor.left *= pctWid;
				cursor.top *= pctHgt;
				if (needsCursorData()) {
					mouseLeft1 = cursor.left;
					mouseTop1 = cursor.top;
					shouldSetCursor = shouldSetLegend = true;
				} else {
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
		function _commit() {
			if (destroyed) return;
			if (stackDirty.size > 0) {
				for (let k of stackDirty) redrawDirty.delete(k);
				resetYSeries(false, stackDirty);
				setScaleData();
				shouldSetScales = true;
			}
			if (shouldSetScales) {
				shouldRefreshStats = showStats;
				setScales();
				shouldSetScales = viaAutoScaleX = false;
			}
			if (shouldSetLegendColumns) {
				setLegendColumns();
				shouldSetLegend = true;
			}
			if (shouldRefreshStats) refreshStats();
			let initialHidden = false;
			if (!ready && showLegend) {
				if (!showStats) {
					if (shouldSetLegend) updateLegendValues();
					shouldSetLegend = false;
					selectLegend();
					initialHidden = shouldSetCursor && mouseLeft1 < 0 && mouseTop1 < 0;
				}
				legendView ??= makeLegend();
				syncLegend();
			}
			const hasSize = fullWidCss > 0 && fullHgtCss > 0;
			if (!ready && !hasSize) {
				queuedCommit = false;
				return;
			}
			if (shouldLayout || forceAxes) updateLayout();
			let didDraw = hasSize && (!ctx.isContextLost?.() || replaceLostCanvas());
			if (didDraw) {
				ctx.clearRect(0, 0, can.width, can.height);
				for (let i = 1; i < series.length; i++) {
					let s = series[i];
					if (s._stroke !== void 0) {
						s._stroke = void 0;
						s.points._stroke = s.points._fill = null;
					}
				}
				fire("drawClear");
				drawOrder.forEach((fn) => fn());
				fire("draw");
			}
			if (shouldSetSelect) {
				setSelect(select);
				shouldSetSelect = false;
			}
			queuedCommit = false;
			let update = shouldSetCursor && (showCursor || needsCursorData());
			if (update && !initialHidden) updateCursor(null, true, false);
			else if (shouldSetLegend && (showLive || liveCandidates != null)) setLegend();
			else {
				if (initialHidden) {
					shouldSetCursor = false;
					syncCursorLines();
				}
				const selectionChanged = selectLegend() && liveCandidates != null;
				syncLegend(true);
				if (initialHidden || selectionChanged) fire("setLegend");
				if (update) fire("setCursor");
			}
			if (!usePathCache) resetYSeries(false);
			if (!didDraw || queuedCommit) return;
			if (!useDataCache) clearDataCache();
			if (!ready) {
				ready = true;
				if (showTooltip) {
					tooltipPosition = createTooltip(self, plotWin, () => activeTooltip, () => rect);
					for (let group of liveViews) {
						group.table = makeLegend(group);
						group.table.render(group.opts.values, focusedSeries);
					}
				}
				self.status = 1;
				fire("ready");
			}
		}
		function clearDispCache() {
			self._disp = null;
		}
		function clearDataCache() {
			clearDispCache();
			let empty = mode == 1 ? emptyColumn : emptyFacets;
			self.data = self._data = data = (self.data ?? EMPTY_ARR).map(empty);
			self._base = null;
			data0 = mode == 1 ? data[0] : null;
			dataLen = 0;
			if (opts.data != null) opts.data = opts.data.map(empty);
		}
		self.clearCache = (targets) => {
			let paths = targets == null || targets.paths === true;
			let data = targets == null || targets.data === true;
			if (paths || data) invalidateBandGroups();
			if (paths) resetYSeries(false);
			if (data) clearDataCache();
		};
		function reuseX(ranged) {
			pendScales[xScaleKey] ??= {
				min: ranged ? null : scaleX.min,
				max: ranged ? null : scaleX.max,
				redraw: true
			};
			shouldSetScales = true;
		}
		self.redraw = (rebuildPaths, recalcAxes) => {
			forceAxes ||= recalcAxes;
			if (rebuildPaths !== false) reuseX(scaleX._raw != null);
			else usePathCache ??= true;
			commit();
		};
		function setRange(key, min, max) {
			if (scales[key].from == null) {
				if (isFullyExplicit(min, max) && min >= max) return;
				pendScales[key] = {
					min,
					max
				};
				shouldSetScales = true;
				commit();
			}
		}
		self.setRange = setRange;
		function setScale(key, opts) {
			setRange(key, opts.min, opts.max);
		}
		self.setScale = setScale;
		let vCursor, hCursor;
		function syncCursorLines() {
			vCursor && moveCursorEl(vCursor, round(cursor.left), 0);
			hCursor && moveCursorEl(hCursor, 0, round(cursor.top));
		}
		let rawMouseLeft0;
		let rawMouseTop0;
		let mouseLeft0;
		let mouseTop0;
		let mouseLeft1 = cursor.left;
		let mouseTop1 = cursor.top;
		let dragging = false;
		const drag = cursor.drag;
		drag.setRange = drag.setScale ?? drag.setRange;
		let dragX = drag.x;
		let dragY = drag.y;
		if (showCursor) {
			let x = cursor.x && { el: placeDiv("u-cursor-x", over) };
			let y = cursor.y && { el: placeDiv("u-cursor-y", over) };
			vCursor = xIsH ? x : y;
			hCursor = xIsH ? y : x;
		}
		const select = self.select = assign({
			show: true,
			over: true,
			left: 0,
			width: 0,
			top: 0,
			height: 0
		}, opts.select);
		const selectParent = select.over ? over : under;
		select.show = selectParent != null && select.show;
		const selectDiv = select.show ? placeDiv(SELECT, selectParent) : null;
		let shouldSetSelect = select.width > 0 || select.height > 0;
		function setSelect(opts, _fire) {
			if (select.show) {
				for (let prop in emptySelect) if (prop in opts) setStylePx(selectDiv, prop, select[prop] = opts[prop]);
				_fire !== false && fire("setSelect");
			}
		}
		self.setSelect = setSelect;
		function setSeriesShow(i, show) {
			let s = series[i];
			let showChanged = s.show != show;
			s.show = show;
			if (!show && (!cursorOnePt || i == cursorPtSeries)) {
				let pt = cursorPts[cursorOnePt ? 0 : i];
				pt != null && moveCursorEl(pt);
			}
			if (showChanged) {
				usePathCache ??= true;
				shouldRenderLegend = hasLegendView;
				shouldRenderStats = showStats;
				let reselect = liveCandidates != null;
				shouldSetLegend ||= showTooltip;
				shouldSelectLegend ||= reselect;
				if (cursorDists != null && !show) cursorDists[i] = inf;
				if (cursorOnePt || cursorDists != null || reselect || showTooltip) shouldSetCursor = cursor.left >= 0;
				if (stackedSeries[i]) {
					stackDirty.add(s.scale);
					if (stackedSeries[i].dir != 0) stackBandsDirty = true;
				}
			}
			if (mode == 2) {
				invalidateScale(s.facets[0].scale);
				invalidateScale(s.facets[1].scale);
			} else invalidateScale(s.scale);
			commit();
		}
		function setSeries(i, opts, _fire, _pub) {
			if (i != null && (i <= 0 || !series[i])) return;
			shouldRefreshStats = showStats;
			showStats && commit();
			if (opts.focus != null && setFocus(i) && shouldSelectLegend) commit();
			if (opts.show != null) {
				if (i == null) series.forEach((s, si) => {
					if (si > 0) setSeriesShow(si, opts.show);
				});
				else setSeriesShow(i, opts.show);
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
			if (bi == null) bands.length = 0;
			else bands.splice(bi, 1);
			invalidateBandGroups();
		}
		self.addBand = hasStack ? noop : addBand;
		self.setBand = hasStack ? noop : setBand;
		self.delBand = hasStack ? noop : delBand;
		let focusedSeries = null;
		const FOCUS_TRUE = { focus: true };
		function setSeriesFocus(s, i) {
			if (mode == 1 || i > 0) {
				let allFocused = focusedSeries == null;
				let isFocused = allFocused || i == 0 || s == focusedSeries;
				s._focus = allFocused ? null : isFocused;
				if (focus.alpha != 1) {
					s.alpha = isFocused ? 1 : focus.alpha;
					if (cursorPts[i] != null) cursorPts[i].el.style.opacity = s.alpha;
				}
			}
		}
		function setFocus(i) {
			let focused = i == null ? null : series[i];
			if (focused != focusedSeries) {
				focusedSeries = focused;
				series.forEach(setSeriesFocus);
				shouldSelectLegend ||= liveCandidates != null;
				shouldRenderLegend = hasLegendView;
				shouldRenderStats = showStats;
				if (focus.alpha != 1 || focus.promote) {
					usePathCache ??= true;
					commit();
				}
				return true;
			}
			return false;
		}
		function posToVal(pos, scale, can) {
			let sc = scales[scale];
			if (can) pos -= sc.ori == 1 ? plotTop : plotLft;
			let dim = can ? plotWid : plotWidCss;
			if (sc.ori == 1) {
				dim = can ? plotHgt : plotHgtCss;
				pos = dim - pos;
			}
			if (sc.dir == -1) pos = dim - pos;
			let _min = sc._min, _max = sc._max, pct = pos / dim;
			let sv = _min + (_max - _min) * pct;
			let distr = sc.distr;
			return distr == 3 ? pow(10, sv) : distr == 4 ? sinh(sv, sc._asinh) : distr == 100 ? sc.bwd(sv) : sv;
		}
		function closestIdxFromXpos(pos, can) {
			return closestIdx(posToVal(pos, xScaleKey, can), data[0], i0, i1);
		}
		self.valToIdx = (val) => closestIdx(val, data[0]);
		self.posToIdx = closestIdxFromXpos;
		self.posToVal = posToVal;
		self.valToPos = (val, scale, can) => scales[scale].ori == 0 ? getHPos(val, scales[scale], can ? plotWid : plotWidCss, can ? plotLft : 0) : getVPos(val, scales[scale], can ? plotHgt : plotHgtCss, can ? plotTop : 0);
		self.setCursor = (opts, _fire, _pub) => {
			mouseLeft1 = opts.left;
			mouseTop1 = opts.top;
			updateCursor(null, _fire, _pub);
		};
		function setSelH(off, dim) {
			setStylePx(selectDiv, LEFT, select.left = off);
			setStylePx(selectDiv, WIDTH, select.width = dim);
		}
		function setSelV(off, dim) {
			setStylePx(selectDiv, "top", select.top = off);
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
		const hasHit = (i) => activeIdxs[i] != null && series[i].show;
		const hitGroup = (group) => group.members.some(hasHit);
		function setLegend(opts, _fire) {
			if (shouldSetLegendColumns) setLegendColumns();
			if (opts != null) {
				if (opts.idxs) opts.idxs.forEach((idx, i) => activeIdxs[i] = idx);
				else if (!isUndef(opts.idx)) activeIdxs.fill(opts.idx);
			}
			if (showTooltip) {
				activeTooltip = liveViews.find(hitGroup);
				if (tooltips.length > 1 && activeTooltip != liveView) {
					liveView = activeTooltip;
					liveCandidates = liveView?.candidates;
					shouldSelectLegend = shouldRenderLegend = true;
				}
			}
			if (live && liveView) {
				liveView.opts.idx = opts == null && cursor.idx != null ? cursor.idx : activeIdxs[0];
				if (showLive) updateLegendValues();
			}
			selectLegend(liveCandidates != null);
			if (opts != null && showStats) selectLegend(true, true);
			shouldSetLegend = false;
			syncLegend(true);
			_fire !== false && fire("setLegend");
		}
		self.setLegend = setLegend;
		function updateLegendValues() {
			let changed = false;
			let j = 0;
			const { opts, members, multi, cols } = liveView;
			const end = members == null ? series.length : members.length + 1;
			for (let k = mode == 1 && !multi ? 0 : 1; k < end; k++) {
				let i = members == null || k == 0 ? k : members[k - 1];
				let s = series[i];
				let idx = activeIdxs[i];
				if (multi) {
					let vals = s.values(self, i, idx) ?? cols;
					opts.values[i] = showTooltip ? assign({}, vals) : vals;
					for (let key in cols) {
						let val = vals[key];
						changed ||= val !== legendValuesPrev[j];
						legendValuesPrev[j++] = val;
					}
				} else {
					let src = self.data[i];
					let val = s.value(self, idx == null ? null : (mode == 1 ? src : src[1])[idx], i, idx) ?? "--";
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
			if (cursor.left < 0 || s == null || !s.show || stackedSeries[si] && self.data[si]?.[idx] === 0) {
				moveCursorEl(pt);
				return;
			}
			if (box != null) {
				let { left, top, width, height } = box;
				moveCursorEl(pt, left, top, width <= 0 || height <= 0 || left + width <= 0 || top + height <= 0 || left >= plotWidCss || top >= plotHgtCss);
				return;
			}
			let sx, sy, xVal, yVal;
			if (mode == 1) {
				sx = scaleX;
				sy = scales[s.scale];
				xVal = data[0]?.[idx];
				yVal = data[si]?.[idx];
			} else {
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
				let offset = pxOffset(roundDec(sp.width * pxRatio$1, 3), sp.pxAlign);
				left = (x + offset) * canToCssX - plotLftCss;
				top = (y + offset) * canToCssY - plotTopCss;
			} else {
				left = ceil(left);
				top = ceil(top);
			}
			moveCursorEl(pt, left, top, off);
		}
		function placeCursorPoint(pt, si, size, fill, stroke) {
			styleCursorPoint(pt, size, fill, stroke);
			if (cursorOnePt && cursorPtSeries != si) {
				cursorPtSeries = si;
				if (cursorPtMembers?.length) setClass(pt.el, LEGEND_EXCLUDE, !cursorPtMembers[si]);
			}
			setCursorPointPos(pt, si);
		}
		function syncCursorPoints() {
			cursorPts.forEach((pt, i) => {
				if (pt != null) setCursorPointPos(pt, cursorOnePt ? cursorPtSeries : i);
			});
		}
		function updateCursor(src, _fire, _pub) {
			const forceCursor = shouldSetCursor;
			shouldSetCursor = false;
			const rawMouseLeft1 = mouseLeft1;
			const rawMouseTop1 = mouseTop1;
			if (mouseLeft1 < 0 && mouseTop1 < 0) mouseLeft1 = mouseTop1 = -10;
			else [mouseLeft1, mouseTop1] = cursor.move(self, mouseLeft1, mouseTop1);
			cursor.left = mouseLeft1;
			cursor.top = mouseTop1;
			if (showCursor) syncCursorLines();
			let idx;
			let noDataInRange = i0 > i1;
			let closestDist = inf;
			let closestSeries = null;
			let cursorHidden = mouseLeft1 < 0 || dataLen == 0 || noDataInRange;
			cursorDists?.fill(inf);
			let xDim = xIsH ? plotWidCss : plotHgtCss;
			let yDim = xIsH ? plotHgtCss : plotWidCss;
			if (cursorHidden) {
				idx = cursor.idx = null;
				activeIdxs.fill(null);
				for (let pt of cursorPts) pt != null && moveCursorEl(pt);
				if (cursorOnePt) cursorPtSeries = null;
				if (live || cursorDists != null) shouldSetLegend = true;
			} else {
				let valAtPosX;
				if (mode == 1) {
					valAtPosX = posToVal(xIsH ? mouseLeft1 : mouseTop1, xScaleKey);
					idx = cursor.idx = closestIdx(valAtPosX, data[0], i0, i1);
				}
				let mouseYPos = xIsH ? mouseTop1 : mouseLeft1;
				let biasScale, mouseYVal;
				let measure = cursorFocus || cursorDists != null;
				let needY = measure || cursorOnePt;
				let pointSeries = null, ptSize = 0, ptFill = "", ptStroke = "";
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
							if (cursorDists != null) cursorDists[i] = dist >= 0 ? dist : inf;
							if (cursorFocus && dist <= closestDist && dist < 1e400) {
								let bias = focus.bias;
								if (bias != 0 && (biasScale != sy || sy.distr == 100)) {
									biasScale = sy;
									mouseYVal = posToVal(mouseYPos, key);
								}
								if (bias == 0 || mouseYVal >= 0 == yVal >= 0 && (bias == 1 ? abs(yVal) >= abs(mouseYVal) : abs(yVal) <= abs(mouseYVal))) {
									closestDist = dist;
									closestSeries = i;
								}
							}
						}
						let getBBox = s.points.bbox ?? points.bbox;
						if (shouldSetLegend || cursorOnePt || getBBox != null) {
							let pt = cursorPts[cursorOnePt ? 0 : i];
							let owner = pt != null && (!cursorOnePt || (cursorFocus ? i == closestSeries && closestDist <= focus.prox : yVal != null));
							let size;
							if (getBBox == null) {
								size = points.size(self, i);
								if (owner) pt.box = null;
							} else {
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
							if (!owner) continue;
							if (!cursorOnePt) placeCursorPoint(pt, i, size, fill, stroke);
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
					if (pointSeries == null) pt.box = null;
					if (forceCursor || shouldSetLegend || pointSeries != cursorPtSeries || pt.box != null) placeCursorPoint(pt, pointSeries, ptSize, ptFill, ptStroke);
				}
			}
			if (select.show && dragging) {
				if (src != null) {
					let [xKey, yKey] = syncOpts.scales;
					let [matchXKeys, matchYKeys] = syncOpts.match;
					let [xKeySrc, yKeySrc] = src.cursor.sync.scales;
					let sdrag = src.cursor.drag;
					dragX = sdrag._x;
					dragY = sdrag._y;
					if (dragX || dragY) {
						let rotated = src.cursor.sync._rotated;
						let matchingX = xKey != null && xKeySrc != null && matchXKeys(xKey, xKeySrc);
						let matchingY = yKey != null && yKeySrc != null && matchYKeys(yKey, yKeySrc);
						if (matchingX && dragX) projectDrag(src, xKeySrc, xKey, !rotated, setSelX);
						else setSelX(0, xDim);
						if (matchingY && dragY) projectDrag(src, yKeySrc, yKey, rotated, setSelY);
						else setSelY(0, yDim);
					} else hideSelect();
				} else {
					let dx = abs(rawMouseLeft1 - rawMouseLeft0);
					let dy = abs(rawMouseTop1 - rawMouseTop0);
					let rawDX = xIsH ? dx : dy;
					let rawDY = xIsH ? dy : dx;
					dragX = drag.x && rawDX >= drag.dist;
					dragY = drag.y && rawDY >= drag.dist;
					let uni = drag.uni;
					if (uni != null) {
						if (dragX && dragY) {
							dragX = rawDX >= uni;
							dragY = rawDY >= uni;
							if (!dragX && !dragY) {
								if (rawDY > rawDX) dragY = true;
								else dragX = true;
							}
						}
					} else if (drag.x && drag.y && (dragX || dragY)) dragX = dragY = true;
					let dragH = xIsH ? dragX : dragY;
					let dragV = xIsH ? dragY : dragX;
					if (dragH) setSelH(min(mouseLeft0, mouseLeft1), abs(mouseLeft1 - mouseLeft0));
					else setSelH(0, dragV ? plotWidCss : 0);
					if (dragV) setSelV(min(mouseTop0, mouseTop1), abs(mouseTop1 - mouseTop0));
					else setSelV(0, dragH ? plotHgtCss : 0);
				}
			}
			drag._x = dragX;
			drag._y = dragY;
			let focusIdx = !cursorHidden && closestDist <= focus.prox ? closestSeries : null;
			let focusChanged = cursorFocus && (src == null || cursorHidden) && setFocus(focusIdx);
			if (shouldSetLegend) setLegend();
			else {
				const selectionChanged = selectLegend(liveCandidates != null);
				syncLegend(true);
				if (selectionChanged) fire("setLegend");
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
				if (src == null && _pub && syncOpts.setSeries) pubSync("setSeries", focusIdx, FOCUS_TRUE);
			}
			_fire !== false && fire("setCursor");
		}
		let rect = null;
		const getRect = self._rect = () => {
			if (rect == null) syncRect();
			return rect;
		};
		Object.defineProperty(self, "rect", rectProp);
		function syncRect(defer = false) {
			if (over == null) return;
			if (defer) rect = null;
			else {
				rect = over.getBoundingClientRect();
				tooltipPosition?.update(rect);
				fire("syncRect", rect);
			}
		}
		function mouseMove(e, src, _l, _t, _w, _h) {
			if (cursor._lock) return;
			if (dragging && e != null && e.movementX == 0 && e.movementY == 0) return;
			cacheMouse(e, false, e != null && dragging, src, _l, _t, _w, _h);
			updateCursor(e != null ? null : src, true, e != null);
		}
		function snapEdge(pos, dim) {
			return pos <= 1 ? 0 : pos >= dim - 1 ? dim : pos;
		}
		function cacheMouse(e, initial, snap, src, _l, _t, _w, _h) {
			getRect();
			cursor.event = e;
			if (e != null) {
				_l = e.clientX - rect.left;
				_t = e.clientY - rect.top;
			} else {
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
				let xDim = xIsH ? plotWidCss : plotHgtCss, yDim = xIsH ? plotHgtCss : plotWidCss, _xDim = rotSrc ? _h : _w, _yDim = rotSrc ? _w : _h, _xPos = rotSrc ? _t : _l, _yPos = rotSrc ? _l : _t;
				if (xKeySrc != null) _l = xKey != null && matchXKeys(xKey, xKeySrc) ? getPos(xValSrc, scales[xKey], xDim, 0) : -10;
				else _l = xDim * (_xPos / _xDim);
				if (yKeySrc != null) _t = yKey != null && matchYKeys(yKey, yKeySrc) ? getPos(yValSrc, scales[yKey], yDim, 0) : -10;
				else _t = yDim * (_yPos / _yDim);
				if (!xIsH) {
					let __l = _l;
					_l = _t;
					_t = __l;
				}
			}
			if (snap && (src == null || src.cursor.event.type == "mousemove")) {
				_l = snapEdge(_l, plotWidCss);
				_t = snapEdge(_t, plotHgtCss);
			}
			if (initial) {
				rawMouseLeft0 = _l;
				rawMouseTop0 = _t;
				[mouseLeft0, mouseTop0] = cursor.move(self, _l, _t);
			} else {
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
			if (e != null) mouseOwner = self.uid;
			dragging = true;
			dragX = dragY = drag._x = drag._y = false;
			cacheMouse(e, true, false, src, _l, _t, _w, _h);
			if (e != null) {
				if ((drag.x || drag.y) && !globalMouseMove) globalMouseMove = onMouse(mousemove, plotDoc, mouseMove, false);
				stopGlobalMouseUp();
				globalMouseUp = onMouse(mouseup, plotDoc, mouseUp, false);
				pubSync(mousedown, mouseLeft0, mouseTop0, plotWidCss, plotHgtCss, null);
			}
			downSelectLeft = select.left;
			downSelectTop = select.top;
			downSelectWidth = select.width;
			downSelectHeight = select.height;
		}
		function setDragRange(key, start, end) {
			let min = posToVal(start, key);
			let max = posToVal(end, key);
			if (min > max) [min, max] = [max, min];
			if (isFn(drag.setRange)) {
				let range = drag.setRange(self, key, min, max);
				if (range == null) return;
				[min, max] = range;
			} else if (key == xScaleKey && xScaleDistr == 2 && dataLen > 0) {
				min = closestIdx(min, data[0]);
				max = closestIdx(max, data[0]);
				if (min == max) max++;
			}
			setRange(key, min, max);
		}
		function mouseUp(e, src, _l, _t, _w, _h) {
			stopGlobalMouseMove();
			dragging = drag._x = drag._y = false;
			cacheMouse(e, false, true, src, _l, _t, _w, _h);
			let hideCursor = e != null && (e.clientX < rect.left || e.clientX > rect.left + plotWidCss || e.clientY < rect.top || e.clientY > rect.top + plotHgtCss);
			let { left, top, width, height } = select;
			let selectionChanged = (width > 0 || height > 0) && (downSelectLeft != left || downSelectTop != top || downSelectWidth != width || downSelectHeight != height);
			selectionChanged && setSelect(select);
			if (drag.setRange && selectionChanged) {
				let xOff = xIsH ? left : top;
				let xDim = xIsH ? width : height;
				let yOff = xIsH ? top : left;
				let yDim = xIsH ? height : width;
				if (dragX) setDragRange(xScaleKey, xOff, xOff + xDim);
				if (dragY) for (let k in scales) {
					let sc = scales[k];
					if (k != xScaleKey && sc.from == null && sc.min != 1e400) setDragRange(k, yOff + yDim, yOff);
				}
				hideSelect();
			} else if (cursor.lock) {
				cursor._lock = src != null && src.cursor.lock ? src.cursor._lock : !cursor._lock;
				setClass(root, "u-locked", cursor._lock);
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
			if (mouseOwner == self.uid) mouseOwner = null;
		}
		function mouseLeave(e) {
			if (cursor._lock) return;
			if (globalMouseMove) {
				cacheMouse(e, false, true);
				updateCursor(null, true, true);
				return;
			}
			cursor.event = e;
			let _dragging = dragging;
			if (dragging) {
				const snapProx = 10;
				let dragH = xIsH ? dragX : dragY;
				let dragV = xIsH ? dragY : dragX;
				if (dragH && (!dragV || mouseLeft1 <= snapProx || mouseLeft1 >= plotWidCss - snapProx)) mouseLeft1 = mouseLeft1 < mouseLeft0 ? 0 : plotWidCss;
				if (dragV && (!dragH || mouseTop1 <= snapProx || mouseTop1 >= plotHgtCss - snapProx)) mouseTop1 = mouseTop1 < mouseTop0 ? 0 : plotHgtCss;
				updateCursor(null, true, true);
				dragging = false;
			}
			mouseLeft1 = mouseTop1 = -10;
			updateCursor(null, true, true);
			if (_dragging) dragging = _dragging;
		}
		function dblClick(e) {
			if (cursor._lock) return;
			cursor.event = e;
			autoScaleX();
			hideSelect();
			if (e != null) pubSync(dblclick, mouseLeft1, mouseTop1, plotWidCss, plotHgtCss, null);
		}
		function onDppxChange() {
			setPxRatio();
		}
		const invalidateRect = () => self.syncRect(!tooltipPosition?.hasAnchor());
		function onPlotWindow(onOff) {
			if (plotWin == win) onOff(dppxchange, win, onDppxChange);
			else if (showCursor) {
				onOff(resize, plotWin, invalidateRect);
				onOff(scroll, plotWin, invalidateRect, true);
			}
		}
		const events = {
			mousedown: mouseDown,
			mousemove: mouseMove,
			mouseup: mouseUp,
			dblclick: dblClick,
			setSeries(e, src, idx, opts) {
				setSeries((0, syncOpts.match[2])(self, src, idx), opts, true, false);
			}
		};
		if (showCursor) {
			on("click", wrap, (e) => {
				if (e.target === over) (mouseLeft1 != mouseLeft0 || mouseTop1 != mouseTop0) && drag.click(self, e);
			}, true);
			onMouse(mousedown, over, mouseDown);
			onMouse(mousemove, over, (e) => {
				if (!globalMouseMove) mouseMove(e);
			});
			onMouse(mouseenter, over, (e) => {
				cursor.event = e;
				syncRect(false);
			});
			onMouse(mouseleave, over, mouseLeave);
			onMouse(dblclick, over, dblClick);
			self.syncRect = syncRect;
		}
		const hooks = self.hooks = opts.hooks || {};
		function fire(evName, a1, a2) {
			if (deferHooks) hooksQueue.push([
				evName,
				a1,
				a2
			]);
			else {
				let fns = hooks[evName];
				for (let i = 0, len = fns?.length ?? 0; i < len; i++) fns[i].call(null, self, a1, a2);
			}
		}
		(opts.plugins || []).forEach((p) => {
			for (let evName in p.hooks) hooks[evName] = (hooks[evName] || []).concat(p.hooks[evName]);
		});
		const syncOpts = assign({
			key: null,
			setSeries: false,
			filters: {
				pub: retTrue,
				sub: retTrue
			},
			scales: [xScaleKey, yScaleKey],
			match: [
				retEq,
				retEq,
				seriesIdxMatcher
			],
			values: [null, null]
		}, cursor.sync);
		if (syncOpts.match.length == 2) syncOpts.match.push(seriesIdxMatcher);
		syncOpts._rotated = !xIsH;
		cursor.sync = syncOpts;
		const sync = syncOpts.key == null ? null : _sync(syncOpts.key);
		function pubSync(type, x, y, w, h, i) {
			if (syncOpts.filters.pub(type, self, x, y, w, h, i)) sync?.pub(type, self, x, y, w, h, i);
		}
		sync?.sub(self);
		function pub(type, src, x, y, w, h, i) {
			if (syncOpts.filters.sub(type, src, x, y, w, h, i)) events[type](null, src, x, y, w, h);
		}
		self.pub = pub;
		function destroy() {
			if (destroyed) return;
			destroyed = true;
			sync?.unsub(self);
			rectInvalidators.delete(invalidateRect);
			stopGlobalMouseMove();
			stopGlobalMouseUp();
			if (mouseOwner == self.uid) mouseOwner = null;
			onPlotWindow(off);
			onCanvas(off);
			root.remove();
			legendView?.destroy();
			tooltipPosition?.destroy();
			for (let group of liveViews) {
				group.table?.destroy();
				group.el = null;
			}
			resetYSeries(false);
			clearDataCache();
			fire("destroy");
		}
		self.destroy = destroy;
		function _init() {
			if (destroyed) return;
			plotDoc = root.ownerDocument;
			plotWin = plotDoc.defaultView ?? win;
			if (showCursor && plotWin == win) rectInvalidators.add(invalidateRect);
			onPlotWindow(on);
			onCanvas(on);
			fire("init", opts, data);
			setData(data || opts.data, false);
			if (pendScales[xScaleKey]) setScale(xScaleKey, pendScales[xScaleKey]);
			else autoScaleX();
			setSize(opts);
		}
		series.forEach(initSeries);
		series.forEach((s, i) => {
			fire("addSeries", i);
		});
		axes.forEach(initAxis);
		if (then) {
			if (isFn(then)) then(self, _init);
			else {
				then.appendChild(root);
				_init();
			}
		} else _init();
		return self;
	}
	uPlot.assign = assign;
	uPlot.fmtNum = fmtNum;
	uPlot.numDec = numDec;
	uPlot.numSplits = numAxisSplits;
	uPlot.logSplits = logAxisSplits;
	uPlot.asinhSplits = asinhAxisSplits;
	uPlot.rangeNum = rangeNum;
	uPlot.axisSize = axisSize;
	uPlot.rangeLog = rangeLog;
	uPlot.rangeAsinh = rangeAsinh;
	uPlot.scan = scanScale;
	uPlot.orient = orient;
	uPlot.pxRatio = pxRatio;
	uPlot.join = join;
	uPlot.fmtDate = fmtDate;
	uPlot.tzDate = tzDate;
	uPlot.sync = _sync;
	{
		uPlot.addGap = addGap;
		uPlot.clipGaps = clipGaps;
		let paths = uPlot.paths = {};
		paths.points = points;
		paths.linear = linear;
		paths.stepped = stepped;
		paths.bars = bars;
		paths.spline = monotoneCubic;
	}

return uPlot;
})();