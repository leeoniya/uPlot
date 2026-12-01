export function withoutSort(run) {
	const original = Array.prototype.sort;
	Array.prototype.sort = () => { throw new Error('unexpected sort on ordered data'); };
	try { return run(); }
	finally { Array.prototype.sort = original; }
}
