export function createTooltip(self, options, cachedRect) {
	const {gap} = options;
	let node, observer, win;
	let width = 0, height = 0;

	function update(rect = cachedRect()) {
		if (node == null)
			return;

		// Refresh and position before the syncRect hook; don't run a second pass on return.
		if (rect == null)
			return syncRect();
		const {left, top} = self.cursor;
		const x = rect.left + left;
		const y = rect.top + top;
		const viewport = win.document.documentElement;
		const viewportWidth = viewport.clientWidth;
		const viewportHeight = viewport.clientHeight;
		const visible = self.tooltip.order.length > 0 && self.tooltip.idxs.some(idx => idx != null)
			&& left >= 0 && top >= 0 && left <= rect.width && top <= rect.height
			&& x >= 0 && y >= 0 && x <= viewportWidth && y <= viewportHeight;

		node.style.display = visible ? '' : 'none';

		if (visible) {
			const tx = x + width + gap > viewportWidth ? x - width - gap : x + gap;
			const ty = y + height + gap > viewportHeight ? y - height - gap : y + gap;
			node.style.transform = `translate(${tx}px, ${ty}px)`;
		}
	}

	// Core passes the refreshed rect to update, without reentering its rect getter.
	const syncRect = () => self.syncRect();

	return {
		mount(self, el) {
			node = el;
			win = el.ownerDocument.defaultView ?? window;
			win.addEventListener('scroll', syncRect, true);
			win.addEventListener('resize', syncRect);
			observer = new win.ResizeObserver(([entry]) => {
				const {inlineSize, blockSize} = entry.borderBoxSize[0];
				// Hidden tables report zero; retain their last visible size.
				if (inlineSize > 0 && blockSize > 0) {
					width = inlineSize;
					height = blockSize;
					update();
				}
			});
			observer.observe(node, {box: 'border-box'});
			update();
			options.mount(self, el);
		},
		update,
		destroy() {
			observer?.disconnect();
			win?.removeEventListener('scroll', syncRect, true);
			win?.removeEventListener('resize', syncRect);
			node = observer = null;
		},
	};
}
