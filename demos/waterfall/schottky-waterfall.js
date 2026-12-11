import uPlot from '../../dist/uPlot.esm.js';
import imagePlugin from './image-plugin.js';
import zoomPlugin from './zoom-plugin.js';
import touchZoomPlugin from './touch-zoom-plugin.js';

const HOT_EXTENDED_MIN = -42;
const HOT_EXTENDED_MAX = -12;

function buildHotExtendedColormap(nLevels = 1024) {
  const colorLevels = [-42.0, -28.0, -24.0, -19.0, -12.0];
  const paletteColors = [
    [255, 255, 255], // white
    [0, 0, 0],       // black
    [255, 0, 0],     // red
    [255, 255, 0],   // yellow
    [255, 255, 255], // white
  ];

  const min = HOT_EXTENDED_MIN;
  const max = HOT_EXTENDED_MAX;
  const table = new Array(nLevels);

  for (let i = 0; i < nLevels; i++) {
    const pos = min + (max - min) * i / (nLevels - 1);

    let r, g, b;
    if (pos < colorLevels[0]) {
      [r, g, b] = paletteColors[0];
    } else if (pos >= colorLevels[colorLevels.length - 1]) {
      [r, g, b] = paletteColors[paletteColors.length - 1];
    } else {
      // Find the segment [colorLevels[k], colorLevels[k+1]] containing pos.
      let k = 0;
      while (k < colorLevels.length - 1 && pos >= colorLevels[k + 1]) k++;
      const localRange = colorLevels[k + 1] - colorLevels[k];
      const t = (pos - colorLevels[k]) / localRange;
      const c0 = paletteColors[k];
      const c1 = paletteColors[k + 1];
      r = (c1[0] - c0[0]) * t + c0[0];
      g = (c1[1] - c0[1]) * t + c0[1];
      b = (c1[2] - c0[2]) * t + c0[2];
    }

    table[i] = [Math.round(r), Math.round(g), Math.round(b), 255];
  }

  return table;
}

const HOT_EXTENDED_COLORMAP = buildHotExtendedColormap();

const SPECTRUM_GRAD_LEVELS = [-40.0, -28.0, -24.0, -19.0, -12.0, 0];
const SPECTRUM_GRAD_COLORS = [
  'rgb(0,0,0)',
  'rgb(127,127,127)',
  'rgb(255,0,0)',     // red
  'rgb(255,255,0)',   // yellow
  'rgb(255,255,255)', // white
  'rgb(255,255,255)', // white
];
function spectrumDbToVal(v) {
  return -60 - v;
}

function spectrumFill(u) {
  const scale = u.scales.y;
  if (scale.min == null || scale.max == null) return '#ffffff';

  const toPx = (v) => u.valToPos(v, 'y', true);

  const startPx = toPx(scale.min);
  const endPx = toPx(scale.max);
  const span = endPx - startPx;
  const grad = u.ctx.createLinearGradient(startPx, 0, endPx, 0);

  const stops = [];
  const addStop = (val, color) => {
    let frac = span !== 0 ? (toPx(val) - startPx) / span : 0;
    frac = frac < 0 ? 0 : frac > 1 ? 1 : frac;
    stops.push([frac, color]);
  };

  for (let i = 0; i < SPECTRUM_GRAD_LEVELS.length; i++) {
    addStop(spectrumDbToVal(SPECTRUM_GRAD_LEVELS[i]), SPECTRUM_GRAD_COLORS[i]);
  }

  stops.sort((a, b) => a[0] - b[0]);
  for (const [frac, color] of stops) {
    grad.addColorStop(frac, color);
  }
  return grad;
}

// Leaky max-hold ("hold") envelopes for the live-spectrum panel
const HOLD1_FACTOR = 12;  // medium-decay envelope
const HOLD2_FACTOR = 30; // slow-decay envelope

function updateMaxHold(hold, spectrum, factor) {
  if (!hold || hold.length !== spectrum.length) {
    return spectrum.slice();
  }
  for (let i = 0; i < spectrum.length; i++) {
    const v = spectrum[i];
    if (v > hold[i]) {
      hold[i] = v;
    } else {
      hold[i] = hold[i] - (hold[i] - v) / factor;
    }
  }
  return hold;
}

function argmax(arr) {
  let maxIdx = 0;
  let maxVal = -Infinity;
  for (let i = 0; i < arr.length; i++) {
    if (arr[i] > maxVal) {
      maxVal = arr[i];
      maxIdx = i;
    }
  }
  return maxIdx;
}

class SchottkyWaterfall extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });

    // Component state
    this.latestSpectrum = null;
    this.waterfallData = []; // Array of spectra (oldest to newest)
    this.firstColumn = 0;
    this.maxHistory = 100;

    // Replay state: the recorded spectra, the index of the next one to show,
    // and the timer stepping through them.
    this.spectra = null;
    this.cursor = 0;
    this.speed = 1;
    this.replayTimer = null;

    // Leaky max-hold envelopes for the live-spectrum panel (seeded by replaying
    // the recording through addSpectra). null until the first spectrum arrives.
    this.hold1 = null; // medium-decay envelope (HOLD1_FACTOR)
    this.hold2 = null; // slow-decay envelope   (HOLD2_FACTOR)

    // Chart instances
    this.spectrumChart = null;
    this.waterfallChart = null;

    // Dimensions
    this.totalWidth = 800;
    this.totalHeight = 400;
    this.spectrumWidth = 150; // Left panel width
    this.waterfallWidth = 650; // Right panel width (total - spectrum)
  }

  static get observedAttributes() {
    return ['src', 'history', 'width', 'height', 'speed'];
  }

  connectedCallback() {
    // Parse attributes
    const historyAttr = this.getAttribute('history');
    if (historyAttr) {
      this.maxHistory = parseInt(historyAttr);
    }

    const widthAttr = this.getAttribute('width');
    if (widthAttr) {
      this.totalWidth = parseInt(widthAttr);
      this.spectrumWidth = Math.floor(this.totalWidth * 0.15);
      this.waterfallWidth = this.totalWidth - this.spectrumWidth;
    }

    const heightAttr = this.getAttribute('height');
    if (heightAttr) {
      this.totalHeight = parseInt(heightAttr);
    }

    const speedAttr = this.getAttribute('speed');
    if (speedAttr) {
      this.speed = parseFloat(speedAttr) || 1;
    }

    this.render();
    this.init();
  }

  disconnectedCallback() {
    if (this.replayTimer !== null) {
      clearInterval(this.replayTimer);
      this.replayTimer = null;
    }
    if (this.spectrumChart) {
      this.spectrumChart.destroy();
      this.spectrumChart = null;
    }
    if (this.waterfallChart) {
      this.waterfallChart.destroy();
      this.waterfallChart = null;
    }
  }

  render() {
    this.shadowRoot.innerHTML = `
      <link rel="stylesheet" href="${new URL('../../dist/uPlot.min.css', import.meta.url)}">
      <style>
        :host {
          display: block;
          width: ${this.totalWidth}px;
          height: ${this.totalHeight}px;
        }

        .container {
          display: flex;
          flex-direction: row;
          width: 100%;
          height: 100%;
          background: #1a1a1a;
          border: 1px solid #333;
          box-sizing: border-box;
        }

        .u-over {
          outline: 1px solid black;
          cursor: crosshair;
        }
        .u-under {
          background: black;
        }

        .spectrum-panel {
          width: ${this.spectrumWidth}px;
          height: 100%;
          border-right: 1px solid #333;
          box-sizing: border-box;
        }

        .waterfall-panel {
          width: ${this.waterfallWidth}px;
          height: 100%;
          box-sizing: border-box;
        }

        .chart-container {
          width: 100%;
          height: 100%;
        }
      </style>

      <div class="container">
        <div class="spectrum-panel">
          <div id="spectrum-chart" class="chart-container"></div>
        </div>
        <div class="waterfall-panel">
          <div id="waterfall-chart" class="chart-container"></div>
        </div>
      </div>
    `;
  }

  async init() {
    this.createSpectrumChart();
    this.createWaterfallChart();

    // Without a src there is no recording to replay; spectra are pushed in
    // from outside via addSpectra() instead.
    const src = this.getAttribute('src');
    if (!src) return;

    try {
      const response = await fetch(src);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      this.startReplay(await response.json());
    } catch (error) {
      console.error(`[SchottkyWaterfall] Failed to load ${src}:`, error);
    }
  }

  /**
   * Fill the waterfall with the whole recording, then step through it again one
   * spectrum at a time, wrapping at the end. Feeding the spectra in order is
   * what seeds the max-hold envelopes, so the panels open looking the way they
   * would after running live for the length of the recording.
   *
   * The recording is one continuous acquisition, so the wrap shows up as a
   * single seam drifting through the waterfall.
   */
  startReplay(recording) {
    const spectra = recording.spectra;
    if (!Array.isArray(spectra) || spectra.length === 0) {
      console.error('[SchottkyWaterfall] Recording contains no spectra');
      return;
    }

    this.spectra = spectra;
    this.addSpectra(spectra);

    const period = Math.max(20, (recording.intervalMs || 250) / this.speed);
    this.replayTimer = setInterval(() => {
      this.addSpectra([spectra[this.cursor]]);
      this.cursor = (this.cursor + 1) % spectra.length;
    }, period);
  }

  createSpectrumChart() {
    const container = this.shadowRoot.getElementById('spectrum-chart');
    if (!container) return;

    const options = {
      width: this.spectrumWidth,
      height: this.totalHeight,
      series: [
        {},
        // Live spectrum bars, colored by amplitude with the black-less
        // waterfall palette (white -> red -> yellow -> white).
        {
          fill: '#ffffff',
          width: 1,
          points: { show: false }
        },
        // History series 1: medium-decay max-hold envelope (mid gray)
        {
          stroke: spectrumFill,
          width: 1,
          points: { show: false }
        },
        // History series 2: slow-decay max-hold envelope (light gray)
        {
          stroke: spectrumFill,
          width: 1,
          points: { show: false }
        },
        // Peak markers (single point each; line disabled). Live / hold1 / hold2.
        {
          paths: () => null,
          points: { show: true, size: 9, width: 1, stroke: '#ffffff', fill: 'rgb(200,200,200)' }
        },
        {
          paths: () => null,
          points: { show: true, size: 9, width: 1, stroke: '#ffffff', fill: 'rgb(128,128,128)' }
        },
        {
          paths: () => null,
          points: { show: true, size: 9, width: 1, stroke: '#ffffff', fill: 'rgb(64,64,64)' }
        }
      ],
      scales: {
        x: {
          auto: false,
          time: false,
          range: () => [0, this.latestSpectrum?.length ?? 1],
          dir: -1,
          ori: 1
        },
        y: {
          auto: false,
          range: () => [-60, 0],
          ori: 0,
          dir: -1
        }
      },
      axes: [
        {
          show: false,
          grid: { show: false },
          ticks: { show: false },
          side: 3
        },
        {
          show: false,
          grid: { show: false },
          ticks: { show: false },
          side: 0
        }
      ],
      legend: { show: false },
      cursor: { show: false },
    };

    // Initial empty data (x + live + 2 holds + 3 peak-marker series)
    const data = [[], [], [], [], [], [], []];

    this.spectrumChart = new uPlot(options, data, container);
  }

  createWaterfallChart() {
    const container = this.shadowRoot.getElementById('waterfall-chart');
    if (!container) return;

    const options = {
      width: this.waterfallWidth,
      height: this.totalHeight,
      pxAlign: 0,
      mode: 2, // Required for image plugin
      series: [
        {
          label: 'Time'
        },
        {
          label: 'Waterfall',
          image: true,
          paths: () => null,
          points: { show: false },
          colormap: HOT_EXTENDED_COLORMAP,
          cmin: HOT_EXTENDED_MIN,
          cmax: HOT_EXTENDED_MAX
        }
      ],
      scales: {
        x: {
          auto: false,
          time: false,
          range: () => [0, this.maxHistory]
        },
        y: { range: () => [0, this.latestSpectrum?.length ?? 1] }
      },
      axes: [
        {
          show: false,
          grid: { show: false },
          ticks: { show: false }
        },
        {
          show: false,
          grid: { show: false },
          ticks: { show: false },
          side: 3
        }
      ],
      legend: { show: false },
      plugins: [
        imagePlugin(() => this.waterfallData.length === this.maxHistory ? this.firstColumn : null),
        zoomPlugin(),
        touchZoomPlugin()
      ],
      cursor: { show: false },
      // Push the waterfall's frequency (Y) range onto the spectrum panel's
      // frequency (X) scale so zoom/pan/reset on the right updates the left
      // immediately, not just on the next data tick.
      hooks: {
        setScale: [
          (u, key) => {
            if (key === 'y' && this.spectrumChart) {
              // Image row zero is at the top; waterfall Y increases upwards.
              const bins = this.latestSpectrum?.length ?? 1;
              this.spectrumChart.setRange('x', bins - u.scales.y.max, bins - u.scales.y.min);
            }
          }
        ]
      },
    };

    const data = [null, [[], [], []]];

    this.waterfallChart = new uPlot(options, data, container);
  }

  /**
   * Append spectra to the waterfall and advance the max-hold envelopes, then
   * redraw once. Accepts a batch so seeding the whole recording costs one draw.
   *
   * @param {number[][]} spectra - One or more spectra (dB), oldest first
   */
  addSpectra(spectra) {
    for (const spectrum of spectra) {
      if (!Array.isArray(spectrum) || spectrum.length === 0) {
        continue;
      }

      // Update latest spectrum
      this.latestSpectrum = spectrum;

      this.hold1 = updateMaxHold(this.hold1, spectrum, HOLD1_FACTOR);
      this.hold2 = updateMaxHold(this.hold2, spectrum, HOLD2_FACTOR);

      // Add to waterfall buffer
      this.waterfallData.push(spectrum);

      // Purge old data if exceeds max history
      if (this.waterfallData.length > this.maxHistory) {
        this.waterfallData.shift();
        this.firstColumn++;
      }
    }

    // Update both charts
    this.updateSpectrumChart();
    this.updateWaterfallChart();
  }

  updateSpectrumChart() {
    if (!this.spectrumChart || !this.latestSpectrum) return;

    const spectrum = this.latestSpectrum;
    const numBins = spectrum.length;

    if (numBins === 0) return;

    const h1 = this.hold1;
    const h2 = this.hold2;
    const hold1Valid = h1 && h1.length === numBins;
    const hold2Valid = h2 && h2.length === numBins;

    const xData = new Array(numBins);
    const liveY = new Array(numBins);
    const hold1Y = new Array(numBins);
    const hold2Y = new Array(numBins);

    // Peak-marker series: all null except a single point at each trace's argmax.
    const livePeak = new Array(numBins).fill(null);
    const hold1Peak = new Array(numBins).fill(null);
    const hold2Peak = new Array(numBins).fill(null);

    // Same vertical mapping as the live bars (-60 - value).
    const toY = (v) => -60 - v;

    for (let i = 0; i < numBins; i++) {
      xData[i] = i + 0.5; // center of the corresponding waterfall row
      liveY[i] = toY(spectrum[i]);
      hold1Y[i] = hold1Valid ? toY(h1[i]) : null;
      hold2Y[i] = hold2Valid ? toY(h2[i]) : null;
    }

    const livePeakIdx = argmax(spectrum);
    livePeak[livePeakIdx] = liveY[livePeakIdx];
    if (hold1Valid) {
      const idx = argmax(h1);
      hold1Peak[idx] = toY(h1[idx]);
    }
    if (hold2Valid) {
      const idx = argmax(h2);
      hold2Peak[idx] = toY(h2[idx]);
    }

    const data = [xData, liveY, hold1Y, hold2Y, livePeak, hold1Peak, hold2Peak];
    this.spectrumChart.setData(data);
  }

  updateWaterfallChart() {
    if (!this.waterfallChart || this.waterfallData.length === 0) return;

    // Build 2D image data
    // Rows = time (oldest to newest)
    // Cols = frequency bins
    const numTimes = this.waterfallData.length;
    const numBins = this.waterfallData[0].length;

    if (numBins === 0) return;

    // Transpose: image plugin expects [row][col] = [y][x]
    // We want Y=frequency, X=time, so we need to transpose
    const transposed = new Array(numBins);
    for (let bin = 0; bin < numBins; bin++) {
      transposed[bin] = new Array(numTimes);
      for (let t = 0; t < numTimes; t++) {
        transposed[bin][t] = this.waterfallData[t][bin];
      }
    }

    // X/Y contain the outer pixel edges. Only the image plugin reads the third facet.
    const data = [null, [[0, numTimes], [0, numBins], transposed]];

    this.waterfallChart.setData(data);
  }

  clear() {
    this.latestSpectrum = null;
    this.waterfallData.length = 0;
    this.firstColumn = 0;
    this.hold1 = null;
    this.hold2 = null;
    this.cursor = 0;

    if (this.spectrumChart) {
      this.spectrumChart.setData([[], [], [], [], [], [], []]);
    }
    if (this.waterfallChart) {
      this.waterfallChart.setData([null, [[], [], []]]);
    }
  }
}

customElements.define('schottky-waterfall', SchottkyWaterfall);
export default SchottkyWaterfall;
