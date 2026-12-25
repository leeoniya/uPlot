import { abs, ceil, clamp, closestIdx, floor, max, min, round, roundDec, pow10, incrRoundDn, incrRoundUp, fixedDec, inf, isInt, isFinite, rangeZeroIf, rangeAnchors, EMPTY_OBJ } from './utils.js';
import { numIncrs, yAxisSpace } from './opts.js';

// The vertical count curve targets 60% of the ordinary tick density.
export function rangeYCount(dim, ramp = 1, space = yAxisSpace / 0.6) {
	if (dim <= 0 || !isFinite(dim))
		return 0;

	let target = dim / space;
	return max(1, round(1 + (target + Math.exp(-target / 3) - 1) * ramp));
}

/** @typedef {{pad?: number | null, hard?: number | null, soft?: number | null}} RangeYLimit */

// Ordinary ranging shares this policy but supplies its own padding default.
/** @type {Readonly<{zeroIf: number, min: Readonly<RangeYLimit>, max: Readonly<RangeYLimit>}>} */
export const rangeYAuto = Object.freeze({ zeroIf: rangeZeroIf, min: EMPTY_OBJ, max: EMPTY_OBJ });

// Returns null when the built-in increments cannot support the requested range/count/policy.
export function rangeY(dataMin, dataMax, dim, range, ramp = 1, exactCount, space) {
	if (dataMin == null && dataMax == null)
		return { min: null, max: null, incr: 0, count: 0 };

	range ??= rangeYAuto;
	let cmin = range.min ?? EMPTY_OBJ;
	let cmax = range.max ?? EMPTY_OBJ;
	let hardMin = cmin.hard ?? -inf;
	let hardMax = cmax.hard ?? inf;
	let count = rangeYCount(dim, ramp, space);
	if (!Number.isSafeInteger(count) || !count || !isFinite(dataMin) || !isFinite(dataMax) ||
		max(dataMin, hardMin) > min(dataMax, hardMax))
		return null;

	let rawSpan = dataMax - dataMin;
	let [minAnchor, maxAnchor] = rangeAnchors(dataMin, dataMax, cmin.soft, cmax.soft, range.zeroIf ?? rangeZeroIf);

	if (dataMin == dataMax) {
		if (dataMin != 0) {
			dataMin -= abs(dataMin);
			dataMax += abs(dataMax);
		}
		else if (maxAnchor == 0 && minAnchor == null || hardMax == 0) {
			dataMin = -100;
			if (cmin.soft != 0)
				minAnchor = null;
		}
		else
			dataMax = 100;
	}

	// Hard limits clip both anchors and padding. Only the raw span contributes padding.
	let span = dataMax - dataMin;
	let requiredMin = max(minAnchor ?? dataMin - rawSpan * (cmin.pad ?? 0), hardMin);
	let requiredMax = min(maxAnchor ?? dataMax + rawSpan * (cmax.pad ?? 0), hardMax);
	let requiredSpan = requiredMax - requiredMin;
	if (!isFinite(span) || !isFinite(requiredSpan))
		return null;

	let approximate = !exactCount && count > 1;
	// Horizontal axes supply explicit spacing. Constraints can require a denser fallback.
	let auto = approximate && space == null && hardMin == -inf && hardMax == inf && !minAnchor && !maxAnchor;
	// Allow 25% more intervals on short axes when a tighter grid needs them.
	let compact = auto && count <= 4;
	let tight = compact || count == 1;
	let capacity = dim * ramp / yAxisSpace;
	if (compact)
		count = clamp(floor(capacity * 1.25), count, 4);

	// Two endpoints can skip a midpoint. Three ticks can use alternating lines of a five-tick grid.
	let searchCount = compact && capacity >= 2 ? 4 : max(2, count);
	let target = requiredSpan / searchCount;
	let i = closestIdx(target, numIncrs);
	// The count-based search also considers a denser neighbor.
	if (!compact && i > 0 && numIncrs[i] >= target)
		i--;
	let end;
	let requiredMagnitude = max(abs(requiredMin), abs(requiredMax));
	let best = null;

	for (; i < (end ?? numIncrs.length); i++) {
		let slot = i % 4;
		let incr = numIncrs[i];
		let dec = isInt(incr) ? 0 : fixedDec.get(incr);
		let tickSpan = count * incr;
		let magnitude = requiredMagnitude + tickSpan;

		// Decimal grids need 15-digit coefficients. Integer grids can use all 53 bits.
		// Above 22, 10 ** dec can differ from the parsed power of ten.
		let scale = dec > 22 ? 10 ** dec : pow10(dec);
		let limit = dec ? 1e15 : 2 ** 53;
		if (dec > 32 || magnitude / incr >= 1e15 || magnitude * scale >= limit)
			continue;

		let lo, hi;
		if (!dec) {
			lo = floor(requiredMin / incr) * incr;
			hi = ceil(requiredMax / incr) * incr;
		}
		else {
			// Snap to the nearest tick first: floor(.3 / .1) would lose a valid anchor.
			lo = roundDec(round(requiredMin / incr) * incr, dec);
			hi = roundDec(round(requiredMax / incr) * incr, dec);
		}
		if (minAnchor != null && lo != requiredMin || maxAnchor != null && hi != requiredMax)
			continue;

		let foundCount = count;
		if (!approximate && minAnchor != null) {
			hi = roundDec(lo + tickSpan, dec);
			if (maxAnchor != null && hi != requiredMax)
				continue;
		}
		else if (!approximate && maxAnchor != null)
			lo = roundDec(hi - tickSpan, dec);
		else {
			if (lo > requiredMin)
				lo = roundDec(lo - incr, dec);
			if (hi < requiredMax)
				hi = roundDec(hi + incr, dec);

			// The quotient limit above keeps the interval count within safe integer range.
			let used = round((hi - lo) / incr);
			if (approximate) {
				// Keep both edges and, when the grid crosses zero, the tick at zero.
				// numIncrs repeats 1, 2, 2.5, 5. Only doubling 2 leaves the set.
				if (compact && used <= searchCount && used > capacity &&
					used % 2 == 0 && slot != 1 && (lo >= 0 || hi <= 0 || round(lo / incr) % 2 == 0)) {
					used /= 2;
					incr *= 2;
				}
				// Five steps of 0.5 can replace one step of 2.5 at the same bounds.
				if (compact && used > count &&
					(used > capacity || used != 5 || slot != 3 || round(lo / incr) % used != 0))
					continue;
				foundCount = used;
			}
			else if (used > count) {
				// Only endpoints are drawn for one interval. Padding can add more steps
				// even when a single step already spans the unpadded data.
				if (count > 1 || used > searchCount && incr < span)
					continue;
			}
			else {
				let minLo = roundDec(hi - tickSpan, dec);
				let maxLo = lo;

				if (isFinite(hardMin))
					minLo = max(minLo, incrRoundUp(hardMin, incr));
				if (isFinite(hardMax))
					maxLo = min(maxLo, incrRoundDn(hardMax - tickSpan, incr));
				if (requiredMin >= 0)
					minLo = max(0, minLo);
				if (requiredMax <= 0)
					maxLo = min(-tickSpan, maxLo);
				if (minLo > maxLo)
					continue;

				lo = clamp(roundDec(lo - floor((count - used) / 2) * incr, dec), minLo, maxLo);
				hi = roundDec(lo + tickSpan, dec);
			}
		}

		if (max(-lo, hi) * scale < limit &&
			lo >= hardMin && hi <= hardMax &&
			lo <= requiredMin && hi >= requiredMax && hi > lo) {
			// On taller axes, only 2 → 2.5 tightens without doubling the increment.
			// Compare in units of the finer step to require a full step of savings.
			if (!best || !end && abs(foundCount - count) <= best.count - count ||
				(tight ? hi - lo < best.max - best.min :
					auto && incr < 2 * best.incr && foundCount * 1.25 <= best.count - 1))
				best = { min: lo || 0, max: hi || 0, incr: !auto && foundCount == 1 ? hi - lo : incr, count: foundCount };

			if (compact || foundCount <= count) {
				// Try 2.5 after 1 or 2 on tight grids, but only after 2 on taller automatic axes.
				if (tight ? slot >= 2 : !auto || slot != 1)
					break;
				if (slot == 0)
					i++;
				end = i + 2;
			}
		}
	}

	return best;
}
