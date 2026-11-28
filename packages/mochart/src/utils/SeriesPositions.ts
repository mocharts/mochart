import { NONE, MISSING_VALUE_MODE_BASE, MISSING_VALUE_MODE_CONNECT, RENDERER_BAR, SCALE_LOG } from '../config/core/constants.js';
import { isMissingValue } from './utils.js';
import type { CategoryAxisConfig } from '../types/config.js';
import type { EnhancedSeriesConfig } from '../types/enhanced.js';
import type { AxisScale, CategoryAxisData, SeriesPosition, SeriesPositionAccessor, SeriesPositionData, SeriesValueObject } from '../types/data.js';
import type { LayoutInfo } from '../types/layout.js';

function normalizePriorPositions(seriesPositions: SeriesPosition[], seriesPriorPositions: SeriesPosition[] | null, seriesBasePosition: number, inverted: boolean, sort: boolean): void {
  const length = seriesPositions.length;
  if (seriesPriorPositions !== null) {
    for (let i = 0; i < length; i++) {
      if (seriesPositions[i] === undefined) {
        if (seriesPriorPositions[i] !== undefined) {
          seriesPositions[i] = seriesPriorPositions[i];
        }
        else {
          seriesPriorPositions[i] = seriesBasePosition;
        }
      }
      else if (seriesPriorPositions[i] === undefined) {
        seriesPriorPositions[i] = seriesPositions[i];
      }
      else if (sort) {
        const swapPosition = inverted ? seriesPositions[i]! < seriesPriorPositions[i]! : seriesPositions[i]! > seriesPriorPositions[i]!
        if(swapPosition) {
          const temp = seriesPositions[i];
          seriesPositions[i] = seriesPriorPositions[i];
          seriesPriorPositions[i] = temp;
        }
      }
    }
  }
}

/**
 * Where a value at or below 0 is drawn on a log axis when it ends a range or an error bar: an axis length past the minimum
 * end and past the clip overflow, so the plot edge cuts it off the way it cuts off data beyond an explicit min.
 */
export function getPastMinimumPosition(valueAxisScale: AxisScale, clipOverflow: number): number {
  const [start, end] = valueAxisScale.range() as [number, number];
  const direction = start >= end ? 1 : -1;
  return start + direction * (Math.abs(end - start) + clipOverflow + 1);
}

export function getSeriesPositionData(categoryAxisConfig: CategoryAxisConfig, seriesConfig: EnhancedSeriesConfig, categoryValueData: CategoryAxisData['valueData'], valueAxisScale: AxisScale, valueObject: SeriesValueObject, seriesLayoutInfo: LayoutInfo, clipOverflow = 0): SeriesPositionData {
  const { seriesGroupConfig, missingValueMode, partialRangeIsMissing, group, stack, rangeProperty, renderer } = seriesConfig;
  const valueAxisConfig = seriesConfig.valueAxisConfig!; // never a span series, which has no axis and draws from its own geometry
  const { widthFraction: barWidthFraction, alignFraction: barAlignFraction } = seriesConfig.bar;
  const { spacingInfo, positions: categoryPositions } = categoryValueData;
  const { base } = valueAxisConfig;
  const { min } = valueObject;
  const max = valueObject.max!; // max is the array of seriesValues and min is optionally the array of priorSeriesValues
  const { inverted } = seriesLayoutInfo;

  let seriesBasePosition = valueAxisScale.range()[0]!;
  const valueAxisDomain = valueAxisScale.domain() as number[];
  if (base !== NONE) {
    if (base < valueAxisDomain[0]!) {
      seriesBasePosition = valueAxisScale.range()[0]!;
    }
    else if (base > valueAxisDomain[1]!) {
      seriesBasePosition = valueAxisScale.range()[1]!;
    }
    else {
      seriesBasePosition = valueAxisScale(base);
    }
  }

  const missingPosition = missingValueMode === MISSING_VALUE_MODE_BASE ? seriesBasePosition : undefined;
  const skip = missingValueMode === MISSING_VALUE_MODE_CONNECT;

  const seriesPositions: SeriesPosition[] = [];
  let seriesPriorPositions: SeriesPosition[] | null = null;

  let categoryDefinedPositions: number[] | null = null;
  let seriesDefinedPositions: number[] | null = null;
  let seriesPriorDefinedPositions: number[] | null = null;

  let { categoryValueExtent, categoryValueOffset } = spacingInfo;
  categoryValueOffset*= -1;
  if (group !== NONE) {
    const categoryExtentAndMargins = categoryValueExtent / seriesGroupConfig!.subSlotCount!;
    categoryValueExtent = categoryExtentAndMargins * (1.0 - categoryAxisConfig.categoryPaddingFraction.inner);
    categoryValueOffset = categoryValueOffset + (seriesGroupConfig!.subSlotIndicesById![seriesConfig.id]! * categoryExtentAndMargins) + ((categoryExtentAndMargins - categoryValueExtent) / 2.0);
  }
  if (barWidthFraction !== 1) {
    const fullValueExtent = categoryValueExtent;
    categoryValueExtent = fullValueExtent * barWidthFraction;
    categoryValueOffset += (fullValueExtent - categoryValueExtent) * barAlignFraction;
  }

  // partialRangeIsMissing: a ranged category missing either value is wholly missing here, before
  // normalizePriorPositions back-fills the absent side. Stacked exempt: their min holds stack priors.
  const requireBothValues = partialRangeIsMissing && rangeProperty !== NONE && stack === NONE && min !== null;

  // on a log axis a value at or below 0 has no position: missing on its own, past the minimum end when the other end of its range has one
  const log = valueAxisConfig.scale === SCALE_LOG;
  const pastMinimumPosition = log ? getPastMinimumPosition(valueAxisScale, clipOverflow) : 0;
  const getPosition = (value: number, otherValue: number | undefined): SeriesPosition => {
    if (!log || value > 0) {
      return Math.floor(valueAxisScale(value));
    }
    return otherValue !== undefined && otherValue > 0 ? pastMinimumPosition : missingPosition;
  };

  let i, length = categoryPositions.length;
  // positions keep undefined for a missing point (values mark it NaN), and for a category with no position (NaN), whatever
  // the missingValueMode: a category value at or below 0 on a log axis, which only a custom data provider can pass
  for (i=0; i<length; i++) {
    if (Number.isNaN(categoryPositions[i])) {
      seriesPositions.push(undefined);
    }
    else if (!isMissingValue(max[i]) && (!requireBothValues || !isMissingValue(min![i]))) {
      seriesPositions.push(getPosition(max[i]!, min?.[i]));
    }
    else {
      seriesPositions.push(missingPosition);
    }
  }
  if (min !== null) {
    seriesPriorPositions = [];
    for (i=0; i<length; i++) {
      if (Number.isNaN(categoryPositions[i])) {
        seriesPriorPositions.push(undefined);
      }
      else if (!isMissingValue(min[i]) && (!requireBothValues || !isMissingValue(max[i]))) {
        seriesPriorPositions.push(getPosition(min[i]!, max[i]));
      }
      else {
        seriesPriorPositions.push(missingPosition);
      }
    }
  }

  // a stacked series' missing value sits on the top of the series below it, as an explicit 0 does, not down at the base
  if (stack !== NONE && !skip && missingValueMode === MISSING_VALUE_MODE_BASE && seriesPriorPositions !== null) {
    for (i=0; i<length; i++) {
      if (isMissingValue(max[i]) && seriesPriorPositions[i] !== undefined) {
        seriesPositions[i] = seriesPriorPositions[i];
      }
    }
  }

  if (stack === NONE || skip) {
    // back-fill either side per category value; only unstacked bar pairs get sorted (a stack top below its prior is a
    // negative segment), and a ranged line/area keeps property on the series side so its lines, labels and markers don't swap
    normalizePriorPositions(seriesPositions, seriesPriorPositions, seriesBasePosition, inverted, stack === NONE && renderer === RENDERER_BAR);
  }

  const skipCategoryIndexMap: Record<number, number> = {};
  if (skip) {
    categoryDefinedPositions = [];
    seriesDefinedPositions = [];
    if (seriesPriorPositions !== null) {
      seriesPriorDefinedPositions = [];
      let seriesPosition;
      let iSkip = 0;
      for (i = 0; i < length; i++) {
        seriesPosition = seriesPositions[i];
        if (seriesPosition !== undefined) {
          categoryDefinedPositions.push(categoryPositions[i]!);
          seriesDefinedPositions.push(seriesPosition);
          seriesPriorDefinedPositions.push(seriesPriorPositions[i] ?? seriesPosition); // pixel 0 is a valid prior; only undefined falls back
          skipCategoryIndexMap[iSkip++] = i;
        }
      }
    }
    else {
      let iSkip = 0;
      for (i = 0; i < length; i++) {
        if (seriesPositions[i] !== undefined) {
          categoryDefinedPositions.push(categoryPositions[i]!);
          seriesDefinedPositions.push(seriesPositions[i]!);
          skipCategoryIndexMap[iSkip++] = i;
        }
      }
    }
  }

  const gp = (skip ? categoryDefinedPositions : categoryPositions)!;
  const sp = (skip ? seriesDefinedPositions : seriesPositions)!;
  const spp = skip ? seriesPriorDefinedPositions : seriesPriorPositions;

  length = gp.length;
  // The d parameters in the following functions are unused, just present because that's what d3's generators expect
  const getDefined = skip ? () => true : (_d: unknown, i: number) => seriesPositions[i] !== undefined;
  const getCategoryPosition: SeriesPositionAccessor = (_d, i) => gp[i];
  const getOffsetCategoryPosition: SeriesPositionAccessor = (_d, i) => gp[i] + categoryValueOffset;
  const getSeriesPosition: SeriesPositionAccessor = (_d, i) => sp[i];

  let getCurrentSeriesPosition: SeriesPositionAccessor = skip ? getSeriesPosition : (_d, i) => sp[i] !== undefined ? sp[i] : seriesBasePosition;
  let getPriorSeriesPosition: SeriesPositionAccessor = () => seriesBasePosition;
  if (spp !== null) {
    if (stack !== NONE) {
      // using defined for stacked needs investigation
      if (skip) {
        getCurrentSeriesPosition = (_d, i) => {
          return sp[i];
        };
        getPriorSeriesPosition = (_d, i) => {
          return spp[i];
        };
      }
      else {
        getCurrentSeriesPosition = (_d, i) => {
          return sp[i] !== undefined ? sp[i] : seriesBasePosition;
        };
        getPriorSeriesPosition = (_d, i) => {
          return spp[i] !== undefined ? spp[i] : seriesBasePosition;
        }
      }
    }
    else if (rangeProperty !== NONE) {
      getCurrentSeriesPosition = (_d, i) => sp[i];
      getPriorSeriesPosition = (_d, i) => spp[i];
    }
  }
  if (base !== NONE && spp === null) {
    if (skip) {
      getCurrentSeriesPosition = (_d, i) => sp[i]! < seriesBasePosition ? sp[i] : seriesBasePosition;
      getPriorSeriesPosition = (_d, i) => sp[i]! < seriesBasePosition ? seriesBasePosition : sp[i];
    }
    else {
      getCurrentSeriesPosition = (_d, i) => sp[i] !== undefined ? (sp[i]! < seriesBasePosition ? sp[i] : seriesBasePosition) : undefined;
      getPriorSeriesPosition = (_d, i) => sp[i] !== undefined && sp[i]! < seriesBasePosition ? seriesBasePosition : sp[i];
    }
    if (inverted) {
      const temp = getCurrentSeriesPosition;
      getCurrentSeriesPosition = getPriorSeriesPosition;
      getPriorSeriesPosition = temp;
    }
  }
  const getSeriesExtent = (_d: unknown, i: number) => Math.abs(getCurrentSeriesPosition(null, i)! - getPriorSeriesPosition(null, i)!);

  return {
    length, // the generators expect an array, but we don't need one, so fake it...
    skipped: skip,
    skipCategoryIndexMap,
    getDefined,
    categoryPositions,
    categoryDefinedPositions,
    getCategoryPosition,
    getOffsetCategoryPosition,
    categoryValueExtent,
    categoryValueOffset,
    seriesPositions,
    seriesDefinedPositions,
    seriesPriorPositions,
    seriesPriorDefinedPositions,
    getSeriesPosition,
    getCurrentSeriesPosition,
    getPriorSeriesPosition,
    getSeriesExtent
  };
}
