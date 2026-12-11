/**
 * uPlot Image Plugin — renders 2D colormapped images via an off-screen canvas.
 *
 * The plugin operates exclusively on the uPlot mode=2 series data shape:
 *   u.data[seriesIdx] = [[minX, maxX], [minY, maxY], data2d]
 * where `data2d` is a 2D numeric array (rows by default).
 * The chart component is responsible for producing this shape; the plugin
 * performs no format parsing, field lookups, or image decoding.
 *
 * Series configuration properties (on the uPlot series config):
 *   - image: true               Marks the series as an image (required)
 *   - columnCapacity: number    Positive integer window size for a scrolling image.
 *                               Append immutable columns, oldest first, instead of rows.
 *                               Replace the window array to start a new stream, or the
 *                               colormap array to change the colors of retained columns.
 *   - colormap: string|Array    Colormap. May be:
 *                                 - a name (viridis, jet, hot, cold, reds,
 *                                   blues, greens, greys),
 *                                 - a colormap table used directly: an array of
 *                                   [r, g, b] or [r, g, b, a] entries (0-255),
 *                                 - null/undefined for the default ('viridis').
 *   - scale: string             Y-axis scale key (default: 'y')
 *   - xScale: string            X-axis scale key (default: 'x')
 *   - cmin, cmax: number        Optional color-scale clamps:
 *                                 - both set: values clamped to [cmin, cmax]
 *                                 - only cmin: cmax taken from data maximum
 *                                 - only cmax: cmin taken from data minimum
 *                                 - neither: fully auto-ranged from data
 */

// Generate named colormaps on first use. A supplied table needs none of them.
const COLORMAPS = Object.create(null);
const PALETTE_FACTORIES = {
  viridis: generateViridis,
  jet: generateJet,
  hot: generateHot,
  cold: generateCold,
  reds: generateReds,
  blues: generateBlues,
  greens: generateGreens,
  greys: generateGreys
};

/**
 * Convert HSV to RGB color
 * @param {number} h - Hue (0-360)
 * @param {number} s - Saturation (0-1)
 * @param {number} v - Value (0-1)
 * @returns {number[]} RGB values [r, g, b] in range 0-1
 */
function HSVtoRGB(h, s, v) {
  if (s === 0) {
    // Achromatic (grey)
    return [v, v, v];
  }

  h /= 60; // Sector 0 to 5
  const i = Math.floor(h);
  const f = h - i; // Factorial part of h
  const p = v * (1 - s);
  const q = v * (1 - s * f);
  const t = v * (1 - s * (1 - f));

  switch (i) {
    case 0: return [v, t, p];
    case 1: return [q, v, p];
    case 2: return [p, v, t];
    case 3: return [p, q, v];
    case 4: return [t, p, v];
    default: return [v, p, q]; // case 5
  }
}

function interpolatePalette(palette, n) {
  const colors = [];
  const ranges = palette.length - 1;
  for (let i = 0; i < n; i++) {
    const ratio = n > 1 ? i / (n - 1) : 0;
    let k = Math.floor(ratio * ranges);
    if (k >= ranges) k = ranges - 1;
    const local = ratio * ranges - k;
    const c1 = palette[k];
    const c2 = palette[k + 1];
    colors.push([
      Math.round(c1[0] + (c2[0] - c1[0]) * local),
      Math.round(c1[1] + (c2[1] - c1[1]) * local),
      Math.round(c1[2] + (c2[2] - c1[2]) * local),
      255,
    ]);
  }
  return colors;
}

function generateViridis() {
  // Viridis colormap: perceptually uniform, dark purple → teal → yellow.
  const palette = [
    [68, 1, 84],     // dark purple
    [72, 35, 116],   // purple
    [64, 67, 135],   // blue-purple
    [52, 94, 141],   // blue
    [41, 120, 142],  // teal-blue
    [32, 144, 140],  // teal
    [34, 167, 132],  // teal-green
    [68, 190, 112],  // green
    [121, 209, 81],  // yellow-green
    [189, 222, 38],  // yellow-green
    [253, 231, 37],  // yellow
  ];
  return interpolatePalette(palette, 256);
}

function generateJet() {
  // Classic jet colormap
  const colors = [];
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let r, g, b;
    if (t < 0.125) {
      r = 0;
      g = 0;
      b = Math.floor(255 * (0.5 + 4 * t));
    } else if (t < 0.375) {
      r = 0;
      g = Math.floor(255 * (4 * t - 0.5));
      b = 255;
    } else if (t < 0.625) {
      r = Math.floor(255 * (4 * t - 1.5));
      g = 255;
      b = Math.floor(255 * (2.5 - 4 * t));
    } else if (t < 0.875) {
      r = 255;
      g = Math.floor(255 * (3.5 - 4 * t));
      b = 0;
    } else {
      r = Math.floor(255 * (4.5 - 4 * t));
      g = 0;
      b = 0;
    }
    colors.push([r, g, b, 255]);
  }
  return colors;
}

function generateHot() {
  // Hot colormap: black -> red -> yellow -> white
  // Based on CustomPalette.java PLT_HOT implementation
  const colors = [];
  for (let i = 0; i < 256; i++) {
    const ratio = i / 255;
    let rgb;

    if (ratio >= 0 && ratio < 0.33) {
      // Black to red (increasing value from 0 to 1)
      const a = (ratio - 0.00) / 0.33;
      rgb = HSVtoRGB(0, 1, a);
    } else if (ratio >= 0.33 && ratio < 0.66) {
      // Red to yellow (hue from 0 to 60)
      const a = (ratio - 0.33) / 0.33;
      rgb = HSVtoRGB(60 * a, 1, 1);
    } else {
      // Yellow to white (desaturate)
      const a = (ratio - 0.66) / 0.34;
      rgb = HSVtoRGB(60, 1 - a, 1);
    }

    // Clamp values to [0, 1]
    const r = Math.min(1, Math.max(0, rgb[0]));
    const g = Math.min(1, Math.max(0, rgb[1]));
    const b = Math.min(1, Math.max(0, rgb[2]));

    colors.push([
      Math.floor(255 * r),
      Math.floor(255 * g),
      Math.floor(255 * b),
      255
    ]);
  }
  return colors;
}

function generateCold() {
  // Cold colormap: black -> blue -> cyan -> white
  // Based on CustomPalette.java PLT_COLD implementation
  const colors = [];
  for (let i = 0; i < 256; i++) {
    const ratio = i / 255;
    let rgb;

    if (ratio >= 0 && ratio < 0.33) {
      // Black to blue (increasing value from 0 to 1)
      const a = (ratio - 0.00) / 0.33;
      rgb = HSVtoRGB(240, 1, a);
    } else if (ratio >= 0.33 && ratio < 0.66) {
      // Blue to cyan (hue from 240 to 180)
      const a = (ratio - 0.33) / 0.33;
      rgb = HSVtoRGB(240 - 60 * a, 1, 1);
    } else {
      // Cyan to white (desaturate)
      const a = (ratio - 0.66) / 0.34;
      rgb = HSVtoRGB(180, 1 - a, 1);
    }

    // Clamp values to [0, 1]
    const r = Math.min(1, Math.max(0, rgb[0]));
    const g = Math.min(1, Math.max(0, rgb[1]));
    const b = Math.min(1, Math.max(0, rgb[2]));

    colors.push([
      Math.floor(255 * r),
      Math.floor(255 * g),
      Math.floor(255 * b),
      255
    ]);
  }
  return colors;
}

function generateReds() {
  const colors = [];
  for (let i = 0; i < 256; i++) {
    colors.push([i, 0, 0, 255]);
  }
  return colors;
}

function generateBlues() {
  const colors = [];
  for (let i = 0; i < 256; i++) {
    colors.push([0, 0, i, 255]);
  }
  return colors;
}

function generateGreens() {
  const colors = [];
  for (let i = 0; i < 256; i++) {
    colors.push([0, i, 0, 255]);
  }
  return colors;
}

function generateGreys() {
  const colors = [];
  for (let i = 0; i < 256; i++) {
    colors.push([i, i, i, 255]);
  }
  return colors;
}

/**
 * Resolve a series `colormap` config value to a colormap table.
 * @param {string|Array|null|undefined} colormap - Colormap name, a table
 *   (array of [r, g, b] or [r, g, b, a] entries), or null/undefined for default.
 * @returns {Array} Colormap table (array of color entries)
 */
function resolveColormap(colormap) {
  if (Array.isArray(colormap)) {
    // Table provided directly — use as-is.
    return colormap;
  }
  const name = typeof colormap === 'string' && Object.hasOwn(PALETTE_FACTORIES, colormap) ? colormap : 'viridis';
  return COLORMAPS[name] ??= PALETTE_FACTORIES[name]();
}

/**
 * Determine min/max values for color scale from image data and user config
 * @param {Array} data - 2D array of image values
 * @param {number} cmin - User-specified minimum (optional)
 * @param {number} cmax - User-specified maximum (optional)
 * @returns {Array} [minVal, maxVal]
 */
function determineColorScale(data, cmin, cmax) {
  let minVal, maxVal;

  if (cmin !== undefined && cmax !== undefined) {
    // Use user-specified color scale limits
    minVal = cmin;
    maxVal = cmax;
  } else if (cmin !== undefined) {
    // Only cmin specified, find maxVal from data
    minVal = cmin;
    maxVal = -Infinity;
    for (let row of data) {
      for (let val of row) {
        if (val > maxVal) maxVal = val;
      }
    }
  } else if (cmax !== undefined) {
    // Only cmax specified, find minVal from data
    maxVal = cmax;
    minVal = Infinity;
    for (let row of data) {
      for (let val of row) {
        if (val < minVal) minVal = val;
      }
    }
  } else {
    // Auto-range: find both from data
    minVal = Infinity;
    maxVal = -Infinity;
    for (let row of data) {
      for (let val of row) {
        if (val < minVal) minVal = val;
        if (val > maxVal) maxVal = val;
      }
    }
  }

  return [minVal, maxVal];
}

/**
 * Fill ImageData with colormapped pixel values
 * @param {ImageData} imgData - ImageData object to fill
 * @param {Array} data - 2D array of image values
 * @param {Array} colormap - Colormap array (256 colors)
 * @param {number} minVal - Minimum value for color scale
 * @param {number} maxVal - Maximum value for color scale
 */
function fillColormappedPixels(imgData, data, colormap, minVal, maxVal) {
  const height = data.length;
  const width = data[0].length;
  const range = maxVal - minVal || 1;
  const pixels = imgData.data;
  const maxIdx = colormap.length - 1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const val = data[y][x];
      // Normalize and clamp to [0, 1] range
      const normalized = Math.max(0, Math.min(1, (val - minVal) / range));
      const colorIdx = Math.min(maxIdx, Math.floor(normalized * (maxIdx + 1)));
      const color = colormap[colorIdx];

      const pixelIdx = (y * width + x) * 4;
      pixels[pixelIdx] = color[0];     // R
      pixels[pixelIdx + 1] = color[1]; // G
      pixels[pixelIdx + 2] = color[2]; // B
      pixels[pixelIdx + 3] = color[3] !== undefined ? color[3] : 255; // A
    }
  }
}

// Keep two adjacent copies of a circular image. Even when the history wraps,
// its visible columns form one rectangle, so zoom still uses a single blit.
function columnWriter(ctx) {
  let stream, next = 0, palette, lut, cmin, cmax, strip, pixels, painted;

  return (columns, first, capacity, colormap, min, max) => {
    const height = columns[0].length;
    const end = first + columns.length;
    if (ctx.canvas.width !== 2 * capacity || ctx.canvas.height !== height) {
      ctx.canvas.width = 2 * capacity;
      ctx.canvas.height = height;
      stream = null;
    }
    if (palette !== colormap) {
      // Write RGBA bytes once; reading them as native words works on either endianness.
      const bytes = new Uint8ClampedArray(colormap.length * 4);
      colormap.forEach((color, i) => {
        bytes.set(color, i * 4);
        bytes[i * 4 + 3] = color[3] ?? 255;
      });
      lut = new Uint32Array(bytes.buffer);
      palette = colormap;
      stream = null;
    }
    if (stream !== columns || min !== cmin || max !== cmax || next > end) {
      next = first;
      painted = new Array(capacity);
      stream = columns;
      cmin = min;
      cmax = max;
    }

    // A batch can replace more than a window between paints.
    next = Math.max(next, first);
    const range = max - min || 1;
    while (next < end) {
      const slot = next % capacity;
      const offset = next - first;
      // Replay can return the same immutable column to its physical slot.
      if (painted[slot] === columns[offset]) {
        next++;
        continue;
      }

      const limit = Math.min(end - next, capacity - slot);
      let count = 1;
      while (count < limit && painted[slot + count] !== columns[offset + count]) count++;
      if (!strip || strip.width !== count || strip.height !== height) {
        strip = ctx.createImageData(count, height);
        pixels = new Uint32Array(strip.data.buffer);
      }
      for (let x = 0; x < count; x++) {
        const column = columns[offset + x];
        painted[slot + x] = column;
        for (let y = 0, i = x; y < height; y++, i += count) {
          const frac = (column[y] - min) / range;
          pixels[i] = lut[Math.max(0, Math.min(lut.length - 1, Math.floor(frac * lut.length)))];
        }
      }
      ctx.putImageData(strip, slot, 0);
      ctx.putImageData(strip, capacity + slot, 0);
      next += count;
    }
    return first % capacity;
  };
}

// A scrolling image supplies the absolute index of its oldest column once the window is full.
function imagePlugin(getFirstColumn) {
  let offscreenCanvas = null;
  let offscreenCtx = null;
  let writeColumns;

  function init(u) {
    offscreenCanvas = document.createElement('canvas');
    offscreenCtx = offscreenCanvas.getContext('2d', { willReadFrequently: true });
  }

  function drawSeries(u, seriesIdx) {
    const seriesConfig = u.series[seriesIdx];
    if (!seriesConfig.image || !seriesConfig.show) return;

    const seriesData = u.data[seriesIdx];
    if (!seriesData) return;

    const [[minX, maxX], [minY, maxY], data2d] = seriesData;
    if (!Array.isArray(data2d) || data2d.length === 0) {
      writeColumns = null;
      return;
    }

    const capacity = seriesConfig.columnCapacity;
    const height = capacity ? data2d[0].length : data2d.length;
    const width = capacity ? data2d.length : data2d[0].length;
    const colormap = resolveColormap(seriesConfig.colormap);
    const [minVal, maxVal] = determineColorScale(data2d, seriesConfig.cmin, seriesConfig.cmax);

    const firstColumn = getFirstColumn?.();
    let srcX = 0;
    if (capacity) {
      writeColumns ??= columnWriter(offscreenCtx);
      srcX = writeColumns(data2d, firstColumn ?? 0, capacity, colormap, minVal, maxVal);
    } else {
      writeColumns = null;
      if (offscreenCanvas.width !== width || offscreenCanvas.height !== height) {
        offscreenCanvas.width = width;
        offscreenCanvas.height = height;
      }
      const imgData = offscreenCtx.createImageData(width, height);
      fillColormappedPixels(imgData, data2d, colormap, minVal, maxVal);
      offscreenCtx.putImageData(imgData, 0, 0);
    }

    const xScaleKey = seriesConfig.xScale || 'x';
    const yScaleKey = seriesConfig.scale || 'y';
    const x0Px = u.valToPos(minX, xScaleKey, true);
    const x1Px = u.valToPos(maxX, xScaleKey, true);
    const y0Px = u.valToPos(minY, yScaleKey, true);
    const y1Px = u.valToPos(maxY, yScaleKey, true);
    let left = Math.min(x0Px, x1Px);
    let widthPx = Math.abs(x1Px - x0Px);
    const heightPx = Math.abs(y1Px - y0Px);

    if (firstColumn != null && !Number.isInteger(widthPx / width)) {
      // Keep each scrolling column's nearest-neighbor footprint fixed. Snap the
      // cumulative travel, not the per-frame step (which would accumulate drift).
      widthPx += 1; // one pixel of bleed keeps both edges covered as the origin shifts
      const travel = firstColumn * (widthPx / width);
      left += travel - Math.ceil(travel);
    }

    const ctx = u.ctx;
    ctx.save();
    ctx.beginPath();
    ctx.rect(u.bbox.left, u.bbox.top, u.bbox.width, u.bbox.height);
    ctx.clip();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(offscreenCanvas, srcX, 0, width, height, left, Math.min(y0Px, y1Px), widthPx, heightPx);
    ctx.restore();
  }

  return {
    hooks: {
      init: init,
      drawSeries: drawSeries
    }
  };
}

export default imagePlugin;
