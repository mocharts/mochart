import { describe, it, beforeAll, expect } from 'vitest';
import { installSvgMeasurementShims } from '../components/svgShims';
import { installFakeFrameClock, runFrames, mountContainer } from '../components/helpers';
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
