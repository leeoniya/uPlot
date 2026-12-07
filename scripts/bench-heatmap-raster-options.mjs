import assert from 'node:assert/strict';
import {parseArgs} from 'node:util';

export function rasterOptions(args) {
	const {values} = parseArgs({args, options: {dpr: {type: 'string', default: '1,2'}, samples: {type: 'string'}, quick: {type: 'boolean'},
		workload: {type: 'string'}, rounds: {type: 'string'}, view: {type: 'string', default: 'full'}, baseline: {type: 'string'}, arms: {type: 'string'}, trace: {type: 'boolean'}}});
	const dprs = values.dpr.split(',').map(Number), samples = Number(values.samples ?? (values.quick ? 1 : 5));
	assert(dprs.every(n => n === 1 || n === 2) && new Set(dprs).size === dprs.length, 'Use --dpr 1, 2 or 1,2');
	assert(Number.isSafeInteger(samples) && samples > 0, '--samples must be a positive integer');
	const allKinds = ['width', 'height', 'both', 'redraw'];
	const kinds = values.workload == null ? allKinds : [values.workload], view = values.view;
	const isolated = ['slider', 'setData'].includes(values.workload);
	assert(values.rounds == null || (isolated && ['1', '5'].includes(values.rounds)), '--rounds 1 or 5 requires --workload slider or setData');
	const rounds = Number(values.rounds ?? 1), burst = rounds === 5;
	assert((isolated || kinds.every(k => allKinds.includes(k))) && ['full', 'zoom', 'zoom-gap', 'mid-gap'].includes(view), 'Invalid workload or view');
	assert(isolated || (!values.trace && values.arms == null), '--trace and --arms require --workload slider or setData');
	assert(!isolated || (view === 'full' && values.baseline == null), 'The slider and setData comparisons require --view full and no frozen baseline');
	const available = isolated ? ['uplot', 'swiftplot'] : values.baseline ? ['baseline', 'uplot'] : ['uplot'];
	const arms = values.arms != null ? values.arms.split(',') : available;
	assert(arms.every(arm => available.includes(arm)) && new Set(arms).size === arms.length,
		`Select distinct available arms: ${available.join(', ')}`);
	return {values, dprs, samples, kinds, view, isolated, rounds, burst, arms};
}
