import '../../scripts/instrument.mjs';
import uPlot from '../../src/uPlot.js';

// Keep geometry available for assertions after draw. Cache policy tests import uPlot directly.
export function withPathCache(Plot) {
	function create([opts, ...args]) {
		return new Plot({ ...opts, cache: { paths: true, ...opts.cache } }, ...args);
	}

	// Demos call uPlot with or without new and copy its static methods.
	return new Proxy(Plot, {
		apply: (_, self, args) => create(args),
		construct: (_, args) => create(args),
	});
}

export default withPathCache(uPlot);
