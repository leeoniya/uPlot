import {makeDeckChart} from './deckgl.mjs';
export {prepData, updateChart, resizeChart, destroyChart} from './deckgl.mjs';

export function makeChart(input, host, wait) {
	const {Deck, OrthographicView, COORDINATE_SYSTEM} = benchmarkDeckCore;
	const {PathLayer} = benchmarkDeckLayers;
	const {webgpuAdapter} = benchmarkDeckGPU;
	if (!webgpuAdapter) throw new Error('Load the pinned luma.gl WebGPU adapter.');
	return makeDeckChart(input, host, wait, {Deck, OrthographicView, COORDINATE_SYSTEM, PathLayer}, webgpuAdapter);
}
