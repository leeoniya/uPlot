export function setupRepeatControls(root) {
	const data = root.querySelector('#set-data');
	const height = root.querySelector('#height');
	const data5 = root.querySelector('#set-data-5');
	const height5 = root.querySelector('#height-5');
	const rounds = 5;
	let timer = null;

	const hasRoom = () => height.valueAsNumber + rounds * Number(height.step) <= Number(height.max);
	function syncHeight() {
		if (timer == null) height5.disabled = !hasRoom();
	}

	function stop() {
		if (timer == null) return;
		clearInterval(timer);
		timer = null;
		height.disabled = data5.disabled = false;
		syncHeight();
	}

	function start(event) {
		if (timer != null) return;
		const resize = event.currentTarget === height5;
		if (resize && !hasRoom()) {
			syncHeight();
			return;
		}

		data5.disabled = height5.disabled = true;
		// Reserve the five steps so dragging the slider cannot clamp a later round.
		if (resize) height.disabled = true;
		let remaining = rounds;
		timer = setInterval(() => {
			if (resize) {
				height.valueAsNumber += Number(height.step);
				height.dispatchEvent(new Event('input', {bubbles: true}));
			}
			else data.click();
			if (--remaining === 0) stop();
		}, 300);
	}

	data5.addEventListener('click', start);
	height5.addEventListener('click', start);
	height.addEventListener('input', syncHeight);
	data5.disabled = false;
	syncHeight();
	return () => {
		stop();
		data5.removeEventListener('click', start);
		height5.removeEventListener('click', start);
		height.removeEventListener('input', syncHeight);
		data5.disabled = height5.disabled = true;
	};
}
