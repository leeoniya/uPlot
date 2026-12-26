// From the project root: node docs/investigations/instance-props.mjs
// Generate in memory. Importing rolldown.config.js directly also writes dist/uPlot.min.css.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { eachMapping, TraceMap } from '@jridgewell/trace-mapping';
import { rolldown, VERSION } from 'rolldown';

const file = 'dist/uPlot.iife.min.js';
const shipped = readFileSync(file, 'utf8');
const entry = resolve('dist/uPlot.esm.js');
const first = await rolldown({ input: './src/uPlot.js' });
// Remove comments before mapping. The second pass needs the map for exactly this text.
const { output: [esm] } = await first.generate({
	file: entry, format: 'es', name: 'uPlot', comments: { jsdoc: false }, sourcemap: 'hidden',
});
await first.close();

const second = await rolldown({
	input: entry,
	plugins: [{
		name: 'mapped-esm',
		load: id => id === entry ? { code: esm.code, map: esm.map } : null,
	}],
});

const fixed = {
	_ranges: '_a', _scanAbs: '_b', _ptSpan: '_c', _scanOff: '_d',
	_log: '_f', _timed: '_g', _mark: '_h',
};
const narrow = Object.keys(fixed);
const wider = [...narrow, '_disp', '_absCut', '_tickFit', '_raw', '_grid', '_sizeHint', '_marks', '_textKeys', '_labelValues'];
const nested = ['_band', '_bandFill', '_bandClip', '_barSpan', '_isolated', '_area', '_hi', '_lo', '_shape', '_width'];
const external = ['_base', '_asinh', '_lock', '_policy', '_labelWidths'];
const names = keys => new RegExp(`^(?:${keys.join('|')})$`);
const trials = {
	baseline: null,
	fixed: { include: names(narrow), cache: fixed },
	auto: { include: names(narrow) },
	wider: { include: names(wider) },
	'with nested': { include: names([...wider, ...nested]) },
	'unsafe: external': { include: names([...wider, ...external]) },
	'unsafe: dynamic': { include: names([...wider, ...external, '_emphFont']) },
	'unsafe: prefix': { include: /^_/ },
};

function checkMap({ code, map }, cache) {
	assert.deepEqual(cache, fixed);
	const lines = code.split('\n');
	const original = new Map(map.sources.map((path, i) => [path, map.sourcesContent[i].split('\n')]));
	const counts = {};
	eachMapping(new TraceMap(map), m => {
		if (!Object.hasOwn(cache, m.name))
			return;
		assert.ok(lines[m.generatedLine - 1].startsWith(cache[m.name], m.generatedColumn));
		assert.ok(original.get(m.source)[m.originalLine - 1].startsWith(m.name, m.originalColumn));
		counts[m.name] = (counts[m.name] ?? 0) + 1;
	});
	assert.deepEqual(Object.keys(counts).sort(), narrow.slice().sort());
	console.log('Mapped property sites:', counts);
}

const results = {};
console.log(`Node ${process.version}, Rolldown ${VERSION}`);
try {
	for (const [trial, mangleProps] of Object.entries(trials)) {
		const { output: [chunk], mangleCache } = await second.generate({
			file, name: 'uPlot', format: 'iife', esModule: false, banner: shipped.split('\n', 1)[0],
			sourcemap: trial === 'fixed' ? 'hidden' : false,
			minify: {
				compress: { target: 'es2022', treeshake: { propertyReadSideEffects: false } },
				mangle: { toplevel: false, reserved: ['uPlot'] },
				codegen: { removeWhitespace: true, legalComments: 'inline' },
				mangleProps: mangleProps ?? undefined,
			},
			comments: { legal: true, annotation: false, jsdoc: false },
		});
		if (trial === 'baseline' && chunk.code !== shipped)
			console.warn('Baseline differs from dist. Check the source revision and locked Rolldown version.');
		if (trial === 'fixed')
			checkMap(chunk, mangleCache);
		results[trial] = {
			keys: Object.keys(mangleCache ?? {}).length,
			raw: Buffer.byteLength(chunk.code),
			gzip: gzipSync(chunk.code, { level: 9 }).length,
			brotli: brotliCompressSync(chunk.code, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length,
		};
	}
	console.table(results);
}
finally {
	await second.close();
}
