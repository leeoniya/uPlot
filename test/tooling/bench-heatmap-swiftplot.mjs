import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {it} from 'node:test';
import {prepareSwiftplot} from '../../scripts/bench-heatmap-swiftplot.mjs';

const demo = 'demos/heatmap-cells-swiftplot.html';
const filename = 'swiftplot-0.13.2.mjs';
const profile = `.cache/heatmap-height-profile/${filename}`;
const pinned = process.env.HEATMAP_SWIFTPLOT_MODULE || new URL(`../../${profile}`, import.meta.url);
const sourceUrl = 'https://esm.sh/swiftplot@0.13.2/es2022/swiftplot.bundle.mjs?exports=brush,dark,heatmap,log,onHover,plot,time,zoom';
const bundleBytes = 56468;

async function fixture(t) {
	// A shared Happy DOM worker's timeout signals keep it alive after the download ends.
	const NativeSignal = t.signal.constructor;
	if (AbortSignal !== NativeSignal) t.mock.method(AbortSignal, 'timeout', NativeSignal.timeout.bind(NativeSignal));
	const root = await mkdtemp(join(tmpdir(), 'heatmap-swiftplot-'));
	t.after(() => rm(root, {recursive: true, force: true}));
	const original = process.env.HEATMAP_SWIFTPLOT_MODULE, fetch = globalThis.fetch;
	t.after(() => {
		globalThis.fetch = fetch;
		if (original === undefined) delete process.env.HEATMAP_SWIFTPLOT_MODULE;
		else process.env.HEATMAP_SWIFTPLOT_MODULE = original;
	});
	delete process.env.HEATMAP_SWIFTPLOT_MODULE;
	globalThis.fetch = () => assert.fail('Unexpected network request');
	const text = await readFile(new URL(`../../${demo}`, import.meta.url), 'utf8');
	await mkdir(join(root, 'demos'));
	await writeFile(join(root, demo), text);
	return {root, text, cache: join(root, 'cache')};
}

it('rejects the CDN wrapper, an invalid override, and a changed demo import', async t => {
	const {root, cache, text} = await fixture(t);
	const requests = [];
	globalThis.fetch = url => {
		requests.push(url);
		return new Response('export * from "/swiftplot@0.13.2/es2022/swiftplot.bundle.mjs?exports=brush,dark,heatmap,log,onHover,plot,time,zoom";');
	};
	await assert.rejects(prepareSwiftplot(root, cache), /SHA-256 mismatch/);
	assert.equal(existsSync(join(cache, filename)), false);
	process.env.HEATMAP_SWIFTPLOT_MODULE = join(root, 'missing');
	await assert.rejects(prepareSwiftplot(root, cache), {code: 'ENOENT'});
	await writeFile(process.env.HEATMAP_SWIFTPLOT_MODULE, Buffer.alloc(bundleBytes));
	await assert.rejects(prepareSwiftplot(root, cache), /SHA-256 mismatch/);
	await writeFile(process.env.HEATMAP_SWIFTPLOT_MODULE, Buffer.alloc(bundleBytes + 1));
	await assert.rejects(prepareSwiftplot(root, cache), /exceeds/);
	await writeFile(join(root, demo), text.replace('esm.sh', 'elsewhere.test'));
	await assert.rejects(prepareSwiftplot(root, cache), /Expected one pinned SwiftPlot import/);
	assert.deepEqual(requests, [sourceUrl]);
});

it('caches the verified download and returns identical local assets offline', {skip: !existsSync(pinned) && 'No pinned module on disk'}, async t => {
	const {root, cache, text} = await fixture(t);
	const bytes = await readFile(pinned);
	globalThis.fetch = url => { assert.equal(url, sourceUrl); return new Response(bytes); };
	const result = await prepareSwiftplot(root, cache);
	assert.equal(result.sourceUrl, sourceUrl);
	assert.equal(result.sha256, '13e4a225758af01c553d18056e4f23b358fd1e899b3809e20231cd83f47f8aea');
	assert.equal(result.module.length, bundleBytes);
	assert.equal(result.modulePath, '/scripts/bench-heatmap-swiftplot-local.mjs');
	assert.deepEqual(result.html, Buffer.from(text.replace(/https:\/\/esm\.sh\/[^']+/, result.modulePath)));
	assert.deepEqual(result.module, bytes);
	assert.deepEqual(await readFile(join(cache, filename)), bytes);
	globalThis.fetch = () => assert.fail('Unexpected network request');
	assert.deepEqual(await prepareSwiftplot(root, cache), result);
	await writeFile(join(cache, filename), 'corrupt');
	await assert.rejects(prepareSwiftplot(root, cache), /SHA-256 mismatch/);
	process.env.HEATMAP_SWIFTPLOT_MODULE = join(root, 'override.mjs');
	await writeFile(process.env.HEATMAP_SWIFTPLOT_MODULE, bytes);
	assert.deepEqual(await prepareSwiftplot(root, cache), result);
});
