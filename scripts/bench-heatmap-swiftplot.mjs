import {createHash, randomUUID} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {mkdir, readFile, rename, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const filename = 'swiftplot-0.13.1.mjs';
const profileDir = '.cache/heatmap-height-profile';
const modulePath = '/scripts/bench-heatmap-swiftplot-local.mjs';
const entryUrl = 'https://esm.sh/swiftplot@0.13.1?bundle&target=es2022&exports=brush,dark,heatmap,log,onHover,plot,time,zoom';
// Download this standalone ESM, not the demo's esm.sh re-export wrapper.
const sourceUrl = 'https://esm.sh/swiftplot@0.13.1/es2022/swiftplot.bundle.mjs?exports=brush,dark,heatmap,log,onHover,plot,time,zoom';
const expectedHash = '839a3d1079ce4fcb3e74ba7137e7944d62c9aaddc0547b83ede9bb307154c391';
const expectedBytes = 56468;

async function verifiedModule(stream, source) {
	const chunks = [];
	let size = 0;
	for await (const chunk of stream) {
		size += chunk.length;
		if (size > expectedBytes) throw new Error(`SwiftPlot module exceeds ${expectedBytes} bytes: ${source}`);
		chunks.push(chunk);
	}
	const module = Buffer.concat(chunks, size);
	const sha256 = createHash('sha256').update(module).digest('hex');
	if (sha256 !== expectedHash)
		throw new Error(`SwiftPlot SHA-256 mismatch for ${source}: expected ${expectedHash}, got ${sha256} (${size} bytes)`);
	return {module, sha256};
}

// Call once before trials. Serve html at the demo's original path and module at modulePath.
// HEATMAP_SWIFTPLOT_MODULE selects an exact local file and disables downloads.
// Otherwise, try cacheDir, then the original profile cache. Only a cache miss needs sourceUrl.
export async function prepareSwiftplot(root, cacheDir = join(root, profileDir)) {
	const demo = join(root, 'demos/heatmap-cells-swiftplot.html');
	const text = await readFile(demo, 'utf8');
	const parts = text.split(`import('${entryUrl}')`);
	if (parts.length !== 2) throw new Error(`Expected one pinned SwiftPlot import in ${demo}`);
	const page = {html: Buffer.from(parts.join(`import('${modulePath}')`)), modulePath, sourceUrl};

	const override = process.env.HEATMAP_SWIFTPLOT_MODULE;
	const cachePath = join(cacheDir, filename);
	const paths = override ? [override] : new Set([cachePath, join(root, profileDir, filename)]);
	for (const path of paths) {
		try { return {...page, ...await verifiedModule(createReadStream(path), path)}; }
		catch (error) {
			if (override || error.code !== 'ENOENT') throw error;
		}
	}

	let asset;
	try {
		const response = await fetch(sourceUrl, {redirect: 'error', signal: AbortSignal.timeout(30000)});
		if (!response.ok) throw new Error(`HTTP ${response.status}`);
		asset = await verifiedModule(response.body, sourceUrl);
	}
	catch (cause) {
		throw new Error(`Cannot download ${sourceUrl}: ${cause.message}. For offline use, set HEATMAP_SWIFTPLOT_MODULE to the pinned module file.`, {cause});
	}

	await mkdir(cacheDir, {recursive: true});
	const temp = `${cachePath}.${randomUUID()}.tmp`;
	try {
		await writeFile(temp, asset.module);
		await rename(temp, cachePath);
	}
	finally { await rm(temp, {force: true}); }
	return {...page, ...asset};
}
