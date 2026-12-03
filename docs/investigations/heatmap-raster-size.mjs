// node docs/investigations/heatmap-raster-size.mjs
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {brotliCompressSync, constants, gzipSync} from 'node:zlib';
import {rolldown} from 'rolldown';

const input = fileURLToPath(new URL('../../demos/lib/heatmapPlugin.js', import.meta.url));
const bundle = await rolldown({input, platform: 'browser'});
try {
	const {output: [{code, exports}]} = await bundle.generate({format: 'es', minify: true});
	assert.deepEqual(exports, ['heatmapPlugin']);
	assert(!code.includes('new Path2D'));
	assert(code.includes('.putImageData('));
	console.table([{entry: 'heatmapPlugin', minified: Buffer.byteLength(code), gzip9: gzipSync(code, {level: 9}).length,
		brotli11: brotliCompressSync(code, {params: {[constants.BROTLI_PARAM_QUALITY]: 11}}).length}]);
}
finally { await bundle.close(); }
