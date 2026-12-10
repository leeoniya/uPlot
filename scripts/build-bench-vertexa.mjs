// Vertexa publishes ESM with Vite-style WGSL ?raw imports, not a browser bundle.
import {rolldown} from 'rolldown';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtemp, mkdir, readFile, rm} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';

const packages = {
	'vertexa-chart': 'pJi6fe8Lrvqt/fLusIs7Zs8laRGaIxUjbH/CAxhCWkaNacbq7PSVHNoXyP57v4eQziU1QrWVYJqOyuVuYnNlIg==',
	'renderer-webgpu': '9/ONU+bqR0uFsIO+1/Cy//whp/icRibz4h5TmbzBDrHnBsybJ7lcsAjIOKNQ5vSxQyYt85kbLSN9fqSC/O8jHQ==',
	'overlay-d3': 'KdaR9aHRcDxdvEu+Lg3ikA3im6Hmy1JMG3hri9/aEW/eXjGSU8OJaQJU0QvjzF3VLPvDJbLpSztIuEamtBc7xg==',
};
const tmp = await mkdtemp(join(tmpdir(), 'uplot-vertexa-'));
const scope = join(tmp, 'node_modules/@lineandvertexsoftware');
let build;
try {
	const licenses = new Set();
	for (const [name, hash] of Object.entries(packages)) {
		const url = `https://registry.npmjs.org/@lineandvertexsoftware/${name}/-/${name}-0.2.0.tgz`;
		const response = await fetch(url, {signal: AbortSignal.timeout(30000)});
		if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
		const bytes = Buffer.from(await response.arrayBuffer());
		if (createHash('sha512').update(bytes).digest('base64') !== hash) throw new Error(`Invalid ${name} archive.`);
		const dir = join(scope, name);
		await mkdir(dir, {recursive: true});
		execFileSync('tar', ['xz', '--strip-components=1', '-C', dir], {input: bytes});
		licenses.add((await readFile(join(dir, 'LICENSE'), 'utf8')).trim());
	}
	build = await rolldown({input: join(scope, 'vertexa-chart/dist/index.js'), external: ['d3'],
		moduleTypes: {'.wgsl': 'text'}, plugins: [{name: 'raw-wgsl', resolveId(id, importer) {
			if (id.endsWith('.wgsl?raw')) return resolve(dirname(importer), id.slice(0, -4));
		}}]});
	await build.write({file: fileURLToPath(new URL('../bench/vendor/vertexa-0.2.0.min.js', import.meta.url)),
		format: 'iife', name: 'benchmarkVertexa', globals: {d3: 'd3'}, minify: true,
		banner: `/*! Built by scripts/build-bench-vertexa.mjs\n${[...licenses].join('\n\n')}\n*/`});
}
finally { await build?.close(); await rm(tmp, {recursive: true, force: true}); }
