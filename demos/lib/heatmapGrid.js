// Recognize whole powers and whole numbers of bins per octave or decade. Other ratios have no inferred base.
export function factorInfo(factor) {
	if (!Number.isFinite(factor) || factor <= 1) return null;
	for (const base of [2, 10]) {
		const exp = base === 2 ? Math.log2(factor) : Math.log10(factor);
		const power = Math.round(exp);
		if (power > 0 && Math.abs(exp - power) < 1e-7)
			return {base, exp: power, disp: `${base}^${power}`};
		const bins = Math.round(1 / exp);
		if (bins > 1 && Math.abs(1 / exp - bins) < 1e-7)
			return {base, exp: 1 / bins, disp: `${base}^(1/${bins})`};
	}
	return null;
}

// Test the supplied grid, not an alternate representation the source might support.
export function canLog({bins, ordinal, nearZero, zeroBucket, factor, start, align, step, labels}) {
	if (ordinal || bins === 0) return false;
	if (nearZero || zeroBucket) return nearZero?.[0] == null;
	if (factor != null) return start > 0;

	// A labeled histogram can clip its first lower edge if the upper edge is positive.
	const offset = (align - 1) / 2;
	return start + (offset + (labels ? 1 : 0)) * step > 0;
}

// start is the first source anchor; bins includes unoccupied regular bins, not display spacers.
// align: -1 = upper edge, 0 = center, 1 = lower edge. Geometric centers are in log space.
export function compileGridAxis(axis, logBase = null, values = []) {
	const {start, bins, align, step, factor, zeroBucket, nearZero} = axis;
	let size = 0, index, zeroRow = -1, threshold = Infinity;
	const note = v => { if (v !== 0) threshold = Math.min(threshold, Math.abs(v)); };
	const offset = (align - 1) / 2;

	if (bins === 0) index = () => -1;
	else if (zeroBucket || nearZero) {
		// A signed histogram has up to two independent regular runs and one source zero interval.
		// Its inner regular edges need not coincide with the marker (or with each other).
		const [negativeEdge, positiveEdge] = nearZero ?? [];
		const logFactor = Math.log(factor);
		let negativeBins = 0;
		if (negativeEdge != null) {
			const first = start * factor ** -offset;
			negativeBins = Math.round(Math.log(first / negativeEdge) / logFactor);
			for (let i = 0; i < negativeBins; i++) values[size++] = first / factor ** i;
			values[size++] = negativeEdge;
			note(negativeEdge);
		}

		const leadingZero = !zeroBucket && negativeEdge == null;
		if (zeroBucket) {
			// Keep both marker edges independent of their neighbors when its pixel height changes.
			zeroRow = size;
			if (logBase != null) {
				const hi = positiveEdge ?? zeroBucket[1];
				values[size++] = hi / (positiveEdge == null ? logBase : factor);
				values[size++] = hi;
			}
			else {
				values[size++] = zeroBucket[0];
				values[size++] = zeroBucket[1];
			}
		}
		else if (leadingZero) values[size++] = logBase == null ? 0 : positiveEdge / factor;

		const firstPositive = size;
		if (positiveEdge != null) {
			const positiveBins = bins - negativeBins - (zeroBucket || leadingZero ? 1 : 0);
			for (let i = 0; i <= positiveBins; i++) values[size++] = positiveEdge * factor ** i;
			note(positiveEdge);
		}
		const zeroAnchor = zeroBucket && (align === 0 ? (zeroBucket[0] + zeroBucket[1]) / 2 : zeroBucket[align === -1 ? 1 : 0]);
		index = v => zeroBucket && v === zeroAnchor ? zeroRow : leadingZero && v === start ? 0 :
			v < 0 ? Math.round(Math.log(start / v) / logFactor) :
			firstPositive + Math.round(Math.log(v / positiveEdge) / logFactor + offset);
	}
	else if (factor == null) {
		for (let i = 0; i <= bins; i++) note(values[size++] = start + (i + offset) * step);
		// Clip only the display edge of a labeled first bucket. Its source anchor still indexes row zero.
		if (logBase != null && !axis.ordinal && axis.labels && values[0] <= 0 && values[1] > 0)
			values[0] = values[1] / logBase;
		index = v => Math.round((v - start) / step);
	}
	else {
		const sign = Math.sign(start), logFactor = Math.log(factor);
		for (let i = 0; i <= bins; i++) note(values[size++] = start * factor ** (sign * (i + offset)));
		index = v => Math.round(Math.log(sign < 0 ? start / v : v / start) / logFactor);
	}
	values.length = size;
	return {values, index, zeroRow, threshold: threshold === Infinity ? 1 : threshold};
}
