import uPlot from '../src/uPlot.js';

// The 17 samples and range groups come from docs/investigations/y-ticks/.
const shape = [32, 48, 19, 36, 76, 65, 100, 83, 54, 62, 23, 0, 16, 45, 38, 65, 57];
const presets = {
	'Library audit': [
		[101, 102], [56, 59], [12, 88], [48, 52], [0, 100], [-3, 7], [98.2, 99.7], [41, 59],
		[1, 9], [3, 97], [8, 92], [13, 27], [23, 77], [34, 47], [37, 63], [62, 113], [73, 131],
		[110, 185], [240, 390], [380, 820], [950, 1150], [980, 1040], [998, 1013],
		[.18, .82], [.2, 4.6], [1.1, 1.9], [18.3, 23.7], [21.2, 24.8], [36.4, 37.2],
		[-12, 18], [-8, 8], [-82, -46],
	],
	'Padding & edges': [
		[51, 99], [51.4, 98.6], [50.4, 96], [50.5, 96], [2, 98], [19, 31], [21, 79], [27, 98],
		[-48, 48], [-10, 10], [-1, 49],
	],
	'Tick density': [
		[3, 15], [6, 44], [6, 54], [6, 59], [7, 78], [8, 88], [11, 49], [11, 59], [11, 69],
		[11, 78], [13, 47], [21, 59], [23, 57], [24, 75], [31, 94], [54, 96],
	],
	'Grid alignment': [
		[1, 2], [9, 31], [11, 29], [19, 51], [19, 81], [-49, 1], [-49, 18], [-48, 23], [-46, 1],
		[-45, 15], [-44, 19], [-42, 42], [-39, 19], [-36, 15], [-31, 1], [-26, 1], [-21, 1],
		[-20, 10], [-18, 8], [-11, 1],
	],
	'Decimal sweep': [
		[64.94, 70.05], [79.95, 90.11], [50.1, 99.77], [69.81, 90.06], [20.05, 50.02],
		[9.59, 40.01], [9.96, 50.21], [37.82, 37.83], [30.19, 69.82], [19.94, 80.23],
		[9.9, 35.01], [20.29, 79.92], [19.86, 90.46], [19.65, 99.61], [19.9, 89.72],
		[59.93, 95.23], [5.45, 60.25], [45.23, 99.73],
	],
};

const modes = [
	{ title: 'Default' },
	{ title: 'Automatic', pad: 0 },
	{ title: 'Exact', pad: 0, exact: true },
	{ title: 'Automatic', pad: .005 },
	{ title: 'Exact', pad: .005, exact: true },
];

export function createDemo(root) {
	const min = root.querySelector('#min');
	const max = root.querySelector('#max');
	const height = root.querySelector('#height');
	const heightValue = root.querySelector('#height-value');
	const error = root.querySelector('#error');
	const heights = root.querySelector('#heights');
	const ranges = root.querySelector('#presets');
	const charts = root.querySelector('#charts');
	const xs = shape.map((_, i) => i);
	const buttons = [];
	const inset = 10;

	for (const h of [75, 100, 160, 250, 300, 400, 600]) {
		const button = document.createElement('button');
		button.textContent = button.value = h;
		heights.append(button);
	}

	for (const [name, pairs] of Object.entries(presets)) {
		const group = document.createElement('div');
		group.className = 'group';
		const title = document.createElement('h3');
		title.textContent = name;
		const list = document.createElement('div');
		list.className = 'buttons';
		for (const [lo, hi] of pairs) {
			const button = document.createElement('button');
			button.textContent = `${lo} … ${hi}`;
			button.value = buttons.length;
			buttons.push({ button, lo, hi });
			list.append(button);
		}
		group.append(title, list);
		ranges.append(group);
	}

	function getData() {
		const lo = min.valueAsNumber;
		const hi = max.valueAsNumber;
		const valid = Number.isFinite(hi - lo) && lo < hi;
		error.hidden = valid;
		error.textContent = valid ? '' : 'Enter two numbers with the minimum less than the maximum. The charts show the last valid range.';
		for (const item of buttons)
			item.button.setAttribute('aria-pressed', String(item.lo === lo && item.hi === hi));
		if (valid)
			return [xs, shape.map(p => p == 0 ? lo : p == 100 ? hi : lo + (hi - lo) * (p / 100))];
	}

	function size(host) {
		return { width: host.clientWidth || 280, height: height.valueAsNumber + 2 * inset };
	}

	const data = getData();
	const plots = modes.map(({ title, pad, exact }) => {
		const card = document.createElement('article');
		card.innerHTML = `
			<header><h2>${title}</h2><span>${(pad ?? .1) * 100}% pad</span></header>
			<div class="plot"></div>
			<footer><b></b><strong></strong></footer>
			<div class="scale"><span></span><span></span></div>`;
		charts.append(card);
		const host = card.querySelector('.plot');
		const ticks = card.querySelector('b');
		const usage = card.querySelector('strong');
		const [bounds, step] = card.querySelectorAll('.scale span');

		function readout(u) {
			const { min, max } = u.scales.y;
			const count = u.axes[1]._splits?.length ?? 0;
			const incr = u.axes[1]._found?.[0];
			const used = 100 * (u.series[1].max - u.series[1].min) / (max - min);
			ticks.textContent = `${count} tick${count == 1 ? '' : 's'}`;
			usage.textContent = Number.isFinite(used) ? `${+used.toFixed(1)}% used` : 'No range';
			usage.classList.toggle('low', used < 75 - 1e-8);
			bounds.textContent = min == null ? '' : `Scale ${min} … ${max}`;
			step.textContent = incr ? `Step ${incr}` : '';
		}

		const scales = { x: { time: false } };
		const axis = { size: 64 };
		if (exact)
			axis.exact = true;
		if (pad != null) {
			scales.y = { axis: 1 };
			if (pad)
				scales.y.range = { min: { pad }, max: { pad } };
		}

		return new uPlot({
			...size(host),
			padding: [inset, 8, inset, 0],
			scales,
			axes: [{ show: false }, axis],
			legend: { show: false },
			cursor: { show: false },
			series: [{}, { stroke: '#1464cd', width: 1.5, points: { show: false } }],
			hooks: { draw: [readout] },
		}, data, host);
	});

	function updateData() {
		const data = getData();
		if (data)
			plots.forEach(u => u.setData(data));
	}

	function setRange(event) {
		const preset = buttons[event.target.value];
		if (preset) {
			min.value = preset.lo;
			max.value = preset.hi;
			updateData();
		}
	}

	function resize() {
		heightValue.value = `${height.value} px`;
		for (const button of heights.children)
			button.setAttribute('aria-pressed', String(button.value === height.value));
		plots.forEach(u => u.setSize(size(u.root.parentNode)));
	}

	function setHeight(event) {
		if (event.target.value) {
			height.value = event.target.value;
			resize();
		}
	}

	min.addEventListener('input', updateData);
	max.addEventListener('input', updateData);
	ranges.addEventListener('click', setRange);
	heights.addEventListener('click', setHeight);
	height.addEventListener('input', resize);
	window.addEventListener('resize', resize);
	resize();

	return {
		plots,
		destroy() {
			min.removeEventListener('input', updateData);
			max.removeEventListener('input', updateData);
			ranges.removeEventListener('click', setRange);
			heights.removeEventListener('click', setHeight);
			height.removeEventListener('input', resize);
			window.removeEventListener('resize', resize);
			plots.forEach(u => u.destroy());
		},
	};
}
