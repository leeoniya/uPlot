// Start with two middle rows so the update expands both ends of the time axis.
export function smallLifecycleData(packed) {
	const fields = packed[0];
	const start = fields + 1;
	const rows = (packed.length - start) / fields;
	if (!Number.isSafeInteger(fields) || fields < 1 || !Number.isInteger(rows) || rows < 4)
		throw new Error('Expected a packed header and at least four complete rows.');
	const first = start + Math.floor((rows - 2) / 2) * fields;
	return [...packed.slice(0, start), ...packed.slice(first, first + 2 * fields)];
}
