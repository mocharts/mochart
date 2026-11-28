import seedrandom from 'seedrandom';

import { NONE, AUTO, TYPE_DATE, TYPE_NUMBER, TYPE_STRING, SCALE_LOG, SCALE_ORDINAL } from '@mochart/core';
import type { MochartConfig } from '@mochart/core';

import type { RandomConfig, CategoryValue, DemoDataProvider } from './types';

const globalId = 'global';

/** A pseudo-random number source (seedrandom's PRNG is callable). */
type Rng = () => number;
/** Produces category-axis values (dates are emitted as millisecond numbers). */
type ValueGenerator = () => CategoryValue;

// seedrandom's types only accept a string seed; the original demo passed
// numbers too, relying on seedrandom's internal string coercion. Centralize
// that coercion so behavior is preserved.
function rng(seed: string | number): Rng {
  return seedrandom(String(seed));
}

type RandomCategoryConfig = RandomConfig['category'];

interface CategoryData {
  stepPrevValues: CategoryValue[];
  globalValues: CategoryValue[];
  ownValues: CategoryValue[];
  stepNextValues: CategoryValue[];
  categoryValues: CategoryValue[];
}

function categorySortFunction(a: CategoryValue, b: CategoryValue): number {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

function toMillis(value: string | number | Date): number {
  return new Date(value).getTime();
}

function createValue(generator: Rng, range: number): number {
  return Math.round(generator() * range);
}

/** A value drawn evenly across the powers of 10 between min and max, as a log axis spaces them, to the given significant digits. */
function createLogValue(generator: Rng, min: number, max: number, precision = 3): number {
  const logMin = Math.log10(min);
  return Number((10 ** (logMin + generator() * (Math.log10(max) - logMin))).toPrecision(precision));
}

// a log axis has no place for values at or below 0, so a random max there falls back to 1000 and a min to a thousandth of the max
function getLogRange(min: number, max: number): [number, number] {
  const logMax = max > 0 ? max : 1000;
  return [min > 0 && min < logMax ? min : logMax / 1000, logMax];
}

/** How many values of the given significant digits lie between min and max, the pool a log draw picks from. */
function countLogDraws(min: number, max: number, precision: number): number {
  let count = 0;
  for (let exponent = Math.floor(Math.log10(min)); exponent <= Math.floor(Math.log10(max)); exponent++) {
    const unit = 10 ** (exponent - precision + 1);
    const lowest = Math.max(10 ** (precision - 1), Math.ceil(min / unit));
    const highest = Math.min(10 ** precision - 1, Math.floor(max / unit));
    count += Math.max(0, highest - lowest + 1);
  }
  return count;
}

// 3 significant digits unless the pool between min and max is too small for the distinct values needed, then more
function getLogPrecision(min: number, max: number, needed: number): number {
  let precision = 3;
  while (precision < 15 && countLogDraws(min, max, precision) < 2 * needed) {
    precision++;
  }
  return precision;
}

const DAY_MILLIS = 86400000;

const intervalUnitToDateUnit: Record<string, number> = {
  second: 1000,
  minute: 60000,
  hour: 3600000,
  day: DAY_MILLIS
};

const categoryTypeToGenerator: Record<string, (categoryConfig: RandomCategoryConfig, randomGenerator: Rng) => ValueGenerator> = {
  [TYPE_DATE]: categoryDateGenerator,
  [TYPE_NUMBER]: categoryNumberGenerator,
  [TYPE_STRING]: categoryStringGenerator
};

const CAPITAL_STRING_START = 65;
const LOWERCASE_STRING_START = 97;

function getFirstCharacter(_prevDigit: number | null, digit: number): string {
  return String.fromCharCode(CAPITAL_STRING_START + digit);
}

function getOtherCharacter(prevDigit: number | null, digit: number): string {
  return digit === 9 && prevDigit !== 9 ? ' ' : String.fromCharCode(LOWERCASE_STRING_START + digit);
}

function numberToString(number: number): string {
  const numberString = '' + number;
  const result: string[] = [];
  let getCharacter = getFirstCharacter;
  let prevChar: number | null = null;
  for (const char of numberString) {
    result.push(getCharacter(prevChar, +char));
    getCharacter = getOtherCharacter;
    prevChar = +char;
  }
  return result.join('');
}

/** Every Monday to Friday day from min to max as UTC midnights, the pool a weekdays-only date category draws from. */
export function weekdayMillis(min: number, max: number): number[] {
  const days: number[] = [];
  for (let day = min; day <= max; day += DAY_MILLIS) {
    const weekday = new Date(day).getUTCDay();
    if (weekday !== 0 && weekday !== 6) {
      days.push(day);
    }
  }
  return days;
}

function categoryDateGenerator({ date }: RandomCategoryConfig, randomGenerator: Rng): ValueGenerator {
  let { interval } = date;
  const { intervalUnit } = date;
  const min = toMillis(date.min);
  const max = toMillis(date.max);
  if (date.weekdays === true) {
    const weekdays = weekdayMillis(min, max);
    return () => weekdays[createValue(randomGenerator, weekdays.length - 1)]!;
  }
  let range = max - min;
  let dateUnit = 1;
  if (intervalUnitToDateUnit[intervalUnit] !== undefined) {
    dateUnit = intervalUnitToDateUnit[intervalUnit];
  }
  interval *= dateUnit;
  range = Math.floor(range / interval);
  return () => min + createValue(randomGenerator, range) * interval;
}

function categoryNumberGenerator({ number }: RandomCategoryConfig, randomGenerator: Rng): ValueGenerator {
  const { min, max, interval } = number;
  let range = max - min;
  range = Math.floor(range / interval);
  return () => min + createValue(randomGenerator, range) * interval;
}

function categoryStringGenerator({ string }: RandomCategoryConfig, randomGenerator: Rng): ValueGenerator {
  const min = Math.pow(10, string.minLength - 1);
  const max = Math.pow(10, string.maxLength - 1);
  const range = max - min;
  return () => numberToString(min + createValue(randomGenerator, range));
}

function categoryGenerator(type: string, categoryConfig: RandomCategoryConfig, randomGenerator: Rng, log = false): ValueGenerator {
  if (log && type === TYPE_NUMBER) {
    const [min, max] = getLogRange(categoryConfig.number.min, categoryConfig.number.max);
    const precision = getLogPrecision(min, max, categoryConfig.count);
    return () => createLogValue(randomGenerator, min, max, precision);
  }
  return categoryTypeToGenerator[type](categoryConfig, randomGenerator);
}

const REDRAWS_PER_TAKEN = 100;

function generateCategoryValues(
  generator: ValueGenerator,
  missingGenerator: Rng,
  categoryCount: number,
  missingProbability: number,
  categoryValueMap: Record<string, CategoryValue> = {}
): CategoryValue[] {
  const categoryValues: CategoryValue[] = [];
  let taken = Object.keys(categoryValueMap).length;
  let i, v: CategoryValue;
  for (i = 0; i < categoryCount; i++) {
    if (missingProbability === 0 || missingGenerator() >= missingProbability) {
      v = generator();
      let redraws = 0;
      while (categoryValueMap['' + v] !== undefined) {
        // a pool one larger than the taken values fails this many draws with probability e^-100, so only a full pool throws
        if (++redraws > REDRAWS_PER_TAKEN * (taken + 1)) {
          throw new Error('random category pool has no unused value left after ' + taken + ' categories');
        }
        v = generator();
      }
      categoryValueMap['' + v] = v;
      categoryValues.push(v);
      taken++;
    }
  }
  return categoryValues;
}

function generateChartCategoryValues(
  { categoryAxis: categoryAxisConfig }: MochartConfig,
  { category: categoryConfig }: RandomConfig,
  randomId: number
): CategoryData {
  const { type } = categoryAxisConfig;
  const log = categoryAxisConfig.scale === SCALE_LOG;
  const { count, missing, reuse } = categoryConfig;
  const { probability } = missing;
  const { globalFraction, stepFraction } = reuse;

  const globalCount = Math.floor(globalFraction * count);
  const stepCount = globalFraction < 1 && stepFraction > 0 ? 2 * Math.floor((count - globalCount) * stepFraction / 2.0) : 0;
  const halfStepCount = Math.floor(stepCount / 2);
  const ownCount = count - globalCount - stepCount;

  const globalGenerator = categoryGenerator(type, categoryConfig, rng(globalId), log);
  const globalMissingGenerator = rng(globalId);
  const stepPrevGenerator = categoryGenerator(type, categoryConfig, rng((randomId - 1) + 0.5), log);
  const stepPrevMissingGenerator = rng((randomId - 1) + 0.5);
  const stepNextGenerator = categoryGenerator(type, categoryConfig, rng(randomId + 0.5), log);
  const stepNextMissingGenerator = rng(randomId + 0.5);
  const ownGenerator = categoryGenerator(type, categoryConfig, rng(randomId), log);
  const missingGenerator = rng(randomId);

  const categoryValueMap: Record<string, CategoryValue> = {};
  const globalValues = generateCategoryValues(globalGenerator, globalMissingGenerator, globalCount, probability, categoryValueMap);

  const globalCategoryValueMap = { ...categoryValueMap };
  let stepPrevValues: CategoryValue[];
  let stepNextValues: CategoryValue[];
  if (randomId % 2 === 0) {
    const stepPrevCategoryValueMap = { ...globalCategoryValueMap };
    stepPrevValues = generateCategoryValues(stepPrevGenerator, stepPrevMissingGenerator, halfStepCount, probability, stepPrevCategoryValueMap);
    const stepNextNextCategoryValueMap = { ...globalCategoryValueMap };
    const stepNextNextGenerator = categoryGenerator(type, categoryConfig, rng((randomId + 1) + 0.5), log);
    const stepNextNextMissingGenerator = rng((randomId + 1) + 0.5);
    generateCategoryValues(stepNextNextGenerator, stepNextNextMissingGenerator, halfStepCount, probability, stepNextNextCategoryValueMap);
    const stepNextCategoryValueMap = { ...stepPrevCategoryValueMap, ...stepNextNextCategoryValueMap };
    stepNextValues = generateCategoryValues(stepNextGenerator, stepNextMissingGenerator, halfStepCount, probability, stepNextCategoryValueMap);
  }
  else {
    const stepNextCategoryValueMap = { ...globalCategoryValueMap };
    stepNextValues = generateCategoryValues(stepNextGenerator, stepNextMissingGenerator, halfStepCount, probability, stepNextCategoryValueMap);
    const stepPrevPrevCategoryValueMap = { ...globalCategoryValueMap };
    const stepPrevPrevGenerator = categoryGenerator(type, categoryConfig, rng((randomId - 2) + 0.5), log);
    const stepPrevPrevMissingGenerator = rng((randomId - 2) + 0.5);
    generateCategoryValues(stepPrevPrevGenerator, stepPrevPrevMissingGenerator, halfStepCount, probability, stepPrevPrevCategoryValueMap);
    const stepPrevCategoryValueMap = { ...stepNextCategoryValueMap, ...stepPrevPrevCategoryValueMap };
    stepPrevValues = generateCategoryValues(stepPrevGenerator, stepPrevMissingGenerator, halfStepCount, probability, stepPrevCategoryValueMap);
  }
  for (const value of stepPrevValues) {
    categoryValueMap['' + value] = value;
  }
  for (const value of stepNextValues) {
    categoryValueMap['' + value] = value;
  }

  const ownValues = generateCategoryValues(ownGenerator, missingGenerator, ownCount, probability, categoryValueMap);
  const categoryValues = ([] as CategoryValue[]).concat(stepPrevValues, globalValues, ownValues, stepNextValues);

  return {
    stepPrevValues,
    globalValues,
    ownValues,
    stepNextValues,
    categoryValues
  };
}

function generateSeriesValuesForCategoryValues(
  categoryValues: CategoryValue[],
  min: number,
  range: number,
  probability: number,
  round: boolean,
  randomGenerator: Rng,
  missingGenerator: Rng,
  log: boolean
): (number | undefined)[] {
  return categoryValues.map(() => {
    if (probability > 0 && missingGenerator() < probability) {
      return undefined;
    }
    else if (log) {
      const [logMin, logMax] = getLogRange(min, min + range);
      return createLogValue(randomGenerator, logMin, logMax);
    }
    else if (round) {
      return Math.round(min + randomGenerator() * range);
    }
    else {
      return min + randomGenerator() * range;
    }
  });
}

function generateSeriesValues(
  _id: string,
  categoryData: CategoryData,
  reuse: RandomConfig['series']['reuse'],
  min: number,
  range: number,
  probability: number,
  round: boolean,
  randomGenerator: Rng,
  missingGenerator: Rng,
  globalGenerator: Rng,
  globalMissingGenerator: Rng,
  stepPrevGenerator: Rng,
  stepPrevMissingGenerator: Rng,
  stepNextGenerator: Rng,
  stepNextMissingGenerator: Rng,
  log: boolean
): (number | undefined)[] {
  const { stepPrevValues, globalValues, ownValues, stepNextValues, categoryValues } = categoryData;
  const { global, step } = reuse;
  if (global || step) {
    const prevSeriesValues = generateSeriesValuesForCategoryValues(stepPrevValues, min, range, probability, round, step ? stepPrevGenerator : randomGenerator, step ? stepPrevMissingGenerator : missingGenerator, log);
    const globalSeriesValues = generateSeriesValuesForCategoryValues(globalValues, min, range, probability, round, global ? globalGenerator : randomGenerator, global ? globalMissingGenerator : missingGenerator, log);
    const ownSeriesValues = generateSeriesValuesForCategoryValues(ownValues, min, range, probability, round, randomGenerator, missingGenerator, log);
    const nextSeriesValues = generateSeriesValuesForCategoryValues(stepNextValues, min, range, probability, round, step ? stepNextGenerator : randomGenerator, step ? stepNextMissingGenerator : missingGenerator, log);

    return ([] as (number | undefined)[]).concat(
      prevSeriesValues,
      globalSeriesValues,
      ownSeriesValues,
      nextSeriesValues
    );
  }
  else {
    return generateSeriesValuesForCategoryValues(categoryValues, min, range, probability, round, randomGenerator, missingGenerator, log);
  }
}

const allPropertyKeys = ['property', 'rangeProperty', 'markerProperty', 'colorProperty', 'labelProperty', 'tooltipProperty', 'errorLowProperty', 'errorHighProperty'];
const axisPropertyMap: Record<string, boolean> = {
  property: true,
  rangeProperty: true,
  errorLowProperty: true,
  errorHighProperty: true
};

function generateChartSeriesValues(
  { series: seriesConfigs, valueAxes }: MochartConfig,
  { series }: RandomConfig,
  randomId: number,
  categoryData: CategoryData
): Record<string, (number | undefined)[]> {
  const { number, missing, reuse } = series;
  const { min, max, limitToAxisConfig, round } = number;
  const { probability } = missing;
  const seriesValues: Record<string, (number | undefined)[]> = {};
  const randomGenerator = rng(randomId);
  const missingGenerator = rng(randomId);
  const globalGenerator = rng(globalId);
  const globalMissingGenerator = rng(globalId);
  const stepPrevGenerator = rng((randomId - 1) + 0.5);
  const stepPrevMissingGenerator = rng((randomId - 1) + 0.5);
  const stepNextGenerator = rng(randomId + 0.5);
  const stepNextMissingGenerator = rng(randomId + 0.5);
  seriesConfigs.forEach(seriesConfig => {
    const { id } = seriesConfig;
    const seriesConfigRecord = seriesConfig as unknown as Record<string, unknown>;
    // a span series has no value axis, and its values are on (1) or off (0)
    const span = seriesConfig.renderer === 'span';
    const axisConfig = span ? undefined : valueAxes.find((candidate) => candidate.id === seriesConfig.axis)!;
    let keyMin, keyMax, keyRange;
    for (const key of allPropertyKeys) {
      const propertyValue = seriesConfigRecord[key];
      if (propertyValue !== NONE) {
        if (span && key === 'property') {
          seriesValues[propertyValue as string] = generateSeriesValues(id, categoryData, reuse, 0, 1, probability,
            true, randomGenerator, missingGenerator, globalGenerator, globalMissingGenerator,
            stepPrevGenerator, stepPrevMissingGenerator, stepNextGenerator, stepNextMissingGenerator, false);
          continue;
        }
        keyMin = axisPropertyMap[key] && axisConfig !== undefined && axisConfig.min !== AUTO && limitToAxisConfig ? (axisConfig.min as number) : min;
        keyMax = axisPropertyMap[key] && axisConfig !== undefined && axisConfig.max !== AUTO && limitToAxisConfig ? (axisConfig.max as number) : max;
        // values the axis places are drawn evenly across its powers of 10 when it is a log axis
        const log = axisPropertyMap[key] === true && axisConfig?.scale === SCALE_LOG;
        if (log) {
          [keyMin, keyMax] = getLogRange(keyMin, keyMax);
        }
        keyRange = keyMax - keyMin;
        seriesValues[propertyValue as string] = generateSeriesValues(id, categoryData, reuse, keyMin, keyRange, probability,
          round, randomGenerator, missingGenerator, globalGenerator, globalMissingGenerator,
          stepPrevGenerator, stepPrevMissingGenerator, stepNextGenerator, stepNextMissingGenerator, log);
      }
    }
  });
  return seriesValues;
}

export function generateChartDataProvider(
  mochartConfig: MochartConfig,
  random: RandomConfig,
  randomId: number
): DemoDataProvider {
  const { categoryAxis: categoryAxisConfig } = mochartConfig;
  const { keyProperty, scale } = categoryAxisConfig;
  const { category: categoryConfig } = random;

  const categoryData = generateChartCategoryValues(mochartConfig, random, randomId);
  let { categoryValues } = categoryData;
  const seriesValues = generateChartSeriesValues(mochartConfig, random, randomId, categoryData);

  const { order } = categoryConfig;
  const { sort } = order;

  if (scale !== SCALE_ORDINAL || sort) {
    const sortedCategoryValues = categoryValues.slice().sort(categorySortFunction);
    const oldValueToIndex = categoryValues.reduce<Record<string, number>>((m, g, i) => { m['' + g] = i; return m; }, {});
    const sortedIndexToIndex = sortedCategoryValues.map(g => oldValueToIndex['' + g]);
    categoryValues = sortedCategoryValues;
    const oldToNew = (values: (number | undefined)[]) => values.map((_v, i) => values[sortedIndexToIndex[i]]);

    const seriesKeys = Object.keys(seriesValues);
    for (const seriesKey of seriesKeys) {
      seriesValues[seriesKey] = oldToNew(seriesValues[seriesKey]);
    }
  }

  if (keyProperty) {
    seriesValues[keyProperty] = categoryValues as (number | undefined)[];
  }

  const categoryProperty = categoryAxisConfig.property;
  return {
    categoryValues,
    seriesValues,
    getPropertyValues: property => property === categoryProperty ? categoryValues : seriesValues[property]
  };
}
