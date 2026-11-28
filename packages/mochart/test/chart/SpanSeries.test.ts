import { describe, it, beforeAll, expect } from 'vitest';
import { installSvgMeasurementShims } from '../components/svgShims';
import { installFakeFrameClock, runFrames, advanceFrames, mountContainer } from '../components/helpers';
import { getSpanRuns } from '../../src/utils/SeriesShapes';
import { mochartCssClasses } from '../../src/utils/ChartDom';
import { makeConfig, ArrayOfObjectsDataProvider } from '../data/fixtures';
import { getChartData } from '../../src/data/ChartData';
import { getDefaults } from '../../src/config/defaults/mochartConfig';
import validateConfig from '../../src/config/validation/mochartConfig';
import { hasConfigStructureChange } from '../../src/config/core/mochartConfig';

const V = '1.0.0';

function errorsFor(config: Record<string, unknown>): string[] {
  const input = { version: V, categoryAxis: { property: 't', type: 'number', scale: 'linear' }, ...config };
  return validateConfig(input, getDefaults(input) as never).errors;
}

const lineAndSpan = (span: Record<string, unknown> = {}) => [
  { property: 'v', title: 'Voltage' },
  { property: 'on', title: 'Occupancy', renderer: 'span', ...span }
];

describe('span series config', () => {
  it('takes neither the sole value axis nor the sole stack nor the sole group', () => {
    const config = makeConfig({
      categoryAxis: { property: 't', type: 'number', scale: 'linear' },
      seriesStacks: [{ id: 'st' }],
      seriesGroups: [{ id: 'g' }],
      series: lineAndSpan()
    });
    const [line, span] = config.series;
    expect([line!.axis, line!.stack, line!.group]).toEqual(['VA0', 'st', 'g']);
    expect([span!.axis, span!.stack, span!.group]).toEqual([undefined, null, null]);
  });

  it('needs no axis when the chart has two value axes', () => {
    expect(errorsFor({ valueAxes: [{ id: 'a' }, { id: 'b' }], series: [{ property: 'v', axis: 'a' }, { property: 'on', renderer: 'span' }] })).toEqual([]);
  });

  it('accepts an axis and leaves the series off that axis', () => {
    const config = makeConfig({
      categoryAxis: { property: 't', type: 'number', scale: 'linear' },
      series: lineAndSpan({ axis: 'VA0' })
    });
    expect(config.seriesById['S1']!.valueAxisConfig).toBeUndefined();
    expect(config.valueAxes[0]!.seriesConfigs!.map(({ id }) => id)).toEqual(['S0']);
  });

  it('rejects a stack or a second data property, and accepts null for each', () => {
    for (const member of ['stack', 'rangeProperty', 'errorLowProperty', 'errorHighProperty', 'markerProperty', 'labelProperty']) {
      const seriesStacks = member === 'stack' ? { seriesStacks: [{ id: 'x' }] } : {};
      expect(errorsFor({ ...seriesStacks, series: lineAndSpan({ [member]: 'x' }) }))
        .toContain(`series[1] - ${member} - should be equal to null when renderer is span: "x"`);
      expect(errorsFor({ seriesDefaults: { [member]: 'x' }, ...seriesStacks, series: [{ property: 'on', renderer: 'span', [member]: null }] })).toEqual([]);
    }
  });

  it('rejects a categoryIndex fill, since a band has no single category', () => {
    expect(errorsFor({ series: lineAndSpan({ shapeStyle: { normal: { fillColor: 'categoryIndex' } } }) }).length).toBe(1);
  });

  it('rejects a group that mixes span series with other renderers', () => {
    expect(errorsFor({ seriesGroups: [{ id: 'g' }], series: [{ property: 'v', group: 'g' }, { property: 'on', renderer: 'span', group: 'g' }] }))
      .toEqual(['series[1] - group - should equal the id property of a series group whose series are all "span" series or include no "span" series: "g"']);
  });

  it('leaves the groups a span series names out of the sole group default', () => {
    const config = makeConfig({
      categoryAxis: { property: 't', type: 'number', scale: 'ordinal' },
      seriesGroups: [{ id: 'bars' }, { id: 'lanes' }],
      series: [{ property: 'v', renderer: 'bar' }, { property: 'on', renderer: 'span', group: 'lanes' }, { property: 'w', renderer: 'span', group: 'lanes' }]
    });
    expect(config.validation.errors).toEqual([]);
    expect(config.series.map(({ group }) => group)).toEqual(['bars', 'lanes', 'lanes']);
    // with only the lanes group, the line joins no group
    const lanesOnly = makeConfig({
      categoryAxis: { property: 't', type: 'number', scale: 'linear' },
      seriesGroups: [{ id: 'lanes' }],
      series: lineAndSpan({ group: 'lanes' })
    });
    expect(lanesOnly.validation.errors).toEqual([]);
    expect(lanesOnly.series[0]!.group).toBeNull();
  });

  it('counts a change to or from span as a structural config change', () => {
    const before = makeConfig({ categoryAxis: { property: 't', type: 'number', scale: 'linear' }, series: [{ property: 'v' }, { property: 'on', renderer: 'area' }] });
    const after = makeConfig({ categoryAxis: { property: 't', type: 'number', scale: 'linear' }, series: lineAndSpan({ axis: 'VA0' }) });
    expect(hasConfigStructureChange(before as never, after as never)).toBe(true);
  });
});

describe('span series data', () => {
  it('reads every value that is not 0 as 1, and keeps missing values missing', () => {
    const config = makeConfig({ categoryAxis: { property: 't', type: 'number', scale: 'linear' }, series: [{ property: 'on', renderer: 'span' }] });
    const values = [5, 0, -2, null, undefined, NaN, 0.25, -0];
    const { seriesData } = getChartData(config, new ArrayOfObjectsDataProvider(values.map((on, t) => ({ t, on }))), {});
    expect(seriesData.raw.values['S0']!.plain).toEqual([1, 0, 1, NaN, NaN, NaN, 1, 0]);
  });

  const config = makeConfig({ categoryAxis: { property: 't', type: 'number', scale: 'linear' }, series: lineAndSpan() });
  const data = [{ t: 0, v: 20, on: 1 }, { t: 1, v: 30, on: 0 }, { t: 2, v: 25, on: 1 }];

  it('leaves the span values out of the value axis range, and has a base of 0', () => {
    const { seriesData } = getChartData(config, new ArrayOfObjectsDataProvider(data), {});
    expect(seriesData.raw.axisDomains['VA0']![0]).toBeGreaterThan(1);
    expect(seriesData.seriesBases['S1']).toBe(0);
  });
});

describe('span series rendering', () => {
  let mochart: typeof import('../../src');

  beforeAll(async () => {
    installSvgMeasurementShims();
    installFakeFrameClock();
    mochart = await import('../../src');
  });

  it('renders, focuses and updates a chart with a span series on a log value axis', () => {
    const { createChart, enhanceConfig } = mochart;
    const mochartConfig = enhanceConfig({
      version: V,
      categoryAxis: { property: 't', type: 'number', scale: 'linear' },
      valueAxes: [{ scale: 'log' }],
      series: lineAndSpan({ focusOnHover: true }) as never
    });
    expect(mochartConfig.validation.errors).toEqual([]);
    const data = [{ t: 0, v: 20, on: 1 }, { t: 1, v: 30, on: 0 }, { t: 2, v: 25, on: 1 }];
    const container = mountContainer();
    const chart = createChart(container, { mochartConfig, dataProvider: new ArrayOfObjectsDataProvider(data), width: 400, height: 300 });
    runFrames();
    chart.update({ focusedSeriesId: 'S1' });
    runFrames();
    chart.update({ dataProvider: new ArrayOfObjectsDataProvider(data.map(d => ({ ...d, on: 1 - d.on }))) });
    runFrames();
    expect(container.innerHTML).not.toContain('NaN');
    chart.destroy();
  });
});

describe('getSpanRuns', () => {
  const positions = [0, 10, 20, 30];

  it('runs a band to the next category on a linear axis, so the last category has no width', () => {
    expect(getSpanRuns([1, 1, 0, 1], positions, false, false, 0)).toEqual([{ start: 0, end: 20, value: 1 }]);
    expect(getSpanRuns([0, 0, 1, 1], positions, false, false, 0)).toEqual([{ start: 20, end: 30, value: 1 }]);
  });

  it('covers each whole slot on an ordinal axis, the last one included', () => {
    expect(getSpanRuns([1, 1, 0, 1], positions, true, false, 0)).toEqual([{ start: -5, end: 15, value: 1 }, { start: 25, end: 35, value: 1 }]);
    expect(getSpanRuns([1], [50], true, false, 40)).toEqual([{ start: 30, end: 70, value: 1 }]);
  });

  it('ends a band at a missing value, and with connect carries the value before it across', () => {
    expect(getSpanRuns([1, NaN, 1, 0], positions, false, false, 0)).toEqual([{ start: 0, end: 10, value: 1 }, { start: 20, end: 30, value: 1 }]);
    expect(getSpanRuns([1, NaN, 1, 0], positions, false, true, 0)).toEqual([{ start: 0, end: 30, value: 1 }]);
    expect(getSpanRuns([1, NaN, 0, 1], positions, true, true, 0)).toEqual([{ start: -5, end: 15, value: 1 }, { start: 25, end: 35, value: 1 }]);
    expect(getSpanRuns([NaN, 1, 0, 0], positions, true, true, 0)).toEqual([{ start: 5, end: 15, value: 1 }]);
  });

  it('splits runs where the value changes, as it does partway through a fade', () => {
    expect(getSpanRuns([1, 0.5, 0.5, 0], positions, true, false, 0)).toEqual([{ start: -5, end: 5, value: 1 }, { start: 5, end: 25, value: 0.5 }]);
  });
});

/** The bands of a series as rectangles, from their M x,y H x V y H x Z paths. */
function spanRects(container: Element, seriesId: string) {
  const series = container.querySelector('.' + mochartCssClasses['series'].split(' ')[1] + seriesId)!;
  return Array.from(series.querySelectorAll('.' + mochartCssClasses['seriesSpan'])).map(path => {
    const [x0, y0, x1, y1] = path.getAttribute('d')!.match(/-?[\d.]+/g)!.map(Number);
    return { x0: x0!, y0: y0!, x1: x1!, y1: y1!, fillOpacity: Number(path.getAttribute('fill-opacity')) };
  });
}

describe('span series drawing', () => {
  let mochart: typeof import('../../src');

  beforeAll(async () => {
    installSvgMeasurementShims();
    installFakeFrameClock();
    mochart = await import('../../src');
  });

  function draw(config: Record<string, unknown>, data: Record<string, unknown>[]) {
    const { createChart, enhanceConfig } = mochart;
    const mochartConfig = enhanceConfig({ version: V, categoryAxis: { property: 't', type: 'number', scale: 'linear' }, ...config } as never);
    expect(mochartConfig.validation.errors).toEqual([]);
    expect(mochartConfig.validation.warnings).toEqual([]);
    const container = mountContainer();
    const chart = createChart(container, { mochartConfig, dataProvider: new ArrayOfObjectsDataProvider(data), width: 400, height: 300 });
    runFrames();
    return { chart, container };
  }

  const data = [{ t: 0, v: 3, on: 1, w: 0 }, { t: 1, v: 5, on: 1, w: 1 }, { t: 2, v: 4, on: 0, w: 1 }, { t: 3, v: 6, on: 1, w: 0 }];

  it('draws one band per on period across the whole plot height, at the normal fill opacity', () => {
    const { chart, container } = draw({ series: lineAndSpan() }, data);
    const rects = spanRects(container, 'S1');
    expect(rects).toHaveLength(1); // the last category has no width on a linear axis
    expect(rects[0]!.y0).toBe(0);
    expect(rects[0]!.y1).toBeGreaterThan(100);
    expect(rects[0]!.fillOpacity).toBe(0.25);
    chart.destroy();
  });

  it('splits the plot height into lanes for the span series of a group, the first series on top', () => {
    const { chart, container } = draw({ seriesGroups: [{ id: 'lanes' }],
      series: [{ property: 'v' }, { property: 'on', renderer: 'span', group: 'lanes' }, { property: 'w', renderer: 'span', group: 'lanes' }] }, data);
    const [top] = spanRects(container, 'S1');
    const [bottom] = spanRects(container, 'S2');
    expect(top!.y0).toBe(0);
    expect(bottom!.y0).toBeCloseTo(top!.y1);
    expect(bottom!.y1 - bottom!.y0).toBeCloseTo(top!.y1 - top!.y0);
    chart.destroy();
  });

  it('runs a band along the value axis direction on an inverted plot, lanes from the left', () => {
    const { chart, container } = draw({ plot: { inverted: true }, seriesGroups: [{ id: 'lanes' }],
      series: [{ property: 'v' }, { property: 'on', renderer: 'span', group: 'lanes' }, { property: 'w', renderer: 'span', group: 'lanes' }] }, data);
    const [left] = spanRects(container, 'S1');
    const [right] = spanRects(container, 'S2');
    expect(left!.x0).toBe(0);
    expect(right!.x0).toBeCloseTo(left!.x1);
    chart.destroy();
  });

  it('draws span series behind the other series, and keeps a focused span series behind them', () => {
    const { chart, container } = draw({ series: lineAndSpan() }, data);
    const order = () => Array.from(container.querySelectorAll('[class*="mochart-series-id-"]')).map(node =>
      node.getAttribute('class')!.match(/mochart-series-id-(\S+)/)![1]);
    expect(order()).toEqual(['S1', 'S0']);
    chart.update({ focusedSeriesId: 'S1' });
    runFrames();
    expect(order()).toEqual(['S1', 'S0']);
    chart.destroy();
  });

  it('fades a band in place when a value turns on, on a log value axis too', () => {
    for (const valueAxes of [[{}], [{ scale: 'log' }]]) {
      const { chart, container } = draw({ valueAxes, series: lineAndSpan() }, data);
      const before = spanRects(container, 'S1');
      chart.update({ dataProvider: new ArrayOfObjectsDataProvider(data.map(d => ({ ...d, on: 1 }))) });
      advanceFrames(20);
      const during = spanRects(container, 'S1');
      expect(during.some(rect => rect.fillOpacity > 0 && rect.fillOpacity < 0.25)).toBe(true);
      // the band keeps its full height while it fades
      expect(during.every(rect => rect.y0 === before[0]!.y0 && rect.y1 === before[0]!.y1)).toBe(true);
      runFrames();
      expect(spanRects(container, 'S1').map(rect => rect.fillOpacity)).toEqual([0.25]);
      chart.destroy();
    }
  });

  it('fades a band in from a missing value, which animates from the base, off', () => {
    const { chart, container } = draw({ series: lineAndSpan() }, data.map((d, i) => ({ ...d, on: i === 1 ? null : 0 })));
    expect(spanRects(container, 'S1')).toEqual([]);
    chart.update({ dataProvider: new ArrayOfObjectsDataProvider(data.map(d => ({ ...d, on: 1 }))) });
    advanceFrames(20);
    expect(spanRects(container, 'S1').some(rect => rect.fillOpacity > 0 && rect.fillOpacity < 0.25)).toBe(true);
    chart.destroy();
  });
});
