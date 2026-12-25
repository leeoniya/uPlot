import { FEAT_PATHS, FEAT_PATHS_LINEAR, FEAT_POINTS } from './feats.js';
import { abs, assign, clamp, closestIdx, fnOrSelf, max, min, retArg1, retNull } from './utils.js';
import { ptDia } from './opts.js';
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
	let isolated = self.series[si]._paths?._isolated;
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
		_fill: null,
	}, s.points);
	points.show   = fnOrSelf(points.show);
	points.filter = fnOrSelf(points.filter);
	initStrokeFill(points);
	points.paths  = fnOrSelf(points.paths);
	points.pxAlign = s.pxAlign;
}

export function initBand(b) {
	b.fill = fnOrSelf(b.fill || null);
	b.dir = b.dir ?? -1;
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

			if (raw != null) {
				let stacked = stackedData[si] = Array(raw.length);
				let base = mixed ? baseData[si] = Array(raw.length) : null;

				for (let i = 0; i < raw.length; i++) {
					let value = raw[i];
					let sums = mixed && value < 0 ? negAccum : accum;

					if (mixed)
						base[i] = value == null ? value : sums[i];

					stacked[i] = value == null ? value : (sums[i] += value);
				}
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

				if (series[si].show && stacked != null) {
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

// grabs the nearest indices with y data outside of x-scale limits
export function getOuterIdxs(ydata, i0, i1, dataLen) {
	let _i0 = clamp(i0 - 1, 0, dataLen - 1);
	let _i1 = clamp(i1 + 1, 0, dataLen - 1);

	while (ydata[_i0] == null && _i0 > 0)
		_i0--;

	while (ydata[_i1] == null && _i1 < dataLen - 1)
		_i1++;

	return [_i0, _i1];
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
	let minIncr = max(abs(minVal), abs(maxVal)) * (Number.EPSILON / 2);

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

export function axesCalc(self, ori, fullDim, data0) {
	self.axes.forEach((axis, i) => {
		if (axis.side % 2 != ori)
			return;

		let scale = self.scales[axis.scale];
		let {min: lo, max: hi} = scale;
		let grid = scale.axis == i ? scale._rangeY : null;

		// A lock or pan keeps the automatic grid at the same pixel spacing.
		// Allow subtraction error in the span, capped as in makeIncrRound().
		if (grid && !scale._rawY) {
			let mag = max(-lo, hi);
			let tol = min(grid.incr * 1e-7, max(mag, -grid.min, grid.max) * Number.EPSILON * 2);
			if (!scale._lock || fullDim / grid.count != axis._space ||
				mag / grid.incr >= 1e15 || abs((hi - lo) - (grid.max - grid.min)) > tol)
				grid = scale._rangeY = null;
		}

		if (!axis._show)
			return;

		let found;
		if (lo == null || fullDim <= 0)
			found = [0, axis._space = 0];
		else if (grid)
			found = [grid.incr, axis._space = fullDim / grid.count];
		else {
			let minSpace = axis._space = axis.space(self, i, lo, hi, fullDim);
			let incrs = axis.incrs(self, i, lo, hi, fullDim, minSpace);
			found = findIncr(lo, hi, incrs, fullDim, minSpace, axis._log);
		}

		let [_incr, _space] = axis._found = found;

		if (_space == 0) {
			axis._splits = axis._values = [];
			axis._rotate = 0;
			return;
		}

		let ordinal = scale.distr == 2;
		// After a pan, keep the increment but do not move the grid with the viewport.
		let forceMin = ordinal || grid != null && lo == grid.min && hi == grid.max;
		let splits = axis._splits = axis.splits(self, i, lo, hi, _incr, _space, forceMin);

		if (ordinal)
			[splits, _incr] = ordinalTicks(splits, data0);

		// Classify real splits, not the nulls in the label filter. Built-in time
		// formatters can classify each split while they have its zoned date.
		let mark = axis._mark;
		let timed = axis._timed;
		if (mark && !timed)
			splits.forEach(mark);

		// Only a non-default filter can edit the splits in place.
		let filtered = axis.filter === retArg1 ? splits : axis.filter(self, mark ? splits.slice() : splits, i, _space, _incr);
		let values = axis._values = timed ? axis.values(self, splits, i, _space, _incr, filtered, mark) :
			axis.values(self, filtered, i, _space, _incr);
		if (axis._emph)
			axis._emph.length = splits.length;

		// rotating of labels only supported on bottom x axis
		axis._rotate = axis.side == 2 ? axis.rotate(self, values, i, _space) : 0;

	});
}
