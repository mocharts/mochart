import { getChartDataWithSeriesData, getChartDataWithData } from '../data/ChartData.js';

import { getCategoryDataWithRenderAxisDomain, getCategoryDataFromValues, getCategoryDataWithNumericValues } from '../data/CategoryData.js';

import { getMaxDomain, getSafeDomainExtent } from '../data/DomainData.js';

import { getSeriesContainerVisibleSeriesCounts, getSeriesDataWithRenderAxisDomains, getSeriesDataWithSeriesValues,
  getSeriesDataWithDomains, setMinMax, getSeriesValueExtent } from '../data/SeriesData.js';

import { createArrayFilledWithMissing, createArrayWithValueIfNotMissing, copyArrayWithValueIfNotMissing,
  areMapsEqual, setArrayValuesIfOneIsMissing,
  setArrayValuesFromSourcesIfOneIsMissing, setArrayValuesForRange, hasMissingForRange, getMaxAbsoluteValue,
  getArrayDeltas, replaceArrayMissingWithValue, isMissingValue, MISSING_VALUE } from '../utils/utils.js';

import {
  hasCategoryChanges, hasNumericValueOffsets, getNumericValuesWithoutOffsets,
  getMergedNumericValues, createCategoryOrderDeltaData, setCategoryOrderDeltaFactors, getNumericValueOffsets } from './CategoryAnimationData.js';

import { getMaxAxisDomains, getLogAxisIds, getLogDomainFloors, getScaledDomain, getScaledSafeDomainExtents, getCombinedDomainAxisIds, getCombinedAxisDomainDeltas, getCombinedCategoryDomainDelta,
  shouldCombineDomainChange, setAxisDeltaFactors, setDeltaFactor, withAxisDomainsForIds, withSeriesDomainsForAxes } from './DomainAnimationData.js';

import { keyPlain, keyRange, positionKeys, positionOrComputedKeys, valueKeys, extraAndCopyKeys } from '../data/constants.js';
import type { PositionKey } from '../data/constants.js';

import { NONE, SCALE_LOG, SCALE_ORDINAL } from '../config/core/constants.js';

import { mapMap } from '../utils/utils.js';
import type { AnimationConfig } from '../types/config.js';
import type { EnhancedMochartConfig, EnhancedSeriesConfig, EnhancedSeriesStackConfig } from '../types/enhanced.js';
import type {
  AxisDomains, ChartData, NullableDomain, NumericValues, SeriesData, SeriesDataSet, SeriesDomainObject,
  SeriesDomainObjects, SeriesValueObject, SeriesValueObjects
} from '../types/data.js';
import type {
  CategoryDeltaData, DomainDeltaMap, NumericValuesDelta, OuterChangeCounts,
  SeriesValueDelta, SeriesValueDeltaMap, ValueChangeData
} from '../types/animation.js';
import type { ExtraCopyKey, ExtraKey, PositionOrComputedKey, ValueKey } from '../data/constants.js';

type AxisExtents = Record<string, number>;
type ValueDeltaObject = Record<ValueKey, NumericValuesDelta> & { deltaPercentage: number; deltaCopied?: boolean };

// Various constants

const nullValueObject: SeriesValueObject = {
  plain: null, range: null, errorLow: null, errorHigh: null, stack: null, prior: null, marker: null, label: null, color: null, tooltip: null,
  markerCopyKey: null, labelCopyKey: null, colorCopyKey: null, tooltipCopyKey: null, min: null, max: null
};

// factories, not shared singletons: callers stamp deltaCopied and deltaFactor onto whatever these hand back
function emptyValueDelta(): NumericValuesDelta {
  return { deltaPercentage: 0, deltas: null };
}

function emptyCopiedValueDelta(): NumericValuesDelta {
  return { deltaPercentage: 0, deltaCopied: true, deltas: null };
}

function emptyNotCopiedValueDelta(): NumericValuesDelta {
  return { deltaPercentage: 0, deltaCopied: false, deltas: null };
}


export function getInitialValueChangeData(mochartConfig: EnhancedMochartConfig, newChartData: ChartData): ValueChangeData {
  const initialValues = getInitialSeriesValueObjects(mochartConfig.series, newChartData.seriesData.raw.domains,
    newChartData.seriesData.raw.values, newChartData.seriesData.raw.priorIndices, newChartData.seriesData.seriesBases);
  const initialFilteredValues = getInitialFilteredSeriesValueObjects(mochartConfig.seriesStacks,
    initialValues, newChartData.seriesData.filteredFlags);

  const startChartData = getChartDataWithSeriesData(newChartData, getSeriesDataWithSeriesValues(newChartData.seriesData, initialValues, initialFilteredValues));

  return createValueDeltaData(mochartConfig, startChartData, newChartData, newChartData, newChartData.seriesData.raw.renderAxisDomains,
    newChartData.seriesData.filtered.renderAxisDomains, newChartData.seriesData.raw.domains, null);
}

export function getFilterDeltaData(mochartConfig: EnhancedMochartConfig, oldSeriesData: SeriesData, newSeriesData: SeriesData) {
  let filtersChanged = false;
  let axisSeriesCounts = oldSeriesData.axisSeriesCounts;
  if (!areMapsEqual(oldSeriesData.filteredFlags, newSeriesData.filteredFlags)) {
    const filteredFlags = getFilteredFlagsFromValues(oldSeriesData, newSeriesData);
    filtersChanged = true;
    axisSeriesCounts = getSeriesContainerVisibleSeriesCounts(mochartConfig.valueAxes, filteredFlags);
  }
  return {
    filtersChanged,
    axisSeriesCounts
  }
}

function getFilteredFlagsFromValues(oldSeriesData: SeriesData, newSeriesData: SeriesData): Record<string, boolean> {
  const filteredFlags: Record<string, boolean> = Object.create(null);
  const oldFilteredValueObjects = oldSeriesData.filtered.values;
  const newFilteredValueObjects = newSeriesData.filtered.values;
  const seriesIds = Object.keys(oldFilteredValueObjects);
  for (const seriesId of seriesIds) {
    filteredFlags[seriesId] = (oldFilteredValueObjects[seriesId][keyPlain] === null && newFilteredValueObjects[seriesId][keyPlain] === null);
  }
  return filteredFlags;
}

export function getTransitionValueChangeData(mochartConfig: EnhancedMochartConfig, prevChartData: ChartData, newChartData: ChartData, categoryDeltaData: CategoryDeltaData): ValueChangeData {
  const { seriesData: prevSeriesData } = prevChartData;

  let startCategoryData = prevChartData.categoryData;
  let endCategoryData = startCategoryData;
  let finalCategoryData = startCategoryData;

  let categoryOrderOffsets: number[] | null = null;

  if (hasCategoryChanges(categoryDeltaData)) {
    const mergedNumericValues = getMergedNumericValues(mochartConfig.categoryAxis, startCategoryData.values.numeric, categoryDeltaData);
    let mergedCategoryData = getCategoryDataFromValues(mochartConfig.categoryAxis, categoryDeltaData.values.merged, categoryDeltaData.values.displayMerged);
    mergedCategoryData = getCategoryDataWithRenderAxisDomain(mergedCategoryData, prevChartData.categoryData.renderAxisDomain);
    startCategoryData = mergedCategoryData;
    if (mergedNumericValues !== null) {
      startCategoryData = getCategoryDataWithNumericValues(mergedCategoryData, mergedNumericValues);
    }
    endCategoryData = mergedCategoryData;
    finalCategoryData = getCategoryDataWithRenderAxisDomain(newChartData.categoryData, endCategoryData.renderAxisDomain);
  }
  else if (hasNumericValueOffsets(mochartConfig.categoryAxis, startCategoryData)) {
    endCategoryData = getCategoryDataWithNumericValues(startCategoryData, getNumericValuesWithoutOffsets(startCategoryData));
  }

  // a combined-domain category axis (e.g. a sliding window) finishes this phase on its new domain; start holds the old.
  // Not ordinal: its indices only slide with the expansion/contraction domain moves, so shrinking here would leave them off the axis and snapping later
  if (mochartConfig.categoryAxis.scale !== SCALE_ORDINAL &&
      shouldCombineDomainChange(mochartConfig.animation.categoryDomainChange, prevChartData.categoryData.renderAxisDomain, newChartData.categoryData.renderAxisDomain, mochartConfig.categoryAxis.scale === SCALE_LOG)) {
    endCategoryData = getCategoryDataWithRenderAxisDomain(endCategoryData, newChartData.categoryData.renderAxisDomain);
    finalCategoryData = getCategoryDataWithRenderAxisDomain(finalCategoryData, newChartData.categoryData.renderAxisDomain);
  }

  categoryOrderOffsets = getNumericValueOffsets(mochartConfig.categoryAxis, startCategoryData);

  const startValues: SeriesValueObjects = getSeriesValueObjectsWithChanges(prevSeriesData.raw, categoryDeltaData.indices.old, categoryDeltaData.indices.added);
  const startFilteredValues: SeriesValueObjects = getFilteredSeriesValueObjectsWithChanges(prevSeriesData.filtered, prevSeriesData.raw,
    startValues, categoryDeltaData.indices.old, categoryDeltaData.indices.added);

  // TODO - here is where the series values from the prev series data all need to be rearranged if necessary

  const endValues: SeriesValueObjects = getSeriesValueObjectsWithChanges(newChartData.seriesData.raw, categoryDeltaData.indices.new, categoryDeltaData.indices.removed);
  const endFilteredValues: SeriesValueObjects = getFilteredSeriesValueObjectsWithChanges(newChartData.seriesData.filtered, newChartData.seriesData.raw,
    endValues, categoryDeltaData.indices.new, categoryDeltaData.indices.removed);
  finalCategoryData = getCategoryDataWithNumericValues(finalCategoryData, categoryDeltaData.indices.new);

  const startSeriesData = getSeriesDataWithSeriesValues(prevSeriesData, startValues, startFilteredValues);

  // combined-domain axes finish this phase on their new domains; union axes hold the old until contraction
  const combinedAxisIds = getCombinedDomainAxisIds(mochartConfig.animation.valueDomainChange, mochartConfig.valueAxes, prevSeriesData.raw.renderAxisDomains, prevSeriesData.filtered.renderAxisDomains,
    newChartData.seriesData.raw.renderAxisDomains, newChartData.seriesData.filtered.renderAxisDomains);
  const endRawRenderAxisDomains = withAxisDomainsForIds(prevSeriesData.raw.renderAxisDomains, newChartData.seriesData.raw.renderAxisDomains, combinedAxisIds);
  const endFilteredRenderAxisDomains = withAxisDomainsForIds(prevSeriesData.filtered.renderAxisDomains, newChartData.seriesData.filtered.renderAxisDomains, combinedAxisIds);
  const endRawSeriesDomains = withSeriesDomainsForAxes(prevSeriesData.raw.domains, newChartData.seriesData.raw.domains, mochartConfig.series, combinedAxisIds);
  const endFilteredSeriesDomains = withSeriesDomainsForAxes(prevSeriesData.filtered.domains, newChartData.seriesData.filtered.domains, mochartConfig.series, combinedAxisIds);

  let endSeriesData = getSeriesDataWithSeriesValues(prevSeriesData, endValues, endFilteredValues);
  let finalSeriesData = getSeriesDataWithRenderAxisDomains(newChartData.seriesData, endRawRenderAxisDomains, endFilteredRenderAxisDomains);
  finalSeriesData = getSeriesDataWithDomains(finalSeriesData, endRawSeriesDomains, endFilteredSeriesDomains);
  if (combinedAxisIds.length > 0) {
    endSeriesData = getSeriesDataWithRenderAxisDomains(endSeriesData, endRawRenderAxisDomains, endFilteredRenderAxisDomains);
    endSeriesData = getSeriesDataWithDomains(endSeriesData, endRawSeriesDomains, endFilteredSeriesDomains);
  }

  setLogAxisMissingValues(mochartConfig.series, [startSeriesData, endSeriesData]);
  setAllBaseValuesForOuterChanges(mochartConfig.animation, mochartConfig.series, startSeriesData, endSeriesData,
    prevSeriesData, newChartData.seriesData, categoryDeltaData.outerCounts);
  // in logs on a log category axis, so a filled-in point sits on the straight line between its neighbours there too
  const categoryCoordinates = mochartConfig.categoryAxis.scale === SCALE_LOG ? endCategoryData.values.numeric.map(value => Math.log10(value)) : endCategoryData.values.numeric;
  setAllBaseValuesForChanges(mochartConfig.series, startSeriesData, endSeriesData, categoryCoordinates);

  enhanceValueObjects(startSeriesData.filtered.values);
  enhanceValueObjects(endSeriesData.filtered.values);

  return createValueDeltaData(mochartConfig, getChartDataWithData(prevChartData, startCategoryData, startSeriesData),
    getChartDataWithData(prevChartData, endCategoryData, endSeriesData),
    getChartDataWithData(newChartData, finalCategoryData, finalSeriesData), startSeriesData.raw.renderAxisDomains, startSeriesData.filtered.renderAxisDomains, startSeriesData.raw.domains, categoryOrderOffsets);
}

/**
 * A plain value at or below 0 on a log axis is drawn as a missing value (a range's end is drawn past the minimum end
 * instead), so it animates as one: marked missing in the tween's start and end values, it takes the fill a null takes,
 * from the base or its neighbours. The final frame keeps the real value.
 */
function setLogAxisMissingValues(seriesConfigs: EnhancedSeriesConfig[], seriesDataSets: SeriesData[]): void {
  for (const seriesConfig of seriesConfigs) {
    // a span series has no value axis, and its 0 means off, not a value the log axis can't draw
    if (seriesConfig.valueAxisConfig?.scale !== SCALE_LOG) {
      continue;
    }
    for (const seriesData of seriesDataSets) {
      for (const valueObject of [seriesData.raw.values[seriesConfig.id], seriesData.filtered.values[seriesConfig.id]]) {
        const { plain, range } = valueObject;
        if (plain === null || range !== null) {
          continue;
        }
        for (let i = 0; i < plain.length; i++) {
          if (plain[i]! <= 0) {
            plain[i] = MISSING_VALUE;
          }
        }
      }
    }
  }
}

export function enhanceValueObjects(valueObjects: SeriesValueObjects): void {
  const seriesIds = Object.keys(valueObjects);
  for (const seriesId of seriesIds) {
    enhanceValueObject(valueObjects[seriesId]);
  }
}

function enhanceValueObject(valueObject: SeriesValueObject): void {
  if (valueObject.stack !== null) {
    valueObject.max = valueObject.stack;
    valueObject.min = valueObject.prior;
  }
  else {
    valueObject.max = valueObject.plain;
    valueObject.min = valueObject.range;
  }
}

// getValueDeltaData functions

function getInitialSeriesValueObjects(seriesConfigs: EnhancedSeriesConfig[], seriesDomains: SeriesDomainObjects, rawSeriesValueObjects: SeriesValueObjects, _seriesPriorIndices: number[] | undefined, seriesBases: Record<string, number | null>): SeriesValueObjects {
  const valueObjects = mapMap(rawSeriesValueObjects, () => ({} as SeriesValueObject));
  for (const positionOrComputedKey of positionOrComputedKeys) {
    setInitialSeriesValues(valueObjects, seriesConfigs, rawSeriesValueObjects, positionOrComputedKey, seriesBases);
  }
  setAllInitialExtraSeriesValues(valueObjects, seriesConfigs, seriesDomains, rawSeriesValueObjects, seriesBases);
  setMinMax(valueObjects);

  return valueObjects;
}

function setInitialSeriesValues(valueObjects: SeriesValueObjects, seriesConfigs: EnhancedSeriesConfig[], rawValueObjects: SeriesValueObjects, valueKey: PositionOrComputedKey, seriesBases: Record<string, number | null>): void {
  for (const seriesConfig of seriesConfigs) {
    const { id } = seriesConfig;
    if (rawValueObjects[id][valueKey] !== null) {
      valueObjects[id][valueKey] = createArrayWithValueIfNotMissing(rawValueObjects[id][valueKey]!, seriesBases[id] ?? MISSING_VALUE);
    }
    else {
      valueObjects[id][valueKey] = null;
    }
  }
}

function setAllInitialExtraSeriesValues(seriesValueObjects: SeriesValueObjects, seriesConfigs: EnhancedSeriesConfig[], seriesDomains: SeriesDomainObjects, rawSeriesValueObjects: SeriesValueObjects, seriesBases: Record<string, number | null>): void {
  let valueObject, rawValueObject;
  for (const seriesConfig of seriesConfigs) {
    const { id } = seriesConfig;
    valueObject = seriesValueObjects[id];
    rawValueObject = rawSeriesValueObjects[id];
    setInitialExtraSeriesValues(valueObject, rawValueObject, 'marker', 'markerCopyKey', seriesDomains[id].marker[0] ?? MISSING_VALUE);
    setInitialExtraSeriesValues(valueObject, rawValueObject, 'color', 'colorCopyKey', seriesDomains[id].color[0] ?? MISSING_VALUE);
    setInitialExtraSeriesValues(valueObject, rawValueObject, 'label', 'labelCopyKey', seriesBases[id] ?? MISSING_VALUE);
    setInitialExtraSeriesValues(valueObject, rawValueObject, 'tooltip', 'tooltipCopyKey', seriesDomains[id].tooltip[0] ?? MISSING_VALUE);
  }
}

function setInitialExtraSeriesValues(valueObject: SeriesValueObject, rawValueObject: SeriesValueObject, valueKey: ExtraKey, valueCopyKey: ExtraCopyKey, baseValue: number): void {
  if (rawValueObject[valueKey] !== null) {
    if (rawValueObject[valueCopyKey] !== null) {
      valueObject[valueKey] = valueObject[rawValueObject[valueCopyKey]! as ValueKey] as NumericValues | null;
      valueObject[valueCopyKey] = rawValueObject[valueCopyKey];
    }
    else {
      valueObject[valueKey] = createArrayWithValueIfNotMissing(rawValueObject[valueKey], baseValue);
      valueObject[valueCopyKey] = null;
    }
  }
  else {
    valueObject[valueKey] = null;
    valueObject[valueCopyKey] = null;
  }
}

function getInitialFilteredSeriesValueObjects(seriesStackConfigs: EnhancedSeriesStackConfig[], initialValueObjects: SeriesValueObjects, seriesFilteredFlags: Record<string, boolean>): SeriesValueObjects {
  // copy objects (inner arrays stay shared for identity checks): the stack/prior/
  // min/max writes below must not leak into the raw side
  const valueObjects = mapMap(initialValueObjects, valueObject => ({ ...valueObject }));
  const seriesIds = Object.keys(initialValueObjects);
  for (const seriesId of seriesIds) {
    if (seriesFilteredFlags[seriesId] === true) {
      valueObjects[seriesId] = { ...nullValueObject };
    }
  }
  setInitialStackAndPriorSeriesValues(seriesStackConfigs, valueObjects);
  setMinMax(valueObjects);
  return valueObjects;
}

function setInitialStackAndPriorSeriesValues(seriesStackConfigs: EnhancedSeriesStackConfig[], initialFilteredValueObjects: SeriesValueObjects): void {
  for (const seriesStackConfig of seriesStackConfigs) {
    let filteredSeriesFound = false;
    let valueObject: SeriesValueObject, stackValues: NumericValues | null, priorValues: NumericValues | null = null;
    const stackedSeriesConfigs = seriesStackConfig.seriesConfigs!;
    for (const seriesConfig of stackedSeriesConfigs) {
      valueObject = initialFilteredValueObjects[seriesConfig.id];
      stackValues = valueObject.stack;
      if (stackValues === null) {
        filteredSeriesFound = true;
        valueObject.prior = priorValues;
      }
      else {
        if (filteredSeriesFound) {
          stackValues = stackValues.slice();
          valueObject.stack = stackValues;
          valueObject.prior = priorValues;
        }
        priorValues = stackValues;
      }
    }
  }
}

function getSeriesValueObjectsWithChanges(valueHolder: SeriesDataSet, baseIndices: number[], changedIndices: number[]): SeriesValueObjects {
  const valueObjects = mapMap(valueHolder.values, () => ({} as SeriesValueObject));
  for (const key of positionOrComputedKeys) {
    setAllSeriesValuesWithChanges(valueObjects, valueHolder.values, key, baseIndices, changedIndices);
  }
  setAllExtraSeriesValuesWithChanges(valueObjects, valueHolder.values, baseIndices, changedIndices);
  setMinMax(valueObjects);
  return valueObjects;
}

function setAllExtraSeriesValuesWithChanges(targetValueObjects: SeriesValueObjects, valueObjects: SeriesValueObjects, baseIndices: number[], changedIndices: number[]): void {
  const seriesIds = Object.keys(valueObjects);
  let targetValueObject, valueObject;
  for (const seriesId of seriesIds) {
    targetValueObject = targetValueObjects[seriesId];
    valueObject = valueObjects[seriesId];
    for (const { extraKey, copyKey } of extraAndCopyKeys) {
      setExtraSeriesValuesWithChanges(targetValueObject, valueObject, extraKey, copyKey, baseIndices, changedIndices);
    }
  }
}

function setExtraSeriesValuesWithChanges(targetValueObject: SeriesValueObject, valueObject: SeriesValueObject, valueKey: ExtraKey, valueCopyKey: ExtraCopyKey, baseIndices: number[], changedIndices: number[]): void {
  if (valueObject[valueKey] !== null) {
    if (valueObject[valueCopyKey] !== null) {
      targetValueObject[valueKey] = targetValueObject[valueObject[valueCopyKey]! as ValueKey] as NumericValues | null;
      targetValueObject[valueCopyKey] = valueObject[valueCopyKey];
    }
    else {
      targetValueObject[valueKey] = getSeriesValuesWithChanges(valueObject[valueKey], baseIndices, changedIndices);
      targetValueObject[valueCopyKey] = null;
    }
  }
  else {
    targetValueObject[valueKey] = null;
    targetValueObject[valueCopyKey] = null;
  }
}

function getFilteredSeriesValueObjectsWithChanges(filteredValueHolder: SeriesDataSet, valueHolder: SeriesDataSet, valueObjectsWithChanges: SeriesValueObjects, baseIndices: number[], changedIndices: number[]): SeriesValueObjects {
  const valueObjects = mapMap(filteredValueHolder.values, () => ({} as SeriesValueObject));
  for (const key of positionOrComputedKeys) {
    setAllFilteredSeriesValuesWithChanges(valueObjects, filteredValueHolder.values, valueHolder.values, valueObjectsWithChanges, key, baseIndices, changedIndices);
  }
  setAllFilteredExtraSeriesValuesWithChanges(valueObjects, filteredValueHolder.values, valueHolder.values, valueObjectsWithChanges, baseIndices, changedIndices);
  setMinMax(valueObjects);
  return valueObjects;
}

function setAllFilteredExtraSeriesValuesWithChanges(targetValueObjects: SeriesValueObjects, filteredValueObjects: SeriesValueObjects, rawValueObjects: SeriesValueObjects, valueObjectsWithChanges: SeriesValueObjects, baseIndices: number[], changedIndices: number[]): void {
  const seriesIds = Object.keys(rawValueObjects);
  let targetValueObject, filteredValueObject, rawValueObject, valueObjectWithChanges;
  for (const seriesId of seriesIds) {
    targetValueObject = targetValueObjects[seriesId];
    filteredValueObject = filteredValueObjects[seriesId];
    rawValueObject = rawValueObjects[seriesId];
    valueObjectWithChanges = valueObjectsWithChanges[seriesId];
    for (const { extraKey, copyKey } of extraAndCopyKeys) {
      setFilteredExtraSeriesValuesWithChanges(targetValueObject, filteredValueObject, rawValueObject, valueObjectWithChanges,
        extraKey, copyKey, baseIndices, changedIndices);
    }
  }
}

function setFilteredExtraSeriesValuesWithChanges(targetValueObject: SeriesValueObject, filteredValueObject: SeriesValueObject, rawValueObject: SeriesValueObject, valueObjectWithChanges: SeriesValueObject, valueKey: ExtraKey, valueCopyKey: ExtraCopyKey, baseIndices: number[], changedIndices: number[]): void {
  if (filteredValueObject[valueKey] === rawValueObject[valueKey]) {
    targetValueObject[valueKey] = valueObjectWithChanges[valueKey];
  }
  else if (filteredValueObject[valueKey] !== null) {
    if (filteredValueObject[valueCopyKey] !== null) {
      targetValueObject[valueKey] = targetValueObject[filteredValueObject[valueCopyKey]! as ValueKey] as NumericValues | null;
    }
    else {
      targetValueObject[valueKey] = getSeriesValuesWithChanges(filteredValueObject[valueKey], baseIndices, changedIndices);
    }
  }
  else {
    targetValueObject[valueKey] = null;
  }
  targetValueObject[valueCopyKey] = filteredValueObject[valueCopyKey];
}

function setAllSeriesValuesWithChanges(targetValueObjects: SeriesValueObjects, valueObjects: SeriesValueObjects, valueKey: PositionOrComputedKey, baseIndices: number[], changedIndices: number[]): void {
  const seriesIds = Object.keys(valueObjects);
  for (const seriesId of seriesIds) {
    targetValueObjects[seriesId][valueKey] = getSeriesValuesWithChanges(valueObjects[seriesId][valueKey], baseIndices, changedIndices);
  }
}

function setAllFilteredSeriesValuesWithChanges(targetValueObjects: SeriesValueObjects, filteredValueObjects: SeriesValueObjects, valueObjects: SeriesValueObjects, valueObjectsWithChanges: SeriesValueObjects, valueKey: PositionOrComputedKey, baseIndices: number[], changedIndices: number[]): void {
  const seriesIds = Object.keys(valueObjects);
  for (const seriesId of seriesIds) {
    if (filteredValueObjects[seriesId][valueKey] === valueObjects[seriesId][valueKey]) {
      targetValueObjects[seriesId][valueKey] = valueObjectsWithChanges[seriesId][valueKey];
    }
    else {
      targetValueObjects[seriesId][valueKey] = getSeriesValuesWithChanges(filteredValueObjects[seriesId][valueKey], baseIndices, changedIndices);
    }
  }
}

function getSeriesValuesWithChanges(values: NumericValues | null, baseIndices: number[], changedIndices: number[]): NumericValues | null {
  if (values === null) {
    return null;
  }
  else {
    const changedCount = changedIndices.length;
    const baseCount = baseIndices.length;
    let i;
    const seriesValues: NumericValues = createArrayFilledWithMissing(baseCount + changedCount);
    for (i = 0; i < baseCount; i++) {
      seriesValues[baseIndices[i]] = values[i];
    }
    return seriesValues;
  }
}

// An unstacked ranged series whose value or range goes missing on one side
// collapses onto the other end of its span rather than sweeping to the base,
// so a candlestick body closes onto its open instead of the bottom of the axis.
function getRangeFallbackKey(seriesConfig: EnhancedSeriesConfig, valueKey: PositionKey): PositionKey | null {
  if (seriesConfig.rangeProperty === NONE || seriesConfig.stack !== NONE) {
    return null;
  }
  return valueKey === keyPlain ? keyRange : valueKey === keyRange ? keyPlain : null;
}

function setBasePositionValuesForChanges(seriesConfig: EnhancedSeriesConfig, startValueObject: SeriesValueObject, endValueObject: SeriesValueObject, seriesBase: number, onlyDifferentReferences: boolean, startRawValueObject: SeriesValueObject, endRawValueObject: SeriesValueObject): void {
  // Read the fallbacks before any key is filled, so a wholly missing category still falls back to the base.
  const startFallbacks: Partial<Record<PositionKey, NumericValues | null>> = {};
  const endFallbacks: Partial<Record<PositionKey, NumericValues | null>> = {};
  for (const key of positionKeys) {
    const fallbackKey = getRangeFallbackKey(seriesConfig, key);
    startFallbacks[key] = fallbackKey === null ? null : startValueObject[fallbackKey]?.slice() ?? null;
    endFallbacks[key] = fallbackKey === null ? null : endValueObject[fallbackKey]?.slice() ?? null;
  }
  for (const key of positionKeys) {
    if (!onlyDifferentReferences || areValueReferencesDifferent(startValueObject, endValueObject, startRawValueObject, endRawValueObject, key)) {
      setBaseValuesForChanges(startValueObject, endValueObject, key, seriesBase, startFallbacks[key] ?? null, endFallbacks[key] ?? null);
    }
  }
}

// A point that enters or leaves animates from or onto its neighbours: between the nearest
// present values on each side, weighted by category position (between their logs on a log
// value axis, where that is the straight line), or onto the one neighbour a leading or
// trailing point has, so a line or area never spikes to the base.
function fillFromNeighbours(values: NumericValues, otherValues: NumericValues, coordinates: readonly number[], log: boolean): void {
  const source = values.slice();
  const count = values.length;
  for (let i = 0; i < count; i++) {
    if (!isMissingValue(source[i]) || isMissingValue(otherValues[i])) {
      continue;
    }
    let left = i - 1;
    while (left >= 0 && isMissingValue(source[left])) {
      left--;
    }
    let right = i + 1;
    while (right < count && isMissingValue(source[right])) {
      right++;
    }
    if (left < 0 && right >= count) {
      continue;
    }
    if (left < 0) {
      values[i] = source[right]!;
    }
    else if (right >= count) {
      values[i] = source[left]!;
    }
    else {
      const span = coordinates[right]! - coordinates[left]!;
      const fraction = span === 0 ? 0.5 : (coordinates[i]! - coordinates[left]!) / span;
      const leftValue = source[left]!;
      const rightValue = source[right]!;
      values[i] = log && leftValue > 0 && rightValue > 0
        ? 10 ** (Math.log10(leftValue) + fraction * (Math.log10(rightValue) - Math.log10(leftValue)))
        : leftValue + fraction * (rightValue - leftValue);
    }
  }
}

function setAdjacentValuesForChanges(startValueObject: SeriesValueObject, endValueObject: SeriesValueObject, coordinates: readonly number[], onlyDifferentReferences: boolean, startRawValueObject: SeriesValueObject, endRawValueObject: SeriesValueObject, log: boolean): void {
  for (const key of positionOrComputedKeys) {
    const startValues = startValueObject[key];
    const endValues = endValueObject[key];
    if (startValues === null || endValues === null || startValues === endValues) {
      continue;
    }
    if (onlyDifferentReferences && !areValueReferencesDifferent(startValueObject, endValueObject, startRawValueObject, endRawValueObject, key)) {
      continue;
    }
    fillFromNeighbours(startValues, endValues, coordinates, log);
    fillFromNeighbours(endValues, startValues, coordinates, log);
  }
}

function setAllBaseValuesForChanges(seriesConfigs: EnhancedSeriesConfig[], startSeriesData: SeriesData, endSeriesData: SeriesData, categoryCoordinates: readonly number[]): void {
  for (const seriesConfig of seriesConfigs) {
    const { id } = seriesConfig;
    const seriesBase = startSeriesData.seriesBases[id] ?? MISSING_VALUE;
    const startValueObject = startSeriesData.raw.values[id];
    const endValueObject = endSeriesData.raw.values[id];
    const startFilteredValueObject = startSeriesData.filtered.values[id];
    const endFilteredValueObject = endSeriesData.filtered.values[id];

    if (seriesConfig.animateBaseFromAdjacent) {
      const log = seriesConfig.valueAxisConfig?.scale === SCALE_LOG;
      setAdjacentValuesForChanges(startValueObject, endValueObject, categoryCoordinates, false, startValueObject, endValueObject, log);
      setAdjacentValuesForChanges(startFilteredValueObject, endFilteredValueObject, categoryCoordinates, true, startValueObject, endValueObject, log);
    }

    setBasePositionValuesForChanges(seriesConfig, startValueObject, endValueObject, seriesBase, false, startValueObject, endValueObject);

    const startRawSeriesDomainObject = startSeriesData.raw.domains[id];

    for (const { extraKey, copyKey } of extraAndCopyKeys) {
      setBaseExtraValuesForChanges(startValueObject, endValueObject, extraKey, copyKey, seriesBase, startRawSeriesDomainObject, extraKey !== 'label');
    }
    setStackBaseValuesForChanges(startValueObject, endValueObject);

    setBasePositionValuesForChanges(seriesConfig, startFilteredValueObject, endFilteredValueObject, seriesBase, true, startValueObject, endValueObject);
    for (const { extraKey, copyKey } of extraAndCopyKeys) {
      if (areValueReferencesDifferent(startFilteredValueObject, endFilteredValueObject, startValueObject, endValueObject, extraKey)) {
        setBaseExtraValuesForChanges(startFilteredValueObject, endFilteredValueObject, extraKey, copyKey, seriesBase, startRawSeriesDomainObject, extraKey !== 'label');
      }
    }
    if (areValueReferencesDifferent(startFilteredValueObject, endFilteredValueObject, startValueObject, endValueObject, 'stack')) {
      setStackBaseValuesForChanges(startFilteredValueObject, endFilteredValueObject);
    }
  };
}

function setBaseExtraValuesForChanges(startValueObject: SeriesValueObject, endValueObject: SeriesValueObject, valueKey: ExtraKey, valueCopyKey: ExtraCopyKey, seriesBase: number, seriesDomainObject: SeriesDomainObject, useSeriesDomain: boolean): void {
  if (typeof startValueObject[valueCopyKey] === 'string') {
    startValueObject[valueKey] = startValueObject[startValueObject[valueCopyKey]! as ValueKey] as NumericValues | null;
    endValueObject[valueKey] = endValueObject[startValueObject[valueCopyKey]! as ValueKey] as NumericValues | null;
  }
  else {
    let valueBase: number = seriesBase;
    if (useSeriesDomain) {
      valueBase = seriesDomainObject[valueKey][0] ?? MISSING_VALUE;
    }
    setBaseValuesForChanges(startValueObject, endValueObject, valueKey, valueBase);
  }
}

function setBaseValuesForChanges(startValueObject: SeriesValueObject, endValueObject: SeriesValueObject, valueKey: ValueKey, seriesBase: number,
  startFallback: NumericValues | null = null, endFallback: NumericValues | null = null): void {
  const startValues = startValueObject[valueKey];
  const endValues = endValueObject[valueKey];
  if (startValues !== endValues) { // not both null
    if (startValues === null) {
      startValueObject[valueKey] = createArrayWithValueIfNotMissing(endValues!, seriesBase);
    }
    else if (endValues === null) {
      endValueObject[valueKey] = createArrayWithValueIfNotMissing(startValues, seriesBase);
    }
    else {
      setArrayValuesIfOneIsMissing(startValues, endValues, seriesBase, startFallback, endFallback);
    }
  }
}

function setStackBaseValuesForChanges(startValueObject: SeriesValueObject, endValueObject: SeriesValueObject): void {
  let startStackValues = startValueObject.stack;
  const startPriorValues = startValueObject.prior;
  let endStackValues = endValueObject.stack;
  const endPriorValues = endValueObject.prior;

  if (startStackValues !== endStackValues) { // not both null
    if (startPriorValues !== null) {
      replaceArrayMissingWithValue(startPriorValues, 0);
    }
    if (endPriorValues !== null) {
      replaceArrayMissingWithValue(endPriorValues, 0);
    }
    if (startStackValues === null) {
      startValueObject.stack = startStackValues = copyArrayWithValueIfNotMissing(startPriorValues!, endStackValues!);
    }
    else if (endStackValues === null) {
      endValueObject.stack = endStackValues = copyArrayWithValueIfNotMissing(endPriorValues!, startStackValues);
    }
    setArrayValuesFromSourcesIfOneIsMissing(startStackValues!, endStackValues!, startPriorValues!, endPriorValues!);
  }
}

function setAllBaseValuesForOuterChanges(_animationConfig: AnimationConfig, seriesConfigs: EnhancedSeriesConfig[], startSeriesData: SeriesData, endSeriesData: SeriesData, oldSeriesData: SeriesData, newSeriesData: SeriesData, outerCounts: { added: OuterChangeCounts; removed: OuterChangeCounts }): void {
  for (const seriesConfig of seriesConfigs) {
    const { id } = seriesConfig;
    if (seriesConfig.animateBaseFromAdjacent) {
      const startValueObject = startSeriesData.raw.values[id];
      const endValueObject = endSeriesData.raw.values[id];
      const oldValueObject = oldSeriesData.raw.values[id];
      const newValueObject = newSeriesData.raw.values[id];

      // stacked series render from stack/prior, so those edges follow the adjacent category too
      for (const key of positionOrComputedKeys) {
        setBaseValuesForOuterChanges(startValueObject, endValueObject, oldValueObject, newValueObject, key, outerCounts);
      }

      const startFilteredValueObject = startSeriesData.filtered.values[id];
      const endFilteredValueObject = endSeriesData.filtered.values[id];
      const oldFilteredValueObject = oldSeriesData.filtered.values[id];
      const newFilteredValueObject = newSeriesData.filtered.values[id];

      for (const key of positionOrComputedKeys) {
        if (areValueReferencesDifferent(startFilteredValueObject, endFilteredValueObject, startValueObject, endValueObject, key)) {
          setBaseValuesForOuterChanges(startFilteredValueObject, endFilteredValueObject,
            oldFilteredValueObject, newFilteredValueObject, key, outerCounts);
        }
      }
    }
  };
}

function setBaseValuesForOuterChanges(startValueObject: SeriesValueObject, endValueObject: SeriesValueObject, oldValueObject: SeriesValueObject, newValueObject: SeriesValueObject, valueKey: PositionOrComputedKey, outerCounts: { added: OuterChangeCounts; removed: OuterChangeCounts }): void {
  setBaseValuesForOuterChange(startValueObject[valueKey], oldValueObject[valueKey], newValueObject[valueKey], outerCounts.added);
  setBaseValuesForOuterChange(endValueObject[valueKey], newValueObject[valueKey], oldValueObject[valueKey], outerCounts.removed);
}

function setBaseValuesForOuterChange(targetValues: NumericValues | null, sourceValues: NumericValues | null, changedValues: NumericValues | null, outerCountChanges: OuterChangeCounts): void {
  if (targetValues !== null && sourceValues !== null && changedValues !== null && sourceValues.length > 0) {
    if (outerCountChanges.before > 0 && !isMissingValue(sourceValues[0]) && !hasMissingForRange(changedValues, 0, outerCountChanges.before)) {
      setArrayValuesForRange(targetValues, 0, outerCountChanges.before, sourceValues[0]);
    }
    // the changed side's trailing values sit at the end of its own array, which is shorter than the merged target when both sides changed
    if (outerCountChanges.after > 0 && !isMissingValue(sourceValues[sourceValues.length - 1]) && !hasMissingForRange(changedValues, changedValues.length - outerCountChanges.after, changedValues.length)) {
      setArrayValuesForRange(targetValues, targetValues.length - outerCountChanges.after, targetValues.length, sourceValues[sourceValues.length-1]);
    }
  }
}

function createValueDeltaData(mochartConfig: EnhancedMochartConfig, startChartData: ChartData, endChartData: ChartData, finalChartData: ChartData, rawValueAxisDomains: AxisDomains, filteredValueAxisDomains: AxisDomains, rawSeriesDomains: SeriesDomainObjects, ordinalCategoryOrderOffets: number[] | null): ValueChangeData {
  // safe extents over the union of the phase endpoints, so a value and its combined domain share the same pacing basis and a collapsed/inverted domain cannot zero every value delta
  // in logs on a log axis, where its domain and values move
  const logAxisIds = getLogAxisIds(mochartConfig.valueAxes);
  const rawUnionDomains = getMaxAxisDomains(rawValueAxisDomains, endChartData.seriesData.raw.renderAxisDomains);
  const filteredUnionDomains = getMaxAxisDomains(filteredValueAxisDomains, endChartData.seriesData.filtered.renderAxisDomains);
  const rawValueAxisExtents = getScaledSafeDomainExtents(rawUnionDomains, logAxisIds);
  const filteredValueAxisExtents = getScaledSafeDomainExtents(filteredUnionDomains, logAxisIds);
  const rawLogFloors = getLogDomainFloors(rawUnionDomains, logAxisIds, rawValueAxisExtents);
  const filteredLogFloors = getLogDomainFloors(filteredUnionDomains, logAxisIds, filteredValueAxisExtents);
  const valueDeltaData = createRawValueDeltaData(mochartConfig, startChartData.seriesData.raw.values,
    endChartData.seriesData.raw.values, rawValueAxisExtents, rawSeriesDomains, rawLogFloors);
  const filteredValueDeltaData = createFilteredValueDeltaData(mochartConfig,
    startChartData.seriesData.filtered.values, endChartData.seriesData.filtered.values,
    startChartData.seriesData.raw.values, endChartData.seriesData.raw.values, valueDeltaData, filteredValueAxisExtents, rawSeriesDomains, filteredLogFloors);
  adjustDeltaPercentagesForStackedCategories(mochartConfig.seriesStacks, [valueDeltaData, filteredValueDeltaData]);

  const categoryOrderDeltaData = createCategoryOrderDeltaData(mochartConfig, startChartData, endChartData, ordinalCategoryOrderOffets);

  // non-zero only for combined-domain axes: the value phase moves their render domains directly
  const rawDomainDeltaData = getCombinedAxisDomainDeltas(startChartData.seriesData.raw.renderAxisDomains,
    endChartData.seriesData.raw.renderAxisDomains, rawValueAxisExtents, logAxisIds);
  const filteredDomainDeltaData = getCombinedAxisDomainDeltas(startChartData.seriesData.filtered.renderAxisDomains,
    endChartData.seriesData.filtered.renderAxisDomains, filteredValueAxisExtents, logAxisIds);
  const categoryLog = mochartConfig.categoryAxis.scale === SCALE_LOG;
  const categoryDomainExtent = getSafeDomainExtent(getScaledDomain(getMaxDomain(startChartData.categoryData.renderAxisDomain,
    endChartData.categoryData.renderAxisDomain), categoryLog) as NullableDomain);
  const categoryDomainDeltaData = getCombinedCategoryDomainDelta(startChartData.categoryData.renderAxisDomain,
    endChartData.categoryData.renderAxisDomain, categoryDomainExtent, categoryLog);

  adjustDeltaPercentagesForCombinedDomainAxes(mochartConfig.series, [valueDeltaData, filteredValueDeltaData], [rawDomainDeltaData, filteredDomainDeltaData]);

  const deltaPercentage = Math.max(valueDeltaData.deltaPercentage, filteredValueDeltaData.deltaPercentage, categoryOrderDeltaData.deltaPercentage,
    rawDomainDeltaData.deltaPercentage, filteredDomainDeltaData.deltaPercentage, categoryDomainDeltaData.deltaPercentage);
  setValueDeltaFactors(valueDeltaData, deltaPercentage);
  setValueDeltaFactors(filteredValueDeltaData, deltaPercentage);
  setCategoryOrderDeltaFactors(categoryOrderDeltaData, deltaPercentage);
  setAxisDeltaFactors(rawDomainDeltaData, deltaPercentage);
  setAxisDeltaFactors(filteredDomainDeltaData, deltaPercentage);
  setDeltaFactor(categoryDomainDeltaData, deltaPercentage);

  return {
    start: startChartData,
    deltaPercentage,
    deltas: {
      categoryOrder: categoryOrderDeltaData,
      raw: valueDeltaData,
      filtered: filteredValueDeltaData,
      domain: { category: categoryDomainDeltaData, raw: rawDomainDeltaData, filtered: filteredDomainDeltaData }
    },
    end: endChartData,
    final: finalChartData
  };
}

function createRawValueDeltaData(mochartConfig: EnhancedMochartConfig, startValueObjects: SeriesValueObjects, endValueObjects: SeriesValueObjects, valueAxisExtents: AxisExtents, seriesDomains: SeriesDomainObjects, logFloors: Record<string, number>): SeriesValueDeltaMap {
  let deltaPercentage = 0;
  const deltas: Record<string, ValueDeltaObject> = Object.create(null);
  let deltaObject: ValueDeltaObject;

  const seriesConfigs = mochartConfig.series;
  for (const seriesConfig of seriesConfigs) {
    const { id, valueAxisConfig } = seriesConfig;
    deltaObject = createRawValueDeltaDataObject(startValueObjects[id], endValueObjects[id],
      getSeriesValueExtent(seriesConfig, valueAxisExtents), seriesDomains[id]!, (valueAxisConfig && logFloors[valueAxisConfig.id]) ?? null);
    deltaPercentage = Math.max(deltaPercentage, deltaObject.deltaPercentage);
    deltas[id] = deltaObject;
  }

  adjustDeltaPercentagesForRangedSeries(seriesConfigs, deltas);
  adjustDeltaPercentagesForErrorBarSeries(seriesConfigs, deltas);
  adjustDeltaPercentagesForFollowerCategories(seriesConfigs, deltas);

  return {
    deltaPercentage,
    deltas
  };
}

// A ranged series (rangeProperty, unstacked) draws one shape between plain and range, so the
// two keys share a duration (like stacks do). Otherwise the nearer edge arrives first.
function adjustDeltaPercentagesForRangedSeries(seriesConfigs: EnhancedSeriesConfig[], deltaObjects: Record<string, ValueDeltaObject>): void {
  for (const seriesConfig of seriesConfigs) {
    if (seriesConfig.rangeProperty !== NONE && seriesConfig.stack === NONE) {
      const deltaObject = deltaObjects[seriesConfig.id];
      const plainDelta = deltaObject.plain;
      const rangeDelta = deltaObject.range;
      // zero-delta and copied entries are shared constants, never mutated
      if (plainDelta.deltaPercentage !== 0 && rangeDelta.deltaPercentage !== 0 &&
        plainDelta.deltaCopied !== true && rangeDelta.deltaCopied !== true) {
        const maxDeltaPercentage = Math.max(plainDelta.deltaPercentage, rangeDelta.deltaPercentage);
        plainDelta.deltaPercentage = maxDeltaPercentage;
        rangeDelta.deltaPercentage = maxDeltaPercentage;
      }
    }
  }
}

// An error-bar series anchors its whisker to the plain/range shape, so all animated keys share
// a duration. Otherwise the bar slides out from under its whisker mid-tween.
function adjustDeltaPercentagesForErrorBarSeries(seriesConfigs: EnhancedSeriesConfig[], deltaObjects: Record<string, ValueDeltaObject>): void {
  const syncKeys = ['plain', 'range', 'errorLow', 'errorHigh'] as const;
  for (const seriesConfig of seriesConfigs) {
    if ((seriesConfig.errorLowProperty !== NONE || seriesConfig.errorHighProperty !== NONE) && seriesConfig.stack === NONE) {
      const deltaObject = deltaObjects[seriesConfig.id];
      let maxDeltaPercentage = 0;
      for (const key of syncKeys) {
        const delta = deltaObject[key];
        if (delta.deltaPercentage !== 0 && delta.deltaCopied !== true) {
          maxDeltaPercentage = Math.max(maxDeltaPercentage, delta.deltaPercentage);
        }
      }
      if (maxDeltaPercentage === 0) {
        continue;
      }
      for (const key of syncKeys) {
        const delta = deltaObject[key];
        // zero-delta and copied entries are shared constants, never mutated
        if (delta.deltaPercentage !== 0 && delta.deltaCopied !== true) {
          delta.deltaPercentage = maxDeltaPercentage;
        }
      }
    }
  }
}

// A followSeries group (leader + followers, e.g. hollow candle body + wick segments) renders one
// visual mark, so the group shares a duration like a stack, so coincident edges stay glued each frame.
function adjustDeltaPercentagesForFollowerCategories(seriesConfigs: EnhancedSeriesConfig[], deltaObjects: Record<string, ValueDeltaObject>): void {
  let followerCategories: Record<string, EnhancedSeriesConfig[]> | null = null;
  for (const seriesConfig of seriesConfigs) {
    if (seriesConfig.followSeries !== NONE && seriesConfig.stack === NONE) {
      followerCategories ??= Object.create(null) as Record<string, EnhancedSeriesConfig[]>;
      (followerCategories[seriesConfig.followSeries] ??= []).push(seriesConfig);
    }
  }
  if (followerCategories === null) {
    return;
  }
  const syncKeys = ['plain', 'range', 'errorLow', 'errorHigh'] as const;
  for (const seriesConfig of seriesConfigs) {
    const followers = followerCategories[seriesConfig.id];
    if (followers === undefined || seriesConfig.stack !== NONE) {
      continue;
    }
    const members = [seriesConfig, ...followers];
    let maxDeltaPercentage = 0;
    for (const member of members) {
      const deltaObject = deltaObjects[member.id];
      for (const key of syncKeys) {
        const delta = deltaObject[key];
        if (delta.deltaPercentage !== 0 && delta.deltaCopied !== true) {
          maxDeltaPercentage = Math.max(maxDeltaPercentage, delta.deltaPercentage);
        }
      }
    }
    if (maxDeltaPercentage === 0) {
      continue;
    }
    for (const member of members) {
      const deltaObject = deltaObjects[member.id];
      let adjusted = false;
      for (const key of syncKeys) {
        const delta = deltaObject[key];
        // zero-delta and copied entries are shared constants, never mutated
        if (delta.deltaPercentage !== 0 && delta.deltaCopied !== true) {
          delta.deltaPercentage = maxDeltaPercentage;
          adjusted = true;
        }
      }
      if (adjusted) {
        deltaObject.deltaPercentage = Math.max(deltaObject.deltaPercentage, maxDeltaPercentage);
      }
    }
  }
}

// A stack renders from both maps at once (series below a toggled one stay raw copies), so the
// raw and filtered maps share one duration per stack. Otherwise the edges detach mid-tween.
function adjustDeltaPercentagesForStackedCategories(seriesStackConfigs: EnhancedSeriesStackConfig[], deltaMaps: SeriesValueDeltaMap[]): void {
  let maxDeltaPercentage;
  let currentDeltaObject;
  for (const seriesStackConfig of seriesStackConfigs) {
    maxDeltaPercentage = 0;
    const stackedSeriesConfigs = seriesStackConfig.seriesConfigs!;
    for (const deltaMap of deltaMaps) {
      const deltaObjects = deltaMap.deltas as Record<string, ValueDeltaObject>;
      for (const seriesConfig of stackedSeriesConfigs) {
        const { id } = seriesConfig;
        maxDeltaPercentage = Math.max(maxDeltaPercentage, deltaObjects[id].stack.deltaPercentage, deltaObjects[id].prior.deltaPercentage);
      }
    }

    if (maxDeltaPercentage !== 0) {
      for (const deltaMap of deltaMaps) {
        const deltaObjects = deltaMap.deltas as Record<string, ValueDeltaObject>;
        for (const seriesConfig of stackedSeriesConfigs) {
          currentDeltaObject = deltaObjects[seriesConfig.id];
          if (currentDeltaObject.stack.deltaPercentage !== 0) {
            currentDeltaObject.stack.deltaPercentage = maxDeltaPercentage;
            currentDeltaObject.deltaPercentage = Math.max(currentDeltaObject.deltaPercentage, maxDeltaPercentage);
          }
          if (currentDeltaObject.prior.deltaPercentage !== 0) {
            currentDeltaObject.prior.deltaPercentage = maxDeltaPercentage;
            currentDeltaObject.deltaPercentage = Math.max(currentDeltaObject.deltaPercentage, maxDeltaPercentage);
          }
          // the map must not report done while its stack entries still tween
          deltaMap.deltaPercentage = Math.max(deltaMap.deltaPercentage, currentDeltaObject.deltaPercentage);
        }
      }
    }
  }
}

// A domain that changes in the value phase shares one duration with the values on its axis. Otherwise a value dips or leaves the plot area and comes back.
function adjustDeltaPercentagesForCombinedDomainAxes(seriesConfigs: EnhancedSeriesConfig[], deltaMaps: SeriesValueDeltaMap[], domainDeltaMaps: DomainDeltaMap[]): void {
  const axisIds = new Set<string>();
  for (const { deltas } of domainDeltaMaps) {
    for (const axisId of Object.keys(deltas ?? {})) {
      if (deltas![axisId].deltaPercentage !== 0) {
        axisIds.add(axisId);
      }
    }
  }
  for (const axisId of axisIds) {
    const axisSeriesConfigs = seriesConfigs.filter(({ valueAxisConfig }) => valueAxisConfig?.id === axisId);
    let maxDeltaPercentage = 0;
    for (const { deltas } of domainDeltaMaps) {
      maxDeltaPercentage = Math.max(maxDeltaPercentage, deltas?.[axisId]?.deltaPercentage ?? 0);
    }
    for (const deltaMap of deltaMaps) {
      const deltaObjects = deltaMap.deltas as Record<string, ValueDeltaObject>;
      for (const { id } of axisSeriesConfigs) {
        for (const key of positionOrComputedKeys) {
          maxDeltaPercentage = Math.max(maxDeltaPercentage, deltaObjects[id][key].deltaPercentage);
        }
      }
    }
    for (const domainDeltaMap of domainDeltaMaps) {
      const domainDelta = domainDeltaMap.deltas?.[axisId];
      if (domainDelta !== undefined && domainDelta.deltaPercentage !== 0) {
        domainDelta.deltaPercentage = maxDeltaPercentage;
        domainDeltaMap.deltaPercentage = Math.max(domainDeltaMap.deltaPercentage, maxDeltaPercentage);
      }
    }
    for (const deltaMap of deltaMaps) {
      const deltaObjects = deltaMap.deltas as Record<string, ValueDeltaObject>;
      for (const { id } of axisSeriesConfigs) {
        const deltaObject = deltaObjects[id];
        for (const key of positionOrComputedKeys) {
          if (deltaObject[key].deltaPercentage !== 0) {
            deltaObject[key].deltaPercentage = maxDeltaPercentage;
            deltaObject.deltaPercentage = Math.max(deltaObject.deltaPercentage, maxDeltaPercentage);
            deltaMap.deltaPercentage = Math.max(deltaMap.deltaPercentage, maxDeltaPercentage);
          }
        }
      }
    }
  }
}

/** logFloor: set when the series is on a log axis, where the values it places move in logs and paced against the axis extent in logs. */
function createRawValueDeltaDataObject(startValueObject: SeriesValueObject, endValueObject: SeriesValueObject, valueAxisExtent: number, seriesDomain: SeriesDomainObject, logFloor: number | null): ValueDeltaObject {
  const valueDeltaObject = {} as ValueDeltaObject;
  const logAxis = logFloor !== null;
  for (const key of positionOrComputedKeys) {
    setRawSeriesValueDeltas(valueDeltaObject, startValueObject, endValueObject, key, valueAxisExtent, logFloor, drawnPastMinimum(key, startValueObject, endValueObject));
  }
  for (const { extraKey, copyKey } of extraAndCopyKeys) {
    // a label value is paced against the axis extent, but on a log axis that is in logs, so it takes its own extent
    setRawExtraSeriesValueDeltas(valueDeltaObject, startValueObject, endValueObject, extraKey, copyKey, valueAxisExtent, seriesDomain, extraKey !== 'label' || logAxis);
  }
  valueDeltaObject.deltaPercentage = getMaxDeltaPercentage(valueDeltaObject);
  return valueDeltaObject;
}

function setRawExtraSeriesValueDeltas(valueDeltaObject: ValueDeltaObject, startValueObject: SeriesValueObject, endValueObject: SeriesValueObject, valueKey: ExtraKey, valueCopyKey: ExtraCopyKey, valueAxisExtent: number, seriesDomain: SeriesDomainObject, useSeriesDomain: boolean): void {
  if (startValueObject[valueCopyKey] === null) {
    let domainExtent = valueAxisExtent;
    if (useSeriesDomain) {
      domainExtent = getSafeDomainExtent(seriesDomain[valueKey]);
    }
    setRawSeriesValueDeltas(valueDeltaObject, startValueObject, endValueObject, valueKey, domainExtent);
  }
  else {
    valueDeltaObject[valueKey] = emptyValueDelta();
  }
}

function setRawSeriesValueDeltas(valueDeltaObject: ValueDeltaObject, startValueObject: SeriesValueObject, endValueObject: SeriesValueObject, valueKey: ValueKey, valueAxisExtent: number, logFloor: number | null = null, drawnPastMinimum = false): void {
  if (startValueObject[valueKey] !== null) {
    valueDeltaObject[valueKey] = getSeriesValuesDeltas(startValueObject[valueKey]!, endValueObject[valueKey]!, valueAxisExtent, logFloor, drawnPastMinimum);
  }
  else {
    valueDeltaObject[valueKey] = emptyValueDelta();
  }
}

/**
 * logFloor: set on a log axis, where the deltas are in logs. drawnPastMinimum: a value at or below 0 under the key is
 * drawn past the axis minimum end rather than missing, so it moves from or to the floor.
 */
function getSeriesValuesDeltas(startValues: NumericValues, endValues: NumericValues, valueAxisExtent: number, logFloor: number | null = null, drawnPastMinimum = false): NumericValuesDelta {
  const log = logFloor !== null;
  const deltas = log ? getLogArrayDeltas(startValues, endValues, drawnPastMinimum ? logFloor : NaN) : getArrayDeltas(startValues as number[], endValues);
  // capped at 1: a value ending outside the axis is clipped, so it cannot move further than one
  // axis extent on screen, and the weight is what paces the animation
  const deltaPercentage = valueAxisExtent > 0 ? Math.min(getMaxAbsoluteValue(deltas) / valueAxisExtent, 1) : 0;
  return deltaPercentage === 0 ? emptyValueDelta() : log ? { deltaPercentage, deltas, log, logFloor } : {
    deltaPercentage,
    deltas
  };
}

/** Whether a value at or below 0 under the key is drawn past the minimum end of a log axis: an error bar end, or either end of a range. */
function drawnPastMinimum(valueKey: ValueKey, startValueObject: SeriesValueObject, endValueObject: SeriesValueObject): boolean {
  return valueKey !== keyPlain || startValueObject.range !== null || endValueObject.range !== null;
}

/**
 * The deltas between the base 10 logs of the values, as a log axis animates them. A value at or below 0 has no log, so
 * it takes logFloor, where a range or error bar end is drawn; a NaN floor leaves the value missing until the animation ends.
 */
function getLogArrayDeltas(startValues: NumericValues, endValues: NumericValues, logFloor: number): number[] {
  const deltas: number[] = [];
  for (let i = 0; i < startValues.length; i++) {
    const start = startValues[i]!;
    const end = endValues[i]!;
    if (isMissingValue(end) || start === end) { // if one is missing, both should be missing
      deltas.push(0);
    }
    else {
      deltas.push((end > 0 ? Math.log10(end) : logFloor) - (start > 0 ? Math.log10(start) : logFloor));
    }
  }
  return deltas;
}

function getMaxDeltaPercentage(valueDeltaObject: ValueDeltaObject): number {
  return Math.max(valueDeltaObject.plain.deltaPercentage, valueDeltaObject.range.deltaPercentage,
    valueDeltaObject.errorLow.deltaPercentage, valueDeltaObject.errorHigh.deltaPercentage,
    valueDeltaObject.stack.deltaPercentage, valueDeltaObject.marker.deltaPercentage,
    valueDeltaObject.color.deltaPercentage, valueDeltaObject.label.deltaPercentage,
    valueDeltaObject.tooltip.deltaPercentage);
}

function getAllDeltaCopied(valueDeltaObject: ValueDeltaObject): boolean {
  return valueDeltaObject.plain.deltaCopied === true && valueDeltaObject.range.deltaCopied === true &&
    valueDeltaObject.errorLow.deltaCopied === true && valueDeltaObject.errorHigh.deltaCopied === true &&
    valueDeltaObject.stack.deltaCopied === true;
}

function createFilteredValueDeltaData(mochartConfig: EnhancedMochartConfig, startFilteredValueObjects: SeriesValueObjects, endFilteredValueObjects: SeriesValueObjects, startValueObjects: SeriesValueObjects, endValueObjects: SeriesValueObjects, valueDeltaData: SeriesValueDeltaMap, valueAxisExtents: AxisExtents, seriesDomains: SeriesDomainObjects, logFloors: Record<string, number>): SeriesValueDeltaMap {
  let deltaPercentage = 0;
  let deltaCopied = true;
  const deltas: Record<string, ValueDeltaObject> = Object.create(null);
  let deltaObject: ValueDeltaObject;

  const seriesConfigs = mochartConfig.series;
  for (const seriesConfig of seriesConfigs) {
    const { id, valueAxisConfig } = seriesConfig;
    deltaObject = createFilteredValueDeltaDataObject(
      startFilteredValueObjects[id], endFilteredValueObjects[id],
      startValueObjects[id], endValueObjects[id], valueDeltaData.deltas[id] as ValueDeltaObject,
      getSeriesValueExtent(seriesConfig, valueAxisExtents), seriesDomains[id]!, (valueAxisConfig && logFloors[valueAxisConfig.id]) ?? null);
    deltaPercentage = Math.max(deltaPercentage, deltaObject.deltaPercentage);
    if (deltaObject.deltaCopied === false) {
      deltaCopied = false;
    }
    deltas[id] = (deltaObject);
  };

  adjustDeltaPercentagesForRangedSeries(seriesConfigs, deltas);
  adjustDeltaPercentagesForErrorBarSeries(seriesConfigs, deltas);
  adjustDeltaPercentagesForFollowerCategories(seriesConfigs, deltas);

  return {
    deltaPercentage,
    deltaCopied,
    deltas
  };
}

function createFilteredValueDeltaDataObject(startFilteredValueObject: SeriesValueObject, endFilteredValueObject: SeriesValueObject, startValueObject: SeriesValueObject, endValueObject: SeriesValueObject, rawValueDeltaObject: ValueDeltaObject, valueAxisExtent: number, seriesDomain: SeriesDomainObject, logFloor: number | null): ValueDeltaObject {
  const valueDeltaObject = {} as ValueDeltaObject;
  const logAxis = logFloor !== null;
  for (const key of positionOrComputedKeys) {
    setFilteredSeriesValueDeltas(valueDeltaObject, startFilteredValueObject, endFilteredValueObject, startValueObject, endValueObject, rawValueDeltaObject, key, valueAxisExtent, logFloor, drawnPastMinimum(key, startFilteredValueObject, endFilteredValueObject));
  }
  for (const { extraKey, copyKey } of extraAndCopyKeys) {
    setFilteredExtraSeriesValueDeltas(valueDeltaObject, startFilteredValueObject, endFilteredValueObject, startValueObject, endValueObject, rawValueDeltaObject, extraKey, copyKey, valueAxisExtent, seriesDomain, extraKey !== 'label' || logAxis);
  }
  valueDeltaObject.deltaPercentage = getMaxDeltaPercentage(valueDeltaObject);
  valueDeltaObject.deltaCopied = getAllDeltaCopied(valueDeltaObject);
  return valueDeltaObject;
}

function setFilteredExtraSeriesValueDeltas(valueDeltaObject: ValueDeltaObject, startFilteredValueObject: SeriesValueObject, endFilteredValueObject: SeriesValueObject, startValueObject: SeriesValueObject, endValueObject: SeriesValueObject, rawValueDeltaObject: ValueDeltaObject, valueKey: ExtraKey, valueCopyKey: ExtraCopyKey, valueAxisExtent: number, seriesDomain: SeriesDomainObject, useSeriesDomain: boolean): void {
  if (startFilteredValueObject[valueCopyKey] !== null) {
    valueDeltaObject[valueKey] = emptyCopiedValueDelta();
  }
  else {
    let domainExtent = valueAxisExtent;
    if (useSeriesDomain) {
      domainExtent = getSafeDomainExtent(seriesDomain[valueKey]);
    }
    setFilteredSeriesValueDeltas(valueDeltaObject, startFilteredValueObject, endFilteredValueObject, startValueObject, endValueObject, rawValueDeltaObject, valueKey, domainExtent);
  }
}

function setFilteredSeriesValueDeltas(valueDeltaObject: ValueDeltaObject, startFilteredValueObject: SeriesValueObject, endFilteredValueObject: SeriesValueObject, startValueObject: SeriesValueObject, endValueObject: SeriesValueObject, rawValueDeltaObject: ValueDeltaObject, valueKey: ValueKey, valueAxisExtent: number, logFloor: number | null = null, drawnPastMinimum = false): void {
  const filteredIsNotCopy = areValueReferencesDifferent(startFilteredValueObject, endFilteredValueObject, startValueObject, endValueObject, valueKey);
  if (startFilteredValueObject[valueKey] !== null && filteredIsNotCopy) {
    valueDeltaObject[valueKey] = getSeriesValuesDeltas(startFilteredValueObject[valueKey]!, endFilteredValueObject[valueKey]!, valueAxisExtent, logFloor, drawnPastMinimum);
    valueDeltaObject[valueKey].deltaCopied = false;
  }
  else {
    valueDeltaObject[valueKey] = filteredIsNotCopy ? emptyNotCopiedValueDelta() : Object.assign(emptyCopiedValueDelta(), { deltaPercentage: rawValueDeltaObject[valueKey].deltaPercentage });
  }
}

function areValueReferencesDifferent(startFilteredValueObject: SeriesValueObject, endFilteredValueObjects: SeriesValueObject, startValueObject: SeriesValueObject, endValueObject: SeriesValueObject, valueKey: ValueKey): boolean {
  return (startFilteredValueObject[valueKey] !== startValueObject[valueKey] || endFilteredValueObjects[valueKey] !== endValueObject[valueKey]);
}

function setValueDeltaFactors(valueDeltaObject: SeriesValueDeltaMap, deltaPercentage: number): void {
  const deltas = valueDeltaObject.deltas;
  const seriesIds = Object.keys(deltas);
  for (const seriesId of seriesIds) {
    setValueDeltaFactorForObject(deltas[seriesId], deltaPercentage);
  }
}

function setValueDeltaFactorForObject(valueDeltaDataObject: SeriesValueDelta, deltaPercentage: number): void {
  for (const key of valueKeys) {
    setValueDeltaFactorForValues(valueDeltaDataObject, key, deltaPercentage);
  }
}

function setValueDeltaFactorForValues(valueDeltaDataObject: SeriesValueDelta, valueKey: ValueKey, deltaPercentage: number): void {
  const valuesDelta = valueDeltaDataObject[valueKey] as NumericValuesDelta;
  const valuesDeltaPercentage = valuesDelta.deltaPercentage;
  if (valuesDeltaPercentage === 0) {
    valuesDelta.deltaFactor = 0;
  }
  else {
    valuesDelta.deltaFactor = deltaPercentage / valuesDeltaPercentage;
  }
}
