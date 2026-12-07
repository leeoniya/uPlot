import { readFileSync } from 'node:fs';

let template;

export function createDemoRoot({width, height, colorCount} = {}) {
	if (!template) {
		const html = readFileSync(new URL('../../demos/heatmap-cells.html', import.meta.url), 'utf8');
		// Only the real demo subtree is needed, not the page scripts, CSS, or indentation nodes.
		const page = document.createElement('template');
		page.innerHTML = html.match(/<main\b[^]*?<\/main>/)[0].replace(/>\s+</g, '><');
		template = page.content.querySelector('#demo');
	}
	const root = document.importNode(template, true);
	if (width != null) Object.defineProperty(root.querySelector('#plot'), 'clientWidth', {value: width});
	if (height != null) root.querySelector('#height').value = String(height);
	if (colorCount != null) root.querySelector('#color-count').value = String(colorCount);
	return document.body.appendChild(root);
}
