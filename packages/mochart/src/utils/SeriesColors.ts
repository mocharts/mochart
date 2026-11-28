import { scaleLinear } from 'd3-scale';
import { interpolateRgb, interpolateHsl, interpolateLab, interpolateHcl } from 'd3-interpolate';

import {
  NONE, COLOR_SERIES_INDEX, COLOR_CATEGORY_INDEX, STYLE_SAME, COLOR_SERIES,
  COLOR_INTERPOLATION_HCL, COLOR_INTERPOLATION_HSL, COLOR_INTERPOLATION_LAB, COLOR_INTERPOLATION_RGB,
  RENDERER_AREA, RENDERER_BAR, RENDERER_LINE, RENDERER_SPAN, STYLE_STATES
} from '../config/core/constants.js';
import { getFocusedDefocused } from './FocusValue.js';
import { isMissingValue } from './utils.js';
import type { FocusPercentage } from '../types/animation.js';
import type { ColorPalette, ColorPaletteConfig, SeriesColor } from '../types/config.js';
import type { EnhancedSeriesConfig } from '../types/enhanced.js';
import type { NumericValues, SeriesDomainObject, SeriesValueObject } from '../types/data.js';

// 'series' hops the element axis (marker → shape), 'same' hops the focus axis (focused → normal);
// chains are at most two hops. Each element's readStyle and paletteKey must stay in lockstep.
const elementKeys = {
  series: { readStyle: (seriesConfig: EnhancedSeriesConfig) => seriesConfig.shapeStyle, paletteKey: 'shape' },
  marker: { readStyle: (seriesConfig: EnhancedSeriesConfig) => seriesConfig.marker.style, paletteKey: 'marker' },
  label: { readStyle: (seriesConfig: EnhancedSeriesConfig) => seriesConfig.label.textStyle, paletteKey: 'label' },
  errorBar: { readStyle: (seriesConfig: EnhancedSeriesConfig) => seriesConfig.errorBar.style, paletteKey: 'errorBar' }
} as const;

const styleMemberKeys = {
  strokeColors: 'strokeColor',
  fillColors: 'fillColor'
} as const;

type FillOrStrokeKey = keyof typeof styleMemberKeys;
type ColorMapKey = keyof typeof elementKeys;
type FocusKey = typeof STYLE_STATES[number];
type StyleStateRecord = Record<FocusKey, Record<string, SeriesColor | number | null | undefined>>;
type ColorArgs = [seriesIndex?: number, focusPercentage?: FocusPercentage, defaultColor?: SeriesColor | null, categoryIndex?: number];
type ColorInterpolator = (start: string, end: string) => (value: number) => string;
interface ColorScale {
  (value: number): string;
  range(values: readonly (string | null)[]): ColorScale;
  domain(values: readonly number[]): ColorScale;
  interpolate(interpolator: ColorInterpolator): ColorScale;
}

/** The palette list a color index reads; the stroke-only error bar palette is never asked for fills, as error bars have none. */
function readPalette(colorPaletteConfig: ColorPaletteConfig, mapKey: ColorMapKey, focusKey: FocusKey, fillOrStrokeKey: FillOrStrokeKey): string[] {
  return (colorPaletteConfig[elementKeys[mapKey].paletteKey][focusKey] as ColorPalette)[fillOrStrokeKey];
}

function readColor(seriesConfig: EnhancedSeriesConfig, mapKey: ColorMapKey, focusKey: FocusKey, member: 'strokeColor' | 'fillColor'): SeriesColor {
  const styleStates = elementKeys[mapKey].readStyle(seriesConfig) as unknown as StyleStateRecord;
  return styleStates[focusKey][member] as SeriesColor;
}

export function usesCategoryIndexColor(styleStates: unknown, member: 'strokeColor' | 'fillColor'): boolean {
  const states = styleStates as StyleStateRecord;
  return STYLE_STATES.some(state => states[state][member] === COLOR_CATEGORY_INDEX);
}

function getColor(fillOrStrokeKey: FillOrStrokeKey, mapKey: ColorMapKey, colorPaletteConfig: ColorPaletteConfig, seriesConfig: EnhancedSeriesConfig, seriesIndex = 0, focusPercentage: FocusPercentage = null, defaultColor: SeriesColor | null = '', categoryIndex?: number): SeriesColor | null {
  const { focused, defocused } = getFocusedDefocused(focusPercentage);
  const member = styleMemberKeys[fillOrStrokeKey];
  let focusKey: FocusKey = focused ? 'focused' : (defocused ? 'defocused' : 'normal');
  for (let i = 0; i < 2; i++) {
    const value = readColor(seriesConfig, mapKey, focusKey, member);
    if (value === COLOR_SERIES) {
      mapKey = 'series';
    }
    else if (value === STYLE_SAME) {
      focusKey = 'normal';
    }
  }
  const color = readColor(seriesConfig, mapKey, focusKey, member);
  if (color === COLOR_SERIES_INDEX) {
    const colors = readPalette(colorPaletteConfig, mapKey, focusKey, fillOrStrokeKey);
    return colors[seriesIndex % colors.length]!;
  }
  else if (color === COLOR_CATEGORY_INDEX) {
    if (categoryIndex !== undefined) {
      const colors = readPalette(colorPaletteConfig, mapKey, focusKey, fillOrStrokeKey);
      return colors[categoryIndex % colors.length]!;
    }
    return defaultColor;
  }
  else {
    return color;
  }
}

// A fill-rendered series drawn as an outline only (e.g. hollow candlestick body):
// legend/tooltip icons fall back to the stroke color/opacity or they'd be invisible.
function isHollowShape(seriesConfig: EnhancedSeriesConfig): boolean {
  const { fillOpacity, strokeWidth } = seriesConfig.shapeStyle.normal;
  return fillOpacity === 0 && strokeWidth! > 0;
}


function isFilledShape(seriesConfig: EnhancedSeriesConfig, pieMode: boolean): boolean {
  const { renderer } = seriesConfig;
  return pieMode || renderer === RENDERER_AREA || renderer === RENDERER_BAR || renderer === RENDERER_SPAN;
}

// 'same' in a focus state takes the normal opacity
function sameOpacity(opacity: number | 'same', normalOpacity: number): number {
  return opacity === STYLE_SAME ? normalOpacity : opacity;
}

export function getSeriesOpacities(seriesConfig: EnhancedSeriesConfig, pieMode = false) {
  const { renderer } = seriesConfig;
  let opacity, focusedOpacity, defocusedOpacity;
  if (isFilledShape(seriesConfig, pieMode) && !isHollowShape(seriesConfig)) {
    const { normal, focused, defocused } = seriesConfig.shapeStyle;
    opacity = normal.fillOpacity!;
    focusedOpacity = sameOpacity(focused.fillOpacity!, opacity);
    defocusedOpacity = sameOpacity(defocused.fillOpacity!, opacity);
  }
  else if (pieMode || renderer === RENDERER_LINE || renderer === RENDERER_AREA || renderer === RENDERER_BAR || renderer === RENDERER_SPAN) {
    // a line series, or a hollow fill shape falling back to its stroke
    const { normal, focused, defocused } = seriesConfig.shapeStyle;
    opacity = normal.strokeOpacity!;
    focusedOpacity = sameOpacity(focused.strokeOpacity!, opacity);
    defocusedOpacity = sameOpacity(defocused.strokeOpacity!, opacity);
  }
  else {
    const { shape: markerShape } = seriesConfig.marker;
    const { normal, focused, defocused } = markerShape !== NONE ? seriesConfig.marker.style : seriesConfig.label.textStyle;
    opacity = normal.fillOpacity!;
    focusedOpacity = sameOpacity(focused.fillOpacity!, opacity);
    defocusedOpacity = sameOpacity(defocused.fillOpacity!, opacity);
  }
  return {
    opacity,
    focusedOpacity,
    defocusedOpacity
  };
}

export function getSeriesColor(colorPaletteConfig: ColorPaletteConfig, seriesConfig: EnhancedSeriesConfig, pieMode: boolean, ...args: ColorArgs): SeriesColor | null {
  const { renderer } = seriesConfig;
  if (isFilledShape(seriesConfig, pieMode) && !isHollowShape(seriesConfig)) {
    return getSeriesFillColor(colorPaletteConfig, seriesConfig, ...args);
  }
  else if (pieMode || renderer === RENDERER_LINE || renderer === RENDERER_AREA || renderer === RENDERER_BAR || renderer === RENDERER_SPAN) {
    // a line series, or a hollow fill shape falling back to its stroke
    return getSeriesStrokeColor(colorPaletteConfig, seriesConfig, ...args);
  }
  else {
    const { shape: markerShape } = seriesConfig.marker;
    if (markerShape !== NONE) {
      return getSeriesMarkerFillColor(colorPaletteConfig, seriesConfig, ...args);
    }
    else {
      return getSeriesLabelFillColor(colorPaletteConfig, seriesConfig, ...args);
    }
  }
}

export function getSeriesFillColor(colorPaletteConfig: ColorPaletteConfig, seriesConfig: EnhancedSeriesConfig, ...[seriesIndex, focusPercentage, defaultColor, categoryIndex]: ColorArgs): SeriesColor | null {
  return getColor('fillColors', 'series', colorPaletteConfig, seriesConfig, seriesIndex, focusPercentage, defaultColor, categoryIndex);
}

export function getSeriesStrokeColor(colorPaletteConfig: ColorPaletteConfig, seriesConfig: EnhancedSeriesConfig, ...[seriesIndex, focusPercentage, defaultColor, categoryIndex]: ColorArgs): SeriesColor | null {
  return getColor('strokeColors', 'series', colorPaletteConfig, seriesConfig, seriesIndex, focusPercentage, defaultColor, categoryIndex);
}

export function getSeriesMarkerFillColor(colorPaletteConfig: ColorPaletteConfig, seriesConfig: EnhancedSeriesConfig, ...[seriesIndex, focusPercentage, defaultColor, categoryIndex]: ColorArgs): SeriesColor | null {
  return getColor('fillColors', 'marker', colorPaletteConfig, seriesConfig, seriesIndex, focusPercentage, defaultColor, categoryIndex);
}

export function getSeriesMarkerStrokeColor(colorPaletteConfig: ColorPaletteConfig, seriesConfig: EnhancedSeriesConfig, ...[seriesIndex, focusPercentage, defaultColor, categoryIndex]: ColorArgs): SeriesColor | null {
  return getColor('strokeColors', 'marker', colorPaletteConfig, seriesConfig, seriesIndex, focusPercentage, defaultColor, categoryIndex);
}

export function getSeriesLabelFillColor(colorPaletteConfig: ColorPaletteConfig, seriesConfig: EnhancedSeriesConfig, ...[seriesIndex, focusPercentage, defaultColor, categoryIndex]: ColorArgs): SeriesColor | null {
  return getColor('fillColors', 'label', colorPaletteConfig, seriesConfig, seriesIndex, focusPercentage, defaultColor, categoryIndex);
}

export function getSeriesLabelStrokeColor(colorPaletteConfig: ColorPaletteConfig, seriesConfig: EnhancedSeriesConfig, ...[seriesIndex, focusPercentage, defaultColor, categoryIndex]: ColorArgs): SeriesColor | null {
  return getColor('strokeColors', 'label', colorPaletteConfig, seriesConfig, seriesIndex, focusPercentage, defaultColor, categoryIndex);
}

export function getSeriesErrorBarStrokeColor(colorPaletteConfig: ColorPaletteConfig, seriesConfig: EnhancedSeriesConfig, ...[seriesIndex, focusPercentage, defaultColor, categoryIndex]: ColorArgs): SeriesColor | null {
  return getColor('strokeColors', 'errorBar', colorPaletteConfig, seriesConfig, seriesIndex, focusPercentage, defaultColor, categoryIndex);
}

function getColorInterpolator(seriesConfig: EnhancedSeriesConfig): ColorInterpolator | null {
  const colorInterpolation = seriesConfig.colorScale?.interpolation;
  if (colorInterpolation === COLOR_INTERPOLATION_RGB) {
    return interpolateRgb;
  }
  else if (colorInterpolation === COLOR_INTERPOLATION_HSL) {
    return interpolateHsl;
  }
  else if (colorInterpolation === COLOR_INTERPOLATION_LAB) {
    return interpolateLab;
  }
  else if (colorInterpolation === COLOR_INTERPOLATION_HCL) {
    return interpolateHcl;
  }
  return null;
}

function buildScale(colorRange: readonly (string | null)[], colorDomain: readonly number[], interpolator: ColorInterpolator | null): ColorScale {
  // d3 maps every input of a collapsed domain to the range midpoint; the domain start's colour is the consistent answer
  if (colorDomain[0] === colorDomain[1]) {
    return (() => colorRange[0]) as unknown as ColorScale;
  }
  const colorScale = scaleLinear() as unknown as ColorScale;
  colorScale.range(colorRange).domain(colorDomain);
  return interpolator ? colorScale.interpolate(interpolator) : colorScale;
}

/**
 * Per-datum colors for a `colorProperty` series. Rows without a color value (all rows when the
 * domain is `[null, null]`) get the scale's `missing` color; `missing: null` returns `null` and
 * the caller falls back to the series' own colors. The colors do not vary with focus: a color scale
 * has no focused/defocused ramp to resolve against, so only the style's opacities move.
 */
export function getSeriesColorGenerator(seriesConfig: EnhancedSeriesConfig, rawDomains: SeriesDomainObject, filteredValues: SeriesValueObject): (index: number) => string | null {
  const colorValues = filteredValues.color as NumericValues;
  const interpolator = getColorInterpolator(seriesConfig);

  const { min, max, missing, base } = seriesConfig.colorScale!;
  const [colorDomainMin, colorDomainMax] = rawDomains.color;
  if (colorDomainMin === null || colorDomainMax === null) {
    return () => missing;
  }

  if (base.value !== NONE) {
    const colorBase = base.value;
    const aboveColorScale = buildScale([base.aboveMin, base.aboveMax],
      [colorBase, Math.max(colorDomainMax, colorBase)], interpolator);
    const belowColorScale = buildScale([base.belowMin, base.belowMax],
      [Math.min(colorDomainMin, colorBase), colorBase], interpolator);

    return function getColor(index: number) {
      const colorValue = colorValues[index];
      if (isMissingValue(colorValue)) {
        return missing;
      }
      if (colorValue! < colorBase) {
        return belowColorScale(colorValue!);
      }
      else {
        return aboveColorScale(colorValue!);
      }
    }
  }
  else {
    const colorScale = buildScale([min, max], [colorDomainMin, colorDomainMax], interpolator);
    return function getColor(index: number) {
      const colorValue = colorValues[index];
      if (isMissingValue(colorValue)) {
        return missing;
      }
      return colorScale(colorValue!);
    }
  }
}

/** How many palette colours a per-category swatch shows. */
const CATEGORY_SWATCH_COLOR_COUNT = 4;

/** A series' icon swatch: a value ramp for a colour scale, or palette stripes for a per-category fill. */
export interface SeriesSwatchGradient {
  colors: string[];
  striped: boolean;
}

export function getSeriesSwatchGradient(colorPaletteConfig: ColorPaletteConfig, seriesConfig: EnhancedSeriesConfig, pieMode: boolean): SeriesSwatchGradient | null {
  const rampColors = getSeriesGradientColors(seriesConfig);
  if (rampColors !== null) {
    return { colors: rampColors, striped: false };
  }
  // A categoryIndex colour has no single colour to show, so the swatch shows the palette it draws from,
  // read from the same side of the shape style the flat icon colour comes from (see getSeriesColor).
  if (seriesConfig.pattern !== NONE || seriesConfig.gradient !== NONE) {
    return null;
  }
  const { renderer } = seriesConfig;
  let key: FillOrStrokeKey;
  if (isFilledShape(seriesConfig, pieMode) && !isHollowShape(seriesConfig)) {
    key = 'fillColors';
  }
  else if (pieMode || renderer === RENDERER_LINE || renderer === RENDERER_AREA || renderer === RENDERER_BAR || renderer === RENDERER_SPAN) {
    key = 'strokeColors';
  }
  else {
    return null;
  }
  if (readColor(seriesConfig, 'series', 'normal', styleMemberKeys[key]) !== COLOR_CATEGORY_INDEX) {
    return null;
  }
  const colors = colorPaletteConfig.shape.normal[key].slice(0, CATEGORY_SWATCH_COLOR_COUNT).filter((color): color is string => typeof color === 'string');
  return colors.length > 0 ? { colors, striped: true } : null;
}

export function getSeriesGradientColors(seriesConfig: EnhancedSeriesConfig): string[] | null {
  const colorScale = seriesConfig.colorScale;
  if (colorScale === null) {
    return null;
  }
  const { min, max, base } = colorScale;
  let colors = null;
  if (base.value === NONE && min !== NONE && max !== NONE) {
    colors = [min, max];
  }
  else if (base.value !== NONE && base.aboveMin !== NONE && base.aboveMax !== NONE &&
    base.belowMin !== NONE && base.belowMax !== NONE) {
    colors = [base.belowMin, base.belowMax, base.aboveMin, base.aboveMax];
  }
  return colors;
}
