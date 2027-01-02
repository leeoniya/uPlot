import { FEAT_PATHS, FEAT_PATHS_LINEAR, FEAT_POINTS } from './feats.js';
import { sample, abs, assign, closestIdx, fnOrSelf, max, min, retArg1, retNull } from './utils.js';
import { numAxisSplits, numTicks, ptDia } from './opts.js';
import { linear } from './paths/linear.js';
import { points } from './paths/points.js';
import { pxRoundGen, seriesFillTo } from './paths/utils.js';

const linearPath = FEAT_PATHS && FEAT_PATHS_LINEAR ? linear() : null;
const pointsPath = FEAT_POINTS ? points() : null;

export const seriesIdxMatcher = (self, src, srcSeriesIdx) => srcSeriesIdx;

export function initStrokeFill(style) {
	style.stroke = fnOrSelf(style.stroke);
	style.fill   = fnOrSelf(style.fill);
}

export function seriesStroke(self, si) {
	let s = self.series[si];

	if (!s.show)
		return s.stroke(self, si);

	// A null stroke is a resolved value. Only undefined needs a callback.
	if (s._stroke === undefined)
		s._stroke = s.stroke(self, si) ?? null;

	return s._stroke;
}

function seriesPointsFilter(self, si, show) {
	let isolated = self.series[si]._paths?.isolated;
	return show === false && isolated?.length ? isolated : null;
}

export function initSeriesPaths(s, pxAlign) {
	s.width  = s.width ?? 1;
	s.paths  = s.paths || linearPath || retNull;
	s.gaps   = fnOrSelf(s.gaps);
	s.fillTo = fnOrSelf(s.fillTo || seriesFillTo);
	s.pxAlign = +(s.pxAlign ?? pxAlign);
	s.pxRound = pxRoundGen(s.pxAlign);

	s.stroke = fnOrSelf(s.stroke || retNull);
	s.fill   = fnOrSelf(s.fill || retNull);
	s._stroke = undefined;
	s._fill = s._paths = null;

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
		_fill: null,
	}, s.points);
	points.show   = fnOrSelf(points.show);
	points.filter = fnOrSelf(points.filter);
	initStrokeFill(points);
	points.paths  = fnOrSelf(points.paths);
	points.pxAlign = s.pxAlign;
}

export function initBands(bands) {
	for (let b of bands) {
		b.fill = fnOrSelf(b.fill || null);
		b.dir ??= -1;
	}
	return bands;
}

export function stackData(self, stackGroups, stackPercent, dataLen, bands) {
	let {data: rawData, series} = self;

	let stackedData = rawData.slice();
	let baseData = self._base = Array(rawData.length).fill(null);

	stackGroups.forEach(group => {
		let mixed = group.dir == 0;
		let accum = Array(dataLen).fill(0);
		let negAccum = mixed ? Array(dataLen).fill(0) : null;
		let prevSeriesIdx = null;

		group.series.forEach(si => {
			let s = series[si];

			if (!s.show)
				return;

			let raw = rawData[si];
			let stacked = stackedData[si] = Array(raw.length);
			let base = mixed ? baseData[si] = Array(raw.length) : null;

			for (let i = 0; i < raw.length; i++) {
				let value = sample(raw, i);
				let sums = mixed && value < 0 ? negAccum : accum;

				if (mixed)
					base[i] = value == null ? value : sums[i];

				stacked[i] = value == null ? value : (sums[i] += value);
			}

			if (bands != null && !mixed) {
				if (prevSeriesIdx != null)
					bands.push({series: [si, prevSeriesIdx], dir: -group.dir, fill: retNull});
				prevSeriesIdx = si;
			}
		});

		if (stackPercent) {
			let negTotals = mixed ? negAccum : group.dir == -1 ? accum : null;
			if (negTotals != null) {
				for (let i = 0; i < negTotals.length; i++)
					negTotals[i] = abs(negTotals[i]);
			}

			group.series.forEach(si => {
				let stacked = stackedData[si];

				if (series[si].show) {
					for (let i = 0; i < stacked.length; i++) {
						if (stacked[i] != null) {
							let total = mixed && stacked[i] < 0 ? negAccum[i] : accum[i];
							stacked[i] = total == 0 ? 0 : stacked[i] / total;
							if (mixed)
								baseData[si][i] = total == 0 ? 0 : baseData[si][i] / total;
						}
					}
				}
			});
		}
	});

	return stackedData;
}

export function stackStrokeOrder(stackGroups, series, bandEnds) {
	let slots = [];
	for (let group of stackGroups) {
		if (group.dir != 0) {
			// Generated bands connect all visible members of a stack in one draw interval.
			let end = bandEnds[group.series.find(si => series[si].show)];
			if (end > 0) {
				let members = group.series.filter(si => bandEnds[si] == end);
				for (let si of members)
					slots[si] = members;
			}
		}
	}
	// Visit numeric slots in order, consuming each stack in reverse declaration order.
	return slots.map(members => members.pop());
}

export function hasPaint(path, style) {
	return path?.forEach ? path.size > 0 : path != null && style != null;
}

export function getHPos(val, scale, dim, off) {
	let pct = scale.valToPct(val);
	return off + dim * (scale.dir == -1 ? (1 - pct) : pct);
}

export function getVPos(val, scale, dim, off) {
	let pct = scale.valToPct(val);
	return off + dim * (scale.dir == -1 ? pct : (1 - pct));
}

export function getPos(val, scale, dim, off) {
	return scale.ori == 0 ? getHPos(val, scale, dim, off) : getVPos(val, scale, dim, off);
}

export const isFullyExplicit = (min, max) => min != null && max != null;
export const isFullyImplicit = (min, max) => min == null && max == null;

export function applyCalculatedRange(result, request, minMax, scale) {
	let min = request.min ?? minMax[0];
	let max = request.max ?? minMax[1];

	let crossed = min > max && isFullyExplicit(min, max) && (request.min == null) != (request.max == null);
	result.min = crossed ? scale.min : min;
	result.max = crossed ? scale.max : max;
	return !crossed;
}

// dim is logical (getClientBoundingRect) pixels, not canvas pixels
function findIncr(minVal, maxVal, incrs, dim, minSpace, log) {
	// Callbacks see the data bounds. Only increment selection uses exponents.
	if (log) {
		minVal = log(minVal);
		maxVal = log(maxVal);
		if (!(minVal < maxVal))
			return [0, 0];
	}

	// Bound the number of generated ticks, not how far the scale can zoom.
	minSpace = max(1, minSpace);

	// Exclude half-ULP ties as well as increments that cannot advance at all.
	let minIncr = max(-minVal, maxVal) * 2 ** -53;

	let delta = maxVal - minVal;

	let incrIdx = closestIdx((minSpace / dim) * delta, incrs);

	do {
		let foundIncr = incrs[incrIdx];
		let foundSpace = dim * foundIncr / delta;

		if (foundSpace >= minSpace && foundIncr > minIncr)
			return [foundIncr, foundSpace];
	} while (++incrIdx < incrs.length);

	return [0, 0];
}

export function ordinalTicks(indices, data0) {
	let splits = indices.map(i => data0[i]);
	return [splits, splits[1] - splits[0]];
}

export function axesCalc(self, ori, fullDim, data0, tzDate, timeMark, splitKeys) {
	self.axes.forEach((axis, i) => {
		if (axis.side % 2 != ori)
			return;

		let scale = self.scales[axis.scale];
		let {min: lo, max: hi} = scale;
		let grid = scale.axis == i ? scale._grid : null;
		let prevSpace = axis._space;

		// A lock or pan keeps the automatic grid at the same pixel spacing.
		// Allow subtraction error in the span, capped as in makeIncrRound().
		if (grid && !scale._raw) {
			let mag = max(-lo, hi);
			let tol = min(grid.incr * 1e-7, max(mag, -grid.min, grid.max) * Number.EPSILON * 2);
			if (!scale._lock || fullDim / grid.count != prevSpace ||
				mag / grid.incr >= 1e15 || abs((hi - lo) - (grid.max - grid.min)) > tol)
				grid = scale._grid = null;
		}

		if (!axis._show)
			return;

		let key = splitKeys[i];
		let sameBounds = key.lo == lo && key.hi == hi;
		let splits = axis._splits;
		let prevFound = axis._found;
		let found;
		if (lo == null || fullDim <= 0)
			found = [0, axis._space = 0];
		else if (grid)
			found = [grid.incr, axis._space = fullDim / grid.count];
		// A pan is safe if neither range's half-ULP limit can exclude a one-pixel increment.
		else if (splits && key.dim == fullDim && (sameBounds || !axis._log &&
			hi - lo == key.hi - key.lo && max(-lo, hi, -key.lo, key.hi) * 2 ** -53 * fullDim < hi - lo))
			found = prevFound;
		else {
			let minSpace = axis._space = axis.space(self, i, lo, hi, fullDim);
			let incrs = axis.incrs(self, i, lo, hi, fullDim, minSpace);
			found = findIncr(lo, hi, incrs, fullDim, minSpace, axis._log);
		}

		let [_incr, _space] = axis._found = found;
		if (key.dim >= 0)
			key.dim = grid || !_space ? 0 : fullDim;

		if (!_space) {
			axis._emphs = axis._valueWidths = null;
			axis._splits = axis._values = [];
			axis._rotate = 0;
			return;
		}

		let ordinal = scale.distr == 2;
		// After a pan, keep the increment but do not move the grid with the viewport.
		let forceMin = ordinal || lo == grid?.min && hi == grid.max;
		if (prevFound?.[0] != _incr)
			splits = null;

		let same = splits && key.force == forceMin && key.asinh == scale._asinh;

		// Built-in generators do not use pixel spacing once the increment is known.
		if (!same || !sameBounds || key.fn && (prevFound[1] != _space || prevSpace != axis._space)) {
			let prev = splits;
			splits = axis._splits = same && !forceMin && axis.splits === numAxisSplits
				? numTicks(lo, hi, _incr, forceMin, prev)
				: axis.splits(self, i, lo, hi, _incr, _space, forceMin);
			key.lo = lo;
			key.hi = hi;
			key.force = forceMin;
			key.asinh = scale._asinh;

			// A pan can move the bounds without changing any visible tick.
			let j = splits.length;
			same = prev?.length == j;
			if (prev !== splits) {
				while (same && j--)
					same = splits[j] === prev[j];
			}
		}

		// Label filters can depend on pixel spacing or the visible data, not just the ticks.
		let values = axis._values;
		let filter = axis.filter !== retArg1;
		if (!same || filter) {
			if (ordinal)
				[splits, _incr] = ordinalTicks(splits, data0);

			// Classify the final splits before the label filter can hide any of them.
			let emph = axis.emph;
			if (!same && emph?.show) {
				let time = tzDate && scale.time;
				let _emphs = axis._emphs ?? [];
				let any = false;
				let len = _emphs.length = splits.length;
				for (let j = 0; j < len; j++) {
					// TODO: Explore sharing DateZoned instances across split generation, emphasis, and formatting.
					let value = time ? tzDate(splits[j]) : splits[j];
					_emphs[j] = emph.show === true ? (time ? timeMark(value, _incr) : value === 0) :
						emph.show(self, value, j, splits);
					any ||= _emphs[j];
				}
				axis._emphs = any ? _emphs : null;
			}

			if (filter)
				splits = axis.filter(self, splits, i, _space, _incr);

			// Until measurement, the widths still correspond to the previous values.
			axis._prevValues = axis._valueWidths && values;
			values = axis._values = axis.values(self, splits, i, _space, _incr);
		}

		// Rotation can change with pixel spacing even when the values do not.
		axis._rotate = axis.side == 2 ? axis.rotate(self, values, i, _space) : 0;

	});
}
