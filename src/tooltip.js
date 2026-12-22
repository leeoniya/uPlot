import { placeDiv } from './dom.js';

export function createTooltip(self, win, activeGroup, cachedRect) {
	// A single table can position itself. Multiple tables share one floating box.
	const shared = self.tooltips.length > 1;
	const parent = shared ? placeDiv('u-tooltips', self.over) : self.over;

	let node, table;
	let width = 0, height = 0;

	// An offscreen anchor can scroll back into view without a cursor update.
	function hasAnchor(group) {
		return group?.el && group.opts.order.length > 0 && self.cursor.left >= 0 && self.cursor.top >= 0;
	}

	function update(rect = cachedRect()) {
		if (node == null)
			return;

		const group = activeGroup();
		let display = 'none';
		if (hasAnchor(group)) {
			// syncRect passes the refreshed rect back to update before it fires the hook.
			if (rect == null)
				return self.syncRect();
			const {left, top} = self.cursor;
			const x = rect.left + left;
			const y = rect.top + top;
			// Avoid a viewport layout read when the tooltip cannot be shown.
			if (left <= rect.width && top <= rect.height && x >= 0 && y >= 0) {
				const {clientWidth, clientHeight} = win.document.documentElement;
				if (x <= clientWidth && y <= clientHeight) {
					const {gap} = group.opts;
					display = '';
					const tx = x + width + gap > clientWidth ? x - width - gap : x + gap;
					const ty = y + height + gap > clientHeight ? y - height - gap : y + gap;
					node.style.transform = `translate(${tx}px, ${ty}px)`;
				}
			}
		}
		if (shared && table != group?.el) {
			if (table) table.style.display = 'none';
			table = group?.el;
			if (table) table.style.display = '';
		}
		node.style.display = display;
	}


	const observer = new win.ResizeObserver(([entry]) => {
		const {inlineSize, blockSize} = entry.borderBoxSize[0];
		// Hidden tables report zero; retain their last visible size.
		if (inlineSize > 0 && blockSize > 0) {
			width = inlineSize;
			height = blockSize;
			update();
		}
	});

	return {
		parent,
		hasAnchor: () => hasAnchor(activeGroup()),
		mount(group, el) {
			group.el = el;
			if (shared) el.style.display = 'none';
			if (node == null) {
				node = shared ? parent : el;

				observer.observe(node, {box: 'border-box'});
			}
			update();
			group.opts.mount(self, el);
		},
		update,
		destroy() {
			observer.disconnect();

			if (shared) parent.remove();
			node = table = null;
		},
	};
}
