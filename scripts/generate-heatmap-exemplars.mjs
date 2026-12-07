import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { adaptHeatmapFrame } from '../demos/lib/heatmapFrameAdapters.js';
import { generateClassicExemplarFrame, generateNativeExemplarFrame } from '../demos/lib/heatmapExemplarData.js';

const usage = 'node scripts/generate-heatmap-exemplars.mjs <classic|native> <heatmap.json> [--seed N] [--count N] [--recent-fraction F]';
try {
	const {positionals, values} = parseArgs({allowPositionals: true, options: {
		seed: {type: 'string'}, count: {type: 'string'}, 'recent-fraction': {type: 'string'}, help: {type: 'boolean'},
	}});
	if (values.help) console.log(usage);
	else {
		const [kind, path] = positionals;
		if (positionals.length !== 2 || !['classic', 'native'].includes(kind)) throw new Error(usage);
		const input = JSON.parse(readFileSync(path, 'utf8'));
		if (Array.isArray(input) && input.length !== 1) throw new Error('Expected one selected heatmap frame');
		const source = Array.isArray(input) ? input[0] : input;
		const frame = source.grid ? source : adaptHeatmapFrame(source, kind === 'native');
		const generate = kind === 'classic' ? generateClassicExemplarFrame : generateNativeExemplarFrame;
		const result = generate(frame, {
			seed: values.seed == null ? undefined : Number(values.seed),
			count: values.count == null ? undefined : Number(values.count),
			recentFraction: values['recent-fraction'] == null ? undefined : Number(values['recent-fraction']),
		});
		console.log(JSON.stringify(result));
	}
}
catch (error) {
	console.error(error.message);
	process.exitCode = 1;
}
