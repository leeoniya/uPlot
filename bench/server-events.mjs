export const keys = ['cpu', 'ram', 'tcp'];
export const labels = ['CPU', 'RAM', 'TCP Out'];
export const colors = ['red', 'blue', 'green'];
export const unitLabels = ['CPU (%)', 'RAM (%)', 'TCP Out (MB)'];
// Approximate the dual-axis stroke heights on charts with one Y scale.
export const tcpFactor = 0.48;
export const sharedLabels = [unitLabels[0], unitLabels[1], `TCP Out (MB × ${tcpFactor})`];

export function chartHeading(host, names = labels) {
	const heading = document.createElement('div');
	heading.style.cssText = 'height:24px;text-align:center;font:14px/24px sans-serif';
	heading.append('Server Events');
	names.forEach((name, i) => {
		const label = document.createElement('span');
		label.style.color = colors[i]; label.style.marginLeft = '1em'; label.textContent = name;
		heading.append(label);
	});
	host.append(heading);
}

export const rowCount = packed => (packed.length - packed[0] - 1) / packed[0];

// Write directly into the library's public input format, without an intermediate dataset.
export function eachRow(packed, visit) {
	const fields = packed[0];
	for (let i = fields + 1, j = 0; i < packed.length; i += fields, j++) {
		const used = packed[i + 5];
		visit(packed[i] * 60000, Math.round((100 - packed[i + 1]) * 1000) / 1000,
			Math.round(100 * used / (used + packed[i + 6]) * 100) / 100, packed[i + 3], j);
	}
}
