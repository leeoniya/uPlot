import { it } from 'node:test';
import assert from 'node:assert/strict';
import '../../scripts/instrument.mjs';
import zoomPlugin from '../../demos/schottky-spectrum/zoom-plugin.js';

it('handles each drag move once, including outside the overlay, and cleans up on destroy', t => {
	const host = document.createElement('div');
	const over = document.createElement('div');
	host.attachShadow({mode: 'open'}).append(over);
	document.body.append(host);
	t.after(() => host.remove());
	const rect = t.mock.method(over, 'getBoundingClientRect', () => ({left: 0, top: 0, width: 100, height: 100}));
	const {hooks} = zoomPlugin({editAxis: false});
	hooks.init({over, scales: {x: {min: 0, max: 1}, y: {min: 0, max: 1}}});
	const selection = over.querySelector('.u-p-selection-rect');
	const mouse = (target, type, x) => target.dispatchEvent(new MouseEvent(type, {
		bubbles: true, composed: true, cancelable: true, button: 0, clientX: x, clientY: 10,
	}));

	mouse(over, 'mousedown', 0);
	mouse(over, 'mousemove', 40);
	assert.equal(rect.mock.callCount(), 2, 'one geometry read at start and one for the bubbled move');
	assert.equal(selection.style.width, '40px');
	mouse(document, 'mousemove', 150);
	assert.equal(selection.style.width, '100px');
	mouse(document, 'mouseup', 150);
	assert.equal(selection.style.display, 'none');
	mouse(over, 'mousedown', 0);
	hooks.destroy();
	const reads = rect.mock.callCount();
	mouse(document, 'mousemove', 60);
	assert.equal(rect.mock.callCount(), reads);
});
