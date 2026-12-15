import { abs, clamp, closestIdx, floor, max, min, round, roundDec, incrRound, incrRoundDn, incrRoundUp, fixedDec, inf, isFinite, rangePad, rangeZeroIf, rangeAnchors } from './utils.js';
import { numIncrs } from './opts.js';

export function rangeYCount(dim, ramp = 1, space = 50) {
	if (!(dim > 0) || !isFinite(dim))
		return 0;

	let target = dim / space;
	target += Math.exp(-target / 3);
	return max(1, round(1 + (target - 1) * ramp));
}

/** @typedef {{pad?: number | null, hard?: number | null, soft?: number | null}} RangeYLimit */

const autoLimit = Object.freeze({ pad: rangePad });
/** @type {Readonly<{zeroIf: number, min: Readonly<RangeYLimit>, max: Readonly<RangeYLimit>}>} */
export const rangeYAuto = Object.freeze({ zeroIf: rangeZeroIf, min: autoLimit, max: autoLimit });

// Returns null when the built-in increments cannot support the requested range/count/policy.
export function rangeY(dataMin, dataMax, dim, range, ramp, exactCount, space) {
	if (dataMin == null && dataMax == null)
		return { min: null, max: null, incr: 0, count: 0 };

	let count = rangeYCount(dim, ramp, space);
	if (!Number.isSafeInteger(count) || count < 1 || !isFinite(dataMin) || !isFinite(dataMax) || dataMax < dataMin)
		return null;

	range ??= rangeYAuto;
	let cmin = range.min ?? autoLimit;
	let cmax = range.max ?? autoLimit;
	let hardMin = cmin.hard ?? -inf;
	let hardMax = cmax.hard ?? inf;
	let rawSpan = dataMax - dataMin;
	let [minAnchor, maxAnchor] = rangeAnchors(dataMin, dataMax, cmin.soft, cmax.soft, range.zeroIf ?? rangeZeroIf);
	if (minAnchor != null)
		minAnchor = max(minAnchor, hardMin);
	if (maxAnchor != null)
		maxAnchor = min(maxAnchor, hardMax);

	let fallbackMin = dataMin;
	let fallbackMax = dataMax;

	if (dataMin == dataMax) {
		fallbackMin = dataMin - abs(dataMin);
		fallbackMax = dataMax == 0 ? 100 : dataMax + abs(dataMax);

		if (dataMin == 0 && (maxAnchor == 0 && minAnchor == null || hardMax == 0)) {
			fallbackMin = -100;
			fallbackMax = 0;
			if (cmin.soft != 0)
				minAnchor = null;
		}
	}

	let span = fallbackMax - fallbackMin;
	if (!isFinite(span))
		return null;

	let boundedMin = max(dataMin, hardMin);
	let boundedMax = min(dataMax, hardMax);
	if (boundedMin > boundedMax)
		return null;

	// Padding uses raw extrema, never the fallback span or selected ticks.
	if (minAnchor == null)
		boundedMin = max(fallbackMin - rawSpan * (cmin.pad ?? rangePad), hardMin);
	if (maxAnchor == null)
		boundedMax = min(fallbackMax + rawSpan * (cmax.pad ?? rangePad), hardMax);
	let requiredMin = minAnchor ?? boundedMin;
	let requiredMax = maxAnchor ?? boundedMax;
	let requiredSpan = requiredMax - requiredMin;
	if (!isFinite(requiredSpan))
		return null;

	// Include the step immediately below the target for decimal-rounding tolerance.
	let target = requiredSpan / count;
	let start = closestIdx(target, numIncrs);
	if (start > 0 && numIncrs[start] >= target)
		start--;
	let approximate = !exactCount && count > 1;
	let requiredMagnitude = max(abs(requiredMin), abs(requiredMax));
	let best = null;

	for (let i = start; i < numIncrs.length; i++) {
		let incr = numIncrs[i];
		let dec = fixedDec.get(incr);
		let tickSpan = count * incr;
		let magnitude = requiredMagnitude + tickSpan;

		// Stay within baseline quotient/decimal budgets and exact integer arithmetic.
		if (dec > 32 || magnitude / incr >= 1e15 || magnitude > Number.MAX_SAFE_INTEGER || dec > 0 && magnitude * 10 ** dec >= 1e15)
			continue;

		let lo = minAnchor;
		let hi = maxAnchor;
		if (lo != null && incrRound(lo, incr) != lo || hi != null && incrRound(hi, incr) != hi)
			continue;

		let foundCount = count;
		if (!approximate && lo != null) {
			hi = roundDec(lo + tickSpan, dec);
			if (maxAnchor != null && hi != maxAnchor)
				continue;
		}
		else if (!approximate && hi != null)
			lo = roundDec(hi - tickSpan, dec);
		else {
			lo ??= incrRoundDn(boundedMin, incr);
			hi ??= incrRoundUp(boundedMax, incr);

			// Grid rounding tolerates residue, but the ticks must enclose the raw bounds.
			if (lo > boundedMin)
				lo = roundDec(lo - incr, dec);
			if (hi < boundedMax)
				hi = roundDec(hi + incr, dec);

			let used = round((hi - lo) / incr);
			if (approximate) {
				if (!Number.isSafeInteger(used) || used < 1)
					continue;
				foundCount = used;
			}
			// A one-interval mixed-sign range uses its rounded endpoints directly.
			else if (!(count == 1 && lo < 0 && hi > 0 && incr >= span)) {
				if (used > count)
					continue;

				let minLo = roundDec(hi - tickSpan, dec);
				let maxLo = lo;

				if (isFinite(hardMin))
					minLo = max(minLo, incrRoundUp(hardMin, incr));
				if (isFinite(hardMax))
					maxLo = min(maxLo, incrRoundDn(hardMax - tickSpan, incr));
				if (boundedMin >= 0)
					minLo = max(0, minLo);
				if (boundedMax <= 0)
					maxLo = min(-tickSpan, maxLo);
				if (minLo > maxLo)
					continue;

				lo = roundDec(lo - floor((count - used) / 2) * incr, dec);
				lo = clamp(lo, minLo, maxLo);
				hi = roundDec(lo + tickSpan, dec);
			}
		}

		magnitude = max(abs(lo), abs(hi));
		if (magnitude <= Number.MAX_SAFE_INTEGER && (dec == 0 || magnitude * 10 ** dec < 1e15) &&
			lo >= hardMin && hi <= hardMax &&
			lo <= boundedMin && hi >= boundedMax && hi > lo) {
			// Compare rounded counts, retaining a denser fallback when limits reject coarser increments.
			if (best == null || abs(foundCount - count) <= abs(best.count - count))
				best = { min: lo == 0 ? 0 : lo, max: hi == 0 ? 0 : hi, incr: foundCount == 1 ? hi - lo : incr, count: foundCount };

			// Stop at the first valid sparse grid; ties favor fewer ticks.
			if (foundCount <= count)
				return best;
		}
	}

	return best;
}
