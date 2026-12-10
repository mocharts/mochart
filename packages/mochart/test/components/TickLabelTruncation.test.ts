// Regression: measured tick-label truncation state must survive unrelated prop
// updates instead of being wiped and re-measured (with one untruncated frame).
import { describe, it, expect, beforeAll } from 'vitest';
import { mountContainer, trackHandle } from './helpers';
import { getRenderedText } from '../golden/textMetrics';
import { createDefaultChart } from '../../src/createChart';
import type { ChartHandle } from '../../src/createChart';
import type { DefaultChartProps } from '../../src/types/chart';
import type { MochartInputConfig } from '../../src/types/config';
import { getDescendantCssSelector } from '../../src/utils/ChartDom';

const PX_PER_CHAR = 9.7;
let measureCalls = 0;

// a bold font measures wider, so a font-only update has a visible effect on the fit; the scale stands in for a
// web font that measures differently from the fallback font it replaced
let fontScale = 1;
function pxPerChar(element: Element): number {
  return ((element as SVGElement).style.fontWeight === 'bold' ? PX_PER_CHAR * 1.5 : PX_PER_CHAR) * fontScale;
}

function rows(offset: number): Record<string, unknown>[] {
  return [
    { month: 'an-extremely-long-january-label-that-cannot-possibly-fit', sales: 10 + offset },
    { month: 'an-extremely-long-february-label-that-cannot-possibly-fit', sales: 20 + offset },
    { month: 'an-extremely-long-march-label-that-cannot-possibly-fit', sales: 30 + offset }
  ];
}

function config(categoryAxis: Record<string, unknown> = {}): MochartInputConfig {
  return {
    version: '1.0.0',
    animation: { enabled: false },
    categoryAxis: { property: 'month', type: 'string', scale: 'ordinal', ...categoryAxis },
    series: [{ property: 'sales' }]
  } as unknown as MochartInputConfig;
}

function mountChart(categoryAxis: Record<string, unknown> = {}): { container: Element; handle: ChartHandle<DefaultChartProps> } {
  const container = mountContainer();
  const handle = trackHandle(createDefaultChart(container, {
    config: config(categoryAxis),
    data: rows(0), width: 500, height: 400
  } as DefaultChartProps));
  return { container, handle };
}

function labelTextsOf(container: Element): string[] {
  return [...container.querySelectorAll(getDescendantCssSelector('categoryAxis', 'axisTickLabel') + ' text')]
    .map(label => getRenderedText(label));
}

beforeAll(() => {
  // Character-proportional measurements (instead of the usual zero-size shims)
  // so tick-label truncation actually engages in jsdom.
  const svgProto = (globalThis as any).SVGElement.prototype;
  svgProto.getComputedTextLength = function (this: SVGTextContentElement) {
    measureCalls++;
    return getRenderedText(this).length * pxPerChar(this);
  };
  svgProto.getSubStringLength = function (this: SVGTextContentElement, _start: number, count: number) {
    measureCalls++;
    return count * pxPerChar(this);
  };
  // proportional like the text lengths: zero-size bboxes would keep the
  // default-bounds re-measure marker set, which wipes truncation every update
  svgProto.getBBox = function (this: SVGGraphicsElement) {
    return { x: 0, y: 0, width: getRenderedText(this).length * pxPerChar(this), height: 12 };
  };
});

describe('tick-label truncation state across updates', () => {
  it('keeps the measured truncation and stops measuring once settled', () => {
    const { container, handle } = mountChart();
    const labelTexts = () => [...container.querySelectorAll(getDescendantCssSelector('categoryAxis', 'axisTickLabel') + ' text')]
      .map(label => getRenderedText(label));

    // a real prop change flushes the tail of the mount-time measurement passes
    handle.update({ focusedCategoryIndex: 0 } as Partial<DefaultChartProps>);
    const truncated = labelTexts();
    expect(truncated.length).toBeGreaterThan(0);
    expect(truncated.every(text => text.includes('…'))).toBe(true);

    // focus updates reach the axis props; the retained truncation state must
    // hold steady with no re-measuring (pre-fix every update re-measured)
    measureCalls = 0;
    for (let i = 0; i < 5; i++) {
      handle.update({ focusedCategoryIndex: (i + 1) % 3 } as Partial<DefaultChartProps>);
      expect(labelTexts()).toEqual(truncated);
    }
    expect(measureCalls).toBe(0);
  });

  it('re-truncates from the new labels when a data update replaces them', () => {
    const { container, handle } = mountChart();
    const labelTexts = () => [...container.querySelectorAll(getDescendantCssSelector('categoryAxis', 'axisTickLabel') + ' text')]
      .map(label => getRenderedText(label));
    const isTruncationOf = (rendered: string, full: string) =>
      rendered.endsWith('…') && rendered.length > 1 && full.startsWith(rendered.slice(0, -1));

    const originals = rows(0).map(row => String(row.month));
    handle.update({ focusedCategoryIndex: 0 } as Partial<DefaultChartProps>);
    expect(labelTexts().map((text, i) => isTruncationOf(text, originals[i]))).toEqual([true, true, true]);

    // same tick count, entirely new labels, and the truncation cache must adopt
    // them instead of converging on truncations of the previous labels
    const replacements = [
      'replacement-lengthy-monday-label-that-cannot-possibly-fit',
      'replacement-lengthy-tuesday-label-that-cannot-possibly-fit',
      'replacement-lengthy-wednesday-label-that-cannot-possibly-fit'
    ];
    handle.update({ data: replacements.map((month, i) => ({ month, sales: 11 + 10 * i })) } as Partial<DefaultChartProps>);
    handle.update({ focusedCategoryIndex: 1 } as Partial<DefaultChartProps>);
    expect(labelTexts().map((text, i) => isTruncationOf(text, replacements[i]))).toEqual([true, true, true]);

    // labels that now fit must render whole, not as stale truncations
    handle.update({ data: [
      { month: 'Jan', sales: 12 },
      { month: 'Feb', sales: 22 },
      { month: 'Mar', sales: 32 }
    ] } as Partial<DefaultChartProps>);
    handle.update({ focusedCategoryIndex: 2 } as Partial<DefaultChartProps>);
    expect(labelTexts()).toEqual(['Jan', 'Feb', 'Mar']);
  });
});

// Regression: the fitted prefix survived a config update that changed only the truncation text or the
// font, so the old prefix got the new suffix, and a new font kept the old font's fit
describe('tick-label truncation reset on a text or font change', () => {
  it('fits the label again from the full text when the truncation text changes', () => {
    const { container, handle } = mountChart();
    handle.update({ focusedCategoryIndex: 0 } as Partial<DefaultChartProps>);
    expect(labelTextsOf(container).every(text => text.endsWith('…'))).toBe(true);

    handle.update({ config: config({ tickLabel: { truncation: { text: ' (more)' } } }) } as Partial<DefaultChartProps>);
    handle.update({ focusedCategoryIndex: 1 } as Partial<DefaultChartProps>);
    const updated = labelTextsOf(container);
    expect(updated.every(text => text.endsWith(' (more)'))).toBe(true);

    // the same labels as a chart mounted with that text: a shorter prefix, since the suffix is wider
    const fresh = mountChart({ tickLabel: { truncation: { text: ' (more)' } } });
    fresh.handle.update({ focusedCategoryIndex: 0 } as Partial<DefaultChartProps>);
    expect(updated).toEqual(labelTextsOf(fresh.container));
  });

  it('fits the label again from the full text when only its font changes', () => {
    const { container, handle } = mountChart();
    handle.update({ focusedCategoryIndex: 0 } as Partial<DefaultChartProps>);
    const regular = labelTextsOf(container);

    // the bold font measures wider, so the same room holds fewer characters
    handle.update({ config: config({ tickLabel: { font: { weight: 'bold' } } }) } as Partial<DefaultChartProps>);
    handle.update({ focusedCategoryIndex: 1 } as Partial<DefaultChartProps>);
    const bold = labelTextsOf(container);
    expect(bold.map(text => text.length < regular[0].length)).toEqual([true, true, true]);
    const fresh = mountChart({ tickLabel: { font: { weight: 'bold' } } });
    fresh.handle.update({ focusedCategoryIndex: 0 } as Partial<DefaultChartProps>);
    expect(bold).toEqual(labelTextsOf(fresh.container));
  });
});

// Regression: a title (or legend text) narrower than the ellipsis shrank to '' and then jumped back to
// the whole text, re-entering measure() forever until the stack overflowed
describe('truncation narrower than the ellipsis', () => {
  it('settles a chart too narrow for even the ellipsis', () => {
    const container = mountContainer();
    expect(() => trackHandle(createDefaultChart(container, {
      config: {
        version: '1.0.0',
        animation: { enabled: false },
        title: { text: 'A long chart title', prefix: { text: 'Prefix' }, suffix: { text: 'Suffix' } },
        categoryAxis: { property: 'month', type: 'string', scale: 'ordinal' },
        series: [{ property: 'sales' }]
      } as unknown as MochartInputConfig,
      data: rows(0), width: 12, height: 150
    } as DefaultChartProps))).not.toThrow();
  });
});


// Regression: nothing listened for a web font arriving after mount, so the layout and the truncation kept the
// fallback font's measurements until a config change or a resize
describe('web font loading', () => {
  it('measures again and refits the labels when the document reports a font load', () => {
    const fonts = new EventTarget();
    Object.defineProperty(document, 'fonts', { value: fonts, configurable: true });
    try {
      fontScale = 1;
      const { container, handle } = mountChart();
      handle.update({ focusedCategoryIndex: 0 } as Partial<DefaultChartProps>);
      const fallback = labelTextsOf(container);

      // the loaded font measures wider, so the same room holds fewer characters
      fontScale = 1.5;
      fonts.dispatchEvent(new Event('loadingdone'));
      handle.update({ focusedCategoryIndex: 1 } as Partial<DefaultChartProps>);
      const loaded = labelTextsOf(container);
      expect(loaded.map(text => text.length < fallback[0].length)).toEqual([true, true, true]);
      const fresh = mountChart();
      fresh.handle.update({ focusedCategoryIndex: 0 } as Partial<DefaultChartProps>);
      expect(loaded).toEqual(labelTextsOf(fresh.container));
    }
    finally {
      fontScale = 1;
      Object.defineProperty(document, 'fonts', { value: undefined, configurable: true });
    }
  });
});

// Regression: a config update that changed only maxFraction or minLength kept the old fit on an axis with
// visible minor labels, since nothing compared the truncation room with the previous one
describe('tick-label truncation room changes', () => {
  const rotated = (maxFraction: number, inverted = false) => config({
    ticks: rows(0).map(row => ({ value: row.month })),
    tickLabel: { rotation: inverted ? 0 : -45, truncation: { enabled: true, maxFraction } }
  });

  for (const inverted of [false, true]) {
    it(`fits the labels again when only maxFraction changes${inverted ? ' under plot.inverted' : ''}`, () => {
      const withPlot = (c: MochartInputConfig) => (inverted ? { ...c, plot: { inverted: true } } : c) as MochartInputConfig;
      const { container, handle } = mountChart();
      handle.update({ config: withPlot(rotated(0.3, inverted)) } as Partial<DefaultChartProps>);
      handle.update({ focusedCategoryIndex: 0 } as Partial<DefaultChartProps>);
      handle.update({ config: withPlot(rotated(0.08, inverted)) } as Partial<DefaultChartProps>);
      handle.update({ focusedCategoryIndex: 1 } as Partial<DefaultChartProps>);

      const fresh = mountChart();
      fresh.handle.update({ config: withPlot(rotated(0.08, inverted)) } as Partial<DefaultChartProps>);
      fresh.handle.update({ focusedCategoryIndex: 1 } as Partial<DefaultChartProps>);
      expect(labelTextsOf(container)).toEqual(labelTextsOf(fresh.container));
      expect(labelTextsOf(container).every(text => text.length < 15)).toBe(true);
    });
  }
});

// Regression: maxFraction was a fraction of the plot with its margin and padding counted, so a margin
// across the labels left them their full length and took the room from the plot area instead
describe('tick-label truncation room inside the plot margin and padding', () => {
  const SPACING = 60;
  const rotated = (inverted: boolean, plot: Record<string, unknown> = {}) => ({
    ...config({
      ticks: rows(0).map(row => ({ value: row.month })),
      tickLabel: { rotation: inverted ? 0 : -45, truncation: { enabled: true, maxFraction: 0.5 } }
    }),
    plot: { inverted, ...plot }
  }) as MochartInputConfig;
  const mount = (mochartConfig: MochartInputConfig, width: number, height: number) => {
    const container = mountContainer();
    const handle = trackHandle(createDefaultChart(container, { config: mochartConfig, data: rows(0), width, height } as DefaultChartProps));
    return { container, handle };
  };

  for (const inverted of [false, true]) {
    for (const key of ['margin', 'padding']) {
      it(`takes maxFraction of the plot inside its ${key}${inverted ? ' under plot.inverted' : ''}`, () => {
        const across = inverted ? { top: 0, right: SPACING, bottom: 0, left: SPACING } : { top: SPACING, right: 0, bottom: SPACING, left: 0 };
        // the same room with no margin or padding: a chart smaller by both sides of it
        const reference = mount(rotated(inverted), inverted ? 500 - 2 * SPACING : 500, inverted ? 400 : 400 - 2 * SPACING);
        const expected = labelTextsOf(reference.container);
        expect(expected.length).toBe(3);
        expect(expected.every(text => text.length > 1 && text.length < 30)).toBe(true);

        const fresh = mount(rotated(inverted, { [key]: across }), 500, 400);
        expect(labelTextsOf(fresh.container)).toEqual(expected);

        const updated = mount(rotated(inverted), 500, 400);
        expect(labelTextsOf(updated.container)).not.toEqual(expected);
        updated.handle.update({ config: rotated(inverted, { [key]: across }) } as Partial<DefaultChartProps>);
        expect(labelTextsOf(updated.container)).toEqual(expected);
      });
    }
  }
});
