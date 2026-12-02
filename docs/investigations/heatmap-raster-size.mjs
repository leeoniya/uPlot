// node docs/investigations/heatmap-raster-size.mjs
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';

import {fileURLToPath} from 'node:url';

import {brotliCompressSync, constants, gzipSync} from 'node:zlib';
import {rolldown} from 'rolldown';

const modulePath = name => fileURLToPath(new URL(`../../demos/lib/${name}.js`, import.meta.url));

// Re-export only the public plugins. A file entry would also retain the internal shared factory.
const exportsFor = names => names.map(name => {
	const file = modulePath(name);
	return `export {${name}} from ${JSON.stringify(file)};`;
}).join('\n');
const path = 'heatmapPlugin', raster = 'heatmapRasterPlugin';
const table = [];
const entries = existsSync(modulePath(raster)) ? {path: [path], raster: [raster], both: [path, raster]} : {path: [path]};
for (const [entry, names] of Object.entries(entries)) {
	const bundle = await rolldown({
		input: 'plugins', platform: 'browser',
		plugins: [{name: 'public-entry', resolveId: id => id === 'plugins' ? '\0plugins' : null,
			load: id => id === '\0plugins' ? exportsFor(names) : null}],
	});
	try {
		const {output: [chunk]} = await bundle.generate({format: 'es', minify: true});
		const {code} = chunk;
		assert.equal(code.includes('new Path2D'), names.includes(path));
		assert.equal(code.includes('.putImageData('), names.includes(raster));
		table.push({entry, minified: Buffer.byteLength(code), gzip9: gzipSync(code, {level: 9}).length,
			brotli11: brotliCompressSync(code, {params: {[constants.BROTLI_PARAM_QUALITY]: 11}}).length});
	}
	finally { await bundle.close(); }
}
console.table(table);
