// Node/Bun CPU benchmarks: exercise the renderer's path construction without retaining per-cell draw logs.
import './instrument.mjs';

const noop = () => {};
HTMLCanvasElement.prototype.getContext = function() {
	return this.benchContext ??= {
		clearRect() { this.count = this.sum = 0; },
		fill(path) { if (path) { this.count += path.count; this.sum += path.sum; } },
		...Object.fromEntries(['save', 'restore', 'stroke', 'clip', 'beginPath', 'moveTo', 'lineTo',
			'fillRect', 'fillText', 'translate', 'rotate', 'setLineDash', 'arc'].map(name => [name, noop])),
	};
};
globalThis.Path2D = class {
	count = 0;
	sum = 0;
	rect(x, y, w, h) { this.count++; this.sum += x + 3 * y + 5 * w + 7 * h; }
};
