// Ported from Grafana: https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/candlestick/utils.ts
export function candlestickPlugin({
	fields,
	mode = 'candles+volume',
	candleStyle = 'candles',
	colorStrategy = 'open-close',
	upColor = '#56a64b',
	downColor = '#e02f44',
	flatColor = '#808080',
	volumeAlpha = 0.5,
	flatAsUp = true,
}) {
	const {open: oIdx, high: hIdx, low: lIdx, close: cIdx, volume: vIdx} = fields;
	const priceFields = [oIdx, hIdx, lIdx, cIdx];
	const isYField = idx => Number.isInteger(idx) && idx > 0;
	const renderPrice = mode != 'volume' && priceFields.every(isYField);
	const renderVolume = mode != 'candles' && isYField(vIdx);
	const asCandles = candleStyle == 'candles';
	const closeClose = colorStrategy == 'close-close';
	const colors = [upColor, downColor, flatColor];
	const customFields = [...(renderPrice ? priceFields : []), ...(renderVolume ? [vIdx] : [])];

	const closestPairs = new WeakMap();

	function closestTimePair(u, tData, oData) {
		let pair = closestPairs.get(u);
		if (pair != null)
			return pair;

		pair = [];
		let prev = null;
		let minDelta = Infinity;
		for (let i = 0; i < tData.length; i++) {
			if (oData[i] === undefined)
				continue;
			const time = tData[i];
			if (!Number.isFinite(time))
				continue;

			if (prev != null) {
				const delta = Math.abs(time - prev);
				if (delta < minDelta) {
					minDelta = delta;
					pair[0] = prev;
					pair[1] = time;
				}
			}
			prev = time;
		}
		closestPairs.set(u, pair);
		return pair;
	}

	function position(u, scale, value) {
		return Number.isFinite(value) && scale != null ? Math.round(u.valToPos(value, scale, true)) : NaN;
	}

	function fillPaths(ctx, paths) {
		for (let i = 0; i < colors.length; i++) {
			ctx.fillStyle = colors[i];
			ctx.fill(paths[i]);
		}
	}

	function draw(u) {
		const drawPrice = renderPrice && u.series[cIdx] != null && u.series[cIdx].show !== false;
		const drawVolume = renderVolume && u.series[vIdx] != null && u.series[vIdx].show !== false;
		if (!drawPrice && !drawVolume)
			return;

		const tData = u.data[0];
		const oData = u.data[oIdx];
		const cData = u.data[cIdx];
		const hData = drawPrice ? u.data[hIdx] : null;
		const lData = drawPrice ? u.data[lIdx] : null;
		const vData = drawVolume ? u.data[vIdx] : null;
		const [idx0, idx1] = u.series[0].idxs ?? [];
		if (tData == null || oData == null || cData == null || idx0 == null || idx1 == null || idx0 > idx1)
			return;

		const {left, top, width, height} = u.bbox;
		const xScale = u.series[0].scale;
		const oScale = u.series[oIdx]?.scale;
		const hScale = u.series[hIdx]?.scale;
		const lScale = u.series[lIdx]?.scale;
		const cScale = u.series[cIdx]?.scale;
		const vScale = u.series[vIdx]?.scale;
		// The closest pair is data-dependent; its pixel width depends on the current viewport.
		const pair = closestTimePair(u, tData, oData);
		const colWidth = pair.length == 0 ? width : Math.abs(u.valToPos(pair[1], xScale, true) - u.valToPos(pair[0], xScale, true));

		if (!Number.isFinite(colWidth))
			return;

		const pxRatio = u.pxRatio;
		const minSize = Math.max(1, Math.round(pxRatio));
		const barWidth = Math.max(minSize, Math.round(0.7 * colWidth));
		// Use the unsnapped body width so DPR rounding does not move the thickness threshold.
		const stickWidth = Math.max(1, Math.round((0.7 * colWidth < 8 * pxRatio ? 1 : 2) * pxRatio));
		const stickOffset = asCandles ? 0 : Math.floor(stickWidth / 2);
		const outlineWidth = stickWidth;
		const halfWidth = Math.floor(barWidth / 2);
		const pricePaths = drawPrice ? colors.map(() => new Path2D()) : null;
		const volumePaths = drawVolume ? colors.map(() => new Path2D()) : null;
		const zeroPx = drawVolume ? position(u, vScale, 0) : NaN;

		for (let i = idx0; i <= idx1; i++) {
			const open = oData[i];
			const close = cData[i];
			if (!Number.isFinite(open) || !Number.isFinite(close))
				continue;

			const tPx = position(u, xScale, tData[i]);
			if (!Number.isFinite(tPx))
				continue;

			const dir = closeClose
				? (Number.isFinite(cData[i - 1]) ? close - cData[i - 1] : NaN)
				: close - open;
			const pathIdx = dir > 0 ? 0 : dir < 0 ? 1 : flatAsUp && dir == 0 ? 0 : 2;
			const barLeft = tPx - halfWidth;

			if (drawVolume) {
				const vPx = position(u, vScale, vData?.[i]);
				const volumeHeight = zeroPx - vPx;
				if (Number.isFinite(vPx) && Number.isFinite(volumeHeight))
					volumePaths[pathIdx].rect(barLeft, vPx, barWidth, volumeHeight);
			}

			if (drawPrice) {
				const oPx = position(u, oScale, open);
				const cPx = position(u, cScale, close);
				const hPx = position(u, hScale, hData?.[i]);
				const lPx = position(u, lScale, lData?.[i]);
				const bodyTop = Math.min(oPx, cPx);
				const bodyHeight = Math.max(minSize, Math.abs(cPx - oPx));
				const stickHeight = lPx - hPx;

				if (
					!Number.isFinite(oPx) || !Number.isFinite(cPx) ||
					!Number.isFinite(hPx) || !Number.isFinite(lPx) ||
					!Number.isFinite(bodyHeight) || !Number.isFinite(stickHeight)
				)
					continue;

				const outerPath = pricePaths[pathIdx];
				const stickLeft = tPx - Math.floor(stickWidth / 2);
				const hollow = asCandles && closeClose && close >= open && barWidth > 2 * outlineWidth && bodyHeight > 2 * outlineWidth;
				if (hollow) {
					outerPath.rect(stickLeft, hPx, stickWidth, bodyTop - hPx);
					outerPath.rect(stickLeft, bodyTop + bodyHeight, stickWidth, lPx - bodyTop - bodyHeight);
				}
				else
					outerPath.rect(stickLeft, hPx - stickOffset, stickWidth, stickHeight + (asCandles ? 0 : stickWidth));

				if (asCandles) {
					outerPath.rect(barLeft, bodyTop, barWidth, bodyHeight);
					// Opposite winding leaves a hole without erasing the grid or volume beneath it.
					if (hollow)
						outerPath.rect(barLeft + outlineWidth, bodyTop + bodyHeight - outlineWidth, barWidth - 2 * outlineWidth, 2 * outlineWidth - bodyHeight);
				}
				else {
					outerPath.rect(barLeft, oPx - stickOffset, halfWidth, stickWidth);
					outerPath.rect(tPx, cPx - stickOffset, barWidth - halfWidth, stickWidth);
				}
			}
		}

		const ctx = u.ctx;
		const clip = new Path2D();
		clip.rect(left, top, width, height);
		ctx.save();
		ctx.clip(clip);
		if (drawVolume) {
			ctx.globalAlpha = volumeAlpha;
			fillPaths(ctx, volumePaths);
		}
		if (drawPrice) {
			ctx.globalAlpha = 1;
			fillPaths(ctx, pricePaths);
		}
		ctx.restore();
	}

	return {
		opts(u, opts) {
			for (const idx of customFields) {
				const series = opts.series[idx];
				if (series != null) {
					series.paths = () => null;
					series.points = {...series.points, show: false};
				}
			}
		},
		hooks: {
			setData: u => closestPairs.delete(u),
			drawAxes: draw,
		},
	};
}
