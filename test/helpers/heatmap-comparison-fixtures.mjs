import { readFileSync } from 'node:fs';
import { generateHeatmapCells } from '../../demos/lib/heatmapCellsData.js';

let reference;

export function comparisonFrames() {
	// Keep the 32-day source as the mutation oracle; only its copies go to the adapters.
	reference ??= generateHeatmapCells({ seed: 1, columns: 64, interval: 12 * 60 * 60 * 1000, xGapProbability: .1 });
	return { frames: structuredClone(reference), snapshot: reference };
}

const pages = new Map();

export function comparisonPage(name) {
	if (!pages.has(name)) {
		const html = readFileSync(new URL(`../../demos/heatmap-cells-${name}.html`, import.meta.url), 'utf8');
		pages.set(name, new DOMParser().parseFromString(html, 'text/html'));
	}
	return pages.get(name);
}

export function comparisonRoot(name, width) {
	const root = document.importNode(comparisonPage(name).querySelector('#demo'), true);
	if (width != null) Object.defineProperty(root.querySelector('#plot'), 'clientWidth', { configurable: true, value: width });
	return document.body.appendChild(root);
}
