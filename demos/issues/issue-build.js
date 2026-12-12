async function loadIssueBuild(version) {
	const url = new URL(location.href);
	const local = url.searchParams.get('build') === 'local';
	const release = `npm ${version} (jsDelivr)`;
	const master = 'local master';
	const base = local ? '../../dist/' : `https://cdn.jsdelivr.net/npm/uplot@${version}/dist/`;

	const controls = document.createElement('p');
	const button = document.createElement('button');
	button.textContent = `Switch to ${local ? release : master}`;
	button.onclick = () => {
		if (local)
			url.searchParams.delete('build');
		else
			url.searchParams.set('build', 'local');
		location.assign(url);
	};
	controls.append(`Build: ${local ? master : release} `, button);
	document.body.prepend(controls);

	const css = document.createElement('link');
	css.rel = 'stylesheet';
	css.href = base + 'uPlot.min.css';
	const js = document.createElement('script');
	js.src = base + 'uPlot.iife.min.js';

	function load(el) {
		return new Promise((resolve, reject) => {
			el.onload = resolve;
			el.onerror = () => reject(new Error(`Could not load ${el.href || el.src}`));
			document.head.append(el);
		});
	}

	try {
		await Promise.all([load(css), load(js)]);
	}
	catch (error) {
		controls.append(` — ${error.message}`);
		throw error;
	}
	return window.uPlot;
}
