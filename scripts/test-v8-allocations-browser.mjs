// Budgets are median JS heap growth per operation, not retained memory or native Path2D storage.
// Calibrated with Chrome Headless Shell 159; review both tiers before changing a budget.
export const cases = [
	// operation, column, length, normal bytes, Maglev bytes (if different)
	['scan', 'packed', 32768, 512],
	['scan', 'holey', 32768, 512],
	['scan', 'nullable', 32768, 512],
	['scan', 'joined', 32768, 512],
	['linear', 'packed', 32768, 1024, 14336],
	['linear', 'holey', 32768, 1024, 14336],
	// Wide buckets in reverse expose the per-column cost of a boxed inverse projection.
	['reverse', 'packed', 131072, 1024],
	['linear', 'nullable', 16384, 9216, 262144],
	['linear', 'joined', 16384, 9216, 256000],
	['sparse', 'packed', 2048, 768],
	['stepped', 'packed', 2048, 768],
	['spline', 'packed', 2048, 26624],
	['points', 'packed', 4096, 1024, 53248],
	['bars', 'packed', 96, 11520],
	['posToVal', 'packed', 1024, 256, 13312],
	['setData', 'packed', 32768, 4096, 16384],
	['setData', 'holey', 32768, 4096, 16384],
	['setData', 'joined', 16384, 12288, 262144],
	['setData', 'f32-nan', 16384, 17408, 233472],
	['setData', 'f64-nan', 16384, 17408, 233472],
	['resize', 'holey', 32768, 3072, 15360],
	['stream', 'packed', 600, 98304],
	...['f32', 'f32-nan', 'f64', 'f64-nan'].flatMap(type => [
		['scan', type, 32768, 512],
		['linear', type, 16384, type.endsWith('-nan') ? 15360 : 1024, type.endsWith('-nan') ? 233472 : 14336],
	]),
];

// Evaluated with a fresh copy of the IIFE for each fixture. Do not share even the array
// allocation sites: training a site on null can turn later double arrays into object arrays.
export async function measure(Plot, op, type, n) {
	const Type = type.startsWith('f32') ? Float32Array : type.startsWith('f64') ? Float64Array : null;
	const xs = Type ? new Type(n) : [];
	// Match bench/uplot.mjs: Array(n) stays holey in V8 even though every index is populated.
	const ys = Type ? new Type(n) : type == 'holey' ? Array(n) : [];
	let min = Infinity, max = -Infinity;
	for (let i = 0; i < n; i++) {
		xs[i] = i + 0.125;
		let y = Math.fround(Math.sin(i * 0.017) * 60 + Math.cos(i * 0.13) * 24 + 0.125);
		if (i % 101 == 50) {
			if (type == 'nullable' || type == 'joined') y = null;
			if (type.endsWith('-nan')) y = NaN;
		}
		else if (type == 'joined' && i % 11 == 5) y = undefined;
		ys[i] = y;
		if (y != null) {
			if (y < min) min = y;
			if (y > max) max = y;
		}
	}

	// Check the input layout, not V8's choice of optimized code. A packed substitute would
	// silently miss the holey-double regression even if the values were identical.
	if (type == 'packed' || type == 'holey') {
		const layout = new Function('a', 'return %HasDoubleElements(a) && (%HasHoleyElements(a) ? "holey" : "packed")');
		if (layout(xs) != 'packed' || layout(ys) != type) throw Error('Unexpected V8 array layout');
	}

	const name = op + '/' + type;
	const stream = op == 'stream';
	const draw = stream || op == 'setData' || op == 'resize';
	const data = [xs, ys];
	if (stream) for (let i = 0; i < 5; i++) data.push(ys.slice());
	let draws = 0;
	const width = stream ? 1920 : op == 'reverse' ? 256 : 1024;
	const u = new Plot({
		width, height: 240, pxRatio: 1, pxAlign: !stream, padding: [0, 0, 0, 0],
		axes: [{show: false}, {show: false}], cursor: {show: false}, legend: {show: false},
		scales: {x: {time: false, dir: op == 'reverse' ? -1 : 1}, y: draw ? {} : {range: [-100, 100]}},
		series: [{}, ...data.slice(1).map(() => ({stroke: 'red', fill: stream ? '#f002' : null, points: {show: false}}))],
		drawOrder: draw ? ['series'] : [], hooks: {draw: [() => draws++]},
	}, data, document.body);
	try {
		await Promise.resolve();
		if (u.bbox.width != width || u._data[0] !== xs || u._data[1] !== ys) throw Error('Unexpected chart geometry or data copy');
		let run;
		if (op == 'scan') {
			run = () => {
				const pair = Plot.scan(u, 'y');
				if (pair[0] !== min || pair[1] !== max) throw Error('Incorrect extrema');
			};
		}
		else if (op == 'posToVal') {
			run = () => {
				let sum = 0;
				for (let i = 0; i < width; i++) sum += u.posToVal(i, 'x', true);
				if (!(sum > 0)) throw Error('Invalid projection');
			};
		}
		else if (draw) {
			const change = op == 'resize'
				? () => u.setSize({width: u.width == width ? width + 1 : width, height: 240})
				: () => u.setData(data);
			run = () => {
				const before = draws;
				u.batch(change);
				if (draws != before + 1 || u.series[1].min !== min || u.series[1].max !== max)
					throw Error('Expected one complete draw');
			};
		}
		else {
			// each bypasses the points cache. A hit would conceal regressions in the builder.
			const kind = op == 'reverse' || op == 'sparse' ? 'linear' : op;
			const build = kind == 'points' ? Plot.paths.points({each() {}}) : Plot.paths[kind]();
			const gaps = type == 'nullable' || type == 'joined' || type.endsWith('-nan');
			run = () => {
				const path = build(u, 1, 0, n - 1);
				if (!((path.stroke ?? path.fill) instanceof Path2D) || !!path.gaps?.length != gaps)
					throw Error('Unexpected path or gaps');
			};
		}

		for (let i = 0; i < 120; i++) run();
		// GC can clear weak code dependencies. Rewarm before sampling, not between samples.
		gc();
		for (let i = 0; i < 12; i++) run();
		await new Promise(resolve => setTimeout(resolve, 10));
		const samples = [];
		for (let i = 0; i < 7; i++) {
			const id = name + ':' + i;
			performance.mark(id + ':start');
			const before = performance.memory.usedJSHeapSize;
			run();
			const bytes = performance.memory.usedJSHeapSize - before;
			performance.mark(id + ':end');
			samples.push(bytes);
		}
		return samples;
	}
	finally { u.destroy(); }
}
