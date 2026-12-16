import { FEAT_PATHS, FEAT_PATHS_LINEAR, FEAT_POINTS } from './feats.js';
import { abs, assign, ceil, clamp, closestIdx, fnOrSelf, max, min, retNull } from './utils.js';
import { asinhAxisSplits, logAxisSplits, numAxisSplits, ptDia } from './opts.js';
import { linear } from './paths/linear.js';
import { points } from './paths/points.js';
import { pxRoundGen, seriesFillTo } from './paths/utils.js';

const linearPath = FEAT_PATHS && FEAT_PATHS_LINEAR ? linear() : null;
export const pointsPath = FEAT_POINTS ? points() : null;

export const seriesIdxMatcher = (self, src, srcSeriesIdx) => srcSeriesIdx;

export function initStrokeFill(style) {
	style.stroke = fnOrSelf(style.stroke);
	style.fill   = fnOrSelf(style.fill);
}

export function initSeriesPaths(s, pxAlign) {
	s.width  = s.width ?? 1;
	s.paths  = s.paths || linearPath || retNull;
	s.fillTo = fnOrSelf(s.fillTo || seriesFillTo);
	s.pxAlign = +(s.pxAlign ?? pxAlign);
	s.pxRound = pxRoundGen(s.pxAlign);

	s.stroke = fnOrSelf(s.stroke || retNull);
	s.fill   = fnOrSelf(s.fill || retNull);
	s._stroke = s._fill = s._paths = s._focus = null;

	let _ptDia = ptDia(max(1, s.width), 1);
	let points = s.points = assign({
		shape: 1,
		size: _ptDia,
		width: max(1, _ptDia * .2),
		stroke: s.stroke,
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
	return path instanceof Map ? path.size > 0 : path != null && style != null;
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

export function applyCalculatedRange(wsc, psc, minMax, scale) {
	let min = psc.min ?? minMax[0];
	let max = psc.max ?? minMax[1];

	let crossed = min > max && isFullyExplicit(min, max) && (psc.min == null) != (psc.max == null);
	wsc.min = crossed ? scale.min : min;
	wsc.max = crossed ? scale.max : max;
	return !crossed;
}

// dim is logical (getClientBoundingRect) pixels, not canvas pixels
function findIncr(minVal, maxVal, incrs, dim, minSpace) {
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

function getIncrSpace(self, axisIdx, fullDim, timeAxisSplits) {
	let axis = self.axes[axisIdx];

	let incrSpace;
	let sc = self.scales[axis.scale];
	let {min, max} = sc;

	if (sc._rawY != null && sc.axis == axisIdx) {
		let result = sc._rangeY;
		incrSpace = result?.count > 0 ? [result.incr, fullDim / result.count] : [0, 0];
		axis._space = incrSpace[1];
	}
	else if (fullDim <= 0)
		incrSpace = [0, 0];
	else {
		let minSpace = axis._space = axis.space(self, axisIdx, min, max, fullDim);
		let incrs = axis.incrs(self, axisIdx, min, max, fullDim, minSpace);
		// Callbacks see the data bounds. Only increment selection uses exponents.
		if (axis._log) {
			min = axis._log(min);
			max = axis._log(max);
		}
		// Bound the number of generated ticks, not how far the scale can zoom.
		let splits = axis.splits;
		if (minSpace < 1 && (splits == numAxisSplits || splits == timeAxisSplits || splits == asinhAxisSplits ||
			axis._log && (splits == logAxisSplits || minSpace <= 0)))
			minSpace = 1;
		incrSpace = axis._log && !(min < max) ? [0, 0] : findIncr(min, max, incrs, fullDim, minSpace);
	}

	return (axis._found = incrSpace);
}

export function ordinalTicks(indices, data0) {
	let splits = indices.map(i => data0[i]);
	return [splits, splits[1] - splits[0]];
}

export function axesCalc(self, ori, fullDim, data0, timeAxisSplits) {
	self.axes.forEach((axis, i) => {
		if (!axis._show || axis.side % 2 != ori)
			return;

		let scale = self.scales[axis.scale];
		let {min: splitMin, max: splitMax} = scale;

		let [_incr, _space] = getIncrSpace(self, i, fullDim, timeAxisSplits);

		if (_space == 0) {
			axis._splits = axis._values = [];
			axis._rotate = 0;
			return;
		}

		// A padded ordinal viewport can start between categories or outside the data.
		if (scale.distr == 2 && axis.splits == numAxisSplits && data0 != null) {
			splitMin = max(0, ceil(splitMin));
			splitMax = min(splitMax, data0.length - 1);
		}

		let rangedY = scale._rawY != null && scale.axis == i;
		let forceMin = scale.distr == 2 || rangedY;

		let splits = axis._splits = rangedY && scale._rangeY.count == 1 ? [splitMin, splitMax] :
			axis.splits(self, i, splitMin, splitMax, _incr, _space, forceMin);

		if (scale.distr == 2)
			[splits, _incr] = ordinalTicks(splits, data0);

		let values = axis._values = axis.values(self, axis.filter(self, splits, i, _space, _incr), i, _space, _incr);

		// rotating of labels only supported on bottom x axis
		axis._rotate = axis.side == 2 ? axis.rotate(self, values, i, _space) : 0;

	});
}
