import { cellFields, compileHeatmapAxis, isCanonical, smallestGap } from './heatmapFrame.js';
import { bucketViews, edgeLabel, edgeValue } from './heatmapBuckets.js';

const isX = field => /^x(Min|Max)?$/.test(field.name);
const isY = field => /^y(Min|Max)?$/.test(field.name);
const seconds = ms => ms / 1000;

function xMaxGrid(step, xs) {
	return xs.length ? {step, extent: [xs[0], xs.at(-1)]} : {step};
}

function positiveCells(cells) {
	const counts = cells[3];
	if (counts.every(v => v > 0)) return cells;
	const sparse = [[], [], [], []];
	for (let i = 0; i < counts.length; i++) {
		if (counts[i] > 0) {
			for (let c = 0; c < 4; c++) sparse[c].push(cells[c][i]);
		}
	}
	return sparse;
}


function rankedCells([xs, lo, hi, counts], xSize, time, drawBounds) {
	const distinct = new Set();
	for (let i = 0; i < lo.length; i++) {
		distinct.add(lo[i] ?? -Infinity);
		distinct.add(hi[i] ?? Infinity);
	}
	const edges = [...distinct].sort((a, b) => a - b), labels = edges.map(edgeLabel);
	const ranks = new Map(edges.map((v, i) => [v, i]));
	const cells = positiveCells([xs, lo.map(v => ranks.get(v ?? -Infinity)), hi.map(v => ranks.get(v ?? Infinity)), counts]);
	return bucketViews({time, x: xMaxGrid(xSize, xs), cells}, edges, labels, true, drawBounds);
}

// A regular cell gives the factor directly, even when its neighbors are missing.
function bucketFactor(lo, hi) {
	for (let i = 0; i < lo.length; i++) {
		const ratio = lo[i] > 0 ? hi[i] / lo[i] : hi[i] < 0 ? lo[i] / hi[i] : 0;
		if (ratio > 1 && ratio < Infinity) return ratio;
	}
}

function inferCellFactor(lo, hi, counts) {
	const a = lo[0], b = hi[0], width = b - a;
	for (let i = 1; i < lo.length; i++) {
		// A repeated row or its reflection has the same width on either grid.
		if (lo[i] === a || (lo[i] === -b && hi[i] === -a)) continue;
		return Math.abs((hi[i] - lo[i]) - width) <= width * 1e-7 ? undefined : bucketFactor(lo, hi);
	}
	// One occupied row can use its ratio. Keep empty columns on the uniform grid.
	if (counts.every(v => v > 0)) return bucketFactor(lo, hi);
}

export function heatmapCells({schema: {fields}, data: {values}}, {auto, ordinal, geometric, linear, y = {}} = {}) {
	const names = fields.map(f => f.name);
	const xField = fields.find(isX), time = xField.type !== 'number';
	const x = compileHeatmapAxis(names, 'x')(values, {step: xField.config?.interval});
	const xs = time ? x.high.map(seconds) : x.high, xSize = time ? seconds(x.step) : x.step;
	const col = name => values[names.indexOf(name)];
	const lo = col('yMin'), hi = col('yMax'), counts = col('count');
	if (lo && hi && !linear) {
		const cells = [xs, lo, hi, counts];
		// Only the legacy time-cell default skips inference. adaptHeatmapFrame always requests it.
		auto ??= !time;
		if (ordinal || y.drawBounds || (auto && !geometric && (lo.includes(null) || hi.includes(null))))
			return rankedCells(cells, xSize, time, y.drawBounds);

		const raw = {data: [null, cells], xSize};
		if (geometric) return {...raw, time, factor: bucketFactor(lo, hi)};
		if (!auto) return raw;
		const factor = inferCellFactor(lo, hi, counts);
		if (factor != null) {
			const signed = lo.some(v => v < 0);
			const hasZeroBucket = signed && lo.some((v, i) => v < 0 && hi[i] > 0);
			return {...raw, time, hasZeroBucket, canLog: !signed || hi.every(v => v > 0),
				...(signed ? {grid: {y: {distr: 3, factor}}} : {factor})};
		}
	}

	// Measure the uniform grid before dropping empty cells, including empty outer buckets.
	const yField = fields.find(isY);
	const row = compileHeatmapAxis(names, 'y')(values, {step: yField.config?.interval}, xs);
	const cells = !time && isCanonical(names) ? values : [xs, row.low, row.high, counts];
	const [min, max] = row.range;
	const loneZero = min < 0 && max > 0 && max - min === row.step;
	return {time, ySize: row.step, fields: cellFields, data: [null, positiveCells(cells)],
		grid: {x: xMaxGrid(xSize, xs), y: xs.length ? {extent: row.range} : {}}, canLog: min > 0 || loneZero,
		...(loneZero && {hasZeroBucket: true})};
}

function rowsFromColumns([xField, ...rows], [domain, ...series], timeSeries, drawBounds) {
	const time = timeSeries || xField.type === 'time' || (xField.type == null && xField.name?.toLowerCase() === 'time');
	const xSize = time ? seconds(xField.config?.interval ?? smallestGap(domain)) : 1;
	if (xSize === Infinity) throw new RangeError('A single timestamp needs an explicit interval');
	const rightEdges = time ? domain.map(seconds) : null;
	// A time series uses centered categories, even when its fields have histogram labels.
	const bounds = timeSeries ? null : rows[0]?.labels;
	const kind = bounds?.le != null ? 'le' : bounds?.ge != null ? 'ge' : null;
	const xs = [], lo = [], hi = [], counts = [];
	for (let col = 0; col < domain.length; col++) {
		for (let row = 0; row < rows.length; row++) {
			const count = series[row][col];
			if (!(count > 0)) continue;
			xs.push(time ? rightEdges[col] : col);
			lo.push(row);
			if (kind) hi.push(row + 1);
			counts.push(count);
		}
	}
	const x = time ? xMaxGrid(xSize, rightEdges) : {categories: domain.map(String)};
	if (!kind) return {time, fields: [time ? 'xMax' : 'x', 'y', 'count'], data: [null, [xs, lo, counts]],
		grid: {x, y: {categories: rows.map(f => f.name)}}};
	const le = kind === 'le', labels = rows.map(f => String(f.labels[kind]));
	if (le) labels.unshift('-Inf'); else labels.push('+Inf');
	return bucketViews({time, x, cells: [xs, lo, hi, counts]}, labels.map(edgeValue), labels, le, drawBounds);
}

export function heatmapRows({schema, data}, {y} = {}) {
	return rowsFromColumns(schema.fields, data.values, false, y?.drawBounds);
}

export function heatmapTimeSeries({schema, data}, ...others) {
	if (!others.length) return rowsFromColumns(schema.fields, data.values, true);
	return rowsFromColumns(schema.fields.concat(others.map(f => f.schema.fields[1])),
		data.values.concat(others.map(f => f.data.values[1])), true);
}

function commonUnit(fields) {
	const units = new Set(fields.map(f => f.config?.unit).filter(Boolean));
	if (units.size === 1) return units.values().next().value;
}

export function adaptHeatmapFrame(frame, ...otherFrames) {
	const {fields, meta} = frame.schema;
	const type = meta?.type ?? (otherFrames.length ? 'timeseries-multi' :
		fields.some(f => f.name === 'count') && fields.some(isX) ? 'heatmap-cells' : 'heatmap-rows');
	let result, yUnit, valueUnit;
	if (type === 'heatmap-cells') {
		result = heatmapCells(frame, {auto: true});
		yUnit = commonUnit(fields.filter(isY));
		valueUnit = fields.find(f => f.name === 'count')?.config?.unit;
	}
	else if (type === 'heatmap-rows') {
		result = heatmapRows(frame);
		valueUnit = commonUnit(fields.slice(1));
	}
	else if (type === 'timeseries-wide' || type === 'timeseries-multi') {
		result = heatmapTimeSeries(frame, ...otherFrames);
		valueUnit = commonUnit([...fields.slice(1), ...otherFrames.map(f => f.schema.fields[1])]);
	}
	else throw new Error(`Unsupported heatmap frame type: ${type}`);

	if (!yUnit && !valueUnit) return result;
	const units = {...(yUnit && {yUnit}), ...(valueUnit && {valueUnit})};
	return {...result, ...units, ...(result.numeric && {numeric: (...args) => ({...result.numeric(...args), ...units})})};
}
