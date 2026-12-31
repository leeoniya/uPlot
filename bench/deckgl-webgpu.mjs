import {makeDeckChart} from './deckgl.mjs';
export {prepData, updateChart, resizeChart, destroyChart} from './deckgl.mjs';

export function makeChart(input, host, wait) {
	return makeDeckChart(input, host, wait, 'webgpu');
}
