import { isObject } from './utils.js';
import { CHART_TYPE_PIE, NONE, RENDERER_SPAN } from '../core/constants.js';
import { deepMergeAll } from '../core/deepMerge.js';
import { configWithAll, filterConfigs, filterConfig, getConfigKey } from '../core/configUtils.js';

import getAccessibilityDefaults from './accessibilityConfig.js';
import getAnimationDefaults from './animationConfig.js';
import getChartDefaults from './chartConfig.js';
import getColorPaletteDefaults from './colorPaletteConfig.js';
import getClipIndicatorDefaults from './clipIndicatorConfig.js';
import getCrosshairDefaults from './crosshairConfig.js';
import getCategoryAxisDefaults from './categoryAxisConfig.js';
import getLegendDefaults from './legendConfig.js';
import getLinearGradientDefaults from './linearGradientConfig.js';
import getPatternDefaults from './patternConfig.js';
import getPieDefaults from './pieConfig.js';
import getPlotDefaults from './plotConfig.js';
import getRadialGradientDefaults from './radialGradientConfig.js';
import getValueAxisDefaults from './valueAxisConfig.js';
import getSeriesDefaults from './seriesConfig.js';
import getSeriesGroupDefaults from './seriesGroupConfig.js';
import getSeriesStackDefaults from './seriesStackConfig.js';
import getTitleDefaults from './titleConfig.js';
import getTooltipDefaults from './tooltipConfig.js';
import type {
  DeepPartial, LinearGradientConfig, MochartInputConfig, PatternConfig, PatternInputConfig, RadialGradientConfig,
  ValueAxisConfig, SeriesConfig, SeriesGroupConfig, SeriesStackConfig
} from '../../types/config.js';

function getWithDefault<T extends object>(config: unknown, configAll: unknown, defaults: T): T {
  return deepMergeAll<T>(defaults, isObject(configAll) ? configAll : {}, isObject(config) ? config : {});
}

function getOnlyIdWithDefaults<T extends { id?: string }>(configs: unknown, configAll: unknown, defaults: T[]): string | null {
  const filteredConfigs = (!Array.isArray(configs) && filterConfig(configs)) ? [configs] : filterConfigs(configs);
  if (filteredConfigs.length === 1) {
    const only = getWithDefault(filteredConfigs[0], configAll, defaults[0]);
    const { id } = only;
    return id !== undefined ? id : NONE;
  }
  if (filteredConfigs.length === 0 && Array.isArray(defaults) && defaults.length === 1) {
    const only = defaults[0];
    const { id } = only;
    return id !== undefined ? id : NONE;
  }
  return NONE;
}

function asConfigList(configs: unknown): Record<string, unknown>[] {
  return (!Array.isArray(configs) && filterConfig(configs)) ? [configs] : filterConfigs(configs);
}

/** The ids of the groups a span series references: the sole-group default skips them, since only span series may join them. */
function getSpanGroupKeys(seriesConfigs: unknown, seriesConfigAll: unknown): Set<string> {
  const keys = new Set<string>();
  for (const seriesConfig of configWithAll(asConfigList(seriesConfigs), seriesConfigAll) as Record<string, unknown>[]) {
    const key = getConfigKey(seriesConfig.group);
    if (seriesConfig.renderer === RENDERER_SPAN && seriesConfig.group !== undefined && seriesConfig.group !== NONE && key !== null) {
      keys.add(key);
    }
  }
  return keys;
}

function getSoleGroupId(groupConfigs: unknown, groupConfigAll: unknown, defaults: SeriesGroupConfig[], spanGroupKeys: Set<string>): string | null {
  const ids = asConfigList(groupConfigs)
    .map((groupConfig, i) => getWithDefault(groupConfig, groupConfigAll, defaults[i]!).id)
    .filter(id => !spanGroupKeys.has(getConfigKey(id) ?? ''));
  return ids.length === 1 && ids[0] !== undefined ? ids[0] : NONE;
}

function getConfigCount(configs: unknown): number {
  return Array.isArray(configs) ? filterConfigs(configs).length : (filterConfig(configs) ? 1 : 0);
}

export const implicitEntrySectionKeys = ['valueAxes'];

/** The default value of every property the config leaves out, derived from the whole config, since some defaults depend on other settings. */
export function getDefaults(config: MochartInputConfig | unknown): Record<string, unknown> {
  if (isObject(config)) {
    const inputConfig = config as MochartInputConfig;
    const chartConfig = getChartDefaults();
    const chartConfigDefault = getWithDefault(inputConfig.chart, null, chartConfig);
    const pieMode = chartConfigDefault.type === CHART_TYPE_PIE;

    const valueAxisConfigs = getValueAxisListOrSingleDefaults(inputConfig, true, pieMode);
    const soleValueAxisId = getOnlyIdWithDefaults(inputConfig.valueAxes, inputConfig.valueAxisDefaults, valueAxisConfigs);

    const seriesStackConfigs = getListOrSingleDefaults<SeriesStackConfig>(inputConfig.seriesStacks, inputConfig.seriesStackDefaults, (aConfig, index) => getSeriesStackDefaults(aConfig, index, soleValueAxisId));
    const soleSeriesStackId = getOnlyIdWithDefaults(inputConfig.seriesStacks, inputConfig.seriesStackDefaults, seriesStackConfigs);

    const seriesGroupConfigs = getListOrSingleDefaults<SeriesGroupConfig>(inputConfig.seriesGroups, inputConfig.seriesGroupDefaults, (aConfig, index) => getSeriesGroupDefaults(aConfig, index));
    const soleSeriesGroupId = getSoleGroupId(inputConfig.seriesGroups, inputConfig.seriesGroupDefaults, seriesGroupConfigs,
      getSpanGroupKeys(inputConfig.series, inputConfig.seriesDefaults));

    const linearGradientConfigs = getListOrSingleDefaults<LinearGradientConfig>(inputConfig.linearGradients, inputConfig.linearGradientDefaults, (aConfig, index) => getLinearGradientDefaults(aConfig, index));
    const soleLinearGradientConfigId = getOnlyIdWithDefaults(inputConfig.linearGradients, inputConfig.linearGradientDefaults, linearGradientConfigs);

    const radialGradientConfigs = getListOrSingleDefaults<RadialGradientConfig>(inputConfig.radialGradients, inputConfig.radialGradientDefaults, (aConfig, index) => getRadialGradientDefaults(aConfig, index));
    const soleRadialGradientConfigId = getOnlyIdWithDefaults(inputConfig.radialGradients, inputConfig.radialGradientDefaults, radialGradientConfigs);

    const patternConfigs = getListOrSingleDefaults<PatternConfig>(inputConfig.patterns, inputConfig.patternDefaults,
      (aConfig, index) => getPatternDefaults(aConfig as DeepPartial<PatternInputConfig>, index));
    const solePatternId = getOnlyIdWithDefaults(inputConfig.patterns, inputConfig.patternDefaults, patternConfigs);

    const gradientCount = getConfigCount(inputConfig.linearGradients) + getConfigCount(inputConfig.radialGradients);
    const patternCount = getConfigCount(inputConfig.patterns);
    const soleGradientConfigId = gradientCount === 1 && patternCount === 0
      ? (soleLinearGradientConfigId ?? soleRadialGradientConfigId)
      : NONE;
    const solePatternConfigId = patternCount === 1 && gradientCount === 0 ? solePatternId : NONE;

    const seriesCount = getConfigCount(inputConfig.series);

    const plotConfig = getPlotDefaults();
    const plotConfigDefault = getWithDefault(inputConfig.plot, null, plotConfig);
    const { inverted } = plotConfigDefault;

    const seriesDefaults = (aConfig: DeepPartial<SeriesConfig>, index: number) =>
      getSeriesDefaults(aConfig, index, soleValueAxisId, soleSeriesStackId, soleSeriesGroupId, soleGradientConfigId, solePatternConfigId, pieMode);

    return {
      accessibility: getAccessibilityDefaults(),
      animation: getAnimationDefaults(),
      chart: chartConfig,
      colorPalette: getColorPaletteDefaults(),
      clipIndicator: getClipIndicatorDefaults(inputConfig.clipIndicator, pieMode),
      crosshair: getCrosshairDefaults(inputConfig.crosshair, pieMode),
      categoryAxis: getCategoryAxisDefaults(inputConfig.categoryAxis, inverted, pieMode),
      legend: getLegendDefaults(inputConfig.legend, seriesCount),
      linearGradients: linearGradientConfigs,
      patterns: patternConfigs,
      pie: getPieDefaults(inputConfig.pie),
      plot: plotConfig,
      radialGradients: radialGradientConfigs,
      valueAxes: valueAxisConfigs,
      series: getListOrSingleDefaults<SeriesConfig>(inputConfig.series, inputConfig.seriesDefaults, seriesDefaults),
      seriesGroups: seriesGroupConfigs,
      seriesStacks: seriesStackConfigs,
      title: getTitleDefaults(),
      tooltip: getTooltipDefaults(inputConfig.tooltip, pieMode)
    };
  }
  else {
    return {};
  }
}

function getValueAxisListOrSingleDefaults(config: MochartInputConfig, singleDefaultIfEmpty = false, pieMode = false): ValueAxisConfig[] {
  const rawConfigs = config.valueAxes;
  const configs = ((!Array.isArray(rawConfigs) && filterConfig(rawConfigs)) ? [rawConfigs] : filterConfigs(rawConfigs)) as DeepPartial<ValueAxisConfig>[];
  const allConfig = config.valueAxisDefaults;
  const rawStackConfigs = config.seriesStacks;
  // merged with seriesStackDefaults: an axis set there stacks that axis just as one set on the entry does
  const stackConfigs = configWithAll(
    (!Array.isArray(rawStackConfigs) && filterConfig(rawStackConfigs)) ? [rawStackConfigs] : filterConfigs(rawStackConfigs),
    config.seriesStackDefaults) as DeepPartial<SeriesStackConfig>[];
  const stackMap: Record<string, boolean> = {};
  for (const stackConfig of stackConfigs) {
    const { axis } = stackConfig;
    // a stack with no axis is on the sole value axis: validation requires an axis on the stack when there are more
    const key = getConfigKey(axis === undefined ? (configs[0]?.id ?? 'VA0') : axis);
    if (key !== null) {
      stackMap[key] = true;
    }
  }
  // effective ids mirror the id default ('VA' + index), so a stack explicitly
  // referencing a defaulted axis id still marks that axis as stacked
  const getDefaults = (aConfig: DeepPartial<ValueAxisConfig>, index: number) => getValueAxisDefaults(aConfig, index, stackMap[getConfigKey(aConfig.id ?? 'VA' + index) ?? ''], pieMode);
  if (singleDefaultIfEmpty && configs.length === 0) {
    return [getDefaults(configWithAll({}, allConfig) as DeepPartial<ValueAxisConfig>, 0) as ValueAxisConfig];
  }
  return (configWithAll(configs, allConfig) as DeepPartial<ValueAxisConfig>[]).map((config, i) => getDefaults(config, i) as ValueAxisConfig);
}

function getListOrSingleDefaults<T extends object>(configs: unknown, allConfig: unknown, getDefaults: (config: DeepPartial<T>, index: number) => Partial<T>, singleDefaultIfEmpty = false): T[] {
  const filteredConfigs = (!Array.isArray(configs) && filterConfig(configs)) ? [configs] : filterConfigs(configs);
  if (singleDefaultIfEmpty && filteredConfigs.length === 0) {
    return [getDefaults(configWithAll({}, allConfig) as DeepPartial<T>, 0) as T];
  }
  return (configWithAll(filteredConfigs, allConfig) as DeepPartial<T>[]).map((config, i) => getDefaults(config, i) as T);
}
